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
 * Pide el mapa de butacas de Cinépolis directamente desde el navegador.
 *
 * La API pública permite CORS para nuestro origen y usa una API key pública
 * del frontend de Cinépolis. Se usa como flujo principal en producción porque
 * Cloudflare bloquea la IP de Vercel (serverless y rewrites) con 403.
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
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    throw new Error(`Cinépolis Seats: ${res.status}`);
  }
  let json: RespuestaSeatsCinepolis;
  try {
    json = (await res.json()) as RespuestaSeatsCinepolis;
  } catch {
    throw new Error("Cinépolis Seats: respuesta inválida");
  }
  if (json.errors?.length) {
    throw new Error(`Cinépolis: ${json.errors[0]?.message ?? "error al pedir butacas"}`);
  }
  const butacas = mapearAsientosCinepolis(json.data?.seats?.seatLayoutData);
  if (butacas.length === 0) {
    throw new Error("Cinépolis no devolvió butacas para esta función");
  }
  return butacas;
}
