import { describe, expect, test } from "vitest";
import type { Butaca } from "./butacas";
import {
  agruparPorSala,
  calcularPitchX,
  construirMapaSala,
  SEAT_GAP,
  SEAT_W,
} from "./butacas-layout";

function butaca(partial: Partial<Butaca> & Pick<Butaca, "X" | "Y" | "Id">): Butaca {
  return {
    Nombre: partial.Id,
    Disponible: "available",
    Test: "0",
    Naranja: "",
    EsZonaPrincipal: "",
    Zona: "1",
    NombreZona: "Sala 1",
    ...partial,
  };
}

describe("agruparPorSala", () => {
  test("junta zonas distintas que pertenecen a la misma sala", () => {
    const grupos = agruparPorSala([
      butaca({ X: "1", Y: "0", Id: "a", Sala: "Sala 4", NombreZona: "Sala 4 Butacas Standar" }),
      butaca({ X: "2", Y: "0", Id: "b", Sala: "Sala 4", NombreZona: "Sala 4 Butacas Comfort" }),
      butaca({ X: "1", Y: "1", Id: "c", Sala: "Sala 5", NombreZona: "Sala 5" }),
    ]);
    expect([...grupos.keys()]).toEqual(["Sala 4", "Sala 5"]);
    expect(grupos.get("Sala 4")).toHaveLength(2);
    expect(grupos.get("Sala 5")).toHaveLength(1);
  });
});

describe("calcularPitchX", () => {
  test("promedia saltos cercanos para absorber jitter de 1px", () => {
    const pitch = calcularPitchX([
      [100, 130, 160],
      [101, 130, 161],
    ]);
    expect(pitch).toBeGreaterThan(29);
    expect(pitch).toBeLessThan(31);
  });

  test("con coordenadas de grilla devuelve 1", () => {
    expect(
      calcularPitchX([
        [0, 1, 2],
        [0, 2],
      ]),
    ).toBe(1);
  });
});

describe("construirMapaSala", () => {
  test("conserva pasillos y alinea columnas aunque haya jitter", () => {
    const mapa = construirMapaSala("Sala 4", [
      butaca({ X: "100", Y: "0", Id: "1-1", Fila: "1", Sala: "Sala 4" }),
      butaca({ X: "130", Y: "0", Id: "1-2", Fila: "1", Sala: "Sala 4" }),
      butaca({ X: "101", Y: "1", Id: "2-1", Fila: "2", Sala: "Sala 4" }),
      butaca({ X: "191", Y: "1", Id: "2-2", Fila: "2", Sala: "Sala 4" }),
    ]);
    expect(mapa.filas.map((f) => f.etiqueta)).toEqual(["1", "2"]);
    const fila1 = mapa.filas[0].butacas;
    const fila2 = mapa.filas[1].butacas;
    // La segunda butaca de la fila 1 está a un pitch de la primera.
    expect(fila1[1].left - fila1[0].left).toBeCloseTo(SEAT_W + SEAT_GAP, 1);
    // La fila 2 tiene un pasillo: la segunda butaca está dos pitches más lejos.
    expect(fila2[1].left - fila2[0].left).toBeCloseTo(3 * (SEAT_W + SEAT_GAP), 0);
    // El jitter de 1px no corre la fila 2 una columna entera.
    expect(Math.abs(fila2[0].left - fila1[0].left)).toBeLessThan(2);
  });
});
