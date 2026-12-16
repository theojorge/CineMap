import type { Butaca, ButacasResponse } from "./butacas";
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
export async function consultarButacasPlan(
  plan: PlanButacas & { disponible: true },
): Promise<ResultadoButacas> {
  const {
    obtenerButacas,
    obtenerButacasAtlas,
    obtenerButacasCinemark,
    obtenerButacasCinepolis,
    obtenerButacasShowcase,
  } = await import("./butacas");
  let respuesta: ButacasResponse;
  if (plan.tipo === "cinemark") {
    respuesta = await obtenerButacasCinemark({ data: plan.payload });
  } else if (plan.tipo === "atlas") {
    respuesta = await obtenerButacasAtlas({ data: plan.payload });
  } else if (plan.tipo === "cinepolis") {
    respuesta = await obtenerButacasCinepolis({ data: plan.payload });
  } else if (plan.tipo === "showcase") {
    respuesta = await obtenerButacasShowcase({ data: plan.payload });
  } else {
    respuesta = await obtenerButacas({ data: plan.payload });
  }
  if (respuesta.success) {
    return { butacas: respuesta.data ?? [], resumen: respuesta.resumen };
  }
  throw new Error(respuesta.error ?? "No se pudieron obtener las butacas");
}
