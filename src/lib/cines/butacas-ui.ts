import {
  parseDatosFuncionCinemark,
  esCineCinemark,
  type DatosFuncionCinemark,
  type ResumenDisponibilidadCinemark,
} from "./cinemark";
import {
  esCineCinepolis,
  parseDatosFuncionCinepolis,
  type DatosFuncionCinepolis,
} from "./cinepolis";
import {
  esCineShowcase,
  parseDatosFuncionShowcase,
  type EntradaButacasShowcase,
} from "./showcase";
import type { Funcion } from "./types";
import { reportarError } from "@/lib/monitor";
import type { Butaca, ButacasResponse } from "./butacas";

export type ResultadoButacas = {
  butacas: Butaca[];
  resumen?: ResumenDisponibilidadCinemark;
};

type ConsultaCinemark = {
  tipo: "cinemark";
  key: string[];
  payload: DatosFuncionCinemark;
};

type ConsultaAtlas = {
  tipo: "atlas";
  key: string[];
  payload: { df: string };
};

type ConsultaMultiplex = {
  tipo: "multiplex";
  key: string[];
  payload: { df?: string | null; peliculaUrl?: string | null };
};

type ConsultaCinepolis = {
  tipo: "cinepolis";
  key: string[];
  payload: DatosFuncionCinepolis;
};

type ConsultaShowcase = {
  tipo: "showcase";
  key: string[];
  payload: EntradaButacasShowcase;
};

export type PlanButacas =
  | ((
      | ConsultaCinemark
      | ConsultaAtlas
      | ConsultaMultiplex
      | ConsultaCinepolis
      | ConsultaShowcase
    ) & {
      disponible: true;
    })
  | { disponible: false };

/**
 * Decide qué flujo de butacas corresponde según la cadena del cine y los
 * identificadores disponibles en la función (`df` para Atlas/Multiplex,
 * `cinemark` para Cinemark). Devuelve la queryKey y el payload a consultar,
 * o `disponible: false` si la función no tiene cómo pedir asientos.
 */
export function planearButacas(
  cadena: string,
  funcion: Funcion,
  peliculaUrl?: string,
): PlanButacas {
  if (esCineCinemark(cadena)) {
    const datos = parseDatosFuncionCinemark(funcion.cinemark);
    if (!datos) return { disponible: false };
    return {
      disponible: true,
      tipo: "cinemark",
      key: ["butacas", "cinemark", String(datos.sessionId)],
      payload: datos,
    };
  }

  if (esCineCinepolis(cadena)) {
    const datos = parseDatosFuncionCinepolis(funcion.cinepolis);
    if (!datos) return { disponible: false };
    return {
      disponible: true,
      tipo: "cinepolis",
      key: ["butacas", "cinepolis", datos.sessionId, datos.cinemaVistaId],
      payload: datos,
    };
  }

  if (esCineShowcase(cadena)) {
    const datos = parseDatosFuncionShowcase(funcion.showcase);
    if (!datos) return { disponible: false };
    return {
      disponible: true,
      tipo: "showcase",
      key: ["butacas", "showcase", datos.performanceId],
      payload: { ...datos, formato: funcion.formato },
    };
  }

  const cad = cadena.toLowerCase();
  if (cad === "atlas cines") {
    if (!funcion.df) return { disponible: false };
    return {
      disponible: true,
      tipo: "atlas",
      key: ["butacas", "atlas", funcion.df],
      payload: { df: funcion.df },
    };
  }

  if (cad === "multiplex") {
    return {
      disponible: true,
      tipo: "multiplex",
      key: ["butacas", "multiplex", funcion.df ?? peliculaUrl ?? "funcion"],
      payload: { df: funcion.df, peliculaUrl: peliculaUrl ?? null },
    };
  }

  return { disponible: false };
}

/**
 * Invoca la server fn correspondiente a un plan y normaliza la respuesta
 * (o lanza con el mensaje de error si el flujo devolvió success:false).
 */
async function obtenerButacasServidor(
  plan: PlanButacas & { disponible: true },
): Promise<ButacasResponse> {
  const {
    obtenerButacas,
    obtenerButacasAtlas,
    obtenerButacasCinemark,
    obtenerButacasCinepolis,
    obtenerButacasShowcase,
  } = await import("./butacas");
  if (plan.tipo === "cinemark") {
    return obtenerButacasCinemark({ data: plan.payload });
  }
  if (plan.tipo === "atlas") {
    return obtenerButacasAtlas({ data: plan.payload });
  }
  if (plan.tipo === "cinepolis") {
    return obtenerButacasCinepolis({ data: plan.payload });
  }
  if (plan.tipo === "showcase") {
    return obtenerButacasShowcase({ data: plan.payload });
  }
  return obtenerButacas({ data: plan.payload });
}

/**
 * Invoca la server fn correspondiente a un plan y normaliza la respuesta
 * (o lanza con el mensaje de error si el flujo devolvi? success:false).
 * Para Cin?polis, si el servidor falla (Cloudflare bloquea la IP de Vercel),
 * reintenta el mapa directamente desde el navegador.
 */
export async function consultarButacasPlan(
  plan: PlanButacas & { disponible: true },
): Promise<ResultadoButacas> {
  // Cinépolis: el pedido directo desde el navegador es más rápido y confiable
  // que el serverless, al que Cloudflare le devuelve 403. Si falla, se intenta
  // el flujo server-side como respaldo.
  let errorCliente: unknown = null;
  if (plan.tipo === "cinepolis" && typeof window !== "undefined") {
    try {
      const { obtenerButacasCinepolisCliente } = await import("./cinepolis-cliente");
      const butacas = await obtenerButacasCinepolisCliente(plan.payload);
      if (butacas.length > 0) return { butacas };
    } catch (error) {
      errorCliente = error;
      console.error("[butacas][cinepolis] cliente:", error);
    }
  }

  let respuesta: ButacasResponse | null = null;
  let errorServidor: unknown = null;
  try {
    respuesta = await obtenerButacasServidor(plan);
  } catch (error) {
    errorServidor = error;
  }
  if (respuesta?.success) {
    return { butacas: respuesta.data ?? [], resumen: respuesta.resumen };
  }
  if (plan.tipo === "cinepolis" && errorCliente) {
    reportarError("butacas_cinepolis_cliente", errorCliente, {
      sessionId: plan.payload.sessionId,
      cinemaVistaId: plan.payload.cinemaVistaId,
    });
  }
  if (errorServidor) throw errorServidor;
  throw new Error(respuesta?.error ?? "No se pudieron obtener las butacas");
}
