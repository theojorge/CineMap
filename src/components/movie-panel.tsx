import { useEffect, useMemo, useState } from "react";
import { Film, MapPin, SlidersHorizontal, Star, X } from "lucide-react";
import type { Funcion } from "@/lib/cines/types";
import {
  agruparPorCine,
  cadenasDisponibles,
  filtrarShowtimes,
  FILTROS_FUNCIONES_DEFAULT,
  type FiltrosFunciones,
  type Showtime,
} from "@/lib/cartelera";
import { formatFullDate, formatPrice, shortFormat } from "@/lib/utils";
import { preloadImage } from "@/lib/image-cache";

type Props = {
  movieTitle: string;
  movieKey: string;
  showtimes: Showtime[];
  loaded: boolean;
  onClose: () => void;
  onSelectFuncion: (
    cineSlug: string,
    movieTitle: string,
    funcion: Funcion,
    movieImage?: string,
    movieUrl?: string,
  ) => void;
  movieImage?: string;
  fecha: string;
  esFavorita?: boolean;
  onToggleFavorita?: () => void;
  className?: string;
};

const FORMATOS = [
  { value: "", label: "Todos" },
  { value: "2d", label: "2D" },
  { value: "3d", label: "3D" },
  { value: "imax", label: "IMAX" },
  { value: "dbox", label: "D-BOX" },
  { value: "xd", label: "XD" },
  { value: "4d", label: "4D" },
  { value: "comfort", label: "Comfort" },
  { value: "premier", label: "Premier" },
  { value: "infinity", label: "Infinity Vision" },
];

const SELECT_CLASS =
  "w-full rounded-md border border-border bg-surface-2 px-2 py-1.5 text-xs text-fg outline-none focus-visible:ring-1 focus-visible:ring-cream/50";

