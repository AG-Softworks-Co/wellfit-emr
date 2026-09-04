import { Label } from "@ibt-his-platform/ui/components/label";
import { Textarea } from "@ibt-his-platform/ui/components/textarea";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";

import { orpc } from "@/utils/orpc";

/**
 * Nota administrativa de una cita (R—01 · G—01).
 *
 * La cita es un acuerdo administrativo: quién, cuándo, dónde y con qué motivo
 * declarado. Lo que se encuentra, se mide o se prescribe pertenece a la
 * atención.
 *
 * El campo se llamaba «Notas» e invitaba a «información adicional para el
 * profesional», que es exactamente una invitación a escribir clínica donde no
 * corresponde. Lo escrito aquí no se versiona (R—07), no se firma y no entra en
 * el índice de la historia: quien anota un hallazgo aquí lo está sacando del
 * expediente creyendo lo contrario.
 *
 * El aviso no bloquea. Filtrar texto libre por heurística acabaría rechazando
 * notas administrativas legítimas, y la reacción sería redactarlas peor para
 * esquivar el filtro.
 */
export function AppointmentNoteField({
  id = "appointment-note",
  onChange,
  value,
}: {
  id?: string;
  onChange: (value: string) => void;
  value: string;
}) {
  const { data } = useQuery({
    ...orpc.appointments.checkNoteBoundary.queryOptions({
      input: { notes: value },
    }),
    enabled: value.trim().length > 0,
  });

  return (
    <div className="space-y-1">
      <Label htmlFor={id}>Nota administrativa (opcional)</Label>
      <Textarea
        id={id}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Requiere silla de ruedas, viene con acompañante, confirmar por teléfono…"
        rows={2}
        value={value}
      />
      <p className="text-muted-foreground text-xs">
        Datos logísticos de la cita. Lo clínico se registra en la atención: esta
        nota no se versiona ni se firma.
      </p>

      {data?.warning ? (
        <div className="flex items-start gap-2 rounded-sm border border-amber-300 bg-amber-50/80 px-3 py-2 text-amber-950 text-xs dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
          <AlertTriangle className="mt-0.5 shrink-0" size={13} />
          <span>{data.warning}</span>
        </div>
      ) : null}
    </div>
  );
}
