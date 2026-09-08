import {
  SCHEDULE_MODALITY_OPTIONS,
  scheduleModalityLabel,
} from "@ibt-his-platform/api/clinical/code-labels";
import { Button } from "@ibt-his-platform/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ibt-his-platform/ui/components/dialog";
import { Input } from "@ibt-his-platform/ui/components/input";
import { Label } from "@ibt-his-platform/ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@ibt-his-platform/ui/components/select";
import { cn } from "@ibt-his-platform/ui/lib/utils";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  CalendarClock,
  Clock,
  Loader2,
  Plus,
  Trash2,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { orpc, queryClient } from "@/utils/orpc";

import {
  addDays,
  formatDateLong,
  toDateInput,
  WEEKDAY_OPTIONS,
} from "./agenda-shared";

const MINUTES_PER_HOUR = 60;
const DURATION_OPTIONS = [10, 15, 20, 30, 45, 60];
const BUFFER_OPTIONS = [0, 5, 10, 15];
/** «lunes, 7 de septiembre de 2026» -> «7 de septiembre de 2026». */
const WEEKDAY_PREFIX = /^\w+, /;

export interface EditableSchedule {
  bufferMinutes: number;
  endDate: string;
  id: string;
  modality: string;
  practitionerName: string | null;
  serviceUnitName: string | null;
  slotDurationMinutes: number;
  specialtyName: string | null;
  startDate: string;
  timeBlocks: Array<{ endTime: string; label?: string; startTime: string }>;
  weekdays: string;
}

export interface ShiftDraft {
  endTime: string;
  id: string;
  label: string;
  startTime: string;
}

export interface ParrillaDraft {
  bufferMinutes: number;
  endDate: string;
  modality: "presencial" | "telemedicina" | "domiciliaria";
  shifts: ShiftDraft[];
  startDate: string;
  weekdays: number[];
}

/**
 * Alcance del cambio. Editar una parrilla en producción casi nunca significa
 * reescribir su historia: lo normal es «de aquí en adelante».
 */
export type ApplyScope = "forward" | "week" | "all";

export function draftFromSchedule(schedule: EditableSchedule): ParrillaDraft {
  return {
    bufferMinutes: schedule.bufferMinutes,
    endDate: schedule.endDate,
    modality: (schedule.modality ?? "presencial") as ParrillaDraft["modality"],
    shifts: schedule.timeBlocks.map((block, index) => ({
      endTime: block.endTime,
      id: `${block.startTime}-${index}`,
      label: block.label ?? `Turno ${index + 1}`,
      startTime: block.startTime,
    })),
    startDate: schedule.startDate,
    weekdays: schedule.weekdays
      .split(",")
      .map((part) => Number.parseInt(part, 10))
      .filter((value) => !Number.isNaN(value)),
  };
}

function minutesOf(time: string): number {
  const [hours, minutes] = time.split(":").map(Number);
  return (hours ?? 0) * MINUTES_PER_HOUR + (minutes ?? 0);
}

/** Capacidad real: duración del cupo + descanso entre cupos. */
function slotCapacity(draft: ParrillaDraft, durationMinutes: number) {
  const cadence = durationMinutes + draft.bufferMinutes;
  let perDay = 0;
  for (const shift of draft.shifts) {
    const span = minutesOf(shift.endTime) - minutesOf(shift.startTime);
    if (span <= 0 || cadence <= 0) {
      continue;
    }
    perDay += Math.max(0, Math.floor((span + draft.bufferMinutes) / cadence));
  }
  return { perDay, perWeek: perDay * draft.weekdays.length };
}

/** Lunes de la semana visible: el corte natural para «de aquí en adelante». */
function startOfWeekOf(date: Date): Date {
  const start = new Date(date);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  return start;
}

