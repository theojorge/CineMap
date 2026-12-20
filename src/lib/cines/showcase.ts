import type { Butaca } from "./butacas";

export type DatosFuncionShowcase = {
  filmId: string;
  performanceId: string;
  cinemaId: string;
  showId: string;
  date: string;
};

export type EntradaButacasShowcase = DatosFuncionShowcase & {
  formato?: string;
};

/** Verifica si la cadena es Showcase. */
export function esCineShowcase(cadena: string): boolean {
  const n = cadena
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
  return n === "showcase";
}

/**
 * Deserializa el payload `funcion.showcase` que arma el scanner con los
 * identificadores públicos de VoyAlCine/Voyalcine:
 * { filmId, performanceId, cinemaId, showId, date }.
 */
export function parseDatosFuncionShowcase(
  raw: string | undefined | null,
): DatosFuncionShowcase | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const obj = parsed as Record<string, unknown>;
  const texto = (value: unknown) =>
    value === undefined || value === null ? "" : String(value).trim();
  const filmId = texto(obj.filmId);
  const performanceId = texto(obj.performanceId);
  const cinemaId = texto(obj.cinemaId);
  const showId = texto(obj.showId);
  const date = texto(obj.date);
  if (!filmId || !performanceId || !cinemaId || !showId) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  return { filmId, performanceId, cinemaId, showId, date };
}

function extraerAtributosHtml(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const m of tag.matchAll(/([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
    attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? "";
  }
  return attrs;
}

/**
 * Convierte el HTML de `butacas.aspx` de Showcase/VoyAlCine en `Butaca[]`.
 *
 * El mapa es una tabla (`ctl00_Contenido_tblMap`) donde cada asiento es un
 * `<input type="image" title="F1-A14" src="img/AvSeat.jpg">` dentro de un
 * `<td>`. La posición (fila/columna de la tabla) se usa como X/Y para
 * conservar pasillos. Disponibles: `AvSeat.jpg` (y butacas accesibles
 * `HandSeat.jpg`); ocupadas/no disponibles: `SoldSeat.jpg`, `NotAvSeat.jpg`
 * o cualquier input con `disabled`.
 */
export function mapearButacasShowcase(html: string): Butaca[] {
  const tableMatch = html.match(
    /<table[^>]*id=["']ctl00_Contenido_tblMap["'][^>]*>([\s\S]*?)<\/table>/i,
  );
  if (!tableMatch) return [];
  const filas = tableMatch[1].split(/<tr[^>]*>/i).slice(1);
  const butacas: Butaca[] = [];

  filas.forEach((filaHtml, y) => {
    const celdas = filaHtml.split(/<\/td>/i);
    celdas.forEach((celdaHtml, x) => {
      const inputMatch = celdaHtml.match(/<input\b[^>]*>/i);
      if (!inputMatch) return;
      const tag = inputMatch[0];
      if (!/type\s*=\s*["']image["']/i.test(tag)) return;
      const attrs = extraerAtributosHtml(tag);
      const title = (attrs.title ?? "").trim();
      if (!title) return;
      const src = attrs.src ?? "";
      const disabled = /\bdisabled\b/i.test(tag);
      const esDisponible =
        !disabled &&
        /(avseat|handseat|selseat)/i.test(src) &&
        !/(notav|sold|occ|reserv)/i.test(src);
      butacas.push({
        X: String(x),
        Y: String(y),
        Nombre: title,
        Disponible: esDisponible ? "available" : "sold",
        Test: src,
        Id: attrs.name || `showcase-${title}`,
        Naranja: "",
        EsZonaPrincipal: "",
        Zona: "general",
        NombreZona: "General",
        ...(title.includes("-") ? { Fila: title.split("-")[0] } : {}),
      });
    });
  });

  return butacas;
}
