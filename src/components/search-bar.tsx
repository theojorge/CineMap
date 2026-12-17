import { useEffect } from "react";
import { Crosshair, ChevronDown, MapPin, Search, Star, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn, formatDayLabel } from "@/lib/utils";
import type { CineSearchResult, MovieSearchResult } from "@/lib/cartelera";
import { preloadImage } from "@/lib/image-cache";
import { PosterFallback } from "@/components/poster-fallback";

export type FiltrosCartelera = {
  zona: string;
  cadena: string;
  soloFavoritos: boolean;
};

type Props = {
  query: string;
  onQuery: (q: string) => void;
  date: string;
  dates: string[];
  today: string;
  onDate: (d: string) => void;
  movieMatches: MovieSearchResult[];
  cineMatches: CineSearchResult[];
  onPickMovie: (movieKey: string) => void;
  onPickCine: (cineSlug: string) => void;
  loading: boolean;
  filtros: FiltrosCartelera;
  onFiltros: (filtros: FiltrosCartelera) => void;
  zonas: string[];
  cadenas: string[];
  onCercaMio?: () => void;
  geoLoading?: boolean;
  updatedAt?: string;
};

const FILTER_SELECT =
  "h-8 min-w-0 cursor-pointer appearance-none truncate rounded-full border border-border bg-surface-2 pr-6 pl-2.5 text-xs text-fg outline-none focus-visible:ring-1 focus-visible:ring-cream/50";