export function ParrillaEditor({
  anchorDate,
  draft,
  durationMinutes,
  onDraftChange,
  onDurationChange,
  onClose,
  schedule,
}: {
  anchorDate: Date;
  draft: ParrillaDraft;
  durationMinutes: number;
  onClose: () => void;
  onDraftChange: (next: ParrillaDraft) => void;
  onDurationChange: (minutes: number) => void;
  schedule: EditableSchedule;
}) {
  const [scope, setScope] = useState<ApplyScope>("forward");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [affectedOpen, setAffectedOpen] = useState(false);

  const weekStart = useMemo(() => startOfWeekOf(anchorDate), [anchorDate]);
  const effective = useMemo(() => {
    if (scope === "all") {
      return { effectiveFrom: undefined, effectiveUntil: undefined };
    }
    if (scope === "week") {
      return {
        effectiveFrom: toDateInput(weekStart),
        effectiveUntil: toDateInput(addDays(weekStart, 6)),
      };
    }
    return { effectiveFrom: toDateInput(weekStart), effectiveUntil: undefined };
  }, [scope, weekStart]);

  const changeInput = useMemo(
    () => ({
      bufferMinutes: draft.bufferMinutes,
      effectiveFrom: effective.effectiveFrom,
      effectiveUntil: effective.effectiveUntil,
      endDate: draft.endDate,
      id: schedule.id,
      modality: draft.modality,
      slotDurationMinutes: durationMinutes,
      startDate: draft.startDate,
      timeBlocks: draft.shifts.map((shift) => ({
        endTime: shift.endTime,
        label: shift.label,
        startTime: shift.startTime,
      })),
      weekdays: [...draft.weekdays].sort((a, b) => a - b).join(","),
    }),
    [draft, durationMinutes, effective, schedule.id]
  );

  const isValid =
    draft.weekdays.length > 0 &&
    draft.shifts.length > 0 &&
    draft.shifts.every(
      (shift) => minutesOf(shift.endTime) > minutesOf(shift.startTime)
    ) &&
    draft.startDate <= draft.endDate;

  const preview = useQuery({
    ...orpc.scheduling.previewScheduleChange.queryOptions({
      input: changeInput,
    }),
    enabled: isValid,
    retry: false,
  });

  const apply = useMutation({
    ...orpc.scheduling.applyScheduleChange.mutationOptions(),
    onError: (error: Error) => toast.error(error.message),
    onSuccess: (result) => {
      toast.success(`Parrilla actualizada · ${result.summary}`);
      queryClient.invalidateQueries();
      setConfirmOpen(false);
      onClose();
    },
  });

  const orphaned = preview.data?.orphanedAppointments ?? [];
  const capacity = slotCapacity(draft, durationMinutes);

  const patch = (partial: Partial<ParrillaDraft>) =>
    onDraftChange({ ...draft, ...partial });

  const scopeOptions: Array<{
    hint?: string;
    label: string;
    value: ApplyScope;
  }> = [
    {
      label: `Desde el ${formatDateLong(weekStart).replace(WEEKDAY_PREFIX, "")} en adelante`,
      value: "forward",
    },
    { label: "Solo esta semana", value: "week" },
    { label: "Toda la vigencia", value: "all" },
  ];

  return (
    <div className="flex h-full flex-col" data-testid="parrilla-editor">
      <div className="space-y-4 overflow-y-auto p-4">
        <section className="space-y-2">
          <p className="font-semibold text-sm">Aplicar cambios a:</p>
          {scopeOptions.map((option) => (
            <label
              className="flex cursor-pointer items-start gap-2 text-sm"
              key={option.value}
            >
              <input
                checked={scope === option.value}
                className="mt-0.5 accent-[var(--primary)]"
                name="parrilla-scope"
                onChange={() => setScope(option.value)}
                type="radio"
                value={option.value}
              />
              <span>{option.label}</span>
            </label>
          ))}
          <p className="text-muted-foreground text-xs">
            {scope === "all"
              ? "Se recalculan todos los cupos de la vigencia, incluidas las semanas anteriores."
              : scope === "week"
                ? "Solo cambian los cupos de esta semana; la configuración de la parrilla no se modifica."
                : "Las semanas anteriores conservarán su configuración."}
          </p>
        </section>

        <section className="space-y-2">
          <p className="font-semibold text-sm">Vigencia</p>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="parrilla-start">Desde</Label>
              <Input
                id="parrilla-start"
                onChange={(event) => patch({ startDate: event.target.value })}
                type="date"
                value={draft.startDate}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="parrilla-end">Hasta</Label>
              <Input
                id="parrilla-end"
                onChange={(event) => patch({ endDate: event.target.value })}
                type="date"
                value={draft.endDate}
              />
            </div>
          </div>
        </section>

        <section className="space-y-2">
          <p className="font-semibold text-sm">Días y jornada</p>
          <div className="flex gap-1">
            {WEEKDAY_OPTIONS.map((day) => {
              const active = draft.weekdays.includes(day.value);
              return (
                <button
                  aria-pressed={active}
                  className={cn(
                    "h-8 flex-1 rounded-sm border font-semibold text-xs transition-colors",
                    active
                      ? "border-primary bg-primary text-primary-foreground"
                      : "bg-background text-muted-foreground hover:bg-muted"
                  )}
                  key={day.value}
                  onClick={() =>
                    patch({
                      weekdays: active
                        ? draft.weekdays.filter((value) => value !== day.value)
                        : [...draft.weekdays, day.value],
                    })
                  }
                  title={day.label}
                  type="button"
                >
                  {day.short}
                </button>
              );
            })}
          </div>

          {draft.shifts.map((shift, index) => (
            <div className="space-y-1.5 rounded-sm border p-3" key={shift.id}>
              <div className="flex items-center justify-between">
                <span className="font-medium text-xs">
                  {shift.label || `Turno ${index + 1}`}
                </span>
                <Button
                  aria-label={`Eliminar ${shift.label}`}
                  disabled={draft.shifts.length === 1}
                  onClick={() =>
                    patch({
                      shifts: draft.shifts.filter(
                        (item) => item.id !== shift.id
                      ),
                    })
                  }
                  size="icon-xs"
                  type="button"
                  variant="ghost"
                >
                  <Trash2 size={14} />
                </Button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label htmlFor={`shift-start-${shift.id}`}>Inicio</Label>
                  <Input
                    id={`shift-start-${shift.id}`}
                    onChange={(event) =>
                      patch({
                        shifts: draft.shifts.map((item) =>
                          item.id === shift.id
                            ? { ...item, startTime: event.target.value }
                            : item
                        ),
                      })
                    }
                    type="time"
                    value={shift.startTime}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`shift-end-${shift.id}`}>Fin</Label>
                  <Input
                    id={`shift-end-${shift.id}`}
                    onChange={(event) =>
                      patch({
                        shifts: draft.shifts.map((item) =>
                          item.id === shift.id
                            ? { ...item, endTime: event.target.value }
                            : item
                        ),
                      })
                    }
                    type="time"
                    value={shift.endTime}
                  />
                </div>
              </div>
            </div>
          ))}

          <Button
            className="w-full"
            disabled={draft.shifts.length >= 6}
            onClick={() =>
              patch({
                shifts: [
                  ...draft.shifts,
                  {
                    endTime: "18:00",
                    id: crypto.randomUUID(),
                    label: `Turno ${draft.shifts.length + 1}`,
                    startTime: "15:00",
                  },
                ],
              })
            }
            size="sm"
            type="button"
            variant="outline"
          >
            <Plus size={14} /> Añadir bloque horario
          </Button>
        </section>

        <section className="space-y-2">
          <p className="font-semibold text-sm">Configuración de cupos</p>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="parrilla-duration">Duración de cita</Label>
              <Select
                onValueChange={(value) => onDurationChange(Number(value))}
                value={String(durationMinutes)}
              >
                <SelectTrigger id="parrilla-duration">
                  <SelectValue>{(value) => `${value} min`}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {DURATION_OPTIONS.map((option) => (
                    <SelectItem key={option} value={String(option)}>
                      {option} min
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="parrilla-buffer">Descanso entre citas</Label>
              <Select
                onValueChange={(value) =>
                  patch({ bufferMinutes: Number(value) })
                }
                value={String(draft.bufferMinutes)}
              >
                <SelectTrigger id="parrilla-buffer">
                  <SelectValue>{(value) => `${value} min`}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {BUFFER_OPTIONS.map((option) => (
                    <SelectItem key={option} value={String(option)}>
                      {option} min
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="parrilla-modality">Modalidad</Label>
              <Select
                onValueChange={(value) =>
                  patch({ modality: value as ParrillaDraft["modality"] })
                }
                value={draft.modality}
              >
                <SelectTrigger id="parrilla-modality">
                  <SelectValue>
                    {(value) => scheduleModalityLabel(String(value)).label}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {SCHEDULE_MODALITY_OPTIONS.map(({ label, value }) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="parrilla-unit">Consultorio</Label>
              <Input
                disabled
                id="parrilla-unit"
                readOnly
                value={schedule.serviceUnitName ?? "Sin consultorio"}
              />
            </div>
          </div>
          <p className="text-muted-foreground text-xs">
            El consultorio se define al crear la parrilla: cambiarlo movería
            citas ya agendadas de sala sin avisar al paciente.
          </p>

          <p className="flex items-center gap-2 rounded-sm bg-muted/60 px-3 py-2 text-xs">
            <Clock className="shrink-0 text-muted-foreground" size={14} />
            <span data-testid="parrilla-capacity">
              {capacity.perDay} cupos por día · {capacity.perWeek} cupos por
              semana
            </span>
          </p>
        </section>

        <section
          className="space-y-2 rounded-sm border border-amber-500/40 bg-amber-500/5 p-3"
          data-testid="parrilla-impact"
        >
          <p className="flex items-center gap-2 font-semibold text-amber-700 text-sm dark:text-amber-300">
            <AlertTriangle size={15} /> Impacto de los cambios
          </p>

          {!isValid && (
            <p className="text-muted-foreground text-xs">
              Revise los días y los horarios: cada turno debe terminar después
              de empezar y la vigencia no puede ir hacia atrás.
            </p>
          )}

          {isValid && preview.isPending && (
            <p className="flex items-center gap-2 text-muted-foreground text-xs">
              <Loader2 className="animate-spin" size={13} /> Calculando impacto…
            </p>
          )}

          {isValid && preview.isError && (
            <p className="text-red-600 text-xs dark:text-red-400">
              {(preview.error as Error).message}
            </p>
          )}

          {preview.data && (
            <ul className="space-y-1 text-xs">
              <li>+{preview.data.newSlots} cupos nuevos</li>
              <li>−{preview.data.removedSlots} cupos libres retirados</li>
              <li>
                {preview.data.preservedAppointments} citas ya agendadas dentro
                del periodo
              </li>
              {orphaned.length > 0 && (
                <li className="font-medium text-amber-700 dark:text-amber-300">
                  {orphaned.length} citas quedarían fuera de la nueva jornada
                </li>
              )}
            </ul>
          )}

          {orphaned.length > 0 && (
            <Button
              className="w-full"
              onClick={() => setAffectedOpen(true)}
              size="sm"
              type="button"
              variant="outline"
            >
              Revisar citas afectadas
            </Button>
          )}

          <p className="text-[11px] text-muted-foreground">
            Las citas existentes no se moverán ni cancelarán automáticamente.
          </p>
        </section>
      </div>

      <div className="mt-auto grid grid-cols-2 gap-2 border-t p-3">
        <Button onClick={onClose} type="button" variant="outline">
          Cancelar
        </Button>
        <Button
          disabled={!isValid || preview.isError}
          onClick={() => setConfirmOpen(true)}
          type="button"
        >
          Revisar cambios
        </Button>
      </div>

      <Dialog onOpenChange={setAffectedOpen} open={affectedOpen}>
        <DialogContent className="max-w-lg">
          <DialogTitle>Citas fuera de la nueva jornada</DialogTitle>
          <DialogDescription>
            Estas citas no encajan en el horario propuesto. El sistema no las
            mueve ni las cancela: reprográmelas desde la agenda del día.
          </DialogDescription>
          <ul className="mt-3 max-h-72 space-y-2 overflow-y-auto">
            {orphaned.map((item) => (
              <li
                className="flex items-center gap-3 rounded-sm border p-2 text-sm"
                key={`${item.appointmentId}-${item.startAt.toISOString()}`}
              >
                <CalendarClock
                  className="shrink-0 text-muted-foreground"
                  size={15}
                />
                <span className="min-w-0 flex-1 truncate">
                  {item.patientName}
                </span>
                <span className="text-muted-foreground text-xs tabular-nums">
                  {item.startAt.toLocaleString("es-CO", {
                    day: "2-digit",
                    hour: "2-digit",
                    minute: "2-digit",
                    month: "short",
                  })}
                </span>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        confirmLabel={
          orphaned.length > 0
            ? "Guardar dejando esas citas fuera"
            : "Guardar parrilla"
        }
        description={
          preview.data?.summary ??
          "Se recalcularán los cupos de la parrilla según la nueva jornada."
        }
        destructive={orphaned.length > 0}
        details={
          orphaned.length > 0 ? (
            <p>
              {orphaned.length} cita(s) quedarán fuera de la jornada y seguirán
              agendadas hasta que alguien las reprograme.
            </p>
          ) : undefined
        }
        loading={apply.isPending}
        onConfirm={() =>
          apply.mutate({
            ...changeInput,
            acknowledgeOrphanedAppointments: orphaned.length > 0,
          })
        }
        onOpenChange={setConfirmOpen}
        open={confirmOpen}
        title="Confirmar cambio de parrilla"
      />
    </div>
  );
}
