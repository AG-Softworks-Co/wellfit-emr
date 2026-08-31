import { useForm, useStore } from "@tanstack/react-form";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Button } from "@wellfit-emr/ui/components/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@wellfit-emr/ui/components/card";
import { Input } from "@wellfit-emr/ui/components/input";
import { Label } from "@wellfit-emr/ui/components/label";
import { SearchSelect } from "@wellfit-emr/ui/components/search-select";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@wellfit-emr/ui/components/select";
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  CalendarDays,
  Circle,
  Clock,
  FilterX,
  Pencil,
  Plus,
  Search,
  Settings,
  Stethoscope,
  User,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { PageHeader } from "@/components/page-header";
import { useMyAccess } from "@/hooks/use-my-access";
import { PERMISSIONS } from "@/lib/permissions";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import { orpc, queryClient } from "@/utils/orpc";

const searchSchema = z.object({
  patientId: z.string().optional(),
  view: z.enum(["day", "week", "month"]).default("day"),
  date: z.string().optional(),
});

export const Route = createFileRoute("/_authenticated/appointments/")({
  beforeLoad: routeAccessBeforeLoad("/appointments"),
  component: AppointmentsPage,
  validateSearch: searchSchema,
});

const DAY_LABELS = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
const MONTH_NAMES = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
];

interface AppointmentRecord {
  cancelledAt: string | null;
  cancelledReason: string | null;
  checkedInAt: string | null;
  durationMinutes: number;
  encounterId: string | null;
  id: string;
  notes: string | null;
  patientId: string;
  practitionerId: string | null;
  reason: string;
  scheduledAt: string | Date;
  serviceUnitId: string | null;
  siteId: string;
  status: string;
  typeId: string | null;
}

const statusConfig: Record<string, { color: string; label: string }> = {
  scheduled: { color: "bg-blue-500", label: "Programada" },
  confirmed: { color: "bg-emerald-500", label: "Confirmada" },
  "checked-in": { color: "bg-teal-500", label: "En sala" },
  "in-progress": { color: "bg-indigo-500", label: "En atención" },
  cancelled: { color: "bg-slate-400", label: "Cancelada" },
  completed: { color: "bg-slate-700", label: "Completada" },
  "no-show": { color: "bg-amber-500", label: "No asistió" },
};

const PX_PER_MINUTE = 1.4;
const DAY_START_HOUR = 7;
const DAY_END_HOUR = 20;

