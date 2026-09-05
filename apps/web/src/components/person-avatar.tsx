import { cn } from "@ibt-his-platform/ui/lib/utils";

/**
 * Iniciales de una persona en un círculo.
 *
 * El color sale del **sexo al nacer** cuando se conoce, con los códigos del
 * catálogo peruano (M/F/I). Es un indicio visual, no el dato: el sexo se sigue
 * mostrando escrito, porque un color no se lee en voz alta ni sobrevive a una
 * impresión en blanco y negro.
 *
 * Sin sexo conocido el círculo es neutro. Elegir un color por defecto —azul
 * para todos, por ejemplo— afirmaría algo que no se sabe.
 */

const TONE_BY_SEX: Record<string, string> = {
  F: "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-200",
  I: "bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-200",
  M: "bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-200",
};

const NEUTRAL_TONE =
  "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300";

const WHITESPACE = /\s+/;

const SIZES = {
  lg: "size-16 text-lg",
  md: "size-9 text-xs",
  sm: "size-7 text-[10px]",
} as const;

/** Iniciales a partir del nombre: la primera de los dos primeros términos. */
export function initialsOf(fullName: string | null | undefined): string {
  if (!fullName?.trim()) {
    return "—";
  }
  const parts = fullName.trim().split(WHITESPACE).slice(0, 2);
  return parts.map((part) => part.charAt(0).toUpperCase()).join("");
}

export function PersonAvatar({
  className,
  name,
  sexAtBirth,
  size = "md",
}: {
  className?: string;
  name: string | null | undefined;
  sexAtBirth?: string | null;
  size?: keyof typeof SIZES;
}) {
  const tone = sexAtBirth
    ? (TONE_BY_SEX[sexAtBirth] ?? NEUTRAL_TONE)
    : NEUTRAL_TONE;

  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full font-semibold",
        SIZES[size],
        tone,
        className
      )}
    >
      {initialsOf(name)}
    </span>
  );
}
