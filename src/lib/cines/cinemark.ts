import type { Butaca } from "./butacas";

export const CINEMARK_BASE_URL = "https://bff.cinemark.com.ar/api";

/**
 * Verifica si un cine pertenece a Cinemark Hoyts (cadena almacenada en el seed).
 */
export function esCineCinemark(cadena: string): boolean {
  return cadena.toLowerCase() === "cinemark hoyts";
}

export type EntradaGeneralCinemark = {
  hoCode: string;
  price: number;
  buyOption: {
    value: number;
    valueWithoutTax: number;
    service: number;
  };
};

export type AsientoCinemark = {
  gridSeatNumber: number;
  seatNumber: string;
  seatStatus: number;
};

export type FilaCinemark = {
  seatGridRowId: number;
  rowPhysicalId?: string | number | null;
  seats: AsientoCinemark[];
};

export type AreaCinemark = {
  areaNumber: number;
  areaDescription: string;
  rows: FilaCinemark[];
};

export type MapaCinemark = {
  areas: AreaCinemark[];
};

export type DatosFuncionCinemark = {
  cinemaId: number;
  sessionId: number;
  feature?: number;
  corporateFilmId?: string;
};

/**
 * Disponibilidad agregada que publica Cinemark en /api/cinema/showtimes
 * (campo `occupation`), sin necesidad de sesión autenticada.
 */
export type ResumenDisponibilidadCinemark = {
  disponibles: number;
  capacidad: number;
  estado: string;
};

export type SesionCinemark = {
  memberSessionId: string;
  memberId: string;
  email?: string;
};

export type CredencialesCinemarkResueltas = {
  sesion: SesionCinemark;
  xClientIp: string;
  salesChannelToken: string;
  fullName: string;
  email: string;
  phone: string;
};

/**
 * Extrae el token de canal de tickets de la configuración pública del home de
 * Cinemark (`SALES_CHANNEL_TOKEN_TICKET_CANDY`).
 */
export function extraerTokenCanalCinemark(html: string): string | null {
  const m =
    html.match(/\\?"SALES_CHANNEL_TOKEN_TICKET_CANDY\\?":\\?"([^"\\]+)\\?"/) ??
    html.match(/SALES_CHANNEL_TOKEN_TICKET_CANDY["']?\s*[:=]\s*["']([^"']+)["']/);
  return m && m[1] ? m[1] : null;
}

/**
 * Normaliza la respuesta de `/api/auth/session` de Cinemark (NextAuth) a los
 * datos que necesita el flujo de butacas.
 */
export function mapearSesionCinemark(sesion: unknown): SesionCinemark | null {
  if (typeof sesion !== "object" || sesion === null) return null;
  const user = (sesion as { user?: unknown }).user;
  if (typeof user !== "object" || user === null) return null;
  const u = user as Record<string, unknown>;
  const memberSessionId = typeof u.memberSessionId === "string" ? u.memberSessionId.trim() : "";
  const memberId =
    typeof u.memberId === "string" || typeof u.memberId === "number"
      ? String(u.memberId).trim()
      : "";
  if (!memberSessionId || !memberId) return null;
  return {
    memberSessionId,
    memberId,
    email: typeof u.email === "string" ? u.email : undefined,
  };
}

type ShowtimePublicoCinemark = {
  sessionId?: string | number;
  occupation?: {
    availableSeats?: number;
    capacity?: number;
    status?: string;
  } | null;
};

/**
 * Busca la función por sessionId dentro de la respuesta pública de horarios
 * de Cinemark y devuelve su ocupación (butacas libres / capacidad).
 */
export function mapearResumenCinemark(
  showtimes: unknown,
  sessionId: number | string,
): ResumenDisponibilidadCinemark | null {
  if (!Array.isArray(showtimes)) return null;
  const buscado = String(sessionId);
  const showtime = (showtimes as ShowtimePublicoCinemark[]).find(
    (s) => s && s.sessionId !== undefined && String(s.sessionId) === buscado,
  );
  const occ = showtime?.occupation;
  if (!occ || typeof occ.availableSeats !== "number" || typeof occ.capacity !== "number") {
    return null;
  }
  return {
    disponibles: occ.availableSeats,
    capacidad: occ.capacity,
    estado: occ.status ?? (occ.availableSeats > 0 ? "HIGH" : "FULL"),
  };
}

