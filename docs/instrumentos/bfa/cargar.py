#!/usr/bin/env python3
"""Carga la Batería Factorial de Aptitudes (BFA) completa por la API del backend.

Lee los artefactos en docs/instrumentos/bfa/:
  - subtests.json
  - items/<SUB>.csv (todos los subtests excepto FV)
  - claves.csv (solo los 13 subtests puntuables; los de practica no llevan clave)
  - instrucciones/<SUB>.md (los 16 subtests: 13 puntuables y 3 de practica)
  - baremos.csv

Crea (o reutiliza) el test BFA, agrega una version en BORRADOR usando la estrategia
BFA_1992, carga los 16 subtests en orden (incluyendo FIP, DESP y LCP de practica sin
limite de tiempo), sus items, opciones, imagenes (via multipart con stdlib), reglas
CLAVE_ITEM, claves de respuesta (en los puntuables), 18 escalas (sin subtest) y 18
baremos NIC92-<factor> con sus rangos (con soporte decimal). Con --aprobar la aprueba
y con --publicar ademas la publica.

Uso:
  Validacion offline:
    python3 docs/instrumentos/bfa/cargar.py --solo-validar [--imagenes DIR]

  Carga en backend:
    BFA_API_USER=... BFA_API_PASSWORD=... python3 docs/instrumentos/bfa/cargar.py \\
        --api http://localhost:8080 --version 1 --letra-fv M --imagenes /ruta/recortes \\
        [--aprobar | --publicar]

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
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent

TEST_CODE = "BFA"
TEST_NAME = "Batería Factorial de Aptitudes"
TEST_DESCRIPTION = (
    "Batería Factorial de Aptitudes (J. Manzione) con 13 subtests puntuables, "
    "3 subtests de práctica y 18 factores baremados según las Normas Nacionales de Nicaragua 1992."
)
STRATEGY_CODE = "BFA_1992"

MAXIMOS_TEORICOS = {
    "VOC1": 35,
    "VOC2": 35,
    "VOCT": 70,
    "CV": 30,
    "FV": 999,
    "R1": 20,
    "R2": 30,
    "RT": 50,
    "S1": 40,
    "S2": 44,
    "ST": 84,
    "N1": 50,
    "N2": 20,
    "NT": 70,
    "EIV": 999,
    "EIC": 254,
    "EIG": 999,
    "AE": 200,
}

ENUNCIADOS_FIJOS = {
    "FIP": "Seleccione la figura idéntica al modelo",
    "FI": "Seleccione la figura idéntica al modelo",
    "DESP": "Seleccione la(s) figura(s) que, desplazadas o giradas en el plano, coinciden con el modelo",
    "DES": "Seleccione la(s) figura(s) que, desplazadas o giradas en el plano, coinciden con el modelo",
    "LCP": "¿Cuántos ladrillos o cubos hay en el montón?",
    "LC": "¿Cuántos ladrillos o cubos hay en el montón?",
}

# Seccion 2.- INSTRUCCIONES GENERALES del manual de J. Manzione, adaptada a pantalla.
INSTRUCCIONES_GENERALES = (
    "A continuación van a responder a una serie de pruebas. La finalidad de estas pruebas es ver "
    "cómo resuelven diferentes problemas. Cada una de las clases de problemas es importante; deben "
    "esforzarse en trabajar lo mejor que puedan. No se alarmen si encuentran una prueba más difícil "
    "que otra, o si encuentran dificultades al inicio de una prueba. Es el conjunto lo que queremos "
    "apreciar y no una prueba aislada.\n\n"
    "Marcarán todas sus respuestas directamente en la pantalla. Antes de iniciar cada prueba "
    "revisen cuidadosamente los ejemplos de sus instrucciones.\n\n"
    "A menudo las pruebas son muy largas para poder ser terminadas en el tiempo concedido. Deberán "
    "trabajar tan deprisa y tan correctamente como puedan. Si no pueden llegar a terminar estas "
    "pruebas no se inquieten; lo esencial es dar el mayor número posible de respuestas correctas. "
    "Si encuentran algunas dificultades en una pregunta no se detengan demasiado tiempo en ella; "
    "pasen a la siguiente; pueden intentar resolverlas al final si disponen aún de tiempo dentro de "
    "esa prueba.\n\n"
    "Lean cuidadosamente las instrucciones de cada prueba y cumplan exactamente lo que dicen. Cada "
    "prueba tiene su propio límite de tiempo; una vez iniciada, el cronómetro correrá en pantalla. "
    "Si tienen alguna duda antes de empezar una prueba, consulten con el examinador."
)


FV_PUNTAJE_MAXIMO = 999
FV_ENUNCIADO = (
    "Escriba palabras que empiecen por la letra que el examinador le dictará al dar la señal de inicio, "
    "una por línea."
)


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
        boundary = f"----bfa-{uuid.uuid4().hex}"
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


@dataclass
class DatosBFA:
    subtests: list[dict]
    factores: list[dict]
    items_por_subtest: dict[str, list[dict]]
    claves: dict[tuple[str, int], str]
    instrucciones: dict[str, str]
    baremos: dict[str, list[dict]]


def es_subtest_practica(subtest: dict) -> bool:
    return bool(subtest.get("practica")) or (subtest.get("regla") or {}).get("modo") == "PRACTICA"


def imagenes_requeridas(subtests: list[dict]) -> set[str]:
    requeridas: set[str] = set()
    por_codigo = {s["codigo"]: s for s in subtests}
    for code in ("FIP", "FI", "DESP", "DES"):
        sub = por_codigo[code]
        inicio, fin = sub["items"]
        for num in range(inicio, fin + 1):
            base = f"{code}-{num:02d}"
            requeridas.add(f"{base}.png")
            for opt in sub["opciones"]:
                requeridas.add(f"{base}-{opt}.png")
    for code in ("LCP", "LC"):
        sub = por_codigo[code]
        for num in range(sub["items"][0], sub["items"][1] + 1):
            requeridas.add(f"{code}-{num:02d}.png")
    for num in range(por_codigo["NO"]["items"][0], por_codigo["NO"]["items"][1] + 1):
        requeridas.add(f"NO-{num:02d}.png")
    for num in range(75, 79):
        requeridas.add(f"NP-{num:02d}.png")
    return requeridas


def leer_claves(ruta: Path, errores: list[str]) -> dict[tuple[str, int], str]:
    claves: dict[tuple[str, int], str] = {}
    if not ruta.is_file():
        errores.append(f"Falta archivo obligatorio: {ruta}")
        return claves
    with ruta.open("r", encoding="utf-8", newline="") as archivo:
        lector = csv.DictReader(archivo)
        esperado = ["subtest", "numero", "clave"]
        if lector.fieldnames != esperado:
            errores.append(f"{ruta}: cabecera invalida {lector.fieldnames}, se esperaba {esperado}")
            return claves
        for num_linea, fila in enumerate(lector, start=2):
            sub = (fila.get("subtest") or "").strip()
            num_raw = (fila.get("numero") or "").strip()
            clave = (fila.get("clave") or "").strip()
            if not sub or not num_raw or not clave:
                errores.append(f"{ruta}:{num_linea}: fila incompleta {fila}")
                continue
            try:
                numero = int(num_raw)
            except ValueError:
                errores.append(f"{ruta}:{num_linea}: numero invalido '{num_raw}'")
                continue
            llave = (sub, numero)
            if llave in claves:
                errores.append(f"{ruta}:{num_linea}: clave duplicada para {sub}-{numero:02d}")
            claves[llave] = clave
    return claves


def leer_items_subtest(subtest: dict, ruta: Path, errores: list[str]) -> list[dict]:
    codigo = subtest["codigo"]
    if not ruta.is_file():
        errores.append(f"Falta CSV de items del subtest {codigo}: {ruta}")
        return []

    filas: list[dict] = []
    esperado_header = ["numero", "enunciado"] + subtest["opciones"]
    with ruta.open("r", encoding="utf-8", newline="") as archivo:
        lector = csv.reader(archivo)
        try:
            header = next(lector)
        except StopIteration:
            errores.append(f"{ruta}: archivo vacio, se esperaba cabecera {esperado_header}")
            return []
        if header != esperado_header:
            errores.append(f"{ruta}: cabecera invalida {header}, se esperaba {esperado_header}")
            return []

        numeros: list[int] = []
        for num_linea, row in enumerate(lector, start=2):
            if not row or all(not c.strip() for c in row):
                continue
            if len(row) != len(esperado_header):
                errores.append(
                    f"{ruta}:{num_linea}: se esperaban {len(esperado_header)} columnas y hay {len(row)}"
                )
                continue
            try:
                numero = int(row[0].strip())
            except ValueError:
                errores.append(f"{ruta}:{num_linea}: numero de item invalido '{row[0]}'")
                continue
            enunciado = row[1].strip()
            opciones = {opt: row[2 + idx].strip() for idx, opt in enumerate(subtest["opciones"])}

            if codigo not in ("FIP", "FI", "DESP", "DES", "LCP", "LC", "NO") and not (
                codigo == "NP" and 75 <= numero <= 78
            ):
                if not enunciado:
                    errores.append(f"{ruta}:{num_linea} ({codigo}-{numero:02d}): falta enunciado")

            if subtest["tipo_item"] != "COMPARACION_IMAGENES":
                for opt, texto in opciones.items():
                    if not texto:
                        errores.append(
                            f"{ruta}:{num_linea} ({codigo}-{numero:02d}): falta texto de opcion {opt}"
                        )

            numeros.append(numero)
            filas.append({"numero": numero, "enunciado": enunciado, "opciones": opciones})

    inicio, fin = subtest["items"]
    esperado_nums = list(range(inicio, fin + 1))
    if numeros != esperado_nums:
        faltan = sorted(set(esperado_nums) - set(numeros))
        sobran = sorted(set(numeros) - set(esperado_nums))
        detalle = []
        if faltan:
            detalle.append(f"faltan {faltan[:10]}{'...' if len(faltan) > 10 else ''}")
        if sobran:
            detalle.append(f"sobran {sobran[:10]}{'...' if len(sobran) > 10 else ''}")
        if not faltan and not sobran:
            detalle.append("orden no consecutivo o duplicados")
        errores.append(
            f"{ruta}: rango de items de {codigo} invalido (esperado {inicio}..{fin}: {', '.join(detalle)})"
        )

    return filas


PASO_DECIMAL = Decimal("0.01")


def _parse_decimal(raw: str) -> Decimal:
    valor = Decimal(raw.strip())
    if not valor.is_finite():
        raise InvalidOperation("valor no finito")
    return valor


def leer_baremos(ruta: Path, factores: list[dict], errores: list[str]) -> dict[str, list[dict]]:
    por_factor: dict[str, list[dict]] = {}
    if not ruta.is_file():
        errores.append(f"Falta archivo obligatorio: {ruta}")
        return por_factor

    with ruta.open("r", encoding="utf-8", newline="") as archivo:
        lector = csv.DictReader(archivo)
        esperado = ["factor", "minimo", "maximo", "percentil", "categoria", "orden"]
        if lector.fieldnames != esperado:
            errores.append(f"{ruta}: cabecera invalida {lector.fieldnames}, se esperaba {esperado}")
            return por_factor
        for num_linea, fila in enumerate(lector, start=2):
            factor = (fila.get("factor") or "").strip()
            categoria = (fila.get("categoria") or "").strip()
            try:
                minimo = _parse_decimal(fila.get("minimo") or "")
                maximo = _parse_decimal(fila.get("maximo") or "")
                percentil = int((fila.get("percentil") or "").strip())
                orden = int((fila.get("orden") or "").strip())
            except (ValueError, InvalidOperation):
                errores.append(f"{ruta}:{num_linea}: valores numericos invalidos {fila}")
                continue
            if not factor or not categoria:
                errores.append(f"{ruta}:{num_linea}: factor o categoria vacios")
                continue
            por_factor.setdefault(factor, []).append(
                {
                    "minimo": minimo,
                    "maximo": maximo,
                    "percentil": percentil,
                    "categoria": categoria,
                    "orden": orden,
                }
            )

    codigos_esperados = [f["codigo"] for f in factores]
    faltan_factores = [c for c in codigos_esperados if c not in por_factor]
    if faltan_factores:
        errores.append(f"{ruta}: faltan factores en baremos.csv: {', '.join(faltan_factores)}")

    for factor, rangos in por_factor.items():
        rangos.sort(key=lambda r: r["orden"])
        ordenes = [r["orden"] for r in rangos]
        if ordenes != list(range(1, len(rangos) + 1)):
            errores.append(f"{ruta}: {factor} tiene ordenes no consecutivos {ordenes}")
            continue
        if rangos[0]["minimo"] != Decimal(0):
            errores.append(f"{ruta}: {factor} debe iniciar en 0 y comienza en {rangos[0]['minimo']}")
        max_esperado = MAXIMOS_TEORICOS.get(factor)
        if max_esperado is not None and rangos[-1]["maximo"] != Decimal(max_esperado):
            errores.append(
                f"{ruta}: {factor} debe terminar en {max_esperado} y termina en {rangos[-1]['maximo']}"
            )
        for i in range(len(rangos) - 1):
            a, b = rangos[i], rangos[i + 1]
            if a["minimo"] > a["maximo"]:
                errores.append(f"{ruta}: {factor} orden {a['orden']} minimo > maximo")
            if b["percentil"] <= a["percentil"]:
                errores.append(
                    f"{ruta}: {factor} percentil no creciente Pc {a['percentil']} -> Pc {b['percentil']}"
                )
            if b["minimo"] <= a["maximo"]:
                errores.append(
                    f"{ruta}: {factor} solape Pc {a['percentil']} [{a['minimo']},{a['maximo']}] "
                    f"con Pc {b['percentil']} [{b['minimo']},{b['maximo']}]"
                )
            elif b["minimo"] - a["maximo"] > PASO_DECIMAL:
                errores.append(
                    f"{ruta}: {factor} hueco entre Pc {a['percentil']} [{a['minimo']},{a['maximo']}] "
                    f"y Pc {b['percentil']} [{b['minimo']},{b['maximo']}]"
                )

    return por_factor


def cargar_y_validar(base_dir: Path, imagenes_dir: Path | None) -> DatosBFA:
    errores: list[str] = []

    ruta_subtests = base_dir / "subtests.json"
    if not ruta_subtests.is_file():
        raise ValueError(f"Falta archivo obligatorio: {ruta_subtests}")

    config = json.loads(ruta_subtests.read_text(encoding="utf-8"))
    subtests = config.get("subtests") or []
    factores = config.get("factores") or []
    if len(subtests) != 16:
        errores.append(f"{ruta_subtests}: se esperaban 16 subtests y hay {len(subtests)}")
    if len(factores) != 18:
        errores.append(f"{ruta_subtests}: se esperaban 18 factores y hay {len(factores)}")

    subtests = sorted(subtests, key=lambda s: s["orden"])
    ordenes_sub = [s["orden"] for s in subtests]
    if ordenes_sub != list(range(1, len(subtests) + 1)):
        errores.append(f"{ruta_subtests}: ordenes de subtest no consecutivos: {ordenes_sub}")

    claves = leer_claves(base_dir / "claves.csv", errores)

    items_por_subtest: dict[str, list[dict]] = {}
    instrucciones: dict[str, str] = {}
    items_esperados_clave: set[tuple[str, int]] = set()

    for sub in subtests:
        codigo = sub["codigo"]
        regla = sub.get("regla") or {}
        es_practica = es_subtest_practica(sub)
        if es_practica:
            if sub.get("practica") is not True:
                errores.append(f"{ruta_subtests}: subtest de practica {codigo} debe tener 'practica': true")
            if regla != {"modo": "PRACTICA"}:
                errores.append(
                    f"{ruta_subtests}: subtest de practica {codigo} debe tener regla {{\"modo\": \"PRACTICA\"}}"
                )
            if sub.get("tiempo_segundos") is not None:
                errores.append(
                    f"{ruta_subtests}: subtest de practica {codigo} debe tener tiempo_segundos null"
                )

        ruta_inst = base_dir / "instrucciones" / f"{codigo}.md"
        if not ruta_inst.is_file():
            errores.append(f"Falta archivo de instrucciones de {codigo}: {ruta_inst}")
        else:
            texto_inst = ruta_inst.read_text(encoding="utf-8").strip()
            if not texto_inst:
                errores.append(f"{ruta_inst}: instrucciones vacias")
            elif codigo == "FV" and "{letra}" in texto_inst:
                errores.append(
                    f"{ruta_inst}: las instrucciones de FV no deben incluir '{{letra}}' para no revelar la letra antes del inicio"
                )
            else:
                instrucciones[codigo] = texto_inst

        if codigo == "FV":
            items_por_subtest[codigo] = []
            continue

        ruta_items = base_dir / "items" / f"{codigo}.csv"
        items_sub = leer_items_subtest(sub, ruta_items, errores)
        items_por_subtest[codigo] = items_sub

        if es_practica:
            continue

        inicio, fin = sub["items"]
        opciones_validas = set(sub["opciones"])
        for num in range(inicio, fin + 1):
            items_esperados_clave.add((codigo, num))
            clave = claves.get((codigo, num))
            if clave is None:
                errores.append(f"claves.csv: falta clave para {codigo}-{num:02d}")
                continue
            if sub["tipo_respuesta"] == "OPCION_MULTIPLE":
                partes = [p.strip().upper() for p in clave.split(",") if p.strip()]
                if not partes or len(partes) != len(set(partes)) or not set(partes).issubset(opciones_validas):
                    errores.append(
                        f"claves.csv: clave invalida '{clave}' para {codigo}-{num:02d} "
                        f"(opciones validas: {sorted(opciones_validas)})"
                    )
            else:
                if clave.strip().upper() not in opciones_validas:
                    errores.append(
                        f"claves.csv: clave invalida '{clave}' para {codigo}-{num:02d} "
                        f"(opciones validas: {sorted(opciones_validas)})"
                    )

    claves_sobrantes = set(claves.keys()) - items_esperados_clave
    if claves_sobrantes:
        muestra = [f"{s}-{n:02d}" for s, n in sorted(claves_sobrantes)[:10]]
        errores.append(f"claves.csv: claves sobrantes fuera de subtests.json: {', '.join(muestra)}")

    baremos = leer_baremos(base_dir / "baremos.csv", factores, errores)

    if imagenes_dir is not None:
        if not imagenes_dir.is_dir():
            errores.append(f"No existe el directorio de imagenes: {imagenes_dir}")
        else:
            requeridas = sorted(imagenes_requeridas(subtests))
            faltantes_img = [
                nombre
                for nombre in requeridas
                if not (imagenes_dir / nombre).is_file() or (imagenes_dir / nombre).stat().st_size == 0
            ]
            if faltantes_img:
                muestra = ", ".join(faltantes_img[:15])
                extra = f" (y {len(faltantes_img) - 15} mas)" if len(faltantes_img) > 15 else ""
                errores.append(
                    f"Faltan {len(faltantes_img)} imagen(es) requerida(s) en {imagenes_dir}: {muestra}{extra}"
                )

    if errores:
        detalle = "\n".join(f"  - {e}" for e in errores)
        raise ValueError(f"Validacion de BFA fallida ({len(errores)} problema(s)):\n{detalle}")

    return DatosBFA(
        subtests=subtests,
        factores=factores,
        items_por_subtest=items_por_subtest,
        claves=claves,
        instrucciones=instrucciones,
        baremos=baremos,
    )


def find_strategy_id(api: Api) -> int:
    for strategy in api.call("GET", "/scoring/strategies") or []:
        if field(strategy, "code", "codigo") == STRATEGY_CODE:
            if not strategy.get("implemented"):
                raise ApiError(
                    f"La estrategia {STRATEGY_CODE} existe pero no esta implementada en este backend"
                )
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
    created = api.call(
        "POST",
        "/tests",
        {"code": TEST_CODE, "name": TEST_NAME, "description": TEST_DESCRIPTION},
    )
    print(f"Test {TEST_CODE} creado: id {created['id']}")
    return int(created["id"])


def load(
    api: Api,
    datos: DatosBFA,
    version_number: str,
    letra_fv: str,
    imagenes_dir: Path,
) -> int:
    strategy_id = find_strategy_id(api)
    test_id = find_or_create_test(api)

    version = api.call(
        "POST",
        f"/tests/{test_id}/versions",
        {
            "number": version_number,
            "strategyId": strategy_id,
            "instructions": INSTRUCCIONES_GENERALES,
            "timeLimitSeconds": None,
            "randomizeSubtests": False,
            "randomizeItems": False,
        },
    )
    version_id = int(version["id"])
    print(f"Version {version_number} creada: id {version_id}")

    for sub in datos.subtests:
        codigo = sub["codigo"]
        es_practica = es_subtest_practica(sub)
        instrucciones_sub = datos.instrucciones[codigo]

        subtest_resp = api.call(
            "POST",
            f"/test-versions/{version_id}/subtests",
            {
                "code": codigo,
                "name": sub["nombre"],
                "instructions": instrucciones_sub,
                "order": sub["orden"],
                "timeLimitSeconds": sub["tiempo_segundos"],
                "randomizeItems": False,
                "randomizeOptions": False,
                "required": True,
            },
        )
        subtest_id = int(subtest_resp["id"])

        parametros = dict(sub["regla"])
        if codigo == "FV":
            parametros["letra"] = letra_fv
        regla = api.call(
            "POST",
            f"/subtests/{subtest_id}/scoring-rules",
            {
                "strategyId": strategy_id,
                "ruleType": "CLAVE_ITEM",
                "itemId": None,
                "priority": 1,
                "parametersJson": json.dumps(parametros, ensure_ascii=False),
                "observation": f"Regla de calificación del subtest {codigo}",
                "active": True,
            },
        )
        rule_id = int(regla["id"])

        if codigo == "FV":
            item_resp = api.call(
                "POST",
                f"/subtests/{subtest_id}/items",
                {
                    "code": "FV-01",
                    "itemType": sub["tipo_item"],
                    "responseType": sub["tipo_respuesta"],
                    # El enunciado viaja con la evaluacion antes de iniciar el subtest: no lleva la letra.
                    # Como en la aplicacion en papel, el examinador la dicta al dar la senal de inicio;
                    # la regla la conserva para el conteo orientativo de la revision manual.
                    "prompt": FV_ENUNCIADO,
                    "order": 1,
                    "baseScore": 1,
                    "required": True,
                },
            )
            item_id = int(item_resp["id"])
            api.call(
                "POST",
                f"/items/{item_id}/answer-key",
                {
                    "ruleId": rule_id,
                    # El revisor asigna el numero de palabras validas; el backend no admite un
                    # puntaje de revision mayor al de la clave, por eso vale el maximo teorico de FV.
                    "score": FV_PUNTAJE_MAXIMO,
                    "requiresManualReview": True,
                },
            )
            print("  Subtest FV: 1 item (FV-01) con revision manual")
            continue

        items_sub = datos.items_por_subtest[codigo]
        for row in items_sub:
            numero = row["numero"]
            item_code = f"{codigo}-{numero:02d}"
            ruta_img_item = imagenes_dir / f"{item_code}.png"
            tiene_img_item = ruta_img_item.is_file()

            tipo_item = (
                "TEXTO_E_IMAGEN"
                if sub["tipo_item"] == "SOLO_TEXTO" and tiene_img_item
                else sub["tipo_item"]
            )
            enunciado = ENUNCIADOS_FIJOS.get(codigo) or row["enunciado"] or None

            item_resp = api.call(
                "POST",
                f"/subtests/{subtest_id}/items",
                {
                    "code": item_code,
                    "itemType": tipo_item,
                    "responseType": sub["tipo_respuesta"],
                    "prompt": enunciado,
                    "order": numero,
                    "baseScore": 1,
                    "required": True,
                },
            )
            item_id = int(item_resp["id"])

            if tiene_img_item:
                api.upload_multipart(
                    f"/items/{item_id}/images",
                    ruta_img_item,
                    fields={
                        "order": "1",
                        "altText": f"Imagen del ítem {item_code}",
                        "role": "ENUNCIADO",
                    },
                )

            option_ids: dict[str, int] = {}
            for opt_order, opt_code in enumerate(sub["opciones"], start=1):
                texto_opt = row["opciones"][opt_code] or f"Figura {opt_code}"
                opt_resp = api.call(
                    "POST",
                    f"/items/{item_id}/options",
                    {"code": opt_code, "text": texto_opt, "order": opt_order},
                )
                opt_id = int(opt_resp["id"])
                option_ids[opt_code] = opt_id

                ruta_img_opt = imagenes_dir / f"{item_code}-{opt_code}.png"
                if ruta_img_opt.is_file():
                    api.upload_multipart(
                        f"/options/{opt_id}/images",
                        ruta_img_opt,
                        fields={
                            "order": "1",
                            "altText": f"Opción {opt_code} del ítem {item_code}",
                        },
                    )

            if not es_practica:
                clave = datos.claves[(codigo, numero)].strip().upper()
                if sub["tipo_respuesta"] == "OPCION_MULTIPLE":
                    codigos_clave = ",".join(p.strip() for p in clave.split(",") if p.strip())
                    api.call(
                        "POST",
                        f"/items/{item_id}/answer-key",
                        {
                            "ruleId": rule_id,
                            "expectedText": codigos_clave,
                            "score": 1,
                            "requiresManualReview": False,
                        },
                    )
                else:
                    api.call(
                        "POST",
                        f"/items/{item_id}/answer-key",
                        {
                            "ruleId": rule_id,
                            "correctOptionId": option_ids[clave],
                            "score": 1,
                            "requiresManualReview": False,
                        },
                    )

        etiqueta = " (practica)" if es_practica else ""
        print(f"  Subtest {codigo}{etiqueta}: {len(items_sub)} items cargados")

    dimension_ids: dict[str, int] = {}
    for order, factor in enumerate(datos.factores, start=1):
        cod_factor = factor["codigo"]
        formula = factor.get("formula")
        desc = f"Fórmula: {formula}" if formula else None
        dim = api.call(
            "POST",
            f"/test-versions/{version_id}/dimensions",
            {
                "code": cod_factor,
                "name": factor["nombre"],
                "description": desc,
                "subtestId": None,
                "order": order,
                "minScore": 0,
                "maxScore": MAXIMOS_TEORICOS[cod_factor],
                "active": True,
            },
        )
        dimension_ids[cod_factor] = int(dim["id"])
    print(f"Escalas creadas ({len(dimension_ids)}): {', '.join(dimension_ids)}")

    for factor in datos.factores:
        cod_factor = factor["codigo"]
        baremo = api.call(
            "POST",
            "/baremos",
            {
                "versionId": version_id,
                "dimensionId": dimension_ids[cod_factor],
                "code": f"NIC92-{cod_factor}",
                "name": f"Normas nacionales Nicaragua 1992 — {cod_factor}",
                "normativeGroup": "Población nacional, Nicaragua 1992",
            },
        )
        baremo_id = int(baremo["id"])
        for rango in datos.baremos[cod_factor]:
            min_val = rango["minimo"]
            max_val = rango["maximo"]
            api.call(
                "POST",
                f"/baremos/{baremo_id}/ranges",
                {
                    "minScore": int(min_val) if min_val == min_val.to_integral_value() else float(min_val),
                    "maxScore": int(max_val) if max_val == max_val.to_integral_value() else float(max_val),
                    "percentile": rango["percentil"],
                    "category": rango["categoria"],
                    "order": rango["orden"],
                },
            )
    print(f"Baremos creados ({len(datos.factores)}): NIC92-<factor>")

    return version_id


def validar_letra_fv(valor: str) -> str:
    limpio = valor.strip().upper()
    if len(limpio) != 1 or not limpio.isalpha():
        raise argparse.ArgumentTypeError(f"--letra-fv debe ser una sola letra y vino '{valor}'")
    return limpio


def main() -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--api", default=os.environ.get("BFA_API_URL", "http://localhost:8080"))
    parser.add_argument("--version", default="1", help="numero de la version a crear (por defecto 1)")
    parser.add_argument(
        "--letra-fv",
        type=validar_letra_fv,
        help="letra dictada para Fluidez Verbal (obligatoria en carga)",
    )
    parser.add_argument(
        "--imagenes",
        type=Path,
        help="directorio con los PNG recortados <SUB>-<nn>.png y <SUB>-<nn>-<L>.png (obligatoria en carga)",
    )
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--aprobar", action="store_true", help="aprueba la version al terminar")
    group.add_argument("--publicar", action="store_true", help="aprueba y publica la version al terminar")
    parser.add_argument(
        "--solo-validar",
        action="store_true",
        help="valida todos los archivos locales (y las imagenes si se pasa --imagenes) sin llamar a la API",
    )
    args = parser.parse_args()

    try:
        datos = cargar_y_validar(BASE_DIR, args.imagenes)
    except ValueError as error:
        print(f"Error de validacion:\n{error}", file=sys.stderr)
        return 1

    total_items = sum(len(v) for v in datos.items_por_subtest.values()) + 1
    total_rangos = sum(len(v) for v in datos.baremos.values())
    print(
        f"Validacion exitosa: {len(datos.subtests)} subtests, {total_items} items, "
        f"{len(datos.factores)} escalas, {total_rangos} rangos de baremo."
    )
    if args.solo_validar:
        return 0

    if not args.letra_fv:
        print("Error: --letra-fv es obligatoria en carga real", file=sys.stderr)
        return 2
    if args.imagenes is None:
        print("Error: --imagenes es obligatoria en carga real", file=sys.stderr)
        return 2

    username = os.environ.get("BFA_API_USER")
    password = os.environ.get("BFA_API_PASSWORD")
    if not username or not password:
        print("Define BFA_API_USER y BFA_API_PASSWORD", file=sys.stderr)
        return 2

    api = Api(args.api)
    try:
        api.login(username, password)
        version_id = load(api, datos, args.version, args.letra_fv, args.imagenes)
        if args.aprobar or args.publicar:
            api.call("POST", f"/test-versions/{version_id}/approve")
            print(f"Version {version_id} aprobada")
        if args.publicar:
            api.call("POST", f"/test-versions/{version_id}/publish")
            print(f"Version {version_id} publicada")
        print(
            f"Letra de Fluidez Verbal: «{args.letra_fv}». El aplicador no puede leer la regla (403): "
            "comuníquesela en privado antes de la sesión; no la escriba en instrucciones ni enunciados."
        )
    except ApiError as error:
        print(f"Error de la API: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