export function MoviePanel({
  movieTitle,
  movieKey,
  showtimes,
  loaded,
  onClose,
  onSelectFuncion,
  movieImage,
  fecha,
  esFavorita,
  onToggleFavorita,
  className,
}: Props) {
  const [filtros, setFiltros] = useState<FiltrosFunciones>(FILTROS_FUNCIONES_DEFAULT);
  const [filtrosMovilAbiertos, setFiltrosMovilAbiertos] = useState(false);

  useEffect(() => {
    if (movieImage) {
      preloadImage(movieImage).catch(() => {});
    }
  }, [movieImage]);

  useEffect(() => {
    setFiltros(FILTROS_FUNCIONES_DEFAULT);
    setFiltrosMovilAbiertos(false);
  }, [movieKey]);

  const cadenas = useMemo(
    () => cadenasDisponibles(showtimes.map((s) => s.cine)),
    [showtimes],
  );
  const filtradas = useMemo(
    () => filtrarShowtimes(showtimes, filtros),
    [showtimes, filtros],
  );
  const grupos = useMemo(
    () => agruparPorCine(filtradas, filtros.orden === "precio" ? "precio" : "hora"),
    [filtradas, filtros.orden],
  );
  const cinesFiltrados = useMemo(
    () => new Set(filtradas.map((s) => s.cine.slug)).size,
    [filtradas],
  );
  const hayFiltros =
    filtros.cadena !== "" || filtros.idioma !== "todos" || filtros.formato !== "";
  const totalCines = useMemo(() => new Set(showtimes.map((s) => s.cine.slug)).size, [showtimes]);

  return (
    <aside
      className={`pointer-events-auto flex max-h-[60vh] w-full shrink-0 flex-col overflow-hidden rounded-t-xl border border-border bg-surface shadow-panel md:h-full md:max-h-none md:w-[28rem] md:rounded-xl ${className ?? ""}`}
      aria-label={`Funciones de ${movieTitle}`}
    >
      <header className="flex items-start gap-3 border-b border-border p-3 md:p-4">
        {movieImage ? (
          <img
            src={movieImage}
            alt={`Póster de ${movieTitle}`}
            loading="lazy"
            width="56"
            height="80"
            className="h-16 w-12 shrink-0 rounded-sm object-cover md:h-20 md:w-14"
          />
        ) : (
          <div className="flex h-16 w-12 shrink-0 items-center justify-center rounded-sm border border-border bg-surface-2 text-fg-subtle md:h-20 md:w-14">
            <Film className="size-5" />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium tracking-wide text-fg-muted uppercase">Funciones</p>
          <h2 className="font-display text-lg leading-tight text-fg md:text-xl">{movieTitle}</h2>
          <p className="mt-1 text-xs text-fg-muted md:text-sm">
            {fecha ? `${formatFullDate(fecha)} · ` : ""}
            {showtimes.length} {showtimes.length === 1 ? "función" : "funciones"} en {totalCines}{" "}
            {totalCines === 1 ? "cine" : "cines"}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {loaded && showtimes.length > 0 ? (
            <button
              type="button"
              onClick={() => setFiltrosMovilAbiertos((v) => !v)}
              className={`relative flex size-11 items-center justify-center rounded-md hover:bg-surface-2 md:hidden ${
                filtrosMovilAbiertos || hayFiltros ? "text-cream" : "text-fg-muted"
              }`}
              aria-label="Mostrar filtros de funciones"
              aria-expanded={filtrosMovilAbiertos}
              aria-controls="filtros-funciones"
            >
              <SlidersHorizontal className="size-5" />
              {hayFiltros ? (
                <span className="absolute top-2 right-2 size-1.5 rounded-full bg-amber-300" />
              ) : null}
            </button>
          ) : null}
          {onToggleFavorita ? (
            <button
              type="button"
              onClick={onToggleFavorita}
              className={`flex size-11 items-center justify-center rounded-md hover:bg-surface-2 ${
                esFavorita ? "text-amber-300" : "text-fg-muted hover:text-fg"
              }`}
              aria-label={esFavorita ? "Quitar de favoritos" : "Agregar a favoritos"}
              aria-pressed={Boolean(esFavorita)}
              title={esFavorita ? "Quitar de favoritos" : "Agregar a favoritos"}
            >
              <Star className={`size-5 ${esFavorita ? "fill-current" : ""}`} />
            </button>
          ) : null}
          <button
            type="button"
            onClick={onClose}
            className="flex size-11 items-center justify-center rounded-md text-fg-muted hover:bg-surface-2 hover:text-fg"
            aria-label="Cerrar"
          >
            <X className="size-5" />
          </button>
        </div>
      </header>

      {loaded && showtimes.length > 0 ? (
        <div
          id="filtros-funciones"
          className={`shrink-0 border-b border-border px-3 py-2.5 md:block md:px-4 md:py-3 ${
            filtrosMovilAbiertos ? "block" : "hidden"
          }`}
        >
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-medium tracking-wide text-fg-subtle uppercase">
                Cadena
              </span>
              <select
                aria-label="Filtrar por cadena"
                className={SELECT_CLASS}
                value={filtros.cadena}
                onChange={(e) => setFiltros((f) => ({ ...f, cadena: e.target.value }))}
              >
                <option value="">Todas</option>
                {cadenas.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-medium tracking-wide text-fg-subtle uppercase">
                Idioma
              </span>
              <select
                aria-label="Filtrar por idioma"
                className={SELECT_CLASS}
                value={filtros.idioma}
                onChange={(e) =>
                  setFiltros((f) => ({
                    ...f,
                    idioma: e.target.value as FiltrosFunciones["idioma"],
                  }))
                }
              >
                <option value="todos">Todos</option>
                <option value="sub">Subtitulada</option>
                <option value="dob">Doblada</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-medium tracking-wide text-fg-subtle uppercase">
                Formato
              </span>
              <select
                aria-label="Filtrar por formato"
                className={SELECT_CLASS}
                value={filtros.formato}
                onChange={(e) => setFiltros((f) => ({ ...f, formato: e.target.value }))}
              >
                {FORMATOS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-medium tracking-wide text-fg-subtle uppercase">
                Orden
              </span>
              <select
                aria-label="Ordenar funciones"
                className={SELECT_CLASS}
                value={filtros.orden}
                onChange={(e) =>
                  setFiltros((f) => ({
                    ...f,
                    orden: e.target.value as FiltrosFunciones["orden"],
                  }))
                }
              >
                <option value="hora">Por horario</option>
                <option value="precio">Por precio</option>
                <option value="cine">Por cine</option>
              </select>
            </label>
          </div>
          {hayFiltros ? (
            <div className="mt-2 flex items-center justify-between gap-2 text-xs text-fg-muted">
              <span>
                {filtradas.length} de {showtimes.length} funciones · {cinesFiltrados}{" "}
                {cinesFiltrados === 1 ? "cine" : "cines"}
              </span>
              <button
                type="button"
                onClick={() => setFiltros(FILTROS_FUNCIONES_DEFAULT)}
                className="font-medium text-cream underline-offset-2 hover:underline"
              >
                Limpiar filtros
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="scrollbar-slim min-h-0 flex-1 overflow-y-auto p-4">
        {!loaded ? (
          <p className="text-sm text-fg-muted">Cargando horarios…</p>
        ) : showtimes.length === 0 ? (
          <p className="text-sm text-fg-muted">No hay funciones para esta película.</p>
        ) : filtradas.length === 0 ? (
          <p className="text-sm text-fg-muted">No hay funciones con esos filtros.</p>
        ) : (
          <div className="flex flex-col gap-2">
            {grupos.map((grupo) => (
              <details
                key={grupo.cine.slug}
                open
                className="group rounded-lg border border-border bg-surface-2 open:bg-surface-2"
              >
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-lg px-3 py-2.5 hover:bg-surface">
                  <span className="min-w-0">
                    <span className="flex items-center gap-2 text-sm font-medium text-fg">
                      <MapPin className="size-3.5 shrink-0 text-fg-subtle" />
                      <span className="truncate">{grupo.cine.nombre}</span>
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-fg-muted">
                      {grupo.cine.cadena} · {grupo.cine.zona}
                    </span>
                  </span>
                  <span className="shrink-0 rounded-full border border-border bg-surface px-2 py-0.5 text-[11px] tabular-nums text-fg-muted">
                    {grupo.showtimes.length}
                  </span>
                </summary>
                <ul className="flex flex-col gap-1.5 px-2.5 pb-2.5">
                  {grupo.showtimes.map(({ cine, funcion, pelicula }, i) => (
                    <li key={`${cine.slug}-${funcion.horario}-${funcion.formato}-${i}`}>
                      <button
                        type="button"
                        data-funcion-trigger
                        onClick={() =>
                          onSelectFuncion(
                            cine.slug,
                            movieTitle,
                            funcion,
                            pelicula.imagen ?? movieImage,
                            pelicula.url,
                          )
                        }
                        className="flex w-full items-center justify-between gap-3 rounded-md border border-border bg-surface px-3 py-2 text-left hover:border-cream hover:bg-surface-2"
                      >
                        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                          <span className="font-semibold tabular-nums text-fg">
                            {funcion.horario}
                          </span>
                          <span className="text-fg-muted">{shortFormat(funcion.formato)}</span>
                          {funcion.promociones?.map((promo) => (
                            <span key={promo} className="text-xs font-medium text-cream">
                              {promo}
                            </span>
                          ))}
                        </span>
                        {typeof funcion.precio_general === "number" ? (
                          <span className="shrink-0 text-sm font-medium tabular-nums text-fg">
                            {formatPrice(funcion.precio_general)}
                          </span>
                        ) : null}
                      </button>
                    </li>
                  ))}
                </ul>
              </details>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}
