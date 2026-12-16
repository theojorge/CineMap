/**
 * Módulo para obtener datos de butacas de Multiplex en tiempo real.
 *
 * El scraping se hace del lado del servidor (createServerFn): el navegador no
 * puede llamar a multiplex.com.ar directo por CORS, así que el cliente invoca
 * esta server fn y el server resuelve la sesión (GET + POST) contra el
 * carrito nuevo del sitio. Solo aplica a funciones Multiplex.
 *
 * Flujo:
 *   1) GET  https://multiplex.com.ar/carrito?df=<df>
 *      -> arma la sesión (cookie) y expone las tarjetas de entrada (.v2-tcat)
 *         con su Id/Zone/promo/precio y el `codFuncion` de la página.
 *   2) POST /Carrito/SelectSeats
 *      body: carrito[0].{Id,Quantity,Zone,IsPromo,IsPromoValidated},
 *            total, codFuncion
 *      -> devuelve HTML con el layout de asientos `.v2-seat` (mismo template
 *         que Atlas), con estado available/sold ya marcado server-side.
 */

import { createServerFn } from "@tanstack/react-start";
import type { Session as WreqSession } from "wreq-js";
import { ATLAS_BASE_URL, parseAtlasSeats, parseAtlasTickets } from "./atlas";
import {
  CINEMARK_BASE_URL,
  elegirEntradaGeneral,
  mapearAsientosCinemark,
  mapearResumenCinemark,
  type DatosFuncionCinemark,
  type ResumenDisponibilidadCinemark,
} from "./cinemark";

export type Butaca = {
  X: string;
  Y: string;
  Nombre: string;
  Disponible: "available" | "sold" | string;
  Test: string;
  Id: string;
  Naranja: string;
  EsZonaPrincipal: string;
  Zona: string;
  NombreZona: string;
};

export type ButacasResponse = {
  success: boolean;
  data?: Butaca[];
  error?: string;
  /** Cuando la cadena solo expone disponibilidad agregada (Cinemark sin sesión). */
  resumen?: ResumenDisponibilidadCinemark;
};

const MULTIPLEX_BASE_URL = "https://multiplex.com.ar";

const HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36",
  "Accept-Language": "es-ES,es;q=0.9",
};

type TicketMultiplex = {
  id: string;
  zone: string;
  isPromo: string;
  isPromoValidated: string;
  price: string;
};

/**
 * Elige la primera tarjeta de entrada (.v2-tcat) comprable del carrito nuevo
 * de Multiplex: no promo y con precio > 0 (las promos tipo "Pase" tienen
 * price 0 y no permiten avanzar al mapa).
 */
