import { Badge } from "@ibt-his-platform/ui/components/badge";

/**
 * Distintivo de prioridad de triaje.
 *
 * Compartido entre la cola de emergencia, el censo y el detalle de la atención:
 * el color de una prioridad tiene que significar lo mismo en toda la aplicación,
 * y eso solo se garantiza si sale de un único sitio.
 */
const TONE: Record<string, string> = {
  I: "border-red-400 bg-red-100 font-semibold text-red-950 dark:border-red-800 dark:bg-red-950/70 dark:text-red-50",
  II: "border-orange-300 bg-orange-50 text-orange-900 dark:border-orange-900 dark:bg-orange-950/50 dark:text-orange-100",
  III: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-100",
  IV: "border-slate-300 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200",
};

const LABEL: Record<string, string> = {
  I: "Emergencia",
  II: "Urgencia mayor",
  III: "Urgencia menor",
  IV: "No urgente",
};

export function TriageBadge({
  priority,
  showLabel = true,
}: {
  priority: string;
  showLabel?: boolean;
}) {
  const tone =
    TONE[priority] ??
    "border-slate-300 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400";

  return (
    <Badge className={tone}>
      <span className="tabular-nums">{priority}</span>
      {showLabel && LABEL[priority] ? (
        <span className="ml-1.5 font-normal">{LABEL[priority]}</span>
      ) : null}
    </Badge>
  );
}
