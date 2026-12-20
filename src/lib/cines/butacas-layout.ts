import type { Butaca } from "./butacas";

export const SEAT_W = 20;
export const SEAT_H = 18;
export const SEAT_GAP = 3;
export const ROW_LABEL_W = 16;
export const ROW_LABEL_GAP = 8;

export type ButacaEnMapa = {
  butaca: Butaca;
  left: number;
};

export type FilaMapa = {
  y: number;
  etiqueta: string;
  butacas: ButacaEnMapa[];
};

export type MapaSala = {
  sala: string;
  filas: FilaMapa[];
  ancho: number;
};

/**
 * Agrupa las butacas por sala física. Si el proveedor no expone una sala
 * explícita, se usa la zona como hasta ahora.
 */
export function agruparPorSala(butacas: Butaca[]): Map<string, Butaca[]> {
  const grupos = new Map<string, Butaca[]>();
  for (const butaca of butacas) {
    const sala = (butaca.Sala || butaca.NombreZona || "General").trim() || "General";
    const lista = grupos.get(sala);
    if (lista) lista.push(butaca);
    else grupos.set(sala, [butaca]);
  }
  return grupos;
}

/**
 * Calcula la separación horizontal entre butacas consecutivas ("pitch").
 * Toma el salto mínimo positivo y promedia los saltos cercanos para absorber
 * el jitter de 1px que traen algunos mapas (ej. Multiplex 467 vs 468).
 */
export function calcularPitchX(filasX: number[][]): number {
  const diffs: number[] = [];
  for (const xs of filasX) {
    const ordenadas = [...xs].sort((a, b) => a - b);
    for (let i = 1; i < ordenadas.length; i++) {
      const d = ordenadas[i] - ordenadas[i - 1];
      if (d > 0.001) diffs.push(d);
    }
  }
  if (diffs.length === 0) return 1;
  const minimo = Math.min(...diffs);
  const cercanos = diffs.filter((d) => d <= minimo * 1.5);
  const promedio = cercanos.reduce((acc, d) => acc + d, 0) / cercanos.length;
  return promedio > 0 ? promedio : 1;
}

/**
 * Construye el mapa de una sala preservando coordenadas reales: las filas se
 * ordenan por Y ascendente (arriba = pantalla) y las columnas se posicionan de
 * forma proporcional al X original, conservando pasillos y corrimientos.
 */
export function construirMapaSala(sala: string, butacas: Butaca[]): MapaSala {
  const porFila = new Map<number, Butaca[]>();
  for (const butaca of butacas) {
    const x = Number(butaca.X);
    const y = Number(butaca.Y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const fila = porFila.get(y);
    if (fila) fila.push(butaca);
    else porFila.set(y, [butaca]);
  }

  const ys = [...porFila.keys()].sort((a, b) => a - b);
  if (ys.length === 0) return { sala, filas: [], ancho: 0 };

  const filasX = ys.map((y) => (porFila.get(y) ?? []).map((b) => Number(b.X)));
  const pitch = calcularPitchX(filasX);
  const todasX = filasX.flat();
  const minX = Math.min(...todasX);
  const maxX = Math.max(...todasX);
  const unidad = SEAT_W + SEAT_GAP;
  const ancho = ((maxX - minX) / pitch) * unidad + SEAT_W;

  const filas: FilaMapa[] = ys.map((y) => {
    const asientos = porFila.get(y) ?? [];
    const etiqueta = asientos.find((b) => b.Fila)?.Fila ?? "";
    return {
      y,
      etiqueta,
      butacas: asientos
        .map((butaca) => ({
          butaca,
          left: ((Number(butaca.X) - minX) / pitch) * unidad,
        }))
        .sort((a, b) => a.left - b.left),
    };
  });

  return { sala, filas, ancho: Math.round(ancho * 100) / 100 };
}
