/**
 * Pinta un código clínico: su etiqueta si el vocabulario lo reconoce, y el
 * código crudo y marcado si no.
 *
 * Existe porque lo contrario ya pasó. Los mapas de etiquetas traducían valores
 * que el sistema no admite, así que un episodio con la clase `ambulatory`
 * —inválida— se pintaba «Ambulatoria», idéntico a uno con `AMB`. El dato roto
 * era invisible justo para la persona que podía arreglarlo.
 */

import { cn } from "@ibt-his-platform/ui/lib/utils";
import type { CodeLabel } from "@/lib/clinical-labels";

export function ClinicalCode({
  className,
  value,
}: {
  className?: string;
  value: CodeLabel;
}) {
  if (!value.label) {
    return <span className="text-muted-foreground">—</span>;
  }

  if (value.known) {
    return <span className={className}>{value.label}</span>;
  }

  /*
    Ambar y no rojo: no es un error de la persona que mira, es un dato que entro
    mal antes. Rojo la culparia de algo que no hizo, y el aviso que culpa se
    aprende a ignorar.
  */
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 font-mono text-amber-700 text-xs dark:text-amber-500",
        className
      )}
      title="Este valor no está en el catálogo del sistema. Se muestra tal cual está guardado."
    >
      <span aria-hidden="true">⚠</span>
      {value.label}
      <span className="sr-only">(valor sin catalogar)</span>
    </span>
  );
}
