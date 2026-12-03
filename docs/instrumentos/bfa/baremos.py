#!/usr/bin/env python3
"""Convierte las Normas Nacionales de la BFA (Nicaragua 1992) a docs/instrumentos/bfa/baremos.csv.

Lee el archivo de texto exportado de las normas, limpia artefactos de puntuacion y formato
(por ejemplo '12-15.', '9-10.', '61.0', '0.0'), omite celdas vacias o '-', extiende los
extremos de cada factor hasta cubrir [0, maximo_teorico] y ajusta el limite superior de
cada rango intermedio a (minimo_siguiente - 0.01) para cubrir tambien puntajes decimales
(p. ej. '36,37.99' antes de '38,39.99', sin dejar huecos entre enteros para puntajes
manuales con decimales como FV). Valida que no existan huecos, solapes ni inversiones
dentro de cada factor.

Extensiones aplicadas por cobertura [0, maximo_teorico]:
  - VOC1 (max 35): Pc 99 [18, 24] -> [18, 35]
  - VOC2 (max 35): Pc 99 [21, 24] -> [21, 35]
  - VOCT (max 70): Pc 99 [37, 42] -> [37, 70]
  - CV   (max 30): Pc 1 [3, 4] -> [0, 4.99]; Pc 99 [17, 19] -> [17, 30]
  - FV   (max 999): Pc 99 [61, 61] -> [61, 999]
  - R1   (max 20): Pc 99 [12, 15] -> [12, 20]
  - R2   (max 30): Pc 1 [1, 3] -> [0, 3.99]; Pc 99 [16, 18] -> [16, 30]
  - RT   (max 50): Pc 99 [27, 32] -> [27, 50]
  - S1   (max 40): Pc 1 [1, 7] -> [0, 7.99]; Pc 99 [27, 27] -> [27, 40]
  - S2   (max 44): Pc 99 [34, 34] -> [34, 44]
  - ST   (max 84): Pc 1 [1, 9] -> [0, 9.99]; Pc 99 [58, 58] -> [58, 84]
  - N1   (max 50): Pc 99 [39, 43] -> [39, 50]
  - N2   (max 20): Pc 99 [13, 16] -> [13, 20]
  - NT   (max 70): Pc 1 [1, 6] -> [0, 6.99]; Pc 99 [46, 60] -> [46, 70]
  - EIV  (max 999): Pc 1 [32, 46] -> [0, 47.99]; Pc 99 [126, 137] -> [126, 999]
  - EIC  (max 254): Pc 1 [25, 41] -> [0, 41.99]; Pc 99 [142, 175] -> [142, 254]
  - EIG  (max 999): Pc 1 [63, 94] -> [0, 94.99]; Pc 99 [258, 304] -> [258, 999]
  - AE   (max 200): Pc 1 [19, 29] -> [0, 30.99]; Pc 99 [105, 112] -> [105, 200]

Cobertura continua y huecos impresos entre percentiles consecutivos:
  - Cada rango no final cubre [minimo, minimo_siguiente - 0.01], incluyendo los huecos impresos
    entre enteros (puntajes que aun no alcanzan el minimo del percentil siguiente). Casos de
    hueco impreso en la tabla de 1992:
      - RT 26..26.99 -> Pc 97;  ST 50..50.99 -> Pc 90
      - EIV 47..47.99 -> Pc 1;  EIV 101..101.99 -> Pc 80
      - EIC 122..122.99 -> Pc 90;  EIC 129..129.99 -> Pc 95
      - EIG 237..238.99 -> Pc 95;  EIG 257..257.99 -> Pc 97
      - AE 30..30.99 -> Pc 1;  AE 96..104.99 -> Pc 97
  - En el CSV se escriben 2 decimales solo cuando el numero no es entero (p. ej. `36,37.99`).

Si la tabla contiene solapes o inversiones entre percentiles consecutivos, el script informa el
detalle exacto y termina con codigo de salida 1 sin sobrescribir el CSV.

Uso:
  python3 docs/instrumentos/bfa/baremos.py [ruta_normas] [--salida docs/instrumentos/bfa/baremos.csv]

Solo usa la biblioteca estandar de Python 3.10+.
"""

from __future__ import annotations

import argparse
import csv
import sys
from dataclasses import dataclass
from decimal import Decimal
from pathlib import Path

RUTA_NORMAS_DEFECTO = Path(
    "/Users/gabi0808/.t3/userdata/attachments/"
    "2f7ae87a-e514-4f5c-842a-09be224c963b-bc0a0e92-df20-4190-9284-8c7b66493f47-xlsx.xlsx.txt"
)
RUTA_SALIDA_DEFECTO = Path(__file__).with_name("baremos.csv")

