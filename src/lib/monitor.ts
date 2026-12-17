const enviados = new Set<string>();
const MAX_EVENTOS = 20;

/**
 * Envía un error al endpoint /api/monitor para que quede en los logs de Vercel
 * (y, si está configurado MONITOR_WEBHOOK_URL, en Slack/Discord).
 * Deduplica por mensaje para no inundar en un mismo render.
 */
export function reportarError(
  tipo: string,
  error: unknown,
  contexto?: Record<string, unknown>,
): void {
  if (typeof window === "undefined") return;
  const message =
    error instanceof Error ? error.message : typeof error === "string" ? error : "Error desconocido";
  const clave = `${tipo}:${message}`.slice(0, 300);
  if (enviados.has(clave) || enviados.size >= MAX_EVENTOS) return;
  enviados.add(clave);
  const payload = {
    type: tipo,
    message,
    stack: error instanceof Error ? error.stack : undefined,
    url: window.location.href,
    context: contexto,
  };
  try {
    void fetch("/api/monitor", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Si falla el reporte no debe romper la UI.
  }
}
