#!/usr/bin/env python3
"""Importa el demo en Supabase local y carga sus recortes en el bucket privado."""

import argparse
import csv
import hashlib
import json
import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import unquote, urlsplit


DEMO = Path(__file__).resolve().parent
PROJECT = DEMO.parent.parent
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"


def local_url(value):
    url = urlsplit(value)
    if url.hostname not in ("localhost", "127.0.0.1", "::1"):
        raise ValueError("El importador requiere Supabase local.")
    return url


def psql(database, *args):
    database = local_url(database)
    return subprocess.run(
        ["psql", "-X", "-v", "ON_ERROR_STOP=1", "-h", database.hostname,
         "-p", str(database.port), "-U", unquote(database.username),
         "-d", database.path.lstrip("/"), *args],
        cwd=DEMO,
        env={**os.environ, "PGPASSWORD": unquote(database.password)},
        check=True,
    )


def upload(status, captures):
    endpoint = status["STORAGE_S3_URL"].rstrip("/")
    local_url(endpoint)
    region = status["S3_PROTOCOL_REGION"]
    credentials = status["S3_PROTOCOL_ACCESS_KEY_ID"] + ":" + status["S3_PROTOCOL_ACCESS_KEY_SECRET"]
    config = f'aws-sigv4 = "aws:amz:{region}:s3"\nuser = {json.dumps(credentials)}\n'

    def put(image):
        path, metadata = image
        url = f'{endpoint}/images/{metadata["ruta"]}'
        command = ["curl", "--config", "-", "--silent", "--show-error", "--max-time", "30"]
        head = subprocess.check_output(
            [*command, "--head", "--output", os.devnull, "--write-out", "%{http_code}", url],
            input=config.encode(),
        )
        if head == b"404":
            subprocess.run(
                [*command, "--fail", "--retry", "2", "--header", "Content-Type: image/png",
                 "--upload-file", str(path), url],
                input=config.encode(), check=True,
            )
        elif head != b"200":
            raise ValueError(f"S3 devolvió HTTP {head.decode()} al consultar {path.name}.")
        return metadata

    with ThreadPoolExecutor(max_workers=4) as pool:
        return list(pool.map(put, captures))


def load_captures(directory):
    captures = []
    with (DEMO / "items.csv").open(encoding="utf-8", newline="") as file:
        for item in csv.DictReader(file):
            path = directory / item["archivo"]
            content = path.read_bytes()
            if not content.startswith(PNG_SIGNATURE):
                raise ValueError(f"{path} no es un PNG.")
            digest = hashlib.sha256(content).hexdigest()
            captures.append((path, {
                "codigo": item["codigo"],
                "ruta": f'demo-instrumentos/{item["codigo"].lower()}/{digest}.png',
                "bytes": len(content),
                "sha256": digest,
            }))
    return captures


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("recortes", type=Path, help="Directorio de recortes PNG extraídos del ZIP del demo")
    args = parser.parse_args()
    captures = load_captures(args.recortes.resolve())

    status = json.loads(subprocess.check_output(["supabase", "--workdir", str(PROJECT), "status", "-o", "json"]))
    database = status["DB_URL"]
    psql(database, "-q", "-c", """
        DO $$ BEGIN
            IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'images' AND NOT public) THEN
                RAISE EXCEPTION 'Se requiere el bucket privado images en Supabase local';
            END IF;
            IF NOT EXISTS (SELECT 1 FROM public.usuario WHERE usuario_id = 'a0000000-0000-4000-8000-000000000002') THEN
                RAISE EXCEPTION 'Se requieren los datos de demo de supabase/seed.sql';
            END IF;
        END $$;
    """)
    images = upload(status, captures)
    print(f"{len(images)} recortes disponibles en el bucket privado images.", flush=True)
    psql(database, "-q", "-v", f"imagenes={json.dumps(images)}", "-f", "cargar.sql")


if __name__ == "__main__":
    try:
        main()
    except (KeyError, OSError, ValueError, subprocess.CalledProcessError) as exc:
        sys.exit(f"No se pudo completar la carga del demo ({type(exc).__name__})."
                 if isinstance(exc, subprocess.CalledProcessError) else str(exc))
