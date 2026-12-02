#!/usr/bin/env python3
"""Carga la Escala de Intereses de Thurstone (100 pares) por la API del backend.

Crea (o reutiliza) el test THURSTONE y agrega una version nueva en BORRADOR con:
  - 1 subtest (INT) con 100 items OPCION_UNICA, uno por par;
  - 4 opciones por item: A (ocupacion 1), B (ocupacion 2), AMB (ambas) y NIN (ninguna);
  - 10 escalas, una por area (CF, CB, Cp, C, E, P, L, H, A, M), sin subtest;
  - 1 regla OPCION_DIMENSION con la matriz opcion -> escala:
      A suma 1 al area 1; B suma 1 al area 2; AMB suma 1 a cada una (2 si ambas son de la misma area);
      NIN no suma.
La version usa la estrategia MATRIZ_DIMENSIONAL. Con --aprobar la aprueba y con --publicar ademas la publica.

Uso (con el backend corriendo):
  THURSTONE_API_USER=... THURSTONE_API_PASSWORD=... python docs/instrumentos/thurstone/cargar.py \
      --api http://localhost:8080 --version 1 [--aprobar | --publicar]

Solo usa la biblioteca estandar de Python 3.10+.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from collections import Counter
from pathlib import Path

TEST_CODE = "THURSTONE"
TEST_NAME = "Escala de Intereses de Thurstone"
STRATEGY_CODE = "MATRIZ_DIMENSIONAL"

# Orden de la rejilla del cuadernillo: el par n tiene area1 = AREAS[(n-1) % 10] y area2 = AREAS[(n-1) // 10].
AREAS = [
    ("CF", "Ciencias Físicas", "Ingeniería, Física, Arquitectura"),
    ("CB", "Ciencias Biológicas", "Medicina, Biología, Veterinaria"),
    ("Cp", "Computacional", "Ing. de Sistemas, Estadística, Actuaría"),
    ("C", "Comercial", "Administración, Comercio, Banca"),
    ("E", "Ejecutiva", "Administración de Empresas, Gestión Pública"),
    ("P", "Persuasivo", "Derecho, Marketing, Comunicación"),
    ("L", "Lingüística", "Periodismo, Letras, Traducción"),
    ("H", "Humanitaria", "Trabajo Social, Psicología, Educación"),
    ("A", "Artística", "Bellas Artes, Diseño, Arquitectura"),
    ("M", "Musical", "Música, Composición, Dirección de Orquesta"),
]
AREA_CODES = [code for code, _, _ in AREAS]

# Texto de la hoja de aplicacion. Solo se adapta la forma de marcar: rodear el 1 o el 2 pasa a elegir la ocupacion,
# rodear ambos numeros pasa a "Ambas" y tachar las dos ocupaciones pasa a "Ninguna". La hoja dice "la diferencia de
# salarios de prestigio"; se lee como "de salarios o de prestigio".
INSTRUCTIONS = (
    "En este cuestionario se le pide que exprese su preferencia por diferentes ocupaciones. "
    "Las ocupaciones se presentan por pares y se le pide que las marque para indicar sus preferencias. "
    "En cada comparación, no tome en cuenta la diferencia de salarios o de prestigio. "
    "Para cada par: elija la primera ocupación si la prefiere; elija la segunda si prefiere esa; "
    "elija Ambas si le gustan las dos; elija Ninguna si le desagradan las dos."
)
ITEM_PROMPT = "¿Cuál de estas ocupaciones prefiere?"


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


def read_pairs(csv_path: Path) -> list[dict]:
    pairs = []
    for line_number, raw in enumerate(csv_path.read_text(encoding="utf-8").splitlines(), start=1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        fields = [field.strip() for field in line.split(";")]
        if len(fields) != 5:
            raise ValueError(f"{csv_path}:{line_number}: se esperaban 5 campos y hay {len(fields)}")
        number, area1, occupation1, area2, occupation2 = fields
        pairs.append({"number": int(number), "area1": area1, "text1": occupation1,
                      "area2": area2, "text2": occupation2})
    validate_pairs(pairs)
    return pairs


def validate_pairs(pairs: list[dict]) -> None:
    numbers = [pair["number"] for pair in pairs]
    if numbers != list(range(1, 101)):
        raise ValueError("Se esperan exactamente los pares 1..100 en orden")
    appearances = Counter()
    for pair in pairs:
        n = pair["number"]
        expected = (AREA_CODES[(n - 1) % 10], AREA_CODES[(n - 1) // 10])
        if (pair["area1"], pair["area2"]) != expected:
            raise ValueError(f"Par {n}: areas {pair['area1']}/{pair['area2']}, la rejilla indica {expected}")
        if not pair["text1"] or not pair["text2"]:
            raise ValueError(f"Par {n}: falta el texto de una ocupacion")
        appearances[pair["area1"]] += 1
        appearances[pair["area2"]] += 1
    wrong = {area: count for area, count in appearances.items() if count != 20}
    if wrong:
        raise ValueError(f"Cada area debe aparecer 20 veces: {wrong}")


def field(record: dict, *names: str):
    """La API proyecta entidades con nombres en espanol (codigo) y DTOs con nombres en ingles (code)."""
    for name in names:
        if record.get(name) is not None:
            return record[name]
    return None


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
    created = api.call("POST", "/tests", {
        "code": TEST_CODE,
        "name": TEST_NAME,
        "description": "Inventario de intereses vocacionales por comparación de pares de ocupaciones (10 áreas).",
    })
    print(f"Test {TEST_CODE} creado: id {created['id']}")
    return int(created["id"])


def load(api: Api, pairs: list[dict], version_number: str) -> int:
    strategy_id = find_strategy_id(api)
    test_id = find_or_create_test(api)

    version = api.call("POST", f"/tests/{test_id}/versions", {
        "number": version_number,
        "strategyId": strategy_id,
        "instructions": INSTRUCTIONS,
        "timeLimitSeconds": None,
        "randomizeSubtests": False,
        "randomizeItems": False,
    })
    version_id = int(version["id"])
    print(f"Version {version_number} creada: id {version_id}")

    subtest = api.call("POST", f"/test-versions/{version_id}/subtests", {
        "code": "INT",
        "name": "Intereses vocacionales",
        "instructions": INSTRUCTIONS,
        "order": 1,
        "timeLimitSeconds": None,
        "randomizeItems": False,
        "randomizeOptions": False,
        "required": True,
    })
    subtest_id = int(subtest["id"])

    dimension_ids = {}
    for order, (code, name, careers) in enumerate(AREAS, start=1):
        dimension = api.call("POST", f"/test-versions/{version_id}/dimensions", {
            "code": code,
            "name": name,
            "description": careers,
            "subtestId": None,
            "order": order,
            "minScore": 0,
            "maxScore": 20,
        })
        dimension_ids[code] = int(dimension["id"])
    print(f"Escalas creadas: {', '.join(dimension_ids)}")

    rule = api.call("POST", f"/subtests/{subtest_id}/scoring-rules", {
        "strategyId": strategy_id,
        "ruleType": "OPCION_DIMENSION",
        "itemId": None,
        "priority": 1,
        "parametersJson": "{}",
        "observation": "Cada círculo marcado suma 1 punto al área de la ocupación",
        "active": True,
    })
    rule_id = int(rule["id"])

    rows = []
    for pair in pairs:
        n = pair["number"]
        item = api.call("POST", f"/subtests/{subtest_id}/items", {
            "code": f"P-{n:03d}",
            "itemType": "SOLO_TEXTO",
            "responseType": "OPCION_UNICA",
            "prompt": ITEM_PROMPT,
            "order": n,
            "baseScore": 1,
            "required": True,
        })
        item_id = int(item["id"])
        options = {}
        for order, (code, text) in enumerate(
                [("A", pair["text1"]), ("B", pair["text2"]), ("AMB", "Ambas"), ("NIN", "Ninguna")], start=1):
            option = api.call("POST", f"/items/{item_id}/options", {"code": code, "text": text, "order": order})
            options[code] = int(option["id"])
        area1, area2 = dimension_ids[pair["area1"]], dimension_ids[pair["area2"]]
        rows.append({"optionId": options["A"], "dimensionId": area1, "score": 1, "weight": 1})
        rows.append({"optionId": options["B"], "dimensionId": area2, "score": 1, "weight": 1})
        if area1 == area2:
            rows.append({"optionId": options["AMB"], "dimensionId": area1, "score": 2, "weight": 1})
        else:
            rows.append({"optionId": options["AMB"], "dimensionId": area1, "score": 1, "weight": 1})
            rows.append({"optionId": options["AMB"], "dimensionId": area2, "score": 1, "weight": 1})
        if n % 20 == 0:
            print(f"  {n} pares cargados")

    api.call("PUT", f"/scoring-rules/{rule_id}/option-scores", {"rows": rows})
    print(f"Matriz cargada: {len(rows)} filas en la regla {rule_id}")
    return version_id


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--api", default=os.environ.get("THURSTONE_API_URL", "http://localhost:8080"))
    parser.add_argument("--version", default="1", help="numero de la version a crear (por defecto 1)")
    parser.add_argument("--csv", type=Path, default=Path(__file__).with_name("pares.csv"))
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--aprobar", action="store_true", help="aprueba la version al terminar")
    group.add_argument("--publicar", action="store_true", help="aprueba y publica la version al terminar")
    parser.add_argument("--solo-validar", action="store_true", help="valida el CSV y termina sin llamar a la API")
    args = parser.parse_args()

    pairs = read_pairs(args.csv)
    print(f"CSV valido: {len(pairs)} pares, 10 areas x 20 apariciones")
    if args.solo_validar:
        return 0

    username = os.environ.get("THURSTONE_API_USER")
    password = os.environ.get("THURSTONE_API_PASSWORD")
    if not username or not password:
        print("Define THURSTONE_API_USER y THURSTONE_API_PASSWORD", file=sys.stderr)
        return 2

    api = Api(args.api)
    try:
        api.login(username, password)
        version_id = load(api, pairs, args.version)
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
