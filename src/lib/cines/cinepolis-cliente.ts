import type { Butaca } from "./butacas";
import {
  CINEPOLIS_API_KEY,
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

/**
 * Fallback cliente para pedir el mapa de butacas de Cinépolis directamente
 * desde el navegador (IP residencial). En Vercel la IP del serverless es
 * bloqueada por Cloudflare con 403; la API permite CORS para nuestro origen.
 */
export async function obtenerButacasCinepolisCliente(
  datos: DatosFuncionCinepolis,
): Promise<Butaca[]> {
  const variables: Record<string, string> = {
    countryId: "AR",
    sessionId: datos.sessionId,
    cinemaVistaId: datos.cinemaVistaId,
  };
  if (datos.experience) variables.experience = datos.experience;
  const res = await fetch(CINEPOLIS_TICKET_URL, {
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
