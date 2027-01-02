#!/usr/bin/env python3
"""
scan_cines.py — Escanea la cartelera de CABA y GBA (todas las cadenas) y arma
un listado de películas con horarios.

Fuente de datos: cartelera.ar, que agrupa los cines por zona (CABA, GBA Norte,
GBA Sur, GBA Oeste, Córdoba, Rosario, etc.) y agrega horarios de Cinemark,
Showcase, Multiplex, Cinépolis, Atlas, Hoyts, Cinemacenter e independientes.
Se eligió esta fuente en lugar de scrapear cada cadena directo porque esos
sitios son SPAs; cartelera.ar entrega el dato en HTML / RSC parseable.

Uso:
    pip install requests beautifulsoup4 --break-system-packages
    python3 scan_cines.py
    python3 scan_cines.py --zonas caba
    python3 scan_cines.py --zonas caba,"gba norte",córdoba
    python3 scan_cines.py --zonas todas
    python3 scan_cines.py --cadenas cinemark,atlas
    python3 scan_cines.py --fecha 2026-08-25 --dias 1
    python3 scan_cines.py --dias 1 --json salida.json --csv salida.csv

Por defecto recorre las zonas CABA + GBA Norte/Sur/Oeste, sin filtrar por
cadena. --cadenas queda como filtro opcional.

Notas:
- Este script hace scraping "amable": espera ~1 segundo entre pedidos y
  usa un User-Agent identificable. Si vas a correrlo seguido (ej. cron),
  subí el --delay y revisá los Términos de cartelera.ar.
- La página /cines es un Next.js que manda el listado en el payload RSC
  (self.__next_f). Si cambia el formato, correlo con --debug.
"""

import argparse
import csv
import html
import json
import os
import re
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field, asdict
from datetime import datetime, timedelta
from typing import Optional
from urllib.parse import urljoin, urlparse, parse_qs, unquote
from zoneinfo import ZoneInfo

import requests
import urllib3
from bs4 import BeautifulSoup

urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

BASE_URL = "https://cartelera.ar"
CINEMARK_BASE_URL = "https://bff.cinemark.com.ar/api"
MULTIPLEX_BASE_URL = "https://multiplex.com.ar"
MULTIPLEX_PRECIOS_URL = f"{MULTIPLEX_BASE_URL}/precios/"
CINEMARK_WEB_URL = "https://www.cinemark.com.ar"
SHOWCASE_DATA_URL = "https://todoshowcase.com/cron/data.js"
SHOWCASE_PRECIOS_URL = "https://todoshowcase.com/precios"
CINEPOLIS_TICKETS_Q = """query Tickets($countryId: String!, $sessionId: String!, $cinemaVistaId: String!, $userSessionId: String) {
  tickets(countryId: $countryId, cinemaVistaId: $cinemaVistaId, sessionId: $sessionId, userSessionId: $userSessionId) {
    areaCategoryCode
    tickets { id ticketTypeCode ticketCode description ticketDescription priceInCents bookingFee taxInCents displaySequence quantityAvailablePerOrder type isPackageTicket }
  }
}"""
ALIAS_TITULOS_FUENTES = {
    "puedes verlo todo": "you can see everything",
    "el angel guardian": "el angel",
}
HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (compatible; ScanCinesBot/1.0; uso personal; "
        "+https://cartelera.ar)"
    )
}
CINEMARK_HEADERS = {
    "country": "AR",
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/151.0.0.0 Safari/537.36",
    "Accept": "application/json",
}

TIME_RE = re.compile(r"^([01]?\d|2[0-3]):[0-5]\d$")
FORMAT_RE = re.compile(
    r"\b(2D|3D|4D|4DX|XD|IMAX|D-?BOX|PREMIER|COMFORT|LASER|SCREENX|"
    r"DOBLADA|SUBTITULADA|CASTELLANO)\b",
    re.IGNORECASE,
)
# Precio por función, tal como lo concatena el HTML: "$24.000Jub. $17.000Men. $17.000"
# Jub./Men. son opcionales porque algunos formatos (ej. estrenos especiales)
# solo muestran precio general.
PRICE_RE = re.compile(
    r"^\$([\d.,]+)"
    r"(?:\s*Jub\.?\s*\$([\d.,]+))?"
    r"(?:\s*Men\.?\s*\$([\d.,]+))?$"
)
SLUG_RE = re.compile(r"/cine/([a-z0-9-]+)")
FLIGHT_PUSH_RE = re.compile(r'self\.__next_f\.push\(\[1,"((?:\\.|[^"\\])*)"\]\)')
CHUNK_ID_RE = re.compile(r"(?:^|\n)([0-9a-f]+):")
LREF_RE = re.compile(r'"\$L([0-9a-f]+)"')
SECTION_RE = re.compile(r'\["\$","section","([^"]+)"')
PELICULAS_RE = re.compile(r'\[(\d+)," ","películas"\]')

# Alias de CLI → zonas publicadas en /cines. "gba" cubre las tres del conurbano.
ZONAS_AMBA = ("CABA", "GBA Norte", "GBA Sur", "GBA Oeste")
ZONA_ALIASES = {
    "caba": ("CABA",),
    "capital": ("CABA",),
    "amba": ZONAS_AMBA,
    "gba": ("GBA Norte", "GBA Sur", "GBA Oeste"),
    "gba norte": ("GBA Norte",),
    "gba-norte": ("GBA Norte",),
    "gbanorte": ("GBA Norte",),
    "gba sur": ("GBA Sur",),
    "gba-sur": ("GBA Sur",),
    "gbasur": ("GBA Sur",),
    "gba oeste": ("GBA Oeste",),
    "gba-oeste": ("GBA Oeste",),
    "gbaoeste": ("GBA Oeste",),
}

# Prefijos de slug → nombre de cadena, por si el payload no trae la etiqueta.
CADENA_POR_SLUG = (
    ("cinemark", "Cinemark Hoyts"),
    ("hoyts", "Cinemark Hoyts"),
    ("showcase", "Showcase"),
    ("imax-showcase", "Showcase"),
    ("multiplex", "Multiplex"),
    ("cinepolis", "Cinépolis"),
    ("atlas", "Atlas Cines"),
    ("cinemacenter", "Cinemacenter"),
)

CADENA_API = {
    "atlas": "Atlas Cines",
    "cinemark": "Cinemark Hoyts",
    "cinepolis": "Cinépolis",
    "independiente": "Cine Independiente",
    "multiplex": "Multiplex",
    "showcase": "Showcase",
}

IDIOMA_API = {
    "cas": "Doblada",
    "sub": "Subtitulada",
    "vos": "V.O.S.",
}

CINEMARK_SLUGS = {
    "abasto": "hoyts-abasto",
    "altoavellaneda": "cinemark-avellaneda",
    "caballito": "cinemark-caballito",
    "dot": "hoyts-dot-baires",
    "malvinasargentinas": "cinemark-malvinas-argentinas",
    "moreno": "hoyts-moreno",
    "moron": "hoyts-moron",
    "palermo": "cinemark-palermo",
    "puertomadero": "cinemark-puerto-madero",
    "quilmes": "hoyts-quilmes",
    "sanjusto": "cinemark-san-justo",
    "soleil": "cinemark-soleil",
    "temperley": "hoyts-temperley",
    "tortugas": "cinemark-tortugas",
    "unicenter": "hoyts-unicenter",
}

MULTIPLEX_SLUGS = {
    "multiplex belgrano": "multiplex-belgrano",
    "multiplex canning": "multiplex-canning",
    "multiplex lavalle": "multiplex-lavalle",
    "multiplex pilar": "multiplex-pilar",
}

# Códigos de complejo del sitio nuevo de Multiplex (multiplex.com.ar).
MULTIPLEX_COMPLEJOS = {
    "180": ("multiplex-canning", "Multiplex Canning"),
    "182": ("multiplex-belgrano", "Multiplex Belgrano"),
    "184": ("multiplex-lavalle", "Multiplex Lavalle"),
    "187": ("multiplex-pilar", "Multiplex Pilar"),
}

# Códigos de complejo de Atlas Cines (atlascines.com).
ATLAS_COMPLEJOS = {
    "191": ("atlas-caballito", "Atlas Caballito"),
    "192": ("atlas-catan", "Atlas Catán"),
    "194": ("atlas-alcorta", "Atlas Alcorta"),
    "195": ("atlas-patio-bullrich", "Atlas Patio Bullrich"),
    "196": ("atlas-nordelta", "Atlas Nordelta"),
    "197": ("atlas-flores", "Atlas Flores"),
    "198": ("atlas-liniers", "Atlas Liniers"),
}

ATLAS_CINES_WEB = {
    "atlas-caballito": "caballito",
    "atlas-catan": "catan",
    "atlas-alcorta": "alcorta",
    "atlas-patio-bullrich": "patio-bullrich",
    "atlas-nordelta": "nordelta",
    "atlas-flores": "flores",
    "atlas-liniers": "liniers",
}

# Ids de cine de Cinépolis (API GraphQL) → slug del seed.
CINEPOLIS_CINES = {
    "cinepolis-avellaneda-buenos-aires": ("cinepolis-avellaneda", "Cinépolis Avellaneda"),
    "cinepolis-houssay-buenos-aires": ("cinepolis-houssay", "Cinépolis Houssay"),
    "cinepolis-lujan-buenos-aires": ("cinepolis-lujan", "Cinépolis Luján"),
    "cinepolis-pilar-buenos-aires": ("cinepolis-pilar", "Cinépolis Pilar"),
    "cinepolis-recoleta-buenos-aires": ("cinepolis-recoleta", "Cinépolis Recoleta"),
    "cinepolis-merlo-buenos-aires": ("cinepolis-merlo", "Cinépolis Merlo"),
}
CINEPOLIS_GRAPHQL_URL = "https://api-g.cinepolis.com/v2/billboards/graphql"
CINEPOLIS_LOCATIONS_URL = "https://api-g.cinepolis.com/shared-services/locations/graphql"
CINEPOLIS_API_HEADERS = {
    "content-type": "application/json",
    "country-id": "AR",
    "language": "ES",
    "x-apikey": "lQM6Mkvri1iHksKKCfpAiwGXq0YUZA7Nn6XAXRPr4i13LwXo",
    "origin": "https://cinepolis.com",
    "referer": "https://cinepolis.com/",
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36"
    ),
}
CINEPOLIS_MOVIES_Q = """query Movies($countryId: String!, $category: String, $cinemas: String, $after: String, $limit: Int, $isAbsoluteMediaPath: Boolean) {
  movies(countryId: $countryId, category: $category, cinemas: $cinemas, after: $after, limit: $limit, isAbsoluteMediaPath: $isAbsoluteMediaPath) {
    totalCount
    edges { node { id name originalName media { resource type code sizes { large medium small } } } }
  }
}"""
CINEPOLIS_BILLBOARD_Q = """query Billboard($countryId: String!, $movieId: String!, $cinemas: String!, $timezone: String) {
  billboard(countryId: $countryId, movieId: $movieId, cinemas: $cinemas, timezone: $timezone) {
    dates
    schedules { cinemaId cityId movieId dates { date languages { language displayLanguage showtimes { format { icon name } sessionId datetime screen experience { icon name } movieVistaId cinemaVistaId availability isAllocatedSeating } } } }
  }
}"""


@dataclass
class Funcion:
    horario: str
    formato: str
    precio_general: Optional[int] = None
    precio_jubilado: Optional[int] = None
    precio_menor: Optional[int] = None
    # Identificadores para butacas on-demand:
    #  - df: código de función Multiplex/Atlas (formato `codComp-AAAAMMDD-...`)
    #  - cinemark: payload JSON {cinemaId, sessionId, corporateFilmId} del BFF
    df: Optional[str] = None
    cinemark: Optional[str] = None
    cinepolis: Optional[str] = None
    showcase: Optional[str] = None


@dataclass
class Pelicula:
    titulo: str
    url: str
    imagen: str = ""
    funciones: list = field(default_factory=list)


@dataclass
class Cine:
    cadena: str
    nombre: str
    slug: str
    zona: str = ""
    direccion: str = ""
    peliculas: list = field(default_factory=list)


def log(msg: str, debug_only: bool = False, debug: bool = False):
    if debug_only and not debug:
        return
    print(msg, file=sys.stderr)


def get_con_reintentos(
    session: requests.Session,
    url: str,
    *,
    params: Optional[dict] = None,
    headers: Optional[dict] = None,
    timeout: int = 20,
    intentos: int = 4,
    debug: bool = False,
    contexto: str = "",
    permitir_sin_ssl: bool = False,
) -> requests.Response:
    ultimo_error = None
    verify = True
    for intento in range(intentos):
        try:
            resp = session.get(
                url,
                params=params,
                headers=headers or HEADERS,
                timeout=timeout,
                verify=verify,
            )
            if resp.status_code in (425, 429, 500, 502, 503, 504):
                raise requests.HTTPError(f"HTTP {resp.status_code}", response=resp)
            resp.raise_for_status()
            return resp
        except requests.exceptions.SSLError as e:
            ultimo_error = e
            if permitir_sin_ssl and verify:
                verify = False
                log(
                    f"  !! {contexto or url}: certificado SSL inv\u00e1lido ({e}); "
                    "reintentando sin verificaci\u00f3n",
                    True,
                    debug,
                )
                continue
            if intento == intentos - 1:
                break
            time.sleep(min(2 ** intento, 8))
        except requests.RequestException as e:
            ultimo_error = e
            if intento == intentos - 1:
                break
            espera = min(2 ** intento, 8)
            log(
                f"  !! {contexto or url}: intento {intento + 1}/{intentos} fallo ({e}); "
                f"reintento en {espera}s",
                True,
                debug,
            )
            time.sleep(espera)
    assert ultimo_error is not None
    raise ultimo_error


def get_soup(
    url: str,
    session: requests.Session,
    timeout: int = 20,
    debug: bool = False,
) -> BeautifulSoup:
    resp = get_con_reintentos(
        session,
        url,
        headers=HEADERS,
        timeout=timeout,
        debug=debug,
        contexto="cartelera.ar",
    )
    return BeautifulSoup(resp.text, "html.parser")


def unescape_js_string(s: str) -> str:
    """Desescapa el string que Next.js mete en self.__next_f.push([1, "..."])."""
    out = []
    i = 0
    n = len(s)
    while i < n:
        if s[i] == "\\" and i + 1 < n:
            nxt = s[i + 1]
            if nxt == "n":
                out.append("\n")
                i += 2
                continue
            if nxt == "t":
                out.append("\t")
                i += 2
                continue
            if nxt in '"\\/':
                out.append(nxt)
                i += 2
                continue
            if nxt == "u" and i + 5 < n:
                try:
                    out.append(chr(int(s[i + 2 : i + 6], 16)))
                    i += 6
                    continue
                except ValueError:
                    pass
        out.append(s[i])
        i += 1
    return "".join(out)


def extraer_flight(html: str) -> str:
    return unescape_js_string("".join(FLIGHT_PUSH_RE.findall(html)))


def parsear_chunks(flight: str) -> dict:
    chunks = {}
    matches = list(CHUNK_ID_RE.finditer(flight))
    for i, m in enumerate(matches):
        start = m.end()
        end = matches[i + 1].start() if i + 1 < len(matches) else len(flight)
        chunks[m.group(1)] = flight[start:end].strip()
    return chunks


def expandir_lrefs(texto: str, chunks: dict, depth: int = 0, seen: Optional[set] = None) -> str:
    """Reemplaza "$Lxx" por el contenido del chunk, para armar las cards completas."""
    if seen is None:
        seen = set()
    if depth > 40:
        return texto

    def repl(m):
        cid = m.group(1)
        if cid in seen or cid not in chunks:
            return m.group(0)
        seen.add(cid)
        return expandir_lrefs(chunks[cid], chunks, depth + 1, seen)

    return LREF_RE.sub(repl, texto)


def parsear_precio(texto: Optional[str]) -> Optional[int]:
    """Convierte '24.000' o '24.000,50' en un entero de pesos (redondea centavos)."""
    if not texto:
        return None
    limpio = texto.replace(".", "").split(",")[0]
    return int(limpio) if limpio.isdigit() else None


def inferir_cadena(slug: str, etiqueta: str) -> str:
    if etiqueta:
        return etiqueta
    slug_l = slug.lower()
    for prefijo, nombre in CADENA_POR_SLUG:
        if slug_l.startswith(prefijo):
            return nombre
    return "Independiente"


def parsear_card(slug: str, fragmento: str) -> Optional[dict]:
    """Saca cadena / nombre / dirección / 'sin funciones' de un fragmento de card."""
    if "Sin funciones" in fragmento:
        return None
    strings = re.findall(r'"children":"([^"]+)"', fragmento)
    cadena = ""
    nombre = ""
    direccion = ""
    if strings:
        cadena = strings[0]
        if len(strings) > 1:
            nombre = strings[1]
        if len(strings) > 2:
            direccion = strings[2]
    pelis = None
    pm = PELICULAS_RE.search(fragmento)
    if pm:
        pelis = int(pm.group(1))
        if pelis == 0:
            return None
    return {
        "slug": slug,
        "cadena": inferir_cadena(slug, cadena),
        "nombre": nombre or slug.replace("-", " ").title(),
        "direccion": direccion,
        "pelis": pelis,
    }


def extraer_cards(cuerpo: str) -> list:
    """Parte un bloque de zona en cards por href=/cine/slug."""
    cards = []
    vistos = set()
    partes = re.split(r'"href":"/cine/', cuerpo)
    for parte in partes[1:]:
        m = re.match(r"([a-z0-9-]+)", parte)
        if not m:
            continue
        slug = m.group(1)
        if slug in vistos:
            continue
        vistos.add(slug)
        card = parsear_card(slug, parte[:3000])
        if card:
            cards.append(card)
    return cards


def listar_zonas_y_cines(html: str, debug: bool = False) -> tuple:
    """
    Parsea /cines y devuelve (zonas_en_orden, {zona: [card, ...]}).
    Las zonas son las que publica cartelera.ar en los <section> del listado.
    """
    flight = extraer_flight(html)
    if not flight:
        log("  [debug] no se encontró payload RSC en /cines", True, debug)
        return [], {}

    chunks = parsear_chunks(flight)
    secciones = [
        (m.group(1), m.start())
        for m in SECTION_RE.finditer(flight)
        if not m.group(1).isdigit()
    ]
    # Nos quedamos con la primera aparición de cada zona (el stream a veces
    # duplica el árbol cuando se concatenan los chunks).
    vistas = set()
    unicas = []
    for nombre, pos in secciones:
        if nombre in vistas:
            continue
        vistas.add(nombre)
        unicas.append((nombre, pos))

    por_zona = {}
    for i, (zona, pos) in enumerate(unicas):
        siguiente_zona = unicas[i + 1][1] if i + 1 < len(unicas) else len(flight)
        # El JSON de la sección termina al arrancar el próximo chunk del
        # flight (`\n54:...`). Si no recortamos ahí, la última zona se come
        # las cards diferidas de las anteriores.
        siguiente_chunk = CHUNK_ID_RE.search(flight, pos + 1)
        fin = siguiente_zona
        if siguiente_chunk is not None:
            fin = min(fin, siguiente_chunk.start())
        cuerpo = expandir_lrefs(flight[pos:fin], chunks)
        otras = list(SECTION_RE.finditer(cuerpo))
        if len(otras) > 1:
            cuerpo = cuerpo[: otras[1].start()]
        cards = extraer_cards(cuerpo)
        por_zona[zona] = cards
        log(f"  zona {zona}: {len(cards)} cines con funciones", True, debug)

    return [z for z, _ in unicas], por_zona


