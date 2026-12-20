import type { Butaca } from "./butacas";

export const CINEPOLIS_TICKET_URL = "https://api-g.cinepolis.com/v1/ticket/graphql";

export type DatosFuncionCinepolis = {
  sessionId: string;
  cinemaVistaId: string;
  experience?: string;
  movieId?: string;
  cinemaId?: string;
};

type CinepolisSeatPosition = {
  columnIndex?: number;
  rowIndex?: number;
  areaNumber?: number;
};

type CinepolisSeat = {
  id?: string | number;
  status?: string;
  originalStatus?: string;
  seatStyle?: string;
  position?: CinepolisSeatPosition;
};

type CinepolisRow = {
  physicalName?: string | null;
  seats?: CinepolisSeat[];
};

type CinepolisArea = {
  rowCount?: number;
  columnCount?: number;
  description?: string;
  areaCategoryCode?: string;
  rows?: CinepolisRow[];
};

type CinepolisAreaCategory = {
  areaCategoryCode?: string;
  name?: string;
  description?: string;
};

type CinepolisSeatLayout = {
  areas?: CinepolisArea[];
  areaCategories?: CinepolisAreaCategory[];
};

/** Verifica si la cadena es Cinépolis (con o sin tilde). */
export function esCineCinepolis(cadena: string): boolean {
  const n = cadena
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
  return n === "cinepolis";
}

/** Deserializa el payload JSON guardado en `funcion.cinepolis`. */
export function parseDatosFuncionCinepolis(
  raw: string | undefined | null,
): DatosFuncionCinepolis | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const obj = parsed as Record<string, unknown>;
  const sessionId = obj.sessionId === undefined ? "" : String(obj.sessionId).trim();
  const cinemaVistaId = obj.cinemaVistaId === undefined ? "" : String(obj.cinemaVistaId).trim();
  if (!sessionId || !cinemaVistaId) return null;
  const movieId = typeof obj.movieId === "string" ? obj.movieId.trim() : "";
  const cinemaId = typeof obj.cinemaId === "string" ? obj.cinemaId.trim() : "";
  return {
    sessionId,
    cinemaVistaId,
    experience:
      typeof obj.experience === "string" && obj.experience.trim()
        ? obj.experience.trim()
        : undefined,
    ...(movieId ? { movieId } : {}),
    ...(cinemaId ? { cinemaId } : {}),
  };
}

function esButacaDisponible(status: string | undefined): boolean {
  const n = (status ?? "").trim().toLowerCase();
  return n === "empty" || n === "available" || n === "free";
}

/**
 * Convierte el `seatLayoutData` de Cinépolis en `Butaca[]`.
 *
 * - Cada área del mapa se expone como una zona (`NombreZona`) usando la
 *   categoría (`areaCategories.name`) o la descripción del área.
 * - `position.columnIndex` / `position.rowIndex` se usan como X/Y para
 *   conservar pasillos y desplazamientos de filas.
 * - Sólo los asientos con estado `Empty` (o equivalentes) están disponibles;
 *   `Sold`, `Special`, `Broken`, etc. se muestran ocupados.
 */
export function mapearAsientosCinepolis(seatLayoutData: unknown): Butaca[] {
  if (typeof seatLayoutData !== "object" || seatLayoutData === null) return [];
  const layout = seatLayoutData as CinepolisSeatLayout;
  const areas = Array.isArray(layout.areas) ? layout.areas : [];
  const categorias = new Map<string, CinepolisAreaCategory>();
  for (const categoria of layout.areaCategories ?? []) {
    if (categoria?.areaCategoryCode) categorias.set(categoria.areaCategoryCode, categoria);
  }

  const butacas: Butaca[] = [];
  const zonasUsadas = new Map<string, number>();

  areas.forEach((area, areaIndex) => {
    const categoria = area.areaCategoryCode ? categorias.get(area.areaCategoryCode) : undefined;
    const baseZona = categoria?.name?.trim() || area.description?.trim() || `Zona ${areaIndex + 1}`;
    const usos = zonasUsadas.get(baseZona) ?? 0;
    zonasUsadas.set(baseZona, usos + 1);
    const nombreZona = usos === 0 ? baseZona : `${baseZona} ${usos + 1}`;
    const zonaId = area.areaCategoryCode || String(areaIndex + 1);

    const rows = [...(area.rows ?? [])].sort((a, b) => {
      const na = Number(a.physicalName);
      const nb = Number(b.physicalName);
      if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
      return String(a.physicalName ?? "").localeCompare(String(b.physicalName ?? ""));
    });

    for (const row of rows) {
      const seats = Array.isArray(row.seats) ? row.seats : [];
      if (seats.length === 0) continue;
      const fila = (row.physicalName ?? "").trim();
      for (const seat of seats) {
        if (seat.id === undefined || seat.id === null) continue;
        const posicion = seat.position ?? {};
        const rowIndex = posicion.rowIndex;
        const columnIndex = posicion.columnIndex;
        if (typeof rowIndex !== "number" || typeof columnIndex !== "number") continue;
        const letraFila = fila || `F${rowIndex + 1}`;
        const numero = String(seat.id);
        const nombre = `${letraFila}-${numero}`;
        butacas.push({
          X: String(columnIndex),
          // Cinépolis devuelve rowIndex 0 = fila del fondo (Q) y el último =
          // fila A (junto a la pantalla). Negamos para que A quede arriba.
          Y: String(-rowIndex),
          Nombre: nombre,
          Disponible: esButacaDisponible(seat.status) ? "available" : "sold",
          Test: seat.seatStyle ?? "0",
          Id: `${areaIndex}-${nombre}`,
          Naranja: "",
          EsZonaPrincipal: "",
          Zona: zonaId,
          NombreZona: nombreZona,
          Fila: letraFila,
        });
      }
    }
  });

  return butacas;
}

export const CINEPOLIS_API_KEY = "lQM6Mkvri1iHksKKCfpAiwGXq0YUZA7Nn6XAXRPr4i13LwXo";
export const CINEPOLIS_HEADERS: Record<string, string> = {
  "content-type": "application/json",
  "country-id": "AR",
  language: "ES",
  "x-apikey": CINEPOLIS_API_KEY,
  Origin: "https://cinepolis.com",
  Referer: "https://cinepolis.com/",
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36",
};

export const CINEPOLIS_SEATS_QUERY = `query Seats(
  $countryId: String!
  $sessionId: String!
  $cinemaVistaId: String!
  $userSessionId: String
  $experience: String
) {
  seats(
    countryId: $countryId
    sessionId: $sessionId
    cinemaVistaId: $cinemaVistaId
    userSessionId: $userSessionId
    experience: $experience
  ) {
    maxQuantity
    seatLayoutData {
      areas {
        rowCount
        columnCount
        description
        areaCategoryCode
        rows {
          physicalName
          seats {
            id
            status
            originalStatus
            seatStyle
            position {
              columnIndex
              rowIndex
              areaNumber
            }
          }
        }
      }
      areaCategories {
        areaCategoryCode
        capacity
        name
        description
        image
        hopk
        selectedSeats {
          areaNumber
          rowIndex
          columnIndex
        }
      }
    }
  }
}`;
