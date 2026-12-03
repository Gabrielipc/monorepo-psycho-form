#!/usr/bin/env python3
"""Carga el Test de inteligencia de Weill (Forma A, 60 reactivos) por la API del backend.

Crea (o reutiliza) el test WEILL y agrega una version nueva en BORRADOR con:
  - estrategia CLAVE_SIMPLE;
  - 1 subtest (A, «Forma A») sin limite de tiempo con una regla CLAVE_ITEM;
  - 60 items WEILL-A-NN TEXTO_E_IMAGEN / OPCION_UNICA, cada uno con su imagen de enunciado
    (figura y 8 opciones), opciones "1".."8" y clave de respuesta (1 punto por acierto);
  - 1 escala «A» (Forma A) de 0 a 60. No se cargan baremos (ver README.md).
Con --aprobar la aprueba y con --publicar ademas la publica.

Uso:
  Validacion offline:
    python3 docs/instrumentos/weill/cargar.py --solo-validar [--imagenes DIR]

  Carga en backend:
    WEILL_API_USER=... WEILL_API_PASSWORD=... python3 docs/instrumentos/weill/cargar.py \
        --api http://localhost:8080 --version A-1 --imagenes /ruta/weill [--aprobar | --publicar]

Solo usa la biblioteca estandar de Python 3.10+.
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import sys
import urllib.error
import urllib.request
import uuid
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent

TEST_CODE = "WEILL"
TEST_NAME = "Test de inteligencia de Weill"
TEST_DESCRIPTION = "Prueba no verbal de Pierre Gilles Weill."
STRATEGY_CODE = "CLAVE_SIMPLE"

TOTAL_ITEMS = 60
TOTAL_OPCIONES = 8
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"

VERSION_INSTRUCTIONS = "Forma A. Observa cada figura y selecciona la pieza que completa el espacio vacío."
SUBTEST_INSTRUCTIONS = (
    "Elige la pieza que completa la figura. Numera las opciones de izquierda a derecha, "
    "del 1 al 4 en la fila superior y del 5 al 8 en la inferior."
)
RULE_OBSERVATION = "Un punto por acierto según la tabla de corrección de la Forma A."
ITEM_PROMPT = "¿Qué pieza completa la figura?"


class ApiError(RuntimeError):
    pass


class Api:
    def __init__(self, base_url: str):
        self.base_url = base_url.rstrip("/")
        self.token: str | None = None

    def call(self, method: str, path: str, body: object | None = None):
        data = None if body is None else json.dumps(body).encode("utf-8")
        request = urllib.request.Request(self.base_url + path, data=data, method=method)
        request.add_header("Accept", "application/json")
        if data is not None:
            request.add_header("Content-Type", "application/json")
        if self.token:
            request.add_header("Authorization", "Bearer " + self.token)
        return self._send(request, method, path)

    def upload_multipart(
        self,
        path: str,
        file_path: Path,
        fields: dict[str, str] | None = None,
        file_field: str = "file",
        mime_type: str = "image/png",
    ):
        boundary = f"----weill-{uuid.uuid4().hex}"
        chunks: list[bytes] = []
        for name, value in (fields or {}).items():
            if value is None:
                continue
            chunks.append(
                (
                    f"--{boundary}\r\n"
                    f'Content-Disposition: form-data; name="{name}"\r\n\r\n'
                    f"{value}\r\n"
                ).encode("utf-8")
            )
        file_bytes = file_path.read_bytes()
        chunks.append(
            (
                f"--{boundary}\r\n"
                f'Content-Disposition: form-data; name="{file_field}"; filename="{file_path.name}"\r\n'
                f"Content-Type: {mime_type}\r\n\r\n"
            ).encode("utf-8")
        )
        chunks.append(file_bytes)
        chunks.append(f"\r\n--{boundary}--\r\n".encode("utf-8"))
        body = b"".join(chunks)

        request = urllib.request.Request(self.base_url + path, data=body, method="POST")
        request.add_header("Accept", "application/json")
        request.add_header("Content-Type", f"multipart/form-data; boundary={boundary}")
        if self.token:
            request.add_header("Authorization", "Bearer " + self.token)
        return self._send(request, "POST", path)

    def _send(self, request: urllib.request.Request, method: str, path: str):
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                payload = json.loads(response.read().decode("utf-8") or "{}")
        except urllib.error.HTTPError as error:
            detail = error.read().decode("utf-8", errors="replace")
            raise ApiError(f"{method} {path} -> {error.code}: {detail}") from None
        if isinstance(payload, dict) and payload.get("success") is False:
            raise ApiError(f"{method} {path} -> {payload.get('error')}")
        return payload.get("data") if isinstance(payload, dict) and "data" in payload else payload

    def login(self, username: str, password: str) -> None:
        data = self.call("POST", "/auth/login", {"username": username, "password": password})
        token = None
        if isinstance(data, dict):
            token = data.get("accessToken") or data.get("token") or data.get("jwt")
        if not token:
            raise ApiError("El login no devolvio un token")
        self.token = token


def field(record: dict, *names: str):
    """La API proyecta entidades con nombres en espanol y DTOs con nombres en ingles."""
    for name in names:
        if record.get(name) is not None:
            return record[name]
    return None


def read_items(csv_path: Path) -> list[dict]:
    if not csv_path.is_file():
        raise ValueError(f"Falta {csv_path}")
    errors: list[str] = []
    rows: list[dict] = []
    with csv_path.open("r", encoding="utf-8", newline="") as handle:
        reader = csv.DictReader(handle)
        expected = ["numero", "archivo", "correcta"]
        if reader.fieldnames != expected:
            raise ValueError(f"{csv_path}: cabecera invalida {reader.fieldnames}, se esperaba {expected}")
        seen_files: set[str] = set()
        for line, raw in enumerate(reader, start=2):
            try:
                number = int((raw.get("numero") or "").strip())
            except ValueError:
                errors.append(f"{csv_path}:{line}: numero invalido '{raw.get('numero')}'")
                continue
            archivo = (raw.get("archivo") or "").strip()
            if not archivo:
                errors.append(f"{csv_path}:{line}: archivo vacio")
            elif archivo in seen_files:
                errors.append(f"{csv_path}:{line}: archivo duplicado '{archivo}'")
            seen_files.add(archivo)
            try:
                correct = int((raw.get("correcta") or "").strip())
                if not 1 <= correct <= TOTAL_OPCIONES:
                    raise ValueError
            except ValueError:
                errors.append(f"{csv_path}:{line}: correcta invalida '{raw.get('correcta')}' (1..{TOTAL_OPCIONES})")
                continue
            rows.append({"number": number, "file": archivo, "correct": correct})
    if [row["number"] for row in rows] != list(range(1, TOTAL_ITEMS + 1)):
        errors.append(f"{csv_path}: se esperan exactamente los reactivos 1..{TOTAL_ITEMS} en orden")
    if errors:
        raise ValueError("\n".join(errors))
    return rows


def validate_images(rows: list[dict], images_dir: Path) -> None:
    errors: list[str] = []
    if not images_dir.is_dir():
        raise ValueError(f"{images_dir} no es un directorio")
    for row in rows:
        path = images_dir / row["file"]
        if not path.is_file():
            errors.append(f"Falta la imagen {path}")
            continue
        with path.open("rb") as handle:
            if handle.read(len(PNG_SIGNATURE)) != PNG_SIGNATURE:
                errors.append(f"{path} no es un PNG valido (firma incorrecta)")
    if errors:
        raise ValueError("\n".join(errors))


def find_strategy_id(api: Api) -> int:
    for strategy in api.call("GET", "/scoring/strategies") or []:
        if field(strategy, "code", "codigo") == STRATEGY_CODE:
            if not strategy.get("implemented"):
                raise ApiError(f"La estrategia {STRATEGY_CODE} existe pero no esta implementada en este backend")
            return int(strategy["id"])
    raise ApiError(f"No se encontro la estrategia {STRATEGY_CODE} en GET /scoring/strategies")


def find_or_create_test(api: Api) -> int:
    tests = api.call("GET", "/tests") or []
    if isinstance(tests, dict):
        tests = tests.get("content") or tests.get("items") or []
    for test in tests:
        if field(test, "code", "codigoTest", "codigo") == TEST_CODE:
            print(f"Test {TEST_CODE} existente: id {test['id']}")
            return int(test["id"])
    created = api.call("POST", "/tests", {"code": TEST_CODE, "name": TEST_NAME, "description": TEST_DESCRIPTION})
    print(f"Test {TEST_CODE} creado: id {created['id']}")
    return int(created["id"])


def load(api: Api, rows: list[dict], version_number: str, images_dir: Path) -> int:
    strategy_id = find_strategy_id(api)
    test_id = find_or_create_test(api)

    version = api.call("POST", f"/tests/{test_id}/versions", {
        "number": version_number,
        "strategyId": strategy_id,
        "instructions": VERSION_INSTRUCTIONS,
        "timeLimitSeconds": None,
        "randomizeSubtests": False,
        "randomizeItems": False,
    })
    version_id = int(version["id"])
    print(f"Version {version_number} creada: id {version_id}")

    subtest = api.call("POST", f"/test-versions/{version_id}/subtests", {
        "code": "A",
        "name": "Forma A",
        "instructions": SUBTEST_INSTRUCTIONS,
        "order": 1,
        "timeLimitSeconds": None,
        "randomizeItems": False,
        "randomizeOptions": False,
        "required": True,
    })
    subtest_id = int(subtest["id"])

    rule = api.call("POST", f"/subtests/{subtest_id}/scoring-rules", {
        "strategyId": strategy_id,
        "ruleType": "CLAVE_ITEM",
        "itemId": None,
        "priority": 1,
        "parametersJson": "{}",
        "observation": RULE_OBSERVATION,
        "active": True,
    })
    rule_id = int(rule["id"])

    for row in rows:
        number = row["number"]
        code = f"WEILL-A-{number:02d}"
        item = api.call("POST", f"/subtests/{subtest_id}/items", {
            "code": code,
            "itemType": "TEXTO_E_IMAGEN",
            "responseType": "OPCION_UNICA",
            "prompt": ITEM_PROMPT,
            "order": number,
            "baseScore": 1,
            "required": True,
        })
        item_id = int(item["id"])
        api.upload_multipart(f"/items/{item_id}/images", images_dir / row["file"], fields={
            "order": "1",
            "role": "ENUNCIADO",
            "altText": f"Figura y opciones del reactivo {code}",
        })
        option_ids: dict[int, int] = {}
        for order in range(1, TOTAL_OPCIONES + 1):
            option = api.call("POST", f"/items/{item_id}/options",
                              {"code": str(order), "text": str(order), "order": order})
            option_ids[order] = int(option["id"])
        api.call("POST", f"/items/{item_id}/answer-key", {
            "ruleId": rule_id,
            "correctOptionId": option_ids[row["correct"]],
            "score": 1,
            "requiresManualReview": False,
        })
        if number % 10 == 0:
            print(f"  {number} reactivos cargados")

    api.call("POST", f"/test-versions/{version_id}/dimensions", {
        "code": "A",
        "name": "Forma A",
        "description": None,
        "subtestId": subtest_id,
        "order": 1,
        "minScore": 0,
        "maxScore": TOTAL_ITEMS,
    })
    print("Escala A creada (0-60), sin baremos")
    return version_id


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--api", default=os.environ.get("WEILL_API_URL", "http://localhost:8080"))
    parser.add_argument("--version", default="A-1", help="numero de la version a crear (por defecto A-1)")
    parser.add_argument("--imagenes", type=Path,
                        help="directorio con weill-NN.png (obligatoria en carga; opcional con --solo-validar)")
    parser.add_argument("--csv", type=Path, default=BASE_DIR / "items.csv")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--aprobar", action="store_true", help="aprueba la version al terminar")
    group.add_argument("--publicar", action="store_true", help="aprueba y publica la version al terminar")
    parser.add_argument("--solo-validar", action="store_true",
                        help="valida el CSV (y las imagenes si se pasa --imagenes) sin llamar a la API")
    args = parser.parse_args()

    try:
        rows = read_items(args.csv)
        print(f"CSV valido: {len(rows)} reactivos, claves 1..{TOTAL_OPCIONES}")
        if args.imagenes is not None:
            validate_images(rows, args.imagenes)
            print(f"Imagenes validas: {len(rows)} PNG en {args.imagenes}")
    except ValueError as error:
        print(f"Error de validacion:\n{error}", file=sys.stderr)
        return 1
    if args.solo_validar:
        return 0

    if args.imagenes is None:
        print("Error: --imagenes es obligatoria en carga real", file=sys.stderr)
        return 2
    username = os.environ.get("WEILL_API_USER")
    password = os.environ.get("WEILL_API_PASSWORD")
    if not username or not password:
        print("Define WEILL_API_USER y WEILL_API_PASSWORD", file=sys.stderr)
        return 2

    api = Api(args.api)
    try:
        api.login(username, password)
        version_id = load(api, rows, args.version, args.imagenes)
        if args.aprobar or args.publicar:
            api.call("POST", f"/test-versions/{version_id}/approve")
            print(f"Version {version_id} aprobada")
        if args.publicar:
            api.call("POST", f"/test-versions/{version_id}/publish")
            print(f"Version {version_id} publicada")
    except ApiError as error:
        print(f"Error de la API: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