def resolver_zonas_pedidas(pedido: str, zonas_disponibles: list) -> list:
    """
    Interpreta --zonas. Acepta nombres publicados (CABA, GBA Norte, ...),
    alias (caba, gba) y 'todas'.
    """
    disponibles_lower = {z.lower(): z for z in zonas_disponibles}
    if not pedido or pedido.strip().lower() in ("todas", "all", "*"):
        if pedido and pedido.strip().lower() in ("todas", "all", "*"):
            return list(zonas_disponibles)
        # Default: CABA + GBA, en el orden en que las publica el sitio.
        return [z for z in zonas_disponibles if z in ZONAS_AMBA] or list(ZONAS_AMBA)

    pedidas = []
    vistas = set()
    for raw in pedido.split(","):
        token = raw.strip()
        if not token:
            continue
        key = re.sub(r"\s+", " ", token.lower().replace("_", " "))
        if key in ("todas", "all", "*"):
            for z in zonas_disponibles:
                if z not in vistas:
                    pedidas.append(z)
                    vistas.add(z)
            continue
        if key in ZONA_ALIASES:
            for z in ZONA_ALIASES[key]:
                if z not in vistas:
                    pedidas.append(z)
                    vistas.add(z)
            continue
        if key in disponibles_lower:
            z = disponibles_lower[key]
            if z not in vistas:
                pedidas.append(z)
                vistas.add(z)
            continue
        # Prefijo: "gba" ya está en alias; "córdoba" vs "cordoba"
        key_norm = (
            key.replace("á", "a")
            .replace("é", "e")
            .replace("í", "i")
            .replace("ó", "o")
            .replace("ú", "u")
        )
        match = None
        for z in zonas_disponibles:
            z_norm = (
                z.lower()
                .replace("á", "a")
                .replace("é", "e")
                .replace("í", "i")
                .replace("ó", "o")
                .replace("ú", "u")
            )
            if z_norm == key_norm or z_norm.startswith(key_norm):
                match = z
                break
        if match is None:
            raise ValueError(token)
        if match not in vistas:
            pedidas.append(match)
            vistas.add(match)
    return pedidas


def cadena_matchea(cadena: str, slug: str, filtros: tuple) -> bool:
    if not filtros:
        return True
    blob = f"{cadena} {slug}".lower()
    return any(f in blob for f in filtros)


def listar_cines(
    session: requests.Session,
    zonas_pedido: str,
    cadenas: tuple,
    debug: bool = False,
) -> list:
    """Trae /cines y devuelve los cines de las zonas pedidas."""
    resp = get_con_reintentos(
        session,
        f"{BASE_URL}/cines",
        headers=HEADERS,
        timeout=20,
        contexto="cartelera.ar /cines",
    )

    zonas_disponibles, por_zona = listar_zonas_y_cines(resp.text, debug=debug)
    if not zonas_disponibles:
        log("No se pudieron leer las zonas de /cines.")
        return []

    log(f"Zonas en cartelera.ar: {', '.join(zonas_disponibles)}")
    try:
        zonas = resolver_zonas_pedidas(zonas_pedido, zonas_disponibles)
    except ValueError as e:
        log(
            f"Zona no reconocida: {e}. "
            f"Disponibles: {', '.join(zonas_disponibles)} "
            f"(alias: caba, gba, amba, todas)"
        )
        sys.exit(1)

    log(f"Filtrando zonas: {', '.join(zonas)}")

    cines = []
    vistos = set()
    for zona in zonas:
        for card in por_zona.get(zona, []):
            slug = card["slug"]
            if slug in vistos:
                continue
            if not cadena_matchea(card["cadena"], slug, cadenas):
                log(f"  (omitido, cadena): {slug}", True, debug)
                continue
            vistos.add(slug)
            cines.append(
                Cine(
                    cadena=card["cadena"],
                    nombre=card["nombre"],
                    slug=slug,
                    zona=zona,
                    direccion=card["direccion"],
                )
            )
    return cines


FILENAME_INVALID_RE = re.compile(r'[\\/:*?"<>|]')


def resolver_url_real(url: str) -> str:
    """
    Si la URL es un proxy de Next.js (/_next/image?url=...), extrae la URL
    real de la imagen (ej. la de TMDB) del parámetro 'url'. Si no, la
    devuelve tal cual.
    """
    partes = urlparse(url)
    if "/_next/image" in partes.path:
        qs = parse_qs(partes.query)
        real = qs.get("url", [None])[0]
        if real:
            return unquote(real)
    return url


POSTER_MAX_WIDTH = 400
POSTER_WEBP_QUALITY = 80


def nombre_poster_webp(filename: str) -> str:
    base, _ext = os.path.splitext(filename)
    return f"{base}.webp"


def convertir_poster_a_webp(
    data: bytes,
    max_width: int = POSTER_MAX_WIDTH,
    quality: int = POSTER_WEBP_QUALITY,
) -> Optional[bytes]:
    """Redimensiona y convierte un poster a WebP liviano."""
    try:
        from io import BytesIO
        from PIL import Image

        with Image.open(BytesIO(data)) as img:
            if img.mode not in ("RGB", "RGBA"):
                img = img.convert("RGB")
            if img.width > max_width:
                alto = max(1, round(img.height * max_width / img.width))
                img = img.resize((max_width, alto), Image.Resampling.LANCZOS)
            salida = BytesIO()
            img.save(salida, format="WEBP", quality=quality, method=6)
            return salida.getvalue()
    except Exception:
        return None


def nombre_archivo_desde_url(url: str) -> str:
    """Genera un nombre de archivo válido (sin caracteres prohibidos) a partir de una URL."""
    url_real = resolver_url_real(url)
    path = urlparse(url_real).path
    filename = path.rsplit("/", 1)[-1] if path else ""
    filename = FILENAME_INVALID_RE.sub("_", filename)
    if not filename or "." not in filename:
        filename = "poster.jpg"
    return filename


def slug_desde_texto(valor: str) -> str:
    slug = normalizar_texto(valor).replace(" ", "-")
    return slug.strip("-")


def poster_local_existente(titulo: str = "", url: str = "", output_dir: str = "public/posters") -> str:
    candidatos = []
    if url:
        path = urlparse(url).path.rstrip("/")
        if path:
            candidatos.append(path.rsplit("/", 1)[-1])
    if titulo:
        candidatos.append(slug_desde_texto(titulo))
    candidatos.extend(
        candidato.replace("un-nuevo-dia", "un-dia-nuevo")
        for candidato in list(candidatos)
        if "un-nuevo-dia" in candidato
    )

    for candidato in candidatos:
        if not candidato:
            continue
        base = os.path.splitext(candidato)[0]
        for extension in (".webp", ".jpg", ".jpeg", ".png"):
            filename = f"{base}{extension}"
            if os.path.exists(os.path.join(output_dir, filename)):
                return f"/posters/{filename}"
    return ""


def descargar_imagen(url: str, session: requests.Session, output_dir: str = "public/posters", nombre: Optional[str] = None) -> str:
    """Descarga la imagen de la película y devuelve la ruta local."""
    try:
        # Si es una URL de proxy (/_next/image?url=...), pedimos la imagen
        # real directamente: es más liviano y evita depender del proxy.
        url_descarga = resolver_url_real(url)

        resp = session.get(url_descarga, headers=HEADERS, timeout=10)
        resp.raise_for_status()

        # Crear directorio si no existe
        os.makedirs(output_dir, exist_ok=True)

        # Generar nombre de archivo válido desde la URL (o usar el indicado)
        filename = nombre or nombre_archivo_desde_url(url)
        webp = convertir_poster_a_webp(resp.content)
        if webp is not None:
            filename = nombre_poster_webp(filename)

        local_path = os.path.join(output_dir, filename)

        with open(local_path, "wb") as f:
            f.write(webp if webp is not None else resp.content)

        return f"/posters/{filename}"
    except Exception as e:
        log(f"    !! error al descargar imagen: {e}")
        return ""


def fetch_showtimes_api(session: requests.Session, fecha: str, delay: float, debug: bool = False) -> dict:
    """Trae todos los horarios de una fecha desde la API interna de cartelera.ar."""
    showtimes = []
    movies = {}
    cinemas = {}
    page = 1
    total = None

    while total is None or len(showtimes) < total:
        params = {
            "date": fecha,
            "page": str(page),
            "pageSize": "500",
        }
        resp = get_con_reintentos(
            session,
            f"{BASE_URL}/api/showtimes",
            params=params,
            headers=HEADERS,
            timeout=30,
            debug=debug,
            contexto=f"cartelera.ar {fecha} pagina {page}",
        )
        data = resp.json()

        page_showtimes = data.get("showtimes", [])
        showtimes.extend(page_showtimes)
        for movie in data.get("movies", []):
            movies[movie["id"]] = movie
        for cinema in data.get("cinemas", []):
            cinemas[cinema["id"]] = cinema

        total = data.get("total", len(showtimes))
        log(
            f"  API {fecha}: página {page}, {len(page_showtimes)} funciones "
            f"({len(showtimes)}/{total})",
            True,
            debug,
        )
        if not page_showtimes:
            break
        page += 1
        time.sleep(delay)

    return {
        "showtimes": showtimes,
        "movies": movies,
        "cinemas": cinemas,
    }


def nombre_cadena_api(chain: str, slug: str) -> str:
    return CADENA_API.get((chain or "").lower(), inferir_cadena(slug, ""))


def formato_api(showtime: dict) -> str:
    partes = [showtime.get("format") or "2D"]
    idioma = IDIOMA_API.get((showtime.get("language") or "").lower())
    if idioma:
        partes.append(idioma)
    return " ".join(partes)


def precio_desde_centavos(price_cents):
    if price_cents is None:
        return None
    return int(round(price_cents / 100))


def clave_formato_precio(formato: str) -> str:
    return re.sub(r"\s+", " ", (formato or "").strip()).lower()


def claves_formato_precio(formato: str) -> list:
    clave = clave_formato_precio(formato)
    if not clave:
        return []
    claves = [clave]
    base = clave.split(" ", 1)[0]
    if base and base != clave:
        claves.append(base)
    return claves


def extraer_precios_cine(
    slug: str,
    session: requests.Session,
    fecha: Optional[str],
    debug: bool = False,
) -> dict:
    """
    Usa el HTML del cine solo como fuente de precios.
    Los horarios reales siguen saliendo de la API porque el HTML puede repetir
    funciones de hoy para fechas futuras.
    """
    precios = {}
    try:
        _, peliculas = parsear_cine(
            slug,
            session,
            fecha,
            debug=debug,
            descargar_imagenes=False,
        )
    except Exception as e:
        log(f"    !! no se pudieron leer precios de {slug}: {e}", True, debug)
        return precios

    for pelicula in peliculas:
        for funcion in pelicula.funciones:
            if funcion.precio_general is None:
                continue
            precio = (
                funcion.precio_general,
                funcion.precio_jubilado,
                funcion.precio_menor,
            )
            for clave in claves_formato_precio(funcion.formato):
                precios.setdefault(clave, precio)

    log(f"  precios {slug}: {len(precios)} formatos", True, debug)
    return precios


def precio_para_formato(precios: dict, formato: str):
    for clave in claves_formato_precio(formato):
        if clave in precios:
            return precios[clave]
    return (None, None, None)


def descargar_poster_pelicula(movie: dict, session: requests.Session, descargar_imagenes: bool) -> str:
    poster_url = movie.get("posterUrl") or ""
    titulo = movie.get("title") or ""
    pelicula_url = f"{BASE_URL}/pelicula/{movie.get('slug')}" if movie.get("slug") else ""
    local = poster_local_existente(titulo, pelicula_url)
    if local:
        return local
    if not poster_url or not descargar_imagenes:
        return ""
    return descargar_imagen(poster_url, session)


def normalizar_texto(valor: str) -> str:
    tabla = str.maketrans("áéíóúüñÁÉÍÓÚÜÑ", "aeiouunAEIOUUN")
    return re.sub(r"[^a-z0-9]+", " ", (valor or "").translate(tabla).lower()).strip()


def normalizar_titulo(valor: str) -> str:
    normalizado = normalizar_texto(valor)
    if "noche del demonio" in normalizado or "insidious" in normalizado:
        return "insidious noche demonio"
    return normalizado


def score_titulo(a: str, b: str) -> float:
    set_a = set(normalizar_titulo(a).split())
    set_b = set(normalizar_titulo(b).split())
    if not set_a or not set_b:
        return 0
    interseccion = len(set_a & set_b)
    return max(interseccion / len(set_a | set_b), interseccion / min(len(set_a), len(set_b)))


def titulo_canonico_fuente(titulo: str) -> str:
    normalizado = normalizar_titulo(titulo)
    return ALIAS_TITULOS_FUENTES.get(normalizado, normalizado)


def leer_env_local() -> dict:
    """Lee variables de .env sin depender de que estén exportadas."""
    valores = {}
    ruta = os.path.join(os.getcwd(), ".env")
    try:
        with open(ruta, "r", encoding="utf-8") as f:
            for linea in f:
                m = re.match(r"^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$", linea)
                if not m:
                    continue
                valores[m.group(1)] = m.group(2).replace('"', "").replace("'", "")
    except OSError:
        pass
    return valores


def variable_env(nombre: str) -> str:
    return (os.environ.get(nombre) or leer_env_local().get(nombre) or "").strip()


def encontrar_pelicula(peliculas: list, titulo: str):
    clave = titulo_canonico_fuente(titulo)
    for pelicula in peliculas:
        if titulo_canonico_fuente(pelicula.titulo) == clave:
            return pelicula

    mejor = None
    mejor_score = 0.0
    for pelicula in peliculas:
        score = score_titulo(pelicula.titulo, titulo)
        if score > mejor_score:
            mejor = pelicula
            mejor_score = score
    return mejor if mejor_score >= 0.72 else None


def fusionar_cartelera_como_fallback(
    cines_primarios: list,
    cines_fallback: list,
    debug: bool = False,
) -> list:
    """Los scrapers directos son la fuente principal; cartelera.ar completa
    cines/funciones faltantes y precios que no se pudieron obtener directo."""
    por_slug = {cine.slug: cine for cine in cines_primarios}

    for cine_fallback in cines_fallback:
        cine_primario = por_slug.get(cine_fallback.slug)
        if cine_primario is None:
            cines_primarios.append(cine_fallback)
            por_slug[cine_fallback.slug] = cine_fallback
            continue

        if not cine_primario.zona:
            cine_primario.zona = cine_fallback.zona
        if not cine_primario.direccion:
            cine_primario.direccion = cine_fallback.direccion
        if not cine_primario.nombre:
            cine_primario.nombre = cine_fallback.nombre

        indice_fallback = construir_indice_precios(todas_las_funciones(cine_fallback))
        for pelicula in cine_primario.peliculas:
            pelicula_fallback = encontrar_pelicula(cine_fallback.peliculas, pelicula.titulo)
            if pelicula_fallback is not None:
                if not pelicula.url:
                    pelicula.url = pelicula_fallback.url
                if not pelicula.imagen:
                    pelicula.imagen = pelicula_fallback.imagen

                for funcion in pelicula.funciones:
                    coincidencia = None
                    for ff in pelicula_fallback.funciones:
                        if ff.horario == funcion.horario and formatos_compatibles_para_precio(
                            ff.formato, funcion.formato
                        ):
                            coincidencia = ff
                            break
                    if coincidencia is not None:
                        if funcion.precio_general is None and coincidencia.precio_general is not None:
                            funcion.precio_general = coincidencia.precio_general
                        if funcion.precio_jubilado is None:
                            funcion.precio_jubilado = coincidencia.precio_jubilado
                        if funcion.precio_menor is None:
                            funcion.precio_menor = coincidencia.precio_menor
                    if funcion.precio_general is None:
                        precio = precio_desde_indice(indice_fallback, funcion)
                        if precio:
                            funcion.precio_general, funcion.precio_jubilado, funcion.precio_menor = precio

                for ff in pelicula_fallback.funciones:
                    existe = any(
                        f.horario == ff.horario
                        and formatos_compatibles_para_precio(f.formato, ff.formato)
                        for f in pelicula.funciones
                    )
                    if not existe:
                        pelicula.funciones.append(ff)
                pelicula.funciones.sort(key=lambda f: (f.horario, f.formato))
            else:
                cine_primario.peliculas.append(pelicula_fallback)

            for funcion in pelicula.funciones:
                if funcion.precio_general is None:
                    precio = precio_desde_indice(indice_fallback, funcion)
                    if precio:
                        funcion.precio_general, funcion.precio_jubilado, funcion.precio_menor = precio

        cine_primario.peliculas = [p for p in cine_primario.peliculas if p.funciones]
        cine_primario.peliculas.sort(key=lambda p: normalizar_texto(p.titulo))

    if debug:
        log(
            f"Fallback cartelera: {len(cines_fallback)} cines procesados; "
            f"total {len(cines_primarios)} cines.",
            True,
            debug,
        )
    return cines_primarios


def cines_desde_json_dict(data: list) -> list:
    cines = []
    for cine_json in data or []:
        cine = Cine(
            cadena=cine_json.get("cadena", ""),
            nombre=cine_json.get("nombre", cine_json.get("slug", "")),
            slug=cine_json.get("slug", ""),
            zona=cine_json.get("zona", ""),
            direccion=cine_json.get("direccion", ""),
        )
        for pelicula_json in cine_json.get("peliculas", []) or []:
            pelicula = Pelicula(
                titulo=pelicula_json.get("titulo", ""),
                url=pelicula_json.get("url", ""),
                imagen=pelicula_json.get("imagen", ""),
            )
            for funcion_json in pelicula_json.get("funciones", []) or []:
                pelicula.funciones.append(
                    Funcion(
                        horario=funcion_json.get("horario", ""),
                        formato=funcion_json.get("formato", ""),
                        precio_general=funcion_json.get("precio_general"),
                        precio_jubilado=funcion_json.get("precio_jubilado"),
                        precio_menor=funcion_json.get("precio_menor"),
                        df=funcion_json.get("df"),
                        cinemark=funcion_json.get("cinemark"),
                        cinepolis=funcion_json.get("cinepolis"),
                        showcase=funcion_json.get("showcase"),
                    )
                )
            if pelicula.funciones:
                cine.peliculas.append(pelicula)
        cines.append(cine)
    return cines


def preservar_cadenas_sin_datos(cines: list, json_path: str, debug: bool = False) -> list:
    """Si un cine o una cadena quedó sin datos (scraper bloqueado, 403, etc.),
    conserva los cines del JSON anterior de la misma fecha en vez de borrarlos."""
    existentes = cargar_json_existente(json_path)
    if not existentes or not isinstance(existentes, list):
        return cines
    slugs_actuales = {cine.slug for cine in cines}
    faltantes = [
        cine
        for cine in cines_desde_json_dict(existentes)
        if cine.slug and cine.slug not in slugs_actuales and cine.peliculas
    ]
    if faltantes:
        log(
            f"!! cines/cadenas sin datos: conservando {len(faltantes)} cines del JSON anterior",
            False,
            debug,
        )
        cines.extend(faltantes)
    return cines