export function parseTicketMultiplex(html: string): TicketMultiplex | null {
  const tags = [...html.matchAll(/<div class="v2-tcat[^"]*"[^>]*>/g)].map((m) => m[0]);
  let primero: TicketMultiplex | null = null;
  for (const tag of tags) {
    const attr = (name: string) => tag.match(new RegExp(`data-${name}="([^"]*)"`))?.[1] ?? null;
    const id = attr("id");
    if (!id) continue;
    const ticket: TicketMultiplex = {
      id,
      zone: attr("zone") ?? "1",
      isPromo: attr("promo") ?? "False",
      isPromoValidated: attr("promoval") ?? "True",
      price: attr("price") ?? "0",
    };
    if (!primero) primero = ticket;
    if (ticket.isPromo.toLowerCase() !== "true" && Number(ticket.price) > 0) {
      return ticket;
    }
  }
  return primero;
}

/**
 * Dado un `df`, resuelve las butacas contra el sitio nuevo de Multiplex
 * (`multiplex.com.ar`). Corre del lado del servidor.
 *
 * Flujo:
 *   1) GET /carrito?df=<df> -> cookie de sesión, tarjetas de entrada
 *      (.v2-tcat) y el `codFuncion` con el que se armó la página.
 *   2) POST /Carrito/SelectSeats con `carrito[0].*` -> HTML con el layout de
 *      asientos `.v2-seat` (mismo template que Atlas).
 */
async function scrapearButacas(df: string): Promise<ButacasResponse> {
  try {
    const urlPaso1 = `${MULTIPLEX_BASE_URL}/carrito?df=${encodeURIComponent(df)}`;
    const r1 = await fetch(urlPaso1, { headers: HEADERS });
    if (!r1.ok) {
      throw new Error(`Error en paso 1: ${r1.status}`);
    }
    const html1 = await r1.text();

    const ticket = parseTicketMultiplex(html1);
    if (!ticket) {
      throw new Error("No se encontró una tarjeta de entrada en el carrito");
    }

    const cookies = r1.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .filter(Boolean)
      .join("; ");

    const codFuncion = html1.match(/codFuncion',\s*'(\d+)'/)?.[1] ?? df.split("-")[3] ?? "";

    const form = new URLSearchParams({
      "carrito[0].Id": ticket.id,
      "carrito[0].Quantity": "1",
      "carrito[0].Zone": ticket.zone,
      "carrito[0].IsPromo": ticket.isPromo,
      "carrito[0].IsPromoValidated": ticket.isPromoValidated,
      total: ticket.price,
      codFuncion,
    });

    const r2 = await fetch(`${MULTIPLEX_BASE_URL}/Carrito/SelectSeats`, {
      method: "POST",
      headers: {
        ...HEADERS,
        Cookie: cookies,
        "Content-Type": "application/x-www-form-urlencoded",
        Origin: MULTIPLEX_BASE_URL,
        Referer: urlPaso1,
      },
      body: form.toString(),
    });
    if (!r2.ok) {
      throw new Error(`Error en paso 2: ${r2.status}`);
    }
    const html2 = await r2.text();

    const seats = parseAtlasSeats(html2);
    if (!seats) {
      throw new Error("No se encontraron asientos en la respuesta");
    }

    return { success: true, data: seats };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Error desconocido",
    };
  }
}

type ObtenerButacasInput = {
  df?: string | null;
  peliculaUrl?: string | null;
};

/**
 * Server function: obtiene las butacas de una función Multiplex en tiempo
 * real. Si no viene `df`, intenta extraerlo de la página de la película
 * (URL de multiplex.com.ar). Solo debe invocarse para cines Multiplex.
 */
export const obtenerButacas = createServerFn({ method: "GET" })
  .validator((d: ObtenerButacasInput): ObtenerButacasInput => {
    return {
      df: d.df ?? null,
      peliculaUrl: d.peliculaUrl ?? null,
    };
  })
  .handler(async ({ data }) => {
    let df = data.df;

    // Fallback: si no hay df pero sí la URL de la película en multiplex.com.ar,
    // extraer el df de la página antes de scrapear (todo server-side).
    if (!df && data.peliculaUrl && !data.peliculaUrl.includes("cartelera.ar")) {
      try {
        const resp = await fetch(data.peliculaUrl, { headers: HEADERS });
        if (resp.ok) {
          const html = await resp.text();
          const match =
            html.match(/ventas\.cinemultiplex\.com\.ar\/funcion\?df=([0-9-]+)/) ??
            html.match(/df=([0-9-]+)/);
          if (match) df = match[1];
        }
      } catch {
        df = null;
      }
    }

    if (!df) {
      return {
        success: false,
        error: "No se pudo obtener el código de función (df)",
      } satisfies ButacasResponse;
    }

    return scrapearButacas(df);
  });

const ATLAS_HEADERS: Record<string, string> = {
  "User-Agent": HEADERS["User-Agent"],
  "Accept-Language": "es-ES,es;q=0.9",
};

/**
 * Dado un `df` de Atlas (`codComp-AAAAMMDD-codPelicula-codFuncion-codTecnologia`),
 * resuelve las butacas contra atlascines.com sin login:
 *   1) GET /carrito?df=<df> -> arma la sesión (cookie) y expone las tarjetas
 *      de entrada (.v2-tcat) con su Id/Zone/promo.
 *   2) POST /Carrito/SelectSeats con carrito[0].{Id,Quantity,Zone,...}
 *      -> el HTML trae el layout completo de asientos (.v2-seat) con el
 *      estado available/sold ya marcado server-side.
 *
 * El sitio está detrás de Cloudflare y desafía el fingerprint TLS de Node
 * ("Just a moment..." 403). Por eso el pedido se hace con wreq-js (TLS/HTTP2
 * de Chrome real, con jar de cookies). Si el binding nativo no estuviera
 * disponible en el runtime, se intenta igual con fetch normal.
 */
async function scrapearButacasAtlas(df: string): Promise<ButacasResponse> {
  let sesion: WreqSession | null = null;
  try {
    const wreq = await import("wreq-js");
    sesion = await wreq.createSession({ browser: "chrome_149", os: "windows" });
  } catch {
    sesion = null;
  }

  try {
    const urlPaso1 = `${ATLAS_BASE_URL}/carrito?df=${encodeURIComponent(df)}`;
    let html1: string;
    let cookies = "";

    if (sesion) {
      const r1 = await sesion.fetch(urlPaso1);
      if (r1.status < 200 || r1.status >= 300) {
        throw new Error(`Error en paso 1: ${r1.status}`);
      }
      html1 = await r1.text();
    } else {
      const r1 = await fetch(urlPaso1, { headers: ATLAS_HEADERS });
      if (!r1.ok) {
        throw new Error(`Error en paso 1: ${r1.status}`);
      }
      html1 = await r1.text();
      cookies = r1.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .filter(Boolean)
        .join("; ");
    }

    const ticket = parseAtlasTickets(html1);
    if (!ticket) {
      throw new Error(`No se encontró una tarjeta v2-tcat en el carrito (df=${df})`);
    }

    const form = new URLSearchParams({
      "carrito[0].Id": ticket.id,
      "carrito[0].Quantity": "1",
      "carrito[0].Zone": ticket.zone,
      "carrito[0].IsPromo": ticket.isPromo,
      "carrito[0].IsPromoValidated": ticket.isPromoValidated,
    });

    const urlPaso2 = `${ATLAS_BASE_URL}/Carrito/SelectSeats`;
    const headersPaso2 = {
      "Content-Type": "application/x-www-form-urlencoded",
      Origin: ATLAS_BASE_URL,
      Referer: urlPaso1,
    };
    let html2: string;

    if (sesion) {
      const r2 = await sesion.fetch(urlPaso2, {
        method: "POST",
        headers: headersPaso2,
        body: form.toString(),
      });
      if (r2.status < 200 || r2.status >= 300) {
        throw new Error(`Error en paso 2: ${r2.status}`);
      }
      html2 = await r2.text();
    } else {
      const r2 = await fetch(urlPaso2, {
        method: "POST",
        headers: {
          ...ATLAS_HEADERS,
          ...headersPaso2,
          Cookie: cookies,
        },
        body: form.toString(),
      });
      if (!r2.ok) {
        throw new Error(`Error en paso 2: ${r2.status}`);
      }
      html2 = await r2.text();
    }

    const seats = parseAtlasSeats(html2);
    if (!seats) {
      throw new Error("No se encontraron asientos en la respuesta");
    }
    return { success: true, data: seats };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Error desconocido",
    };
  } finally {
    if (sesion) {
      await sesion.close().catch(() => {});
    }
  }
}

