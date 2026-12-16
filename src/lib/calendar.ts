import type { Funcion } from "./cines/types";

function fechaHoraUtc(fechaISO: string, horario: string, minutosExtra = 0): string {
  const [y, m, d] = fechaISO.split("-").map(Number);
  const [hh, mm] = horario.split(":").map(Number);
  // Argentina es UTC-3 todo el año (sin horario de verano).
  const utc = new Date(Date.UTC(y, m - 1, d, hh + 3, (mm || 0) + minutosExtra, 0));
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${utc.getUTCFullYear()}${pad(utc.getUTCMonth() + 1)}${pad(utc.getUTCDate())}` +
    `T${pad(utc.getUTCHours())}${pad(utc.getUTCMinutes())}${pad(utc.getUTCSeconds())}Z`
  );
}

export type DatosEventoCalendario = {
  fecha: string;
  funcion: Funcion;
  movieTitle: string;
  cineName: string;
  cineDireccion?: string;
  duracionMinutos?: number;
};

/** Genera el link para crear el evento de la función en Google Calendar. */
export function urlGoogleCalendar({
  fecha,
  funcion,
  movieTitle,
  cineName,
  cineDireccion,
  duracionMinutos = 135,
}: DatosEventoCalendario): string {
  const inicio = fechaHoraUtc(fecha, funcion.horario);
  const fin = fechaHoraUtc(fecha, funcion.horario, duracionMinutos);
  const ubicacion = cineDireccion ? `${cineName}, ${cineDireccion}` : cineName;
  const descripcion = [
    `${movieTitle} (${funcion.formato})`,
    funcion.precio_general ? `Entrada general: $${funcion.precio_general}` : "",
    "Generado por CineMap",
  ]
    .filter(Boolean)
    .join(" - ");

  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: `${movieTitle} — ${cineName}`,
    dates: `${inicio}/${fin}`,
    location: ubicacion,
    details: descripcion,
    ctz: "America/Argentina/Buenos_Aires",
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}