function formatTime(date: Date): string {
  return date.toLocaleTimeString("es-CO", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function formatMinuteLabel(minute: number): string {
  const hours = Math.floor(minute / 60) % 24;
  const minutes = minute % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function toLocalDateInput(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function parseLocalDate(dateStr: string): Date {
  const [year, month, day] = dateStr
    .split("-")
    .map((part) => Number.parseInt(part, 10));
  if (!(year && month && day)) {
    return new Date();
  }
  return new Date(year, month - 1, day);
}

function getMonthData(year: number, month: number) {
  const firstDayOfMonth = new Date(year, month, 1);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const startDayOfWeek = firstDayOfMonth.getDay();
  const daysInPrevMonth = new Date(year, month, 0).getDate();

  const prevMonthDays = Array.from({ length: startDayOfWeek }, (_, i) => ({
    date: new Date(year, month - 1, daysInPrevMonth - startDayOfWeek + i + 1),
    isCurrentMonth: false,
  }));

  const currentMonthDays = Array.from({ length: daysInMonth }, (_, i) => ({
    date: new Date(year, month, i + 1),
    isCurrentMonth: true,
  }));

  const remainingCells =
    (7 - ((prevMonthDays.length + currentMonthDays.length) % 7)) % 7;
  const nextMonthDays = Array.from({ length: remainingCells }, (_, i) => ({
    date: new Date(year, month + 1, i + 1),
    isCurrentMonth: false,
  }));

  return [...prevMonthDays, ...currentMonthDays, ...nextMonthDays];
}

function startOfWeek(day: Date): Date {
  const date = new Date(day.getFullYear(), day.getMonth(), day.getDate());
  date.setDate(date.getDate() - date.getDay());
  return date;
}

interface AppointmentFormValues {
  durationMinutes: number;
  notes: string;
  patientId: string;
  practitionerId: string;
  reason: string;
  scheduledAtDate: string;
  scheduledAtTime: string;
  serviceUnitId: string;
  siteId: string;
  typeId: string;
}

function AppointmentForm({
  initialDate,
  onCancel,
  onSuccess,
  defaultPatientId,
  defaultSiteId,
  editingId,
  initialValues,
}: {
  initialDate?: Date;
  onCancel: () => void;
  onSuccess: () => void;
  defaultPatientId?: string;
  defaultSiteId?: string;
  editingId?: string;
  initialValues?: Partial<AppointmentFormValues>;
}) {
  const now = new Date();
  const [patientSearch, setPatientSearch] = useState("");
  const [practitionerSearch, setPractitionerSearch] = useState("");
  const [siteSearch, setSiteSearch] = useState("");
  const [serviceUnitSearch, setServiceUnitSearch] = useState("");
  const [typeSearch, setTypeSearch] = useState("");

  const formSiteId = initialValues?.siteId ?? defaultSiteId;
  const formDate =
    initialValues?.scheduledAtDate ?? toLocalDateInput(initialDate ?? now);
  const formPractitionerId = initialValues?.practitionerId ?? "";

  const { data: patientsData, isLoading: patientsLoading } = useQuery(
    orpc.patients.list.queryOptions({
      input: {
        limit: 20,
        offset: 0,
        search: patientSearch || undefined,
        siteId: formSiteId || undefined,
      },
    })
  );

  const { data: defaultPatientData } = useQuery({
    ...orpc.patients.get.queryOptions({
      input: { id: defaultPatientId ?? "" },
    }),
    enabled: !!defaultPatientId,
  });

  const { data: practitionersData, isLoading: practitionersLoading } = useQuery(
    orpc.facilities.listPractitioners.queryOptions({
      input: {
        limit: 20,
        offset: 0,
        search: practitionerSearch || undefined,
      },
    })
  );

  const { data: sitesData, isLoading: sitesLoading } = useQuery(
    orpc.facilities.listSites.queryOptions({
      input: { limit: 20, offset: 0, search: siteSearch || undefined },
    })
  );

  const { data: serviceUnitsData } = useQuery(
    orpc.facilities.listServiceUnits.queryOptions({
      input: { limit: 20, offset: 0, search: serviceUnitSearch || undefined },
    })
  );

  const { data: appointmentTypes } = useQuery(
    orpc.scheduling.types.list.queryOptions({})
  );

  const form = useForm({
    defaultValues: {
      durationMinutes: initialValues?.durationMinutes ?? 30,
      notes: initialValues?.notes ?? "",
      patientId: initialValues?.patientId ?? defaultPatientId ?? "",
      practitionerId: formPractitionerId,
      reason: initialValues?.reason ?? "",
      scheduledAtDate: formDate,
      scheduledAtTime:
        initialValues?.scheduledAtTime ??
        (initialDate ? formatTime(initialDate) : "08:00"),
      serviceUnitId: initialValues?.serviceUnitId ?? "",
      siteId: initialValues?.siteId ?? defaultSiteId ?? "",
      typeId: initialValues?.typeId ?? "",
    },
    onSubmit: async ({ value }) => {
      const scheduledAt = new Date(
        `${value.scheduledAtDate}T${value.scheduledAtTime}:00`
      );

      if (editingId) {
        await updateMutation.mutateAsync({
          id: editingId,
          durationMinutes: value.durationMinutes,
          notes: value.notes || null,
          patientId: value.patientId,
          practitionerId: value.practitionerId || null,
          reason: value.reason,
          scheduledAt,
          serviceUnitId: value.serviceUnitId || null,
          siteId: value.siteId,
          typeId: value.typeId || null,
        });
      } else {
        await createMutation.mutateAsync({
          durationMinutes: value.durationMinutes,
          notes: value.notes || null,
          patientId: value.patientId,
          practitionerId: value.practitionerId || null,
          reason: value.reason,
          scheduledAt,
          serviceUnitId: value.serviceUnitId || null,
          siteId: value.siteId,
          typeId: value.typeId || null,
        });
      }
    },
    validators: {
      onSubmit: z.object({
        durationMinutes: z.number().min(5).max(480),
        notes: z.string(),
        patientId: z.string().min(1, "Requerido"),
        practitionerId: z.string(),
        reason: z.string().min(1, "Requerido"),
        scheduledAtDate: z.string().min(1, "Requerido"),
        scheduledAtTime: z.string().min(1, "Requerido"),
        serviceUnitId: z.string(),
        siteId: z.string().min(1, "Requerido"),
        typeId: z.string(),
      }),
    },
  });

  const formValues = useStore(form.store, (state) => state.values);
  const slotsQuery = useQuery({
    ...orpc.appointments.getAvailableSlots.queryOptions({
      input: {
        practitionerId: formValues.practitionerId || "none",
        siteId: formValues.siteId || "none",
        fromDate: `${formValues.scheduledAtDate}T00:00:00`,
        toDate: `${formValues.scheduledAtDate}T00:00:00`,
        typeId: formValues.typeId || undefined,
      },
    }),
    enabled: Boolean(
      formValues.practitionerId &&
        formValues.siteId &&
        formValues.scheduledAtDate
    ),
  });

  const conflictIssues = slotsQuery.error;

  function describeConflict(error: unknown, fallback: string): string {
    const issues = (error as { data?: { issues?: Array<{ message: string }> } })
      .data?.issues;
    if (issues?.length) {
      return issues.map((issue) => issue.message).join(" · ");
    }
    return error instanceof Error ? error.message : fallback;
  }

  function invalidateSchedulingSlots() {
    queryClient.invalidateQueries({
      queryKey: orpc.appointments.getAvailableSlots.key({ type: "query" }),
    });
  }

  const createMutation = useMutation({
    ...orpc.appointments.create.mutationOptions(),
    onSuccess: () => {
      toast.success("Cita creada correctamente");
      queryClient.invalidateQueries({
        queryKey: orpc.appointments.list.key({ type: "query" }),
      });
      onSuccess();
    },
    onError: (error) => {
      toast.error(describeConflict(error, "Error al crear cita"));
      invalidateSchedulingSlots();
    },
  });

  const updateMutation = useMutation({
    ...orpc.appointments.update.mutationOptions(),
    onSuccess: () => {
      toast.success("Cita actualizada correctamente");
      queryClient.invalidateQueries({
        queryKey: orpc.appointments.list.key({ type: "query" }),
      });
      invalidateSchedulingSlots();
      onSuccess();
    },
    onError: (error) => {
      toast.error(describeConflict(error, "Error al actualizar cita"));
      invalidateSchedulingSlots();
    },
  });

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        e.stopPropagation();
        form.handleSubmit();
      }}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <form.Field name="patientId">
          {(field) => (
            <div className="space-y-1.5">
              <Label htmlFor={field.name}>Paciente *</Label>
              <SearchSelect
                emptyMessage="Escribe para buscar pacientes"
                loading={patientsLoading}
                onChange={(v) => field.handleChange(v)}
                onSearchChange={setPatientSearch}
                options={[
                  ...(defaultPatientData && defaultPatientId
                    ? [
                        {
                          value: defaultPatientData.id,
                          label: `${defaultPatientData.firstName} ${defaultPatientData.lastName1}`,
                          description: `${defaultPatientData.primaryDocumentType} ${defaultPatientData.primaryDocumentNumber}`,
                        },
                      ]
                    : []),
                  ...(patientsData?.patients ?? [])
                    .filter((p) => p.id !== defaultPatientId)
                    .map((p) => ({
                      value: p.id,
                      label: `${p.firstName} ${p.lastName1}`,
                      description: `${p.primaryDocumentType} ${p.primaryDocumentNumber}`,
                    })),
                ]}
                placeholder="Buscar paciente..."
                required
                search={patientSearch}
                value={field.state.value}
              />
              {field.state.meta.errors.map((error) => (
                <p className="text-destructive text-xs" key={error?.message}>
                  {error?.message}
                </p>
              ))}
            </div>
          )}
        </form.Field>

        <form.Field name="practitionerId">
          {(field) => (
            <div className="space-y-1.5">
              <Label htmlFor={field.name}>Profesional</Label>
              <SearchSelect
                clearable
                emptyMessage="Escribe para buscar profesionales"
                loading={practitionersLoading}
                onChange={(v) => field.handleChange(v)}
                onSearchChange={setPractitionerSearch}
                options={
                  practitionersData?.practitioners.map((p) => ({
                    value: p.id,
                    label: p.fullName,
                    description: p.documentNumber,
                  })) ?? []
                }
                placeholder="Buscar profesional..."
                search={practitionerSearch}
                value={field.state.value}
              />
            </div>
          )}
        </form.Field>

        <form.Field name="siteId">
          {(field) => (
            <div className="space-y-1.5">
              <Label htmlFor={field.name}>Sede *</Label>
              <SearchSelect
                emptyMessage="Escribe para buscar sedes"
                loading={sitesLoading}
                onChange={(v) => field.handleChange(v)}
                onSearchChange={setSiteSearch}
                options={
                  sitesData?.sites.map((s) => ({
                    value: s.id,
                    label: s.name,
                    description: s.siteCode,
                  })) ?? []
                }
                placeholder="Buscar sede..."
                required
                search={siteSearch}
                value={field.state.value}
              />
              {field.state.meta.errors.map((error) => (
                <p className="text-destructive text-xs" key={error?.message}>
                  {error?.message}
                </p>
              ))}
            </div>
          )}
        </form.Field>

        <form.Field name="typeId">
          {(field) => (
            <div className="space-y-1.5">
              <Label htmlFor={field.name}>Tipo de cita</Label>
              <SearchSelect
                clearable
                emptyMessage="Tipos de cita"
                onChange={(v) => {
                  field.handleChange(v);
                  const selected = appointmentTypes?.find((t) => t.id === v);
                  if (selected) {
                    form.setFieldValue(
                      "durationMinutes",
                      selected.defaultDurationMinutes
                    );
                  }
                }}
                onSearchChange={setTypeSearch}
                options={
                  appointmentTypes
                    ?.filter((t) => t.active)
                    .map((t) => ({
                      value: t.id,
                      label: t.name,
                      description: `${t.defaultDurationMinutes} min`,
                    })) ?? []
                }
                placeholder="Tipo de cita..."
                search={typeSearch}
                value={field.state.value}
              />
            </div>
          )}
        </form.Field>

        <form.Field name="scheduledAtDate">
          {(field) => (
            <div className="space-y-1.5">
              <Label htmlFor={field.name}>Fecha *</Label>
              <Input
                id={field.name}
                name={field.name}
                onBlur={field.handleBlur}
                onChange={(e) => field.handleChange(e.target.value)}
                type="date"
                value={field.state.value}
              />
              {field.state.meta.errors.map((error) => (
                <p className="text-destructive text-xs" key={error?.message}>
                  {error?.message}
                </p>
              ))}
            </div>
          )}
        </form.Field>

        <form.Field name="durationMinutes">
          {(field) => (
            <div className="space-y-1.5">
              <Label htmlFor={field.name}>Duración (minutos) *</Label>
              <Input
                id={field.name}
                name={field.name}
                onBlur={field.handleBlur}
                onChange={(e) =>
                  field.handleChange(Number.parseInt(e.target.value, 10) || 30)
                }
                type="number"
                value={field.state.value}
              />
            </div>
          )}
        </form.Field>

        <form.Field name="serviceUnitId">
          {(field) => (
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor={field.name}>Unidad de servicio (opcional)</Label>
              <SearchSelect
                clearable
                emptyMessage="Escribe para buscar unidades"
                onChange={(v) => field.handleChange(v)}
                onSearchChange={setServiceUnitSearch}
                options={
                  serviceUnitsData?.serviceUnits.map((u) => ({
                    value: u.id,
                    label: u.name,
                    description: u.serviceCode,
                  })) ?? []
                }
                placeholder="Buscar unidad..."
                search={serviceUnitSearch}
                value={field.state.value}
              />
            </div>
          )}
        </form.Field>
      </div>

      {slotsQuery.data?.days.at(0) && (
        <div className="space-y-2 rounded-sm border bg-muted/30 p-3">
          <p className="font-medium text-muted-foreground text-xs">
            Horarios disponibles ({slotsQuery.data.durationMinutes} min)
          </p>
          <div className="flex flex-wrap gap-1.5">
            {slotsQuery.data.days[0]?.slots.map((slot) => (
              <button
                className={`rounded-sm border px-2 py-1 font-mono text-xs transition-colors ${
                  form.state.values.scheduledAtTime ===
                  formatMinuteLabel(slot.startMinute)
                    ? "border-primary bg-primary text-primary-foreground"
                    : slot.available
                      ? "bg-background hover:bg-primary/10"
                      : "cursor-not-allowed bg-muted text-muted-foreground line-through opacity-50"
                }`}
                disabled={!slot.available}
                key={slot.startMinute}
                onClick={() =>
                  form.setFieldValue(
                    "scheduledAtTime",
                    formatMinuteLabel(slot.startMinute)
                  )
                }
                type="button"
              >
                {formatMinuteLabel(slot.startMinute)}
              </button>
            ))}
            {(slotsQuery.data.days[0]?.slots.length ?? 0) === 0 && (
              <span className="text-muted-foreground text-xs">
                Sin horario configurado para esta fecha.
              </span>
            )}
          </div>
        </div>
      )}
      {conflictIssues && (
        <div className="border border-destructive/30 bg-destructive/10 p-3 text-destructive text-xs">
          No se pudieron cargar los horarios: {conflictIssues.message}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <form.Field name="scheduledAtTime">
          {(field) => (
            <div className="space-y-1.5">
              <Label htmlFor={field.name}>Hora (manual) *</Label>
              <Input
                id={field.name}
                name={field.name}
                onBlur={field.handleBlur}
                onChange={(e) => field.handleChange(e.target.value)}
                type="time"
                value={field.state.value}
              />
              {field.state.meta.errors.map((error) => (
                <p className="text-destructive text-xs" key={error?.message}>
                  {error?.message}
                </p>
              ))}
            </div>
          )}
        </form.Field>

        <form.Field name="reason">
          {(field) => (
            <div className="space-y-1.5">
              <Label htmlFor={field.name}>Motivo de consulta *</Label>
              <Input
                id={field.name}
                name={field.name}
                onBlur={field.handleBlur}
                onChange={(e) => field.handleChange(e.target.value)}
                placeholder="Motivo de la cita"
                value={field.state.value}
              />
              {field.state.meta.errors.map((error) => (
                <p className="text-destructive text-xs" key={error?.message}>
                  {error?.message}
                </p>
              ))}
            </div>
          )}
        </form.Field>

        <form.Field name="notes">
          {(field) => (
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor={field.name}>Notas (opcional)</Label>
              <Input
                id={field.name}
                name={field.name}
                onBlur={field.handleBlur}
                onChange={(e) => field.handleChange(e.target.value)}
                placeholder="Notas adicionales"
                value={field.state.value}
              />
            </div>
          )}
        </form.Field>
      </div>

      <div className="flex justify-end gap-3 pt-2">
        <Button
          className="shadow-sm"
          onClick={onCancel}
          type="button"
          variant="outline"
        >
          Cancelar
        </Button>
        <form.Subscribe
          selector={(state) => ({
            canSubmit: state.canSubmit,
            isSubmitting: state.isSubmitting,
          })}
        >
          {({ canSubmit, isSubmitting }) => (
            <Button
              className="shadow-md"
              disabled={!canSubmit || isSubmitting}
              type="submit"
            >
              {isSubmitting
                ? "Guardando..."
                : editingId
                  ? "Actualizar cita"
                  : "Guardar cita"}
            </Button>
          )}
        </form.Subscribe>
      </div>
    </form>
  );
}

function StatusBadge({ status }: { status: string }) {
  const cfg = statusConfig[status] ?? {
    color: "bg-slate-500",
    label: status,
  };
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2 py-0.5 font-medium text-xs">
      <span className={`size-2 rounded-full ${cfg.color}`} />
      {cfg.label}
    </span>
  );
}

function AppointmentChip({
  appointment,
  onClick,
  compact,
}: {
  appointment: AppointmentRecord;
  onClick: () => void;
  compact?: boolean;
}) {
  const cfg = statusConfig[appointment.status] ?? {
    color: "bg-slate-500",
    label: appointment.status,
  };
  return (
    <button
      className={`w-full rounded-sm px-1.5 py-1 text-left text-[10px] leading-tight shadow-sm transition-all hover:opacity-85 ${
        appointment.status === "cancelled"
          ? "bg-muted line-through opacity-60 hover:opacity-100"
          : appointment.status === "confirmed"
            ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"
            : appointment.status === "scheduled"
              ? "bg-sky-50 text-sky-700 dark:bg-sky-950 dark:text-sky-300"
              : appointment.status === "checked-in"
                ? "bg-teal-50 text-teal-700 dark:bg-teal-950 dark:text-teal-300"
                : appointment.status === "in-progress"
                  ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300"
                  : appointment.status === "no-show"
                    ? "bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300"
                    : "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
      }`}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      type="button"
    >
      <span className="flex items-center gap-1">
        <span className={`size-1.5 shrink-0 rounded-full ${cfg.color}`} />
        <span className="font-medium">
          {formatTime(new Date(appointment.scheduledAt))}
        </span>
        {!compact && <span className="truncate">{appointment.reason}</span>}
      </span>
    </button>
  );
}

function DayView({
  day,
  appointments,
  practitioners,
  onCreateAt,
  onSelect,
}: {
  day: Date;
  appointments: AppointmentRecord[];
  practitioners: Array<{ id: string; fullName: string }>;
  onCreateAt: (practitionerId: string | null, at: Date) => void;
  onSelect: (appointment: AppointmentRecord) => void;
}) {
  const gridHeight = (DAY_END_HOUR - DAY_START_HOUR) * 60 * PX_PER_MINUTE;
  const rows = Array.from(
    { length: (DAY_END_HOUR - DAY_START_HOUR) * 2 },
    (_, i) => DAY_START_HOUR * 60 + i * 30
  );

  const columns: Array<{ id: string | null; name: string }> = [
    ...practitioners.map((p) => ({ id: p.id, name: p.fullName })),
    { id: null, name: "Sin profesional" },
  ];

  return (
    <div className="overflow-x-auto">
      <div className="min-w-160">
        <div className="grid" style={{ gridTemplateColumns: "64px 1fr" }}>
          <div className="border-r" />
          <div
            className="grid"
            style={{
              gridTemplateColumns: `repeat(${columns.length}, minmax(160px, 1fr))`,
            }}
          >
            {columns.map((col) => (
              <div
                className="border-r border-b bg-muted/40 px-2 py-2 text-center font-semibold text-xs"
                key={col.id ?? "none"}
              >
                {col.name}
              </div>
            ))}
          </div>
        </div>
        <div className="grid" style={{ gridTemplateColumns: "64px 1fr" }}>
          <div>
            {rows.map((minute) => (
              <div
                className="border-r border-b pr-1 text-right font-mono text-[10px] text-muted-foreground"
                key={minute}
                style={{ height: 30 * PX_PER_MINUTE }}
              >
                {minute % 60 === 0 ? formatMinuteLabel(minute) : ""}
              </div>
            ))}
          </div>
          <div
            className="grid"
            style={{
              gridTemplateColumns: `repeat(${columns.length}, minmax(160px, 1fr))`,
            }}
          >
            {columns.map((col) => {
              const columnAppointments = appointments.filter(
                (a) =>
                  (col.id ? a.practitionerId === col.id : !a.practitionerId) &&
                  isSameDay(new Date(a.scheduledAt), day)
              );
              return (
                <div
                  className="relative border-r"
                  key={col.id ?? "none"}
                  style={{ height: gridHeight }}
                >
                  {rows.map((minute) => (
                    <button
                      aria-label={`Nueva cita ${col.name} ${formatMinuteLabel(minute)}`}
                      className="absolute inset-x-0 border-muted/60 border-b border-dashed transition-colors hover:bg-primary/5"
                      key={minute}
                      onClick={() => {
                        const at = new Date(
                          day.getFullYear(),
                          day.getMonth(),
                          day.getDate(),
                          0,
                          minute
                        );
                        onCreateAt(col.id, at);
                      }}
                      style={{
                        height: 30 * PX_PER_MINUTE,
                        top: (minute - DAY_START_HOUR * 60) * PX_PER_MINUTE,
                      }}
                      type="button"
                    />
                  ))}
                  {columnAppointments.map((appointment) => {
                    const start = new Date(appointment.scheduledAt);
                    const startMinute =
                      start.getHours() * 60 + start.getMinutes();
                    const top =
                      (startMinute - DAY_START_HOUR * 60) * PX_PER_MINUTE;
                    const height = Math.max(
                      appointment.durationMinutes * PX_PER_MINUTE - 2,
                      18
                    );
                    const isTerminal =
                      appointment.status === "cancelled" ||
                      appointment.status === "completed" ||
                      appointment.status === "no-show";
                    return (
                      <button
                        className={`absolute inset-x-1 overflow-hidden rounded-sm px-1.5 py-1 text-left text-[10px] shadow-sm transition-all hover:z-10 hover:opacity-90 ${
                          isTerminal
                            ? "bg-muted text-muted-foreground line-through opacity-70"
                            : appointment.status === "confirmed"
                              ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"
                              : appointment.status === "checked-in"
                                ? "bg-teal-100 text-teal-900 dark:bg-teal-950 dark:text-teal-200"
                                : appointment.status === "in-progress"
                                  ? "bg-indigo-100 text-indigo-900 dark:bg-indigo-950 dark:text-indigo-200"
                                  : "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200"
                        }`}
                        key={appointment.id}
                        onClick={(event) => {
                          event.stopPropagation();
                          onSelect(appointment);
                        }}
                        style={{ top, height }}
                        type="button"
                      >
                        <span className="block font-semibold">
                          {formatTime(start)}{" "}
                          {formatMinuteLabel(
                            startMinute + appointment.durationMinutes
                          )}
                        </span>
                        <span className="block truncate">
                          {appointment.reason}
                        </span>
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

function WeekView({
  weekStart,
  appointments,
  onSelect,
  onCreateOn,
}: {
  weekStart: Date;
  appointments: AppointmentRecord[];
  onSelect: (appointment: AppointmentRecord) => void;
  onCreateOn: (day: Date) => void;
}) {
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = new Date(weekStart);
    date.setDate(weekStart.getDate() + i);
    return date;
  });

  return (
    <div className="grid grid-cols-7">
      {days.map((day) => {
        const dayAppointments = appointments.filter((a) =>
          isSameDay(new Date(a.scheduledAt), day)
        );
        return (
          <div
            className="min-h-64 border-r border-b p-2 text-left last:border-r-0"
            key={day.toISOString()}
          >
            <div className="mb-2 flex items-center justify-between">
              <span className="font-semibold text-xs">
                {DAY_LABELS[day.getDay()]} {day.getDate()}
              </span>
              <Button
                aria-label={`Nueva cita el ${toLocalDateInput(day)}`}
                className="size-5 p-0"
                onClick={() => onCreateOn(day)}
                size="icon"
                variant="ghost"
              >
                <Plus size={12} />
              </Button>
            </div>
            <div className="space-y-1">
              {dayAppointments.map((appointment) => (
                <AppointmentChip
                  appointment={appointment}
                  key={appointment.id}
                  onClick={() => onSelect(appointment)}
                />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

interface CreateFormState {
  at?: Date;
  editing?: AppointmentRecord;
  practitionerId?: string | null;
}

function AppointmentsPage() {
  const search = Route.useSearch();
  const { patientId: defaultPatientId, view, date: dateParam } = search;
  const navigate = useNavigate({ from: "/appointments/" });
  const { hasPermission } = useMyAccess();
  const today = new Date();

  const selectedDate = useMemo(
    () => (dateParam ? parseLocalDate(dateParam) : today),
    [dateParam, today]
  );
  const monthCursor = {
    year: selectedDate.getFullYear(),
    month: selectedDate.getMonth(),
  };
  const [createForm, setCreateForm] = useState<CreateFormState | null>(null);
  const [selectedAppointment, setSelectedAppointment] =
    useState<AppointmentRecord | null>(null);
  const [cancelStep, setCancelStep] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [noShowStep, setNoShowStep] = useState(false);
  const [filterPractitionerId, setFilterPractitionerId] = useState("");
  const [practitionerSearch, setPractitionerSearch] = useState("");
  const [filterSiteId, setFilterSiteId] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const [searchValue, setSearchValue] = useState("");
  const [querySearch, setQuerySearch] = useState("");

  useEffect(() => {
    document.title = "Agenda | WellFit EMR";
    return () => {
      document.title = "WellFit EMR";
    };
  }, []);

  // Reset armed two-step confirmations whenever a different appointment is selected.
  useEffect(() => {
    if (!selectedAppointment) {
      setCancelStep(false);
      setCancelReason("");
      setNoShowStep(false);
    }
  }, [selectedAppointment]);

  useEffect(() => {
    const timer = setTimeout(() => setQuerySearch(searchValue), 300);
    return () => clearTimeout(timer);
  }, [searchValue]);

  const { data: practitionersData } = useQuery(
    orpc.facilities.listPractitioners.queryOptions({
      input: {
        limit: 10,
        offset: 0,
        search: practitionerSearch || undefined,
      },
    })
  );

  const { data: sitesData } = useQuery(
    orpc.facilities.listSites.queryOptions({ input: { limit: 100, offset: 0 } })
  );

  useEffect(() => {
    if (!filterSiteId && sitesData?.sites.length) {
      setFilterSiteId(sitesData.sites[0].id);
    }
  }, [filterSiteId, sitesData]);

  const viewStart = useMemo(() => {
    if (view === "month") {
      return new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1);
    }
    if (view === "week") {
      return startOfWeek(selectedDate);
    }
    return new Date(
      selectedDate.getFullYear(),
      selectedDate.getMonth(),
      selectedDate.getDate()
    );
  }, [selectedDate, view]);

  const viewEnd = useMemo(() => {
    if (view === "month") {
      return new Date(
        selectedDate.getFullYear(),
        selectedDate.getMonth() + 1,
        0,
        23,
        59,
        59
      );
    }
    if (view === "week") {
      const end = startOfWeek(selectedDate);
      end.setDate(end.getDate() + 6);
      end.setHours(23, 59, 59, 999);
      return end;
    }
    const end = new Date(selectedDate);
    end.setHours(23, 59, 59, 999);
    return end;
  }, [selectedDate, view]);

  const { data } = useQuery({
    ...orpc.appointments.list.queryOptions({
      input: {
        fromDate: viewStart,
        limit: 500,
        offset: 0,
        practitionerId: filterPractitionerId || undefined,
        search: querySearch || undefined,
        siteId: filterSiteId || undefined,
        sortBy: "scheduledAt",
        sortDirection: "asc",
        status: (filterStatus || undefined) as
          | "scheduled"
          | "confirmed"
          | "checked-in"
          | "in-progress"
          | "cancelled"
          | "completed"
          | "no-show"
          | undefined,
        toDate: viewEnd,
      },
    }),
    enabled: Boolean(filterSiteId),
  });

  const cancelMutation = useMutation({
    ...orpc.appointments.cancel.mutationOptions(),
    onSuccess: () => {
      toast.success("Cita cancelada");
      queryClient.invalidateQueries({
        queryKey: orpc.appointments.list.key({ type: "query" }),
      });
      setSelectedAppointment(null);
      setCancelStep(false);
    },
    onError: (error) => {
      toast.error(error.message || "Error al cancelar cita");
    },
  });

  const checkInMutation = useMutation({
    ...orpc.appointments.checkIn.mutationOptions(),
    onSuccess: () => {
      toast.success("Paciente en sala");
      queryClient.invalidateQueries({
        queryKey: orpc.appointments.list.key({ type: "query" }),
      });
      setSelectedAppointment(null);
    },
    onError: (error) => toast.error(error.message || "Error en check-in"),
  });

  const noShowMutation = useMutation({
    ...orpc.appointments.markNoShow.mutationOptions(),
    onSuccess: () => {
      toast.success("Cita marcada como no asistió");
      queryClient.invalidateQueries({
        queryKey: orpc.appointments.list.key({ type: "query" }),
      });
      setSelectedAppointment(null);
      setNoShowStep(false);
    },
    onError: (error) =>
      toast.error(error.message || "Error al registrar no-show"),
  });

  const completeMutation = useMutation({
    ...orpc.appointments.complete.mutationOptions(),
    onSuccess: () => {
      toast.success("Cita completada");
      queryClient.invalidateQueries({
        queryKey: orpc.appointments.list.key({ type: "query" }),
      });
      setSelectedAppointment(null);
    },
    onError: (error) => toast.error(error.message || "Error al completar cita"),
  });

  const calendarDays = useMemo(
    () => getMonthData(selectedDate.getFullYear(), selectedDate.getMonth()),
    [selectedDate]
  );

  const appointmentsByDay = useMemo(() => {
    const map = new Map<string, AppointmentRecord[]>();
    if (!data) {
      return map;
    }
    for (const appt of data.appointments as AppointmentRecord[]) {
      const dateKey = new Date(appt.scheduledAt).toDateString();
      const existing = map.get(dateKey) ?? [];
      existing.push(appt);
      map.set(dateKey, existing);
    }
    return map;
  }, [data]);

  function goToPrev() {
    if (view === "day") {
      const prevDay = new Date(viewStart);
      prevDay.setDate(prevDay.getDate() - 1);
      navigate({
        search: (prev) => ({ ...prev, date: toLocalDateInput(prevDay) }),
        replace: true,
      });
      return;
    }
    if (view === "week") {
      const prevWeek = startOfWeek(viewStart);
      prevWeek.setDate(prevWeek.getDate() - 7);
      navigate({
        search: (prev) => ({ ...prev, date: toLocalDateInput(prevWeek) }),
        replace: true,
      });
      return;
    }
    if (monthCursor.month === 0) {
      const target = new Date(monthCursor.year, monthCursor.month - 1, 1);
      navigate({
        search: (prev) => ({ ...prev, date: toLocalDateInput(target) }),
        replace: true,
      });
      return;
    }
    const targetMonth = new Date(monthCursor.year, monthCursor.month + 1, 1);
    navigate({
      search: (prev) => ({ ...prev, date: toLocalDateInput(targetMonth) }),
      replace: true,
    });
  }

  function goToNext() {
    if (view === "day") {
      const nextDay = new Date(viewStart);
      nextDay.setDate(nextDay.getDate() + 1);
      navigate({
        search: (prev) => ({ ...prev, date: toLocalDateInput(nextDay) }),
        replace: true,
      });
      return;
    }
    if (view === "week") {
      const nextWeek = startOfWeek(viewStart);
      nextWeek.setDate(nextWeek.getDate() + 7);
      navigate({
        search: (prev) => ({ ...prev, date: toLocalDateInput(nextWeek) }),
        replace: true,
      });
      return;
    }
    const target = new Date(monthCursor.year, monthCursor.month + 1, 1);
    navigate({
      search: (prev) => ({ ...prev, date: toLocalDateInput(target) }),
      replace: true,
    });
  }

  function goToToday() {
    navigate({
      search: (prev) => ({ ...prev, date: toLocalDateInput(today) }),
      replace: true,
    });
  }

  function setView(nextView: "day" | "week" | "month") {
    navigate({
      search: (prev) => ({
        ...prev,
        view: nextView,
        date: toLocalDateInput(selectedDate),
      }),
      replace: true,
    });
  }

  const selectedPatient = useQuery({
    ...orpc.patients.get.queryOptions({
      input: { id: selectedAppointment?.patientId ?? "" },
    }),
    enabled: Boolean(selectedAppointment?.patientId),
  });

  const selectedPractitioner = useQuery({
    ...orpc.facilities.getPractitioner.queryOptions({
      input: { id: selectedAppointment?.practitionerId ?? "" },
    }),
    enabled: Boolean(selectedAppointment?.practitionerId),
  });

  const createEncounterMutation = useMutation({
    ...orpc.encounters.create.mutationOptions(),
    onSuccess: (encounter) => {
      if (!selectedAppointment) {
        toast.error("No se encontró la cita para vincular la atención");
        return;
      }
      updateAppointmentMutation.mutate({
        id: selectedAppointment.id,
        encounterId: encounter.id,
      });
    },
    onError: (error: Error) => {
      toast.error(error.message || "Error al crear atención");
    },
  });

  const updateAppointmentMutation = useMutation({
    ...orpc.appointments.update.mutationOptions(),
    onSuccess: () => {
      toast.success("Cita vinculada a la atención");
      queryClient.invalidateQueries({
        queryKey: orpc.appointments.list.key({ type: "query" }),
      });
      queryClient.invalidateQueries({
        queryKey: orpc.encounters.list.key({ type: "query" }),
      });
      setSelectedAppointment(null);
    },
    onError: (error: Error) => {
      toast.error(error.message || "Error al actualizar cita");
    },
  });

  function handleConvertToEncounter() {
    if (!selectedAppointment) {
      return;
    }
    if (!selectedAppointment.serviceUnitId) {
      toast.error("La cita no tiene unidad de servicio asignada");
      return;
    }
    createEncounterMutation.mutate({
      patientId: selectedAppointment.patientId,
      siteId: selectedAppointment.siteId,
      serviceUnitId: selectedAppointment.serviceUnitId,
      encounterClass: "01",
      careModality: "01",
      reasonForVisit: selectedAppointment.reason,
      startedAt: new Date(),
      status: "in-progress",
      admissionSource: null,
      causeExternalCode: null,
      finalidadConsultaCode: null,
      modalidadAtencionCode: null,
      vidaCode: null,
      condicionDestinoCode: null,
    });
  }

  const weekStart = startOfWeek(viewStart);

  return (
    <div className="space-y-6">
      <PageHeader
        actions={
          <div className="flex items-center gap-2">
            <div className="flex overflow-hidden rounded-sm border shadow-sm">
              {(["day", "week", "month"] as const).map((v) => (
                <button
                  className={`px-3 py-1.5 text-xs transition-colors ${
                    view === v
                      ? "bg-primary font-semibold text-primary-foreground"
                      : "bg-background hover:bg-muted"
                  }`}
                  key={v}
                  onClick={() => setView(v)}
                  type="button"
                >
                  {v === "day" ? "Día" : v === "week" ? "Semana" : "Mes"}
                </button>
              ))}
            </div>
            <Button
              className="shadow-sm"
              onClick={goToToday}
              size="sm"
              variant="outline"
            >
              <CalendarDays size={14} />
              <span className="ml-1.5">Hoy</span>
            </Button>
            {hasPermission(PERMISSIONS.SCHEDULING_MANAGE) && (
              <Button
                aria-label="Configuración de agenda"
                className="shadow-sm"
                onClick={() => navigate({ to: "/appointments/settings" })}
                size="sm"
                variant="outline"
              >
                <Settings size={14} />
              </Button>
            )}
            <Button
              className="shadow-md"
              onClick={() => setCreateForm({ at: new Date(selectedDate) })}
              size="sm"
            >
              <Plus size={14} />
              Nueva cita
            </Button>
          </div>
        }
        description="Gestión de citas programadas"
        icon={Calendar}
        iconBgClass="bg-rose-100 text-rose-600"
        title="Agenda"
      />

      <Card className="shadow-sm">
        <CardContent className="flex flex-wrap items-end gap-3 py-3">
          <div className="flex items-center gap-2">
            <div className="flex size-7 items-center justify-center rounded-sm bg-primary/10 text-primary shadow-sm">
              <Search size={14} />
            </div>
            <SearchSelect
              className="max-w-xs"
              clearable
              emptyMessage="Escribe para buscar profesionales"
              onChange={(v) => setFilterPractitionerId(v)}
              onSearchChange={setPractitionerSearch}
              options={
                practitionersData?.practitioners.map((p) => ({
                  value: p.id,
                  label: p.fullName,
                  description: p.documentNumber,
                })) ?? []
              }
              placeholder="Filtrar por profesional..."
              search={practitionerSearch}
              value={filterPractitionerId}
            />
          </div>
          <div className="space-y-1">
            <Label className="text-[10px]">Sede</Label>
            <Select
              onValueChange={(v) => setFilterSiteId(String(v))}
              value={filterSiteId}
            >
              <SelectTrigger className="w-44">
                <SelectValue placeholder="Selecciona..." />
              </SelectTrigger>
              <SelectContent>
                {sitesData?.sites.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label className="text-[10px]">Estado</Label>
            <Select
              onValueChange={(v) =>
                setFilterStatus(String(v) === "all" ? "" : String(v))
              }
              value={filterStatus || "all"}
            >
              <SelectTrigger className="w-40">
                <SelectValue placeholder="Todos" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                {Object.entries(statusConfig).map(([key, cfg]) => (
                  <SelectItem key={key} value={key}>
                    {cfg.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label className="text-[10px]">Buscar</Label>
            <Input
              className="w-48"
              onChange={(e) => setSearchValue(e.target.value)}
              placeholder="Motivo o notas..."
              value={searchValue}
            />
          </div>
          {(filterPractitionerId || filterStatus || searchValue) && (
            <Button
              onClick={() => {
                setFilterPractitionerId("");
                setFilterStatus("");
                setSearchValue("");
              }}
              size="sm"
              variant="ghost"
            >
              <FilterX size={14} />
              Limpiar filtros
            </Button>
          )}
        </CardContent>
      </Card>

      <Card className="shadow-md">
        <CardHeader className="pb-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Button
                aria-label="Anterior"
                className="hover:bg-primary/10 hover:text-primary"
                onClick={goToPrev}
                size="icon"
                variant="ghost"
              >
                <ArrowLeft size={18} />
              </Button>
              <h2 className="min-w-40 text-center font-semibold text-xl">
                {view === "month"
                  ? `${MONTH_NAMES[monthCursor.month]} ${monthCursor.year}`
                  : view === "week"
                    ? `Semana del ${toLocalDateInput(weekStart)}`
                    : selectedDate.toLocaleDateString("es-CO", {
                        weekday: "long",
                        day: "numeric",
                        month: "long",
                        year: "numeric",
                      })}
              </h2>
              <Button
                aria-label="Siguiente"
                className="hover:bg-primary/10 hover:text-primary"
                onClick={goToNext}
                size="icon"
                variant="ghost"
              >
                <ArrowRight size={18} />
              </Button>
            </div>
            <div className="hidden items-center gap-4 text-xs sm:flex">
              {Object.entries(statusConfig).map(([key, cfg]) => (
                <div className="flex items-center gap-1.5" key={key}>
                  <Circle className={cfg.color} fill="currentColor" size={12} />
                  <span className="font-medium">{cfg.label}</span>
                </div>
              ))}
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {view === "day" && (
            <DayView
              appointments={(data?.appointments as AppointmentRecord[]) ?? []}
              day={viewStart}
              onCreateAt={(practitionerId, at) =>
                setCreateForm({ practitionerId, at })
              }
              onSelect={setSelectedAppointment}
              practitioners={(practitionersData?.practitioners ?? [])
                .filter(
                  (p) => !filterPractitionerId || p.id === filterPractitionerId
                )
                .map((p) => ({ id: p.id, fullName: p.fullName }))}
            />
          )}
          {view === "week" && (
            <WeekView
              appointments={(data?.appointments as AppointmentRecord[]) ?? []}
              onCreateOn={(day) => setCreateForm({ at: new Date(day) })}
              onSelect={setSelectedAppointment}
              weekStart={weekStart}
            />
          )}
          {view === "month" && (
            <div className="grid grid-cols-7">
              {DAY_LABELS.map((day) => (
                <div
                  className="border-r border-b bg-muted/30 py-3 text-center font-medium text-muted-foreground text-sm uppercase tracking-wider last:border-r-0"
                  key={day}
                >
                  {day}
                </div>
              ))}
              {calendarDays.map(({ date, isCurrentMonth }) => {
                const dateKey = date.toDateString();
                const dayAppointments = appointmentsByDay.get(dateKey) ?? [];
                return (
                  <div
                    className={`min-h-28 border-r border-b p-2 text-left transition-all hover:bg-muted/40 ${
                      isCurrentMonth ? "bg-background" : "bg-muted/30"
                    } ${isSameDay(date, today) ? "bg-primary/5" : ""}`}
                    key={dateKey}
                  >
                    <div className="mb-1 flex items-center justify-between">
                      <span className="font-medium text-xs">
                        {date.getDate()}
                      </span>
                      <button
                        aria-label={`Ver día ${toLocalDateInput(date)}`}
                        className="rounded-sm p-0.5 text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary"
                        onClick={() => {
                          navigate({
                            search: (prev) => ({
                              ...prev,
                              view: "day",
                              date: toLocalDateInput(date),
                            }),
                            replace: true,
                          });
                        }}
                        type="button"
                      >
                        <Plus size={12} />
                      </button>
                    </div>
                    <div className="space-y-1">
                      {dayAppointments.slice(0, 3).map((appt) => (
                        <AppointmentChip
                          appointment={appt}
                          compact
                          key={appt.id}
                          onClick={() => setSelectedAppointment(appt)}
                        />
                      ))}
                      {dayAppointments.length > 3 && (
                        <span className="inline-flex items-center rounded-full bg-primary/10 px-2 py-1 font-medium text-[10px] text-primary">
                          +{dayAppointments.length - 3} más
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {createForm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50"
          role="dialog"
        >
          <Card className="mx-4 max-h-[90vh] w-full max-w-lg overflow-auto shadow-lg">
            <CardHeader className="flex flex-row items-center justify-between pb-4">
              <div className="flex items-center gap-2.5">
                <div className="flex size-8 items-center justify-center rounded-sm bg-rose-100 text-rose-600 shadow-md">
                  <Calendar size={16} />
                </div>
                <CardTitle>
                  {createForm.editing ? "Editar cita" : "Nueva cita"}
                </CardTitle>
              </div>
              <Button
                aria-label="Cerrar"
                onClick={() => setCreateForm(null)}
                size="icon"
                variant="ghost"
              >
                <X size={18} />
              </Button>
            </CardHeader>
            <CardContent>
              <AppointmentForm
                defaultPatientId={defaultPatientId}
                defaultSiteId={filterSiteId}
                editingId={createForm.editing?.id}
                initialDate={createForm.at ?? selectedDate}
                initialValues={
                  createForm.editing
                    ? {
                        durationMinutes: createForm.editing.durationMinutes,
                        notes: createForm.editing.notes ?? "",
                        patientId: createForm.editing.patientId,
                        practitionerId: createForm.editing.practitionerId ?? "",
                        reason: createForm.editing.reason,
                        scheduledAtDate: toLocalDateInput(
                          new Date(createForm.editing.scheduledAt)
                        ),
                        scheduledAtTime: formatTime(
                          new Date(createForm.editing.scheduledAt)
                        ),
                        serviceUnitId: createForm.editing.serviceUnitId ?? "",
                        siteId: createForm.editing.siteId,
                        typeId: createForm.editing.typeId ?? "",
                      }
                    : {
                        practitionerId: createForm.practitionerId ?? "",
                        scheduledAtTime: createForm.at
                          ? formatTime(createForm.at)
                          : undefined,
                      }
                }
                key={createForm.editing?.id ?? "new"}
                onCancel={() => setCreateForm(null)}
                onSuccess={() => setCreateForm(null)}
              />
            </CardContent>
          </Card>
        </div>
      )}

      {selectedAppointment && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50"
          role="dialog"
        >
          <Card className="mx-4 max-h-[90vh] w-full max-w-md overflow-auto shadow-lg">
            <CardHeader className="flex flex-row items-center justify-between pb-4">
              <div className="flex items-center gap-2.5">
                <div className="flex size-8 items-center justify-center rounded-sm bg-rose-100 text-rose-600 shadow-md">
                  <Calendar size={16} />
                </div>
                <CardTitle>Detalle de cita</CardTitle>
              </div>
              <Button
                aria-label="Cerrar"
                onClick={() => {
                  setSelectedAppointment(null);
                  setCancelStep(false);
                  setCancelReason("");
                  setNoShowStep(false);
                }}
                size="icon"
                variant="ghost"
              >
                <X size={18} />
              </Button>
            </CardHeader>
            <CardContent className="space-y-4">
              <StatusBadge status={selectedAppointment.status} />
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-sm">
                  <Clock size={14} />
                  <span>
                    {new Date(
                      selectedAppointment.scheduledAt
                    ).toLocaleDateString("es-CO", {
                      day: "2-digit",
                      month: "long",
                      year: "numeric",
                    })}
                    , {formatTime(new Date(selectedAppointment.scheduledAt))} (
                    {selectedAppointment.durationMinutes} min)
                  </span>
                </div>
                <div className="flex items-center gap-2 text-sm">
                  <User size={14} />
                  <span>
                    Paciente:{" "}
                    {selectedPatient.data
                      ? `${selectedPatient.data.firstName} ${selectedPatient.data.lastName1}`
                      : `${selectedAppointment.patientId.slice(0, 8)}…`}
                  </span>
                </div>
                {selectedAppointment.practitionerId && (
                  <div className="flex items-center gap-2 text-sm">
                    <Stethoscope size={14} />
                    <span>
                      Profesional:{" "}
                      {selectedPractitioner.data?.fullName ??
                        `${selectedAppointment.practitionerId.slice(0, 8)}…`}
                    </span>
                  </div>
                )}
                <div className="rounded-sm border bg-card p-3 text-sm">
                  <p className="font-medium text-muted-foreground text-xs">
                    Motivo
                  </p>
                  <p className="mt-1">{selectedAppointment.reason}</p>
                </div>
                {selectedAppointment.cancelledReason && (
                  <div className="border border-destructive/30 bg-destructive/10 p-3 text-sm">
                    <p className="font-medium text-destructive text-xs">
                      Motivo de cancelación
                    </p>
                    <p className="mt-1 text-destructive">
                      {selectedAppointment.cancelledReason}
                    </p>
                  </div>
                )}
              </div>

              {cancelStep && (
                <div className="space-y-1.5">
                  <Label htmlFor="cancel-reason">Motivo de cancelación</Label>
                  <Input
                    onChange={(e) => setCancelReason(e.target.value)}
                    placeholder="Motivo de la cancelación"
                    value={cancelReason}
                  />
                </div>
              )}

              <div className="flex flex-wrap justify-end gap-2 pt-2">
                <Button
                  className="shadow-sm"
                  onClick={() => setSelectedAppointment(null)}
                  size="sm"
                  variant="outline"
                >
                  Cerrar
                </Button>
                {["scheduled", "confirmed"].includes(
                  selectedAppointment.status
                ) && (
                  <Button
                    className="shadow-sm"
                    disabled={checkInMutation.isPending}
                    onClick={() =>
                      checkInMutation.mutate({ id: selectedAppointment.id })
                    }
                    size="sm"
                  >
                    Check-in
                  </Button>
                )}
                {["scheduled", "confirmed", "checked-in"].includes(
                  selectedAppointment.status
                ) && (
                  <Button
                    className="shadow-sm"
                    disabled={noShowMutation.isPending}
                    onClick={() => {
                      if (!noShowStep) {
                        setNoShowStep(true);
                        return;
                      }
                      noShowMutation.mutate({
                        id: selectedAppointment.id,
                        reason: "Paciente no acudió",
                      });
                    }}
                    size="sm"
                    variant="outline"
                  >
                    {noShowStep ? "¿Confirmar no asistió?" : "No asistió"}
                  </Button>
                )}
                {["checked-in", "in-progress"].includes(
                  selectedAppointment.status
                ) && (
                  <Button
                    className="shadow-md"
                    disabled={completeMutation.isPending}
                    onClick={() =>
                      completeMutation.mutate({ id: selectedAppointment.id })
                    }
                    size="sm"
                  >
                    Completar
                  </Button>
                )}
                {!["cancelled", "completed", "no-show"].includes(
                  selectedAppointment.status
                ) && (
                  <Button
                    className="shadow-sm"
                    onClick={() => {
                      setCreateForm({
                        editing: selectedAppointment,
                      });
                      setSelectedAppointment(null);
                    }}
                    size="sm"
                    variant="outline"
                  >
                    <Pencil size={14} />
                    <span className="ml-1.5">Reprogramar</span>
                  </Button>
                )}
                {!(
                  selectedAppointment.encounterId ||
                  ["cancelled", "completed", "no-show"].includes(
                    selectedAppointment.status
                  )
                ) && (
                  <Button
                    className="shadow-md"
                    disabled={
                      createEncounterMutation.isPending ||
                      updateAppointmentMutation.isPending
                    }
                    onClick={handleConvertToEncounter}
                    size="sm"
                  >
                    <Stethoscope size={14} />
                    <span className="ml-1.5">A atención</span>
                  </Button>
                )}
                {selectedAppointment.status !== "cancelled" &&
                  selectedAppointment.status !== "completed" && (
                    <Button
                      className="shadow-md"
                      disabled={cancelMutation.isPending}
                      onClick={() => {
                        if (!cancelStep) {
                          setCancelStep(true);
                          return;
                        }
                        cancelMutation.mutate({
                          cancelledReason:
                            cancelReason || "Cancelada por el usuario",
                          id: selectedAppointment.id,
                        });
                      }}
                      size="sm"
                      variant="destructive"
                    >
                      {cancelStep ? "¿Confirmar cancelación?" : "Cancelar"}
                    </Button>
                  )}
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
