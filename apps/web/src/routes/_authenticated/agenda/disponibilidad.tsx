import { Button } from "@ibt-his-platform/ui/components/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@ibt-his-platform/ui/components/card";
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
import { createFileRoute } from "@tanstack/react-router";
import {
  CalendarPlus,
  CirclePlay,
  Info,
  Loader2,
  Plus,
  Sun,
  Sunset,
  Trash2,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { PageHeader } from "@/components/page-header";
import { PractitionerSelect } from "@/components/practitioner-select";
import { useMyAccess } from "@/hooks/use-my-access";
import { PERMISSIONS } from "@/lib/permissions";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import { orpc, queryClient } from "@/utils/orpc";
import {
  MODALITY_LABELS,
  SelectSiteNotice,
  ServiceUnitSelect,
  SiteSelect,
  toDateInput,
  WEEKDAY_OPTIONS,
} from "./-components/agenda-shared";
import {
  DEFAULT_SCHEDULE_POLICY,
  type SchedulePolicy,
  SchedulePolicyFields,
  schedulePolicySummary,
} from "./-components/schedule-policy-fields";

export const Route = createFileRoute("/_authenticated/agenda/disponibilidad")({
  beforeLoad: routeAccessBeforeLoad("/agenda/disponibilidad"),
  component: AvailabilityPage,
});

interface TimeBlockState {
  endTime: string;
  id: string;
  label: string;
  startTime: string;
}

interface ScheduleFormState extends SchedulePolicy {
  bufferMinutes: number;
  endDate: string;
  modality: "presencial" | "telemedicina" | "domiciliaria";
  practitionerId: string;
  /** Parrilla del servicio sin profesional fijo (pool del offering). */
  serviceLevelSchedule: boolean;
  serviceUnitId: string;
  siteId: string;
  slotDurationMinutes: number;
  specialtyCode: string;
  startDate: string;
  timeBlocks: TimeBlockState[];
  weekdays: number[];
}

function defaultBlocks(): TimeBlockState[] {
  return [
    {
      id: crypto.randomUUID(),
      label: "Turno Mañana",
      startTime: "08:00",
      endTime: "13:00",
    },
    {
      id: crypto.randomUUID(),
      label: "Turno Tarde",
      startTime: "14:00",
      endTime: "18:00",
    },
  ];
}

function initialForm(): ScheduleFormState {
  const today = new Date();
  const inThreeMonths = new Date();
  inThreeMonths.setMonth(inThreeMonths.getMonth() + 3);

  return {
    practitionerId: "",
    serviceLevelSchedule: false,
    siteId: "",
    serviceUnitId: "",
    specialtyCode: "",
    startDate: toDateInput(today),
    endDate: toDateInput(inThreeMonths),
    slotDurationMinutes: 15,
    bufferMinutes: 5,
    weekdays: [1, 2, 3, 4, 5],
    modality: "presencial",
    timeBlocks: defaultBlocks(),
    ...DEFAULT_SCHEDULE_POLICY,
  };
}

/** Vigencia relativa a hoy, para el badge de estado de la tabla. */
function scheduleStatus(startDate: string, endDate: string) {
  const today = toDateInput(new Date());
  if (endDate < today) {
    return { label: "Vencida", dot: "bg-slate-400", text: "text-slate-600" };
  }
  if (startDate > today) {
    return { label: "Futura", dot: "bg-blue-500", text: "text-blue-700" };
  }
  return { label: "Activa", dot: "bg-emerald-500", text: "text-emerald-700" };
}

function AvailabilityPage() {
  const [form, setForm] = useState<ScheduleFormState>(initialForm);
  const [pendingDelete, setPendingDelete] = useState<{
    generatedSlots: number;
    id: string;
    practitionerName: string;
  } | null>(null);
  const { hasPermission } = useMyAccess();
  const canManage = hasPermission(PERMISSIONS.SCHEDULING_MANAGE);

  const update = <K extends keyof ScheduleFormState>(
    key: K,
    value: ScheduleFormState[K]
  ) => setForm((prev) => ({ ...prev, [key]: value }));

  const weekdaysCsv = useMemo(
    () => [...form.weekdays].sort((a, b) => a - b).join(","),
    [form.weekdays]
  );

  const { data: specialties } = useQuery(
    orpc.scheduling.listSpecialties.queryOptions({ input: {} })
  );

  const scheduleInput = {
    practitionerId: form.serviceLevelSchedule
      ? null
      : form.practitionerId || undefined,
    siteId: form.siteId,
    serviceUnitId: form.serviceUnitId,
    specialtyCode: form.specialtyCode,
    startDate: form.startDate,
    endDate: form.endDate,
    timeBlocks: form.timeBlocks.map((block) => ({
      label: block.label,
      startTime: block.startTime,
      endTime: block.endTime,
    })),
    slotDurationMinutes: form.slotDurationMinutes,
    bufferMinutes: form.bufferMinutes,
    weekdays: weekdaysCsv,
    modality: form.modality,
    allowOverbooking: form.allowOverbooking,
    cancellationLeadMinutes: form.cancellationLeadMinutes,
    maxOverbookingsPerDay: form.maxOverbookingsPerDay,
    notes: null,
  };

  const formComplete = Boolean(
    (form.serviceLevelSchedule || form.practitionerId) &&
      form.siteId &&
      // Sin servicio ni especialidad la parrilla no seria visible para Admision.
      form.serviceUnitId &&
      form.specialtyCode &&
      form.weekdays.length > 0 &&
      form.timeBlocks.length > 0
  );

  const {
    data: preview,
    isFetching: previewLoading,
    error: previewError,
  } = useQuery({
    ...orpc.scheduling.previewSchedule.queryOptions({ input: scheduleInput }),
    enabled: formComplete,
    retry: false,
    meta: { suppressAccessDeniedToast: true },
  });

  const { data: schedulesData, isLoading: schedulesLoading } = useQuery({
    ...orpc.scheduling.listSchedules.queryOptions({
      input: { siteId: form.siteId, limit: 50, offset: 0 },
    }),
    enabled: Boolean(form.siteId),
  });

  const invalidate = () => {
    queryClient.invalidateQueries({
      queryKey: orpc.scheduling.listSchedules.key({ type: "query" }),
    });
    queryClient.invalidateQueries({
      queryKey: orpc.scheduling.listSlots.key({ type: "query" }),
    });
    queryClient.invalidateQueries({
      queryKey: orpc.scheduling.searchAvailability.key({ type: "query" }),
    });
  };

  const createMutation = useMutation({
    ...orpc.scheduling.createSchedule.mutationOptions(),
    onSuccess: (result) => {
      toast.success(
        `Parrilla generada — ${result.generatedSlots} cupos disponibles.`
      );
      setForm((prev) => ({ ...initialForm(), siteId: prev.siteId }));
      invalidate();
    },
    onError: (error) => {
      toast.error(error.message || "No fue posible generar la parrilla.");
    },
  });

  const deleteMutation = useMutation({
    ...orpc.scheduling.deleteSchedule.mutationOptions(),
    onSuccess: (result) => {
      toast.success(
        `Parrilla eliminada — ${result.removedSlots} cupos liberados.`
      );
      setPendingDelete(null);
      invalidate();
    },
    onError: (error) => {
      toast.error(error.message || "No fue posible eliminar la parrilla.");
    },
  });

  const toggleWeekday = (day: number) =>
    setForm((prev) => ({
      ...prev,
      weekdays: prev.weekdays.includes(day)
        ? prev.weekdays.filter((value) => value !== day)
        : [...prev.weekdays, day],
    }));

  const updateBlock = (id: string, patch: Partial<TimeBlockState>) =>
    setForm((prev) => ({
      ...prev,
      timeBlocks: prev.timeBlocks.map((block) =>
        block.id === id ? { ...block, ...patch } : block
      ),
    }));

  const addBlock = () =>
    setForm((prev) => ({
      ...prev,
      timeBlocks: [
        ...prev.timeBlocks,
        {
          id: crypto.randomUUID(),
          label: `Turno ${prev.timeBlocks.length + 1}`,
          startTime: "18:00",
          endTime: "20:00",
        },
      ],
    }));

  const removeBlock = (id: string) =>
    setForm((prev) => ({
      ...prev,
      timeBlocks: prev.timeBlocks.filter((block) => block.id !== id),
    }));

  const totalSlotLabel =
    form.bufferMinutes > 0
      ? `${form.slotDurationMinutes + form.bufferMinutes} min (${form.slotDurationMinutes}+${form.bufferMinutes})`
      : `${form.slotDurationMinutes} min`;

  return (
    <div className="flex flex-col">
      <PageHeader
        breadcrumbs={[
          { label: "Maestro de Agenda" },
          { label: "Disponibilidad" },
        ]}
        description="Configure las parrillas horarias de cada profesional por sede, especialidad y consultorio."
        icon={CalendarPlus}
        title="Disponibilidad de profesionales"
      />

      <div className="grid items-start gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_310px]">
        <div className="min-w-0 space-y-4">
          <Card className="rounded-sm">
            <CardHeader className="border-b py-3">
              <CardTitle className="text-sm">
                Nueva configuración de parrilla
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 pt-4">
              <Field
                htmlFor="agenda-practitioner-select"
                label="Profesional"
                required={!form.serviceLevelSchedule}
              >
                <div className="space-y-2">
                  <label className="flex items-center gap-2 text-xs">
                    <input
                      checked={form.serviceLevelSchedule}
                      className="size-3.5 rounded border-input"
                      id="service-level-schedule"
                      onChange={(event) => {
                        const checked = event.target.checked;
                        setForm((prev) => ({
                          ...prev,
                          serviceLevelSchedule: checked,
                          practitionerId: checked ? "" : prev.practitionerId,
                        }));
                      }}
                      type="checkbox"
                    />
                    Agenda del servicio (sin profesional fijo)
                  </label>
                  {!form.serviceLevelSchedule && (
                    <PractitionerSelect
                      onChange={(value) => update("practitionerId", value)}
                      placeholder="Buscar profesional..."
                      value={form.practitionerId}
                    />
                  )}
                </div>
              </Field>

              <div className="grid gap-3 md:grid-cols-2">
                <Field htmlFor="specialty-select" label="Especialidad" required>
                  <Select
                    onValueChange={(value) =>
                      update("specialtyCode", String(value))
                    }
                    value={form.specialtyCode}
                  >
                    <SelectTrigger id="specialty-select">
                      <SelectValue placeholder="Seleccionar...">
                        {(value) =>
                          (specialties ?? []).find(
                            (item) => item.code === value
                          )?.name ?? "Seleccionar..."
                        }
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {(specialties ?? []).map((item) => (
                        <SelectItem key={item.code} value={item.code}>
                          {item.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>

                <Field htmlFor="agenda-site-select" label="Sede" required>
                  <SiteSelect
                    onChange={(value) => {
                      update("siteId", value);
                      update("serviceUnitId", "");
                    }}
                    value={form.siteId}
                  />
                </Field>

                <Field
                  htmlFor="agenda-unit-select"
                  label="Consultorio / servicio"
                  required
                >
                  <ServiceUnitSelect
                    onChange={(value) => update("serviceUnitId", value)}
                    siteId={form.siteId}
                    value={form.serviceUnitId}
                  />
                </Field>

                <Field
                  htmlFor="modality-select"
                  label="Modalidad de atención"
                  required
                >
                  <Select
                    onValueChange={(value) =>
                      update(
                        "modality",
                        String(value) as ScheduleFormState["modality"]
                      )
                    }
                    value={form.modality}
                  >
                    <SelectTrigger id="modality-select">
                      <SelectValue>
                        {(value) =>
                          MODALITY_LABELS[String(value)] ?? String(value)
                        }
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(MODALITY_LABELS).map(([value, label]) => (
                        <SelectItem key={value} value={value}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              </div>

              <div className="grid gap-3 border-t pt-3 md:grid-cols-2">
                <div className="space-y-2">
                  <p className="font-medium text-sm">Tiempos (minutos)</p>
                  <div className="grid grid-cols-2 gap-2">
                    <Field
                      htmlFor="duration-input"
                      label="Duración turno"
                      small
                    >
                      <Input
                        id="duration-input"
                        max={480}
                        min={5}
                        onChange={(event) =>
                          update(
                            "slotDurationMinutes",
                            Number(event.target.value) || 0
                          )
                        }
                        type="number"
                        value={form.slotDurationMinutes}
                      />
                    </Field>
                    <Field htmlFor="buffer-input" label="Desinfección" small>
                      <Input
                        id="buffer-input"
                        max={120}
                        min={0}
                        onChange={(event) =>
                          update(
                            "bufferMinutes",
                            Number(event.target.value) || 0
                          )
                        }
                        type="number"
                        value={form.bufferMinutes}
                      />
                    </Field>
                  </div>
                </div>

                <div className="space-y-3 rounded-lg border bg-muted/30 p-4">
                  <div>
                    <p className="font-medium text-sm">
                      Políticas de la agenda
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      Qué hace el sistema cuando se cancela una cita y hasta
                      dónde puede estirarse esta agenda.
                    </p>
                  </div>
                  <SchedulePolicyFields
                    disabled={!canManage}
                    onChange={(next) =>
                      setForm((prev) => ({ ...prev, ...next }))
                    }
                    value={{
                      allowOverbooking: form.allowOverbooking,
                      cancellationLeadMinutes: form.cancellationLeadMinutes,
                      maxOverbookingsPerDay: form.maxOverbookingsPerDay,
                    }}
                  />
                </div>

                <div className="space-y-2">
                  <p className="font-medium text-sm">Vigencia de parrilla</p>
                  <div className="flex items-center gap-2">
                    <Input
                      aria-label="Fecha inicial"
                      id="start-date"
                      onChange={(event) =>
                        update("startDate", event.target.value)
                      }
                      type="date"
                      value={form.startDate}
                    />
                    <span className="text-muted-foreground text-xs">–</span>
                    <Input
                      aria-label="Fecha final"
                      onChange={(event) =>
                        update("endDate", event.target.value)
                      }
                      type="date"
                      value={form.endDate}
                    />
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="rounded-sm">
            <CardHeader className="border-b py-3">
              <CardTitle className="text-sm">Días y jornada</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 pt-4">
              <div className="space-y-2">
                <Label htmlFor="weekday-group">Días activos</Label>
                <div className="flex gap-1.5" id="weekday-group">
                  {WEEKDAY_OPTIONS.map((day) => {
                    const active = form.weekdays.includes(day.value);
                    return (
                      <button
                        aria-pressed={active}
                        className={cn(
                          "size-9 rounded-sm border font-semibold text-sm transition-colors",
                          active
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border bg-background text-muted-foreground hover:border-primary/50"
                        )}
                        key={day.value}
                        onClick={() => toggleWeekday(day.value)}
                        title={day.label}
                        type="button"
                      >
                        {day.short}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="journey-blocks">Jornada laboral</Label>
                <div
                  className="space-y-2 rounded-sm border p-2"
                  id="journey-blocks"
                >
                  {form.timeBlocks.length === 0 && (
                    <p className="px-2 py-3 text-muted-foreground text-xs">
                      Añada al menos un bloque horario.
                    </p>
                  )}
                  {form.timeBlocks.map((block, index) => (
                    <div
                      className="flex flex-wrap items-center gap-2 rounded-sm px-1 py-1"
                      key={block.id}
                    >
                      {index === 0 ? (
                        <Sun className="shrink-0 text-amber-500" size={16} />
                      ) : (
                        <Sunset
                          className="shrink-0 text-indigo-500"
                          size={16}
                        />
                      )}
                      <Input
                        aria-label={`Nombre del bloque ${index + 1}`}
                        className="w-40"
                        onChange={(event) =>
                          updateBlock(block.id, { label: event.target.value })
                        }
                        value={block.label}
                      />
                      <div className="flex items-center gap-1.5">
                        <Input
                          aria-label={`Hora inicial ${block.label}`}
                          className="w-28"
                          onChange={(event) =>
                            updateBlock(block.id, {
                              startTime: event.target.value,
                            })
                          }
                          type="time"
                          value={block.startTime}
                        />
                        <span className="text-muted-foreground text-xs">–</span>
                        <Input
                          aria-label={`Hora final ${block.label}`}
                          className="w-28"
                          onChange={(event) =>
                            updateBlock(block.id, {
                              endTime: event.target.value,
                            })
                          }
                          type="time"
                          value={block.endTime}
                        />
                      </div>
                      <Button
                        aria-label={`Eliminar ${block.label}`}
                        className="ml-auto text-red-600 hover:text-red-700"
                        onClick={() => removeBlock(block.id)}
                        size="icon-xs"
                        type="button"
                        variant="ghost"
                      >
                        <Trash2 size={14} />
                      </Button>
                    </div>
                  ))}
                </div>
                <Button
                  className="text-primary"
                  disabled={form.timeBlocks.length >= 6}
                  onClick={addBlock}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  <Plus className="mr-1.5" size={14} />
                  Añadir bloque horario
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card className="rounded-sm">
            <CardHeader className="border-b py-3">
              <CardTitle className="text-sm">
                Parrillas configuradas
                {schedulesData ? ` (${schedulesData.total})` : ""}
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {!form.siteId && (
                <div className="p-4">
                  <SelectSiteNotice message="Seleccione una sede para ver las parrillas configuradas." />
                </div>
              )}
              {form.siteId && schedulesLoading && (
                <p className="p-4 text-muted-foreground text-sm">Cargando...</p>
              )}
              {form.siteId &&
                !schedulesLoading &&
                schedulesData?.schedules.length === 0 && (
                  <p className="p-4 text-muted-foreground text-sm">
                    Aún no hay parrillas configuradas para esta sede.
                  </p>
                )}
              {form.siteId && (schedulesData?.schedules.length ?? 0) > 0 && (
                <div className="max-h-[340px] overflow-auto">
                  <table className="w-full text-xs">
                    <thead className="sticky top-0 border-b bg-muted/60 text-left text-[11px] text-muted-foreground uppercase backdrop-blur">
                      <tr>
                        <th className="px-3 py-2">Estado</th>
                        <th className="px-3 py-2">
                          Profesional / especialidad
                        </th>
                        <th className="px-3 py-2">Vigencia</th>
                        <th className="px-3 py-2">Días</th>
                        <th className="px-3 py-2">Jornada</th>
                        <th className="px-3 py-2">Cupos</th>
                        <th className="px-3 py-2 text-right">Acciones</th>
                      </tr>
                    </thead>
                    <tbody>
                      {schedulesData?.schedules.map((schedule) => {
                        const status = scheduleStatus(
                          schedule.startDate,
                          schedule.endDate
                        );
                        const activeDays = new Set(
                          schedule.weekdays
                            .split(",")
                            .map((part) => Number.parseInt(part, 10))
                        );
                        return (
                          <tr
                            className="border-b last:border-0"
                            key={schedule.id}
                          >
                            <td className="px-3 py-2">
                              <span
                                className={cn(
                                  "inline-flex items-center gap-1.5 font-medium",
                                  status.text
                                )}
                              >
                                <span
                                  className={cn(
                                    "size-1.5 rounded-full",
                                    status.dot
                                  )}
                                />
                                {status.label}
                              </span>
                            </td>
                            <td className="px-3 py-2">
                              <p className="font-medium">
                                {schedule.practitionerName ?? "—"}
                              </p>
                              <p className="text-[11px] text-muted-foreground">
                                {schedule.specialtyName ?? "Sin especialidad"} ·{" "}
                                {MODALITY_LABELS[schedule.modality] ??
                                  schedule.modality}
                              </p>
                              {/* La política deja de ser invisible: se lee
                                  junto a la parrilla que gobierna. */}
                              <p className="text-[11px] text-muted-foreground/80">
                                {schedulePolicySummary(schedule)}
                              </p>
                            </td>
                            <td className="px-3 py-2">
                              {schedule.startDate} – {schedule.endDate}
                            </td>
                            <td className="px-3 py-2">
                              <span className="flex gap-0.5">
                                {WEEKDAY_OPTIONS.map((day) => (
                                  <span
                                    className={cn(
                                      "flex size-5 items-center justify-center rounded-sm text-[10px]",
                                      activeDays.has(day.value)
                                        ? "bg-primary/10 font-semibold text-primary"
                                        : "bg-muted text-muted-foreground/50"
                                    )}
                                    key={day.value}
                                  >
                                    {day.short}
                                  </span>
                                ))}
                              </span>
                            </td>
                            <td className="px-3 py-2">
                              {(schedule.timeBlocks ?? []).length > 0 ? (
                                schedule.timeBlocks.map((block) => (
                                  <p key={`${schedule.id}-${block.startTime}`}>
                                    {block.startTime}–{block.endTime}
                                  </p>
                                ))
                              ) : (
                                <p>
                                  {schedule.startTime}–{schedule.endTime}
                                </p>
                              )}
                            </td>
                            <td className="px-3 py-2">
                              <span className="font-medium">
                                {schedule.generatedSlots}
                              </span>{" "}
                              ·{" "}
                              <span className="font-medium text-blue-600">
                                {schedule.bookedSlots}
                              </span>{" "}
                              agendados
                            </td>
                            <td className="px-3 py-2 text-right">
                              <Button
                                aria-label="Eliminar parrilla"
                                disabled={!canManage}
                                onClick={() =>
                                  setPendingDelete({
                                    id: schedule.id,
                                    practitionerName:
                                      schedule.practitionerName ?? "—",
                                    generatedSlots: schedule.generatedSlots,
                                  })
                                }
                                size="sm"
                                type="button"
                                variant="outline"
                              >
                                <Trash2 size={14} />
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <aside className="lg:sticky lg:top-4">
          <Card className="rounded-sm">
            <CardHeader className="border-b py-3">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Info size={16} />
                Resumen de generación
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 pt-4">
              {formComplete ? (
                <div className="space-y-1.5 rounded-sm bg-muted/40 p-3">
                  <SummaryRow
                    label="Días a generar"
                    value={summaryValue(
                      preview && `${preview.activeDays} días`,
                      previewLoading
                    )}
                  />
                  <SummaryRow
                    label="Slots por día"
                    value={summaryValue(
                      preview && `${preview.slotsPerDay} turnos`,
                      previewLoading
                    )}
                  />
                  <SummaryRow
                    label="Duración total slot"
                    value={totalSlotLabel}
                  />
                  <div className="border-t pt-1.5">
                    <SummaryRow
                      emphasis
                      label="Total proyectado"
                      value={summaryValue(
                        preview?.totalSlots.toLocaleString("es-PE"),
                        previewLoading
                      )}
                    />
                  </div>
                </div>
              ) : (
                <p className="text-muted-foreground text-xs">
                  Seleccione profesional, sede, consultorio, días activos y al
                  menos un bloque de jornada para proyectar la parrilla.
                </p>
              )}

              {previewError && (
                <p className="rounded-sm border border-red-500/40 bg-red-500/5 p-2 text-red-700 text-xs">
                  {previewError.message}
                </p>
              )}

              <div className="space-y-2 border-t pt-3">
                <Button
                  className="w-full"
                  disabled={
                    !(formComplete && canManage && preview) ||
                    createMutation.isPending
                  }
                  onClick={() => createMutation.mutate(scheduleInput)}
                  type="button"
                >
                  {createMutation.isPending ? (
                    <Loader2 className="mr-2 animate-spin" size={14} />
                  ) : (
                    <CirclePlay className="mr-2" size={14} />
                  )}
                  Generar parrilla
                </Button>
                <Button
                  className="w-full"
                  onClick={() =>
                    setForm((prev) => ({
                      ...initialForm(),
                      siteId: prev.siteId,
                    }))
                  }
                  type="button"
                  variant="outline"
                >
                  Cancelar
                </Button>
              </div>
            </CardContent>
          </Card>
        </aside>
      </div>

      <ConfirmDialog
        confirmLabel="Eliminar parrilla"
        description="Se eliminarán todos los cupos libres generados por esta parrilla. Esta acción no se puede deshacer."
        destructive
        details={
          pendingDelete && (
            <div className="space-y-1">
              <p>
                <span className="text-muted-foreground">Profesional: </span>
                <span className="font-medium">
                  {pendingDelete.practitionerName}
                </span>
              </p>
              <p>
                <span className="text-muted-foreground">Cupos generados: </span>
                <span className="font-medium">
                  {pendingDelete.generatedSlots}
                </span>
              </p>
            </div>
          )
        }
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (pendingDelete) {
            deleteMutation.mutate({ id: pendingDelete.id });
          }
        }}
        onOpenChange={(open) => {
          if (!open) {
            setPendingDelete(null);
          }
        }}
        open={pendingDelete !== null}
        title="¿Eliminar esta parrilla?"
      />
    </div>
  );
}

function summaryValue(
  value: string | undefined | false,
  loading: boolean
): string {
  if (value) {
    return value;
  }
  return loading ? "…" : "—";
}

/** Campo compacto: etiqueta pequeña sobre el control. */
function Field({
  label,
  htmlFor,
  required = false,
  small = false,
  children,
}: {
  children: React.ReactNode;
  htmlFor: string;
  label: string;
  required?: boolean;
  small?: boolean;
}) {
  return (
    <div className="space-y-1">
      <Label
        className={cn(small && "text-[11px] text-muted-foreground")}
        htmlFor={htmlFor}
      >
        {label}
        {required && <span className="ml-0.5 text-red-600">*</span>}
      </Label>
      {children}
    </div>
  );
}

function SummaryRow({
  label,
  value,
  emphasis = false,
}: {
  emphasis?: boolean;
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-muted-foreground text-xs">{label}</span>
      <span
        className={cn(
          "font-semibold text-xs",
          emphasis && "text-base text-primary"
        )}
      >
        {value}
      </span>
    </div>
  );
}
