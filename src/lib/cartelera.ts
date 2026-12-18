import type { Cine, CineSeed, Funcion, Pelicula } from "./cines/types";
import { isUpcomingFuncion, normalizeText, nowMinutesAR, parseHorarioMinutes } from "./utils";

export type CineConPeliculas = Cine | CineSeed;

export type Showtime = {
  cine: CineConPeliculas;
  funcion: Funcion;
  pelicula: Pelicula;
};

export type MovieSearchResult = {
  movieKey: string;
  movieTitle: string;
  movieImage?: string;
  cineSlug: string;
  cine: CineConPeliculas;
};

export type CineSearchResult = {
  cine: CineConPeliculas;
};

export type FiltrosFunciones = {
  cadena: string;
  idioma: "todos" | "sub" | "dob";
  formato: string;
  orden: "hora" | "precio" | "cine";
};

export const FILTROS_FUNCIONES_DEFAULT: FiltrosFunciones = {
  cadena: "",
  idioma: "todos",
  formato: "",
  orden: "hora",
};

/** Clave canónica de una película: título normalizado. */
export function movieKey(titulo: string): string {
  return normalizeText(titulo);
}

type VarianteTitulo = {
  funciones: number;
  imagen?: string;
  orden: number;
};

/**
 * Para cada título normalizado elige el título canónico (la variante con más
 * funciones) y la primera imagen disponible. Así "Duna: Parte Tres" y
 * "DUNA: PARTE TRES" se tratan como la misma película.
 */
function mapaTitulosCanonicos(cines: CineConPeliculas[]) {
  const porClave = new Map<string, Map<string, VarianteTitulo>>();
  let orden = 0;
  for (const cine of cines) {
    if (!("peliculas" in cine)) continue;
    for (const pelicula of cine.peliculas) {
      const clave = movieKey(pelicula.titulo);
      if (!clave) continue;
      let variantes = porClave.get(clave);
      if (!variantes) {
        variantes = new Map();
        porClave.set(clave, variantes);
      }
      let variante = variantes.get(pelicula.titulo);
      if (!variante) {
        variante = { funciones: 0, imagen: pelicula.imagen, orden: orden++ };
        variantes.set(pelicula.titulo, variante);
      }
      variante.funciones += pelicula.funciones.length;
      if (!variante.imagen && pelicula.imagen) variante.imagen = pelicula.imagen;
    }
  }

  const resultado = new Map<string, { titulo: string; imagen?: string }>();
  for (const [clave, variantes] of porClave) {
    let mejor: [string, VarianteTitulo] | null = null;
    for (const entrada of variantes) {
      const [, variante] = entrada;
      if (
        !mejor ||
        variante.funciones > mejor[1].funciones ||
        (variante.funciones === mejor[1].funciones && variante.orden < mejor[1].orden)
      ) {
        mejor = entrada;
      }
    }
    if (mejor) resultado.set(clave, { titulo: mejor[0], imagen: mejor[1].imagen });
  }
  return resultado;
}

export function buscarPeliculas(cines: CineConPeliculas[], raw: string): MovieSearchResult[] {
  const q = normalizeText(raw.trim());
  if (!q) return [];
  const canonicos = mapaTitulosCanonicos(cines);
  const vistos = new Set<string>();
  const resultados: MovieSearchResult[] = [];

  for (const cine of cines) {
    if (!("peliculas" in cine)) continue;
    for (const pelicula of cine.peliculas) {
      const clave = movieKey(pelicula.titulo);
      if (!clave || vistos.has(clave)) continue;
      const canonico = canonicos.get(clave);
      const titulo = canonico?.titulo ?? pelicula.titulo;
      if (!clave.includes(q) && !normalizeText(titulo).includes(q)) continue;
      vistos.add(clave);
      resultados.push({
        movieKey: clave,
        movieTitle: titulo,
        movieImage: canonico?.imagen ?? pelicula.imagen,
        cineSlug: cine.slug,
        cine,
      });
    }
  }
  return resultados;
}

export function buscarCines(cines: CineConPeliculas[], raw: string): CineSearchResult[] {
  const q = normalizeText(raw.trim());
  if (!q) return [];
  return cines
    .filter((cine) =>
      normalizeText(`${cine.nombre} ${cine.cadena} ${cine.zona} ${cine.direccion}`).includes(q),
    )
    .map((cine) => ({ cine }));
}

export type ResumenPelicula = {
  movieTitle: string;
  movieImage?: string;
  showtimes: Showtime[];
  cineCount: number;
};