/**
 * Server function: obtiene las butacas de una función Atlas a partir de su
 * `df`. Solo debe invocarse para cines Atlas.
 */
export const obtenerButacasAtlas = createServerFn({ method: "GET" })
  .validator((d: { df?: string | null }): { df: string | null } => ({
    df: d.df ?? null,
  }))
  .handler(async ({ data }) => {
    if (!data.df) {
      return {
        success: false,
        error: "No se pudo obtener el código de función (df)",
      } satisfies ButacasResponse;
    }
    return scrapearButacasAtlas(data.df);
  });

const CINEMARK_HEADERS = (): Record<string, string> => ({
  Accept: "application/json",
  "Content-Type": "application/json",
  country: "AR",
  "User-Agent": HEADERS["User-Agent"],
  "member-session-id": process.env.CINEMARK_MEMBER_SESSION_ID ?? "",
  "x-client-ip": process.env.CINEMARK_X_CLIENT_IP ?? "",
  Origin: "https://www.cinemark.com.ar",
  Referer: "https://www.cinemark.com.ar/",
});

/**
 * Scrapea las butacas de una función Cinemark con el flujo de compra real,
 * del lado del servidor (sin navegador):
 *   1) GET  /api/get-prices                -> entrada "GENERAL" con su precio
 *   2) POST /api/order-tickets             -> arma un pedido temporal (transIdTemp)
 *   3) GET  /api/order-get-map?transIdTemp -> layout real de asientos (seatStatus)
 * Requiere la sesión autenticada del usuario en variables de entorno
 * (ver .env.example). El pedido temporal expira a los ~5 minutos.
 */
