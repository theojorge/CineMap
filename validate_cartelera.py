#!/usr/bin/env python3
"""Valida los JSON de cartelera antes de commitearlos.

Chequea estructura, horarios, cines/funciones mínimas, cadenas clave y que la
nueva corrida no pierda cadenas o funciones respecto de la versión en HEAD
(para evitar que un scraper caído pise datos buenos, como pasó con Atlas y
Cinépolis).

Uso:
    python validate_cartelera.py --json-dir public/cartelera
"""

import argparse
import json
import os
import re
import subprocess
import sys
from datetime import datetime
from zoneinfo import ZoneInfo

TIME_RE = re.compile(r"^([01]?\d|2[0-3]):[0-5]\d$")
DATE_FILE_RE = re.compile(r"^(\d{4}-\d{2}-\d{2})\.json$")

CADENAS_CLAVE = ("Cinemark Hoyts", "Multiplex", "Showcase")
MIN_CINES = 25
MIN_FUNCIONES = 100
# Para fechas nuevas (sin versión previa en HEAD) el escáner puede encontrar
# horarios todavía parciales, sobre todo en feriados o al final de la semana.
MIN_CINES_NUEVA = 5
MIN_FUNCIONES_NUEVA = 20


def cadena_de_slug(slug: str) -> str:
    if slug.startswith("imax-showcase") or slug.startswith("showcase"):
        return "Showcase"
    if slug.startswith("cinemark") or slug.startswith("hoyts"):
        return "Cinemark Hoyts"
    if slug.startswith("multiplex"):
        return "Multiplex"
    if slug.startswith("atlas"):
        return "Atlas Cines"
    if slug.startswith("cinepolis"):
        return "Cinépolis"
    return "Otras"


def minutos_de_horario(horario) -> int | None:
    try:
        horas, minutos = str(horario).split(":")
        return int(horas) * 60 + int(minutos)
    except (ValueError, AttributeError):
        return None


def resumen(datos: list, hora_minima: int | None = None) -> dict:
    por_cadena = {}
    total_funciones = 0
    for cine in datos:
        if not isinstance(cine, dict):
            continue
        slug = str(cine.get("slug", ""))
        cadena = cadena_de_slug(slug)
        funciones = 0
        for pelicula in cine.get("peliculas") or []:
            if isinstance(pelicula, dict):
                for funcion in pelicula.get("funciones") or []:
                    if isinstance(funcion, dict):
                        if hora_minima is not None:
                            mins = minutos_de_horario(funcion.get("horario", ""))
                            if mins is None or mins < hora_minima:
                                continue
                        funciones += 1
        por_cadena[cadena] = por_cadena.get(cadena, 0) + funciones
        total_funciones += funciones
    return {"cines": len(datos), "funciones": total_funciones, "por_cadena": por_cadena}


def validar_contra_head(
    fecha: str,
    actual: dict,
    previo: list,
    es_hoy: bool,
    hora_minima: int | None,
) -> list:
    """Compara la corrida actual contra HEAD.

    Para el día de hoy el scanner elimina las funciones que ya empezaron, así
    que comparamos contra las funciones de HEAD que todavía serían futuras a
    esta hora. Para fechas futuras se exige que no caiga más de la mitad.
    """
    errores = []
    antes = resumen(previo, hora_minima if es_hoy else None)
    for cadena, funciones_antes in antes["por_cadena"].items():
        if funciones_antes < 5:
            continue
        funciones_ahora = actual["por_cadena"].get(cadena, 0)
        if funciones_ahora < funciones_antes * 0.5:
            errores.append(
                f"{fecha}: la cadena {cadena} cayó de {funciones_antes} "
                f"a {funciones_ahora} funciones respecto de HEAD"
            )
    if not es_hoy and actual["cines"] + 2 < antes["cines"]:
        errores.append(f"{fecha}: se perdieron cines ({antes['cines']} -> {actual['cines']})")
    return errores


def validar_minimos(
    fecha: str,
    actual: dict,
    es_hoy: bool,
    previo_completo: bool,
    es_pasado: bool = False,
) -> list:
    errores = []
    # Para el día de hoy no exigimos mínimos absolutos: a la tarde/noche
    # van quedando cada vez menos funciones futuras y es esperable. Un día
    # pasado puede quedar vacío hasta que el scanner lo borre en la próxima
    # corrida.
    if es_hoy or es_pasado:
        return errores
    if not previo_completo:
        # Fecha nueva o que en HEAD ya estaba publicada de forma parcial
        # (feriados, cadenas que aún no cargaron horarios). Sólo pedimos una
        # sanidad mínima para detectar un escáner totalmente roto.
        if actual["cines"] < MIN_CINES_NUEVA:
            errores.append(
                f"{fecha}: sólo {actual['cines']} cines (mínimo {MIN_CINES_NUEVA} para fecha parcial)"
            )
        if actual["funciones"] < MIN_FUNCIONES_NUEVA:
            errores.append(
                f"{fecha}: sólo {actual['funciones']} funciones "
                f"(mínimo {MIN_FUNCIONES_NUEVA} para fecha parcial)"
            )
        return errores
    if actual["cines"] < MIN_CINES:
        errores.append(
            f"{fecha}: sólo {actual['cines']} cines (mínimo {MIN_CINES})"
        )
    if actual["funciones"] < MIN_FUNCIONES:
        errores.append(
            f"{fecha}: sólo {actual['funciones']} funciones (mínimo {MIN_FUNCIONES})"
        )
    for cadena in CADENAS_CLAVE:
        if actual["por_cadena"].get(cadena, 0) == 0:
            errores.append(f"{fecha}: falta la cadena {cadena}")
    return errores


