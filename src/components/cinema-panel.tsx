import { ExternalLink, MapPin, Navigation, Star, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import type { Cine, CineSeed, Funcion } from "@/lib/cines/types";
import {
  distanciaKm,
  formatDistancia,
  formatFullDate,
  formatPrice,
  googleMapsUrl,
  isUpcomingFuncion,
  shortFormat,
  todayAR,
} from "@/lib/utils";
import { useMemo, useEffect } from "react";
import { preloadImage } from "@/lib/image-cache";
import { PosterFallback } from "@/components/poster-fallback";

type Props = {
  cine: Cine | CineSeed;
  loaded: boolean;
  onClose: () => void;
  onSelectFuncion?: (
    movieTitle: string,
    funcion: Funcion,
    movieImage?: string,
    movieUrl?: string,
  ) => void;
  selectedDate?: string;
  esFavorito?: boolean;
  onToggleFavorito?: () => void;
  userPos?: { lat: number; lng: number } | null;
  className?: string;
};

export function CinemaPanel({
  cine,
  loaded,
  onClose,
  onSelectFuncion,
  selectedDate,
  esFavorito,
  onToggleFavorito,
  userPos,
  className,
}: Props) {
  const filteredPeliculas = useMemo(() => {
    const peliculas = "peliculas" in cine ? cine.peliculas : [];
    if (!selectedDate) return peliculas;
    return peliculas
      .map((p) => ({
        ...p,
        funciones: p.funciones.filter((f) => isUpcomingFuncion(f.horario, selectedDate)),
      }))
      .filter((p) => p.funciones.length > 0);
  }, [cine, selectedDate]);

  // Preload images
  useEffect(() => {
    filteredPeliculas.forEach((p) => {
      if (p.imagen) {
        preloadImage(p.imagen).catch(() => {});
      }
    });
  }, [filteredPeliculas]);

  const n = filteredPeliculas.reduce((sum, p) => sum + p.funciones.length, 0);
  const esHoy = !selectedDate || selectedDate === todayAR();
  const distancia = userPos ? distanciaKm(userPos, { lat: cine.lat, lng: cine.lng }) : null;

  return (
    <aside
      className={`pointer-events-auto flex max-h-[60vh] w-full shrink-0 flex-col overflow-hidden rounded-t-xl border border-border bg-surface shadow-panel md:h-full md:max-h-none md:w-96 md:rounded-xl ${className ?? ""}`}
      aria-label={`Cine ${cine.nombre}`}
    >
      <header className="flex items-start gap-3 border-b border-border p-4">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium tracking-wide text-fg-muted uppercase">
            {cine.cadena} · {cine.zona}
          </p>
          <h2 className="font-display text-xl leading-tight text-fg">{cine.nombre}</h2>
          <p className="mt-1 flex items-start gap-1.5 text-sm text-fg-muted">
            <MapPin className="mt-0.5 size-3.5 shrink-0" />
            <span>{cine.direccion}</span>
          </p>
          {distancia !== null ? (
            <p className="mt-1 flex items-center gap-1.5 text-xs text-fg-muted">
              <Navigation className="size-3.5 shrink-0" />
              A {formatDistancia(distancia)} de tu ubicación
            </p>
          ) : null}
          {selectedDate && !esHoy ? (
            <p className="mt-1 text-xs text-fg-subtle capitalize">{formatFullDate(selectedDate)}</p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {onToggleFavorito ? (
            <button
              type="button"
              onClick={onToggleFavorito}
              className={`flex size-11 items-center justify-center rounded-md hover:bg-surface-2 ${
                esFavorito ? "text-amber-300" : "text-fg-muted hover:text-fg"
              }`}
              aria-label={esFavorito ? "Quitar de favoritos" : "Agregar a favoritos"}
              aria-pressed={Boolean(esFavorito)}
              title={esFavorito ? "Quitar de favoritos" : "Agregar a favoritos"}
            >
              <Star className={`size-5 ${esFavorito ? "fill-current" : ""}`} />
            </button>
          ) : null}
          <button
            type="button"
            onClick={onClose}
            className="flex size-11 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-surface-2 hover:text-fg"
            aria-label="Cerrar"
          >
            <X className="size-5" />
          </button>
        </div>
      </header>

      <div className="flex flex-wrap gap-2 border-b border-border p-4">
        <Button asChild className="flex-1 basis-full sm:basis-36">
          <a href={cine.sitioWeb} target="_blank" rel="noopener noreferrer">
            Comprar entradas
            <ExternalLink />
          </a>
        </Button>
        <Button asChild variant="outline" className="flex-1 px-3 sm:flex-none">
          <a href={googleMapsUrl(cine.lat, cine.lng)} target="_blank" rel="noopener noreferrer">
            Cómo llegar
          </a>
        </Button>
      </div>

      <div className="scrollbar-slim min-h-0 flex-1 overflow-y-auto p-4">
        {!loaded ? (
          <p className="text-sm text-fg-muted">Cargando horarios…</p>
        ) : filteredPeliculas.length === 0 ? (
          <p className="text-sm text-fg-muted">
            {esHoy ? "Sin funciones para hoy." : "Sin funciones para esta fecha."}
          </p>
        ) : (
          <ul className="flex flex-col gap-2.5">
            {filteredPeliculas.map((p) => (
              <li key={p.titulo}>
                <div className="flex gap-3 rounded-lg border border-border bg-surface-2 p-3">
                  {p.imagen ? (
                    <img
                      src={p.imagen}
                      alt={`Póster de ${p.titulo}`}
                      loading="lazy"
                      width="56"
                      height="80"
                      className="h-20 w-14 shrink-0 rounded-sm object-cover"
                    />
                  ) : (
                    <PosterFallback title={p.titulo} className="h-20 w-14" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="mb-2.5 flex items-start justify-between gap-2">
                      <h3
                        className="line-clamp-2 text-sm font-semibold leading-snug text-fg"
                        title={p.titulo}
                      >
                        {p.titulo}
                      </h3>
                      <span className="mt-0.5 shrink-0 rounded-full bg-surface px-2 py-0.5 text-[10px] font-medium tabular-nums text-fg-muted">
                        {p.funciones.length}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {p.funciones.map((f, i) => (
                        <button
                          key={`${f.horario}-${f.formato}-${i}`}
                          type="button"
                          data-funcion-trigger
                          onClick={() => onSelectFuncion?.(p.titulo, f, p.imagen, p.url)}
                          className="flex min-w-0 flex-col gap-0.5 rounded-md border border-border bg-surface px-2.5 py-2 text-left transition-colors hover:border-cream hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-cream/50"
                          title={`${f.formato} — ver detalles`}
                        >
                          <span className="flex w-full items-baseline justify-between gap-1.5">
                            <span className="text-sm font-semibold tabular-nums text-fg">
                              {f.horario}
                            </span>
                            {typeof f.precio_general === "number" ? (
                              <span className="text-[11px] font-medium tabular-nums text-fg-muted">
                                {formatPrice(f.precio_general)}
                              </span>
                            ) : null}
                          </span>
                          <span className="w-full truncate text-[11px] leading-tight text-fg-subtle">
                            {shortFormat(f.formato).replace(/infinity vision/i, "IV")}
                          </span>
                          {f.promociones?.length ? (
                            <span
                              className="w-full truncate text-[10px] font-medium leading-tight text-cream"
                              title={f.promociones.join(" · ")}
                            >
                              {f.promociones.join(" · ")}
                            </span>
                          ) : null}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {loaded && n > 0 ? (
        <footer className="flex justify-end border-t border-border px-4 py-3">
          <Badge>
            {n} {n === 1 ? "función" : "funciones"}
          </Badge>
        </footer>
      ) : null}
    </aside>
  );
}
