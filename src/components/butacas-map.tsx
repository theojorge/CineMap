import { useState } from "react";
import { Armchair, Loader2, X } from "lucide-react";
import type { Butaca } from "@/lib/cines/butacas";
import type { ResumenDisponibilidadCinemark } from "@/lib/cines/cinemark";

type Props = {
  butacas: Butaca[];
  onClose: () => void;
  isLoading?: boolean;
  error?: string;
  resumen?: ResumenDisponibilidadCinemark;
};

const PILL =
  "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium";

export function ButacasMap({ butacas, onClose, isLoading, error, resumen }: Props) {
  const [selectedButaca, setSelectedButaca] = useState<Butaca | null>(null);

  if (isLoading) {
    return <PanelEstado loading text="Cargando butacas..." onClose={onClose} />;
  }

  if (resumen) {
    return <ResumenButacas resumen={resumen} onClose={onClose} />;
  }

  if (!butacas || butacas.length === 0) {
    const mensaje =
      error && /^Showcase:|credenciales/i.test(error)
        ? error.replace(/^Showcase:\s*/i, "")
        : error
          ? "No se pudieron obtener las butacas"
          : "No hay información de butacas disponible.";
    return <PanelEstado text={mensaje} onClose={onClose} />;
  }

  const zonas = butacas.reduce(
    (acc, butaca) => {
      const zona = butaca.NombreZona || "General";
      if (!acc[zona]) acc[zona] = [];
      acc[zona].push(butaca);
      return acc;
    },
    {} as Record<string, Butaca[]>,
  );

  const disponibles = butacas.filter((b) => b.Disponible === "available").length;
  const ocupadas = butacas.filter((b) => b.Disponible === "sold").length;
  const total = butacas.length;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <header className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold tracking-tight text-fg">
            Disponibilidad de butacas
          </h3>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className={`${PILL} border-emerald-400/20 bg-emerald-400/10 text-emerald-300`}>
              <span className="size-1.5 rounded-full bg-emerald-400" />
              {disponibles} libres
            </span>
            <span className={`${PILL} border-rose-400/20 bg-rose-400/10 text-rose-300`}>
              <span className="size-1.5 rounded-full bg-rose-400/80" />
              {ocupadas} ocupadas
            </span>
            <span className="px-1 text-[11px] tabular-nums text-fg-subtle">{total} total</span>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg"
          aria-label="Ocultar butacas"
        >
          <X className="size-4" />
        </button>
      </header>

      <div className="scrollbar-slim min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {Object.entries(zonas).map(([nombreZona, butacasZona]) => (
          <div key={nombreZona} className="mb-3 last:mb-0">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-2 px-2.5 py-0.5 text-[11px] font-medium text-fg">
                <Armchair className="size-3 text-fg-subtle" />
                {nombreZona}
              </span>
              <span className="text-[10px] tabular-nums text-fg-subtle">
                {butacasZona.length} butacas
              </span>
            </div>
            <div className="rounded-xl border border-border/70 bg-[#100f0d] p-2.5">
              <ButacasGrid
                butacas={butacasZona}
                selectedButaca={selectedButaca}
                onSelect={setSelectedButaca}
              />
            </div>
          </div>
        ))}
      </div>

      {selectedButaca && (
        <div className="shrink-0 border-t border-border px-4 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-2 px-2 py-0.5 font-medium text-fg">
                <Armchair className="size-3 text-fg-subtle" />
                Butaca {selectedButaca.Nombre}
              </span>
              <span className="truncate text-fg-muted">{selectedButaca.NombreZona}</span>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                  selectedButaca.Disponible === "available"
                    ? "bg-emerald-400/10 text-emerald-300"
                    : "bg-rose-400/10 text-rose-300"
                }`}
              >
                <span
                  className={`size-1.5 rounded-full ${
                    selectedButaca.Disponible === "available" ? "bg-emerald-400" : "bg-rose-400"
                  }`}
                />
                {selectedButaca.Disponible === "available" ? "Disponible" : "Ocupada"}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setSelectedButaca(null)}
              className="flex size-6 shrink-0 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg"
              aria-label="Cerrar detalle de butaca"
            >
              <X className="size-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function PanelEstado({
  text,
  loading,
  onClose,
}: {
  text: string;
  loading?: boolean;
  onClose: () => void;
}) {
  return (
    <div className="flex items-start justify-between gap-3 px-4 py-4">
      <div className="flex items-center gap-2">
        {loading ? (
          <Loader2 className="size-4 animate-spin text-fg-muted" />
        ) : (
          <Armchair className="size-4 text-fg-subtle" />
        )}
        <span className="text-sm text-fg-muted">{text}</span>
      </div>
      <button
        type="button"
        onClick={onClose}
        className="flex size-7 shrink-0 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg"
        aria-label="Ocultar butacas"
      >
        <X className="size-4" />
      </button>
    </div>
  );
}

function ResumenButacas({
  resumen,
  onClose,
}: {
  resumen: ResumenDisponibilidadCinemark;
  onClose: () => void;
}) {
  const total = Math.max(resumen.capacidad, 0);
  const disponibles = Math.max(resumen.disponibles, 0);
  const pct = total > 0 ? Math.min(100, Math.round((disponibles / total) * 100)) : 0;
  const estado = resumen.estado.toUpperCase();
  const info =
    estado === "FULL" || disponibles === 0
      ? { texto: "Sin butacas disponibles", color: "text-rose-300", bar: "bg-rose-400" }
      : estado === "LOW"
        ? { texto: "Poca disponibilidad", color: "text-orange-300", bar: "bg-orange-400" }
        : estado === "MEDIUM"
          ? { texto: "Disponibilidad media", color: "text-amber-300", bar: "bg-amber-400" }
          : { texto: "Alta disponibilidad", color: "text-emerald-300", bar: "bg-emerald-400" };

  return (
    <div className="flex flex-col">
      <header className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
        <div>
          <h3 className="text-sm font-semibold tracking-tight text-fg">
            Disponibilidad de butacas
          </h3>
          <p className={`mt-1 text-[11px] font-medium ${info.color}`}>{info.texto}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg"
          aria-label="Ocultar butacas"
        >
          <X className="size-4" />
        </button>
      </header>
      <div className="px-4 py-3">
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <span className="text-2xl font-semibold tabular-nums tracking-tight text-fg">
            {disponibles}
          </span>
          <span className="text-xs text-fg-muted">de {total} butacas disponibles</span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
          <div
            className={`h-full rounded-full transition-[width] duration-500 ${info.bar}`}
            style={{ width: `${pct}%` }}
          />
        </div>
        <p className="mt-2.5 text-[11px] text-fg-subtle">
          Disponibilidad en tiempo real de Cinemark ({pct}% libre).
        </p>
      </div>
    </div>
  );
}

function ButacasGrid({
  butacas,
  selectedButaca,
  onSelect,
}: {
  butacas: Butaca[];
  selectedButaca: Butaca | null;
  onSelect: (butaca: Butaca) => void;
}) {
  // Agrupar por filas/columnas densas: cada Y distinta = una fila,
  // cada X distinta = una columna. Evita grillas gigantes con celdas vacías
  // cuando las coordenadas crudas vienen muy espaciadas.
  const xs = [...new Set(butacas.map((b) => parseInt(b.X)))].sort((a, b) => a - b);
  const ys = [...new Set(butacas.map((b) => parseInt(b.Y)))].sort((a, b) => a - b);
  const xIndex = new Map(xs.map((v, i) => [v, i]));
  const yIndex = new Map(ys.map((v, i) => [v, i]));

  const width = xs.length;
  const height = ys.length;

  const positionMap = new Map<string, Butaca>();
  butacas.forEach((butaca) => {
    const key = `${xIndex.get(parseInt(butaca.X))},${yIndex.get(parseInt(butaca.Y))}`;
    positionMap.set(key, butaca);
  });

  // Tamaño fijo y uniforme: en salas grandes la grilla scrollea en vez de
  // achicar las butacas.
  const SEAT_W = 20;
  const SEAT_H = 18;

  return (
    <div>
      <div className="mb-2.5">
        <div className="relative mx-auto h-6 w-[72%] overflow-hidden rounded-t-[999px] border-x border-t border-cream/15 bg-gradient-to-b from-cream/[0.08] to-transparent">
          <span className="absolute inset-x-0 bottom-1.5 text-center text-[8px] font-semibold uppercase tracking-[0.32em] text-fg-subtle">
            Pantalla
          </span>
        </div>
      </div>

      <div className="scrollbar-slim overflow-x-auto pb-1">
        <div
          className="mx-auto grid w-max gap-[3px]"
          style={{ gridTemplateColumns: `repeat(${width}, ${SEAT_W}px)` }}
        >
          {Array.from({ length: height }).map((_, y) =>
            Array.from({ length: width }).map((_, x) => {
              const key = `${x},${y}`;
              const butaca = positionMap.get(key);

              if (!butaca) {
                return <div key={key} style={{ width: SEAT_W, height: SEAT_H }} />;
              }

              const isAvailable = butaca.Disponible === "available";
              const isSelected = selectedButaca === butaca;
              const estado = isAvailable ? "Disponible" : "Ocupada";

              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => onSelect(butaca)}
                  style={{ width: SEAT_W, height: SEAT_H }}
                  className={`flex items-center justify-center rounded-[5px] transition-all duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-cream/60 ${
                    isAvailable
                      ? "text-emerald-400/90 hover:scale-110 hover:bg-emerald-400/15"
                      : "text-rose-300/40 hover:scale-110 hover:bg-rose-400/10"
                  } ${isSelected ? "bg-cream/10 ring-1 ring-cream/70" : ""}`}
                  title={`Butaca ${butaca.Nombre} - ${estado}`}
                  aria-label={`Butaca ${butaca.Nombre} - ${estado}`}
                >
                  <svg viewBox="0 0 20 18" className="size-full" aria-hidden="true">
                    <rect
                      x="4"
                      y="1.5"
                      width="12"
                      height="7.5"
                      rx="2.5"
                      fill="currentColor"
                      opacity={isAvailable ? 0.45 : 0.35}
                    />
                    <rect
                      x="2.5"
                      y="7.5"
                      width="15"
                      height="8"
                      rx="2.5"
                      fill="currentColor"
                      opacity={isAvailable ? 0.95 : 0.6}
                    />
                    {isAvailable && (
                      <rect
                        x="4.5"
                        y="9.5"
                        width="11"
                        height="4"
                        rx="1.5"
                        fill="#0c0b0a"
                        opacity="0.2"
                      />
                    )}
                  </svg>
                </button>
              );
            }),
          )}
        </div>
      </div>
    </div>
  );
}
