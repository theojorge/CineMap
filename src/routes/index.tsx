import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import {
  QueryClient,
  QueryClientProvider,
  keepPreviousData,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { MapLoader } from "@/components/map/map-loader";
import { SearchBar, type FiltrosCartelera } from "@/components/search-bar";
import { CinemaPanel } from "@/components/cinema-panel";
import { MoviePanel } from "@/components/movie-panel";
import { getCartelera } from "@/lib/cines/api";
import { getCarteleraMeta } from "@/lib/cines/meta";
import { CINES } from "@/lib/cines/seed";
import { crearSeleccionFuncion, type SeleccionFuncion } from "@/lib/cines/seleccion-funcion";
import type { Cine, CineSeed, Funcion } from "@/lib/cines/types";
import {
  buscarCines,
  buscarPeliculas,
  obtenerShowtimes,
  slugsConPelicula,
  slugsQueMatchean,
} from "@/lib/cartelera";
import { useFavoritos } from "@/lib/favoritos";
import {
  addDaysISO,
  distanciaKm,
  esFechaISO,
  isUpcomingFuncion,
  formatUpdatedAt,
  normalizeText,
  todayAR,
} from "@/lib/utils";

export const Route = createFileRoute("/")({ component: Home });

const MoviePopup = lazy(() =>
  import("@/components/movie-popup").then((modulo) => ({ default: modulo.MoviePopup })),
);

function Home() {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: 1,
            refetchOnWindowFocus: false,
            refetchOnMount: false,
            staleTime: 5 * 60 * 1000, // 5 minutos
            gcTime: 10 * 60 * 1000, // 10 minutos
          },
        },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <CarteleraApp />
    </QueryClientProvider>
  );
}

type EstadoUrl = {
  fecha?: string;
  pelicula?: string;
  cine?: string;
  horario?: string;
  formato?: string;
};

function leerEstadoUrl(): EstadoUrl {
  if (typeof window === "undefined") return {};
  const params = new URLSearchParams(window.location.search);
  const leer = (key: string) => {
    const value = params.get(key);
    return value && value.length > 0 ? value : undefined;
  };
  return {
    fecha: leer("fecha"),
    pelicula: leer("pelicula"),
    cine: leer("cine"),
    horario: leer("horario"),
    formato: leer("formato"),
  };
}

function escribirEstadoUrl(estado: EstadoUrl) {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  const claves: (keyof EstadoUrl)[] = ["fecha", "pelicula", "cine", "horario", "formato"];
  for (const clave of claves) {
    const valor = estado[clave];
    if (valor) url.searchParams.set(clave, valor);
    else url.searchParams.delete(clave);
  }
  const query = url.searchParams.toString();
  window.history.replaceState(null, "", `${url.pathname}${query ? `?${query}` : ""}${url.hash}`);
}

