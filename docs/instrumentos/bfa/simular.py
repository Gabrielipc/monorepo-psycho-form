#!/usr/bin/env python3
"""Aplica protocolos ficticios a una version publicada de BFA y compara puntajes y percentiles.

Para cada protocolo (alto, medio, bajo):
  1. Crea una sesion, configura los 13 subtests en orden, la activa y asigna un participante.
  2. Responde de forma determinista por la API del participante (incluyendo aciertos, errores,
     respuestas en blanco, items omitidos y en DES selecciones con letras extra).
  3. Responde FV-01 como texto abierto, finaliza el intento y ejecuta POST /attempts/{id}/score.
  4. Consulta GET /manual-review/pending y resuelve la revision manual de FV-01 con un puntaje
     fijo mediante PUT /manual-review/{reviewId}.
  5. Obtiene GET /attempts/{id}/detailed-result y compara los 18 factores (puntaje directo y
     percentil) contra un calculo independiente en Python basado en claves.csv, subtests.json
     y baremos.csv.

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
from cargar import BASE_DIR, Api, ApiError, field, leer_baremos, leer_claves  # noqa: E402

PROTOCOLOS = ["alto", "medio", "bajo"]

FV_TEXTOS = {
    "alto": "mesa\nmano\nmar\nmonte\nmundo\nmusica\nmadera\nmango\nmiel\nmoneda",
    "medio": "mesa\nmano\nmar\nmonte\nmundo",
    "bajo": "mesa",
}

FV_PUNTAJES_DEFECTO = {
    "alto": 58,
    "medio": 38,
    "bajo": 15,
}


def elegir_respuesta(
    protocolo: str,
    sub_code: str,
    idx: int,
    opciones: list[str],
    clave: str,
) -> list[str] | None:
    """Devuelve codigos de opcion seleccionados, [] para blanco o None para omitido."""
    if sub_code == "DES":
        correctas = sorted(p.strip().upper() for p in clave.split(",") if p.strip())
        incorrectas = [o for o in opciones if o not in correctas]
        if protocolo == "alto":
            if idx % 6 == 0:
                return []
            if idx % 6 == 1:
                return None
            if idx % 6 == 2 and incorrectas:
                return correctas + [incorrectas[0]]
            return correctas
        if protocolo == "medio":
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

    if protocolo == "alto":
        if idx == 0:
            return [incorrecta]
        if idx == 1:
            return []
        if idx == 2:
            return None
        return [clave]

    if protocolo == "medio":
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
    subtests: list[dict],
    claves: dict[tuple[str, int], str],
) -> dict[str, dict[int, list[str] | None]]:
    respuestas: dict[str, dict[int, list[str] | None]] = {}
    for sub in subtests:
        codigo = sub["codigo"]
        if codigo == "FV":
            continue
        inicio, fin = sub["items"]
        por_item: dict[int, list[str] | None] = {}
        for idx, numero in enumerate(range(inicio, fin + 1)):
            clave = claves[(codigo, numero)].strip().upper()
            por_item[numero] = elegir_respuesta(protocolo, codigo, idx, sub["opciones"], clave)
        respuestas[codigo] = por_item
    return respuestas


def calcular_esperado(
    respuestas: dict[str, dict[int, list[str] | None]],
    fv_score: int,
    subtests: list[dict],
    claves: dict[tuple[str, int], str],
    baremos: dict[str, list[dict]],
) -> dict[str, tuple[Decimal, Decimal | None]]:
    """Implementacion independiente en Python de las reglas BFA_1992 y baremos NIC92."""

    def aciertos_simples(sub_code: str) -> int:
        sub = next(s for s in subtests if s["codigo"] == sub_code)
        inicio, fin = sub["items"]
        total = 0
        for num in range(inicio, fin + 1):
            sel = respuestas[sub_code][num]
            if sel and len(sel) == 1 and sel[0] == claves[(sub_code, num)].strip().upper():
                total += 1
        return total

    voc1 = aciertos_simples("VOC1")
    voc2 = aciertos_simples("VOC2")
    voct = voc1 + voc2
    cv = aciertos_simples("CV")
    fv = fv_score

    r1 = aciertos_simples("R1")
    r2 = aciertos_simples("R2")
    rt = r1 + r2

    s1 = aciertos_simples("FI") + aciertos_simples("LC")

    # S2 = max(0, A - E) por letra en DES (30..49)
    des_sub = next(s for s in subtests if s["codigo"] == "DES")
    s2_aciertos = 0
    s2_errores = 0
    for num in range(des_sub["items"][0], des_sub["items"][1] + 1):
        sel = set(respuestas["DES"][num] or [])
        clave_set = {p.strip().upper() for p in claves[("DES", num)].split(",") if p.strip()}
        s2_aciertos += len(sel & clave_set)
        s2_errores += len(sel - clave_set)
    s2 = max(0, s2_aciertos - s2_errores)
    st = s1 + s2

    # N1 = max(0, A - E) sobre NS y NM conjuntamente; en blanco/omitido no penaliza
    n1_aciertos = 0
    n1_errores = 0
    for sub_code in ("NS", "NM"):
        sub = next(s for s in subtests if s["codigo"] == sub_code)
        for num in range(sub["items"][0], sub["items"][1] + 1):
            sel = respuestas[sub_code][num]
            if not sel:
                continue
            if len(sel) == 1 and sel[0] == claves[(sub_code, num)].strip().upper():
                n1_aciertos += 1
            else:
                n1_errores += 1
    n1 = max(0, n1_aciertos - n1_errores)

    n2 = aciertos_simples("NO") + aciertos_simples("NP")
    nt = n1 + n2

    eiv = 2 * cv + voct + fv
    eic = 2 * rt + st + nt
    eig = eiv + eic
    ae = 2 * rt + cv + voct

    directos = {
        "VOC1": voc1,
        "VOC2": voc2,
        "VOCT": voct,
        "CV": cv,
        "FV": fv,
        "R1": r1,
        "R2": r2,
        "RT": rt,
        "S1": s1,
        "S2": s2,
        "ST": st,
        "N1": n1,
        "N2": n2,
        "NT": nt,
        "EIV": eiv,
        "EIC": eic,
        "EIG": eig,
        "AE": ae,
    }

    esperado: dict[str, tuple[Decimal, Decimal | None]] = {}
    for factor, valor in directos.items():
        puntaje = Decimal(valor)
        pc: Decimal | None = None
        for rango in baremos[factor]:
            if Decimal(rango["minimo"]) <= puntaje <= Decimal(rango["maximo"]):
                pc = Decimal(rango["percentil"])
                break
        esperado[factor] = (puntaje, pc)
    return esperado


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
        [{"subtestId": int(s["id"]), "order": idx} for idx, s in enumerate(subtests_api, start=1)],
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

    respuestas = generar_protocolo(protocolo, subtests_spec, claves)

    for sub_api in subtests_api:
        sub_id = int(sub_api["id"])
        sub_code = field(sub_api, "code", "codigoSubtest")
        participant_api.call("POST", f"/intentos/{attempt_id}/subtests/{sub_id}/iniciar")
        payload = participant_api.call("GET", f"/intentos/{attempt_id}/subtests/{sub_id}/items")
        items = payload["items"] if isinstance(payload, dict) else payload

        if sub_code == "FV":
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
        raise ApiError(f"No se encontro revision manual pendiente de FV-01 para el intento {attempt_id}")

    api.call(
        "PUT",
        f"/manual-review/{int(revision_fv['reviewId'])}",
        {
            "score": fv_score,
            "comment": f"Puntaje fijo de simulacion ({protocolo})",
            "approved": True,
        },
    )

    result = api.call("GET", f"/attempts/{attempt_id}/detailed-result")
    esperado = calcular_esperado(respuestas, fv_score, subtests_spec, claves, baremos)
    return comparar(protocolo, attempt_id, result, esperado, factores_spec, code_by_dim_id, code_by_name)


def comparar(
    protocolo: str,
    attempt_id: int,
    result: dict,
    esperado: dict[str, tuple[Decimal, Decimal | None]],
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
    for factor in factores_spec:
        code = factor["codigo"]
        esp_val, esp_pc = esperado[code]
        obt_val, obt_pc = obtenido.get(code, (None, None))
        esp_pc_norm = esp_pc.normalize() if esp_pc is not None else None
        igual = obt_val is not None and obt_val == esp_val.normalize() and obt_pc == esp_pc_norm
        all_ok &= igual
        estado = "OK" if igual else "DIF"
        print(
            f"{code:<8} | {texto(esp_val):>10} | {texto(obt_val):>10} | "
            f"{texto(esp_pc_norm):>12} | {texto(obt_pc):>12} | {estado}"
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
        help="puntaje fijo de FV para todos los protocolos (por defecto alto=58, medio=38, bajo=15)",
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