def completar_precios_desde_tarifario(cines: list, precios_path: str) -> list:
    """Completa precios faltantes por funci\u00f3n con el tarifario anterior.

    Si un scraper de precios falla (por ejemplo Atlas bloqueado), la app ya
    usaba `precios.json` como respaldo; hacemos ese fallback tambi\u00e9n en los
    JSON diarios para que el monitor y el frontend vean el mismo precio.
    """
    existentes = cargar_json_existente(precios_path)
    cines_prev = existentes.get("cines") if isinstance(existentes, dict) else None
    if not isinstance(cines_prev, dict):
        return cines
    completadas = 0
    for cine in cines:
        formatos = (cines_prev.get(cine.slug) or {}).get("formatos") or {}
        if not formatos:
            continue
        for pelicula in cine.peliculas:
            for funcion in pelicula.funciones:
                if funcion.precio_general is not None:
                    continue
                tarifa = formatos.get(clave_formato_precio(funcion.formato))
                if not tarifa:
                    continue
                if tarifa.get("precio_general") is not None:
                    funcion.precio_general = tarifa.get("precio_general")
                    completadas += 1
                if funcion.precio_jubilado is None:
                    funcion.precio_jubilado = tarifa.get("precio_jubilado")
                if funcion.precio_menor is None:
                    funcion.precio_menor = tarifa.get("precio_menor")
    if completadas:
        log(f"  precios completados desde tarifario anterior: {completadas} funciones", True, True)
    return cines


def preservar_imagenes_previas(cines: list, json_path: str) -> list:
    """Si una corrida no descarg? posters (o un scraper no los encontr?),
    conserva los que ya estaban referenciados en el JSON anterior de la fecha."""
    existentes = cargar_json_existente(json_path)
    if not existentes or not isinstance(existentes, list):
        return cines
    por_titulo = {}
    for cine_json in existentes:
        for peli_json in cine_json.get("peliculas") or []:
            imagen = peli_json.get("imagen") or ""
            if not imagen.startswith("/posters/"):
                continue
            if os.path.exists(os.path.join("public", imagen.lstrip("/"))):
                por_titulo.setdefault(normalizar_texto(peli_json.get("titulo", "")), imagen)
    if not por_titulo:
        return cines
    for cine in cines:
        for pelicula in cine.peliculas:
            if pelicula.imagen:
                continue
            imagen = por_titulo.get(normalizar_texto(pelicula.titulo))
            if imagen:
                pelicula.imagen = imagen
    return cines


def funcion_key(funcion: Funcion) -> tuple:
    return (
        funcion.horario,
        re.sub(r"\s+", " ", (funcion.formato or "").casefold()).strip(),
    )


def precio_por_horario_y_formato(funciones: list) -> dict:
    precios = {}
    for funcion in funciones:
        if funcion.precio_general is None:
            continue
        precios[funcion_key(funcion)] = (
            funcion.precio_general,
            funcion.precio_jubilado,
            funcion.precio_menor,
        )
    return precios


def tipo_base_formato(formato: str) -> str:
    normalizado = normalizar_texto(formato)
    if "3d" in normalizado:
        return "3d"
    if "2d" in normalizado:
        return "2d"
    return ""


def familia_sala_formato(formato: str) -> str:
    normalizado = normalizar_texto(formato)
    if "4d" in normalizado or "4dx" in normalizado:
        return "4d"
    if "d box" in normalizado or "dbox" in normalizado:
        return "dbox"
    if "imax" in normalizado:
        return "imax"
    if "screenx" in normalizado:
        return "screenx"
    if "premier" in normalizado:
        return "premier"
    if "comfort" in normalizado:
        return "comfort"
    if re.search(r"\bxd\b", normalizado):
        return "xd"
    if "laser" in normalizado:
        return "laser"
    return "standard"


def idioma_base_formato(formato: str) -> str:
    normalizado = normalizar_texto(formato)
    if "sub" in normalizado:
        return "sub"
    if any(token in normalizado for token in ("doblada", "cast", "espanol", "castellano")):
        return "dob"
    return ""


def construir_indice_precios(funciones: list) -> dict:
    indice = {
        "exacto": {},
        "por_hora": {},
        "por_familia_tipo_idioma": {},
        "por_familia_tipo": {},
        "por_familia": {},
        "fallback_standard": None,
    }
    for funcion in funciones:
        if funcion.precio_general is None:
            continue
        precio = (
            funcion.precio_general,
            funcion.precio_jubilado,
            funcion.precio_menor,
        )
        indice["exacto"].setdefault(funcion_key(funcion), precio)
        indice["por_hora"].setdefault(funcion.horario, []).append((funcion.formato, precio))
        familia = familia_sala_formato(funcion.formato)
        tipo = tipo_base_formato(funcion.formato)
        idioma = idioma_base_formato(funcion.formato)
        if tipo and idioma:
            indice["por_familia_tipo_idioma"].setdefault((familia, tipo, idioma), precio)
        if tipo:
            indice["por_familia_tipo"].setdefault((familia, tipo), precio)
        indice["por_familia"].setdefault(familia, precio)
        if familia == "standard" and indice["fallback_standard"] is None:
            indice["fallback_standard"] = precio
    return indice


def formatos_compatibles_para_precio(origen: str, destino: str) -> bool:
    familia_origen = familia_sala_formato(origen)
    familia_destino = familia_sala_formato(destino)
    if familia_origen != familia_destino:
        return False

    tipo_origen = tipo_base_formato(origen)
    tipo_destino = tipo_base_formato(destino)
    if tipo_origen and tipo_destino and tipo_origen != tipo_destino:
        return False

    idioma_origen = idioma_base_formato(origen)
    idioma_destino = idioma_base_formato(destino)
    if idioma_origen and idioma_destino and idioma_origen != idioma_destino:
        return False

    return True


def precio_desde_indice(indice: dict, funcion: Funcion):
    familia = familia_sala_formato(funcion.formato)
    tipo = tipo_base_formato(funcion.formato)
    idioma = idioma_base_formato(funcion.formato)
    precio = indice["exacto"].get(funcion_key(funcion))
    if precio:
        return precio

    for formato_base, precio_hora in indice["por_hora"].get(funcion.horario, []):
        if formatos_compatibles_para_precio(formato_base, funcion.formato):
            return precio_hora

    if tipo and idioma:
        precio = indice["por_familia_tipo_idioma"].get((familia, tipo, idioma))
        if precio:
            return precio
    if tipo:
        precio = indice["por_familia_tipo"].get((familia, tipo))
        if precio:
            return precio

    precio = indice["por_familia"].get(familia)
    if precio:
        return precio
    if familia == "standard":
        return indice["fallback_standard"]
    return None


def precios_tarifario_por_familia(tarifario: dict) -> dict:
    precios = {}
    for formato, precio in tarifario.items():
        if precio[0] is None:
            continue
        familia = familia_sala_formato(formato)
        tipo = tipo_base_formato(formato)
        idioma = idioma_base_formato(formato)
        if tipo and idioma:
            precios.setdefault((familia, tipo, idioma), precio)
        if tipo:
            precios.setdefault((familia, tipo), precio)
        precios.setdefault((familia,), precio)
    return precios


def todas_las_funciones(cine: Cine) -> list:
    return [funcion for pelicula in cine.peliculas for funcion in pelicula.funciones]


def enriquecer_precios(funciones_extra: list, funciones_base: list, indice_cine: dict | None = None) -> None:
    indice_pelicula = construir_indice_precios(funciones_base)

    for funcion in funciones_extra:
        if funcion.precio_general is not None:
            continue
        precio = precio_desde_indice(indice_pelicula, funcion)
        if not precio and indice_cine:
            precio = precio_desde_indice(indice_cine, funcion)
        if not precio:
            continue
        funcion.precio_general, funcion.precio_jubilado, funcion.precio_menor = precio


def precio_fallback_tarifario(tarifario: dict):
    for formato, precio in tarifario.items():
        if familia_sala_formato(formato) != "standard":
            continue
        if precio[0] is not None:
            return precio
    return None


def enriquecer_precios_desde_tarifario(funciones: list, tarifario: dict) -> None:
    fallback = precio_fallback_tarifario(tarifario)
    por_familia = precios_tarifario_por_familia(tarifario)
    for funcion in funciones:
        if funcion.precio_general is not None:
            continue
        precio = precio_para_formato(tarifario, funcion.formato)
        if not precio or precio[0] is None:
            familia = familia_sala_formato(funcion.formato)
            tipo = tipo_base_formato(funcion.formato)
            idioma = idioma_base_formato(funcion.formato)
            precio = (
                por_familia.get((familia, tipo, idioma))
                or por_familia.get((familia, tipo))
                or por_familia.get((familia,))
            )
        if not precio or precio[0] is None:
            if familia_sala_formato(funcion.formato) == "standard":
                precio = fallback
        if precio:
            funcion.precio_general, funcion.precio_jubilado, funcion.precio_menor = precio


def mergear_cines(cines_base: list, cines_extra: list, debug: bool = False) -> list:
    por_slug = {cine.slug: cine for cine in cines_base}
    agregadas = 0
    actualizadas = 0

    for cine_extra in cines_extra:
        cine_base = por_slug.get(cine_extra.slug)
        if cine_base is None:
            por_slug[cine_extra.slug] = cine_extra
            cines_base.append(cine_extra)
            agregadas += sum(len(p.funciones) for p in cine_extra.peliculas)
            continue

        indice_cine = construir_indice_precios(todas_las_funciones(cine_base))
        for pelicula_extra in cine_extra.peliculas:
            pelicula_base = encontrar_pelicula(cine_base.peliculas, pelicula_extra.titulo)
            if pelicula_base is None:
                enriquecer_precios(pelicula_extra.funciones, [], indice_cine)
                cine_base.peliculas.append(pelicula_extra)
                agregadas += len(pelicula_extra.funciones)
                continue

            enriquecer_precios(pelicula_extra.funciones, pelicula_base.funciones, indice_cine)
            if not pelicula_extra.imagen:
                pelicula_extra.imagen = pelicula_base.imagen
            if not pelicula_extra.url:
                pelicula_extra.url = pelicula_base.url
            pelicula_base.url = pelicula_extra.url or pelicula_base.url
            pelicula_base.imagen = pelicula_extra.imagen or pelicula_base.imagen
            pelicula_base.funciones = sorted(
                {funcion_key(f): f for f in pelicula_extra.funciones}.values(),
                key=lambda f: (f.horario, f.formato),
            )
            actualizadas += len(pelicula_base.funciones)

        cine_base.peliculas = [p for p in cine_base.peliculas if p.funciones]
        cine_base.peliculas.sort(key=lambda p: normalizar_texto(p.titulo))

    if debug:
        log(f"Extras mergeados: {actualizadas} funciones actualizadas, {agregadas} agregadas.", True, debug)
    return cines_base


def split_session_datetime(raw: str) -> tuple[str, str]:
    try:
        date_part, time_part = raw.split("T", 1)
        return date_part, time_part[:5]
    except (AttributeError, ValueError):
        return "", ""


def api_get_cinemark(session: requests.Session, endpoint: str, params: dict | None = None):
    resp = session.get(f"{CINEMARK_BASE_URL}{endpoint}", params=params, timeout=30)
    resp.raise_for_status()
    body = resp.json()
    if not isinstance(body, dict) or "data" not in body:
        raise RuntimeError(f"Formato inesperado de Cinemark en {resp.url}")
    return body["data"]


def formato_cinemark(showtime: dict) -> str:
    formato = showtime.get("sessionFormat") or "2D"
    language = showtime.get("language") or {}
    idioma = language.get("shortName") or language.get("name") or ""
    idioma_norm = normalizar_texto(idioma)
    if idioma_norm in ("sub", "subtitulada", "subtitulado"):
        idioma = "Subtitulada"
    elif idioma_norm in ("cas", "cast", "esp", "dob", "doblada", "castellano", "espanol"):
        idioma = "Doblada"
    if idioma and normalizar_texto(idioma) not in normalizar_texto(formato):
        formato = f"{formato} {idioma}"
    return re.sub(r"\s+", " ", formato).strip()


def armar_payload_cinepolis(showtime: dict, movie_id=None, cinema_id=None) -> dict:
    """Identificadores para pedir el mapa de butacas de Cinépolis
    (`funcion.cinepolis` en el JSON): sessionId, cinemaVistaId y experience."""
    session_id = showtime.get("sessionId")
    cinema_vista_id = showtime.get("cinemaVistaId")
    if session_id in (None, "") or cinema_vista_id in (None, ""):
        return {}
    if showtime.get("isAllocatedSeating") is False:
        return {}
    payload = {
        "sessionId": str(session_id),
        "cinemaVistaId": str(cinema_vista_id),
    }
    if movie_id not in (None, ""):
        payload["movieId"] = str(movie_id)
    if cinema_id not in (None, ""):
        payload["cinemaId"] = str(cinema_id)
    experience = showtime.get("experience")
    if isinstance(experience, dict):
        experience_name = str(experience.get("name") or "").strip()
        if experience_name:
            payload["experience"] = experience_name
    return {"cinepolis": json.dumps(payload, ensure_ascii=False)}


def armar_payload_cinemark(showtime: dict, theater: dict) -> dict:
    """Identificadores que el cliente necesita para pedir el mapa de asientos
    on-demand (`funcion.cinemark` en el JSON). Solo se completa si el showtime
    tiene sessionId."""
    session_id = showtime.get("sessionId")
    if session_id is None:
        return {}
    cinema_id = showtime.get("cinemaId") or theater.get("id")
    payload = {"cinemaId": int(cinema_id), "sessionId": int(session_id)}
    corporate_id = showtime.get("corporateId")
    if corporate_id is not None:
        payload["corporateFilmId"] = str(corporate_id)
    return {"cinemark": json.dumps(payload, ensure_ascii=False)}


def extraer_df_booking(booking_url: Optional[str]) -> Optional[str]:
    """Extrae el `df` de Multiplex desde la URL de compra (sitio nuevo
    `https://multiplex.com.ar/carrito?df=...` o el viejo
    `https://ventas.cinemultiplex.com.ar/funcion?df=...`). Devuelve None
    para cualquier otra cadena o URL sin df."""
    if not booking_url:
        return None
    if "cinemultiplex.com.ar" not in booking_url and "multiplex.com.ar" not in booking_url:
        return None
    match = re.search(r"[?&]df=([0-9-]+)", booking_url)
    return match.group(1) if match else None


ATLAS_BASE_URL = "https://atlascines.com"
ATLAS_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json",
}


def armar_df_atlas(
    cod_complejo: str,
    fecha_iso: str,
    cod_pelicula: str,
    cod_funcion,
    cod_tecnologia,
) -> Optional[str]:
    """Arma el `df` de Atlas con la misma fórmula que usa el sitio
    (`codComp-AAAAMMDD-codPelicula-codFuncion-codTecnologia`).
    Devuelve None si falta algún dato."""
    if not cod_complejo or not fecha_iso or not cod_pelicula:
        return None
    if cod_funcion is None or cod_tecnologia is None:
        return None
    fecha = fecha_iso.replace("-", "")
    if not re.fullmatch(r"\d{8}", fecha):
        return None
    return f"{cod_complejo}-{fecha}-{cod_pelicula}-{cod_funcion}-{cod_tecnologia}"


def extraer_codigos_atlas(booking_url: Optional[str]) -> tuple:
    """Extrae `(codComplejo, codPelicula)` de la URL de compra de Atlas
    (`/Peliculas?codPelicula=...&codComplejo=...`)."""
    if not booking_url or "atlascines.com" not in booking_url:
        return (None, None)
    match_peli = re.search(r"[?&]codPelicula=(\d+)", booking_url)
    match_comp = re.search(r"[?&]codComplejo=(\d+)", booking_url)
    if not match_peli or not match_comp:
        return (None, None)
    return (match_comp.group(1), match_peli.group(1))


def elegir_url_pelicula(cadena: str, url_pelicula: str, booking_url: Optional[str]) -> str:
    """Elige la URL de la película. Para Atlas se prefiere la URL de compra
    (trae codComplejo/codPelicula, necesarios para el df de butacas);
    el resto de las cadenas conserva su URL."""
    if cadena == "Atlas Cines":
        cod_complejo, cod_pelicula = extraer_codigos_atlas(booking_url or "")
        if cod_complejo and cod_pelicula:
            return booking_url or url_pelicula
    return url_pelicula


def _idioma_atlas_ok(funcion_atlas: dict, formato: str) -> bool:
    """Chequea que el idioma de la función de Atlas coincida con el formato
    de cartelera.ar (Doblada/Subtitulada). Si el formato no indica idioma,
    acepta cualquiera."""
    normalizado = normalizar_texto(formato or "")
    if "doblada" in normalizado or re.search(r"\bdob\b", normalizado):
        return bool(funcion_atlas.get("doblada"))
    if "subtitulada" in normalizado or re.search(r"\bsub\b", normalizado):
        return bool(funcion_atlas.get("subtitulada"))
    return True


def elegir_funcion_atlas(funciones_atlas: list, horario: str, formato: str) -> Optional[dict]:
    """Elige la función de Atlas que corresponde a un horario/formato de
    cartelera.ar. Si la hora es única, alcanza con que coincida el idioma
    (Atlas nombra las tecnologías distinto, ej. "4D 3D INFINITY VISION" vs
    "4DX"); si hay varias a la misma hora, además se exige la tecnología.
    Con cero o más de una candidata, devuelve None (mejor no ofrecer
    butacas que apuntar a la función equivocada)."""
    if not funciones_atlas or not horario:
        return None
    por_hora = [
        f
        for f in funciones_atlas
        if horario in (f.get("horaComienzoOriginal"), f.get("horaComienzoAjustada"))
    ]
    if len(por_hora) == 1 and _idioma_atlas_ok(por_hora[0], formato):
        return por_hora[0]
    tokens_formato = set(re.findall(r"[a-z0-9]+", normalizar_texto(formato or "")))
    candidatas = []
    for funcion in por_hora:
        tecno = normalizar_texto(str(funcion.get("tecnologiaNombre", "") or ""))
        if tecno and tecno not in tokens_formato:
            continue
        if not _idioma_atlas_ok(funcion, formato):
            continue
        candidatas.append(funcion)
    if len(candidatas) != 1:
        return None
    return candidatas[0]


def fetch_funciones_atlas(
    session: requests.Session,
    cod_complejo: str,
    cod_pelicula: str,
    fecha_iso: str,
) -> list:
    """Trae las funciones de Atlas para un complejo/película/fecha desde el
    endpoint interno que usa su propia página (`GetCacheFunciones...`)."""
    resp = get_con_reintentos(
        session,
        f"{ATLAS_BASE_URL}/Peliculas/GetCacheFuncionesComplejoPeliculaFecha",
        params={"complejoId": cod_complejo, "codPelicula": cod_pelicula, "fecha": fecha_iso},
        headers=ATLAS_HEADERS,
        timeout=30,
        contexto=f"Atlas funciones {cod_complejo}/{cod_pelicula}",
        permitir_sin_ssl=True,
    )
    data = resp.json()
    if not isinstance(data, list):
        return []
    funciones = []
    for grupo in data:
        if not isinstance(grupo, dict):
            continue
        for funcion in grupo.get("funciones", []) or []:
            if not isinstance(funcion, dict):
                continue
            copia = dict(funcion)
            copia.setdefault("tecnologiaNombre", grupo.get("tecnologiaNombre", ""))
            funciones.append(copia)
    return funciones


def enriquecer_atlas_con_df(
    cines: list,
    fecha: str,
    delay: float = 0.5,
    debug: bool = False,
) -> list:
    """Completa `Funcion.df` para los cines Atlas: resuelve
    (codComplejo, codPelicula) desde la URL de compra y matchea cada
    función por horario/formato contra el endpoint de Atlas. Las funciones
    ambiguas o sin match quedan sin df (no ofrecen butacas)."""
    session = requests.Session()
    session.headers.update(ATLAS_HEADERS)
    cache: dict = {}
    completadas = 0
    for cine in cines:
        if cine.cadena != "Atlas Cines":
            continue
        for pelicula in cine.peliculas:
            cod_complejo, cod_pelicula = extraer_codigos_atlas(pelicula.url)
            if not cod_complejo or not cod_pelicula:
                continue
            clave = (cod_complejo, cod_pelicula)
            if clave not in cache:
                try:
                    cache[clave] = fetch_funciones_atlas(session, cod_complejo, cod_pelicula, fecha)
                except Exception as e:
                    log(f"!! no se pudo traer funciones Atlas {clave}: {e}")
                    cache[clave] = []
                time.sleep(delay)
            for funcion in pelicula.funciones:
                if funcion.df:
                    continue
                elegida = elegir_funcion_atlas(cache[clave], funcion.horario, funcion.formato)
                if elegida is None:
                    continue
                funcion.df = armar_df_atlas(
                    cod_complejo,
                    fecha,
                    cod_pelicula,
                    elegida.get("codFuncion"),
                    elegida.get("codTecnologia"),
                )
                if funcion.df:
                    completadas += 1
    if debug:
        log(f"Atlas: {completadas} funciones con df.", True, debug)
    return cines


