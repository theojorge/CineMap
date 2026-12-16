import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { X, ExternalLink, Armchair, Film } from "lucide-react";
import { ButacasMap } from "@/components/butacas-map";
import type { Funcion } from "@/lib/cines/types";
import { consultarButacasPlan, planearButacas } from "@/lib/cines/butacas-ui";

type Props = {
  movieTitle: string;
  cineName: string;
  cadena: string;
  funcion: Funcion;
  movieImage?: string;
  movieUrl?: string;
  onClose: () => void;
};

export function MoviePopup({
  movieTitle,
  cineName,
  cadena,
  funcion,
  movieImage,
  movieUrl,
  onClose,
}: Props) {
  const plan = useMemo(
    () => planearButacas(cadena, funcion, movieUrl),
    [cadena, funcion, movieUrl],
  );
  const [butacasOpen, setButacasOpen] = useState(false);

  const butacasQuery = useQuery({
    queryKey: plan.disponible ? plan.key : ["butacas", "vacío"],
    queryFn: () => consultarButacasPlan(plan as never),
    enabled: butacasOpen && plan.disponible,
    staleTime: 5 * 60 * 1000,
  });

  // El detalle técnico no se muestra al usuario (ver ButacasMap), pero se
  // deja en consola para poder diagnosticar fallas puntuales.
  useEffect(() => {
    if (butacasQuery.isError) {
      console.error("[butacas]", butacasQuery.error);
    }
  }, [butacasQuery.isError, butacasQuery.error]);

  return (
    <div className="pointer-events-auto fixed bottom-4 left-4 z-50 flex max-h-[calc(100dvh-2rem)] w-[28rem] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-panel">
      <div className="flex shrink-0 items-start justify-between border-b border-border p-4">
        <div className="min-w-0 flex-1">
          <h3 className="font-display text-lg font-medium text-fg">{movieTitle}</h3>
          <p className="text-sm text-fg-muted">{cineName}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="flex size-8 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-surface-2 hover:text-fg"
          aria-label="Cerrar"
        >
          <X className="size-4" />
        </button>
      </div>
      <div className="shrink-0 p-4">
        <div className="mb-4 grid grid-cols-[6rem_1fr] gap-4">
          {movieImage ? (
            <img
              src={movieImage}
              alt={movieTitle}
              className="aspect-[2/3] w-24 rounded-md border border-border object-cover"
            />
          ) : (
            <div className="flex aspect-[2/3] w-24 items-center justify-center rounded-md border border-border bg-surface-2 text-fg-subtle">
              <Film className="size-6" />
            </div>
          )}
          <div className="min-w-0">
            <div className="mb-3 flex items-center gap-2">
              <span className="text-2xl font-bold tabular-nums text-fg">{funcion.horario}</span>
              <span className="text-sm text-fg-muted">{shortFormat(funcion.formato)}</span>
            </div>
            <PriceList funcion={funcion} />
          </div>
        </div>
        {plan.disponible ? (
          <button
            type="button"
            onClick={() => setButacasOpen((open) => !open)}
            className="mb-2 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-border bg-surface-2 px-4 py-3 text-sm font-medium text-fg transition-colors hover:border-cream hover:bg-surface"
            aria-expanded={butacasOpen}
          >
            <Armchair className="size-4" />
            {butacasOpen ? "Ocultar butacas" : "Ver butacas"}
          </button>
        ) : null}
        <a
          href={funcion.compraUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-accent px-4 py-3 text-sm font-medium text-accent-foreground hover:bg-accent/90"
        >
          Comprar entradas
          <ExternalLink className="size-4" />
        </a>
      </div>
      {butacasOpen ? (
        <div className="flex min-h-0 flex-1 flex-col border-t border-border">
          <ButacasMap
            butacas={butacasQuery.data?.butacas ?? []}
            resumen={butacasQuery.data?.resumen}
            isLoading={butacasQuery.isPending}
            error={butacasQuery.isError ? butacasQuery.error.message : undefined}
            onClose={() => setButacasOpen(false)}
          />
        </div>
      ) : null}
    </div>
  );
}

function PriceList({ funcion }: { funcion: Funcion }) {
  const prices = [
    ["General", funcion.precio_general],
    ["Jubilado", funcion.precio_jubilado],
    ["Menor", funcion.precio_menor],
  ].filter(([, price]) => typeof price === "number") as [string, number][];

  if (prices.length === 0) {
    return (
      <div className="grid gap-2">
        <p className="text-sm text-fg-muted">Precio no disponible</p>
        {funcion.promociones?.length ? (
          <div className="flex flex-wrap gap-1.5 text-xs font-medium text-cream">
            {funcion.promociones.map((promo) => (
              <span key={promo}>{promo}</span>
            ))}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="grid gap-2">
      <dl className="grid gap-1.5 text-sm">
        {prices.map(([label, price]) => (
          <div key={label} className="flex items-center justify-between gap-3">
            <dt className="text-fg-muted">{label}</dt>
            <dd className="font-semibold tabular-nums text-fg">{formatPrice(price)}</dd>
          </div>
        ))}
      </dl>
      {funcion.promociones?.length ? (
        <div className="flex flex-wrap gap-1.5 text-xs font-medium text-cream">
          {funcion.promociones.map((promo) => (
            <span key={promo}>{promo}</span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function formatPrice(price: number): string {
  return new Intl.NumberFormat("es-AR", {
    style: "currency",
    currency: "ARS",
    maximumFractionDigits: 0,
  }).format(price);
}

function shortFormat(formato: string): string {
  return formato
    .replace(/subtitulada/i, "SUB")
    .replace(/doblada/i, "DOB")
    .replace(/castellano/i, "CAST");
}
