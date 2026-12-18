import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  X,
  ExternalLink,
  Armchair,
  CalendarPlus,
  Share2,
  Check,
} from "lucide-react";
import { ButacasMap } from "@/components/butacas-map";
import { PosterFallback } from "@/components/poster-fallback";
import type { Funcion } from "@/lib/cines/types";
import { consultarButacasPlan, planearButacas } from "@/lib/cines/butacas-ui";
import { esCineShowcase } from "@/lib/cines/showcase";
import { urlGoogleCalendar } from "@/lib/calendar";
import { reportarError } from "@/lib/monitor";
import { formatPrice, shortFormat } from "@/lib/utils";

type Props = {
  movieTitle: string;
  cineName: string;
  cineDireccion?: string;
  cadena: string;
  fecha: string;
  funcion: Funcion;
  movieImage?: string;
  movieUrl?: string;
  onClose: () => void;
};

export function MoviePopup({
  movieTitle,
  cineName,
  cineDireccion,
  cadena,
  fecha,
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
  const [copiado, setCopiado] = useState(false);
  const popupRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();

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
      reportarError("butacas", butacasQuery.error, {
        cadena,
        cine: cineName,
        movieTitle,
        horario: funcion.horario,
        formato: funcion.formato,
      });
    }
  }, [butacasQuery.isError, butacasQuery.error, cadena, cineName, movieTitle, funcion]);

  useEffect(() => {
    closeRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (popupRef.current && !popupRef.current.contains(event.target as Node)) {
        // Cambiar de función desde el panel no debe cerrar y reabrir el popup.
        if (target?.closest("[data-funcion-trigger]")) return;
        onClose();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [onClose]);

  const compartir = async () => {
    const url = typeof window !== "undefined" ? window.location.href : "";
    const datos = {
      title: `${movieTitle} — ${cineName}`,
      text: `${movieTitle} en ${cineName} (${funcion.horario} · ${shortFormat(funcion.formato)})`,
      url,
    };
    try {
      if (typeof navigator !== "undefined" && navigator.share) {
        await navigator.share(datos);
        return;
      }
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(url);
        setCopiado(true);
        window.setTimeout(() => setCopiado(false), 2000);
      }
    } catch {
      // El usuario canceló el share o el portapapeles no está disponible.
    }
  };

  return (
    <div
      ref={popupRef}
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      className={`pointer-events-auto fixed inset-x-3 bottom-3 z-50 flex flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-panel sm:inset-x-auto sm:bottom-4 sm:right-4 sm:w-[max(28rem,calc(42vw_-_2.75rem))] ${
        butacasOpen
          ? "h-[calc(100dvh-1.5rem)] max-h-[calc(100dvh-1.5rem)]"
          : "max-h-[calc(100dvh-1.5rem)]"
      }`}
    >
      <div
        className={`flex shrink-0 items-start justify-between border-b border-border ${
          butacasOpen ? "px-3 py-2" : "p-4"
        }`}
      >
        <div
          className={`min-w-0 flex-1 ${butacasOpen ? "flex items-baseline gap-2" : ""}`}
        >
          <h3
            id={titleId}
            className={`font-display font-medium text-fg ${
              butacasOpen ? "truncate text-base" : "text-lg"
            }`}
          >
            {movieTitle}
          </h3>
          <p className={`${butacasOpen ? "truncate text-xs" : "text-sm"} text-fg-muted`}>
            {cineName}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={compartir}
            className="flex size-8 items-center justify-center rounded-md text-fg-muted hover:bg-surface-2 hover:text-fg"
            aria-label={copiado ? "Link copiado" : "Compartir función"}
            title={copiado ? "Link copiado" : "Compartir función"}
          >
            {copiado ? <Check className="size-4 text-emerald-300" /> : <Share2 className="size-4" />}
          </button>
          <a
            href={urlGoogleCalendar({
              fecha,
              funcion,
              movieTitle,
              cineName,
              cineDireccion,
            })}
            target="_blank"
            rel="noopener noreferrer"
            className="flex size-8 items-center justify-center rounded-md text-fg-muted hover:bg-surface-2 hover:text-fg"
            aria-label="Agregar a Google Calendar"
            title="Agregar a Google Calendar"
          >
            <CalendarPlus className="size-4" />
          </a>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            className="flex size-8 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-surface-2 hover:text-fg"
            aria-label="Cerrar"
          >
            <X className="size-4" />
          </button>
        </div>
      </div>
      <div
        className={
          butacasOpen
            ? "flex min-h-0 flex-1 flex-col overflow-hidden"
            : "scrollbar-slim min-h-0 flex-1 overflow-y-auto"
        }
      >
        {butacasOpen ? (
          <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-3 py-2">
            <div className="flex min-w-0 items-baseline gap-2">
              <span className="text-xl leading-none font-bold tabular-nums text-fg">
                {funcion.horario}
              </span>
              <span className="text-sm text-fg-muted">{shortFormat(funcion.formato)}</span>
            </div>
            {typeof funcion.precio_general === "number" ? (
              <span className="text-sm font-medium tabular-nums text-fg">
                <span className="text-xs text-fg-muted">General </span>
                {formatPrice(funcion.precio_general)}
              </span>
            ) : null}
            <div className="ml-auto flex items-center gap-1.5">
              {plan.disponible ? (
                <button
                  type="button"
                  onClick={() => setButacasOpen(false)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface-2 px-2.5 text-xs font-medium text-fg transition-colors hover:border-cream hover:bg-surface"
                  aria-expanded={true}
                >
                  <Armchair className="size-3.5" />
                  Ocultar butacas
                </button>
              ) : null}
              <a
                href={funcion.compraUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-accent px-2.5 text-xs font-medium text-accent-foreground hover:bg-accent/90"
              >
                Comprar
                <ExternalLink className="size-3.5" />
              </a>
            </div>
          </div>
        ) : (
          <div className="shrink-0 p-4">
          <div className="mb-4 grid grid-cols-[6rem_1fr] gap-4">
            {movieImage ? (
              <img
                src={movieImage}
                alt={`Póster de ${movieTitle}`}
                loading="eager"
                decoding="async"
                width="96"
                height="144"
                className="aspect-[2/3] w-24 rounded-md border border-border object-cover"
              />
            ) : (
              <PosterFallback
                title={movieTitle}
                className="aspect-[2/3] w-24 rounded-md text-fg-subtle"
              />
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
              Ver butacas
            </button>
          ) : (
            <p className="mb-2 text-xs text-fg-subtle">{mensajeSinButacas(cadena)}</p>
          )}
          <a
            href={funcion.compraUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-accent px-4 py-3 text-sm font-medium text-accent-foreground hover:bg-accent/90"
          >
            Comprar entradas
            <ExternalLink className="size-4" />
          </a>
          <a
            href={urlReporteDato({
              cadena,
              cineName,
              cineDireccion,
              movieTitle,
              fecha,
              funcion,
            })}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-2 inline-flex text-[11px] text-fg-subtle underline-offset-2 hover:text-fg hover:underline"
          >
            ¿Dato incorrecto? Reportar
          </a>
          </div>
        )}
        {butacasOpen ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <ButacasMap
              butacas={butacasQuery.data?.butacas ?? []}
              resumen={butacasQuery.data?.resumen}
              isLoading={butacasQuery.isPending}
              error={butacasQuery.isError ? butacasQuery.error.message : undefined}
              onClose={() => setButacasOpen(false)}
            />
            {butacasQuery.data?.butacas.length ? (
              <p className="shrink-0 border-t border-border px-4 py-2 text-[10px] text-fg-subtle">
                Mapa de referencia en tiempo real. La compra de la butaca se completa en el sitio
                del cine.
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function urlReporteDato(datos: {
  cadena: string;
  cineName: string;
  cineDireccion?: string;
  movieTitle: string;
  fecha: string;
  funcion: Funcion;
}): string {
  const pagina = typeof window !== "undefined" ? window.location.href : "";
  const cuerpo = [
    "Contame qué dato está mal (precio, butaca, sala, horario, etc.):",
    "",
    `- Cadena: ${datos.cadena}`,
    `- Cine: ${datos.cineName}${datos.cineDireccion ? ` (${datos.cineDireccion})` : ""}`,
    `- Película: ${datos.movieTitle}`,
    `- Fecha: ${datos.fecha}`,
    `- Función: ${datos.funcion.horario} — ${datos.funcion.formato}`,
    `- Página: ${pagina}`,
  ].join("\n");
  const params = new URLSearchParams({
    title: `Dato incorrecto: ${datos.cadena} - ${datos.movieTitle} (${datos.funcion.horario})`,
    body: cuerpo,
    labels: "datos",
  });
  return `https://github.com/theojorge/CineMap/issues/new?${params.toString()}`;
}

function mensajeSinButacas(cadena: string): string {
  if (esCineShowcase(cadena)) {
    return "Showcase pide iniciar sesión en su sitio para elegir la butaca. Podés comprar la entrada con el botón de abajo.";
  }
  return "Esta cadena no ofrece mapa de butacas en tiempo real.";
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
