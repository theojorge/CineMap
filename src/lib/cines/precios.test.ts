import { describe, expect, test } from "vitest";
import { resolverPrecioFuncion } from "./precios";

describe("resolverPrecioFuncion", () => {
  test("usa el precio de la función cuando existe", () => {
    expect(resolverPrecioFuncion(8000, 15000)).toBe(8000);
  });

  test("cae al tarifario cuando la función no tiene precio", () => {
    expect(resolverPrecioFuncion(null, 15000)).toBe(15000);
    expect(resolverPrecioFuncion(undefined, 15000)).toBe(15000);
  });

  test("mantiene cero como precio válido", () => {
    expect(resolverPrecioFuncion(0, 15000)).toBe(0);
  });
});