def validar_estructura(fecha: str, datos) -> list:
    errores = []
    if not isinstance(datos, list):
        return [f"{fecha}: el JSON raíz debe ser una lista"]
    for cine in datos:
        if not isinstance(cine, dict) or not cine.get("slug"):
            errores.append(f"{fecha}: cine sin slug")
            continue
        slug = cine["slug"]
        if not isinstance(cine.get("peliculas"), list):
            errores.append(f"{fecha}/{slug}: peliculas debe ser una lista")
            continue
        for pelicula in cine["peliculas"]:
            if not isinstance(pelicula, dict) or not pelicula.get("titulo"):
                errores.append(f"{fecha}/{slug}: película sin título")
                continue
            funciones = pelicula.get("funciones")
            if not isinstance(funciones, list):
                errores.append(f"{fecha}/{slug}: funciones debe ser una lista")
                continue
            for funcion in funciones:
                if not isinstance(funcion, dict):
                    errores.append(f"{fecha}/{slug}: función inválida")
                    continue
                horario = str(funcion.get("horario", ""))
                if not TIME_RE.match(horario):
                    errores.append(f"{fecha}/{slug}: horario inválido '{horario}'")
                if not funcion.get("formato"):
                    errores.append(f"{fecha}/{slug}: función sin formato")
    return errores


def leer_head(json_dir: str, nombre: str):
    ruta = os.path.join(json_dir, nombre).replace("\\", "/")
    try:
        salida = subprocess.check_output(
            ["git", "show", f"HEAD:{ruta}"], stderr=subprocess.DEVNULL, timeout=20
        )
        return json.loads(salida.decode("utf-8"))
    except Exception:
        return None


def main() -> int:
    parser = argparse.ArgumentParser(description="Valida los JSON de cartelera.")
    parser.add_argument("--json-dir", default="public/cartelera")
    parser.add_argument(
        "--sin-comparar-head",
        action="store_true",
        help="No comparar contra la versión de HEAD (útil fuera de git).",
    )
    args = parser.parse_args()

    if not os.path.isdir(args.json_dir):
        print(f"No existe el directorio {args.json_dir}", file=sys.stderr)
        return 1

    ahora = datetime.now(ZoneInfo("America/Argentina/Buenos_Aires"))
    hoy = ahora.strftime("%Y-%m-%d")
    hora_minima = ahora.hour * 60 + ahora.minute

    archivos = sorted(f for f in os.listdir(args.json_dir) if DATE_FILE_RE.match(f))
    if not archivos:
        print("No se encontraron archivos de cartelera", file=sys.stderr)
        return 1

    errores = []
    for nombre in archivos:
        fecha = DATE_FILE_RE.match(nombre).group(1)
        ruta = os.path.join(args.json_dir, nombre)
        try:
            with open(ruta, encoding="utf-8") as fp:
                datos = json.load(fp)
        except Exception as exc:
            errores.append(f"{fecha}: JSON inválido ({exc})")
            continue

        errores.extend(validar_estructura(fecha, datos))
        actual = resumen(datos if isinstance(datos, list) else [])
        es_hoy = fecha == hoy
        es_pasado = fecha < hoy

        previo = (
            None
            if args.sin_comparar_head or es_pasado
            else leer_head(args.json_dir, nombre)
        )
        previo_completo = False
        if isinstance(previo, list):
            resumen_previo = resumen(previo)
            previo_completo = (
                resumen_previo["cines"] >= MIN_CINES
                and resumen_previo["funciones"] >= MIN_FUNCIONES
            )

        errores.extend(
            validar_minimos(fecha, actual, es_hoy, previo_completo, es_pasado)
        )

        if isinstance(previo, list):
            errores.extend(
                validar_contra_head(fecha, actual, previo, es_hoy, hora_minima)
            )

        print(
            f"{fecha}: {actual['cines']} cines, {actual['funciones']} funciones, "
            + ", ".join(f"{k}={v}" for k, v in sorted(actual["por_cadena"].items()))
        )

    # Validación básica de precios.json si existe.
    precios_path = os.path.join(args.json_dir, "precios.json")
    if os.path.exists(precios_path):
        try:
            with open(precios_path, encoding="utf-8") as fp:
                precios = json.load(fp)
            if not isinstance(precios, dict) or not isinstance(precios.get("cines"), dict):
                errores.append("precios.json: estructura inválida")
        except Exception as exc:
            errores.append(f"precios.json: JSON inválido ({exc})")

    if errores:
        print("\nERRORES DE VALIDACIÓN:", file=sys.stderr)
        for error in errores:
            print(f"  - {error}", file=sys.stderr)
        return 1

    print("\nCartelera validada correctamente.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