def normalizar_ascii(valor) -> str:
    import unicodedata

    texto = unicodedata.normalize("NFKD", str(valor or "")).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", " ", texto.lower()).strip()


_cinemark_precios_ctx = None


def parsear_precios_cinemark_categorias(categorias) -> Optional[tuple]:
    """Extrae (general, jubilado, menor) de las categorías de /get-prices."""
    if not isinstance(categorias, list):
        return None
    general = jubilado = menor = None
    for cat in categorias:
        if not isinstance(cat, dict):
            continue
        cat_title = normalizar_ascii(cat.get("title"))
        es_general_cat = str(cat.get("categoryId")) == "1" or cat_title == "general"
        for ticket in cat.get("tickets") or []:
            if not isinstance(ticket, dict):
                continue
            if ticket.get("isPackageTicket"):
                continue
            opciones = ticket.get("buyOptions") or []
            if not opciones or not isinstance(opciones[0], dict):
                continue
            valor = opciones[0].get("value")
            if not isinstance(valor, (int, float)):
                continue
            precio = int(round(valor / 100))
            titulo = normalizar_ascii(ticket.get("title") or ticket.get("description") or "")
            if general is None and es_general_cat:
                general = precio
            if menor is None and ("menor" in titulo or "nino" in titulo):
                menor = precio
            if jubilado is None and ("mayor" in titulo or "jubilad" in titulo):
                jubilado = precio
    if general is None and jubilado is None and menor is None:
        return None
    return (general, jubilado, menor)


def obtener_contexto_precios_cinemark(debug: bool = False):
    global _cinemark_precios_ctx
    if _cinemark_precios_ctx is not None:
        return _cinemark_precios_ctx or None
    usuario = variable_env("CINEMARK_USER")
    password = variable_env("CINEMARK_PASS")
    if not usuario or not password:
        log("Cinemark precios: sin CINEMARK_USER/CINEMARK_PASS; se usa fallback.", True, debug)
        return None
    ua = CINEMARK_HEADERS["User-Agent"]
    web_headers = {
        "User-Agent": ua,
        "Origin": CINEMARK_WEB_URL,
        "Referer": f"{CINEMARK_WEB_URL}/",
        "Accept": "application/json",
    }
    session = requests.Session()
    try:
        csrf = session.get(
            f"{CINEMARK_WEB_URL}/api/auth/csrf", headers=web_headers, timeout=20
        ).json()
        token_csrf = csrf.get("csrfToken")
        if not token_csrf:
            raise RuntimeError("CSRF vacío")
        login = session.post(
            f"{CINEMARK_WEB_URL}/api/auth/callback/credentials",
            headers={**web_headers, "Content-Type": "application/x-www-form-urlencoded"},
            data={
                "csrfToken": token_csrf,
                "email": usuario,
                "password": password,
                "json": "true",
                "callbackUrl": f"{CINEMARK_WEB_URL}/",
            },
            timeout=20,
        )
        if login.status_code != 200 or "CredentialsSignin" in login.text:
            raise RuntimeError(f"login falló ({login.status_code})")
        sesion = session.get(
            f"{CINEMARK_WEB_URL}/api/auth/session", headers=web_headers, timeout=20
        ).json()
        user = sesion.get("user") or {}
        member_session = user.get("memberSessionId")
        member_id = user.get("memberId")
        if not member_session or not member_id:
            raise RuntimeError("sesión sin memberSessionId/memberId")
        home = session.get(
            f"{CINEMARK_WEB_URL}/", headers={"User-Agent": ua}, timeout=20
        ).text
        token = re.search(
            r'\\?"SALES_CHANNEL_TOKEN_TICKET_CANDY\\?":\\?"([^"\\]+)\\?"', home
        )
        if not token:
            raise RuntimeError("no se encontró el token de canal")
        ip = variable_env("CINEMARK_X_CLIENT_IP")
        if not ip:
            try:
                ip = requests.get(
                    "https://api.ipify.org?format=json", timeout=4
                ).json().get("ip", "")
            except Exception:
                ip = ""
        if not ip:
            try:
                ip = requests.get("https://icanhazip.com", timeout=4).text.strip()
            except Exception:
                ip = ""
        headers = {
            "Accept": "application/json",
            "Content-Type": "application/json",
            "country": "AR",
            "User-Agent": ua,
            "member-session-id": str(member_session),
            "x-client-ip": ip or "0.0.0.0",
            "Origin": CINEMARK_WEB_URL,
            "Referer": f"{CINEMARK_WEB_URL}/",
        }
        _cinemark_precios_ctx = {
            "headers": headers,
            "token": token.group(1),
            "member_id": str(member_id),
        }
        log("Cinemark precios: login OK.", True, debug)
        return _cinemark_precios_ctx
    except Exception as e:
        log(f"!! Cinemark precios: no se pudo iniciar sesión ({e}); se usa fallback.", False, debug)
        _cinemark_precios_ctx = False
        return None


def obtener_precios_cinemark_funcion(ctx, cinema_id, session_id, feature=0) -> Optional[tuple]:
    try:
        resp = requests.get(
            f"{CINEMARK_BASE_URL}/get-prices",
            params={
                "cinemaId": cinema_id,
                "sessionId": session_id,
                "feature": feature,
                "salesChannelToken": ctx["token"],
                "memberId": ctx["member_id"],
            },
            headers=ctx["headers"],
            timeout=20,
        )
        if resp.status_code != 200:
            return None
        data = resp.json()
        if data.get("code") != 0:
            return None
        return parsear_precios_cinemark_categorias(data.get("data"))
    except Exception:
        return None


def enriquecer_precios_cinemark_directo(cines: list, debug: bool = False) -> None:
    ctx = obtener_contexto_precios_cinemark(debug)
    if not ctx:
        return
    claves = {}
    for cine in cines:
        for pelicula in cine.peliculas:
            for funcion in pelicula.funciones:
                if not funcion.cinemark:
                    continue
                try:
                    payload = json.loads(funcion.cinemark)
                except Exception:
                    continue
                cinema_id = payload.get("cinemaId")
                session_id = payload.get("sessionId")
                feature = payload.get("feature", 0) or 0
                if cinema_id is None or session_id is None:
                    continue
                try:
                    clave = (int(cinema_id), int(session_id), int(feature))
                except (TypeError, ValueError):
                    continue
                claves[clave] = None
    if not claves:
        return

    def traer(clave):
        return clave, obtener_precios_cinemark_funcion(ctx, *clave)

    with ThreadPoolExecutor(max_workers=6) as pool:
        for clave, precio in pool.map(traer, list(claves.keys())):
            claves[clave] = precio

    asignadas = 0
    total_funciones = 0
    for cine in cines:
        for pelicula in cine.peliculas:
            for funcion in pelicula.funciones:
                if not funcion.cinemark:
                    continue
                total_funciones += 1
                try:
                    payload = json.loads(funcion.cinemark)
                    clave = (
                        int(payload.get("cinemaId")),
                        int(payload.get("sessionId")),
                        int(payload.get("feature", 0) or 0),
                    )
                except Exception:
                    continue
                precio = claves.get(clave)
                if precio and precio[0] is not None:
                    funcion.precio_general = precio[0]
                    funcion.precio_jubilado = precio[1]
                    funcion.precio_menor = precio[2]
                    asignadas += 1
    log(
        f"Cinemark precios directos: {asignadas}/{total_funciones} funciones con tarifa.",
        True,
        debug,
    )


def dias_promo_cinemark(desc: str) -> tuple:
    if not desc or "beneficio especial" in desc:
        return ()
    if "lunes a domingo" in desc:
        return (0, 1, 2, 3, 4, 5, 6)
    if "lunes a miercoles" in desc:
        return (0, 1, 2)
    if "martes y miercoles" in desc:
        return (1, 2)
    if "lunes a jueves" in desc:
        return (0, 1, 2, 3)
    if "lunes a viernes" in desc:
        return (0, 1, 2, 3, 4)
    if "jueves a domingo" in desc or "jueves a domingos" in desc:
        return (3, 4, 5, 6)
    if re.search(r"\bmiercoles\b", desc):
        return (2,)
    return ()


def parsear_precios_cinemark_pagina(html_texto: str) -> dict:
    partes = []
    for m in re.finditer(r'self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)', html_texto):
        try:
            partes.append(json.loads(m.group(1)))
        except Exception:
            continue
    texto = "".join(partes)
    m = re.search(r'"prices"\s*:\s*\{', texto)
    if not m:
        return {}
    try:
        obj, _ = json.JSONDecoder().raw_decode(texto, m.end() - 1)
    except Exception:
        return {}
    resultado = {}
    for cine in obj.get("cines") or []:
        if not isinstance(cine, dict):
            continue
        web_slug = str(cine.get("slug") or "").strip()
        slug = CINEMARK_SLUGS.get(web_slug) or web_slug
        bloques = []
        for bloque in cine.get("prices") or []:
            if not isinstance(bloque, dict):
                continue
            formatos = {}
            for exp in bloque.get("experienceTypes") or []:
                if not isinstance(exp, dict):
                    continue
                titulo = normalizar_ascii(exp.get("title") or "")
                if not titulo:
                    continue
                datos = {"general": None, "menor": None, "jubilado": None, "promos": []}
                for item in exp.get("prices") or []:
                    if not isinstance(item, dict):
                        continue
                    desc = normalizar_ascii(item.get("description") or "")
                    valor = parsear_precio_pagina(item.get("price") or "")
                    if valor is None:
                        continue
                    if desc == "general":
                        datos["general"] = valor
                    elif "menor" in desc:
                        datos["menor"] = valor if datos["menor"] is None else min(datos["menor"], valor)
                    elif "mayores" in desc or "jubilad" in desc or "60 anos" in desc:
                        datos["jubilado"] = valor if datos["jubilado"] is None else min(datos["jubilado"], valor)
                    else:
                        dias = dias_promo_cinemark(desc)
                        if dias:
                            datos["promos"].append({"dias": dias, "precio": valor})
                formatos[titulo] = datos
            if formatos:
                bloques.append(
                    {
                        "effectiveFrom": str(bloque.get("effectiveFrom") or ""),
                        "currentPrices": bool(bloque.get("currentPrices")),
                        "formatos": formatos,
                    }
                )
        if bloques:
            resultado[slug] = bloques
    return resultado


def elegir_bloque_tarifa_cinemark(bloques: list, fecha_iso: str):
    if not bloques:
        return None
    validos = []
    for bloque in bloques:
        eff = str(bloque.get("effectiveFrom") or "")[:10]
        if eff and eff <= fecha_iso:
            validos.append((eff, bloque))
    if validos:
        validos.sort(key=lambda x: x[0])
        return validos[-1][1]
    for bloque in bloques:
        if bloque.get("currentPrices"):
            return bloque
    return bloques[0]


def elegir_formato_cinemark_pagina(formatos: dict, formato: str):
    f = normalizar_ascii(formato)
    titulos = list(formatos.keys())
    tipo = "3d" if "3d" in f else "2d"

    def buscar(requisitos):
        for titulo in titulos:
            if all(req(titulo) for req in requisitos):
                return titulo
        return None

    if "dbox" in f:
        titulo = buscar([lambda x: "dbox" in x])
    elif "premier" in f:
        titulo = buscar([lambda x: "premier" in x])
    elif "4d" in f:
        titulo = buscar([lambda x: "4d" in x])
    elif "xd" in f:
        titulo = buscar([lambda x: "xd" in x, lambda x: tipo in x]) or buscar([lambda x: "xd" in x])
    elif "comfort" in f:
        titulo = buscar([lambda x: "comfort" in x, lambda x: tipo in x]) or buscar([lambda x: "comfort" in x])
    else:
        titulo = buscar(
            [
                lambda x: "salas" in x,
                lambda x: tipo in x,
                lambda x: not any(k in x for k in ("xd", "comfort", "premier", "4d", "dbox")),
            ]
        ) or buscar([lambda x: tipo in x])
    if not titulo:
        return None
    return formatos.get(titulo)


def precio_cinemark_pagina(bloques: list, formato: str, fecha_iso: str):
    bloque = elegir_bloque_tarifa_cinemark(bloques, fecha_iso)
    if not bloque:
        return (None, None, None)
    datos = elegir_formato_cinemark_pagina(bloque.get("formatos") or {}, formato)
    if not datos:
        return (None, None, None)
    try:
        dia = datetime.fromisoformat(fecha_iso).weekday()
    except ValueError:
        dia = 0
    general = datos.get("general")
    for promo in datos.get("promos") or []:
        if dia in promo.get("dias", ()):
            precio = promo.get("precio")
            if precio is not None and (general is None or precio < general):
                general = precio
    return (general, datos.get("jubilado"), datos.get("menor"))


def enriquecer_precios_cinemark_pagina(cines: list, fecha: str, debug: bool = False) -> None:
    session = requests.Session()
    session.headers.update({**CINEMARK_HEADERS, "Accept": "text/html,application/xhtml+xml"})
    try:
        resp = session.get(f"{CINEMARK_WEB_URL}/precios", timeout=30)
        resp.raise_for_status()
        tarifas = parsear_precios_cinemark_pagina(resp.text)
    except Exception as e:
        log(f"!! Cinemark pagina precios: {e}", True, debug)
        return
    completadas = 0
    total = 0
    for cine in cines:
        bloques = tarifas.get(cine.slug)
        if not bloques:
            continue
        for pelicula in cine.peliculas:
            for funcion in pelicula.funciones:
                total += 1
                general, jubilado, menor = precio_cinemark_pagina(
                    bloques, funcion.formato, fecha
                )
                cambio = False
                if funcion.precio_general is None and general is not None:
                    funcion.precio_general = general
                    cambio = True
                if funcion.precio_jubilado is None and jubilado is not None:
                    funcion.precio_jubilado = jubilado
                    cambio = True
                if funcion.precio_menor is None and menor is not None:
                    funcion.precio_menor = menor
                    cambio = True
                if cambio:
                    completadas += 1
    log(
        f"Cinemark pagina precios: {completadas}/{total} funciones completadas.",
        True,
        debug,
    )


def escanear_cinemark_directo(fecha: str, debug: bool = False, descargar_imagenes: bool = False) -> list:
    session = requests.Session()
    session.headers.update(CINEMARK_HEADERS)
    theaters = api_get_cinemark(session, "/cinema/theaters", {"limit": "100"})
    movies = api_get_cinemark(session, "/cinema/movies")
    theater_ids = [str(t["id"]) for t in theaters if t.get("id") is not None]
    showtimes = api_get_cinemark(
        session,
        "/cinema/showtimes",
        {"theater": ",".join(theater_ids), "_t": str(int(time.time() * 1000))},
    )

    theater_map = {str(t.get("id")): t for t in theaters}
    movie_map = {str(m.get("corporateId")): m for m in movies if m.get("corporateId") is not None}
    imagenes_movie: dict = {}
    cines = {}
    peliculas = {}

    for showtime in showtimes:
        date_part, horario = split_session_datetime(showtime.get("sessionDateTime", ""))
        if date_part != fecha or not horario:
            continue
        theater = theater_map.get(str(showtime.get("theaterId", "")), {})
        theater_slug = str(theater.get("slug") or "")
        slug = CINEMARK_SLUGS.get(theater_slug)
        if not slug:
            continue

        if slug not in cines:
            cines[slug] = Cine(
                cadena="Cinemark Hoyts",
                nombre=theater.get("name") or slug.replace("-", " ").title(),
                slug=slug,
            )
            peliculas[slug] = {}

        movie = movie_map.get(str(showtime.get("corporateId", "")), {})
        titulo = showtime.get("movieName") or movie.get("title") or "Sin título"
        movie_key = normalizar_texto(titulo)
        if movie_key not in peliculas[slug]:
            movie_slug = movie.get("slug") or ""
            url_pelicula = f"https://www.cinemark.com.ar/peliculas/{movie_slug}" if movie_slug else ""
            corporativo = str(showtime.get("corporateId", "") or movie.get("corporateId", ""))
            if corporativo not in imagenes_movie:
                local = poster_local_existente(titulo, url_pelicula)
                poster_url = movie.get("posterUrl") or ""
                nombre_poster = f"cinemark-{slug_desde_texto(movie_slug or titulo)}.webp"
                ruta_poster = os.path.join("public/posters", nombre_poster)
                if not local and os.path.exists(ruta_poster):
                    local = f"/posters/{nombre_poster}"
                if not local and descargar_imagenes and poster_url:
                    local = descargar_imagen(poster_url, session, nombre=nombre_poster)
                imagenes_movie[corporativo] = local
            peliculas[slug][movie_key] = Pelicula(
                titulo=titulo,
                url=url_pelicula,
                imagen=imagenes_movie[corporativo],
            )

        peliculas[slug][movie_key].funciones.append(
            Funcion(
                horario=horario,
                formato=formato_cinemark(showtime),
                **armar_payload_cinemark(showtime, theater),
            )
        )

    for slug, cine in cines.items():
        cine.peliculas = list(peliculas[slug].values())

    enriquecer_precios_cinemark_directo(list(cines.values()), debug=debug)
    enriquecer_precios_cinemark_pagina(list(cines.values()), fecha, debug=debug)

    if debug:
        total = sum(len(p.funciones) for c in cines.values() for p in c.peliculas)
        log(f"Cinemark directo: {len(cines)} cines, {total} funciones para {fecha}.", True, debug)
    return list(cines.values())


def parsear_multiplex_complejos(soup: BeautifulSoup) -> dict:
    mapa = {}
    contenedor = soup.find(id="filtro-complejos")
    if not contenedor:
        return mapa
    for label in contenedor.find_all("label"):
        inp = label.find("input")
        if inp and inp.get("value"):
            mapa[str(inp["value"])] = label.get_text(strip=True)
    return mapa


def fecha_multiplex_iso(fecha_mdy: str) -> str:
    try:
        return datetime.strptime(fecha_mdy, "%m.%d.%Y").strftime("%Y-%m-%d")
    except ValueError:
        return fecha_mdy


def armar_df_multiplex(
    complejo: str,
    pelicula_id: str,
    funcion_id: str,
    fecha_iso: str,
    tech_code: str = "",
) -> Optional[str]:
    """Arma el `df` de Multiplex con la misma fórmula que usa el sitio nuevo
    (`df=${complejo}-${AAAAMMDD}-${pelicula}-${funcion}[-${tech}]`).
    Devuelve None si falta algún identificador."""
    if not complejo or not pelicula_id or not funcion_id or not fecha_iso:
        return None
    fecha = fecha_iso.replace("-", "")
    if not re.fullmatch(r"\d{8}", fecha):
        return None
    df = f"{complejo}-{fecha}-{pelicula_id}-{funcion_id}"
    tech = (tech_code or "").strip()
    if tech:
        df += f"-{tech}"
    return df


