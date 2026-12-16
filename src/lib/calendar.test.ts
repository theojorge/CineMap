import { describe, expect, test } from "vitest";
import { urlGoogleCalendar } from "./calendar";

const funcion = {
  horario: "20:30",
  formato: "2D Subtitulada",
  compraUrl: "https://example.com",
  precio_general: 18000,
};

describe("urlGoogleCalendar", () => {
  test("convierte hora argentina a UTC y arma el link de Google Calendar", () => {
    const url = new URL(
      urlGoogleCalendar({
        fecha: "2026-12-16",
        funcion,
        movieTitle: "Duna: Parte Tres",
        cineName: "Cinemark Palermo",
        cineDireccion: "Beruti 3399",
      }),
    );
    expect(url.origin + url.pathname).toBe(
      "https://calendar.google.com/calendar/render",
    );
    expect(url.searchParams.get("action")).toBe("TEMPLATE");
    expect(url.searchParams.get("text")).toBe("Duna: Parte Tres — Cinemark Palermo");
    expect(url.searchParams.get("dates")).toBe(
      "20261216T233000Z/20261217T014500Z",
    );
    expect(url.searchParams.get("location")).toBe("Cinemark Palermo, Beruti 3399");
    expect(url.searchParams.get("details")).toContain("Duna: Parte Tres (2D Subtitulada)");
    expect(url.searchParams.get("details")).toContain("Entrada general: $18000");
    expect(url.searchParams.get("ctz")).toBe("America/Argentina/Buenos_Aires");
  });

  test("codifica correctamente títulos con caracteres especiales y sin dirección", () => {
    const url = new URL(
      urlGoogleCalendar({
        fecha: "2026-12-16",
        funcion,
        movieTitle: "Título, con; signos & más",
        cineName: "Cine",
      }),
    );
    expect(url.searchParams.get("text")).toBe("Título, con; signos & más — Cine");
    expect(url.searchParams.get("location")).toBe("Cine");
  });
});
