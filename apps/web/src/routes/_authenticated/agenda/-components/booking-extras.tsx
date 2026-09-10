import { Label } from "@ibt-his-platform/ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@ibt-his-platform/ui/components/select";
import { cn } from "@ibt-his-platform/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { CalendarRange, CheckCircle2, Info, XCircle } from "lucide-react";

import { orpc } from "@/utils/orpc";

export type Cadence =
  | "weekly"
  | "biweekly"
  | "monthly"
  | "bimonthly"
  | "quarterly";

export type VisitType = "first_time" | "follow_up";

export const CADENCE_OPTIONS: { label: string; value: Cadence }[] = [
  { label: "Semanal", value: "weekly" },
  { label: "Cada 15 días", value: "biweekly" },
  { label: "Mensual", value: "monthly" },
  { label: "Cada 2 meses", value: "bimonthly" },
  { label: "Trimestral", value: "quarterly" },
];

const VISIT_TYPE_OPTIONS: { label: string; value: VisitType }[] = [
  { label: "Primera vez", value: "first_time" },
  { label: "Control", value: "follow_up" },
];

function labelFor<T extends string>(
  options: readonly { label: string; value: T }[],
  value: unknown
): string {
  return options.find((o) => o.value === value)?.label ?? String(value ?? "");
}

/**
 * Primera vez o control.
 *
 * Se muestra la sugerencia del sistema con el motivo por el que la dedujo, y
 * se deja cambiar: hay remisiones que son primera vez aunque el paciente
 * viniera el mes pasado, y el historial no las ve. Como las dos se facturan con
 * códigos CPMS distintos, quien agenda tiene que poder corregirlo.
 */