def extraer_cards_v2(html_texto: str, base_url: str) -> dict:
    """Parsea las tarjetas `.v2-mcard` de Multiplex/Atlas (mismo template).
    Devuelve {codPelicula: {"titulo", "url", "imagen_url"}}."""
    cards = {}
    inicios = [
        (m.start(), m.group(1))
        for m in re.finditer(r'<div class="v2-mcard\b[^>]*\bdata-cod="(\d+)"', html_texto)
    ]
    for idx, (pos, cod) in enumerate(inicios):
        fin = inicios[idx + 1][0] if idx + 1 < len(inicios) else min(len(html_texto), pos + 6000)
        bloque = html_texto[pos:fin]
        titulo = ""
        imagen_url = ""
        m_img = re.search(r"<img[^>]*class=\"[^\"]*v2-mpbg[^\"]*\"[^>]*>", bloque)
        if m_img:
            tag = m_img.group(0)
            m_alt = re.search(r'alt="([^"]*)"', tag)
            m_src = re.search(r'src="([^"]*)"', tag)
            titulo = html.unescape(m_alt.group(1)) if m_alt else ""
            imagen_url = html.unescape(m_src.group(1)) if m_src else ""
        if not titulo:
            m_on = re.search(r"openDrawer\(\s*\d+\s*,\s*'((?:\\.|[^'])*)'", bloque)
            if m_on:
                titulo = m_on.group(1).replace("\\'", "'")
        m_link = re.search(r"<a[^>]*class=\"[^\"]*v2-mcard-link[^\"]*\"[^>]*href=\"([^\"]+)\"", bloque)
        url = html.unescape(m_link.group(1)) if m_link else ""
        if url.startswith("/"):
            url = f"{base_url}{url}"
        if imagen_url.startswith("//"):
            imagen_url = f"https:{imagen_url}"
        elif imagen_url.startswith("/"):
            imagen_url = f"{base_url}{imagen_url}"
        cards[cod] = {"titulo": titulo, "url": url, "imagen_url": imagen_url}
    return cards


def idioma_directo(idioma: str) -> str:
    norm = normalizar_texto(idioma or "")
    if norm in ("espanol", "castellano", "cast", "cas", "dob", "doblada", "doblado"):
        return "Doblada"
    if norm in ("subtitulada", "subtitulado", "sub", "ingles", "vos"):
        return "Subtitulada"
    return (idioma or "").strip()


def formato_directo(tecnologia: str, idioma: str) -> str:
    """Arma el nombre de formato legible para una función de Multiplex."""
    tec = re.sub(r"(?i)x-?tremo", "Infinity Vision", tecnologia or "")
    tec = re.sub(r"\s+", " ", tec).strip() or "2D"
    idi = idioma_directo(idioma)
    if idi and normalizar_texto(idi) not in normalizar_texto(tec):
        tec = f"{tec} {idi}"
    return tec


def fecha_df_multiplex(funcion: dict, fecha_iso: str) -> str:
    """Fecha real de la función para el df: las de madrugada (<04:00) que no
    son del propio día pertenecen a la noche siguiente (misma regla del sitio)."""
    hora = str(funcion.get("horaComienzoOriginal") or funcion.get("horaComienzoAjustada") or "")
    try:
        hora_num = int(hora.split(":")[0])
    except (ValueError, IndexError):
        return fecha_iso
    if hora_num < 4 and not funcion.get("mismoDia"):
        return (datetime.fromisoformat(fecha_iso) + timedelta(days=1)).date().isoformat()
    return fecha_iso


def dias_desde_etiqueta(label: str) -> list:
    mapa = {"lun": 0, "mar": 1, "mie": 2, "jue": 3, "vie": 4, "sab": 5, "dom": 6}
    texto = normalizar_ascii(label)
    tokens = re.findall(r"\b(lun|mar|mie|jue|vie|sab|dom)[a-z]*\b", texto)
    if not tokens:
        return []
    if len(tokens) >= 2 and re.search(
        rf"\b{tokens[0]}[a-z]*\s+a\s+{tokens[1]}[a-z]*\b", texto
    ):
        return list(range(mapa[tokens[0]], mapa[tokens[1]] + 1))
    return sorted({mapa[t] for t in tokens})


def parsear_tarifas_multiplex(html_texto: str) -> dict:
    """Parsea /precios/ de Multiplex: panel -> tarjetas por formato con
    precios por día de la semana, tarifa general y niños/mayores."""
    soup = BeautifulSoup(html_texto, "html.parser")
    resultado = {}
    vistos = set()
    for panel in soup.select("[data-mp-panel]"):
        nombre = panel.get("data-mp-panel")
        cards = panel.select("article.mp-price-card")
        if not cards or nombre in vistos:
            continue
        vistos.add(nombre)
        tarjetas = []
        for card in cards:
            title_el = card.select_one(".mp-price-card__title")
            titulo = title_el.get_text(" ", strip=True) if title_el else ""
            tarjeta = {
                "formatos": normalizar_ascii(card.get("data-formats") or ""),
                "titulo": normalizar_ascii(titulo),
                "por_dia": {},
                "general": None,
                "online": None,
                "ninos": None,
            }
            for row in card.select(".mp-price-card__row"):
                valor_el = row.select_one(".mp-price-card__value")
                precio = None
                if valor_el:
                    precio = parsear_precio(valor_el.get_text(strip=True))
                    if precio is None:
                        m = re.search(r"\$?\s*([\d.]+)", valor_el.get_text(strip=True))
                        if m:
                            precio = parsear_precio(m.group(1))
                if precio is None:
                    continue
                texto_row = row.get_text(" ", strip=True)
                if valor_el:
                    texto_row = texto_row.replace(valor_el.get_text(" ", strip=True), " ")
                etiqueta = normalizar_ascii(texto_row)
                if "mayores" in etiqueta or "menores" in etiqueta or "jubilad" in etiqueta:
                    tarjeta["ninos"] = precio
                elif "tarifa general" in etiqueta:
                    tarjeta["general"] = precio
                elif "online" in etiqueta:
                    tarjeta["online"] = precio
                else:
                    dias = dias_desde_etiqueta(etiqueta)
                    for dia in dias:
                        tarjeta["por_dia"].setdefault(dia, precio)
            tarjetas.append(tarjeta)
        if tarjetas:
            resultado[nombre] = tarjetas
    return resultado


def _familia_tarjeta_multiplex(tarjeta: dict) -> tuple:
    attrs = set(tarjeta.get("formatos", "").split())
    titulo = tarjeta.get("titulo", "")
    if "4d" in attrs or "4d" in titulo:
        if "sin efecto 3d" in titulo:
            return "4d", "2d"
        if "con efecto 3d" in titulo:
            return "4d", "3d"
        if "3d" in attrs:
            return "4d", "3d"
        if "2d" in attrs:
            return "4d", "2d"
        return "4d", ""
    if "comfortplus" in attrs or "comfort plus" in titulo:
        family = "comfortplus"
    elif "xtremo" in attrs or "xtremo" in titulo:
        family = "xtremo"
    elif "platinum" in attrs or "platinum" in titulo:
        family = "platinum"
    elif "laser4k" in attrs or "laser" in titulo or "4k" in titulo:
        family = "laser4k"
    else:
        family = "standard"
    dim = "3d" if "3d" in attrs else "2d" if "2d" in attrs else ""
    return family, dim


def elegir_tarjeta_multiplex(tarjetas: list, tecnologia: str):
    if not tarjetas:
        return None
    tech = normalizar_ascii(tecnologia)
    if "4d" in tech:
        familia_deseada = "4d"
        dim_deseada = "3d" if "3d" in tech else "2d" if "2d" in tech else ""
    else:
        if "comfort" in tech:
            familia_deseada = "comfortplus"
        elif "xtremo" in tech or "extremo" in tech:
            familia_deseada = "xtremo"
        elif "platinum" in tech:
            familia_deseada = "platinum"
        elif "laser" in tech or "4k" in tech:
            familia_deseada = "laser4k"
        else:
            familia_deseada = "standard"
        dim_deseada = "3d" if "3d" in tech else "2d" if "2d" in tech else ""
    mejor, mejor_score = None, -1
    for tarjeta in tarjetas:
        fam, dim = _familia_tarjeta_multiplex(tarjeta)
        if familia_deseada == "4d" and fam != "4d":
            continue
        if familia_deseada != "4d" and fam == "4d":
            continue
        score = 0
        if fam == familia_deseada:
            score += 10
        if dim and dim_deseada and dim == dim_deseada:
            score += 3
        elif not dim and dim_deseada:
            score += 1
        elif dim and not dim_deseada:
            score += 1
        if score > mejor_score and (score >= 10 or dim == dim_deseada):
            mejor, mejor_score = tarjeta, score
    return mejor


def precio_multiplex_para(tarjeta: Optional[dict], dia_semana: int):
    if not tarjeta:
        return (None, None, None)
    general = tarjeta["por_dia"].get(dia_semana)
    if general is None:
        general = tarjeta.get("online") if tarjeta.get("online") is not None else tarjeta.get("general")
    return (general, tarjeta.get("ninos"), tarjeta.get("ninos"))


def escanear_multiplex_directo(fecha: str, debug: bool = False, descargar_imagenes: bool = False) -> list:
    """Escanea Multiplex directo desde su sitio nuevo: las películas salen de
    las tarjetas `.v2-mcard` del home y las funciones de
    `/Cartelera/HorariosPorComplejo?codComplejo=&fecha=`."""
    session = requests.Session()
    session.headers.update(HEADERS)
    resp_home = session.get(MULTIPLEX_BASE_URL, timeout=30)
    resp_home.raise_for_status()
    meta = extraer_cards_v2(resp_home.text, MULTIPLEX_BASE_URL)
    tarifas_multiplex = {}
    try:
        precios_html = session.get(MULTIPLEX_PRECIOS_URL, timeout=30)
        precios_html.raise_for_status()
        tarifas_multiplex = parsear_tarifas_multiplex(precios_html.text)
    except Exception as e:
        log(f"!! Multiplex precios: {e}; se usa fallback cartelera.")
    cines = {}

    for cod_complejo, (slug, nombre) in MULTIPLEX_COMPLEJOS.items():
        panel = slug.replace("multiplex-", "")
        tarjetas_cine = tarifas_multiplex.get(panel, [])
        resp = session.get(
            f"{MULTIPLEX_BASE_URL}/Cartelera/HorariosPorComplejo",
            params={"codComplejo": cod_complejo, "fecha": fecha},
            timeout=30,
        )
        resp.raise_for_status()
        data = resp.json()
        peliculas = []
        for pelicula_json in data.get("peliculas", []) or []:
            cod_pelicula = str(pelicula_json.get("codPelicula") or "")
            if not cod_pelicula:
                continue
            info = meta.get(cod_pelicula, {})
            titulo = info.get("titulo") or f"Película {cod_pelicula}"
            url_pelicula = info.get("url") or ""
            if not url_pelicula:
                ruta = pelicula_json.get("peliculaUrl") or ""
                url_pelicula = f"{MULTIPLEX_BASE_URL}{ruta}" if ruta.startswith("/") else ruta
            imagen = poster_local_existente(titulo, url_pelicula)
            if not imagen and descargar_imagenes and info.get("imagen_url"):
                imagen = descargar_imagen(info["imagen_url"], session)
            pelicula = Pelicula(titulo=titulo, url=url_pelicula, imagen=imagen)
            vistas = set()
            for grupo in pelicula_json.get("grupos", []) or []:
                tecnologia = str(grupo.get("tecnologiaNombre") or "")
                formato = formato_directo(tecnologia, grupo.get("idioma"))
                tarjeta = elegir_tarjeta_multiplex(tarjetas_cine, tecnologia)
                for funcion_json in grupo.get("funciones", []) or []:
                    horario = funcion_json.get("horaComienzoOriginal") or funcion_json.get("horaComienzoAjustada") or ""
                    if not horario:
                        continue
                    fecha_funcion = fecha_df_multiplex(funcion_json, fecha)
                    try:
                        dia_semana = datetime.fromisoformat(fecha_funcion).weekday()
                    except ValueError:
                        dia_semana = datetime.fromisoformat(fecha).weekday()
                    precio_general, precio_jubilado, precio_menor = precio_multiplex_para(
                        tarjeta, dia_semana
                    )
                    df = armar_df_multiplex(
                        complejo=cod_complejo,
                        fecha_iso=fecha_funcion,
                        pelicula_id=cod_pelicula,
                        funcion_id=str(funcion_json.get("codFuncion") or ""),
                        tech_code=str(funcion_json.get("codTecnologia") or ""),
                    )
                    clave = (horario, formato, df)
                    if clave in vistas:
                        continue
                    vistas.add(clave)
                    pelicula.funciones.append(
                        Funcion(
                            horario=horario,
                            formato=formato,
                            precio_general=precio_general,
                            precio_jubilado=precio_jubilado,
                            precio_menor=precio_menor,
                            df=df,
                        )
                    )
            if pelicula.funciones:
                pelicula.funciones.sort(key=lambda f: (f.horario, f.formato))
                peliculas.append(pelicula)
        if peliculas:
            peliculas.sort(key=lambda p: normalizar_texto(p.titulo))
            cine = Cine(cadena="Multiplex", nombre=nombre, slug=slug)
            cine.peliculas = peliculas
            cines[slug] = cine

    if debug:
        total = sum(len(p.funciones) for c in cines.values() for p in c.peliculas)
        log(f"Multiplex directo: {len(cines)} cines, {total} funciones para {fecha}.", True, debug)
    return list(cines.values())


def _formato_atlas_directo(funcion: dict) -> str:
    tec = re.sub(r"\s+", " ", str(funcion.get("tecnologiaNombre") or "2D")).strip()
    tec = re.sub(r"(?i)x-?tremo", "Infinity Vision", tec)
    if funcion.get("doblada"):
        idioma = "Doblada"
    elif funcion.get("subtitulada"):
        idioma = "Subtitulada"
    else:
        idioma = idioma_directo(str(funcion.get("idioma") or ""))
    if idioma and normalizar_texto(idioma) not in normalizar_texto(tec):
        tec = f"{tec} {idioma}"
    return tec


def parsear_precio_pagina(texto) -> Optional[int]:
    if not texto:
        return None
    m = re.search(r"(\d[\d.]*)", str(texto))
    if not m:
        return None
    return parsear_precio(m.group(1))


def parsear_precios_atlas_html(html_texto: str) -> dict:
    soup = BeautifulSoup(html_texto, "html.parser")
    resultado = {}
    for tarjeta in soup.select(".precios .precio"):
        titulo_el = tarjeta.find("h3")
        if not titulo_el:
            continue
        titulo = normalizar_ascii(titulo_el.get_text(" ", strip=True))
        if "4d" in titulo:
            categoria = "4d"
        elif "3d" in titulo:
            categoria = "3d"
        elif "2d" in titulo:
            categoria = "2d"
        else:
            continue
        datos = {}
        for fila in tarjeta.find_all("tr"):
            th = fila.find("th")
            td = fila.find("td")
            if not th or not td:
                continue
            etiqueta = normalizar_ascii(th.get_text(" ", strip=True))
            valor = parsear_precio_pagina(td.get_text(" ", strip=True))
            if valor is None:
                continue
            if etiqueta == "general":
                datos["general"] = valor
            elif "menor" in etiqueta or "mayor" in etiqueta or "discap" in etiqueta:
                datos["reducido"] = valor
            elif "lunes a miercoles" in etiqueta:
                datos["promo_lun_mie"] = valor
            elif "jue" in etiqueta and "dom" in etiqueta:
                datos["promo_jue_dom"] = valor
        if datos:
            resultado[categoria] = datos
    return resultado


def precio_atlas_para(tarifas: dict, formato: str, fecha_iso: str):
    if not tarifas:
        return (None, None, None)
    f = normalizar_ascii(formato)
    if "4d" in f:
        categoria = "4d"
    elif "3d" in f:
        categoria = "3d"
    else:
        categoria = "2d"
    datos = tarifas.get(categoria) or tarifas.get("2d") or {}
    if not datos:
        return (None, None, None)
    try:
        dia = datetime.fromisoformat(fecha_iso).weekday()
    except ValueError:
        dia = 0
    general = datos.get("general")
    if dia in (0, 1, 2) and datos.get("promo_lun_mie") is not None:
        general = datos["promo_lun_mie"]
    if dia in (3, 4, 5, 6) and datos.get("promo_jue_dom") is not None:
        general = datos["promo_jue_dom"]
    reducido = datos.get("reducido")
    return (general, reducido, reducido)


def escanear_atlas_directo(fecha: str, debug: bool = False, descargar_imagenes: bool = False) -> list:
    """Escanea Atlas directo: películas desde las tarjetas del home y
    funciones por complejo/película/fecha contra su endpoint interno."""
    session = requests.Session()
    session.headers.update(ATLAS_HEADERS)
    resp_home = get_con_reintentos(
        session,
        f"{ATLAS_BASE_URL}/",
        headers=ATLAS_HEADERS,
        timeout=30,
        debug=debug,
        contexto="Atlas home",
        permitir_sin_ssl=True,
    )
    meta = extraer_cards_v2(resp_home.text, ATLAS_BASE_URL)
    if not meta:
        return []

    tareas = [
        (cod_complejo, cod_pelicula)
        for cod_complejo in ATLAS_COMPLEJOS
        for cod_pelicula in meta
    ]

    def traer(tarea):
        cod_complejo, cod_pelicula = tarea
        s = requests.Session()
        s.headers.update(ATLAS_HEADERS)
        try:
            return tarea, fetch_funciones_atlas(s, cod_complejo, cod_pelicula, fecha)
        except Exception as e:
            log(
                f"!! Atlas {cod_complejo}/{cod_pelicula} {fecha}: {e}",
                True,
                debug,
            )
            return tarea, []

    resultados = {}
    with ThreadPoolExecutor(max_workers=6) as pool:
        for tarea, funciones in pool.map(traer, tareas):
            resultados[tarea] = funciones

    def traer_precios(slug):
        web_slug = ATLAS_CINES_WEB.get(slug) or slug.replace("atlas-", "")
        s = requests.Session()
        s.headers.update(ATLAS_HEADERS)
        try:
            resp = get_con_reintentos(
                s,
                f"{ATLAS_BASE_URL}/cines/{web_slug}",
                headers=ATLAS_HEADERS,
                timeout=30,
                contexto=f"Atlas precios {slug}",
                permitir_sin_ssl=True,
            )
            return slug, parsear_precios_atlas_html(resp.text)
        except Exception:
            return slug, {}

    precios_atlas = {}
    with ThreadPoolExecutor(max_workers=6) as pool:
        for slug, tarifas in pool.map(
            traer_precios, [slug for slug, _ in ATLAS_COMPLEJOS.values()]
        ):
            precios_atlas[slug] = tarifas

    cines = {}
    for cod_complejo, (slug, nombre) in ATLAS_COMPLEJOS.items():
        cine = Cine(cadena="Atlas Cines", nombre=nombre, slug=slug)
        for cod_pelicula, info in meta.items():
            funciones = resultados.get((cod_complejo, cod_pelicula), [])
            if not funciones:
                continue
            titulo = info.get("titulo") or f"Película {cod_pelicula}"
            url_pelicula = f"{ATLAS_BASE_URL}/Peliculas?codPelicula={cod_pelicula}&codComplejo={cod_complejo}"
            imagen = poster_local_existente(titulo, url_pelicula)
            if not imagen and descargar_imagenes and info.get("imagen_url"):
                imagen = descargar_imagen(info["imagen_url"], session)
            pelicula = Pelicula(titulo=titulo, url=url_pelicula, imagen=imagen)
            vistas = set()
            for funcion_json in funciones:
                horario = funcion_json.get("horaComienzoOriginal") or funcion_json.get("horaComienzoAjustada") or ""
                if not horario:
                    continue
                df = armar_df_atlas(
                    cod_complejo,
                    fecha,
                    cod_pelicula,
                    funcion_json.get("codFuncion"),
                    funcion_json.get("codTecnologia"),
                )
                formato = _formato_atlas_directo(funcion_json)
                clave = (horario, formato, df)
                if clave in vistas:
                    continue
                vistas.add(clave)
                precio_general, precio_jubilado, precio_menor = precio_atlas_para(
                    precios_atlas.get(slug, {}), formato, fecha
                )
                pelicula.funciones.append(
                    Funcion(
                        horario=horario,
                        formato=formato,
                        precio_general=precio_general,
                        precio_jubilado=precio_jubilado,
                        precio_menor=precio_menor,
                        df=df,
                    )
                )
            if pelicula.funciones:
                pelicula.funciones.sort(key=lambda f: (f.horario, f.formato))
                cine.peliculas.append(pelicula)
        if cine.peliculas:
            cine.peliculas.sort(key=lambda p: normalizar_texto(p.titulo))
            cines[slug] = cine

    if debug:
        total = sum(len(p.funciones) for c in cines.values() for p in c.peliculas)
        log(f"Atlas directo: {len(cines)} cines, {total} funciones para {fecha}.", True, debug)
    return list(cines.values())


