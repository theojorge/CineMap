import { describe, expect, test } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const DIR = join(process.cwd(), "public", "cartelera");
const TIME_RE = /^([01]?\d|2[0-3]):[0-5]\d$/;

function fechaAR() {
  const partes = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Argentina/Buenos_Aires",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .formatToParts(new Date())
    .filter((p) => p.type !== "literal");
  const datos = Object.fromEntries(partes.map((p) => [p.type, p.value]));
  return `${datos.year}-${datos.month}-${datos.day}`;
}

const archivos = readdirSync(DIR).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f));

describe("integridad de los JSON de cartelera", () => {
  test("hay archivos de cartelera para validar", () => {
    expect(archivos.length).toBeGreaterThan(0);
  });

  for (const archivo of archivos) {
    test(`${archivo} tiene estructura válida, cines y horarios correctos`, () => {
      const datos = JSON.parse(readFileSync(join(DIR, archivo), "utf8")) as Array<{
        slug: string;
        peliculas: Array<{
          titulo: string;
          funciones: Array<{ horario: string; formato: string }>;
        }>;
      }>;
      const fecha = archivo.slice(0, 10);
      const esPasado = fecha < fechaAR();
      expect(Array.isArray(datos)).toBe(true);
      // Las fechas nuevas/futuras pueden publicar todavía sólo algunos cines
      // y horarios (ver validate_cartelera.py); pedimos una sanidad mínima y
      // los mínimos completos cuando la fecha ya tiene cartelera amplia.
      // Un día pasado puede quedar vacío si el scanner ya filtró todas sus
      // funciones y todavía no lo borró; se limpia en la próxima corrida.
      expect(datos.length).toBeGreaterThanOrEqual(5);
      let funciones = 0;
      for (const cine of datos) {
        expect(typeof cine.slug).toBe("string");
        expect(Array.isArray(cine.peliculas)).toBe(true);
        for (const pelicula of cine.peliculas) {
          expect(pelicula.titulo.length).toBeGreaterThan(0);
          for (const funcion of pelicula.funciones) {
            funciones++;
            expect(funcion.horario).toMatch(TIME_RE);
            expect(funcion.formato.length).toBeGreaterThan(0);
          }
        }
      }
      if (esPasado) return;
      if (datos.length < 25) {
        expect(funciones).toBeGreaterThanOrEqual(20);
      } else {
        expect(funciones).toBeGreaterThan(100);
      }
    });
  }
});
