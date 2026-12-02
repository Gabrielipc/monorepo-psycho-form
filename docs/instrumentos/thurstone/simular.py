#!/usr/bin/env python3
"""Aplica protocolos ficticios a una version publicada de Thurstone y compara la calificacion con el calculo a mano.

Para cada protocolo: crea una sesion, asigna un participante, responde los 100 pares por la API del participante,
finaliza el intento, lo califica (POST /attempts/{id}/score) y compara cada escala con el valor esperado.

Protocolos (resueltos a mano a partir de la rejilla 10x10, donde cada area aparece 10 veces como opcion A,
10 veces como opcion B, y una de esas veces en su par diagonal):
  alto   Marca solo las ocupaciones de CF y A (AMB si ambas lo son)  -> CF 20, A 20, resto 0, total 40
  medio  Marca siempre la primera ocupacion (A)                      -> cada area 10, total 100
  bajo   Marca siempre Ninguna (NIN)                                 -> todas 0, total 0
  maximo Marca siempre Ambas (AMB)                                   -> cada area 20, total 200

Uso (backend corriendo y version publicada):
  THURSTONE_API_USER=... THURSTONE_API_PASSWORD=... python docs/instrumentos/thurstone/simular.py \
      --version-id 123 --participante <uuid> [--participante <uuid> ...]
Si se pasa un solo participante, se reutiliza en todos los protocolos (una sesion por protocolo).
"""

from __future__ import annotations

import argparse
import datetime as dt
import os
import sys
from collections import Counter
from decimal import Decimal
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from cargar import AREA_CODES, AREAS, Api, ApiError, read_pairs  # noqa: E402

PROTOCOLS = ["alto", "medio", "bajo", "maximo"]


def choose(protocol: str, pair: dict) -> str:
    if protocol == "alto":
        likes = {"CF", "A"}
        first, second = pair["area1"] in likes, pair["area2"] in likes
        return "AMB" if first and second else "A" if first else "B" if second else "NIN"
    return {"medio": "A", "bajo": "NIN", "maximo": "AMB"}[protocol]


def expected_scores(protocol: str, pairs: list[dict]) -> Counter:
    """Calculo independiente de la estrategia: un punto por circulo marcado."""
    scores = Counter({area: 0 for area in AREA_CODES})
    for pair in pairs:
        choice = choose(protocol, pair)
        if choice in ("A", "AMB"):
            scores[pair["area1"]] += 1
        if choice in ("B", "AMB"):
            scores[pair["area2"]] += 1
    return scores


def run(api: Api, version_id: int, participant: str, protocol: str, pairs: list[dict]) -> bool:
    subtests = api.call("GET", f"/test-versions/{version_id}/subtests")
    subtest_id = int(subtests[0]["id"])
    stamp = dt.datetime.now().strftime("%H%M%S%f")[:10]
    session = api.call("POST", "/sesiones", {
        "versionTestId": version_id,
        "code": f"THU-{protocol[:3].upper()}-{stamp}",
        "name": f"Thurstone protocolo {protocol}",
        "scheduledStart": dt.datetime.now().replace(microsecond=0).isoformat(),
    })
    session_id = int(session["id"])
    api.call("PUT", f"/sesiones/{session_id}/subtests?mode=replace",
             [{"subtestId": subtest_id, "order": 1}])
    api.call("POST", f"/sesiones/{session_id}/activar")
    assignment = api.call("POST", f"/sesiones/{session_id}/asignaciones", {"participantId": participant})
    assignment_id = int(assignment["assignmentId"])

    participant_api = Api(api.base_url)
    access = participant_api.call("POST", "/acceso-participante/validar",
                                  {"assignmentId": assignment_id, "token": assignment["rawToken"]})
    participant_api.token = access["token"] if "token" in access else access["accessToken"]
    attempt = participant_api.call("POST", "/evaluacion-participante/iniciar", {"assignmentId": assignment_id})
    attempt_id = int(attempt["id"])
    participant_api.call("POST", f"/intentos/{attempt_id}/subtests/{subtest_id}/iniciar")
    payload = participant_api.call("GET", f"/intentos/{attempt_id}/subtests/{subtest_id}/items")
    items = payload["items"] if isinstance(payload, dict) else payload

    by_code = {item["code"]: item for item in items}
    for pair in pairs:
        item = by_code[f"P-{pair['number']:03d}"]
        option = next(o for o in item["options"] if o["code"] == choose(protocol, pair))
        participant_api.call("PUT", f"/intentos/{attempt_id}/items/{item['itemId']}/respuesta",
                             {"itemId": item["itemId"], "selectedOptionIds": [option["optionId"]],
                              "timeUsedSeconds": 1})
    participant_api.call("POST", f"/intentos/{attempt_id}/subtests/{subtest_id}/finalizar", {"timeSeconds": 100})
    participant_api.call("POST", f"/intentos/{attempt_id}/finalizar", {"timeSeconds": 100})

    api.call("POST", f"/attempts/{attempt_id}/score")
    result = api.call("GET", f"/attempts/{attempt_id}/detailed-result")
    return compare(protocol, attempt_id, result, expected_scores(protocol, pairs))


def compare(protocol: str, attempt_id: int, result: dict, expected: Counter) -> bool:
    code_by_name = {name: code for code, name, _ in AREAS}
    actual = {}
    for dimension in result.get("dimensions") or []:
        code = dimension.get("code") or code_by_name.get(dimension.get("name"))
        actual[code] = Decimal(str(dimension["directScore"]))
    total = Decimal(str(result.get("totalScore")))
    ok = all(actual.get(area) == Decimal(expected[area]) for area in AREA_CODES)
    ok = ok and total == Decimal(sum(expected.values()))
    status = "OK " if ok else "DIF"
    print(f"[{status}] {protocol:7s} intento {attempt_id}  total sistema={total} esperado={sum(expected.values())}")
    for area in AREA_CODES:
        mark = "" if actual.get(area) == Decimal(expected[area]) else "   <-- distinto"
        print(f"        {area:3s} sistema={actual.get(area)} esperado={expected[area]}{mark}")
    return ok


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--api", default=os.environ.get("THURSTONE_API_URL", "http://localhost:8080"))
    parser.add_argument("--version-id", type=int, required=True)
    parser.add_argument("--participante", action="append", required=True)
    parser.add_argument("--protocolo", choices=PROTOCOLS, action="append")
    parser.add_argument("--csv", type=Path, default=Path(__file__).with_name("pares.csv"))
    args = parser.parse_args()

    username = os.environ.get("THURSTONE_API_USER")
    password = os.environ.get("THURSTONE_API_PASSWORD")
    if not username or not password:
        print("Define THURSTONE_API_USER y THURSTONE_API_PASSWORD", file=sys.stderr)
        return 2

    pairs = read_pairs(args.csv)
    api = Api(args.api)
    all_ok = True
    try:
        api.login(username, password)
        for index, protocol in enumerate(args.protocolo or PROTOCOLS):
            participant = args.participante[index % len(args.participante)]
            all_ok &= run(api, args.version_id, participant, protocol, pairs)
    except ApiError as error:
        print(f"Error de la API: {error}", file=sys.stderr)
        return 1
    return 0 if all_ok else 1


if __name__ == "__main__":
    sys.exit(main())