def formato_cinepolis(showtime: dict, display_language: str = "") -> str:
    """Arma el nombre de formato legible de una función de Cinépolis
    (format + experience + idioma)."""
    formato = str((showtime.get("format") or {}).get("name") or "2D").strip()
    experience = showtime.get("experience") or {}
    exp_nombre = str(experience.get("name") or "").strip()
    if exp_nombre and normalizar_texto(exp_nombre) not in normalizar_texto(formato):
        formato = f"{formato} {exp_nombre}"
    display = str(display_language or "").strip()
    lang = str(showtime.get("language") or "").strip()
    norm = normalizar_texto(display or lang)
    if "sub" in norm:
        idioma = "Subtitulada"
    elif any(token in norm for token in ("espanol", "esp", "dob", "cast")):
        idioma = "Doblada"
    else:
        idioma = display
    if idioma and normalizar_texto(idioma) not in normalizar_texto(formato):
        formato = f"{formato} {idioma}"
    return re.sub(r"\s+", " ", formato).strip()


def _cinepolis_graphql_wreq(url: str, payload: dict) -> dict:
    helper = os.path.join(
        os.path.dirname(os.path.abspath(__file__)), "scripts", "cinepolis-graphql.mjs"
    )
    if not os.path.exists(helper):
        raise RuntimeError("no existe scripts/cinepolis-graphql.mjs")
    proc = subprocess.run(
        ["node", helper],
        input=json.dumps({"url": url, "headers": CINEPOLIS_API_HEADERS, "payload": payload}),
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=60,
    )
    if proc.returncode != 0:
        detalle = (proc.stderr or proc.stdout or "error").strip().replace("\n", " ")
        raise RuntimeError(f"wreq-js: {detalle[:300]}")
    return json.loads(proc.stdout)


def _cinepolis_graphql(session: requests.Session, url: str, operation: str, query: str, variables: dict) -> dict:
    payload = {"operationName": operation, "variables": variables, "query": query}
    data = None
    try:
        resp = session.post(url, json=payload, timeout=30)
        if resp.status_code in (403, 429, 500, 502, 503, 504):
            raise requests.HTTPError(f"HTTP {resp.status_code}", response=resp)
        resp.raise_for_status()
        data = resp.json()
    except Exception as e:
        log(f"  [cinepolis] {operation} directo fallo ({e}); reintentando via wreq-js", True, True)
        data = _cinepolis_graphql_wreq(url, payload)
    if data.get("errors"):
        raise RuntimeError(f"Cinepolis {operation}: {data['errors'][0].get('message', 'error')}")
    return data.get("data") or {}


CINEPOLIS_TICKET_GRAPHQL_URL = "https://api-g.cinepolis.com/v1/ticket/graphql"


def parsear_precios_cinepolis_data(data) -> Optional[tuple]:
    if not isinstance(data, dict):
        return None
    areas = data.get("tickets")
    if not isinstance(areas, list):
        return None
    opciones = []
    for area in areas:
        if not isinstance(area, dict):
            continue
        for ticket in area.get("tickets") or []:
            if not isinstance(ticket, dict) or ticket.get("isPackageTicket"):
                continue
            price = ticket.get("priceInCents")
            if not isinstance(price, (int, float)):
                continue
            desc = normalizar_ascii(
                ticket.get("description") or ticket.get("ticketDescription") or ""
            )
            opciones.append((desc, int(round(price / 100))))
    if not opciones:
        return None
    general = menor = jubilado = None
    for desc, precio in sorted(opciones, key=lambda x: len(x[0])):
        if general is None and "entrada general" in desc:
            general = precio
        if menor is None and ("nino" in desc or "menor" in desc):
            menor = precio
        if jubilado is None and ("mayor" in desc or "jubilad" in desc or "65" in desc):
            jubilado = precio
    if general is None:
        for desc, precio in opciones:
            if "nino" not in desc and "mayor" not in desc and "jubilad" not in desc:
                general = precio
                break
        if general is None:
            general = opciones[0][1]
    return (general, jubilado, menor)


_cinepolis_rate_limit_hasta = 0.0


def obtener_precios_cinepolis_funcion(pair, intentos: int = 2) -> Optional[tuple]:
    global _cinepolis_rate_limit_hasta
    if time.time() < _cinepolis_rate_limit_hasta:
        return None
    cinema_vista_id, session_id = pair
    for intento in range(intentos):
        try:
            if intento == 0:
                time.sleep(0.35)
            else:
                time.sleep(2.5)
            resp = requests.post(
                CINEPOLIS_TICKET_GRAPHQL_URL,
                headers=CINEPOLIS_API_HEADERS,
                json={
                    "operationName": "Tickets",
                    "query": CINEPOLIS_TICKETS_Q,
                    "variables": {
                        "countryId": "AR",
                        "cinemaVistaId": str(cinema_vista_id),
                        "sessionId": str(session_id),
                    },
                },
                timeout=30,
            )
            if resp.status_code == 429:
                # Cloudflare de Cinepolis limita por IP: se corta el resto de
                # la corrida y se usa el fallback de cartelera/precios previos.
                _cinepolis_rate_limit_hasta = time.time() + 600
                return None
            resp.raise_for_status()
            body = resp.json()
            if body.get("errors"):
                return None
            precio = parsear_precios_cinepolis_data(body.get("data"))
            if precio:
                return precio
            return None
        except Exception:
            return None
    return None


def clave_precio_cinepolis(formato: str) -> str:
    normalizado = normalizar_ascii(formato)
    normalizado = re.sub(
        r"\b(subtitulada|doblada|castellano|espanol|ingles)\b", " ", normalizado
    )
    return re.sub(r"\s+", " ", normalizado).strip()


def enriquecer_precios_cinepolis_directo(cines: list, debug: bool = False) -> None:
    grupos = {}
    for cine in cines:
        for pelicula in cine.peliculas:
            for funcion in pelicula.funciones:
                if not funcion.cinepolis:
                    continue
                try:
                    payload = json.loads(funcion.cinepolis)
                except Exception:
                    continue
                if not payload.get("sessionId") or not payload.get("cinemaVistaId"):
                    continue
                clave = (str(payload["cinemaVistaId"]), clave_precio_cinepolis(funcion.formato))
                pair = (str(payload["cinemaVistaId"]), str(payload["sessionId"]))
                grupos.setdefault(clave, [])
                if pair not in grupos[clave]:
                    grupos[clave].append(pair)
    if not grupos:
        return

    def resolver(item):
        clave, pares = item
        # Varias funciones del mismo cine/formato comparten tarifa: alcanza
        # con consultar una sesión (máximo 3 intentos por grupo).
        for pair in pares[:3]:
            precio = obtener_precios_cinepolis_funcion(pair)
            if precio and precio[0] is not None:
                return clave, precio
        return clave, None

    precios = {}
    with ThreadPoolExecutor(max_workers=2) as pool:
        for clave, precio in pool.map(resolver, list(grupos.items())):
            precios[clave] = precio

    asignadas = 0
    total_funciones = 0
    for cine in cines:
        for pelicula in cine.peliculas:
            for funcion in pelicula.funciones:
                if not funcion.cinepolis:
                    continue
                total_funciones += 1
                try:
                    payload = json.loads(funcion.cinepolis)
                    clave = (
                        str(payload.get("cinemaVistaId")),
                        clave_precio_cinepolis(funcion.formato),
                    )
                except Exception:
                    continue
                precio = precios.get(clave)
                if precio and precio[0] is not None:
                    funcion.precio_general = precio[0]
                    funcion.precio_jubilado = precio[1]
                    funcion.precio_menor = precio[2]
                    asignadas += 1
    log(
        f"Cinepolis precios directos: {asignadas}/{total_funciones} funciones con tarifa "
        f"({len(grupos)} combinaciones).",
        True,
        debug,
    )


def escanear_cinepolis_directo(fecha: str, debug: bool = False, descargar_imagenes: bool = False) -> list:
    """Escanea Cinépolis directo contra la API GraphQL pública de su
    frontend (Movies + Billboard). Solo los cines de CABA/GBA del seed."""
    session = requests.Session()
    session.headers.update(CINEPOLIS_API_HEADERS)

    movies_data = _cinepolis_graphql(
        session,
        CINEPOLIS_GRAPHQL_URL,
        "Movies",
        CINEPOLIS_MOVIES_Q,
        {
            "countryId": "AR",
            "category": "now-playing",
            "cinemas": "",
            "after": None,
            "limit": 100,
            "isAbsoluteMediaPath": True,
        },
    )
    edges = (movies_data.get("movies") or {}).get("edges") or []
    if not edges:
        return []

    cines_por_id = {
        cine_id: Cine(cadena="Cinépolis", nombre=nombre, slug=slug)
        for cine_id, (slug, nombre) in CINEPOLIS_CINES.items()
    }
    peliculas_por_cine: dict = {cine_id: {} for cine_id in cines_por_id}
    filtro_cines = ",".join(CINEPOLIS_CINES.keys())

    for edge in edges:
        movie = edge.get("node") or {}
        movie_id = str(movie.get("id") or "")
        if not movie_id:
            continue
        titulo = str(movie.get("name") or movie.get("originalName") or f"Película {movie_id}")
        poster_url = ""
        for media in movie.get("media") or []:
            if (media.get("code") == "poster" or not poster_url) and media.get("type") == "image":
                sizes = media.get("sizes") or {}
                poster_url = sizes.get("large") or sizes.get("medium") or sizes.get("small") or ""
                if media.get("code") == "poster":
                    break
        local = poster_local_existente(titulo, "")
        nombre_archivo = f"cinepolis-{slug_desde_texto(movie_id)}.webp"
        candidato = os.path.join("public/posters", nombre_archivo)
        if not local and not os.path.exists(candidato):
            nombre_titulo = f"cinepolis-{slug_desde_texto(titulo)}.webp"
            candidato_titulo = os.path.join("public/posters", nombre_titulo)
            if os.path.exists(candidato_titulo):
                nombre_archivo, candidato = nombre_titulo, candidato_titulo
        if not local and os.path.exists(candidato):
            local = f"/posters/{nombre_archivo}"
        if not local and descargar_imagenes and poster_url:
            local = descargar_imagen(poster_url, session, nombre=nombre_archivo)

        try:
            billboard_data = _cinepolis_graphql(
                session,
                CINEPOLIS_GRAPHQL_URL,
                "Billboard",
                CINEPOLIS_BILLBOARD_Q,
                {
                    "countryId": "AR",
                    "movieId": movie_id,
                    "cinemas": filtro_cines,
                    "timezone": "America/Argentina/Buenos_Aires",
                },
            )
        except Exception as e:
            log(f"!! Cinepolis billboard {movie_id}: {e}")
            continue

        schedules = (billboard_data.get("billboard") or {}).get("schedules") or []
        for schedule in schedules:
            cine_id = str(schedule.get("cinemaId") or "")
            if cine_id not in cines_por_id:
                continue
            for dia in schedule.get("dates") or []:
                if dia.get("date") != fecha:
                    continue
                for language in dia.get("languages") or []:
                    display = language.get("displayLanguage") or ""
                    for showtime in language.get("showtimes") or []:
                        datetime_str = str(showtime.get("datetime") or "")
                        horario = datetime_str.split("T", 1)[1][:5] if "T" in datetime_str else ""
                        if not horario:
                            continue
                        formato = formato_cinepolis(showtime, display)
                        cache = peliculas_por_cine[cine_id]
                        if titulo not in cache:
                            cache[titulo] = Pelicula(
                                titulo=titulo,
                                url=f"https://cinepolis.com/ar?movie={movie_id}",
                                imagen=local,
                            )
                        cache[titulo].funciones.append(
                            Funcion(
                                horario=horario,
                                formato=formato,
                                **armar_payload_cinepolis(showtime, movie_id=movie_id, cinema_id=cine_id),
                            )
                        )

    resultado = []
    for cine_id, cine in cines_por_id.items():
        peliculas = []
        for pelicula in peliculas_por_cine[cine_id].values():
            vistas = set()
            unicas = []
            for f in pelicula.funciones:
                clave = (f.horario, f.formato)
                if clave in vistas:
                    continue
                vistas.add(clave)
                unicas.append(f)
            if unicas:
                unicas.sort(key=lambda f: (f.horario, f.formato))
                pelicula.funciones = unicas
                peliculas.append(pelicula)
        if peliculas:
            peliculas.sort(key=lambda p: normalizar_texto(p.titulo))
            cine.peliculas = peliculas
            resultado.append(cine)

    enriquecer_precios_cinepolis_directo(resultado, debug=debug)

    if debug:
        total = sum(len(p.funciones) for c in resultado for p in c.peliculas)
        log(f"Cinepolis directo: {len(resultado)} cines, {total} funciones para {fecha}.", True, debug)
    return resultado


VOYALCINE_API_URL = "https://api.voyalcine.net"
SHOWCASE_CINES_VOYALCINE = {
    11: "showcase-haedo",
    13: "showcase-norte-norcenter",
    14: "showcase-belgrano",
    15: "showcase-quilmes",
    18: "imax-showcase-norte",
}
SHOWCASE_ALIAS_TITULOS = {
    "you can see everything": "puedes verlo todo",
    "el angel": "el angel guardian",
}


SHOWCASE_COMPLEJOS = {
    11: ("showcase-haedo", "Showcase Haedo"),
    13: ("showcase-norte-norcenter", "Showcase Norte (Norcenter)"),
    14: ("showcase-belgrano", "Showcase Belgrano"),
    15: ("showcase-quilmes", "Showcase Quilmes"),
    18: ("imax-showcase-norte", "IMAX Showcase Norte"),
}
SHOWCASE_PRECIOS_VARS = {
    "belgrano": "showcase-belgrano",
    "norcenter": "showcase-norte-norcenter",
    "haedo": "showcase-haedo",
    "quilmes": "showcase-quilmes",
    "ImaxPrices": "imax-showcase-norte",
}
# La web nueva de Showcase publica las tarifas como tablas HTML en /precios,
# con una sección por cine.
SHOWCASE_PRECIOS_SECCIONES = {
    "belgrano": "showcase-belgrano",
    "norte": "showcase-norte-norcenter",
    "haedo": "showcase-haedo",
    "quilmes": "showcase-quilmes",
    "imax": "imax-showcase-norte",
}


def _categoria_precio_showcase(titulo: str) -> Optional[str]:
    texto = normalizar_ascii(titulo)
    if "promocion" in texto or "2x1" in texto:
        return None
    if "2d" in texto and "3d" in texto:
        return "imax"
    if "superseat" in texto:
        return "3d superseat" if "3d" in texto else "2d superseat"
    if "3d" in texto:
        return "3d"
    if "2d" in texto:
        return "2d"
    return None


def _precio_desde_texto_showcase(texto: str) -> Optional[int]:
    m = re.search(r"\$\s*([\d.,]+)", texto or "")
    if not m:
        return None
    return parsear_precio(m.group(1))


def parsear_precios_showcase(js_text: str) -> dict:
    """Parsea todoshowcase.com/cron/data.js -> {slug: {categoria: precios}}."""
    resultado = {}
    for variable, slug in SHOWCASE_PRECIOS_VARS.items():
        m = re.search(rf"let\s+{re.escape(variable)}\s*=\s*\[(.*?)\];", js_text, re.S)
        if not m:
            continue
        bloque = m.group(1)
        titles = list(re.finditer(r'title\s*:\s*"((?:[^"\\]|\\.)*)"', bloque))
        tarifas = {}
        for idx, tm in enumerate(titles):
            categoria = _categoria_precio_showcase(tm.group(1))
            if not categoria:
                continue
            fin = titles[idx + 1].start() if idx + 1 < len(titles) else len(bloque)
            segmento = bloque[tm.end() : fin]
            entry = {}
            for campo in ("general", "ninos", "promo", "matinee"):
                fm = re.search(rf'{campo}\s*:\s*"((?:[^"\\]|\\.)*)"', segmento)
                entry[campo] = _precio_desde_texto_showcase(fm.group(1)) if fm else None
            tarifas.setdefault(categoria, entry)
        resultado[slug] = tarifas
    return resultado


def parsear_precios_showcase_html(html_text: str) -> dict:
    """Parsea todoshowcase.com/precios (tablas HTML) -> {slug: {categoria: precios}}."""
    resultado = {}
    for seccion, slug in SHOWCASE_PRECIOS_SECCIONES.items():
        m = re.search(
            rf'<section[^>]*\bid="{re.escape(seccion)}"[^>]*>(.*?)</section>',
            html_text,
            re.S,
        )
        if not m:
            continue
        tarifas = {}
        for tabla in re.finditer(
            r"<table[^>]*>\s*<caption>(.*?)</caption>(.*?)</table>",
            m.group(1),
            re.S,
        ):
            categoria = _categoria_precio_showcase(
                re.sub(r"<[^>]+>", "", tabla.group(1))
            )
            if not categoria:
                continue
            entry = {"general": None, "ninos": None, "promo": None, "matinee": None}
            for fila in re.finditer(
                r"<tr[^>]*>\s*<th[^>]*>(.*?)</th>\s*<td[^>]*>(.*?)</td>",
                tabla.group(2),
                re.S,
            ):
                etiqueta = normalizar_ascii(re.sub(r"<[^>]+>", "", fila.group(1)))
                precio = _precio_desde_texto_showcase(fila.group(2))
                if not precio:
                    continue
                if "ninos" in etiqueta:
                    entry["ninos"] = entry["ninos"] or precio
                elif "miercoles" in etiqueta:
                    entry["matinee"] = entry["matinee"] or precio
                elif "lunes y martes" in etiqueta or "promo" in etiqueta:
                    entry["promo"] = entry["promo"] or precio
                elif "general" in etiqueta:
                    entry["general"] = entry["general"] or precio
            if any(valor is not None for valor in entry.values()):
                tarifas.setdefault(categoria, entry)
        if tarifas:
            resultado[slug] = tarifas
    return resultado


def cargar_precios_showcase(session: requests.Session, debug: bool = False) -> dict:
    """Trae las tarifas de Showcase; usa la web nueva y cae al data.js viejo."""
    try:
        html = session.get(
            SHOWCASE_PRECIOS_URL,
            headers={"User-Agent": HEADERS["User-Agent"]},
            timeout=30,
        ).text
        tarifas = parsear_precios_showcase_html(html)
        if tarifas:
            return tarifas
        log("!! Showcase precios: la web nueva no devolvió tarifas; probando data.js", True, debug)
    except Exception as e:
        log(f"!! Showcase precios web nueva: {e}; probando data.js", True, debug)
    try:
        data_js = session.get(
            SHOWCASE_DATA_URL,
            headers={"User-Agent": HEADERS["User-Agent"]},
            timeout=30,
        ).text
        return parsear_precios_showcase(data_js)
    except Exception as e:
        log(f"!! Showcase precios data.js: {e}; se usa fallback cartelera.", True, debug)
        return {}


