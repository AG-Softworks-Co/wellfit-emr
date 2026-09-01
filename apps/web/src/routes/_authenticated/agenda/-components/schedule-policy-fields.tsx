import { Label } from "@ibt-his-platform/ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@ibt-his-platform/ui/components/select";
import { cn } from "@ibt-his-platform/ui/lib/utils";
import { Info } from "lucide-react";

export interface SchedulePolicy {
  allowOverbooking: boolean;
  cancellationLeadMinutes: number;
  maxOverbookingsPerDay: number;
}

export const DEFAULT_SCHEDULE_POLICY: SchedulePolicy = {
  allowOverbooking: true,
  cancellationLeadMinutes: 120,
  maxOverbookingsPerDay: 2,
};

/**
 * Opciones en lenguaje del mostrador, no en minutos sueltos. Quien configura
 * una agenda piensa en «dos horas antes», no en «120».
 */
const LEAD_OPTIONS = [
  {
    hint: "Se republica casi cualquier cancelación",
    label: "30 minutos",
    value: 30,
  },
  { hint: "Da tiempo a llamar a otro paciente", label: "1 hora", value: 60 },
  { hint: "Recomendado para consulta externa", label: "2 horas", value: 120 },
  {
    hint: "Para consultas que requieren preparación",
    label: "4 horas",
    value: 240,
  },
  {
    hint: "El paciente debe poder organizarse",
    label: "24 horas",
    value: 1440,
  },
  {
    hint: "Agendas que se planifican con semanas",
    label: "48 horas",
    value: 2880,
  },
];

const CAP_OPTIONS = [
  { hint: "La capacidad no se amplía nunca", label: "Ninguno", value: 0 },
  { hint: "Solo para casos excepcionales", label: "1 por día", value: 1 },
  { hint: "Recomendado para consulta externa", label: "2 por día", value: 2 },
  { hint: "Agendas con mucha demanda", label: "3 por día", value: 3 },
  { hint: "Solo si la consulta lo aguanta", label: "5 por día", value: 5 },
];

function FieldHint({ children }: { children: React.ReactNode }) {
  return (
    <p className="mt-1 text-[11px] text-muted-foreground leading-snug">
      {children}
    </p>
  );
}

/**
 * Las tres decisiones de política de una parrilla, juntas y explicadas.
 *
 * Estaban solo en base de datos: el Maestro de Agenda no podía tocarlas sin
 * pedirle a alguien que corriera un `UPDATE`. Cada una cambia lo que el sistema
 * hace de verdad, así que se muestran con su consecuencia al lado —no basta
 * con etiquetar el campo, hay que decir qué pasa si se mueve.
 */
export function SchedulePolicyFields({
  className,
  disabled = false,
  onChange,
  value,
}: {
  className?: string;
  disabled?: boolean;
  onChange: (next: SchedulePolicy) => void;
  value: SchedulePolicy;
}) {
  const set = <K extends keyof SchedulePolicy>(
    key: K,
    next: SchedulePolicy[K]
  ) => onChange({ ...value, [key]: next });

  const overbookingClosed = !value.allowOverbooking;

  return (
    <div className={cn("space-y-4", className)}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="policy-lead">
            Antelación para reasignar un cupo cancelado
          </Label>
          <Select
            disabled={disabled}
            onValueChange={(v) =>
              set("cancellationLeadMinutes", Number(v as string))
            }
            value={String(value.cancellationLeadMinutes)}
          >
            <SelectTrigger className="mt-1" id="policy-lead">
              <SelectValue>
                {(current) =>
                  LEAD_OPTIONS.find((o) => String(o.value) === String(current))
                    ?.label ?? `${current} min`
                }
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {LEAD_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={String(option.value)}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldHint>
            {LEAD_OPTIONS.find((o) => o.value === value.cancellationLeadMinutes)
              ?.hint ?? "Margen mínimo para volver a ofrecer el cupo."}{" "}
            Si se cancela con menos margen, el cupo se retira en vez de
            publicarse: nadie alcanzaría a tomarlo.
          </FieldHint>
        </div>

        <div>
          <Label htmlFor="policy-cap">Sobrecupos permitidos</Label>
          <Select
            disabled={disabled}
            onValueChange={(v) => {
              const next = Number(v as string);
              // «Ninguno» y «sobrecupo cerrado» son la misma decisión: se
              // mantienen coherentes para que no queden en estados que se
              // contradicen entre sí.
              onChange({
                ...value,
                allowOverbooking: next > 0,
                maxOverbookingsPerDay: next,
              });
            }}
            value={String(
              value.allowOverbooking ? value.maxOverbookingsPerDay : 0
            )}
          >
            <SelectTrigger className="mt-1" id="policy-cap">
              <SelectValue>
                {(current) =>
                  CAP_OPTIONS.find((o) => String(o.value) === String(current))
                    ?.label ?? String(current)
                }
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {CAP_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={String(option.value)}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldHint>
            {overbookingClosed
              ? "Esta agenda no admite exceder su capacidad. Úselo cuando el límite es físico: un quirófano, una sala de procedimientos."
              : `Admisión podrá abrir hasta ${value.maxOverbookingsPerDay} cita${value.maxOverbookingsPerDay === 1 ? "" : "s"} extra por día, siempre con justificación escrita.`}
          </FieldHint>
        </div>
      </div>

      <p className="flex items-start gap-2 rounded-md bg-muted/60 px-3 py-2 text-[11px] text-muted-foreground leading-snug">
        <Info aria-hidden="true" className="mt-0.5 shrink-0" size={13} />
        Estas reglas las aplica el servidor en cada cancelación y en cada
        sobrecupo, no solo esta pantalla. Un sobrecupo nunca se abre sobre una
        franja bloqueada ni sobre un día que el profesional no trabaja.
      </p>
    </div>
  );
}

/** Resumen de una línea, para la ficha de cada parrilla ya creada. */
export function schedulePolicySummary(policy: SchedulePolicy): string {
  const lead =
    LEAD_OPTIONS.find((o) => o.value === policy.cancellationLeadMinutes)
      ?.label ?? `${policy.cancellationLeadMinutes} min`;

  const cap = policy.allowOverbooking
    ? `${policy.maxOverbookingsPerDay} sobrecupo${policy.maxOverbookingsPerDay === 1 ? "" : "s"}/día`
    : "sin sobrecupo";

  return `Reasigna con ${lead} · ${cap}`;
}
