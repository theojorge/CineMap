import type { Butaca } from "./butacas";
import {
  CINEPOLIS_API_KEY,
  CINEPOLIS_PROXY_PATH,
  CINEPOLIS_SEATS_QUERY,
  CINEPOLIS_TICKET_URL,
  mapearAsientosCinepolis,
  type DatosFuncionCinepolis,
} from "./cinepolis";

type RespuestaSeatsCinepolis = {
  data?: {
    seats?: {
      seatLayoutData?: unknown;
    };
  };
  errors?: Array<{ message?: string }>;
};

async function pedirButacas(url: string, datos: DatosFuncionCinepolis): Promise<Butaca[]> {
  const variables: Record<string, string> = {
    countryId: "AR",
    sessionId: datos.sessionId,
    cinemaVistaId: datos.cinemaVistaId,
  };
  if (datos.experience) variables.experience = datos.experience;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "country-id": "AR",
      language: "ES",
      "x-apikey": CINEPOLIS_API_KEY,
    },
    body: JSON.stringify({
      operationName: "Seats",
      query: CINEPOLIS_SEATS_QUERY,
      variables,
    }),
  });
  if (!res.ok) {
    throw new Error(`Cinépolis Seats: ${res.status}`);
  }
  const json = (await res.json()) as RespuestaSeatsCinepolis;
  if (json.errors?.length) {
    throw new Error(`Cinépolis: ${json.errors[0]?.message ?? "error al pedir butacas"}`);
  }
  const butacas = mapearAsientosCinepolis(json.data?.seats?.seatLayoutData);
  if (butacas.length === 0) {
    throw new Error("Cinépolis no devolvió butacas para esta función");
  }
  return butacas;
}

/**
 * Fallback cliente para Cinépolis.
 *
 * 1. Usa el proxy same-origin `/api/cinepolis-proxy` (rewrite de Vercel que
 *    sale desde su red de borde y evita el bloqueo de Cloudflare a la IP del
 *    serverless).
 * 2. Si el proxy no está disponible (por ejemplo en desarrollo local),
 *    reintenta directo contra la API pública, que permite CORS desde el
 *    navegador con IP residencial.
 */
export async function obtenerButacasCinepolisCliente(
  datos: DatosFuncionCinepolis,
): Promise<Butaca[]> {
  try {
    return await pedirButacas(CINEPOLIS_PROXY_PATH, datos);
  } catch (errorProxy) {
    if (errorProxy instanceof Error && errorProxy.message === "Cinépolis Seats: 404") {
      // Sin rewrite (dev local): seguir directo a la API.
    }
  }
  return pedirButacas(CINEPOLIS_TICKET_URL, datos);
}