async function scrapearButacasCinemarkConSesion(
  datos: DatosFuncionCinemark,
): Promise<ButacasResponse> {
  const memberSessionId = process.env.CINEMARK_MEMBER_SESSION_ID;
  const xClientIp = process.env.CINEMARK_X_CLIENT_IP;
  const salesChannelToken = process.env.CINEMARK_SALES_CHANNEL_TOKEN;
  const memberId = process.env.CINEMARK_MEMBER_ID;

  if (!memberSessionId || !xClientIp || !salesChannelToken || !memberId) {
    return {
      success: false,
      error:
        "Cinemark: faltan credenciales en .env " +
        "(CINEMARK_MEMBER_SESSION_ID, CINEMARK_X_CLIENT_IP, CINEMARK_SALES_CHANNEL_TOKEN, CINEMARK_MEMBER_ID)",
    };
  }

  if (!Number.isFinite(datos.cinemaId) || !Number.isFinite(datos.sessionId)) {
    return {
      success: false,
      error: "Cinemark: faltan datos de la función (cinemaId/sessionId)",
    };
  }

  const headers = CINEMARK_HEADERS();
  const feature = datos.feature ?? 0;
  const cineId = datos.cinemaId;
  const sesId = datos.sessionId;

  try {
    const preciosRes = await fetch(
      `${CINEMARK_BASE_URL}/get-prices?cinemaId=${cineId}&sessionId=${sesId}` +
        `&feature=${feature}&salesChannelToken=${encodeURIComponent(salesChannelToken)}` +
        `&memberId=${memberId}`,
      { headers },
    );
    if (!preciosRes.ok) {
      throw new Error(`Cinemark get-prices: ${preciosRes.status}`);
    }
    const precios = (await preciosRes.json()) as {
      code?: number;
      message?: string;
      data?: unknown;
    };
    if (precios.code !== 0) {
      throw new Error(`Cinemark: ${precios.message ?? "error al pedir precios"}`);
    }
    const entrada = elegirEntradaGeneral(precios.data);
    if (!entrada) {
      throw new Error("Cinemark: no se encontró la entrada GENERAL");
    }

    const cuerpoOrden = {
      sessionId: sesId,
      ticketList: [
        {
          areaCategoryCode: "",
          hOCode: entrada.hoCode,
          recogId: 0,
          promoId: 0,
          voucher: "",
          quantity: 1,
          price: entrada.price,
          ticketsQty: 1,
          buyOptions: [entrada.buyOption],
          isVoucher: false,
          isPaymentByCreditCardOnly: false,
          partnershipName: "",
        },
      ],
      cinemaId: cineId,
      feature,
      salesChannelToken,
      movie: { corporateFilmId: datos.corporateFilmId ?? "" },
      user: {
        fullName: process.env.CINEMARK_USER_FULL_NAME ?? "",
        email: process.env.CINEMARK_USER_EMAIL ?? "",
        phone: process.env.CINEMARK_USER_PHONE ?? "",
        memberId,
        customerType: 0,
      },
      isMobile: false,
    };

    const ordenRes = await fetch(`${CINEMARK_BASE_URL}/order-tickets`, {
      method: "POST",
      headers,
      body: JSON.stringify(cuerpoOrden),
    });
    if (!ordenRes.ok) {
      throw new Error(`Cinemark order-tickets: ${ordenRes.status}`);
    }
    const orden = (await ordenRes.json()) as {
      code?: number;
      message?: string;
      data?: { transIdTemp?: number };
    };
    if (orden.code !== 0) {
      throw new Error(`Cinemark: ${orden.message ?? "error al crear el pedido"}`);
    }
    const transIdTemp = orden.data?.transIdTemp;
    if (!transIdTemp) {
      throw new Error("Cinemark: no se obtuvo transIdTemp");
    }

    const mapaRes = await fetch(
      `${CINEMARK_BASE_URL}/order-get-map?cinemaId=${cineId}` +
        `&transIdTemp=${transIdTemp}&sessionId=${sesId}`,
      { headers },
    );
    if (!mapaRes.ok) {
      throw new Error(`Cinemark order-get-map: ${mapaRes.status}`);
    }
    const mapa = (await mapaRes.json()) as {
      Code?: number;
      Message?: string;
      Data?: { areas?: unknown };
    };
    if (mapa.Code !== 0) {
      throw new Error(`Cinemark: ${mapa.Message ?? "error al obtener el plano"}`);
    }

    const butacas = mapearAsientosCinemark(mapa.Data as never);
    return { success: true, data: butacas };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Error desconocido",
    };
  }
}