function CarteleraApp() {
  const today = todayAR();
  const dates = useMemo(() => Array.from({ length: 7 }, (_, i) => addDaysISO(today, i)), [today]);
  const queryClient = useQueryClient();
  const [date, setDate] = useState(today);
  const [query, setQuery] = useState("");
  const [selectedMovie, setSelectedMovie] = useState<string | null>(null);
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [selectedFuncion, setSelectedFuncion] = useState<SeleccionFuncion | null>(null);
  const [filtros, setFiltros] = useState<FiltrosCartelera>({
    zona: "",
    cadena: "",
    soloFavoritos: false,
  });
  const [userPos, setUserPos] = useState<{ lat: number; lng: number } | null>(null);
  const [geoLoading, setGeoLoading] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);
  const favoritos = useFavoritos();
  const [urlLista, setUrlLista] = useState(false);
  const funcionPendienteUrl = useRef<{ horario: string; formato: string } | null>(null);

  const meta = useQuery({
    queryKey: ["cartelera-meta"],
    queryFn: getCarteleraMeta,
    staleTime: 5 * 60 * 1000,
  });
  const cartelera = useQuery({
    queryKey: ["cartelera", date],
    queryFn: () => getCartelera(date),
    staleTime: 5 * 60 * 1000,
    placeholderData: keepPreviousData,
  });

  const cines: (Cine | CineSeed)[] = useMemo(() => {
    if (!cartelera.data) return CINES;
    const bySlug = new Map(cartelera.data.map((c) => [c.slug, c]));
    return CINES.map((seed) => bySlug.get(seed.slug) ?? { ...seed, peliculas: [] });
  }, [cartelera.data]);

  // Restaurar estado desde la URL al montar (deep links / recarga).
  useEffect(() => {
    const url = leerEstadoUrl();
    if (url.fecha && esFechaISO(url.fecha) && dates.includes(url.fecha)) {
      setDate(url.fecha);
    }
    if (url.pelicula) setSelectedMovie(url.pelicula);
    if (url.cine) setSelectedSlug(url.cine);
    if (url.horario && url.formato) {
      funcionPendienteUrl.current = { horario: url.horario, formato: url.formato };
    }
    setUrlLista(true);
  }, [dates]);

  // Sincronizar estado -> URL.
  useEffect(() => {
    if (!urlLista) return;
    escribirEstadoUrl({
      fecha: date === today ? undefined : date,
      pelicula: selectedMovie ?? undefined,
      cine: selectedSlug ?? undefined,
      horario: selectedFuncion?.funcion.horario ?? funcionPendienteUrl.current?.horario,
      formato: selectedFuncion?.funcion.formato ?? funcionPendienteUrl.current?.formato,
    });
  }, [urlLista, date, today, selectedMovie, selectedSlug, selectedFuncion]);

  // Navegación atrás/adelante del navegador.
  useEffect(() => {
    const onPopState = () => {
      const url = leerEstadoUrl();
      setDate(url.fecha && dates.includes(url.fecha) ? url.fecha : today);
      setSelectedMovie(url.pelicula ?? null);
      setSelectedSlug(url.cine ?? null);
      setQuery("");
      setSelectedFuncion(null);
      funcionPendienteUrl.current =
        url.horario && url.formato ? { horario: url.horario, formato: url.formato } : null;
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [dates, today]);

  // Resolver la función que venía en la URL cuando ya están los datos.
  useEffect(() => {
    const pendiente = funcionPendienteUrl.current;
    if (!pendiente || !cartelera.data) return;
    let encontrada:
      | { cine: Cine | CineSeed; funcion: Funcion; movieTitle: string; movieImage?: string; movieUrl?: string }
      | null = null;
    for (const c of cines) {
      if (!("peliculas" in c)) continue;
      if (selectedSlug && c.slug !== selectedSlug) continue;
      for (const p of c.peliculas) {
        if (selectedMovie && normalizeText(p.titulo) !== selectedMovie) continue;
        for (const f of p.funciones) {
          if (
            f.horario === pendiente.horario &&
            f.formato === pendiente.formato &&
            isUpcomingFuncion(f.horario, date)
          ) {
            encontrada = {
              cine: c,
              funcion: f,
              movieTitle: p.titulo,
              movieImage: p.imagen,
              movieUrl: p.url,
            };
            break;
          }
        }
        if (encontrada) break;
      }
      if (encontrada) break;
    }
    funcionPendienteUrl.current = null;
    if (encontrada) {
      setSelectedSlug(encontrada.cine.slug);
      setSelectedFuncion(
        crearSeleccionFuncion(
          encontrada.cine.slug,
          encontrada.movieTitle,
          encontrada.funcion,
          encontrada.movieImage,
          encontrada.movieUrl,
        ),
      );
    }
  }, [cartelera.data, cines, date, selectedMovie, selectedSlug]);

  // Precargar el popup en segundo plano para que abrir una función sea instantáneo.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void import("@/components/movie-popup");
    }, 2000);
    return () => window.clearTimeout(timer);
  }, []);

  // Prefetch de fechas adyacentes en segundo plano, sin competir con la carga inicial.
  useEffect(() => {
    if (!cartelera.data) return;
    const idx = dates.indexOf(date);
    const timer = window.setTimeout(() => {
      for (const i of [idx - 1, idx + 1]) {
        const d = dates[i];
        if (!d) continue;
        void queryClient.prefetchQuery({
          queryKey: ["cartelera", d],
          queryFn: () => getCartelera(d),
          staleTime: 5 * 60 * 1000,
        });
      }
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [date, dates, cartelera.data, queryClient]);

  const cinesFiltrados = useMemo(() => {
    return cines.filter((c) => {
      if (filtros.zona && c.zona !== filtros.zona) return false;
      if (filtros.cadena && c.cadena !== filtros.cadena) return false;
      if (filtros.soloFavoritos && !favoritos.favoritos.cines.includes(c.slug)) return false;
      return true;
    });
  }, [cines, filtros, favoritos.favoritos.cines]);

  const zonas = useMemo(() => [...new Set(CINES.map((c) => c.zona))], []);
  const cadenas = useMemo(
    () => [...new Set(CINES.map((c) => c.cadena))].sort((a, b) => a.localeCompare(b, "es")),
    [],
  );

  const movieMatches = useMemo(
    () => buscarPeliculas(cinesFiltrados, query),
    [cinesFiltrados, query],
  );
  const cineMatches = useMemo(
    () => buscarCines(cinesFiltrados, query),
    [cinesFiltrados, query],
  );

  const visibleSlugs = useMemo(() => {
    const hayFiltros =
      filtros.zona !== "" || filtros.cadena !== "" || filtros.soloFavoritos;
    if (selectedMovie) {
      return slugsConPelicula(cinesFiltrados, selectedMovie, date);
    }
    if (query.trim()) {
      return slugsQueMatchean(cinesFiltrados, query);
    }
    if (hayFiltros) {
      return new Set(cinesFiltrados.map((c) => c.slug));
    }
    return null;
  }, [selectedMovie, query, filtros, cinesFiltrados, date]);

  const selected = cines.find((c) => c.slug === selectedSlug);

  const resumenPelicula = useMemo(() => {
    if (!selectedMovie) return null;
    return obtenerShowtimes(cinesFiltrados, selectedMovie, date);
  }, [selectedMovie, cinesFiltrados, date]);

  const resumenPeliculaTodos = useMemo(() => {
    if (!selectedMovie) return null;
    return obtenerShowtimes(cines, selectedMovie, date);
  }, [selectedMovie, cines, date]);

  const mostrarPelicula = Boolean(selectedMovie && resumenPelicula);
  const movieTitle = resumenPeliculaTodos?.movieTitle ?? resumenPelicula?.movieTitle ?? "";
  const movieImage = resumenPeliculaTodos?.movieImage ?? resumenPelicula?.movieImage;

  const cerrarFuncion = useCallback(() => {
    funcionPendienteUrl.current = null;
    setSelectedFuncion(null);
  }, []);

  const handleSelectCine = (slug: string | null) => {
    if (slug === null) {
      setSelectedSlug(null);
      setSelectedMovie(null);
      setSelectedFuncion(null);
      funcionPendienteUrl.current = null;
      return;
    }
    setSelectedMovie(null);
    setSelectedSlug(slug);
    setSelectedFuncion((prev) => (prev && prev.cineSlug !== slug ? null : prev));
    funcionPendienteUrl.current = null;
  };

  const handleSelectFuncion = (
    cineSlug: string,
    title: string,
    funcion: Funcion,
    image?: string,
    url?: string,
  ) => {
    funcionPendienteUrl.current = null;
    setSelectedSlug(cineSlug);
    setSelectedFuncion(crearSeleccionFuncion(cineSlug, title, funcion, image, url));
  };

  const handleSelectFuncionFromCinePanel = (
    title: string,
    funcion: Funcion,
    image?: string,
    url?: string,
  ) => {
    if (selected) {
      funcionPendienteUrl.current = null;
      setSelectedFuncion(crearSeleccionFuncion(selected.slug, title, funcion, image, url));
    }
  };

  const handleCercaMio = () => {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setGeoError("Tu navegador no permite geolocalización.");
      return;
    }
    setGeoError(null);
    setGeoLoading(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const punto = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setUserPos(punto);
        setGeoLoading(false);
        const candidatos = cinesFiltrados.length ? cinesFiltrados : cines;
        const cercano = [...candidatos].sort(
          (a, b) =>
            distanciaKm(punto, { lat: a.lat, lng: a.lng }) -
            distanciaKm(punto, { lat: b.lat, lng: b.lng }),
        )[0];
        if (cercano) {
          setSelectedMovie(null);
          setSelectedSlug(cercano.slug);
          setSelectedFuncion(null);
          funcionPendienteUrl.current = null;
        }
      },
      () => {
        setGeoLoading(false);
        setGeoError("No se pudo obtener tu ubicación.");
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 300000 },
    );
  };

  return (
    <main className="relative h-dvh w-full overflow-hidden bg-bg text-fg">
      <div className="absolute inset-0 z-0">
        <MapLoader
          cines={cines}
          visibleSlugs={visibleSlugs}
          selectedSlug={selectedSlug}
          loaded={Boolean(cartelera.data)}
          onSelect={handleSelectCine}
        />
      </div>

      <div className="pointer-events-none absolute inset-0 z-10 flex flex-col">
        <header className="flex flex-col gap-3 px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-0 md:px-5 md:pt-5 md:pb-0">
          <div className="pointer-events-auto flex w-fit items-baseline gap-2 rounded-lg border border-border bg-surface/90 px-2.5 py-1 shadow-panel backdrop-blur-sm">
            <h1 className="font-display text-2xl tracking-tight text-cream md:text-3xl">CineMap</h1>
            <p className="hidden text-sm text-fg-muted sm:block">CABA y GBA</p>
          </div>
          <SearchBar
            query={query}
            onQuery={setQuery}
            date={date}
            dates={dates}
            today={today}
            onDate={(d) => {
              setDate(d);
              setSelectedFuncion(null);
              funcionPendienteUrl.current = null;
            }}
            movieMatches={movieMatches}
            cineMatches={cineMatches}
            onPickMovie={(movieKey) => {
              setSelectedMovie(movieKey);
              setSelectedSlug(null);
              setQuery("");
              setSelectedFuncion(null);
              funcionPendienteUrl.current = null;
            }}
            onPickCine={(slug) => {
              setSelectedSlug(slug);
              setSelectedMovie(null);
              setQuery("");
              setSelectedFuncion(null);
              funcionPendienteUrl.current = null;
            }}
            loading={cartelera.isFetching}
            filtros={filtros}
            onFiltros={setFiltros}
            zonas={zonas}
            cadenas={cadenas}
            onCercaMio={handleCercaMio}
            geoLoading={geoLoading}
            updatedAt={formatUpdatedAt(meta.data?.actualizado)}
          />
          {geoError ? (
            <p
              className="pointer-events-auto w-fit rounded-md border border-border bg-surface px-3 py-1.5 text-xs text-rose-300 shadow-panel"
              role="status"
            >
              {geoError}
            </p>
          ) : null}
        </header>

        <div className="flex min-h-0 flex-1 flex-col justify-end px-3 pt-2 pb-3 md:flex-row md:items-stretch md:justify-start md:px-5 md:pt-2 md:pb-5">
          {mostrarPelicula && selectedMovie ? (
            <MoviePanel
              key={selectedMovie}
              movieTitle={movieTitle}
              movieKey={selectedMovie}
              showtimes={resumenPelicula?.showtimes ?? []}
              loaded={Boolean(cartelera.data)}
              onClose={() => {
                setSelectedMovie(null);
                setSelectedFuncion(null);
              }}
              onSelectFuncion={handleSelectFuncion}
              movieImage={movieImage}
              fecha={date}
              esFavorita={favoritos.esPeliculaFavorita(selectedMovie)}
              onToggleFavorita={() => favoritos.togglePelicula(selectedMovie)}
              className={selectedFuncion ? "max-md:hidden" : ""}
            />
          ) : selected ? (
            <CinemaPanel
              cine={selected}
              loaded={Boolean(cartelera.data)}
              onClose={() => {
                setSelectedSlug(null);
                setSelectedFuncion(null);
              }}
              onSelectFuncion={handleSelectFuncionFromCinePanel}
              selectedDate={date}
              esFavorito={favoritos.esCineFavorito(selected.slug)}
              onToggleFavorito={() => favoritos.toggleCine(selected.slug)}
              userPos={userPos}
              className={selectedFuncion ? "max-md:hidden" : ""}
            />
          ) : null}
        </div>

        {selectedFuncion && selected ? (
          <Suspense fallback={null}>
            <MoviePopup
              key={`${selectedFuncion.cineSlug}-${selectedFuncion.movieTitle}-${selectedFuncion.funcion.horario}-${selectedFuncion.funcion.formato}`}
              movieTitle={selectedFuncion.movieTitle}
              cineName={selected.nombre}
              cineDireccion={selected.direccion}
              cadena={selected.cadena}
              fecha={date}
              funcion={selectedFuncion.funcion}
              movieImage={selectedFuncion.movieImage}
              movieUrl={selectedFuncion.movieUrl}
              onClose={cerrarFuncion}
            />
          </Suspense>
        ) : null}
      </div>
    </main>
  );
}


