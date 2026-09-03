import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Button } from "@wellfit-emr/ui/components/button";
import { SearchSelect } from "@wellfit-emr/ui/components/search-select";
import {
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  Settings2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { PageHeader } from "@/components/page-header";
import { useMyAccess } from "@/hooks/use-my-access";
import { PERMISSIONS } from "@/lib/permissions";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import { orpc } from "@/utils/orpc";
import { AppointmentDetailDrawer } from "./-components/appointment-detail-drawer";
import {
  AppointmentWizard,
  type WizardDefaults,
} from "./-components/appointment-wizard";
import type { AppointmentRecord } from "./-components/status-meta";
import { statusMeta } from "./-components/status-meta";

const searchSchema = z.object({
  date: z.string().optional(),
  patientId: z.string().optional(),
  practitionerId: z.string().optional(),
  site: z.string().optional(),
  view: z.enum(["day", "week", "month"]).default("day"),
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

const PX_PER_MINUTE = 1.4;
const DAY_START_HOUR = 7;
const DAY_END_HOUR = 20;

interface DaySlot {
  available?: boolean;
  endMinute: number;
  modality: string;
  practitionerId: string;
  serviceUnitId: string | null;
  startMinute: number;
}

interface AvailabilityDay {
  date: string;
  slots: DaySlot[];
}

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

function startOfWeek(day: Date): Date {
  const date = new Date(day.getFullYear(), day.getMonth(), day.getDate());
  date.setDate(date.getDate() - date.getDay());
  return date;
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

interface PractitionerColumn {
  id: string | null;
  name: string;
}

function AppointmentChip({
  appointment,
  compact = false,
  onSelect,
  typeName,
}: {
  appointment: AppointmentRecord;
  compact?: boolean;
  onSelect: () => void;
  typeName?: string;
}) {
  const meta = statusMeta(appointment.status);
  return (
    <button
      className={`w-full rounded-sm border-l-2 px-1.5 py-1 text-left text-[11px] leading-tight shadow-sm transition-all hover:opacity-90 ${meta.chip}`}
      onClick={onSelect}
      type="button"
    >
      <span className="flex items-center gap-1">
        <span className={`size-1.5 shrink-0 rounded-full ${meta.dot}`} />
        <span className="font-semibold">
          {formatTime(new Date(appointment.scheduledAt))}
        </span>
      </span>
      <span className="mt-0.5 block truncate font-medium">
        {appointment.reason}
      </span>
      {!compact && typeName && (
        <span className="block truncate text-[10px] text-muted-foreground">
          {typeName}
        </span>
      )}
    </button>
  );
}

function DayView({
  appointments,
  availability,
  columns,
  day,
  onCreateAt,
  onSelect,
}: {
  appointments: AppointmentRecord[];
  availability: Map<string, Map<number, boolean>>;
  columns: PractitionerColumn[];
  day: Date;
  onCreateAt: (practitionerId: string | null, at: Date) => void;
  onSelect: (appointment: AppointmentRecord) => void;
}) {
  const gridHeight = (DAY_END_HOUR - DAY_START_HOUR) * 60 * PX_PER_MINUTE;
  const rows = Array.from(
    { length: (DAY_END_HOUR - DAY_START_HOUR) * 2 },
    (_, i) => DAY_START_HOUR * 60 + i * 30
  );

  return (
    <div className="overflow-x-auto rounded-sm border">
      <div className="min-w-160">
        <div className="grid" style={{ gridTemplateColumns: "56px 1fr" }}>
          <div className="border-r" />
          <div
            className="grid"
            style={{
              gridTemplateColumns: `repeat(${columns.length}, minmax(170px, 1fr))`,
            }}
          >
            {columns.map((col) => (
              <div
                className="border-r border-b bg-muted/40 px-2 py-2 text-center font-semibold text-xs"
                key={col.id ?? "none"}
              >
                <span className="block truncate">{col.name}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="grid" style={{ gridTemplateColumns: "56px 1fr" }}>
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
              gridTemplateColumns: `repeat(${columns.length}, minmax(170px, 1fr))`,
            }}
          >
            {columns.map((col) => {
              const columnAppointments = appointments.filter(
                (appointment) =>
                  (col.id
                    ? appointment.practitionerId === col.id
                    : !appointment.practitionerId) &&
                  isSameDay(new Date(appointment.scheduledAt), day)
              );
              return (
                <div
                  className="relative border-r"
                  key={col.id ?? "none"}
                  style={{ height: gridHeight }}
                >
                  {rows.map((minute) => {
                    const isFree =
                      availability.get(col.id ?? "any")?.get(minute) ?? false;
                    return (
                      <button
                        aria-label={`Nueva cita ${col.name} ${formatMinuteLabel(minute)}`}
                        className={`group absolute w-full text-left transition-colors ${
                          isFree
                            ? "hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                            : "hover:bg-muted/40"
                        }`}
                        key={minute}
                        onClick={() => {
                          const at = new Date(day);
                          at.setHours(
                            Math.floor(minute / 60),
                            minute % 60,
                            0,
                            0
                          );
                          onCreateAt(col.id, at);
                        }}
                        style={{
                          height: 30 * PX_PER_MINUTE,
                          top: (minute - DAY_START_HOUR * 60) * PX_PER_MINUTE,
                        }}
                        type="button"
                      >
                        {isFree && (
                          <span className="absolute top-1/2 left-1/2 hidden -translate-x-1/2 -translate-y-1/2 text-emerald-600 group-hover:flex">
                            <CalendarPlus size={14} />
                          </span>
                        )}
                      </button>
                    );
                  })}
                  {columnAppointments.map((appointment) => {
                    const start = new Date(appointment.scheduledAt);
                    const startMinute =
                      start.getHours() * 60 + start.getMinutes();
                    const top =
                      (startMinute - DAY_START_HOUR * 60) * PX_PER_MINUTE;
                    return (
                      <div
                        className="absolute right-1 left-1 overflow-hidden"
                        key={appointment.id}
                        style={{
                          height: Math.max(
                            appointment.durationMinutes * PX_PER_MINUTE - 2,
                            20
                          ),
                          top,
                        }}
                      >
                        <AppointmentChip
                          appointment={appointment}
                          onSelect={() => onSelect(appointment)}
                        />
                      </div>
                    );
                  })}
                  {columnAppointments.length === 0 &&
                    !availability.get(col.id ?? "any") && (
                      <div className="absolute top-2 right-2 text-[10px] text-muted-foreground">
                        Sin agenda configurada
                      </div>
                    )}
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
  appointments,
  days,
  onSelect,
  onCreateOn,
}: {
  appointments: AppointmentRecord[];
  days: Date[];
  onSelect: (appointment: AppointmentRecord) => void;
  onCreateOn: (day: Date) => void;
}) {
  return (
    <div className="grid grid-cols-7 rounded-sm border">
      {days.map((day) => {
        const dayAppointments = appointments.filter((appointment) =>
          isSameDay(new Date(appointment.scheduledAt), day)
        );
        const isToday = isSameDay(day, new Date());
        return (
          <div
            className={`min-h-64 border-r p-2 text-left last:border-r-0 ${
              isToday ? "bg-primary/5" : ""
            }`}
            key={day.toISOString()}
          >
            <div className="mb-2 flex items-center justify-between">
              <span
                className={`font-semibold text-xs ${
                  isToday ? "text-primary" : ""
                }`}
              >
                {DAY_LABELS[day.getDay()]} {day.getDate()}
              </span>
              <Button
                aria-label={`Nueva cita el ${toLocalDateInput(day)}`}
                className="size-6 p-0"
                onClick={() => onCreateOn(day)}
                size="icon"
                variant="ghost"
              >
                <CalendarPlus size={13} />
              </Button>
            </div>
            <div className="space-y-1">
              {dayAppointments.slice(0, 4).map((appointment) => (
                <AppointmentChip
                  appointment={appointment}
                  compact
                  key={appointment.id}
                  onSelect={() => onSelect(appointment)}
                />
              ))}
              {dayAppointments.length > 4 && (
                <p className="text-[10px] text-muted-foreground">
                  +{dayAppointments.length - 4} más
                </p>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function MonthView({
  appointments,
  monthCursor,
  onDayClick,
}: {
  appointments: AppointmentRecord[];
  monthCursor: { month: number; year: number };
  onDayClick: (day: Date) => void;
}) {
  const cells = getMonthData(monthCursor.year, monthCursor.month);
  const today = new Date();
  return (
    <div className="rounded-sm border">
      <div className="grid grid-cols-7 border-b bg-muted/40">
        {DAY_LABELS.map((label) => (
          <div className="py-1.5 text-center font-semibold text-xs" key={label}>
            {label}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {cells.map((cell) => {
          const dayAppointments = appointments.filter((appointment) =>
            isSameDay(new Date(appointment.scheduledAt), cell.date)
          );
          const isToday = isSameDay(cell.date, today);
          return (
            <button
              aria-label={`Ver agenda del ${cell.date.toLocaleDateString("es-CO")}`}
              className={`min-h-24 border-r border-b p-1.5 text-left align-top hover:bg-muted/40 ${
                cell.isCurrentMonth ? "" : "opacity-40"
              } ${isToday ? "bg-primary/5" : ""}`}
              key={cell.date.toISOString()}
              onClick={() => onDayClick(cell.date)}
              type="button"
            >
              <span
                className={`mb-1 inline-flex size-6 items-center justify-center rounded-full font-semibold text-xs ${
                  isToday ? "bg-primary text-primary-foreground" : ""
                }`}
              >
                {cell.date.getDate()}
              </span>
              <span className="space-y-0.5">
                {dayAppointments.slice(0, 3).map((appointment) => (
                  <span
                    className={`block truncate rounded-sm px-1 py-0.5 font-medium text-[10px] ${statusMeta(appointment.status).chip}`}
                    key={appointment.id}
                  >
                    {formatTime(new Date(appointment.scheduledAt))}{" "}
                    {appointment.reason}
                  </span>
                ))}
                {dayAppointments.length > 3 && (
                  <span className="block text-[10px] text-muted-foreground">
                    +{dayAppointments.length - 3} más
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function AppointmentsPage() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: "/appointments/" });
  const { hasPermission } = useMyAccess();
  const today = new Date();
  const [selectedDate, setSelectedDate] = useState(
    search.date ? parseLocalDate(search.date) : today
  );
  const [filterSiteId, setFilterSiteId] = useState(search.site ?? "");
  const [filterPractitionerId, setFilterPractitionerId] = useState("");
  const [searchPractitioner, setSearchPractitioner] = useState("");
  const [wizard, setWizard] = useState<{
    appointment?: AppointmentRecord;
    defaults?: WizardDefaults;
    open: boolean;
  }>({ open: false });
  const [selectedAppointment, setSelectedAppointment] =
    useState<AppointmentRecord | null>(null);

  useEffect(() => {
    document.title = "Agenda | WellFit EMR";
    return () => {
      document.title = "WellFit EMR";
    };
  }, []);

  const { data: sitesData } = useQuery(
    orpc.facilities.listSites.queryOptions({ input: { limit: 100, offset: 0 } })
  );

  const { data: practitionersData } = useQuery(
    orpc.facilities.listPractitioners.queryOptions({
      input: {
        limit: 50,
        offset: 0,
        search: searchPractitioner || undefined,
      },
    })
  );

  useEffect(() => {
    if (!filterSiteId && sitesData?.sites.length) {
      setFilterSiteId(sitesData.sites[0].id);
    }
  }, [filterSiteId, sitesData]);

  const viewStart = useMemo(() => {
    if (search.view === "month") {
      return new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1);
    }
    if (search.view === "week") {
      return startOfWeek(selectedDate);
    }
    return new Date(
      selectedDate.getFullYear(),
      selectedDate.getMonth(),
      selectedDate.getDate()
    );
  }, [search.view, selectedDate]);

  const viewEnd = useMemo(() => {
    if (search.view === "month") {
      return new Date(
        selectedDate.getFullYear(),
        selectedDate.getMonth() + 1,
        0,
        23,
        59,
        59
      );
    }
    if (search.view === "week") {
      const end = startOfWeek(selectedDate);
      end.setDate(end.getDate() + 6);
      end.setHours(23, 59, 59, 999);
      return end;
    }
    const end = new Date(selectedDate);
    end.setHours(23, 59, 59, 999);
    return end;
  }, [search.view, selectedDate]);

  const { data, isLoading } = useQuery({
    ...orpc.appointments.list.queryOptions({
      input: {
        fromDate: viewStart,
        limit: 500,
        offset: 0,
        practitionerId: filterPractitionerId || undefined,
        siteId: filterSiteId || undefined,
        sortBy: "scheduledAt",
        sortDirection: "asc",
        toDate: viewEnd,
      },
    }),
    enabled: Boolean(filterSiteId),
  });

  const appointments = useMemo(
    () => data?.appointments ?? [],
    [data?.appointments]
  );

  // Disponibilidad del día (solo si el usuario puede leer la agenda). Se usa
  // para marcar los cupos libres de cada profesional en la vista de día.
  const availabilityQuery = useQuery({
    ...orpc.scheduling.availability.search.queryOptions({
      input: {
        durationMinutes: 30,
        fromDate: viewStart,
        practitionerId: filterPractitionerId || undefined,
        siteId: filterSiteId || "none",
        toDate: viewStart,
      },
    }),
    enabled:
      Boolean(filterSiteId) &&
      search.view === "day" &&
      hasPermission(PERMISSIONS.SCHEDULING_READ),
  });

  const availabilityByColumn = useMemo(() => {
    const map = new Map<string, Map<number, boolean>>();
    const day = (availabilityQuery.data as { days?: AvailabilityDay[] })
      ?.days?.[0];
    if (!day) {
      return map;
    }
    for (const slot of day.slots) {
      const columnKey = slot.practitionerId;
      const byMinute = map.get(columnKey) ?? new Map<number, boolean>();
      byMinute.set(slot.startMinute, slot.available ?? false);
      map.set(columnKey, byMinute);
    }
    return map;
  }, [availabilityQuery.data]);

  const columns: PractitionerColumn[] = useMemo(() => {
    const list: PractitionerColumn[] = (
      practitionersData?.practitioners ?? []
    ).map((practitioner) => ({
      id: practitioner.id,
      name: practitioner.fullName,
    }));
    list.push({ id: null, name: "Sin profesional" });
    return list;
  }, [practitionersData]);

  const weekDays = useMemo(
    () =>
      Array.from({ length: 7 }, (_, index) => {
        const date = new Date(viewStart);
        date.setDate(viewStart.getDate() + index);
        return date;
      }),
    [viewStart]
  );

  function commitDate(nextDate: Date) {
    setSelectedDate(nextDate);
    navigate({
      search: (prev) => ({
        ...prev,
        date: toLocalDateInput(nextDate),
      }),
    });
  }

  function commitView(nextView: "day" | "week" | "month") {
    navigate({
      search: (prev) => ({ ...prev, view: nextView }),
    });
  }

  function commitSite(siteId: string) {
    setFilterSiteId(siteId);
    navigate({
      search: (prev) => ({ ...prev, site: siteId || undefined }),
    });
  }

  const openedFromPatientRef = useRef(false);
  const {
    patientId: deepLinkPatientId,
    practitionerId: deepLinkPractitionerId,
  } = search;

  useEffect(() => {
    // Enlace profundo desde el detalle de paciente o la lista de espera: abre
    // el wizard prefilled (con profesional cuando la espera lo pedía).
    if (deepLinkPatientId && !openedFromPatientRef.current) {
      openedFromPatientRef.current = true;
      createAppointment({
        patientId: deepLinkPatientId,
        practitionerId: deepLinkPractitionerId,
        siteId: filterSiteId,
      });
    }
  }, [
    deepLinkPatientId,
    deepLinkPractitionerId,
    filterSiteId,
    // biome-ignore lint/correctness/useExhaustiveDependencies: createAppointment es estable por render y se re-evalúa vía deps de datos.
    createAppointment,
  ]);

  function createAppointment(defaults?: WizardDefaults) {
    if (!hasPermission(PERMISSIONS.PATIENTS_WRITE)) {
      toast.error("No tienes permiso para agendar citas.");
      return;
    }
    setWizard({
      defaults: { ...defaults, siteId: filterSiteId || defaults?.siteId },
      open: true,
    });
  }

  function rescheduleAppointment(appointment: AppointmentRecord) {
    setSelectedAppointment(null);
    setWizard({ appointment, open: true });
  }

  function overbookFromDrawer(prefill: {
    date: Date;
    practitionerId: string;
    siteId: string;
  }) {
    // El drawer muestra el estimado del día; el wizard reserva con override
    // premarcado (patrón deep-link: pre-rellenado, confirmación en el wizard).
    if (!hasPermission(PERMISSIONS.APPOINTMENTS_OVERRIDE)) {
      toast.error("No tienes permiso para forzar la agenda.");
      return;
    }
    setSelectedAppointment(null);
    setWizard({
      defaults: {
        date: prefill.date,
        override: true,
        practitionerId: prefill.practitionerId,
        siteId: prefill.siteId || filterSiteId,
      },
      open: true,
    });
  }

  const viewTitle = useMemo(() => {
    if (search.view === "month") {
      return `${MONTH_NAMES[selectedDate.getMonth()]} ${selectedDate.getFullYear()}`;
    }
    if (search.view === "week") {
      return `Semana del ${weekDays[0]?.toLocaleDateString("es-CO", {
        day: "numeric",
        month: "long",
      })}`;
    }
    return selectedDate.toLocaleDateString("es-CO", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  }, [search.view, selectedDate, weekDays]);

  function shiftDate(direction: -1 | 1) {
    const next = new Date(selectedDate);
    if (search.view === "month") {
      next.setMonth(next.getMonth() + direction);
      next.setDate(1);
    } else if (search.view === "week") {
      next.setDate(next.getDate() + 7 * direction);
    } else {
      next.setDate(next.getDate() + direction);
    }
    commitDate(next);
  }

  return (
    <div className="space-y-5">
      <PageHeader
        actions={
          <div className="flex items-center gap-2">
            {hasPermission(PERMISSIONS.SCHEDULING_MANAGE) && (
              <Button
                onClick={() => navigate({ to: "/appointments/settings" })}
                variant="ghost"
              >
                <Settings2 size={15} />
                Configuración
              </Button>
            )}
            <Button onClick={() => createAppointment()} variant="default">
              <CalendarPlus size={15} />
              Nueva cita
            </Button>
          </div>
        }
        title="Agenda de citas"
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <SearchSelect
            className="w-64"
            emptyMessage="Selecciona sede"
            onChange={(value) => commitSite(value ?? "")}
            onSearchChange={() => undefined}
            options={
              sitesData?.sites.map((site) => ({
                label: site.name,
                value: site.id,
              })) ?? []
            }
            placeholder="Sede"
            search=""
            value={filterSiteId}
          />
          <SearchSelect
            className="w-64"
            clearable
            emptyMessage="Todas las áreas"
            loading={false}
            onChange={(value) => setFilterPractitionerId(value ?? "")}
            onSearchChange={setSearchPractitioner}
            options={
              practitionersData?.practitioners.map((practitioner) => ({
                label: practitioner.fullName,
                value: practitioner.id,
              })) ?? []
            }
            placeholder="Profesional"
            search={searchPractitioner}
            value={filterPractitionerId}
          />
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            aria-label="Anterior"
            onClick={() => shiftDate(-1)}
            size="icon"
            variant="ghost"
          >
            <ChevronLeft size={16} />
          </Button>
          <Button
            onClick={() => commitDate(new Date())}
            size="sm"
            variant="outline"
          >
            Hoy
          </Button>
          <Button
            aria-label="Siguiente"
            onClick={() => shiftDate(1)}
            size="icon"
            variant="ghost"
          >
            <ChevronRight size={16} />
          </Button>
          <div className="ml-2 flex overflow-hidden rounded-sm border shadow-sm">
            {(["day", "week", "month"] as const).map((value) => (
              <button
                className={`px-3 py-1.5 font-semibold text-xs transition-colors ${
                  search.view === value
                    ? "bg-primary text-primary-foreground"
                    : "bg-popover hover:bg-muted"
                }`}
                key={value}
                onClick={() => commitView(value)}
                type="button"
              >
                {value === "day" ? "Día" : value === "week" ? "Semana" : "Mes"}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between">
        <h2 className="font-semibold text-base capitalize">{viewTitle}</h2>
        <div className="flex flex-wrap items-center gap-3">
          {Object.entries({
            scheduled: "Programada",
            confirmed: "Confirmada",
            "checked-in": "En sala",
            "in-progress": "En atención",
            "no-show": "No asistió",
            completed: "Completada",
            cancelled: "Cancelada",
          }).map(([status, label]) => (
            <span
              className="flex items-center gap-1 text-[11px] text-muted-foreground"
              key={status}
            >
              <span
                className={`size-2 rounded-full ${statusMeta(status).dot}`}
              />
              {label}
            </span>
          ))}
        </div>
      </div>

      {isLoading ? (
        <div className="py-16 text-center text-muted-foreground text-sm">
          Cargando agenda...
        </div>
      ) : filterSiteId ? (
        search.view === "day" ? (
          <DayView
            appointments={appointments}
            availability={availabilityByColumn}
            columns={columns}
            day={viewStart}
            onCreateAt={(practitionerId, at) =>
              createAppointment({
                date: at,
                practitionerId,
                siteId: filterSiteId,
              })
            }
            onSelect={setSelectedAppointment}
          />
        ) : search.view === "week" ? (
          <WeekView
            appointments={appointments}
            days={weekDays}
            onCreateOn={(day) =>
              createAppointment({ date: day, siteId: filterSiteId })
            }
            onSelect={setSelectedAppointment}
          />
        ) : (
          <MonthView
            appointments={appointments}
            monthCursor={{
              month: selectedDate.getMonth(),
              year: selectedDate.getFullYear(),
            }}
            onDayClick={(day) => {
              commitDate(day);
              commitView("day");
            }}
          />
        )
      ) : (
        <div className="py-16 text-center text-muted-foreground text-sm">
          Selecciona una sede para ver la agenda.
        </div>
      )}

      <AppointmentDetailDrawer
        appointment={selectedAppointment}
        onChanged={() => setSelectedAppointment(null)}
        onClose={() => setSelectedAppointment(null)}
        onOverbook={overbookFromDrawer}
        onReschedule={rescheduleAppointment}
      />

      <AppointmentWizard
        appointment={wizard.appointment}
        defaults={wizard.defaults}
        onOpenChange={(open) => setWizard((current) => ({ ...current, open }))}
        open={wizard.open}
      />
    </div>
  );
}