/**
 * Deserializa el payload JSON que el scan guarda por función en `funcion.cinemark`
 * (identificadores que el server fn necesita para pedir el mapa de asientos).
 */
export function parseDatosFuncionCinemark(
  raw: string | undefined | null,
): DatosFuncionCinemark | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const obj = parsed as Record<string, unknown>;
  const cinemaId = Number(obj.cinemaId);
  const sessionId = Number(obj.sessionId);
  if (!Number.isFinite(cinemaId) || !Number.isFinite(sessionId)) return null;
  return {
    cinemaId,
    sessionId,
    feature: obj.feature === undefined ? undefined : Number(obj.feature),
    corporateFilmId: typeof obj.corporateFilmId === "string" ? obj.corporateFilmId : undefined,
  };
}

/**
 * Elige la entrada "GENERAL" de la respuesta de /api/get-prices (la que usa
 * el flujo de compra para `order-tickets`): categoría `categoryId === 1`,
 * primer ticket disponible. Devuelve null si no hay tal categoría.
 */
export function elegirEntradaGeneral(precios: unknown): EntradaGeneralCinemark | null {
  if (!Array.isArray(precios)) return null;

  const categoria = precios.find(
    (cat) =>
      typeof cat === "object" && cat !== null && (cat as { categoryId?: number }).categoryId === 1,
  ) as
    | {
        tickets?: Array<{
          hoCode?: string;
          buyOptions?: Array<{ value?: number; valueWithoutTax?: number; service?: number }>;
        }>;
      }
    | undefined;

  const ticket = categoria?.tickets?.[0];
  const buyOption = ticket?.buyOptions?.[0];
  if (!ticket?.hoCode || !buyOption || typeof buyOption.value !== "number") return null;

  return {
    hoCode: ticket.hoCode,
    price: buyOption.value,
    buyOption: {
      value: buyOption.value,
      valueWithoutTax: buyOption.valueWithoutTax ?? 0,
      service: buyOption.service ?? 0,
    },
  };
}

/**
 * Convierte el layout de /api/order-get-map (áreas con filas de asientos y su
 * `seatStatus`) en `Butaca[]` para el render de la grilla:
 *   - seatStatus 0 -> available (libre)
 *   - seatStatus 1 -> sold (ocupada)
 *   - seatStatus 4 -> sold (especial/no vendible en el flujo normal)
 * Cada área del mapa se expone como una zona (NombreZona) propia.
 */
export function mapearAsientosCinemark(mapa: MapaCinemark): Butaca[] {
  const butacas: Butaca[] = [];
  for (const area of mapa.areas) {
    const nombreSala = area.areaDescription || `Zona ${area.areaNumber}`;
    for (const fila of area.rows) {
      for (const asiento of fila.seats) {
        butacas.push({
          Nombre: asiento.seatNumber,
          Id: asiento.seatNumber,
          X: String(asiento.gridSeatNumber),
          // En Cinemark el seatGridRowId crece hacia la fila más cercana a la
          // pantalla. Lo negamos para que, al ordenar Y ascendente, la fila 1
          // quede arriba (junto a la pantalla) y no invertida.
          Y: String(-fila.seatGridRowId),
          Disponible: asiento.seatStatus === 0 ? "available" : "sold",
          Test: "0",
          Naranja: "",
          EsZonaPrincipal: "",
          Zona: String(area.areaNumber),
          NombreZona: nombreSala,
          Sala: nombreSala,
          ...(fila.rowPhysicalId !== undefined && fila.rowPhysicalId !== null
            ? { Fila: String(fila.rowPhysicalId) }
            : {}),
        });
      }
    }
  }
  return butacas;
}
