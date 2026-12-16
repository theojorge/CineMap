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

TIME_RE = re.compile(r"^([01]?\d|2[0-3]):[0-5]\d$")
DATE_FILE_RE = re.compile(r"^(\d{4}-\d{2}-\d{2})\.json$")

CADENAS_CLAVE = ("Cinemark Hoyts", "Multiplex", "Showcase")
MIN_CINES = 25
MIN_FUNCIONES = 100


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


def resumen(datos: list) -> dict:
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
                funciones += len(pelicula.get("funciones") or [])
        por_cadena[cadena] = por_cadena.get(cadena, 0) + funciones
        total_funciones += funciones
    return {"cines": len(datos), "funciones": total_funciones, "por_cadena": por_cadena}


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

        if not args.sin_comparar_head:
            previo = leer_head(args.json_dir, nombre)
            if isinstance(previo, list):
                antes = resumen(previo)
                for cadena, funciones_antes in antes["por_cadena"].items():
                    if funciones_antes < 5:
                        continue
                    funciones_ahora = actual["por_cadena"].get(cadena, 0)
                    if funciones_ahora < funciones_antes * 0.5:
                        errores.append(
                            f"{fecha}: la cadena {cadena} cayó de {funciones_antes} "
                            f"a {funciones_ahora} funciones respecto de HEAD"
                        )
                if actual["cines"] + 2 < antes["cines"]:
                    errores.append(
                        f"{fecha}: se perdieron cines ({antes['cines']} -> {actual['cines']})"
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
