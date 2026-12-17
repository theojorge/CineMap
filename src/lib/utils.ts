import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import type { Cine, CineSeed } from "@/lib/cines/types";

const AR_TZ = "America/Argentina/Buenos_Aires";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function todayAR(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: AR_TZ,
  }).format(new Date());
}

/** Minutes since midnight in Argentina. */
export function nowMinutesAR(now: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: AR_TZ,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const hours = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  const minutes = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
  const h = hours === 24 ? 0 : hours;
  return h * 60 + minutes;
}

/** Parse "HH:MM" into minutes since midnight. */
export function parseHorarioMinutes(horario: string): number | null {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(horario.trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

/**
 * Keep showtimes that haven't started yet for today in Argentina.
 * Other dates (Mañana, etc.) keep all times.
 */
export function isUpcomingFuncion(
  horario: string,
  dateISO: string,
  now: Date = new Date(),
): boolean {
  if (dateISO !== todayAR()) return true;
  const showMins = parseHorarioMinutes(horario);
  if (showMins === null) return true;
  return showMins > nowMinutesAR(now);
}

export function addDaysISO(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function formatDayLabel(iso: string, today: string): string {
  if (iso === today) return "Hoy";
  if (iso === addDaysISO(today, 1)) return "Mañana";
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat("es-AR", {
    weekday: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(dt);
}

export function countFunciones(cine: Cine | CineSeed): number {
  if (!("peliculas" in cine) || !cine.peliculas) return 0;
  return cine.peliculas.reduce((n, p) => n + p.funciones.length, 0);
}

/**
 * Normaliza texto para búsquedas y comparaciones: sin acentos, minúsculas y
 * sólo caracteres alfanuméricos separados por un espacio.
 */
export function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function formatPrice(price: number): string {
  return new Intl.NumberFormat("es-AR", {
    style: "currency",
    currency: "ARS",
    maximumFractionDigits: 0,
  }).format(price);
}

export function shortFormat(formato: string): string {
  return formato
    .replace(/subtitulada/i, "SUB")
    .replace(/doblada/i, "DOB")
    .replace(/castellano/i, "CAST");
}

export function formatUpdatedAt(iso: string | undefined): string | undefined {
  if (!iso) return undefined;
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return undefined;
  return new Intl.DateTimeFormat("es-AR", {
    timeZone: AR_TZ,
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(dt);
}

export function formatFullDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat("es-AR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(dt);
}

export function distanciaKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function formatDistancia(km: number): string {
  if (km < 1) return `${Math.round(km * 1000)} m`;
  return `${km.toFixed(1).replace(".", ",")} km`;
}

/** Valida una fecha ISO YYYY-MM-DD (y que exista en el calendario). */
export function esFechaISO(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * Devuelve el enlace de Google Maps para llegar a un cine.
 */
export function googleMapsUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
}