ENCABEZADO_A_FACTOR = {
    "Voc. 1": "VOC1",
    "Voc. 2": "VOC2",
    "Voc. T": "VOCT",
    "C. V.": "CV",
    "F. V.": "FV",
    "R 1": "R1",
    "R 2": "R2",
    "R T": "RT",
    "S 1": "S1",
    "S 2": "S2",
    "S T": "ST",
    "N 1": "N1",
    "N 2": "N2",
    "NT": "NT",
    "EIV": "EIV",
    "EIC": "EIC",
    "EIG": "EIG",
    "AE": "AE",
}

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

ORDEN_FACTORES = list(MAXIMOS_TEORICOS.keys())


PASO_DECIMAL = Decimal("0.01")


@dataclass
class RangoBaremo:
    factor: str
    minimo: Decimal
    maximo: Decimal
    percentil: int
    categoria: str
    orden: int = 0


def parse_entero(texto: str, contexto: str) -> int:
    limpio = texto.strip().rstrip(".")
    try:
        valor = float(limpio)
    except ValueError as error:
        raise ValueError(f"{contexto}: valor numerico invalido '{texto}'") from error
    if not valor.is_integer():
        raise ValueError(f"{contexto}: se esperaba entero y vino '{texto}'")
    return int(valor)


def parse_celda_rango(celda: str, contexto: str) -> tuple[int, int] | None:
    limpio = celda.strip()
    if not limpio or limpio == "-":
        return None
    limpio = limpio.rstrip(".")
    if "-" in limpio:
        partes = limpio.split("-")
        if len(partes) != 2:
            raise ValueError(f"{contexto}: rango malformado '{celda}'")
        minimo = parse_entero(partes[0], contexto)
        maximo = parse_entero(partes[1], contexto)
        return minimo, maximo
    valor = parse_entero(limpio, contexto)
    return valor, valor


def leer_normas(ruta: Path) -> dict[str, list[RangoBaremo]]:
    lineas = ruta.read_text(encoding="utf-8").splitlines()
    indice_cabecera = None
    columnas: list[str] = []
    for idx, linea in enumerate(lineas):
        partes = [p.strip() for p in linea.split("\t")]
        if partes and partes[0] == "Pt.":
            indice_cabecera = idx
            columnas = partes
            break
    if indice_cabecera is None:
        raise ValueError(f"{ruta}: no se encontro la fila de cabecera que inicia con 'Pt.'")

    indices_pt = [i for i, col in enumerate(columnas) if col == "Pt."]
    columnas_factor: dict[int, str] = {}
    for i, col in enumerate(columnas):
        if col == "Pt.":
            continue
        if col not in ENCABEZADO_A_FACTOR:
            raise ValueError(f"{ruta}: columna desconocida '{col}' en la cabecera")
        columnas_factor[i] = ENCABEZADO_A_FACTOR[col]

    faltantes = [f for f in ORDEN_FACTORES if f not in columnas_factor.values()]
    if faltantes:
        raise ValueError(f"{ruta}: faltan factores en la cabecera: {', '.join(faltantes)}")

    por_factor: dict[str, list[RangoBaremo]] = {f: [] for f in ORDEN_FACTORES}
    for num_linea, linea in enumerate(lineas[indice_cabecera + 1 :], start=indice_cabecera + 2):
        if not linea.strip():
            continue
        celdas = linea.split("\t")
        if len(celdas) < len(columnas):
            raise ValueError(
                f"{ruta}:{num_linea}: se esperaban {len(columnas)} columnas y hay {len(celdas)}"
            )
        percentil = parse_entero(celdas[indices_pt[0]], f"{ruta}:{num_linea} Pt.")
        for pt_idx in indices_pt[1:]:
            otro_pt = parse_entero(celdas[pt_idx], f"{ruta}:{num_linea} Pt.")
            if otro_pt != percentil:
                raise ValueError(
                    f"{ruta}:{num_linea}: columnas Pt. inconsistentes ({percentil} vs {otro_pt})"
                )
        for col_idx, factor in columnas_factor.items():
            rango = parse_celda_rango(celdas[col_idx], f"{ruta}:{num_linea} {factor} Pc {percentil}")
            if rango is None:
                continue
            minimo, maximo = rango
            if minimo > maximo:
                raise ValueError(
                    f"{ruta}:{num_linea} {factor} Pc {percentil}: minimo {minimo} > maximo {maximo}"
                )
            por_factor[factor].append(
                RangoBaremo(
                    factor=factor,
                    minimo=Decimal(minimo),
                    maximo=Decimal(maximo),
                    percentil=percentil,
                    categoria=f"Pc {percentil}",
                )
            )
    return por_factor


