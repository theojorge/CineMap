import { describe, expect, test } from "vitest";
import { esCineCinepolis, mapearAsientosCinepolis, parseDatosFuncionCinepolis } from "./cinepolis";

const LAYOUT = {
  areas: [
    {
      rowCount: 2,
      columnCount: 4,
      description: "Tradicional",
      areaCategoryCode: "0000000003",
      rows: [
        {
          physicalName: "B",
          seats: [
            {
              id: "1",
              status: "Empty",
              seatStyle: "Normal",
              position: { columnIndex: 0, rowIndex: 1 },
            },
            {
              id: "2",
              status: "Sold",
              seatStyle: "Normal",
              position: { columnIndex: 1, rowIndex: 1 },
            },
          ],
        },
        {
          physicalName: "A",
          seats: [
            {
              id: "1",
              status: "Empty",
              seatStyle: "SofaLeft",
              position: { columnIndex: 1, rowIndex: 2 },
            },
            {
              id: "2",
              status: "Special",
              seatStyle: "SofaRight",
              position: { columnIndex: 2, rowIndex: 2 },
            },
            { id: "3", status: "Broken", position: { columnIndex: 3, rowIndex: 2 } },
          ],
        },
        { physicalName: null, seats: [] },
      ],
    },
  ],
  areaCategories: [{ areaCategoryCode: "0000000003", name: "Tradicional", capacity: "1" }],
};

describe("esCineCinepolis", () => {
  test("reconoce Cinépolis con y sin tilde", () => {
    expect(esCineCinepolis("Cinépolis")).toBe(true);
    expect(esCineCinepolis("cinepolis")).toBe(true);
    expect(esCineCinepolis("CINÉPOLIS")).toBe(true);
    expect(esCineCinepolis("Cinemark Hoyts")).toBe(false);
    expect(esCineCinepolis("Showcase")).toBe(false);
  });
});

describe("parseDatosFuncionCinepolis", () => {
  test("parsea sessionId, cinemaVistaId y experience opcional", () => {
    const datos = parseDatosFuncionCinepolis(
      JSON.stringify({ sessionId: "27730", cinemaVistaId: "2011", experience: "VIP" }),
    );
    expect(datos).toEqual({ sessionId: "27730", cinemaVistaId: "2011", experience: "VIP" });
  });

  test("acepta ids numéricos convertidos a string", () => {
    expect(
      parseDatosFuncionCinepolis(JSON.stringify({ sessionId: 27730, cinemaVistaId: 2011 })),
    ).toEqual({
      sessionId: "27730",
      cinemaVistaId: "2011",
      experience: undefined,
    });
  });

  test("conserva movieId y cinemaId para el link de compra", () => {
    expect(
      parseDatosFuncionCinepolis(
        JSON.stringify({
          sessionId: "185802",
          cinemaVistaId: "1025",
          movieId: "avengers-doomsday",
          cinemaId: "cinepolis-avellaneda-buenos-aires",
        }),
      ),
    ).toEqual({
      sessionId: "185802",
      cinemaVistaId: "1025",
      experience: undefined,
      movieId: "avengers-doomsday",
      cinemaId: "cinepolis-avellaneda-buenos-aires",
    });
  });

  test("devuelve null si faltan ids o el JSON es inválido", () => {
    expect(parseDatosFuncionCinepolis(null)).toBeNull();
    expect(parseDatosFuncionCinepolis("")).toBeNull();
    expect(parseDatosFuncionCinepolis("no-json")).toBeNull();
    expect(parseDatosFuncionCinepolis(JSON.stringify({ sessionId: "1" }))).toBeNull();
    expect(parseDatosFuncionCinepolis(JSON.stringify({ cinemaVistaId: "1" }))).toBeNull();
  });
});

describe("mapearAsientosCinepolis", () => {
  test("mapea áreas, filas, coordenadas y disponibilidad", () => {
    const butacas = mapearAsientosCinepolis(LAYOUT);
    expect(butacas).toHaveLength(5);
    const porNombre = new Map(butacas.map((b) => [b.Nombre, b]));
    expect(porNombre.get("B-1")).toMatchObject({
      Nombre: "B-1",
      X: "0",
      Y: "-1",
      Disponible: "available",
      NombreZona: "Tradicional",
      Fila: "B",
    });
    // La fila A debe quedar arriba (Y menor) que la B, cerca de la pantalla.
    expect(Number(porNombre.get("A-1")?.Y)).toBeLessThan(Number(porNombre.get("B-1")?.Y));
    expect(porNombre.get("B-2")).toMatchObject({ Nombre: "B-2", Disponible: "sold" });
    // Special y Broken se muestran ocupadas; Empty disponible.
    expect(porNombre.get("A-1")?.Disponible).toBe("available");
    expect(porNombre.get("A-2")?.Disponible).toBe("sold");
    expect(porNombre.get("A-3")?.Disponible).toBe("sold");
  });

  test("devuelve lista vacía si el layout es inválido", () => {
    expect(mapearAsientosCinepolis(null)).toEqual([]);
    expect(mapearAsientosCinepolis({})).toEqual([]);
    expect(mapearAsientosCinepolis({ areas: [] })).toEqual([]);
  });

  test("desambigua zonas con el mismo nombre", () => {
    const layout = {
      areas: [
        LAYOUT.areas[0],
        {
          ...LAYOUT.areas[0],
          rows: [
            {
              physicalName: "A",
              seats: [{ id: "1", status: "Empty", position: { columnIndex: 0, rowIndex: 0 } }],
            },
          ],
        },
      ],
      areaCategories: LAYOUT.areaCategories,
    };
    const butacas = mapearAsientosCinepolis(layout);
    expect(new Set(butacas.map((b) => b.NombreZona))).toEqual(
      new Set(["Tradicional", "Tradicional 2"]),
    );
  });
});
