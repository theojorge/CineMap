import type { Butaca } from "./butacas";

export const ATLAS_BASE_URL = "https://www.atlascines.com";

/**
 * Verifica si un cine pertenece a Atlas Cines (cadena almacenada en el seed).
 */
export function esCineAtlas(cadena: string): boolean {
  return cadena.toLowerCase() === "atlas cines";
}

/**
 * Arma el `df` de Atlas con el formato `codComp-AAAAMMDD-codPelicula-codFuncion-codTecnologia`
 * que usa la URL de compra `/carrito?df=<df>`.
 */
export function armarDfAtlas(opts: {
  codComplejo: number | string;
  fecha: string;
  codPelicula: number | string;
  codFuncion: number | string;
  codTecnologia: number | string;
}): string {
  const fecha = opts.fecha.replace(/-/g, "");
  return `${opts.codComplejo}-${fecha}-${opts.codPelicula}-${opts.codFuncion}-${opts.codTecnologia}`;
}

export type TicketAtlas = {
  id: string;
  zone: string;
  isPromo: string;
  isPromoValidated: string;
};

/**
 * Extrae los datos de una tarjeta de entrada (.v2-tcat) del carrito: los que
 * se reenvían como `carrito[0].{Id,Quantity,Zone,IsPromo,IsPromoValidated}`
 * al POST /Carrito/SelectSeats. Prefiere la primera entrada que no sea promo
 * (las promos tipo "Pase" no dejan avanzar al mapa); si no hay, usa la primera.
 */
export function parseAtlasTickets(html: string): TicketAtlas | null {
  const tags = [...html.matchAll(/<div class="v2-tcat[^"]*"[^>]*>/g)].map((m) => m[0]);
  if (tags.length === 0) return null;
  let primero: TicketAtlas | null = null;
  for (const tag of tags) {
    const get = (name: string) => {
      const r = tag.match(new RegExp(`data-${name}="([^"]+)"`));
      return r ? r[1] : null;
    };
    const id = get("id");
    if (id === null) continue;
    const ticket: TicketAtlas = {
      id,
      zone: get("zone") ?? "1",
      isPromo: get("promo") ?? "False",
      isPromoValidated: get("promoval") ?? "True",
    };
    if (!primero) primero = ticket;
    if (ticket.isPromo.toLowerCase() !== "true") return ticket;
  }
  return primero;
}

function decodeHtmlBasico(valor: string): string {
  return valor
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
}

/**
 * Extrae `zonasData` del HTML (JSON embebido en un <script>). Ahí vienen los
 * nombres reales de cada zona, por ejemplo "Sala 4 Butacas Standar" o
 * "Sala 4 Butacas Comfort"; `data-zone` en cada butaca es solo el ID interno.
 */
function parsearZonasData(html: string): Map<string, string> {
  const mapa = new Map<string, string>();
  const idx = html.indexOf("zonasData");
  if (idx === -1) return mapa;
  const inicio = html.indexOf("[", idx);
  if (inicio === -1) return mapa;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = inicio; i < html.length; i++) {
    const ch = html[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "[") depth++;
    else if (ch === "]") {
      depth--;
      if (depth === 0) {
        try {
          const data = JSON.parse(html.slice(inicio, i + 1)) as unknown;
          if (Array.isArray(data)) {
            for (const zona of data) {
              if (typeof zona === "object" && zona !== null && "ID" in zona && "Name" in zona) {
                const id = String((zona as { ID: unknown }).ID);
                const nombre = String((zona as { Name: unknown }).Name ?? "").trim();
                if (id && nombre) mapa.set(id, nombre);
              }
            }
          }
        } catch {
          // HTML sin JSON válido: seguimos con los nombres de respaldo.
        }
        break;
      }
    }
  }
  return mapa;
}

/**
 * Convierte el layout server-rendered de /Carrito/SelectSeats en `Butaca[]`.
 * Cada `.v2-seat` expone title/data-seat-id/data-zone/data-seat-type/
 * data-seat-status/data-row/data-x. `data-row` es la fila (0 = arriba,
 * label en `.v2-row-label`) y `data-x` la coordenada en px de la columna.
 * El estado sold ya viene marcado en el HTML.
 *
 * La sala física sale de `data-sala` (Multiplex) o del nombre de la única
 * zona (Atlas); el nombre de zona sale de `zonasData` para no mostrar los IDs
 * internos (13/14) como si fueran números de sala.
 */
export function parseAtlasSeats(html: string): Butaca[] | null {
  if (!html.match(/<div class="v2-seat(?:\s+[a-z0-9-]+)?"/)) return null;

  const zonasData = parsearZonasData(html);
  const dataSala = decodeHtmlBasico(html.match(/data-sala="([^"]+)"/)?.[1] ?? "");
  const tokenRe =
    /<div class="v2-row-label">([\s\S]*?)<\/div>|<div class="v2-seat(?:\s+[a-z0-9-]+)?"[^>]*>/g;
  const seats: Butaca[] = [];
  let etiquetaFila = "";

  for (const match of html.matchAll(tokenRe)) {
    if (match[1] !== undefined) {
      etiquetaFila = decodeHtmlBasico(match[1].replace(/<[^>]*>/g, ""));
      continue;
    }
    const tag = match[0];
    const attr = (name: string) => tag.match(new RegExp(`data-${name}="([^"]+)"`))?.[1] ?? null;

    const id = attr("seat-id");
    if (id === null) continue;

    const zona = attr("zone") ?? "";
    const status = attr("seat-status") ?? "available";
    const nombreZona =
      zonasData.get(zona) ?? (/^\d+$/.test(zona) ? `Sala ${zona}` : zona || "General");
    seats.push({
      Nombre: id,
      Id: id,
      X: attr("x") ?? "",
      Y: attr("row") ?? "",
      Disponible: status === "available" ? "available" : "sold",
      Test: "0",
      Naranja: "",
      EsZonaPrincipal: "",
      Zona: zona,
      NombreZona: nombreZona,
      ...(etiquetaFila ? { Fila: etiquetaFila } : {}),
    });
  }

  if (seats.length === 0) return null;

  const nombresZona = new Set(seats.map((s) => s.NombreZona));
  const sala = dataSala || (nombresZona.size === 1 ? [...nombresZona][0] : "");
  if (sala) {
    for (const seat of seats) seat.Sala = sala;
  }
  return seats;
}
