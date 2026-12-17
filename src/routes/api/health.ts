import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/health")({
  server: {
    handlers: {
      GET: async () => {
        const env = {
          cinemarkUser: Boolean(process.env.CINEMARK_USER),
          cinemarkPass: Boolean(process.env.CINEMARK_PASS),
          showcaseUser: Boolean(process.env.SHOWCASE_USER),
          showcasePass: Boolean(process.env.SHOWCASE_PASS),
          monitorWebhook: Boolean(process.env.MONITOR_WEBHOOK_URL),
        };
        const status =
          env.cinemarkUser && env.cinemarkPass && env.showcaseUser && env.showcasePass
            ? "ok"
            : "degraded";
        return Response.json(
          {
            status,
            time: new Date().toISOString(),
            commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? null,
            region: process.env.VERCEL_REGION ?? null,
            env,
          },
          { headers: { "cache-control": "no-store" } },
        );
      },
    },
  },
});