def precio_showcase(tarifas_cine: dict, cine_slug: str, formato: str, fecha_iso: str):
    if not tarifas_cine:
        return (None, None, None)
    f = normalizar_ascii(formato)
    tipo = "2d"
    if cine_slug == "imax-showcase-norte" or "imax" in f:
        categoria = "imax"
    else:
        tipo = "3d" if "3d" in f else "2d"
        categoria = f"{tipo} superseat" if "superseat" in f else tipo
    entry = (
        tarifas_cine.get(categoria)
        or tarifas_cine.get(tipo)
        or tarifas_cine.get("2d")
        or tarifas_cine.get("imax")
    )
    if not entry:
        return (None, None, None)
    try:
        dia = datetime.fromisoformat(fecha_iso).weekday()
    except ValueError:
        dia = 0
    field = "promo" if dia in (0, 1) else "matinee" if dia == 2 else "general"
    general = entry.get(field) or entry.get("general")
    ninos = entry.get("ninos")
    return (general, ninos, ninos)


def formato_showcase_directo(descripcion: str) -> str:
    texto = re.sub(r"\s*-\s*", " ", str(descripcion or ""))
    texto = re.sub(r"(?i)subtitulado", "Subtitulada", texto)
    texto = re.sub(r"(?i)doblada", "Doblada", texto)
    return re.sub(r"\s+", " ", texto).strip()


def escanear_showcase_directo(fecha: str, debug: bool = False, descargar_imagenes: bool = False) -> list:
    """Escanea Showcase directo desde la API pública de Voyalcine
    (cartelera + funciones) y precios desde todoshowcase.com/cron/data.js."""
    session = requests.Session()
    session.headers.update({"User-Agent": HEADERS["User-Agent"], "Accept": "application/json"})
    try:
        films = fetch_voyalcine_json(session, "/films?complex=showcase")
    except Exception as e:
        log(f"!! Showcase directo: no se pudo consultar Voyalcine: {e}")
        return []
    if not isinstance(films, list):
        return []
    tarifas = cargar_precios_showcase(session, debug=debug)

    cines_por_slug = {
        slug: {"cine": Cine(cadena="Showcase", nombre=nombre, slug=slug), "peliculas": {}}
        for slug, nombre in SHOWCASE_COMPLEJOS.values()
    }

    for film in films:
        if not isinstance(film, dict):
            continue
        film_id = film.get("id")
        if film_id is None:
            continue
        titulo = str(film.get("name") or f"Pelicula {film_id}")
        try:
            tree = fetch_voyalcine_json(session, f"/films/{film_id}/tree/showcase")
        except Exception as e:
            log(f"!! Showcase arbol {film_id}: {e}")
            continue
        url_pelicula = f"https://entradas.todoshowcase.com/showcase/pelicula?filmid={film_id}"
        imagen = poster_local_existente(titulo, url_pelicula)
        nombre_archivo = f"showcase-{film_id}.webp"
        ruta = os.path.join("public/posters", nombre_archivo)
        if not imagen and not os.path.exists(ruta):
            nombre_titulo = f"showcase-{slug_desde_texto(titulo)}.webp"
            ruta_titulo = os.path.join("public/posters", nombre_titulo)
            if os.path.exists(ruta_titulo):
                nombre_archivo, ruta = nombre_titulo, ruta_titulo
        if not imagen and os.path.exists(ruta):
            imagen = f"/posters/{nombre_archivo}"
        if not imagen and descargar_imagenes:
            try:
                imagen = descargar_imagen(
                    f"https://static.voyalcine.net/Uploads/i{film_id}_big.jpg",
                    session,
                    nombre=nombre_archivo,
                )
            except Exception:
                imagen = ""
        for dia_key, cines_dia in (tree.get("days") or {}).items():
            if not isinstance(cines_dia, list):
                continue
            for cine_api in cines_dia:
                if not isinstance(cine_api, dict):
                    continue
                cine_id = cine_api.get("id")
                info_cine = SHOWCASE_COMPLEJOS.get(cine_id)
                if not info_cine:
                    continue
                slug = info_cine[0]
                for fmt in cine_api.get("formats") or []:
                    show_id = fmt.get("showId")
                    fmt_desc = str(fmt.get("formatDescription") or "")
                    formato = formato_showcase_directo(fmt_desc)
                    for perf in fmt.get("performances") or []:
                        perf_id = perf.get("performanceId")
                        show_time = str(perf.get("showTime") or "")
                        es_trasnoche = show_time.startswith("N ")
                        horario = show_time[2:] if es_trasnoche else show_time
                        if not re.match(r"^\d{1,2}:\d{2}$", horario):
                            continue
                        h, m = horario.split(":")
                        horario = f"{int(h):02d}:{m}"
                        if es_trasnoche:
                            try:
                                fecha_mostrar = (
                                    datetime.fromisoformat(dia_key) + timedelta(days=1)
                                ).date().isoformat()
                            except ValueError:
                                continue
                        else:
                            fecha_mostrar = dia_key
                        if fecha_mostrar != fecha:
                            continue
                        payload = armar_payload_showcase(
                            film_id, cine_id, show_id, perf_id, dia_key
                        )
                        if not payload:
                            continue
                        clave_peli = str(film_id)
                        cache = cines_por_slug[slug]["peliculas"]
                        if clave_peli not in cache:
                            cache[clave_peli] = Pelicula(
                                titulo=titulo, url=url_pelicula, imagen=imagen
                            )
                        pelicula = cache[clave_peli]
                        clave_funcion = (horario, formato, payload.get("showcase"))
                        if any(
                            (f.horario, f.formato, f.showcase) == clave_funcion
                            for f in pelicula.funciones
                        ):
                            continue
                        precio_general, precio_jubilado, precio_menor = precio_showcase(
                            tarifas.get(slug, {}), slug, fmt_desc, fecha
                        )
                        pelicula.funciones.append(
                            Funcion(
                                horario=horario,
                                formato=formato,
                                precio_general=precio_general,
                                precio_jubilado=precio_jubilado,
                                precio_menor=precio_menor,
                                showcase=payload["showcase"],
                            )
                        )

    resultado = []
    for slug, _nombre in SHOWCASE_COMPLEJOS.values():
        data_cine = cines_por_slug[slug]
        peliculas = [p for p in data_cine["peliculas"].values() if p.funciones]
        if not peliculas:
            continue
        for pelicula in peliculas:
            pelicula.funciones.sort(key=lambda f: (f.horario, f.formato))
        peliculas.sort(key=lambda p: normalizar_texto(p.titulo))
        data_cine["cine"].peliculas = peliculas
        resultado.append(data_cine["cine"])
    if debug:
        total = sum(len(p.funciones) for c in resultado for p in c.peliculas)
        log(f"Showcase directo: {len(resultado)} cines, {total} funciones para {fecha}.", True, debug)
    return resultado


def normalizar_formato_showcase(formato: str) -> str:
    n = normalizar_texto(formato or "")
    return n.replace("subtitulado", "subtitulada")


def armar_payload_showcase(
    film_id,
    cinema_id,
    show_id,
    performance_id,
    fecha: str,
) -> dict:
    """Identificadores publicos de VoyAlCine para una funcion de Showcase
    (`funcion.showcase` en el JSON). El mapa de butacas de Showcase requiere
    sesion en su sitio, pero estos ids permiten enlazar la funcion exacta."""
    if film_id in (None, "") or cinema_id in (None, ""):
        return {}
    if show_id in (None, "") or performance_id in (None, ""):
        return {}
    if not fecha or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(fecha)):
        return {}
    payload = {
        "filmId": str(film_id),
        "performanceId": str(performance_id),
        "cinemaId": str(cinema_id),
        "showId": str(show_id),
        "date": str(fecha),
    }
    return {"showcase": json.dumps(payload, ensure_ascii=False)}


def fetch_voyalcine_json(session: requests.Session, path: str):
    resp = session.get(f"{VOYALCINE_API_URL}{path}", timeout=30)
    resp.raise_for_status()
    return resp.json()


def enriquecer_showcase_con_payload(
    cines: list,
    fecha: str,
    debug: bool = False,
) -> list:
    """Completa `funcion.showcase` para las funciones de Showcase cruzando
    la cartelera con la API publica de VoyAlCine (pelicula + complejo +
    formato + horario)."""
    session = requests.Session()
    session.headers.update({"User-Agent": HEADERS["User-Agent"], "Accept": "application/json"})
    try:
        films = fetch_voyalcine_json(session, "/films?complex=showcase")
    except Exception as e:
        log(f"!! no se pudo consultar VoyAlCine: {e}")
        return cines
    if not isinstance(films, list):
        return cines
    por_titulo = {
        normalizar_texto(str(f.get("name") or "")): f
        for f in films
        if isinstance(f, dict) and f.get("name")
    }
    arboles: dict = {}
    completadas = 0
    for cine in cines:
        if cine.cadena != "Showcase":
            continue
        for pelicula in cine.peliculas:
            tnorm = normalizar_texto(pelicula.titulo)
            film = por_titulo.get(tnorm)
            if film is None:
                alias = SHOWCASE_ALIAS_TITULOS.get(tnorm)
                if alias:
                    film = por_titulo.get(alias)
            if film is None:
                continue
            fid = film.get("id")
            if fid is None:
                continue
            if fid not in arboles:
                try:
                    arboles[fid] = fetch_voyalcine_json(
                        session, f"/films/{fid}/tree/showcase"
                    )
                except Exception as e:
                    log(f"!! no se pudo traer arbol VoyAlCine {fid}: {e}")
                    arboles[fid] = {}
            tree = arboles[fid] or {}
            day = (tree.get("days") or {}).get(fecha) or []
            for cine_api in day:
                cine_id = cine_api.get("id")
                if SHOWCASE_CINES_VOYALCINE.get(cine_id) != cine.slug:
                    continue
                for fmt in cine_api.get("formats") or []:
                    show_id = fmt.get("showId")
                    fmt_norm = normalizar_formato_showcase(str(fmt.get("formatDescription") or ""))
                    for perf in fmt.get("performances") or []:
                        show_time = str(perf.get("showTime") or "")
                        if show_time.startswith("N "):
                            continue
                        perf_id = perf.get("performanceId")
                        for funcion in pelicula.funciones:
                            if funcion.showcase:
                                continue
                            if funcion.horario != show_time:
                                continue
                            if normalizar_formato_showcase(funcion.formato) != fmt_norm:
                                continue
                            payload = armar_payload_showcase(
                                fid, cine_id, show_id, perf_id, fecha
                            )
                            if payload:
                                funcion.showcase = payload["showcase"]
                                completadas += 1
    if debug:
        log(f"Showcase: {completadas} funciones con payload.", True, debug)
    return cines


def cargar_meta_seed() -> dict:
    ruta = os.path.join(os.getcwd(), "src", "lib", "cines", "seed.ts")
    try:
        with open(ruta, "r", encoding="utf-8") as f:
            texto = f.read()
    except OSError:
        return {}
    meta = {}
    for bloque in re.finditer(r'\{\s*slug:\s*"([^"]+)"([\s\S]*?)\}', texto):
        slug = bloque.group(1)
        cuerpo = bloque.group(2)
        zona = re.search(r'zona:\s*"([^"]*)"', cuerpo)
        direccion = re.search(r'direccion:\s*"([^"]*)"', cuerpo)
        nombre = re.search(r'nombre:\s*"([^"]*)"', cuerpo)
        meta[slug] = {
            "zona": zona.group(1) if zona else "",
            "direccion": direccion.group(1) if direccion else "",
            "nombre": nombre.group(1) if nombre else "",
        }
    return meta


def aplicar_meta_seed(cines: list) -> list:
    meta = cargar_meta_seed()
    for cine in cines:
        datos = meta.get(cine.slug)
        if not datos:
            continue
        if not cine.zona:
            cine.zona = datos.get("zona", "")
        if not cine.direccion:
            cine.direccion = datos.get("direccion", "")
        if not cine.nombre:
            cine.nombre = datos.get("nombre", "")
    return cines


def escanear_directo(
    cadenas: tuple,
    fecha: str,
    debug: bool = False,
    descargar_imagenes: bool = False,
) -> list:
    """Ejecuta los scrapers directos de cada cadena como fuente principal."""
    scanners = (
        ("Cinemark Hoyts", escanear_cinemark_directo),
        ("Multiplex", escanear_multiplex_directo),
        ("Atlas Cines", escanear_atlas_directo),
        ("Cinépolis", escanear_cinepolis_directo),
        ("Showcase", escanear_showcase_directo),
    )
    resultado = []
    for cadena, scanner in scanners:
        if cadenas and not cadena_matchea(cadena, "", cadenas):
            continue
        try:
            cines = scanner(fecha, debug=debug, descargar_imagenes=descargar_imagenes)
            log(f"Directo {cadena}: {len(cines)} cines.", True, debug)
            resultado.extend(cines)
        except Exception as e:
            log(f"!! directo {cadena} falló: {e}")
    return aplicar_meta_seed(resultado)


def enriquecer_con_scrapers_directos(cines: list, fecha: str, debug: bool = False, descargar_imagenes: bool = False) -> list:
    scanners = (
        ("Cinemark", lambda: escanear_cinemark_directo(fecha, debug=debug, descargar_imagenes=descargar_imagenes)),
        ("Multiplex", lambda: escanear_multiplex_directo(fecha, debug=debug, descargar_imagenes=descargar_imagenes)),
        ("Atlas", lambda: escanear_atlas_directo(fecha, debug=debug, descargar_imagenes=descargar_imagenes)),
        ("Cinépolis", lambda: escanear_cinepolis_directo(fecha, debug=debug, descargar_imagenes=descargar_imagenes)),
    )
    for nombre, scanner in scanners:
        try:
            cines_extra = scanner()
        except Exception as e:
            log(f"!! no se pudo enriquecer con {nombre}: {e}")
            continue
        mergear_cines(cines, cines_extra, debug=debug)
    return cines


def armar_cines_desde_api(
    payload: dict,
    zonas_pedido: str,
    cadenas: tuple,
    session: requests.Session,
    fecha: Optional[str],
    descargar_imagenes: bool,
    debug: bool = False,
) -> list:
    cinemas = payload["cinemas"]
    movies = payload["movies"]
    zonas_disponibles = sorted({c.get("zone", "") for c in cinemas.values() if c.get("zone")})
    zonas = resolver_zonas_pedidas(zonas_pedido, zonas_disponibles)
    zonas_set = set(zonas)

    cines_por_id = {}
    peliculas_por_cine = {}
    imagen_por_movie_id = {}
    precios_por_cine = {}

    for cinema_id, cinema in cinemas.items():
        slug = cinema.get("slug", "")
        cadena = nombre_cadena_api(cinema.get("chain", ""), slug)
        if cinema.get("zone") not in zonas_set:
            continue
        if not cadena_matchea(cadena, slug, cadenas):
            continue

        cines_por_id[cinema_id] = Cine(
            cadena=cadena,
            nombre=cinema.get("name") or slug.replace("-", " ").title(),
            slug=slug,
            zona=cinema.get("zone", ""),
            direccion=cinema.get("address", ""),
        )
        peliculas_por_cine[cinema_id] = {}

    for showtime in sorted(payload["showtimes"], key=lambda s: (s.get("cinemaId"), s.get("movieId"), s.get("time", ""))):
        cinema_id = showtime.get("cinemaId")
        movie_id = showtime.get("movieId")
        if cinema_id not in cines_por_id or movie_id not in movies:
            continue

        movie = movies[movie_id]
        peliculas = peliculas_por_cine[cinema_id]
        if movie_id not in peliculas:
            if movie_id not in imagen_por_movie_id:
                imagen_por_movie_id[movie_id] = descargar_poster_pelicula(
                    movie,
                    session,
                    descargar_imagenes,
                )
            peliculas[movie_id] = Pelicula(
                titulo=movie.get("title") or "Sin título",
                url=f"{BASE_URL}/pelicula/{movie.get('slug')}" if movie.get("slug") else "",
                imagen=imagen_por_movie_id[movie_id],
            )

        formato = formato_api(showtime)
        precio_general = precio_desde_centavos(showtime.get("priceCents"))
        precio_jubilado = None
        precio_menor = None
        if precio_general is None:
            if cinema_id not in precios_por_cine:
                precios_por_cine[cinema_id] = extraer_precios_cine(
                    cines_por_id[cinema_id].slug,
                    session,
                    fecha,
                    debug=debug,
                )
            precio_general, precio_jubilado, precio_menor = precio_para_formato(
                precios_por_cine[cinema_id],
                formato,
            )

        identificadores: dict = {}
        if cines_por_id[cinema_id].cadena == "Multiplex":
            df = extraer_df_booking(showtime.get("bookingUrl") or "")
            if df:
                identificadores["df"] = df

        peliculas[movie_id].url = elegir_url_pelicula(
            cines_por_id[cinema_id].cadena,
            peliculas[movie_id].url,
            showtime.get("bookingUrl"),
        )

        peliculas[movie_id].funciones.append(
            Funcion(
                horario=showtime.get("time", ""),
                formato=formato,
                precio_general=precio_general,
                precio_jubilado=precio_jubilado,
                precio_menor=precio_menor,
                **identificadores,
            )
        )

    resultado = []
    for cinema_id, cine in cines_por_id.items():
        cine.peliculas = [
            pelicula
            for pelicula in peliculas_por_cine[cinema_id].values()
            if pelicula.funciones
        ]
        resultado.append(cine)

    log(f"Encontrados {len(resultado)} cines con datos API.", True, debug)
    return resultado