def extender_y_validar(por_factor: dict[str, list[RangoBaremo]]) -> list[RangoBaremo]:
    errores: list[str] = []
    resultado: list[RangoBaremo] = []

    for factor in ORDEN_FACTORES:
        rangos = sorted(por_factor[factor], key=lambda r: r.percentil)
        if not rangos:
            errores.append(f"{factor}: no tiene rangos con valor")
            continue

        max_teorico = Decimal(MAXIMOS_TEORICOS[factor])
        if rangos[0].minimo < 0:
            errores.append(
                f"{factor} Pc {rangos[0].percentil}: puntaje minimo negativo ({rangos[0].minimo})"
            )
        else:
            rangos[0].minimo = Decimal(0)

        if rangos[-1].maximo > max_teorico:
            errores.append(
                f"{factor} Pc {rangos[-1].percentil}: maximo {rangos[-1].maximo} supera el maximo teorico {max_teorico}"
            )
        else:
            rangos[-1].maximo = max_teorico

        for idx in range(len(rangos) - 1):
            actual = rangos[idx]
            siguiente = rangos[idx + 1]
            if siguiente.percentil <= actual.percentil:
                errores.append(
                    f"{factor}: percentil no creciente Pc {actual.percentil} -> Pc {siguiente.percentil}"
                )
            if siguiente.minimo <= actual.maximo:
                errores.append(
                    f"{factor}: solape/inversion entre Pc {actual.percentil} [{actual.minimo}, {actual.maximo}] "
                    f"y Pc {siguiente.percentil} [{siguiente.minimo}, {siguiente.maximo}]"
                )
            else:
                if siguiente.minimo > actual.maximo + 1:
                    # Hueco impreso: el puntaje aun no alcanza el minimo del percentil siguiente,
                    # asi que conserva el percentil inferior.
                    print(
                        f"{factor}: {int(actual.maximo) + 1}..{int(siguiente.minimo) - 1} sin fila en la tabla; "
                        f"se asigna a Pc {actual.percentil}",
                        file=sys.stderr,
                    )
                actual.maximo = siguiente.minimo - PASO_DECIMAL

        for orden, rango in enumerate(rangos, start=1):
            rango.orden = orden
            resultado.append(rango)

    if errores:
        detalle = "\n".join(f"  - {e}" for e in errores)
        raise ValueError(f"Se encontraron errores de continuidad/cobertura en las normas:\n{detalle}")

    return resultado


def formatear_numero(valor: Decimal) -> str:
    normalizado = valor.normalize()
    if normalizado == normalizado.to_integral_value():
        return str(int(normalizado))
    return f"{valor:.2f}"


def escribir_csv(rangos: list[RangoBaremo], salida: Path) -> None:
    salida.parent.mkdir(parents=True, exist_ok=True)
    with salida.open("w", encoding="utf-8", newline="") as archivo:
        escritor = csv.writer(archivo)
        escritor.writerow(["factor", "minimo", "maximo", "percentil", "categoria", "orden"])
        for rango in rangos:
            escritor.writerow(
                [
                    rango.factor,
                    formatear_numero(rango.minimo),
                    formatear_numero(rango.maximo),
                    rango.percentil,
                    rango.categoria,
                    rango.orden,
                ]
            )


def main() -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument(
        "normas",
        nargs="?",
        type=Path,
        default=RUTA_NORMAS_DEFECTO,
        help="ruta al archivo de texto con las normas Nicaragua 1992",
    )
    parser.add_argument(
        "--salida",
        "-o",
        type=Path,
        default=RUTA_SALIDA_DEFECTO,
        help="ruta de salida para baremos.csv",
    )
    args = parser.parse_args()

    if not args.normas.is_file():
        print(f"Error: no existe el archivo de normas: {args.normas}", file=sys.stderr)
        return 1

    try:
        por_factor = leer_normas(args.normas)
        rangos = extender_y_validar(por_factor)
        escribir_csv(rangos, args.salida)
    except ValueError as error:
        print(f"Error en baremos: {error}", file=sys.stderr)
        return 1

    print(f"Baremos generados en {args.salida}: {len(rangos)} rangos en {len(ORDEN_FACTORES)} factores.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
