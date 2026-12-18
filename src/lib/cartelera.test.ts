import { describe, expect, test } from "vitest";
import {
  agruparPorCine,
  buscarCines,
  buscarPeliculas,
  filtrarShowtimes,
  FILTROS_FUNCIONES_DEFAULT,
  obtenerShowtimes,
  slugsConPelicula,
  slugsQueMatchean,
} from "./cartelera";
import type { Cine } from "./cines/types";

const cine = (slug: string, nombre: string, cadena: string): Cine => ({
  slug,
  cadena,
  nombre,
  zona: "CABA",
  direccion: "Calle 123",
  lat: -34.6,
  lng: -58.4,
  sitioWeb: "https://example.com",
  carteleraUrl: "https://example.com",
  peliculas: [],
});

const FUNCION_BASE = {
  horario: "23:30",
  formato: "2D Subtitulada",
  compraUrl: "https://example.com",
  precio_general: 10000,
};

const CINES: Cine[] = [
  {
    ...cine("cine-a", "Cine A", "Cinemark Hoyts"),
    peliculas: [
      {
        titulo: "DUNA: PARTE TRES",
        url: "https://example.com/duna",
        imagen: "/posters/duna.jpg",
        funciones: [
          { ...FUNCION_BASE, horario: "23:30", formato: "2D Doblada", precio_general: 20000 },
          { ...FUNCION_BASE, horario: "23:10", formato: "2D Subtitulada", precio_general: 15000 },
        ],
      },
    ],
  },
  {
    ...cine("cine-b", "Cine B", "Showcase"),
    peliculas: [
      {
        titulo: "Duna: Parte Tres",
        url: "https://example.com/duna-b",
        imagen: "/posters/duna-b.jpg",
        funciones: [{ ...FUNCION_BASE, formato: "IMAX Subtitulada", precio_general: 25000 }],
      },
    ],
  },
  {
    ...cine("cine-c", "Cine C", "Multiplex"),
    peliculas: [
      {
        titulo: "Avengers: Doomsday",
        url: "https://example.com/avengers",
        funciones: [{ ...FUNCION_BASE, formato: "3D Doblada" }],
      },
    ],
  },
];

// Fecha futura: no filtra por horario actual.
const MANANA = "2999-01-01";

describe("búsqueda y agrupación de títulos", () => {
  test("buscarPeliculas agrupa variantes de mayúsculas como una sola película", () => {
    const resultados = buscarPeliculas(CINES, "duna");
    expect(resultados).toHaveLength(1);
    expect(resultados[0].movieKey).toBe("duna parte tres");
    // Variante con más funciones (2 en cine-a) como título canónico.
    expect(resultados[0].movieTitle).toBe("DUNA: PARTE TRES");
  });

  test("obtenerShowtimes incluye funciones de todas las variantes de título", () => {
    const resumen = obtenerShowtimes(CINES, "duna parte tres", MANANA);
    expect(resumen.showtimes).toHaveLength(3);
    expect(resumen.cineCount).toBe(2);
    expect(resumen.movieTitle).toBe("DUNA: PARTE TRES");
    // Ordenadas por horario.
    expect(resumen.showtimes.map((s) => s.funcion.horario)).toEqual(["23:10", "23:30", "23:30"]);
  });

  test("slugsConPelicula devuelve los cines con la película normalizada", () => {
    expect([...slugsConPelicula(CINES, "duna parte tres", MANANA)].sort()).toEqual([
      "cine-a",
      "cine-b",
    ]);
  });

  test("slugsQueMatchean encuentra por película y por datos de cine", () => {
    expect([...slugsQueMatchean(CINES, "avengers")]).toEqual(["cine-c"]);
    expect([...slugsQueMatchean(CINES, "showcase")]).toEqual(["cine-b"]);
  });

  test("buscarCines busca por nombre, cadena, zona y dirección", () => {
    expect(buscarCines(CINES, "showcase").map((r) => r.cine.slug)).toEqual(["cine-b"]);
    expect(buscarCines(CINES, "calle 123")).toHaveLength(3);
    expect(buscarCines(CINES, "zzz")).toHaveLength(0);
  });
});

describe("filtros y orden de funciones", () => {
  const showtimes = obtenerShowtimes(CINES, "duna parte tres", MANANA).showtimes;

  test("filtra por cadena, idioma, formato y ordena por precio", () => {
    expect(
      filtrarShowtimes(showtimes, { ...FILTROS_FUNCIONES_DEFAULT, cadena: "Showcase" }),
    ).toHaveLength(1);
    expect(
      filtrarShowtimes(showtimes, { ...FILTROS_FUNCIONES_DEFAULT, idioma: "sub" }),
    ).toHaveLength(2);
    expect(
      filtrarShowtimes(showtimes, { ...FILTROS_FUNCIONES_DEFAULT, formato: "imax" }),
    ).toHaveLength(1);
    expect(
      filtrarShowtimes(showtimes, { ...FILTROS_FUNCIONES_DEFAULT, formato: "2d" }),
    ).toHaveLength(2);

    const porPrecio = filtrarShowtimes(showtimes, {
      ...FILTROS_FUNCIONES_DEFAULT,
      orden: "precio",
    });
    expect(porPrecio.map((s) => s.funcion.precio_general)).toEqual([15000, 20000, 25000]);
  });

  test("agruparPorCine agrupa funciones por cine", () => {
    const grupos = agruparPorCine(showtimes, "hora");
    expect(grupos).toHaveLength(2);
    expect(grupos[0].showtimes).toHaveLength(2);
  });

  test("ordenar por cine agrupa por cadena y luego por nombre de cine", () => {
    const cines = [
      {
        ...cine("cine-z", "Zeta", "Showcase"),
        peliculas: [
          {
            titulo: "Test",
            url: "https://example.com/test",
            funciones: [{ ...FUNCION_BASE, horario: "09:00" }],
          },
        ],
      },
      {
        ...cine("cine-b", "Beta", "Cinemark Hoyts"),
        peliculas: [
          {
            titulo: "Test",
            url: "https://example.com/test",
            funciones: [{ ...FUNCION_BASE, horario: "10:00" }],
          },
        ],
      },
      {
        ...cine("cine-a", "Alfa", "Cinemark Hoyts"),
        peliculas: [
          {
            titulo: "Test",
            url: "https://example.com/test",
            funciones: [{ ...FUNCION_BASE, horario: "12:00" }],
          },
        ],
      },
    ];
    const delTest = obtenerShowtimes(cines, "test", MANANA).showtimes;
    const grupos = agruparPorCine(delTest, "cine");
    expect(grupos.map((g) => g.cine.nombre)).toEqual(["Alfa", "Beta", "Zeta"]);
  });
});
