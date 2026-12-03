"""Recorta las figuras y enunciados gráficos del cuadernillo de la BFA.

Uso:
    python recortar.py <dir_paginas> <dir_salida>

Requisitos:
    Python 3.10+ y Pillow (`pip install pillow`).

El script lee las coordenadas deterministas de `recortes.json` (ubicado junto a
este archivo), orienta verticalmente cada página `cuadernillo-NN.png`, genera
los 324 recortes en escala de grises optimizados con un ancho máximo de 600 px
conservando la proporción y valida al final que existan todos los archivos
esperados y que ninguno esté vacío.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from PIL import Image, ImageOps


ANCHO_MAXIMO_DEFECTO = 600


def esperados_bfa() -> list[str]:
    """Devuelve la lista exacta de los 324 archivos PNG requeridos."""
    archivos: list[str] = []
    for n in (1, 2):
        archivos.append(f"FIP-{n:02d}.png")
        for letra in ("A", "B", "C", "D", "E"):
            archivos.append(f"FIP-{n:02d}-{letra}.png")
    for n in range(3, 28):
        archivos.append(f"FI-{n:02d}.png")
        for letra in ("A", "B", "C", "D", "E"):
            archivos.append(f"FI-{n:02d}-{letra}.png")
    for n in (28, 29):
        archivos.append(f"DESP-{n:02d}.png")
        for letra in ("A", "B", "C", "D", "E"):
            archivos.append(f"DESP-{n:02d}-{letra}.png")
    for n in range(30, 50):
        archivos.append(f"DES-{n:02d}.png")
        for letra in ("A", "B", "C", "D", "E"):
            archivos.append(f"DES-{n:02d}-{letra}.png")
    archivos.append("LCP-50.png")
    for n in range(51, 66):
        archivos.append(f"LC-{n:02d}.png")
    for n in range(57, 67):
        archivos.append(f"NO-{n:02d}.png")
    for n in range(75, 79):
        archivos.append(f"NP-{n:02d}.png")
    return archivos


def cargar_pagina_vertical(ruta_pagina: Path) -> Image.Image:
    """Abre una página en escala de grises y la gira 90° en sentido horario si está apaisada."""
    with Image.open(ruta_pagina) as img:
        gris = ImageOps.exif_transpose(img).convert("L")
        if gris.width > gris.height:
            gris = gris.transpose(Image.Transpose.ROTATE_270)
        return gris.copy()


def procesar_recorte(
    pagina_img: Image.Image,
    caja: list[int],
    ancho_max: int,
    excluir: list[list[int]] | None = None,
) -> Image.Image:
    """Recorta `caja = [x0, y0, x1, y1]`, blanquea zonas excluidas y reduce si excede `ancho_max`."""
    x0, y0, x1, y1 = (int(v) for v in caja)
    if x0 < 0 or y0 < 0 or x1 > pagina_img.width or y1 > pagina_img.height:
        raise ValueError(
            f"Caja fuera de límites {caja} para página de {pagina_img.size}"
        )
    if x1 <= x0 or y1 <= y0:
        raise ValueError(f"Caja degenerada: {caja}")

    recorte = pagina_img.crop((x0, y0, x1, y1))
    if excluir:
        from PIL import ImageDraw

        dibujo = ImageDraw.Draw(recorte)
        for ex0, ey0, ex1, ey1 in excluir:
            dibujo.rectangle(
                [ex0 - x0, ey0 - y0, ex1 - x0, ey1 - y0],
                fill=255,
            )
    if recorte.width > ancho_max:
        nuevo_alto = max(1, round(recorte.height * ancho_max / recorte.width))
        recorte = recorte.resize((ancho_max, nuevo_alto), Image.Resampling.LANCZOS)
    return recorte


def validar_salida(dir_salida: Path, esperados: list[str]) -> None:
    """Verifica que existan todos los archivos esperados y que ninguno esté vacío o en blanco."""
    faltantes: list[str] = []
    vacios: list[str] = []
    for nombre in esperados:
        ruta = dir_salida / nombre
        if not ruta.is_file():
            faltantes.append(nombre)
            continue
        if ruta.stat().st_size == 0:
            vacios.append(f"{nombre} (0 bytes)")
            continue
        with Image.open(ruta) as img:
            w, h = img.size
            if w == 0 or h == 0:
                vacios.append(f"{nombre} (dimensión nula)")
                continue
            extremos = img.getextrema()
            if isinstance(extremos, tuple) and extremos[0] == extremos[1]:
                vacios.append(f"{nombre} (imagen uniforme sin contenido)")

    if faltantes or vacios:
        detalles: list[str] = []
        if faltantes:
            detalles.append(f"faltantes ({len(faltantes)}): {faltantes[:10]}")
        if vacios:
            detalles.append(f"vacíos ({len(vacios)}): {vacios[:10]}")
        raise RuntimeError("Validación fallida — " + "; ".join(detalles))


def generar_recortes(
    dir_paginas: Path,
    dir_salida: Path,
    ruta_json: Path,
) -> int:
    """Genera todos los recortes declarados en `ruta_json` y valida la salida."""
    if not dir_paginas.is_dir():
        raise FileNotFoundError(f"No existe el directorio de páginas: {dir_paginas}")
    if not ruta_json.is_file():
        raise FileNotFoundError(f"No existe el archivo de coordenadas: {ruta_json}")

    datos = json.loads(ruta_json.read_text(encoding="utf-8"))
    ancho_max = int(datos.get("ancho_max", ANCHO_MAXIMO_DEFECTO))
    lista_recortes = datos["recortes"]

    dir_salida.mkdir(parents=True, exist_ok=True)

    # Agrupar por número de página para abrir cada PNG grande una sola vez.
    por_pagina: dict[int, list[dict]] = {}
    for item in lista_recortes:
        pag = int(item["pagina"])
        por_pagina.setdefault(pag, []).append(item)

    generados = 0
    for pag in sorted(por_pagina):
        ruta_pagina = dir_paginas / f"cuadernillo-{pag:02d}.png"
        if not ruta_pagina.is_file():
            raise FileNotFoundError(f"Falta la página requerida: {ruta_pagina}")
        pagina_img = cargar_pagina_vertical(ruta_pagina)
        for item in por_pagina[pag]:
            salida = procesar_recorte(
                pagina_img,
                item["caja"],
                ancho_max,
                item.get("excluir"),
            )
            destino = dir_salida / item["archivo"]
            salida.save(destino, format="PNG", optimize=True)
            generados += 1

    esperados = esperados_bfa()
    validar_salida(dir_salida, esperados)
    return generados


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Genera los 324 recortes de la BFA a partir del cuadernillo y recortes.json."
    )
    parser.add_argument("dir_paginas", type=Path, help="Directorio con cuadernillo-NN.png")
    parser.add_argument("dir_salida", type=Path, help="Directorio de salida para los PNG")
    parser.add_argument(
        "--recortes",
        type=Path,
        default=Path(__file__).with_name("recortes.json"),
        help="Ruta alternativa a recortes.json",
    )
    args = parser.parse_args()

    total = generar_recortes(args.dir_paginas, args.dir_salida, args.recortes)
    print(f"OK: {total} imágenes generadas y validadas en {args.dir_salida}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
