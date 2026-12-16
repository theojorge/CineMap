import { describe, expect, test } from "vitest";
import {
  esCineShowcase,
  mapearButacasShowcase,
  parseDatosFuncionShowcase,
} from "./showcase";

describe("esCineShowcase", () => {
  test("reconoce Showcase", () => {
    expect(esCineShowcase("Showcase")).toBe(true);
    expect(esCineShowcase("SHOWCASE")).toBe(true);
    expect(esCineShowcase("Cinépolis")).toBe(false);
    expect(esCineShowcase("Multiplex")).toBe(false);
  });
});

describe("parseDatosFuncionShowcase", () => {
  test("parsea el payload con ids string y fecha", () => {
    const raw = JSON.stringify({
      filmId: "6079",
      performanceId: "442475",
      cinemaId: "11",
      showId: "87490A",
      date: "2026-12-16",
    });
    expect(parseDatosFuncionShowcase(raw)).toEqual({
      filmId: "6079",
      performanceId: "442475",
      cinemaId: "11",
      showId: "87490A",
      date: "2026-12-16",
    });
  });

  test("convierte ids numéricos a string", () => {
    expect(
      parseDatosFuncionShowcase(
        JSON.stringify({
          filmId: 6079,
          performanceId: 442475,
          cinemaId: 11,
          showId: "87490A",
          date: "2026-12-16",
        }),
      ),
    ).toMatchObject({ filmId: "6079", performanceId: "442475", cinemaId: "11" });
  });

  test("devuelve null si faltan datos o la fecha es inválida", () => {
    expect(parseDatosFuncionShowcase(null)).toBeNull();
    expect(parseDatosFuncionShowcase("")).toBeNull();
    expect(parseDatosFuncionShowcase("no-json")).toBeNull();
    expect(
      parseDatosFuncionShowcase(
        JSON.stringify({ filmId: "1", performanceId: "2", cinemaId: "3", showId: "X" }),
      ),
    ).toBeNull();
    expect(
      parseDatosFuncionShowcase(
        JSON.stringify({
          filmId: "1",
          performanceId: "2",
          cinemaId: "3",
          showId: "X",
          date: "16/12/2026",
        }),
      ),
    ).toBeNull();
  });
});

describe("mapearButacasShowcase", () => {
  const HTML = `
    <table id="ctl00_Contenido_tblMap" class="data_table">
      <tr><td></td><td></td><td></td><td></td><td></td></tr>
      <tr>
        <td></td>
        <td></td>
        <td><input type="image" name="ctl00$Contenido$1" title="F1-A1" src="img/AvSeat.jpg" /></td>
        <td><input type="image" name="ctl00$Contenido$2" title="F1-A2" src="img/SoldSeat.jpg" disabled="disabled" /></td>
        <td><input type="image" name="ctl00$Contenido$3" title="F1-A3" src="img/HandSeat.jpg" /></td>
        <td><input type="image" name="ctl00$Contenido$4" title="F1-A4" src="img/NotAvSeat.jpg" disabled /></td>
      </tr>
      <tr>
        <td></td>
        <td></td>
        <td></td>
        <td><input type="image" name="ctl00$Contenido$5" title="F2-A2" src="img/AvSeat.jpg" /></td>
      </tr>
    </table>
  `;

  test("mapea asientos con coordenadas de tabla y estados", () => {
    const butacas = mapearButacasShowcase(HTML);
    expect(butacas).toHaveLength(5);
    const porNombre = new Map(butacas.map((b) => [b.Nombre, b]));
    expect(porNombre.get("F1-A1")).toMatchObject({
      X: "2",
      Y: "1",
      Disponible: "available",
      NombreZona: "General",
    });
    expect(porNombre.get("F1-A2")?.Disponible).toBe("sold");
    expect(porNombre.get("F1-A3")?.Disponible).toBe("available");
    expect(porNombre.get("F1-A4")?.Disponible).toBe("sold");
    expect(porNombre.get("F2-A2")).toMatchObject({ X: "3", Y: "2", Disponible: "available" });
  });

  test("devuelve lista vacía si no existe la tabla del mapa", () => {
    expect(mapearButacasShowcase("<html><body>sin mapa</body></html>")).toEqual([]);
  });
});