/**
 * Reúne todas las funciones futuras de una película (comparando por título
 * normalizado) entre todos los cines, ordenadas por horario.
 */
export function obtenerShowtimes(
  cines: CineConPeliculas[],
  key: string,
  date: string,
  now: Date = new Date(),
): ResumenPelicula {
  const showtimes: Showtime[] = [];
  const canonicos = mapaTitulosCanonicos(cines);
  const canonico = canonicos.get(key);
  let movieImage = canonico?.imagen;

  for (const cine of cines) {
    if (!("peliculas" in cine)) continue;
    for (const pelicula of cine.peliculas) {
      if (movieKey(pelicula.titulo) !== key) continue;
      if (!movieImage && pelicula.imagen) movieImage = pelicula.imagen;
      for (const funcion of pelicula.funciones) {
        if (isUpcomingFuncion(funcion.horario, date, now)) {
          showtimes.push({ cine, funcion, pelicula });
        }
      }
    }
  }

  showtimes.sort((a, b) => {
    const ma = parseHorarioMinutes(a.funcion.horario) ?? Number.MAX_SAFE_INTEGER;
    const mb = parseHorarioMinutes(b.funcion.horario) ?? Number.MAX_SAFE_INTEGER;
    if (ma !== mb) return ma - mb;
    return a.cine.nombre.localeCompare(b.cine.nombre, "es");
  });

  return {
    movieTitle: canonico?.titulo ?? key,
    movieImage,
    showtimes,
    cineCount: new Set(showtimes.map((s) => s.cine.slug)).size,
  };
}

export function slugsConPelicula(
  cines: CineConPeliculas[],
  key: string,
  date: string,
  now: Date = new Date(),
): Set<string> {
  const slugs = new Set<string>();
  for (const cine of cines) {
    if (!("peliculas" in cine)) continue;
    if (
      cine.peliculas.some(
        (p) =>
          movieKey(p.titulo) === key &&
          p.funciones.some((f) => isUpcomingFuncion(f.horario, date, now)),
      )
    ) {
      slugs.add(cine.slug);
    }
  }
  return slugs;
}

export function slugsQueMatchean(cines: CineConPeliculas[], raw: string): Set<string> {
  const q = normalizeText(raw.trim());
  const slugs = new Set<string>();
  if (!q) return slugs;
  for (const cine of cines) {
    const cineMatchea = normalizeText(
      `${cine.nombre} ${cine.cadena} ${cine.zona} ${cine.direccion}`,
    ).includes(q);
    const peliculaMatchea =
      "peliculas" in cine &&
      cine.peliculas.some((p) => movieKey(p.titulo).includes(q));
    if (cineMatchea || peliculaMatchea) slugs.add(cine.slug);
  }
  return slugs;
}

export function idiomaFormato(formato: string): "sub" | "dob" | "" {
  const n = normalizeText(formato);
  if (n.includes("sub")) return "sub";
  if (
    n.includes("doblada") ||
    n.includes("cast") ||
    n.includes("espanol") ||
    n.includes("castellano")
  ) {
    return "dob";
  }
  return "";
}

export function familiaFormato(formato: string): string {
  const n = normalizeText(formato);
  if (n.includes("4d") || n.includes("4dx")) return "4d";
  if (n.includes("d box") || n.includes("dbox")) return "dbox";
  if (n.includes("imax")) return "imax";
  if (n.includes("screenx")) return "screenx";
  if (n.includes("premier")) return "premier";
  if (n.includes("comfort")) return "comfort";
  if (n.includes("infinity")) return "infinity";
  if (/\bxd\b/.test(n)) return "xd";
  if (n.includes("laser")) return "laser";
  return "standard";
}

export function dimensionFormato(formato: string): "2d" | "3d" | "" {
  const n = normalizeText(formato);
  if (n.includes("3d")) return "3d";
  if (n.includes("2d")) return "2d";
  return "";
}

