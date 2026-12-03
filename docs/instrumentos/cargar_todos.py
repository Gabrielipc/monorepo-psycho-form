#!/usr/bin/env python3
"""Carga los tests Thurstone, BFA y Weill por la API del backend con un solo comando.

Orquesta los cargadores de cada carpeta por subprocess. Fases:
  1. Prevalidacion (no toca nada): opciones requeridas y --solo-validar de cada cargador.
  2. Con --reset: deja la base limpia (migraciones + base/usuarios.sql) con `supabase db reset` (solo local).
  3. Espera a que el backend responda al login.
  4. Ejecuta cada cargador en orden.
  5. Resumen.

Ejemplo desde base limpia (Supabase y backend corriendo):
  python3 docs/instrumentos/cargar_todos.py --reset --bfa-imagenes /ruta/bfa --bfa-letra-fv P \
      --weill-imagenes /ruta/weill

Para agregar un test nuevo basta una entrada en REGISTRO (ver docs/instrumentos/README.md).
Solo usa la biblioteca estandar de Python 3.10+.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

REPO_ROOT = Path(__file__).resolve().parents[2]
INSTRUMENTOS_DIR = Path(__file__).resolve().parent
SUPABASE_WORKDIR = REPO_ROOT / "psycho-form"
LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}
ESTADOS = ("borrador", "aprobado", "publicado")
MAX_VERSION = 30  # version_test.numero_version es VARCHAR(30) y la API exige @NotBlank


@dataclass
class Test:
    clave: str  # valor de --tests
    carpeta: str  # subcarpeta de docs/instrumentos con cargar.py
    prefijo_env: str  # <PREFIJO>_API_USER / _API_PASSWORD / _API_URL
    codigo_test: str  # codigo del test en la API (GET /tests)
    estrategia: str  # codigo en GET /scoring/strategies; debe estar implementada
    attr_version: str  # atributo de args con el numero de version a crear
    args_validar: Callable[[argparse.Namespace], list[str]]
    args_cargar: Callable[[argparse.Namespace], list[str]]
    # (atributo de args, nombre de la opcion del CLI) obligatorios en la carga
    requeridas: list[tuple[str, str]]


def _thurstone_validar(a: argparse.Namespace) -> list[str]:
    return []


def _thurstone_cargar(a: argparse.Namespace) -> list[str]:
    return [f"--version={a.thurstone_version}"]  # con = por si empieza con guion


def _bfa_validar(a: argparse.Namespace) -> list[str]:
    return ["--imagenes", str(a.bfa_imagenes)] if a.bfa_imagenes else []


def _bfa_cargar(a: argparse.Namespace) -> list[str]:
    return [f"--version={a.bfa_version}", "--letra-fv", a.bfa_letra_fv, "--imagenes", str(a.bfa_imagenes)]


def _weill_validar(a: argparse.Namespace) -> list[str]:
    return ["--imagenes", str(a.weill_imagenes)] if a.weill_imagenes else []


def _weill_cargar(a: argparse.Namespace) -> list[str]:
    return [f"--version={a.weill_version}", "--imagenes", str(a.weill_imagenes)]


# Para agregar un test: una entrada aqui (y sus opciones --<clave>-* en construir_parser si las necesita).
REGISTRO: list[Test] = [
    Test("thurstone", "thurstone", "THURSTONE", "THURSTONE", "MATRIZ_DIMENSIONAL", "thurstone_version",
         _thurstone_validar, _thurstone_cargar, []),
    Test("bfa", "bfa", "BFA", "BFA", "BFA_1992", "bfa_version", _bfa_validar, _bfa_cargar,
         [("bfa_imagenes", "--bfa-imagenes"), ("bfa_letra_fv", "--bfa-letra-fv")]),
    Test("weill", "weill", "WEILL", "WEILL", "CLAVE_SIMPLE", "weill_version", _weill_validar, _weill_cargar,
         [("weill_imagenes", "--weill-imagenes")]),
]


def construir_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--tests", default=",".join(t.clave for t in REGISTRO),
                   help="claves separadas por comas (por defecto todas: %(default)s)")
    p.add_argument("--reset", action="store_true",
                   help="DESTRUCTIVO: deja la base local limpia (migraciones + base/usuarios.sql) antes de cargar")
    p.add_argument("--si", action="store_true", help="omite la confirmacion interactiva de --reset")
    p.add_argument("--api", default=os.environ.get("INSTRUMENTOS_API_URL", "http://localhost:8080"))
    p.add_argument("--estado", choices=ESTADOS, default="publicado",
                   help="estado final de cada version (por defecto publicado)")
    p.add_argument("--espera", type=int, default=120, help="segundos a esperar al backend (por defecto 120)")
    p.add_argument("--solo-validar", action="store_true", help="solo la fase 1 (prevalidacion)")
    p.add_argument("--thurstone-version", default="1")
    p.add_argument("--bfa-version", default="1992-NIC")
    p.add_argument("--bfa-imagenes", type=Path, help="directorio con los recortes PNG de la BFA")
    p.add_argument("--bfa-letra-fv", help="letra dictada para Fluidez Verbal")
    p.add_argument("--weill-version", default="A-1")
    p.add_argument("--weill-imagenes", type=Path, help="directorio con weill-NN.png")
    return p


def fallo(mensaje: str, codigo: int = 1) -> int:
    print(f"Error: {mensaje}", file=sys.stderr)
    return codigo


def seleccionar(texto: str) -> list[Test]:
    por_clave = {t.clave: t for t in REGISTRO}
    claves = [c.strip() for c in texto.split(",") if c.strip()]
    if not claves:
        raise ValueError("--tests esta vacio")
    desconocidas = [c for c in claves if c not in por_clave]
    if desconocidas:
        raise ValueError(f"tests desconocidos: {', '.join(desconocidas)} (validos: {', '.join(por_clave)})")
    vistos: list[str] = []
    for c in claves:
        if c not in vistos:
            vistos.append(c)
    return [t for t in REGISTRO if t.clave in vistos]  # siempre en el orden del registro


def args_estado(estado: str) -> list[str]:
    return {"borrador": [], "aprobado": ["--aprobar"], "publicado": ["--publicar"]}[estado]


def script(t: Test) -> str:
    return str(INSTRUMENTOS_DIR / t.carpeta / "cargar.py")


def entorno(t: Test, args: argparse.Namespace, usuario: str, clave: str) -> dict[str, str]:
    env = dict(os.environ)
    env[f"{t.prefijo_env}_API_USER"] = usuario
    env[f"{t.prefijo_env}_API_PASSWORD"] = clave
    env[f"{t.prefijo_env}_API_URL"] = args.api
    return env


def ejecutar(cmd: list[str], env: dict[str, str] | None = None) -> int:
    return subprocess.run(cmd, cwd=REPO_ROOT, env=env).returncode


def prevalidar(tests: list[Test], args: argparse.Namespace) -> bool:
    ok = True
    for t in tests:
        faltan = [opt for attr, opt in t.requeridas if not getattr(args, attr)]
        if faltan:
            print(f"Error: {t.clave} requiere {', '.join(faltan)}", file=sys.stderr)
            ok = False
            continue
        version = getattr(args, t.attr_version)
        if not version.strip() or len(version) > MAX_VERSION:
            print(f"Error: la version de {t.clave} debe tener entre 1 y {MAX_VERSION} caracteres "
                  f"y vino {getattr(args, t.attr_version)!r}", file=sys.stderr)
            ok = False
            continue
        if t.clave == "bfa" and not (len(args.bfa_letra_fv.strip()) == 1 and args.bfa_letra_fv.strip().isalpha()):
            print(f"Error: --bfa-letra-fv debe ser una sola letra y vino {args.bfa_letra_fv!r}", file=sys.stderr)
            ok = False
            continue
        print(f"== Validando {t.clave} ==")
        cmd = [sys.executable, script(t), "--solo-validar", *t.args_validar(args)]
        if ejecutar(cmd) != 0:
            print(f"Error: la validacion de {t.clave} fallo", file=sys.stderr)
            ok = False
    return ok


def resetear(args: argparse.Namespace) -> int:
    try:
        salida = subprocess.run(["supabase", "--workdir", str(SUPABASE_WORKDIR), "status", "-o", "json"],
                                capture_output=True, text=True)
    except FileNotFoundError:
        return fallo("no se encontro el comando `supabase`; instala la CLI de Supabase para usar --reset")
    if salida.returncode != 0:
        return fallo("`supabase status` fallo; inicia Supabase local con `supabase start`.\n" + salida.stderr.strip())
    try:
        db_url = json.loads(salida.stdout)["DB_URL"]
    except (ValueError, KeyError, TypeError):
        return fallo("no se pudo leer DB_URL de `supabase status -o json`")
    host = urllib.parse.urlparse(db_url).hostname
    if host not in LOCAL_HOSTS:
        return fallo(f"DB_URL apunta a {host!r}, no a una base local; --reset se niega a continuar")

    if not args.si:
        if not sys.stdin.isatty():
            return fallo("--reset pide confirmacion y stdin no es interactivo; usa --si")
        print(f"--reset BORRARA toda la base local ({db_url}) y dejara solo usuarios y catalogos academicos.")
        if input("Escribe «si» para continuar: ").strip().lower() != "si":
            return fallo("cancelado por el usuario")
    print("== Reiniciando la base local ==")
    codigo = ejecutar(["supabase", "--workdir", str(SUPABASE_WORKDIR), "db", "reset", "--local",
                       "--sql-paths", "./base/usuarios.sql"])
    if codigo != 0:
        return fallo("`supabase db reset` fallo")
    return 0


def pedir(api: str, metodo: str, ruta: str, cuerpo: object | None = None, token: str | None = None,
          timeout: float = 10.0):
    datos = None if cuerpo is None else json.dumps(cuerpo).encode("utf-8")
    req = urllib.request.Request(api.rstrip("/") + ruta, data=datos, method=metodo)
    req.add_header("Accept", "application/json")
    if datos is not None:
        req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", "Bearer " + token)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        payload = json.loads(resp.read().decode("utf-8") or "{}")
    return payload.get("data") if isinstance(payload, dict) and "data" in payload else payload


def restante(limite: float) -> float:
    return max(0.0, limite - time.monotonic())


def esperar_backend(args: argparse.Namespace, usuario: str, clave: str, limite: float) -> str | None:
    """Reintenta el login hasta el instante `limite` (time.monotonic), compartido con la espera del catalogo."""
    ultimo = "plazo agotado"
    primero = True
    while True:
        if not primero and restante(limite) <= 0:
            print(f"Error: el backend en {args.api} no respondio al login en {args.espera} s ({ultimo}). "
                  "Levanta el backend con ./dev.sh o make dev.", file=sys.stderr)
            return None
        primero = False
        try:
            data = pedir(args.api, "POST", "/auth/login", {"username": usuario, "password": clave},
                         timeout=max(0.1, min(10.0, restante(limite))))
            token = data.get("accessToken") or data.get("token") or data.get("jwt") if isinstance(data, dict) else None
            if token:
                return token
            ultimo = "el login no devolvio token"
        except urllib.error.HTTPError as error:
            ultimo = f"HTTP {error.code}"
        except (urllib.error.URLError, OSError, ValueError) as error:
            ultimo = str(getattr(error, "reason", error))
        if time.monotonic() >= limite:
            print(f"Error: el backend en {args.api} no respondio al login en {args.espera} s ({ultimo}). "
                  "Levanta el backend con ./dev.sh o make dev.", file=sys.stderr)
            return None
        time.sleep(min(3.0, restante(limite)))


def estrategias_disponibles(args: argparse.Namespace, token: str, limite: float) -> set[str]:
    datos = pedir(args.api, "GET", "/scoring/strategies", token=token,
                  timeout=max(0.1, min(10.0, restante(limite)))) or []
    return {(e.get("code") or e.get("codigo")) for e in datos if isinstance(e, dict) and e.get("implemented")}


def esperar_estrategias(tests: list[Test], args: argparse.Namespace, usuario: str, clave: str,
                        limite: float) -> bool:
    """El backend registra en el catalogo las estrategias propias (BFA_1992...) solo al arrancar.

    Tras un reset de la base hay que reiniciarlo; mientras tanto se espera aqui hasta --espera segundos.
    """
    requeridas = {t.estrategia for t in tests}
    avisado = False
    faltan: set[str] = requeridas  # ultimo conjunto observado

    def vencido() -> bool:
        if faltan:
            detalle = f"siguen faltando {', '.join(sorted(faltan))}"
        else:
            detalle = "el catalogo completo llego fuera de plazo"
        print(f"Error: tras {args.espera} s {detalle}. Reinicia el backend despues del reset y vuelve a "
              "ejecutar sin --reset (o sube --espera).", file=sys.stderr)
        return False

    while True:
        if restante(limite) <= 0:
            return vencido()
        try:
            token = esperar_backend(args, usuario, clave, limite)
            if token is None:
                return False
            faltan = requeridas - estrategias_disponibles(args, token, limite)
        except (urllib.error.URLError, OSError, ValueError):
            pass
        if not faltan and time.monotonic() <= limite:
            return True
        if faltan and not avisado:
            print(f"Faltan estrategias en el catalogo: {', '.join(sorted(faltan))}. El backend las registra al "
                  "arrancar: reinicia el backend (./dev.sh o make dev) y se continuara solo.")
            avisado = True
        if time.monotonic() >= limite:
            return vencido()
        time.sleep(min(3.0, restante(limite)))


def advertir_existentes(tests: list[Test], args: argparse.Namespace, token: str) -> None:
    try:
        existentes = pedir(args.api, "GET", "/tests", token=token) or []
    except (urllib.error.URLError, OSError, ValueError):
        return
    if isinstance(existentes, dict):
        existentes = existentes.get("content") or existentes.get("items") or []
    codigos = {(e.get("code") or e.get("codigoTest") or e.get("codigo")) for e in existentes if isinstance(e, dict)}
    for t in tests:
        if t.codigo_test in codigos:
            print(f"Aviso: {t.codigo_test} ya existe; se creara una version nueva "
                  "(si el numero de version ya existe, la API lo rechazara).")


def main() -> int:
    # Mantiene el orden de los mensajes cuando la salida se redirige y se mezcla con la de los cargadores.
    sys.stdout.reconfigure(line_buffering=True)
    args = construir_parser().parse_args()
    try:
        tests = seleccionar(args.tests)
    except ValueError as error:
        return fallo(str(error), 2)
    for t in REGISTRO:  # se valida y se envia el mismo valor, sin espacios en los extremos
        setattr(args, t.attr_version, getattr(args, t.attr_version).strip())

    usuario = os.environ.get("INSTRUMENTOS_API_USER", "psicologa")
    clave = os.environ.get("INSTRUMENTOS_API_PASSWORD", "Demo2026!")

    if args.reset and urllib.parse.urlparse(args.api).hostname not in LOCAL_HOSTS:
        return fallo(f"--reset borra la Supabase local, pero --api apunta a {args.api}. Con --reset el backend "
                     "debe ser local (localhost) para cargar en la misma base que se acaba de limpiar.", 2)

    print("=== Fase 1: prevalidacion ===")
    if not prevalidar(tests, args):
        return fallo("la prevalidacion fallo; no se toco nada", 1)
    if args.solo_validar:
        print("Prevalidacion correcta (--solo-validar).")
        return 0

    if args.reset:
        print("=== Fase 2: reset de la base local ===")
        codigo = resetear(args)
        if codigo != 0:
            return codigo

    print("=== Fase 3: esperando al backend ===")
    limite = time.monotonic() + args.espera  # un solo plazo para el login y el catalogo
    token = esperar_backend(args, usuario, clave, limite)
    if token is None:
        return 1
    if not esperar_estrategias(tests, args, usuario, clave, limite):
        return 1

    if not args.reset:
        advertir_existentes(tests, args, token)

    print("=== Fase 5: carga de tests ===")
    cargados: list[str] = []
    for t in tests:
        print(f"== Cargando {t.clave} ==")
        cmd = [sys.executable, script(t), "--api", args.api, *t.args_cargar(args), *args_estado(args.estado)]
        if ejecutar(cmd, entorno(t, args, usuario, clave)) != 0:
            pendientes = [x.clave for x in tests if x.clave not in cargados and x is not t]
            print(f"Error: fallo la carga de {t.clave}. Cargados: {', '.join(cargados) or 'ninguno'}. "
                  f"Sin cargar: {', '.join(pendientes) or 'ninguno'}.", file=sys.stderr)
            return 1
        cargados.append(t.clave)

    print("=== Resumen ===")
    print(f"Tests cargados ({args.estado}): {', '.join(cargados)}")
    if "bfa" in cargados:
        print(f"Recuerda: la letra de Fluidez Verbal es «{args.bfa_letra_fv}». El aplicador no puede leer la regla; "
              "comunicasela en privado antes de la sesion.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