export function VisitTypeField({
  onChange,
  patientId,
  specialtyCode,
  value,
}: {
  onChange: (next: VisitType) => void;
  patientId: string;
  specialtyCode: string;
  value: VisitType;
}) {
  const suggestion = useQuery({
    ...orpc.scheduling.suggestVisitType.queryOptions({
      input: { patientId, specialtyCode: specialtyCode || null },
    }),
    enabled: Boolean(patientId),
  });

  const suggested = suggestion.data?.visitType;
  const differsFromSuggestion = Boolean(suggested && suggested !== value);

  return (
    <div className="space-y-1">
      <Label htmlFor="visit-type">Tipo de consulta *</Label>
      <Select onValueChange={(v) => onChange(v as VisitType)} value={value}>
        <SelectTrigger id="visit-type">
          <SelectValue>
            {(current) => labelFor(VISIT_TYPE_OPTIONS, current)}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {VISIT_TYPE_OPTIONS.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {suggestion.data && (
        <p
          className={cn(
            "flex items-start gap-1.5 text-[11px] leading-snug",
            differsFromSuggestion
              ? "text-amber-700 dark:text-amber-400"
              : "text-muted-foreground"
          )}
        >
          <Info aria-hidden="true" className="mt-0.5 shrink-0" size={12} />
          {differsFromSuggestion
            ? `El sistema sugería «${labelFor(VISIT_TYPE_OPTIONS, suggested)}»: ${suggestion.data.reason}`
            : suggestion.data.reason}
        </p>
      )}

      <p className="text-[11px] text-muted-foreground/80">
        Primera vez y control se facturan con códigos CPMS distintos.
      </p>
    </div>
  );
}

export interface SeriesConfig {
  cadence: Cadence;
  enabled: boolean;
  occurrences: number;
}

export const DEFAULT_SERIES: SeriesConfig = {
  cadence: "weekly",
  enabled: false,
  occurrences: 4,
};

/**
 * Serie de citas: la cadencia y cuántas sesiones.
 *
 * La vista previa es obligatoria antes de reservar. Una serie puede caer en
 * días sin agenda —un control mensual que aterriza en sábado, un ciclo que se
 * sale de la vigencia de la parrilla— y quien agenda tiene que verlo antes de
 * prometerle nada al paciente, no descubrirlo después.
 */
export function SeriesField({
  onChange,
  patientId,
  reason,
  siteId,
  slotId,
  value,
}: {
  onChange: (next: SeriesConfig) => void;
  patientId: string;
  reason: string;
  siteId: string;
  slotId: string;
  value: SeriesConfig;
}) {
  const preview = useQuery({
    ...orpc.scheduling.previewSeries.queryOptions({
      input: {
        cadence: value.cadence,
        firstSlotId: slotId,
        occurrences: value.occurrences,
        patientId,
        reason: reason.trim() || "Serie de citas",
        siteId,
      },
    }),
    enabled: value.enabled && Boolean(slotId && siteId && patientId),
  });

  const occurrences = preview.data?.occurrences ?? [];

  return (
    <div className="space-y-3 rounded-lg border bg-muted/30 p-3">
      <label
        className="flex cursor-pointer items-start gap-2"
        htmlFor="series-enabled"
      >
        <input
          checked={value.enabled}
          className="mt-0.5 size-4 accent-primary"
          id="series-enabled"
          onChange={(event) =>
            onChange({ ...value, enabled: event.target.checked })
          }
          type="checkbox"
        />
        <span>
          <span className="flex items-center gap-1.5 font-medium text-sm">
            <CalendarRange aria-hidden="true" size={14} />
            Repetir esta cita
          </span>
          <span className="block text-[11px] text-muted-foreground">
            Para ciclos de terapia o controles periódicos. Todas quedan
            enlazadas como una misma serie.
          </span>
        </span>
      </label>

      {value.enabled && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="series-cadence">Cada</Label>
              <Select
                onValueChange={(v) =>
                  onChange({ ...value, cadence: v as Cadence })
                }
                value={value.cadence}
              >
                <SelectTrigger id="series-cadence">
                  <SelectValue>
                    {(current) => labelFor(CADENCE_OPTIONS, current)}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {CADENCE_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="series-count">Sesiones</Label>
              <Select
                onValueChange={(v) =>
                  onChange({ ...value, occurrences: Number(v as string) })
                }
                value={String(value.occurrences)}
              >
                <SelectTrigger id="series-count">
                  <SelectValue>{(current) => `${current} citas`}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {[2, 3, 4, 5, 6, 8, 10, 12].map((count) => (
                    <SelectItem key={count} value={String(count)}>
                      {count} citas
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {!slotId && (
            <p className="text-[11px] text-muted-foreground">
              Elija primero el cupo de la primera cita: la serie se calcula a
              partir de su día y hora.
            </p>
          )}

          {preview.isLoading && (
            <p className="text-[11px] text-muted-foreground">
              Calculando la serie…
            </p>
          )}

          {preview.data && (
            <div className="space-y-1.5">
              <p
                className={cn(
                  "font-medium text-xs",
                  preview.data.unmatched > 0
                    ? "text-amber-700 dark:text-amber-400"
                    : "text-emerald-700 dark:text-emerald-400"
                )}
              >
                {preview.data.summary}
              </p>
              <ul className="space-y-0.5">
                {occurrences.map((row, index) => (
                  <li
                    className="flex items-center gap-1.5 text-[11px]"
                    key={row.targetAt.toString()}
                  >
                    {row.slotId ? (
                      <CheckCircle2
                        aria-hidden="true"
                        className="shrink-0 text-emerald-600"
                        size={12}
                      />
                    ) : (
                      <XCircle
                        aria-hidden="true"
                        className="shrink-0 text-amber-600"
                        size={12}
                      />
                    )}
                    <span className="w-4 shrink-0 text-muted-foreground tabular-nums">
                      {index + 1}
                    </span>
                    <span
                      className={
                        row.slotId ? "" : "text-muted-foreground line-through"
                      }
                    >
                      {new Date(row.targetAt).toLocaleDateString("es-PE", {
                        day: "2-digit",
                        month: "short",
                        weekday: "short",
                        year: "numeric",
                      })}
                    </span>
                    {!row.slotId && (
                      <span className="text-amber-700 dark:text-amber-400">
                        sin cupo
                      </span>
                    )}
                  </li>
                ))}
              </ul>
              {preview.data.unmatched > 0 && (
                <p className="text-[11px] text-muted-foreground leading-snug">
                  Las fechas sin cupo no se reservan y no se mueven a otro día:
                  eso rompería la cadencia. Habrá que agendarlas aparte.
                </p>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
