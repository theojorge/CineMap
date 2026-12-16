/**
 * Prioriza el precio por función (obtenido de la fuente directa o del
 * fallback de cartelera para esa fecha) sobre el tarifario por formato.
 */
export function resolverPrecioFuncion(
  precioFuncion: number | null | undefined,
  precioTarifario: number | undefined,
): number | undefined {
  return typeof precioFuncion === "number" ? precioFuncion : precioTarifario;
}