export function SearchBar({
  query,
  onQuery,
  date,
  dates,
  today,
  onDate,
  movieMatches,
  cineMatches,
  onPickMovie,
  onPickCine,
  loading,
  filtros,
  onFiltros,
  zonas,
  cadenas,
  onCercaMio,
  geoLoading,
  updatedAt,
}: Props) {
  const hasQuery = query.trim().length > 0;
  const totalResults = movieMatches.length + cineMatches.length;
  const showList = hasQuery;
  const hayFiltros =
    filtros.zona !== "" || filtros.cadena !== "" || filtros.soloFavoritos;

  // Preload images for search results
  useEffect(() => {
    movieMatches.forEach((m) => {
      if (m.movieImage) {
        preloadImage(m.movieImage).catch(() => {});
      }
    });
  }, [movieMatches]);

  return (
    <div className="pointer-events-auto flex w-full max-w-xl flex-col gap-2">
      <div className="rounded-xl border border-border bg-surface/95 p-2 shadow-panel backdrop-blur-sm">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-subtle" />
          <Input
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            placeholder="Buscar película o cine"
            className="border-0 bg-transparent pr-10 pl-10"
            aria-label="Buscar película o cine"
            role="combobox"
            aria-expanded={showList}
            aria-controls="search-results"
            aria-autocomplete="list"
            autoComplete="off"
          />
          {query ? (
            <button
              type="button"
              className="absolute top-1/2 right-2 flex size-8 -translate-y-1/2 items-center justify-center rounded-sm text-fg-subtle hover:text-fg"
              onClick={() => onQuery("")}
              aria-label="Limpiar búsqueda"
            >
              <X className="size-4" />
            </button>
          ) : null}
        </div>
        {showList ? (
          <div className="mt-1 border-t border-border pt-1">
            {totalResults === 0 ? (
              <p className="px-3 py-2.5 text-sm text-fg-muted" role="status">
                No encontramos resultados para “{query.trim()}”.
              </p>
            ) : (
              <ul
                id="search-results"
                role="listbox"
                aria-label="Resultados de búsqueda"
                className="scrollbar-slim max-h-60 overflow-y-auto"
              >
                {movieMatches.slice(0, 6).map((m) => (
                  <li key={m.movieKey} role="presentation">
                    <button
                      type="button"
                      role="option"
                      aria-selected={false}
                      className="flex w-full items-center gap-3 rounded-sm px-3 py-2 text-left hover:bg-surface-2 focus-visible:bg-surface-2"
                      onClick={() => onPickMovie(m.movieKey)}
                    >
                      {m.movieImage ? (
                        <img
                          src={m.movieImage}
                          alt={`Póster de ${m.movieTitle}`}
                          loading="lazy"
                          width="32"
                          height="48"
                          className="h-12 w-8 shrink-0 rounded-sm object-cover"
                        />
                      ) : (
                        <PosterFallback title={m.movieTitle} className="h-12 w-8" />
                      )}
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-fg">
                          {m.movieTitle}
                        </span>
                        <span className="block text-xs text-fg-muted">Película</span>
                      </span>
                    </button>
                  </li>
                ))}
                {cineMatches.slice(0, 4).map(({ cine }) => (
                  <li key={cine.slug} role="presentation">
                    <button
                      type="button"
                      role="option"
                      aria-selected={false}
                      className="flex w-full items-center gap-3 rounded-sm px-3 py-2 text-left hover:bg-surface-2 focus-visible:bg-surface-2"
                      onClick={() => onPickCine(cine.slug)}
                    >
                      <span className="flex h-10 w-8 shrink-0 items-center justify-center rounded-sm bg-surface-2 text-fg-subtle">
                        <MapPin className="size-4" />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-fg">
                          {cine.nombre}
                        </span>
                        <span className="block truncate text-xs text-fg-muted">
                          {cine.cadena} · {cine.zona}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}
        <div className="mt-1 flex gap-1 overflow-x-auto pb-0.5">
          {dates.map((d) => {
            const active = d === date;
            return (
              <button
                key={d}
                type="button"
                onClick={() => onDate(d)}
                aria-pressed={active}
                className={cn(
                  "h-9 shrink-0 rounded-full px-3 text-xs font-medium capitalize",
                  active
                    ? "bg-accent text-accent-foreground"
                    : "bg-surface-2 text-fg-muted hover:text-fg",
                )}
              >
                {formatDayLabel(d, today)}
              </button>
            );
          })}
        </div>
        <div className="mt-1.5 border-t border-border pt-2">
          <div className="grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap sm:items-center">
            <div className="relative min-w-0">
              <label className="sr-only" htmlFor="filtro-zona">
                Filtrar por zona
              </label>
              <select
                id="filtro-zona"
                className={`${FILTER_SELECT} w-full`}
                value={filtros.zona}
                onChange={(e) => onFiltros({ ...filtros, zona: e.target.value })}
              >
                <option value="">Todas las zonas</option>
                {zonas.map((z) => (
                  <option key={z} value={z}>
                    {z}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute top-1/2 right-2 size-3.5 -translate-y-1/2 text-fg-subtle" />
            </div>
            <div className="relative min-w-0">
              <label className="sr-only" htmlFor="filtro-cadena">
                Filtrar por cadena
              </label>
              <select
                id="filtro-cadena"
                className={`${FILTER_SELECT} w-full`}
                value={filtros.cadena}
                onChange={(e) => onFiltros({ ...filtros, cadena: e.target.value })}
              >
                <option value="">Todas las cadenas</option>
                {cadenas.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute top-1/2 right-2 size-3.5 -translate-y-1/2 text-fg-subtle" />
            </div>
            <div className="col-span-2 flex flex-wrap items-center gap-1.5 sm:contents">
              <button
                type="button"
                onClick={() => onFiltros({ ...filtros, soloFavoritos: !filtros.soloFavoritos })}
                aria-pressed={filtros.soloFavoritos}
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors",
                  filtros.soloFavoritos
                    ? "border-amber-400/30 bg-amber-400/10 text-amber-300"
                    : "border-border bg-surface-2 text-fg-muted hover:text-fg",
                )}
                title="Mostrar sólo cines favoritos"
              >
                <Star className={cn("size-3.5", filtros.soloFavoritos && "fill-current")} />
                Favoritos
              </button>
              {onCercaMio ? (
                <button
                  type="button"
                  onClick={onCercaMio}
                  disabled={geoLoading}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-surface-2 px-2.5 text-xs font-medium text-fg-muted hover:text-fg disabled:opacity-60"
                >
                  <Crosshair className="size-3.5" />
                  {geoLoading ? "Buscando…" : "Cerca mío"}
                </button>
              ) : null}
              {hayFiltros ? (
                <button
                  type="button"
                  onClick={() => onFiltros({ zona: "", cadena: "", soloFavoritos: false })}
                  className="h-8 px-1 text-xs font-medium text-cream underline-offset-2 hover:underline"
                >
                  Limpiar
                </button>
              ) : null}
            </div>
          </div>
        </div>
        {updatedAt ? (
          <p
            className="mt-1.5 px-1 text-right text-[10px] text-fg-subtle"
            title="Última actualización de la cartelera y los precios"
          >
            Datos actualizados {updatedAt}
          </p>
        ) : null}
      </div>
      {loading ? (
        <p className="px-1 text-xs text-fg-muted" role="status">
          Actualizando funciones…
        </p>
      ) : null}
    </div>
  );
}
