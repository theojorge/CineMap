import { describe, expect, test } from "vitest";
import { compraUrlParaFuncion, esUrlMultiplexPermitida } from "./compra-url";

describe("compraUrlParaFuncion", () => {
  test("Multiplex con df enlaza a la función exacta en su carrito", () => {
    expect(
      compraUrlParaFuncion(
        "Multiplex",
        { df: "182-20261215-195-224735-10" },
        "https://www.multiplex.com.ar",
      ),
    ).toBe("https://multiplex.com.ar/carrito?df=182-20261215-195-224735-10");
  });

  test("Multiplex sin df usa el sitio del cine", () => {
    expect(compraUrlParaFuncion("Multiplex", {}, "https://www.multiplex.com.ar")).toBe(
      "https://www.multiplex.com.ar",
    );
  });

  test("Atlas con df enlaza al carrito de esa función", () => {
    expect(
      compraUrlParaFuncion(
        "Atlas Cines",
        { df: "191-20261006-586-23798-1" },
        "https://www.atlascines.com/",
      ),
    ).toBe("https://www.atlascines.com/carrito?df=191-20261006-586-23798-1");
  });

  test("Atlas sin df usa el sitio del cine", () => {
    expect(compraUrlParaFuncion("Atlas Cines", {}, "https://www.atlascines.com/")).toBe(
      "https://www.atlascines.com/",
    );
  });

  test("otras cadenas usan el sitio del cine", () => {
    expect(
      compraUrlParaFuncion(
        "Cinemark Hoyts",
        { df: "x" },
        "https://www.cinemark.com.ar/cartelera/abasto",
      ),
    ).toBe("https://www.cinemark.com.ar/cartelera/abasto");
  });

  test("Showcase con payload enlaza a la función exacta en VoyAlCine", () => {
    const showcase = JSON.stringify({
      filmId: "6079",
      performanceId: "442475",
      cinemaId: "11",
      showId: "87490A",
      date: "2026-12-16",
    });
    expect(
      compraUrlParaFuncion("Showcase", { showcase }, "https://www.todoshowcase.com/cine/2/haedo"),
    ).toBe(
      "https://entradas.todoshowcase.com/showcase/pelicula" +
        "?filmid=6079&perf=442475&cinema=11&date=2026-12-16&show=87490A",
    );
  });

  test("Showcase sin payload o con payload inválido usa el sitio del cine", () => {
    expect(
      compraUrlParaFuncion("Showcase", {}, "https://www.todoshowcase.com/cine/6/belgrano"),
    ).toBe("https://www.todoshowcase.com/cine/6/belgrano");
    expect(
      compraUrlParaFuncion(
        "Showcase",
        { showcase: "no-json" },
        "https://www.todoshowcase.com/cine/6/belgrano",
      ),
    ).toBe("https://www.todoshowcase.com/cine/6/belgrano");
  });

  test("Cinemark enlaza a la ficha de la película con fecha, formato e idioma", () => {
    const cinemark = JSON.stringify({ cinemaId: 734, sessionId: 96139, corporateFilmId: "109355" });
    expect(
      compraUrlParaFuncion(
        "Cinemark Hoyts",
        { formato: "2D Doblada", cinemark },
        "https://www.cinemark.com.ar/cartelera/caballito",
        {
          fecha: "2026-12-16",
          peliculaUrl: "https://www.cinemark.com.ar/peliculas/avengers-doomsday",
        },
      ),
    ).toBe(
      "https://www.cinemark.com.ar/pelicula/avengers-doomsday" +
        "?date=2026-12-16&format=2D&language=CASTELLANO",
    );

    expect(
      compraUrlParaFuncion(
        "Cinemark Hoyts",
        { formato: "DBOX XD 3D IV Subtitulada", cinemark },
        "https://www.cinemark.com.ar/cartelera/caballito",
        {
          fecha: "2026-12-17",
          peliculaUrl: "https://www.cinemark.com.ar/peliculas/avengers-doomsday",
        },
      ),
    ).toBe(
      "https://www.cinemark.com.ar/pelicula/avengers-doomsday" +
        "?date=2026-12-17&format=DBOX+XD+3D+IV&language=SUBTITULADA",
    );
  });

  test("Cinemark sin URL de película propia usa el sitio del cine", () => {
    expect(
      compraUrlParaFuncion(
        "Cinemark Hoyts",
        { formato: "2D Doblada", cinemark: JSON.stringify({ cinemaId: 734, sessionId: 1 }) },
        "https://www.cinemark.com.ar/cartelera/caballito",
        {
          fecha: "2026-12-16",
          peliculaUrl: "https://cartelera.ar/pelicula/avengers-doomsday",
        },
      ),
    ).toBe("https://www.cinemark.com.ar/cartelera/caballito");
  });

  test("Cinépolis con payload enlaza al mapa de butacas de la función exacta", () => {
    const cinepolis = JSON.stringify({
      sessionId: "185802",
      cinemaVistaId: "1025",
      movieId: "avengers-doomsday",
      cinemaId: "cinepolis-avellaneda-buenos-aires",
    });
    expect(
      compraUrlParaFuncion(
        "Cinépolis",
        { cinepolis, formato: "2D Subtitulada" },
        "https://cinepolis.com/ar?cinema=cinepolis-avellaneda-buenos-aires",
        { fecha: "2026-12-16", peliculaUrl: "https://cinepolis.com/ar?movie=avengers-doomsday" },
      ),
    ).toBe(
      "https://cinepolis.com/ar/asientos" +
        "?cinema=cinepolis-avellaneda-buenos-aires&movie=avengers-doomsday&session=185802",
    );
  });

  test("Cinépolis completa movie y cinema desde las URLs si el payload es viejo", () => {
    const cinepolis = JSON.stringify({ sessionId: "185802", cinemaVistaId: "1025" });
    expect(
      compraUrlParaFuncion(
        "Cinépolis",
        { cinepolis, formato: "2D Subtitulada" },
        "https://cinepolis.com/ar?cinema=cinepolis-avellaneda-buenos-aires",
        { fecha: "2026-12-16", peliculaUrl: "https://cinepolis.com/ar?movie=avengers-doomsday" },
      ),
    ).toBe(
      "https://cinepolis.com/ar/asientos" +
        "?cinema=cinepolis-avellaneda-buenos-aires&movie=avengers-doomsday&session=185802",
    );
  });

  test("Cinépolis sin datos suficientes usa el sitio del cine", () => {
    expect(
      compraUrlParaFuncion(
        "Cinépolis",
        { cinepolis: "no-json" },
        "https://cinepolis.com/ar?cinema=cinepolis-avellaneda-buenos-aires",
      ),
    ).toBe("https://cinepolis.com/ar?cinema=cinepolis-avellaneda-buenos-aires");
  });
});

describe("esUrlMultiplexPermitida", () => {
  test("acepta páginas https de Multiplex", () => {
    expect(esUrlMultiplexPermitida("https://www.multiplex.com.ar/pelicula/duna")).toBe(true);
    expect(esUrlMultiplexPermitida("https://multiplex.com.ar/pelicula/duna")).toBe(true);
    expect(esUrlMultiplexPermitida("https://ventas.cinemultiplex.com.ar/funcion?df=1")).toBe(false);
  });

  test("rechaza otros dominios, http y URLs inválidas", () => {
    expect(esUrlMultiplexPermitida("https://evil.com/multiplex.com.ar")).toBe(false);
    expect(esUrlMultiplexPermitida("http://multiplex.com.ar/pelicula")).toBe(false);
    expect(esUrlMultiplexPermitida("https://multiplex.com.ar.evil.com/")).toBe(false);
    expect(esUrlMultiplexPermitida("https://127.0.0.1/")).toBe(false);
    expect(esUrlMultiplexPermitida("no-es-url")).toBe(false);
  });
});
