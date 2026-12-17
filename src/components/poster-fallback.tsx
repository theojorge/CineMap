import { cn } from "@/lib/utils";

const VACIAS = new Set([
  "de",
  "del",
  "la",
  "las",
  "el",
  "los",
  "y",
  "a",
  "en",
  "un",
  "una",
  "que",
  "no",
  "con",
  "se",
  "vs",
]);

function iniciales(titulo: string): string {
  const palabras = titulo
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/\s+/)
    .filter((p) => p.length > 0 && !VACIAS.has(p.toLowerCase()));
  const letras = palabras
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
  return letras || titulo.slice(0, 2).toUpperCase();
}

export function PosterFallback({
  title,
  className,
}: {
  title: string;
  className?: string;
}) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "flex shrink-0 flex-col items-center justify-center gap-1 overflow-hidden rounded-sm border border-border bg-gradient-to-br from-surface-2 to-surface p-1 text-center",
        className,
      )}
    >
      <span className="font-display text-base leading-none text-cream/80">
        {iniciales(title)}
      </span>
      <span className="line-clamp-2 text-[7px] leading-tight text-fg-subtle">{title}</span>
    </div>
  );
}
