import { useCallback, useEffect, useState } from "react";

export type Favoritos = {
  cines: string[];
  peliculas: string[];
};

const STORAGE_KEY = "cinemap:favoritos:v1";
const VACIO: Favoritos = { cines: [], peliculas: [] };

function leerFavoritos(): Favoritos {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return VACIO;
    const parsed = JSON.parse(raw) as Partial<Favoritos>;
    return {
      cines: Array.isArray(parsed.cines) ? parsed.cines.filter((s) => typeof s === "string") : [],
      peliculas: Array.isArray(parsed.peliculas)
        ? parsed.peliculas.filter((s) => typeof s === "string")
        : [],
    };
  } catch {
    return VACIO;
  }
}

function alternar(lista: string[], valor: string): string[] {
  return lista.includes(valor) ? lista.filter((v) => v !== valor) : [...lista, valor];
}

export function useFavoritos() {
  const [favoritos, setFavoritos] = useState<Favoritos>(VACIO);
  const [listo, setListo] = useState(false);

  useEffect(() => {
    setFavoritos(leerFavoritos());
    setListo(true);
  }, []);

  useEffect(() => {
    if (!listo) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(favoritos));
    } catch {
      // localStorage puede no estar disponible (modo privado/cuota).
    }
  }, [favoritos, listo]);

  const toggleCine = useCallback((slug: string) => {
    setFavoritos((f) => ({ ...f, cines: alternar(f.cines, slug) }));
  }, []);

  const togglePelicula = useCallback((movieKey: string) => {
    setFavoritos((f) => ({ ...f, peliculas: alternar(f.peliculas, movieKey) }));
  }, []);

  return {
    favoritos,
    toggleCine,
    togglePelicula,
    esCineFavorito: (slug: string) => favoritos.cines.includes(slug),
    esPeliculaFavorita: (key: string) => favoritos.peliculas.includes(key),
  };
}
