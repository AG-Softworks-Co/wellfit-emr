const TONE: Record<string, { dot: string; label: string; pill: string }> = {
  cancelled: {
    dot: "bg-red-500",
    label: "Cancelada",
    pill: "border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-300",
  },
  finished: {
    dot: "bg-emerald-500",
    label: "Finalizada",
    pill: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300",
  },
  "in-progress": {
    dot: "bg-amber-500",
    label: "En progreso",
    pill: "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300",
  },
};

/**
 * Estado de una atención.
 *
 * Lleva punto de color **y** texto: el color acelera la lectura de una lista
 * larga, pero por sí solo no distingue nada para quien no lo percibe ni
 * sobrevive a una impresión.
 *
 * Un estado que no esté en la tabla se muestra crudo en vez de caer en un
 * genérico: enterarse de que existe un estado sin traducir es más útil que
 * verlo disfrazado de «Desconocido».
 */
export function EncounterStatusBadge({ status }: { status: string }) {
  const tone = TONE[status];

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium text-[11px] ${
        tone?.pill ??
        "border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
      }`}
    >
      <span
        className={`size-1.5 rounded-full ${tone?.dot ?? "bg-slate-400"}`}
      />
      {tone?.label ?? status}
    </span>
  );
}
