import { esCineCinemark } from "./cinemark";
import { esCineCinepolis, parseDatosFuncionCinepolis } from "./cinepolis";
import {
  parseDatosFuncionShowcase,
  type DatosFuncionShowcase,
} from "./showcase";

export const CARRITO_MULTIPLEX_URL = "https://multiplex.com.ar/carrito";
export const CARRITO_ATLAS_URL = "https://www.atlascines.com/carrito";
export const ENTRADAS_SHOWCASE_URL = "https://entradas.todoshowcase.com/showcase/pelicula";
export const CINEPOLIS_ENTRADAS_URL = "https://cinepolis.com/ar/asientos";
export const CINEMARK_PELICULA_URL = "https://www.cinemark.com.ar/pelicula";

export type FuncionParaCompra = {
  formato?: string;
  df?: string | null;
  cinemark?: string | null;
  cinepolis?: string | null;
  showcase?: string | null;
};

export type ContextoCompra = {
  fecha?: string;
  peliculaUrl?: string;
};

/**
 * URL del botón "Comprar entradas" para una función. Cada cadena enlaza a la
 * función exacta cuando su sitio lo permite:
 * - Multiplex / Atlas: carrito con `df`.
 * - Showcase: VoyAlCine con film/perf/cinema/show/date.
 * - Cinépolis: mapa de butacas con cinema/movie/session.
 * - Cinemark: ficha de la película con fecha, formato e idioma preseleccionados
 *   (su sitio no expone la sesión exacta en la URL).
 * Si faltan identificadores, se usa el sitio del cine.
 */
export function compraUrlParaFuncion(
  cadena: string,
  funcion: FuncionParaCompra,
  sitioWeb: string,
  contexto: ContextoCompra = {},
): string {
  const df = funcion.df ?? "";
  if (df !== "") {
    if (cadena === "Multiplex") return `${CARRITO_MULTIPLEX_URL}?df=${df}`;
    if (cadena === "Atlas Cines") return `${CARRITO_ATLAS_URL}?df=${df}`;
  }

  const showcase = parseDatosFuncionShowcase(funcion.showcase);
  if (showcase) return urlCompraShowcase(showcase);

  if (esCineCinepolis(cadena)) {
    const datos = parseDatosFuncionCinepolis(funcion.cinepolis);
    if (datos) {
      const movieId = datos.movieId ?? parametroDeUrl(contexto.peliculaUrl, "movie");
      const cinemaId = datos.cinemaId ?? parametroDeUrl(sitioWeb, "cinema");
      if (movieId && cinemaId) {
        return urlCompraCinepolis({ ...datos, movieId, cinemaId });
      }
    }
  }

  if (esCineCinemark(cadena)) {
    const url = urlCompraCinemark(funcion.formato, contexto);
    if (url) return url;
  }

  return sitioWeb;
}

/** URL del flujo de compra de Showcase (VoyAlCine) para una función exacta. */
export function urlCompraShowcase(datos: DatosFuncionShowcase): string {
  const params = new URLSearchParams({
    filmid: datos.filmId,
    perf: datos.performanceId,
    cinema: datos.cinemaId,
    date: datos.date,
    show: datos.showId,
  });
  return `${ENTRADAS_SHOWCASE_URL}?${params.toString()}`;
}

/** URL del mapa de butacas de Cinépolis para una función exacta. */
export function urlCompraCinepolis(datos: {
  sessionId: string;
  movieId: string;
  cinemaId: string;
}): string {
  const params = new URLSearchParams({
    cinema: datos.cinemaId,
    movie: datos.movieId,
    session: datos.sessionId,
  });
  return `${CINEPOLIS_ENTRADAS_URL}?${params.toString()}`;
}

/**
 * Enlace a la ficha de Cinemark con los filtros de fecha, formato e idioma de
 * la función. El sitio de Cinemark no permite preseleccionar la sesión por URL,
 * pero este enlace evita que la persona tenga que buscar película, día y
 * formato manualmente.
 */
export function urlCompraCinemark(
  formato: string | undefined,
  contexto: ContextoCompra,
): string | null {
  const slug = extraerSlugPeliculaCinemark(contexto.peliculaUrl);
  if (!slug) return null;
  const params = new URLSearchParams();
  if (contexto.fecha && /^\d{4}-\d{2}-\d{2}$/.test(contexto.fecha)) {
    params.set("date", contexto.fecha);
  }
  const { format, language } = separarFormatoIdiomaCinemark(formato ?? "");
  if (format) params.set("format", format);
  if (language) params.set("language", language);
  const query = params.toString();
  return `${CINEMARK_PELICULA_URL}/${encodeURIComponent(slug)}${query ? `?${query}` : ""}`;
}

function extraerSlugPeliculaCinemark(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.hostname !== "cinemark.com.ar" && !parsed.hostname.endsWith(".cinemark.com.ar")) {
      return null;
    }
    const match = parsed.pathname.match(/\/peliculas?\/([^/?#]+)/i);
    return match ? decodeURIComponent(match[1]) : null;
  } catch {
    return null;
  }
}

function separarFormatoIdiomaCinemark(formato: string): {
  format: string;
  language?: string;
} {
  const texto = formato.trim();
  const esSubtitulada = /\bsubtitulad[ao]\b/i.test(texto);
  const esDoblada = /\bdoblad[ao]\b/i.test(texto);
  const format = texto.replace(/\s+(doblad[ao]|subtitulad[ao])\s*$/i, "").trim();
  return {
    format,
    language: esSubtitulada ? "SUBTITULADA" : esDoblada ? "CASTELLANO" : undefined,
  };
}

function parametroDeUrl(url: string | undefined, nombre: string): string | undefined {
  if (!url) return undefined;
  try {
    const valor = new URL(url).searchParams.get(nombre)?.trim();
    return valor || undefined;
  } catch {
    return undefined;
  }
}

const MULTIPLEX_HOSTS_PERMITIDOS = new Set([
  "multiplex.com.ar",
  "www.multiplex.com.ar",
  "cinemultiplex.com.ar",
  "www.cinemultiplex.com.ar",
]);

/**
 * Sólo se permite que el servidor descargue páginas de Multiplex (el fallback
 * de butacas extrae el `df` de la página de la película). Evita SSRF desde
 * una `peliculaUrl` arbitraria enviada por el cliente.
 */
export function esUrlMultiplexPermitida(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && MULTIPLEX_HOSTS_PERMITIDOS.has(parsed.hostname);
  } catch {
    return false;
  }
}
