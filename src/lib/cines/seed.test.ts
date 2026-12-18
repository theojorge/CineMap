import { describe, expect, test } from "vitest";
import { CINES } from "./seed";

describe("seed de cines", () => {
  test("tiene 42 cines con slugs únicos", () => {
    expect(CINES).toHaveLength(42);
    expect(new Set(CINES.map((c) => c.slug)).size).toBe(CINES.length);
  });

  test("todas las coordenadas están dentro de CABA/GBA y no están duplicadas", () => {
    for (const cine of CINES) {
      expect(cine.lat, cine.slug).toBeGreaterThan(-35.1);
      expect(cine.lat, cine.slug).toBeLessThan(-34.1);
      expect(cine.lng, cine.slug).toBeGreaterThan(-59.4);
      expect(cine.lng, cine.slug).toBeLessThan(-58.0);
    }
    const claves = CINES.map((c) => `${c.lat},${c.lng}`);
    expect(new Set(claves).size).toBe(CINES.length);
  });
});
