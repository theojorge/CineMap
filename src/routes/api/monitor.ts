import { createFileRoute } from "@tanstack/react-router";

function limpiar(valor: unknown, max: number): string {
  return typeof valor === "string" ? valor.slice(0, max) : "";
}

export const Route = createFileRoute("/api/monitor")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        let body: unknown;
        try {
          body = await request.json();
        } catch {
          return Response.json({ ok: false, error: "JSON inválido" }, { status: 400 });
        }
        const data =
          typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
        const evento = {
          type: limpiar(data.type, 80) || "client_error",
          message: limpiar(data.message, 2000),
          stack: limpiar(data.stack, 4000),
          url: limpiar(data.url, 1000),
          context: limpiar(
            data.context === undefined ? "" : JSON.stringify(data.context),
            4000,
          ),
          at: new Date().toISOString(),
          ua: limpiar(request.headers.get("user-agent") ?? "", 300),
        };
        console.error("[monitor]", JSON.stringify(evento));

        const webhook = process.env.MONITOR_WEBHOOK_URL;
        if (webhook) {
          const texto = `[CineMap ${evento.type}] ${evento.message}\n${evento.url}`;
          await fetch(webhook, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ text: texto, content: texto }),
          }).catch(() => {});
        }
        return Response.json({ ok: true }, { headers: { "cache-control": "no-store" } });
      },
    },
  },
});