def parsear_cine(slug: str, session: requests.Session, fecha: Optional[str], debug: bool = False, descargar_imagenes: bool = False):
    """Trae /cine/{slug} y devuelve (nombre_real, [Pelicula, ...])."""
    url = f"{BASE_URL}/cine/{slug}"
    if fecha:
        url += f"?date={fecha}"

    soup = get_soup(url, session, debug=debug)

    h1 = soup.find("h1")
    nombre_real = h1.get_text(strip=True) if h1 else slug

    # Next.js streamea la cartelera a un slot #S:0 hermano de <main>, no adentro.
    root = soup.find(id="S:0") or soup.find("main") or soup
    if not root.select('a[href^="/pelicula/"]'):
        root = soup

    peliculas_por_titulo = {}
    orden_titulos = []
    current_titulo = None
    current_formato = None
    current_precio_general = None
    current_precio_jubilado = None
    current_precio_menor = None

    for el in root.descendants:
        nombre_tag = getattr(el, "name", None)
        if nombre_tag is None:
            continue

        # Título de película: <a href="/pelicula/...">
        if nombre_tag == "a" and el.get("href", "").startswith("/pelicula/"):
            titulo = el.get_text(strip=True)
            if titulo and not TIME_RE.match(titulo):
                current_titulo = titulo
                current_formato = None
                current_precio_general = None
                current_precio_jubilado = None
                current_precio_menor = None
                if titulo not in peliculas_por_titulo:
                    href = el["href"]
                    url_pelicula = href if href.startswith("http") else BASE_URL + href
                    pelicula = Pelicula(titulo=titulo, url=url_pelicula)
                    
                    # Intentar obtener la imagen de la página de la película
                    if descargar_imagenes:
                        try:
                            peli_soup = get_soup(url_pelicula, session, timeout=10)
                            img_tag = peli_soup.find("img", alt=lambda x: x and titulo.lower() in x.lower())
                            if img_tag and img_tag.get("src"):
                                img_url = img_tag["src"]
                                if not img_url.startswith("http"):
                                    img_url = urljoin(BASE_URL, img_url)
                                pelicula.imagen = descargar_imagen(img_url, session)
                        except Exception as e:
                            log(f"    !! error al obtener imagen de {titulo}: {e}", True, debug)
                    
                    peliculas_por_titulo[titulo] = pelicula
                    orden_titulos.append(titulo)
            continue

        # Horario: cualquier <a> cuyo texto sea HH:MM
        if nombre_tag == "a":
            txt = el.get_text(strip=True)
            if TIME_RE.match(txt) and current_titulo is not None:
                peliculas_por_titulo[current_titulo].funciones.append(
                    Funcion(
                        horario=txt,
                        formato=current_formato or "2D",
                        precio_general=current_precio_general,
                        precio_jubilado=current_precio_jubilado,
                        precio_menor=current_precio_menor,
                    )
                )
            continue

        # Precio: bloque tipo "$24.000Jub. $17.000Men. $17.000", pegado
        # justo antes de los horarios de cada formato. Exigimos que empiece
        # con "$" y contenga "Jub"/"Men" para no matchear los fragmentos
        # sueltos ("$17.000" solo, o "Jub. $17.000" solo) que aparecen al
        # recorrer los hijos del mismo bloque.
        if current_titulo is not None:
            txt = el.get_text(strip=True)
            if txt.startswith("$") and ("Jub" in txt or "Men" in txt) and len(txt) < 80:
                m = PRICE_RE.match(txt)
                if m:
                    current_precio_general = parsear_precio(m.group(1))
                    current_precio_jubilado = parsear_precio(m.group(2))
                    current_precio_menor = parsear_precio(m.group(3))
                continue

        # Etiqueta de formato: texto corto tipo "2D Subtitulada"
        if current_titulo is not None:
            txt = el.get_text(strip=True)
            if txt and len(txt) < 40 and FORMAT_RE.search(txt):
                current_formato = txt

    peliculas = [peliculas_por_titulo[t] for t in orden_titulos if peliculas_por_titulo[t].funciones]

    if debug and not peliculas:
        log(f"  [debug] no se encontraron funciones parseables en {url}", True, debug)

    return nombre_real, peliculas


def escanear(
    zonas_pedido: str,
    cadenas: tuple,
    fecha: Optional[str],
    delay: float,
    debug: bool = False,
    descargar_imagenes: bool = False,
) -> list:
    session = requests.Session()
    if not fecha:
        fecha = fecha_argentina_hoy()

    log(f"Buscando funciones en cartelera.ar para {fecha} ...")
    payload = fetch_showtimes_api(session, fecha, delay, debug=debug)
    log(f"Encontradas {len(payload['showtimes'])} funciones.\n")
    return armar_cines_desde_api(
        payload,
        zonas_pedido,
        cadenas,
        session,
        fecha,
        descargar_imagenes,
        debug=debug,
    )


def cartelera_tiene_datos(cines: list) -> bool:
    """Indica si la corrida encontró al menos una función para la fecha."""
    return any(bool(getattr(cine, "peliculas", None)) for cine in cines)


def limpiar_json(valor):
    """Quita claves nulas para achicar los JSON de cartelera."""
    if isinstance(valor, dict):
        return {clave: limpiar_json(v) for clave, v in valor.items() if v is not None}
    if isinstance(valor, list):
        return [limpiar_json(v) for v in valor]
    return valor


def exportar_json(cines: list, path: str):
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    data = limpiar_json([asdict(c) for c in cines])
    for cine in data:
        for pelicula in cine["peliculas"]:
            if not pelicula.get("imagen"):
                pelicula["imagen"] = poster_local_existente(
                    pelicula.get("titulo", ""),
                    pelicula.get("url", ""),
                )
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))


def precio_a_dict(precio: tuple, formato: str) -> dict:
    return {
        "formato": formato,
        "precio_general": precio[0],
        "precio_jubilado": precio[1],
        "precio_menor": precio[2],
    }


def agregar_precio_tarifario(tarifario: dict, formato: str, precio: tuple):
    clave = clave_formato_precio(formato)
    actual = tarifario.get(clave)
    if all(valor is None for valor in precio):
        return
    if actual is None:
        tarifario[clave] = precio_a_dict(precio, formato)
        return
    if precio[0] is None:
        return
    if actual["precio_general"] is None or precio[0] > actual["precio_general"]:
        tarifario[clave] = precio_a_dict(precio, formato)
        return
    if precio[0] == actual["precio_general"]:
        # Mismo precio general: completar categorias que otra funcion del
        # mismo formato si publica, sin pisar valores ya encontrados.
        for campo, valor in zip(
            ("precio_jubilado", "precio_menor"),
            (precio[1], precio[2]),
        ):
            if actual.get(campo) is None and valor is not None:
                actual[campo] = valor


def recolectar_precios(cines: list) -> dict:
    precios = {}
    for cine in cines:
        if cine.slug not in precios:
            precios[cine.slug] = {
                "cadena": cine.cadena,
                "nombre": cine.nombre,
                "formatos": {},
            }
        formatos = precios[cine.slug]["formatos"]
        for pelicula in cine.peliculas:
            for funcion in pelicula.funciones:
                agregar_precio_tarifario(
                    formatos,
                    funcion.formato,
                    (
                        funcion.precio_general,
                        funcion.precio_jubilado,
                        funcion.precio_menor,
                    ),
                )
    return {
        slug: {
            **cine,
            "formatos": dict(sorted(cine["formatos"].items())),
        }
        for slug, cine in sorted(precios.items())
        if cine["formatos"]
    }


def cargar_json_existente(path: str) -> dict:
    if not os.path.exists(path):
        return {}
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except (OSError, json.JSONDecodeError):
        return {}


def fusionar_precios(generados: dict, existentes: dict) -> dict:
    promociones = existentes.get("promociones")
    if promociones is None:
        promociones = [
            {
                "id": "ejemplo-2x1-miercoles",
                "nombre": "2x1 miércoles",
                "activa": False,
                "dias": [3],
                "cadenas": ["Cinemark Hoyts"],
                "formatos": ["*"],
                "tipo": "2x1",
            }
        ]
    resultado = {
        "version": 1,
        "actualizado": datetime.now(ZoneInfo("America/Argentina/Buenos_Aires")).isoformat(
            timespec="seconds"
        ),
        "cines": {},
        "promociones": promociones,
    }
    # Lo generado en esta corrida (fuentes directas) pisa lo viejo.
    for slug, cine in generados.items():
        resultado["cines"][slug] = {
            **cine,
            "formatos": {clave: dict(precio) for clave, precio in (cine.get("formatos") or {}).items()},
        }
    # Del archivo anterior sólo se conservan cines/formatos que ya no vinieron.
    for slug, cine_existente in existentes.get("cines", {}).items():
        if slug not in resultado["cines"]:
            resultado["cines"][slug] = {
                "cadena": cine_existente.get("cadena", ""),
                "nombre": cine_existente.get("nombre", slug),
                "formatos": {
                    clave: dict(precio)
                    for clave, precio in (cine_existente.get("formatos") or {}).items()
                },
            }
            continue
        formatos = resultado["cines"][slug]["formatos"]
        for clave, precio_existente in (cine_existente.get("formatos") or {}).items():
            # En formatos presentes en la corrida manda lo nuevo (incluidos los
            # campos nulos: la cadena no publica esa categoria).
            if clave not in formatos:
                formatos[clave] = dict(precio_existente)
    # Descartar formatos sin ningun precio (restos de corridas viejas).
    for cine in resultado["cines"].values():
        cine["formatos"] = {
            clave: precio
            for clave, precio in (cine.get("formatos") or {}).items()
            if any(
                precio.get(campo) is not None
                for campo in ("precio_general", "precio_jubilado", "precio_menor")
            )
        }
    resultado["cines"] = dict(
        sorted(
            (slug, cine)
            for slug, cine in resultado["cines"].items()
            if cine["formatos"]
        )
    )
    return resultado


def exportar_precios_json(cines: list, path: str):
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    existentes = cargar_json_existente(path)
    data = fusionar_precios(recolectar_precios(cines), existentes)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)


def exportar_meta_json(fechas: list, path: str):
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    data = {
        "actualizado": datetime.now(ZoneInfo("America/Argentina/Buenos_Aires")).isoformat(
            timespec="seconds"
        ),
        "fechas": fechas,
    }
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)


def fecha_argentina_hoy() -> str:
    return datetime.now(ZoneInfo("America/Argentina/Buenos_Aires")).date().isoformat()


def descubrir_cantidad_dias_disponibles(session: requests.Session, debug: bool = False) -> int:
    """Lee del frontend de cartelera.ar cuántos días muestra el selector."""
    try:
        resp = get_con_reintentos(
            session,
            f"{BASE_URL}/cines",
            headers=HEADERS,
            timeout=20,
            debug=debug,
            contexto="cartelera.ar /cines (fechas)",
        )
        scripts = sorted(set(re.findall(r'src="([^"]+\.js)"', resp.text)))
        for src in scripts:
            url = src if src.startswith("http") else urljoin(BASE_URL, src)
            js = get_con_reintentos(
                session,
                url,
                headers=HEADERS,
                timeout=20,
                debug=debug,
                contexto="cartelera.ar js",
            ).text
            match = re.search(r"getNextDays\)\((\d+)\)", js) or re.search(
                r"getNextDays\((\d+)\)",
                js,
            )
            if match:
                cantidad = int(match.group(1))
                log(f"Fechas disponibles detectadas en cartelera.ar: {cantidad}", True, debug)
                return cantidad
    except Exception as e:
        log(f"  [debug] no se pudo detectar la cantidad de fechas: {e}", True, debug)
    return 7


def fechas_disponibles_cartelera(
    session: requests.Session,
    dias: Optional[int],
    fecha_inicio: Optional[str],
    debug: bool = False,
) -> list:
    """
    Devuelve las fechas que publica cartelera.ar en su selector.
    Si --dias no se pasa, detecta la cantidad desde el frontend del sitio.
    """
    inicio = fecha_inicio or fecha_argentina_hoy()
    cantidad = dias if dias is not None else descubrir_cantidad_dias_disponibles(session, debug)
    return [
        (datetime.fromisoformat(inicio) + timedelta(days=i)).date().isoformat()
        for i in range(max(cantidad, 1))
    ]


def filtrar_funciones_pasadas(cines: list, fecha: Optional[str]):
    """Quita funciones vencidas y películas que se quedaron sin funciones futuras."""
    fecha_objetivo = fecha or fecha_argentina_hoy()
    hoy = fecha_argentina_hoy()
    if fecha_objetivo > hoy:
        return

    ahora = datetime.now(ZoneInfo("America/Argentina/Buenos_Aires")).strftime("%H:%M")
    for cine in cines:
        peliculas_vigentes = []
        for peli in cine.peliculas:
            if fecha_objetivo < hoy:
                peli.funciones = []
            elif fecha_objetivo == hoy:
                peli.funciones = [f for f in peli.funciones if f.horario >= ahora]
            if peli.funciones:
                peliculas_vigentes.append(peli)
        cine.peliculas = peliculas_vigentes


def limpiar_posters_no_usados(cines: list, output_dir: str = "public/posters"):
    """Borra posters locales que ya no están referenciados por la cartelera vigente."""
    if not os.path.isdir(output_dir):
        return

    usados = set()
    for cine in cines:
        for peli in cine.peliculas:
            imagen = getattr(peli, "imagen", "") or ""
            if imagen.startswith("/posters/"):
                usados.add(os.path.basename(imagen))

    for filename in os.listdir(output_dir):
        path = os.path.join(output_dir, filename)
        if os.path.isfile(path) and filename not in usados:
            os.remove(path)


def limpiar_archivos_vencidos(directorio: str, extension: str):
    """Borra archivos YYYY-MM-DD.ext anteriores a hoy en Argentina."""
    if not os.path.isdir(directorio):
        return

    hoy = fecha_argentina_hoy()
    patron = re.compile(rf"^(\d{{4}}-\d{{2}}-\d{{2}})\.{re.escape(extension)}$")
    for filename in os.listdir(directorio):
        match = patron.match(filename)
        if match and match.group(1) < hoy:
            os.remove(os.path.join(directorio, filename))


def exportar_csv(cines: list, path: str):
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    with open(path, "w", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        writer.writerow(
            [
                "zona", "cadena", "cine", "direccion", "pelicula", "formato",
                "horario", "precio_general", "precio_jubilado", "precio_menor",
                "url_pelicula",
            ]
        )
        for cine in cines:
            for peli in cine.peliculas:
                for func in peli.funciones:
                    writer.writerow(
                        [
                            cine.zona,
                            cine.cadena,
                            cine.nombre,
                            cine.direccion,
                            peli.titulo,
                            func.formato,
                            func.horario,
                            "",
                            "",
                            "",
                            peli.url,
                        ]
                    )


def imprimir_resumen(cines: list):
    total_funciones = sum(len(p.funciones) for c in cines for p in c.peliculas)
    print(f"\n=== Resumen: {len(cines)} cines, {total_funciones} funciones ===\n")
    zona_actual = None
    for cine in cines:
        if not cine.peliculas:
            continue
        if cine.zona != zona_actual:
            zona_actual = cine.zona
            print(f"## {zona_actual}")
        print(f"### {cine.cadena} — {cine.nombre}")
        if cine.direccion:
            print(f"    {cine.direccion}")
        for peli in cine.peliculas:
            horarios = ", ".join(f"{f.horario} ({f.formato})" for f in peli.funciones)
            print(f"  - {peli.titulo}: {horarios}")
            precios = {
                (f.formato, f.precio_general, f.precio_jubilado, f.precio_menor)
                for f in peli.funciones
                if f.precio_general is not None
            }
            for formato, general, jubilado, menor in sorted(precios):
                extra = []
                if jubilado is not None:
                    extra.append(f"Jub. ${jubilado:,}".replace(",", "."))
                if menor is not None:
                    extra.append(f"Men. ${menor:,}".replace(",", "."))
                extra_str = f" ({', '.join(extra)})" if extra else ""
                print(f"      {formato}: ${general:,}".replace(",", ".") + extra_str)
        print()


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")

    parser = argparse.ArgumentParser(
        description=(
            "Escanea horarios de cine en CABA y GBA (todas las cadenas) "
            "usando las zonas de cartelera.ar."
        )
    )
    parser.add_argument(
        "--zonas",
        default="caba,gba",
        help=(
            "Zonas a incluir, separadas por coma. "
            "Default: caba,gba (CABA + GBA Norte/Sur/Oeste). "
            "Valores: caba, gba, gba norte, gba sur, gba oeste, amba, todas, "
            "o el nombre publicado (Córdoba, Rosario, ...)."
        ),
    )
    parser.add_argument(
        "--cadenas",
        default="",
        help=(
            "Filtro opcional de cadenas, separadas por coma "
            "(ej. cinemark,atlas,cinepolis). Default: todas."
        ),
    )
    parser.add_argument("--fecha", default=None, help="Fecha inicial en formato YYYY-MM-DD (default: hoy).")
    parser.add_argument(
        "--dias",
        type=int,
        default=None,
        help=(
            "Cantidad de días consecutivos a escanear. "
            "Default: todas las fechas disponibles en cartelera.ar."
        ),
    )
    parser.add_argument("--json-dir", default="public/cartelera", help="Directorio de JSON por día.")
    parser.add_argument("--csv-dir", default="cartelera-csv", help="Directorio de CSV por día.")
    parser.add_argument("--precios", default="public/cartelera/precios.json", help="Archivo JSON único de precios.")
    parser.add_argument("--meta", default=None, help="Archivo JSON de metadatos (default: <json-dir>/meta.json).")
    parser.add_argument("--json", default=None, help="Archivo JSON de salida para un solo día.")
    parser.add_argument("--csv", default=None, help="Archivo CSV de salida para un solo día.")
    parser.add_argument("--delay", type=float, default=1.0, help="Segundos entre pedidos (default 1.0).")
    parser.add_argument("--debug", action="store_true", help="Mostrar info extra de diagnóstico.")
    parser.add_argument(
        "--no-descargar-imagenes",
        dest="descargar_imagenes",
        action="store_false",
        help="Desactivar la descarga de imágenes (por defecto SÍ se descargan).",
    )
    parser.add_argument(
        "--sin-extras",
        dest="usar_extras",
        action="store_false",
        help="No enriquecer Cinemark/Multiplex con los scrapers directos.",
    )
    parser.set_defaults(descargar_imagenes=True, usar_extras=True)
    args = parser.parse_args()

    cadenas = tuple(c.strip().lower() for c in args.cadenas.split(",") if c.strip())

    session_fechas = requests.Session()
    fechas = fechas_disponibles_cartelera(session_fechas, args.dias, args.fecha, args.debug)
    log(f"Fechas a escanear: {', '.join(fechas)}")

    resultados = []
    fechas_exportadas = []
    hoy = fecha_argentina_hoy()
    for fecha in fechas:
        json_path = args.json if args.json and len(fechas) == 1 else os.path.join(args.json_dir, f"{fecha}.json")
        csv_path = args.csv if args.csv and len(fechas) == 1 else os.path.join(args.csv_dir, f"{fecha}.csv")

        log(f"\n=== Escaneando fecha {fecha} ===")
        cines_directos = []
        if args.usar_extras:
            cines_directos = escanear_directo(
                cadenas,
                fecha,
                debug=args.debug,
                descargar_imagenes=args.descargar_imagenes,
            )
        try:
            cines_cartelera = escanear(
                args.zonas,
                cadenas,
                fecha,
                args.delay,
                debug=args.debug,
                descargar_imagenes=args.descargar_imagenes,
            )
        except Exception as e:
            log(f"!! cartelera.ar falló para {fecha}: {e}")
            cines_cartelera = []
        if args.usar_extras:
            cines = fusionar_cartelera_como_fallback(
                cines_directos, cines_cartelera, debug=args.debug
            )
            cines = enriquecer_atlas_con_df(cines, fecha, debug=args.debug)
            cines = enriquecer_showcase_con_payload(cines, fecha, debug=args.debug)
            if not cadenas:
                cines = preservar_cadenas_sin_datos(cines, json_path, debug=args.debug)
            cines = aplicar_meta_seed(cines)
        else:
            cines = cines_cartelera
        cines = completar_precios_desde_tarifario(cines, args.precios)
        cines = preservar_imagenes_previas(cines, json_path)
        filtrar_funciones_pasadas(cines, fecha)
        # Una fecha futura sin datos (por ejemplo, el séptimo día cuando
        # cartelera.ar está caído y las cadenas todavía no publicaron) no se
        # guarda ni se anuncia en meta.json. El día actual sí puede quedar
        # vacío si ya pasaron todas sus funciones.
        if fecha > hoy and not cartelera_tiene_datos(cines):
            log(f"Sin datos para {fecha}; no se guarda JSON/CSV.")
            continue
        exportar_json(cines, json_path)
        exportar_csv(cines, csv_path)
        resultados.extend(cines)
        fechas_exportadas.append(fecha)
        print(f"Guardado: {json_path} y {csv_path}")

    exportar_precios_json(resultados, args.precios)
    print(f"Guardado: {args.precios}")
    meta_path = args.meta or os.path.join(args.json_dir, "meta.json")
    exportar_meta_json(fechas_exportadas, meta_path)
    print(f"Guardado: {meta_path}")

    limpiar_archivos_vencidos(args.json_dir, "json")
    limpiar_archivos_vencidos(args.csv_dir, "csv")

    if args.descargar_imagenes:
        limpiar_posters_no_usados(resultados)
    imprimir_resumen(resultados)


if __name__ == "__main__":
    main()