export function filtrarShowtimes(
  showtimes: Showtime[],
  filtros: FiltrosFunciones,
): Showtime[] {
  const filtrados = showtimes.filter(({ cine, funcion }) => {
    if (filtros.cadena && cine.cadena !== filtros.cadena) return false;
    if (filtros.idioma !== "todos" && idiomaFormato(funcion.formato) !== filtros.idioma) {
      return false;
    }
    if (filtros.formato) {
      if (filtros.formato === "2d" || filtros.formato === "3d") {
        if (dimensionFormato(funcion.formato) !== filtros.formato) return false;
      } else if (familiaFormato(funcion.formato) !== filtros.formato) {
        return false;
      }
    }
    return true;
  });

  if (filtros.orden === "cine") {
    return filtrados.sort((a, b) => {
      const cadena = a.cine.cadena.localeCompare(b.cine.cadena, "es");
      if (cadena !== 0) return cadena;
      const nombre = a.cine.nombre.localeCompare(b.cine.nombre, "es");
      if (nombre !== 0) return nombre;
      return (
        (parseHorarioMinutes(a.funcion.horario) ?? Number.MAX_SAFE_INTEGER) -
        (parseHorarioMinutes(b.funcion.horario) ?? Number.MAX_SAFE_INTEGER)
      );
    });
  }

  if (filtros.orden === "precio") {
    return [...filtrados].sort((a, b) => {
      const pa = a.funcion.precio_general ?? Number.MAX_SAFE_INTEGER;
      const pb = b.funcion.precio_general ?? Number.MAX_SAFE_INTEGER;
      if (pa !== pb) return pa - pb;
      return (
        (parseHorarioMinutes(a.funcion.horario) ?? Number.MAX_SAFE_INTEGER) -
        (parseHorarioMinutes(b.funcion.horario) ?? Number.MAX_SAFE_INTEGER)
      );
    });
  }

  return filtrados;
}

export type GrupoCine = {
  cine: CineConPeliculas;
  showtimes: Showtime[];
};

export function agruparPorCine(
  showtimes: Showtime[],
  orden: "hora" | "precio" | "cine" = "hora",
): GrupoCine[] {
  const grupos = new Map<string, GrupoCine>();
  for (const showtime of showtimes) {
    let grupo = grupos.get(showtime.cine.slug);
    if (!grupo) {
      grupo = { cine: showtime.cine, showtimes: [] };
      grupos.set(showtime.cine.slug, grupo);
    }
    grupo.showtimes.push(showtime);
  }
  const lista = [...grupos.values()];
  for (const grupo of lista) {
    grupo.showtimes.sort((a, b) => {
      if (orden === "precio") {
        const pa = a.funcion.precio_general ?? Number.MAX_SAFE_INTEGER;
        const pb = b.funcion.precio_general ?? Number.MAX_SAFE_INTEGER;
        if (pa !== pb) return pa - pb;
      }
      return (
        (parseHorarioMinutes(a.funcion.horario) ?? Number.MAX_SAFE_INTEGER) -
        (parseHorarioMinutes(b.funcion.horario) ?? Number.MAX_SAFE_INTEGER)
      );
    });
  }
  return lista.sort((a, b) => {
    if (orden === "cine") {
      // Agrupa por cadena y, dentro de cada una, por nombre de cine.
      const cadena = a.cine.cadena.localeCompare(b.cine.cadena, "es");
      if (cadena !== 0) return cadena;
      const nombre = a.cine.nombre.localeCompare(b.cine.nombre, "es");
      if (nombre !== 0) return nombre;
      return a.cine.slug.localeCompare(b.cine.slug, "es");
    }
    if (orden === "precio") {
      const precioA = Math.min(
        ...a.showtimes.map((s) => s.funcion.precio_general ?? Number.MAX_SAFE_INTEGER),
      );
      const precioB = Math.min(
        ...b.showtimes.map((s) => s.funcion.precio_general ?? Number.MAX_SAFE_INTEGER),
      );
      if (precioA !== precioB) return precioA - precioB;
    }
    const minA = Math.min(
      ...a.showtimes.map((s) => parseHorarioMinutes(s.funcion.horario) ?? 9999),
    );
    const minB = Math.min(
      ...b.showtimes.map((s) => parseHorarioMinutes(s.funcion.horario) ?? 9999),
    );
    if (minA !== minB) return minA - minB;
    return a.cine.nombre.localeCompare(b.cine.nombre, "es");
  });
}

/** Cadenas disponibles para el filtro. */
export function cadenasDisponibles(cines: CineConPeliculas[]): string[] {
  return [...new Set(cines.map((c) => c.cadena))].sort((a, b) => a.localeCompare(b, "es"));
}

/** Minutos restantes hasta la próxima función (útil para ordenar por cercanía temporal). */
export function minutosHastaFuncion(horario: string, now: Date = new Date()): number {
  const mins = parseHorarioMinutes(horario);
  if (mins === null) return Number.MAX_SAFE_INTEGER;
  const diff = mins - nowMinutesAR(now);
  return diff >= 0 ? diff : diff + 24 * 60;
}
