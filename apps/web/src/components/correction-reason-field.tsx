import { Label } from "@ibt-his-platform/ui/components/label";
import { Textarea } from "@ibt-his-platform/ui/components/textarea";
import { History } from "lucide-react";

/**
 * Motivo de corrección de un registro clínico (R—07).
 *
 * Aparece solo al editar, nunca al crear: crear no es corregir. El texto
 * explica que el valor anterior no se pierde, porque la razón por la que la
 * gente omite el motivo es creer que está justificando un borrado — y aquí no
 * se borra nada, se añade una revisión.
 *
 * Compartido por diagnósticos, observaciones, procedimientos y alergias: la
 * exigencia es la misma en los cuatro y debe leerse igual.
 */
export function CorrectionReasonField({
  id = "correction-reason",
  onChange,
  value,
}: {
  id?: string;
  onChange: (value: string) => void;
  value: string;
}) {
  return (
    <div className="space-y-1 md:col-span-3">
      <Label htmlFor={id}>Motivo de la corrección *</Label>
      <Textarea
        id={id}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Error de digitación en el código, se precisa el diagnóstico tras el resultado de laboratorio…"
        rows={2}
        value={value}
      />
      <p className="flex items-start gap-1.5 text-muted-foreground text-xs">
        <History className="mt-0.5 shrink-0" size={12} />
        <span>
          El valor anterior no se borra: queda en el historial del registro
          junto a este motivo y a su autor.
        </span>
      </p>
    </div>
  );
}