/**
 * Disponibilidad real de la función desde el endpoint público de horarios de
 * Cinemark (`occupation`: butacas libres / capacidad). No requiere cookies ni
 * credenciales, así que funciona aunque la sesión del .env falte o expire.
 */
async function obtenerResumenCinemarkPublico(
  datos: DatosFuncionCinemark,
): Promise<ResumenDisponibilidadCinemark | null> {
  if (!Number.isFinite(datos.cinemaId) || !Number.isFinite(datos.sessionId)) {
    return null;
  }
  try {
    const params = new URLSearchParams({
      theater: String(datos.cinemaId),
      _t: String(Date.now()),
    });
    const res = await fetch(`${CINEMARK_BASE_URL}/cinema/showtimes?${params}`, {
      headers: {
        "User-Agent": HEADERS["User-Agent"],
        Accept: "application/json",
        country: "AR",
      },
      cache: "no-store",
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: unknown };
    return mapearResumenCinemark(body.data, datos.sessionId);
  } catch {
    return null;
  }
}

/**
 * Preferimos el mapa butaca por butaca si hay credenciales vigentes; si no
 * están o expiraron, devolvemos la disponibilidad agregada pública.
 */
async function scrapearButacasCinemark(datos: DatosFuncionCinemark): Promise<ButacasResponse> {
  let errorSesion: string | null = null;
  const tieneCredenciales = Boolean(
    process.env.CINEMARK_MEMBER_SESSION_ID &&
    process.env.CINEMARK_X_CLIENT_IP &&
    process.env.CINEMARK_SALES_CHANNEL_TOKEN &&
    process.env.CINEMARK_MEMBER_ID,
  );

  if (tieneCredenciales) {
    const res = await scrapearButacasCinemarkConSesion(datos);
    if (res.success) return res;
    errorSesion = res.error ?? null;
  }

  const resumen = await obtenerResumenCinemarkPublico(datos);
  if (resumen) {
    return { success: true, data: [], resumen };
  }

  return {
    success: false,
    error: errorSesion ?? "Cinemark: no se pudo obtener la disponibilidad de la función",
  };
}

/**
 * Server function: obtiene las butacas de una función Cinemark a partir de los
 * identificadores guardados en el scan (`funcion.cinemark`). Solo debe
 * invocarse para cines Cinemark.
 */
export const obtenerButacasCinemark = createServerFn({ method: "GET" })
  .validator((d: DatosFuncionCinemark): DatosFuncionCinemark => {
    return {
      cinemaId: Number(d.cinemaId),
      sessionId: Number(d.sessionId),
      feature: d.feature === undefined ? undefined : Number(d.feature),
      corporateFilmId: d.corporateFilmId ?? undefined,
    };
  })
  .handler(async ({ data }) => scrapearButacasCinemark(data));

/**
 * Extrae el código de función (df) de una URL de compra de Multiplex
 */
export function extraerCodigoFuncion(url: string): string | null {
  try {
    return new URL(url).searchParams.get("df");
  } catch {
    return null;
  }
}

/**
 * Verifica si una URL pertenece a Multiplex
 */
export function esMultiplex(url: string): boolean {
  return url.includes("multiplex.com.ar") || url.includes("cinemultiplex.com.ar");
}

/**
 * Verifica si un cine es Multiplex basándose en la cadena
 */
export function esCineMultiplex(cadena: string): boolean {
  return cadena.toLowerCase() === "multiplex";
}
