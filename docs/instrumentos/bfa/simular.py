#!/usr/bin/env python3
"""Aplica protocolos ficticios a una version publicada de BFA y compara puntajes y percentiles.

Para cada protocolo (alto, medio, bajo, parcial):
  1. Crea una sesion, configura sus subtests en orden con su tiempo limite desde subtests.json
     (16 en alto/medio/bajo incluyendo las 3 practicas sin limite; 5 en parcial: FIP, FI,
     DESP, DES y FV), la activa y asigna un participante.
  2. Responde de forma determinista por la API del participante (incluyendo los items de practica
     para comprobar que no puntuan, aciertos, errores, respuestas en blanco, items omitidos y en
     DES selecciones con letras extra).
  3. Responde FV-01 como texto abierto, finaliza el intento y ejecuta POST /attempts/{id}/score.
  4. Consulta GET /manual-review/pending y resuelve la revision manual de FV-01 con un puntaje
     fijo mediante PUT /manual-review/{reviewId}.
  5. Obtiene GET /attempts/{id}/detailed-result y compara los factores emitidos (puntaje
     directo, percentil y ausencia de factores no disponibles) contra un calculo independiente
     en Python basado en claves.csv, subtests.json y baremos.csv.

Uso (con el backend corriendo y una version publicada):
  BFA_API_USER=... BFA_API_PASSWORD=... python3 docs/instrumentos/bfa/simular.py \\
      --version-id 123 --participante <uuid> [--participante <uuid> ...]

Solo usa la biblioteca estandar de Python 3.10+.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import sys
from decimal import Decimal
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from cargar import (  # noqa: E402
    BASE_DIR,
    Api,
    ApiError,
    es_subtest_practica,
    field,
    leer_baremos,
    leer_claves,
)

PROTOCOLOS = ["alto", "medio", "bajo", "parcial"]
SUBTESTS_PARCIAL = ["FIP", "FI", "DESP", "DES", "FV"]

COMPUESTOS = [
    ("VOCT", [("VOC1", 1), ("VOC2", 1)]),
    ("RT", [("R1", 1), ("R2", 1)]),
    ("ST", [("S1", 1), ("S2", 1)]),
    ("NT", [("N1", 1), ("N2", 1)]),
    ("EIV", [("CV", 2), ("VOCT", 1), ("FV", 1)]),
    ("EIC", [("RT", 2), ("ST", 1), ("NT", 1)]),
    ("AE", [("RT", 2), ("CV", 1), ("VOCT", 1)]),
    ("EIG", [("EIV", 1), ("EIC", 1)]),
]

FV_TEXTOS = {
    "alto": "mesa\nmano\nmar\nmonte\nmundo\nmusica\nmadera\nmango\nmiel\nmoneda",
    "medio": "mesa\nmano\nmar\nmonte\nmundo",
    "bajo": "mesa",
    "parcial": "mesa\nmano\nmar\nmonte\nmundo",
}

FV_PUNTAJES_DEFECTO = {
    "alto": 58,
    "medio": 38,
    "bajo": 15,
    "parcial": 38,
}


def elegir_respuesta(
    protocolo: str,
    sub_code: str,
    idx: int,
    opciones: list[str],
    clave: str,
    es_practica: bool = False,
    tipo_respuesta: str | None = None,
) -> list[str] | None:
    """Devuelve codigos de opcion seleccionados, [] para blanco o None para omitido."""
    if es_practica:
        if tipo_respuesta == "OPCION_MULTIPLE":
            return [opciones[idx % len(opciones)], opciones[(idx + 2) % len(opciones)]]
        return [opciones[idx % len(opciones)]]

    patron = "medio" if protocolo == "parcial" else protocolo

    if sub_code == "DES":
        correctas = sorted(p.strip().upper() for p in clave.split(",") if p.strip())
        incorrectas = [o for o in opciones if o not in correctas]
        if patron == "alto":
            if idx % 6 == 0:
                return []
            if idx % 6 == 1:
                return None
            if idx % 6 == 2 and incorrectas:
                return correctas + [incorrectas[0]]
            return correctas
        if patron == "medio":
            mod = idx % 5
            if mod == 0:
                return correctas
            if mod == 1:
                return [correctas[0]]
            if mod == 2 and incorrectas:
                return correctas + [incorrectas[0]]
            if mod == 3:
                return []
            return [incorrectas[0]] if incorrectas else []
        # bajo: fuerza A - E < 0 -> 0 en S2
        mod = idx % 4
        if mod == 0:
            return [correctas[0]] + incorrectas[:2]
        if mod == 1:
            return [incorrectas[0]] if incorrectas else []
        if mod == 2:
            return []
        return None

    incorrecta = next(o for o in opciones if o != clave)

    if patron == "alto":
        if idx == 0:
            return [incorrecta]
        if idx == 1:
            return []
        if idx == 2:
            return None
        return [clave]

    if patron == "medio":
        mod = idx % 4
        if mod in (0, 1):
            return [clave]
        if mod == 2:
            return [incorrecta]
        return [] if idx % 8 == 3 else None

    # bajo (en NS/NM produce A - E < 0 -> 0 en N1)
    if sub_code in ("NS", "NM"):
        if idx == 0:
            return [clave]
        mod = idx % 4
        if mod in (1, 2):
            return [incorrecta]
        return [] if mod == 3 else None

    mod = idx % 5
    if mod == 0:
        return [clave]
    if mod in (1, 2, 3):
        return [incorrecta]
    return [] if idx % 10 == 4 else None


def generar_protocolo(
    protocolo: str,
    subtests_sesion: list[dict],
    claves: dict[tuple[str, int], str],
) -> dict[str, dict[int, list[str] | None]]:
    respuestas: dict[str, dict[int, list[str] | None]] = {}
    for sub in subtests_sesion:
        codigo = sub["codigo"]
        if codigo == "FV":
            continue
        es_practica = es_subtest_practica(sub)
        inicio, fin = sub["items"]
        por_item: dict[int, list[str] | None] = {}
        for idx, numero in enumerate(range(inicio, fin + 1)):
            clave = "" if es_practica else claves[(codigo, numero)].strip().upper()
            por_item[numero] = elegir_respuesta(
                protocolo,
                codigo,
                idx,
                sub["opciones"],
                clave,
                es_practica=es_practica,
                tipo_respuesta=sub["tipo_respuesta"],
            )
        respuestas[codigo] = por_item
    return respuestas


def calcular_esperado(
    respuestas: dict[str, dict[int, list[str] | None]],
    fv_score: int | None,
    subtests: list[dict],
    claves: dict[tuple[str, int], str],
    baremos: dict[str, list[dict]],
) -> tuple[dict[str, tuple[Decimal, Decimal | None]], Decimal]:
    """Implementacion independiente en Python de las reglas BFA_1992 y baremos NIC92."""

    def aciertos_simples(sub: dict) -> int:
        sub_code = sub["codigo"]
        inicio, fin = sub["items"]
        por_item = respuestas.get(sub_code) or {}
        total = 0
        for num in range(inicio, fin + 1):
            sel = por_item.get(num)
            if sel and len(sel) == 1 and sel[0] == claves[(sub_code, num)].strip().upper():
                total += 1
        return total

    subtests_por_factor: dict[str, list[dict]] = {}
    administrados: set[str] = set()
    for sub in subtests:
        if es_subtest_practica(sub):
            continue
        codigo = sub["codigo"]
        factor = sub["regla"]["factor"]
        subtests_por_factor.setdefault(factor, []).append(sub)
        if codigo == "FV":
            if fv_score is not None:
                administrados.add("FV")
        else:
            por_item = respuestas.get(codigo) or {}
            if any(sel is not None for sel in por_item.values()):
                administrados.add(codigo)

    directos: dict[str, int] = {}
    for factor, subs_factor in subtests_por_factor.items():
        if not all(s["codigo"] in administrados for s in subs_factor):
            continue
        regla = subs_factor[0]["regla"]
        modo = regla["modo"]
        if modo == "REVISION_MANUAL":
            if fv_score is not None:
                directos[factor] = fv_score
        elif modo == "ACIERTOS":
            directos[factor] = sum(aciertos_simples(s) for s in subs_factor)
        elif modo == "ACIERTOS_MENOS_ERRORES" and regla.get("unidad") == "OPCION":
            aciertos = 0
            errores = 0
            for s in subs_factor:
                sub_code = s["codigo"]
                por_item = respuestas.get(sub_code) or {}
                for num in range(s["items"][0], s["items"][1] + 1):
                    sel = set(por_item.get(num) or [])
                    clave_set = {
                        p.strip().upper() for p in claves[(sub_code, num)].split(",") if p.strip()
                    }
                    aciertos += len(sel & clave_set)
                    errores += len(sel - clave_set)
            directos[factor] = max(0, aciertos - errores)
        elif modo == "ACIERTOS_MENOS_ERRORES":
            aciertos = 0
            errores = 0
            for s in subs_factor:
                sub_code = s["codigo"]
                por_item = respuestas.get(sub_code) or {}
                for num in range(s["items"][0], s["items"][1] + 1):
                    sel = por_item.get(num)
                    if not sel:
                        continue
                    if len(sel) == 1 and sel[0] == claves[(sub_code, num)].strip().upper():
                        aciertos += 1
                    else:
                        errores += 1
            directos[factor] = max(0, aciertos - errores)

    suma_bases = sum(directos.values())

    for comp_code, terminos in COMPUESTOS:
        if all(f in directos for f, _ in terminos):
            directos[comp_code] = sum(directos[f] * peso for f, peso in terminos)

    total_esperado = Decimal(directos["EIG"]) if "EIG" in directos else Decimal(suma_bases)

    esperado: dict[str, tuple[Decimal, Decimal | None]] = {}
    for factor, valor in directos.items():
        puntaje = Decimal(str(valor))
        pc: Decimal | None = None
        for rango in baremos[factor]:
            if Decimal(str(rango["minimo"])) <= puntaje <= Decimal(str(rango["maximo"])):
                pc = Decimal(str(rango["percentil"]))
                break
        esperado[factor] = (puntaje, pc)
    return esperado, total_esperado


def run(
    api: Api,
    version_id: int,
    participant: str,
    protocolo: str,
    fv_score: int,
    subtests_spec: list[dict],
    factores_spec: list[dict],
    claves: dict[tuple[str, int], str],
    baremos: dict[str, list[dict]],
) -> bool:
    subtests_api = api.call("GET", f"/test-versions/{version_id}/subtests") or []
    subtests_api = sorted(subtests_api, key=lambda s: int(field(s, "order", "numeroOrden")))
    if len(subtests_api) != len(subtests_spec):
        raise ApiError(
            f"La version {version_id} tiene {len(subtests_api)} subtests, se esperaban {len(subtests_spec)}"
        )

    sub_spec_by_code = {s["codigo"]: s for s in subtests_spec}
    if protocolo == "parcial":
        permitidos = set(SUBTESTS_PARCIAL)
        subtests_sesion_api = [
            s for s in subtests_api if field(s, "code", "codigoSubtest") in permitidos
        ]
    else:
        subtests_sesion_api = subtests_api
    subtests_sesion_spec = [
        sub_spec_by_code[field(s, "code", "codigoSubtest")] for s in subtests_sesion_api
    ]

    dimensions_api = api.call("GET", f"/test-versions/{version_id}/dimensions") or []
    code_by_dim_id = {
        int(d["id"]): field(d, "code", "codigoDimension")
        for d in dimensions_api
        if field(d, "code", "codigoDimension")
    }
    code_by_name = {f["nombre"]: f["codigo"] for f in factores_spec}

    stamp = dt.datetime.now().strftime("%H%M%S%f")[:10]
    session = api.call(
        "POST",
        "/sesiones",
        {
            "versionTestId": version_id,
            "code": f"BFA-{protocolo[:3].upper()}-{stamp}",
            "name": f"BFA protocolo {protocolo}",
            "scheduledStart": dt.datetime.now().replace(microsecond=0).isoformat(),
        },
    )
    session_id = int(session["id"])
    api.call(
        "PUT",
        f"/sesiones/{session_id}/subtests?mode=replace",
        [
            {
                "subtestId": int(s["id"]),
                "order": idx,
                "timeLimitSeconds": sub_spec_by_code[field(s, "code", "codigoSubtest")][
                    "tiempo_segundos"
                ],
            }
            for idx, s in enumerate(subtests_sesion_api, start=1)
        ],
    )
    api.call("POST", f"/sesiones/{session_id}/activar")
    assignment = api.call("POST", f"/sesiones/{session_id}/asignaciones", {"participantId": participant})
    assignment_id = int(assignment["assignmentId"])

    participant_api = Api(api.base_url)
    access = participant_api.call(
        "POST",
        "/acceso-participante/validar",
        {"assignmentId": assignment_id, "token": assignment["rawToken"]},
    )
    participant_api.token = access["token"] if "token" in access else access["accessToken"]
    attempt = participant_api.call(
        "POST", "/evaluacion-participante/iniciar", {"assignmentId": assignment_id}
    )
    attempt_id = int(attempt["id"])

    respuestas = generar_protocolo(protocolo, subtests_sesion_spec, claves)
    tiene_fv = False

    for sub_api in subtests_sesion_api:
        sub_id = int(sub_api["id"])
        sub_code = field(sub_api, "code", "codigoSubtest")
        participant_api.call("POST", f"/intentos/{attempt_id}/subtests/{sub_id}/iniciar")
        payload = participant_api.call("GET", f"/intentos/{attempt_id}/subtests/{sub_id}/items")
        items = payload["items"] if isinstance(payload, dict) else payload

        if sub_code == "FV":
            tiene_fv = True
            item_fv = items[0]
            participant_api.call(
                "PUT",
                f"/intentos/{attempt_id}/items/{item_fv['itemId']}/respuesta",
                {
                    "itemId": item_fv["itemId"],
                    "selectedOptionIds": [],
                    "textAnswer": FV_TEXTOS[protocolo],
                    "timeUsedSeconds": 30,
                },
            )
        else:
            por_item = respuestas[sub_code]
            for item in items:
                numero = int(item["code"].split("-")[-1])
                seleccion = por_item[numero]
                if seleccion is None:
                    continue
                opt_by_code = {o["code"]: int(o["optionId"]) for o in item["options"]}
                selected_ids = [opt_by_code[c] for c in seleccion]
                participant_api.call(
                    "PUT",
                    f"/intentos/{attempt_id}/items/{item['itemId']}/respuesta",
                    {
                        "itemId": item["itemId"],
                        "selectedOptionIds": selected_ids,
                        "timeUsedSeconds": 1,
                    },
                )

        participant_api.call(
            "POST", f"/intentos/{attempt_id}/subtests/{sub_id}/finalizar", {"timeSeconds": 60}
        )

    participant_api.call("POST", f"/intentos/{attempt_id}/finalizar", {"timeSeconds": 600})
    api.call("POST", f"/attempts/{attempt_id}/score")

    fv_aplicado: int | None = None
    if tiene_fv:
        pendientes = api.call("GET", "/manual-review/pending") or []
        revision_fv = next(
            (
                r
                for r in pendientes
                if int(r["attemptId"]) == attempt_id and r.get("itemCode") == "FV-01"
            ),
            None,
        )
        if revision_fv is None:
            raise ApiError(
                f"No se encontro revision manual pendiente de FV-01 para el intento {attempt_id}"
            )

        api.call(
            "PUT",
            f"/manual-review/{int(revision_fv['reviewId'])}",
            {
                "score": fv_score,
                "comment": f"Puntaje fijo de simulacion ({protocolo})",
                "approved": True,
            },
        )
        fv_aplicado = fv_score

    result = api.call("GET", f"/attempts/{attempt_id}/detailed-result")
    esperado, total_esperado = calcular_esperado(
        respuestas, fv_aplicado, subtests_spec, claves, baremos
    )
    codigos_practica = {s["codigo"] for s in subtests_sesion_spec if es_subtest_practica(s)}
    return comparar(
        protocolo,
        attempt_id,
        result,
        esperado,
        total_esperado,
        codigos_practica,
        factores_spec,
        code_by_dim_id,
        code_by_name,
    )


def comparar(
    protocolo: str,
    attempt_id: int,
    result: dict,
    esperado: dict[str, tuple[Decimal, Decimal | None]],
    total_esperado: Decimal,
    codigos_practica: set[str],
    factores_spec: list[dict],
    code_by_dim_id: dict[int, str],
    code_by_name: dict[str, str],
) -> bool:
    obtenido: dict[str, tuple[Decimal, Decimal | None]] = {}
    for dim in result.get("dimensions") or []:
        dim_id = dim.get("dimensionId")
        code = (
            dim.get("code")
            or (code_by_dim_id.get(int(dim_id)) if dim_id is not None else None)
            or code_by_name.get(dim.get("name"))
        )
        if not code:
            continue
        directo = Decimal(str(dim["directScore"])).normalize()
        pc_raw = dim.get("percentile")
        pc = Decimal(str(pc_raw)).normalize() if pc_raw is not None else None
        obtenido[code] = (directo, pc)

    all_ok = True
    print(f"\n=== Protocolo {protocolo} (intento {attempt_id}) ===")
    print(f"{'factor':<8} | {'esperado':>10} | {'obtenido':>10} | {'pc esperado':>12} | {'pc obtenido':>12} | estado")
    print("-" * 78)
    codigos_spec = {f["codigo"] for f in factores_spec}
    for factor in factores_spec:
        code = factor["codigo"]
        esp_entry = esperado.get(code)
        obt_entry = obtenido.get(code)
        if esp_entry is None and obt_entry is None:
            print(f"{code:<8} | {'-':>10} | {'-':>10} | {'-':>12} | {'-':>12} | OK (omit)")
            continue
        if esp_entry is None and obt_entry is not None:
            obt_val, obt_pc = obt_entry
            all_ok = False
            print(
                f"{code:<8} | {'-':>10} | {texto(obt_val):>10} | {'-':>12} | {texto(obt_pc):>12} | SOBRA"
            )
            continue
        assert esp_entry is not None
        esp_val, esp_pc = esp_entry
        esp_pc_norm = esp_pc.normalize() if esp_pc is not None else None
        if obt_entry is None:
            all_ok = False
            print(
                f"{code:<8} | {texto(esp_val):>10} | {'-':>10} | {texto(esp_pc_norm):>12} | {'-':>12} | FALTA"
            )
            continue
        obt_val, obt_pc = obt_entry
        igual = obt_val == esp_val.normalize() and obt_pc == esp_pc_norm
        all_ok &= igual
        estado = "OK" if igual else "DIF"
        print(
            f"{code:<8} | {texto(esp_val):>10} | {texto(obt_val):>10} | "
            f"{texto(esp_pc_norm):>12} | {texto(obt_pc):>12} | {estado}"
        )

    for code in sorted(set(obtenido) - codigos_spec):
        obt_val, obt_pc = obtenido[code]
        all_ok = False
        print(
            f"{code:<8} | {'-':>10} | {texto(obt_val):>10} | {'-':>12} | {texto(obt_pc):>12} | SOBRA"
        )

    total_raw = result.get("totalScore")
    total_obt = Decimal(str(total_raw)).normalize() if total_raw is not None else None
    total_esp_norm = total_esperado.normalize()
    total_ok = total_obt == total_esp_norm
    all_ok &= total_ok
    print("-" * 78)
    print(
        f"{'TOTAL':<8} | {texto(total_esp_norm):>10} | {texto(total_obt):>10} | "
        f"{'-':>12} | {'-':>12} | {'OK' if total_ok else 'DIF'}"
    )

    for sub_res in result.get("subtests") or []:
        if sub_res.get("code") not in codigos_practica:
            continue
        for item in sub_res.get("items") or []:
            resp = item.get("response")
            if resp is None or resp.get("graded") or resp.get("scoreObtained") is not None:
                all_ok = False
                print(
                    f"ERROR practica {item.get('code')}: se esperaba respuesta sin ItemScore "
                    f"(resp={resp})",
                    file=sys.stderr,
                )

    return all_ok


def texto(valor: Decimal | None) -> str:
    """Decimal sin notacion cientifica (normalize() convierte 90 en 9E+1)."""
    return "-" if valor is None else format(valor, "f")


def main() -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--api", default=os.environ.get("BFA_API_URL", "http://localhost:8080"))
    parser.add_argument("--version-id", type=int, required=True)
    parser.add_argument("--participante", action="append", required=True)
    parser.add_argument("--protocolo", choices=PROTOCOLOS, action="append")
    parser.add_argument(
        "--fv-puntaje",
        type=int,
        default=None,
        help="puntaje fijo de FV para todos los protocolos (por defecto alto=58, medio=38, bajo=15, parcial=38)",
    )
    args = parser.parse_args()

    username = os.environ.get("BFA_API_USER")
    password = os.environ.get("BFA_API_PASSWORD")
    if not username or not password:
        print("Define BFA_API_USER y BFA_API_PASSWORD", file=sys.stderr)
        return 2

    errores: list[str] = []
    config = json.loads((BASE_DIR / "subtests.json").read_text(encoding="utf-8"))
    subtests_spec = sorted(config["subtests"], key=lambda s: s["orden"])
    factores_spec = config["factores"]
    claves = leer_claves(BASE_DIR / "claves.csv", errores)
    baremos = leer_baremos(BASE_DIR / "baremos.csv", factores_spec, errores)
    if errores:
        print("Error en archivos locales de BFA:\n  - " + "\n  - ".join(errores), file=sys.stderr)
        return 1

    api = Api(args.api)
    all_ok = True
    try:
        api.login(username, password)
        for index, protocolo in enumerate(args.protocolo or PROTOCOLOS):
            participante = args.participante[index % len(args.participante)]
            fv_score = args.fv_puntaje if args.fv_puntaje is not None else FV_PUNTAJES_DEFECTO[protocolo]
            all_ok &= run(
                api,
                args.version_id,
                participante,
                protocolo,
                fv_score,
                subtests_spec,
                factores_spec,
                claves,
                baremos,
            )
    except ApiError as error:
        print(f"Error de la API: {error}", file=sys.stderr)
        return 1
    return 0 if all_ok else 1


if __name__ == "__main__":
    sys.exit(main())
