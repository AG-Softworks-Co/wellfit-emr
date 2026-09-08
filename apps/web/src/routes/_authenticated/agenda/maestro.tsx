import {
  SCHEDULE_MODALITY_OPTIONS,
  scheduleModalityLabel,
} from "@ibt-his-platform/api/clinical/code-labels";
import { Button, buttonVariants } from "@ibt-his-platform/ui/components/button";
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
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
  CalendarDays,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  Clock,
  Lock,
  MapPin,
  PencilLine,
  PieChart,
  Stethoscope,
  User,
  X,
} from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { PageHeader } from "@/components/page-header";
import { PractitionerSelect } from "@/components/practitioner-select";
import { SiteSelect } from "@/components/site-select";
import { useMyAccess } from "@/hooks/use-my-access";
import { PERMISSIONS } from "@/lib/permissions";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import { orpc } from "@/utils/orpc";

import {
  addDays,
  capitalizeFirst,
  formatDateShort,
  formatTime,
  SelectSiteNotice,
  ServiceUnitSelect,
  SLOT_STATUS_CONFIG,
  startOfWeek,
  statusChipClass,
  toDateInput,
  weekdaysLabel,
} from "./-components/agenda-shared";
import { ParrillaDeactivateDialog } from "./-components/parrilla-deactivate-dialog";
import {
  draftFromSchedule,
  type EditableSchedule,
  type ParrillaDraft,
  ParrillaEditor,
} from "./-components/parrilla-editor";
import {
  type GridAppointment,
  type GridDay,
  type GridShift,
  ParrillaGrid,
} from "./-components/parrilla-grid";

export const Route = createFileRoute("/_authenticated/agenda/maestro")({
  beforeLoad: routeAccessBeforeLoad("/agenda/maestro"),
  component: MasterAgendaPage,
});

const PERCENT = 100;
const POPOVER_WIDTH = 320;
const POPOVER_MARGIN = 12;
const SLOT_QUERY_LIMIT = 2000;
/** Separacion maxima entre cupos para dibujarlos como una jornada continua. */
const MERGE_GAP_MS = 20 * 60_000;

interface SlotRow {
  appointmentId: string | null;
  appointmentReason: string | null;
  endAt: Date;
  id: string;
  modality: string;
  patientId: string | null;
  patientName: string | null;
  practitionerName: string | null;
  scheduleId: string | null;
  serviceUnitName: string | null;
  specialtyName: string | null;
  startAt: Date;
  status: string;
}

interface ScheduleRow extends EditableSchedule {
  bookedSlots: number;
  generatedSlots: number;
  siteId: string;
  status: string;
}

/** Instante local de un día a una hora `HH:MM`. */
function atTime(day: Date, time: string): Date {
  const [hours, minutes] = time.split(":").map(Number);
  const result = new Date(day);
  result.setHours(hours ?? 0, minutes ?? 0, 0, 0);
  return result;
}

function weekdaySet(csv: string): Set<number> {
  return new Set(
    csv
      .split(",")
      .map((part) => Number.parseInt(part, 10))
      .filter((value) => !Number.isNaN(value))
  );
}

/** Turnos de un día concreto, si la parrilla lo cubre. */
function shiftsForDay(
  day: Date,
  weekdays: Set<number>,
  blocks: ReadonlyArray<{ endTime: string; label?: string; startTime: string }>,
  startDate: string,
  endDate: string
): GridShift[] {
  const key = toDateInput(day);
  if (key < startDate || key > endDate || !weekdays.has(day.getDay())) {
    return [];
  }
  return blocks.map((block, index) => ({
    endAt: atTime(day, block.endTime),
    label: block.label ?? `Turno ${index + 1}`,
    startAt: atTime(day, block.startTime),
  }));
}

/**
 * Jornada realmente ofertada ese día, fusionando los cupos contiguos.
 *
 * La configuración de la parrilla y lo que hay en la agenda pueden diferir:
 * un cambio aplicado solo a una semana, una excepción que cerró la mañana o
 * cupos retirados dejan una jornada más corta que la configurada. Pintar la
 * banda desde la configuración anunciaría horas que nadie puede reservar, que
 * es justo la confusión que este rediseño elimina.
 */
function shiftsFromSlots(slots: readonly SlotRow[]): GridShift[] {
  const offered = slots
    .filter((slot) => slot.status === "available" || slot.status === "booked")
    .sort((a, b) => a.startAt.getTime() - b.startAt.getTime());

  const merged: GridShift[] = [];
  for (const slot of offered) {
    const last = merged.at(-1);
    if (last && slot.startAt.getTime() - last.endAt.getTime() <= MERGE_GAP_MS) {
      if (slot.endAt.getTime() > last.endAt.getTime()) {
        last.endAt = slot.endAt;
      }
      continue;
    }
    merged.push({
      endAt: slot.endAt,
      label: "Jornada",
      startAt: slot.startAt,
    });
  }
  return merged;
}

/** «31 ago – 11 oct 2026»: la vigencia en el idioma del mostrador. */
function vigencyLabel(schedule: {
  endDate: string;
  startDate: string;
}): string {
  const from = new Date(`${schedule.startDate}T00:00:00`);
  const to = new Date(`${schedule.endDate}T00:00:00`);
  return `${formatDateShort(from)} – ${formatDateShort(to)} ${to.getFullYear()}`;
}

/**
 * Calendario maestro: administrador de parrillas.
 *
 * El calendario anterior pintaba un cupo por media hora repitiendo el nombre
 * del profesional en cada uno; con una jornada de ocho horas eso son dieciséis
 * tarjetas idénticas por día y ningún dato útil. Aquí la **parrilla** se dibuja
 * como bandas continuas de jornada, las **citas** son las únicas tarjetas
 * individuales y los **bloqueos** llevan trama y motivo. El panel derecho pasa
 * de resumen a editor de la parrilla vigente sin salir del calendario.
 */
function MasterAgendaPage() {
  const navigate = useNavigate();
  const { hasPermission } = useMyAccess();
  const canBook = hasPermission(PERMISSIONS.PATIENTS_WRITE);
  const canManage = hasPermission(PERMISSIONS.SCHEDULING_MANAGE);

  const [siteId, setSiteId] = useState("");
  const [practitionerId, setPractitionerId] = useState("");
  const [serviceUnitId, setServiceUnitId] = useState("");
  const [specialtyCode, setSpecialtyCode] = useState("");
  const [modality, setModality] = useState("");
  const [anchor, setAnchor] = useState(() => new Date());
  const [selected, setSelected] = useState<{
    anchor: DOMRect;
    slot: SlotRow;
  } | null>(null);
  const [editing, setEditing] = useState(false);
  const [deactivating, setDeactivating] = useState(false);
  const [draft, setDraft] = useState<ParrillaDraft | null>(null);
  const [draftDuration, setDraftDuration] = useState(30);

  const { data: specialties } = useQuery(
    orpc.scheduling.listSpecialties.queryOptions({ input: {} })
  );

  const { rangeStart, rangeEnd, days } = useMemo(() => {
    const start = startOfWeek(anchor);
    const weekDays = Array.from({ length: 7 }, (_, index) =>
      addDays(start, index)
    );
    const end = new Date(addDays(start, 6));
    end.setHours(23, 59, 59, 999);
    return { rangeStart: start, rangeEnd: end, days: weekDays };
  }, [anchor]);

  const slotsQuery = useQuery({
    ...orpc.scheduling.listSlots.queryOptions({
      input: {
        fromDate: rangeStart,
        limit: SLOT_QUERY_LIMIT,
        practitionerId: practitionerId || undefined,
        serviceUnitId: serviceUnitId || undefined,
        siteId,
        specialtyCode: specialtyCode || undefined,
        toDate: rangeEnd,
      },
    }),
    enabled: Boolean(siteId),
  });

  const schedulesQuery = useQuery({
    ...orpc.scheduling.listSchedules.queryOptions({
      input: {
        limit: 200,
        offset: 0,
        practitionerId: practitionerId || undefined,
        siteId,
        specialtyCode: specialtyCode || undefined,
      },
    }),
    enabled: Boolean(siteId),
  });

  const exceptionsQuery = useQuery({
    ...orpc.scheduling.listExceptions.queryOptions({
      input: {
        limit: 200,
        offset: 0,
        practitionerId: practitionerId || undefined,
        siteId,
        status: "active" as const,
      },
    }),
    enabled: Boolean(siteId),
  });

  const allSlots = useMemo(
    () =>
      ((slotsQuery.data?.slots ?? []) as SlotRow[]).filter(
        (slot) => !modality || slot.modality === modality
      ),
    [modality, slotsQuery.data]
  );

  const schedules = (schedulesQuery.data?.schedules ?? []) as ScheduleRow[];

  /**
   * La parrilla que se está administrando. Se elige la que cubre la semana
   * visible; si ninguna la cubre, la más reciente, para que el panel no quede
   * mudo cuando se navega fuera de la vigencia.
   */
  const activeSchedule = useMemo(() => {
    const candidates = schedules.filter(
      (schedule) =>
        (!serviceUnitId || schedule.serviceUnitName !== null) &&
        (!modality || schedule.modality === modality)
    );
    const weekStartKey = toDateInput(rangeStart);
    const weekEndKey = toDateInput(addDays(rangeStart, 6));
    return (
      candidates.find(
        (schedule) =>
          schedule.status === "active" &&
          schedule.startDate <= weekEndKey &&
          schedule.endDate >= weekStartKey
      ) ??
      candidates.find((schedule) => schedule.status === "active") ??
      candidates.at(0) ??
      null
    );
  }, [modality, rangeStart, schedules, serviceUnitId]);

  // Al cambiar de parrilla, el borrador deja de tener sentido: seguir editando
  // sobre otra agenda aplicaria el cambio a la parrilla equivocada.
  const activeScheduleId = activeSchedule?.id ?? null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: el id es el disparador del reset, no una lectura del cuerpo
  useEffect(() => {
    setEditing(false);
    setDraft(null);
  }, [activeScheduleId]);

  const [view, setView] = useState<"day" | "week">("week");

  /**
   * Dia o semana. `ParrillaGrid` pinta los dias que se le pasen, asi que la
   * vista solo decide cuantos: uno o los siete. Se conserva el ancla para que
   * cambiar de vista no mueva al usuario de fecha.
   */
  const visibleDays = useMemo(
    () => (view === "day" ? [anchor] : days),
    [anchor, days, view]
  );

  const gridDays: GridDay[] = useMemo(() => {
    const scheduleWeekdays = activeSchedule
      ? weekdaySet(activeSchedule.weekdays)
      : new Set<number>();
    const draftWeekdays = new Set(draft?.weekdays ?? []);
    const exceptions = exceptionsQuery.data?.exceptions ?? [];

    return visibleDays.map((day) => {
      const dayKey = day.toDateString();
      const daySlots = allSlots.filter(
        (slot) => slot.startAt.toDateString() === dayKey
      );
      const appointments: GridAppointment[] = daySlots
        .filter((slot) => slot.status === "booked")
        .map((slot) => ({
          endAt: slot.endAt,
          id: slot.id,
          reason: slot.appointmentReason ?? slot.specialtyName,
          startAt: slot.startAt,
          status: slot.status,
          title: slot.patientName ?? "Cita reservada",
        }));

      // La banda describe la parrilla que administra el panel derecho, no la
      // suma de todas las agendas de la sede: mezclarlas dibujaría una jornada
      // que ningún profesional trabaja.
      const offeredShifts = activeSchedule
        ? shiftsFromSlots(
            daySlots.filter((slot) => slot.scheduleId === activeSchedule.id)
          )
        : [];

      const blocks = exceptions
        .filter(
          (exception) =>
            exception.startAt.toDateString() === dayKey ||
            exception.endAt.toDateString() === dayKey
        )
        .map((exception) => ({
          endAt: exception.endAt,
          id: exception.id,
          reason: exception.reason,
          startAt: exception.startAt,
        }));

      return {
        appointments,
        blocks,
        date: day,
        preview:
          draft && editing
            ? shiftsForDay(
                day,
                draftWeekdays,
                draft.shifts.map((shift) => ({
                  endTime: shift.endTime,
                  label: shift.label,
                  startTime: shift.startTime,
                })),
                draft.startDate,
                draft.endDate
              )
            : [],
        // Lo ofertado manda; la configuración solo rellena las semanas cuyos
        // cupos todavía no se han materializado.
        shifts:
          offeredShifts.length > 0
            ? offeredShifts
            : activeSchedule
              ? shiftsForDay(
                  day,
                  scheduleWeekdays,
                  activeSchedule.timeBlocks,
                  activeSchedule.startDate,
                  activeSchedule.endDate
                )
              : [],
      };
    });
  }, [
    activeSchedule,
    allSlots,
    draft,
    editing,
    exceptionsQuery.data,
    visibleDays,
  ]);

  const counters = useMemo(() => {
    const totals = { available: 0, blocked: 0, booked: 0 };
    for (const slot of allSlots) {
      if (slot.status === "available") {
        totals.available++;
      } else if (slot.status === "booked") {
        totals.booked++;
      } else if (slot.status === "blocked") {
        totals.blocked++;
      }
    }
    const offered = totals.available + totals.booked;
    return {
      ...totals,
      occupancy:
        offered === 0 ? 0 : Math.round((totals.booked / offered) * PERCENT),
    };
  }, [allSlots]);

  const upcomingExceptions = useMemo(
    () =>
      (exceptionsQuery.data?.exceptions ?? [])
        .filter((exception) => exception.endAt.getTime() >= Date.now())
        .sort((a, b) => a.startAt.getTime() - b.startAt.getTime())
        .slice(0, 3),
    [exceptionsQuery.data]
  );

  const shift = (direction: number) => {
    setAnchor((prev) => addDays(prev, direction * (view === "day" ? 1 : 7)));
    setSelected(null);
  };

  const startEditing = () => {
    if (!activeSchedule) {
      return;
    }
    setDraft(draftFromSchedule(activeSchedule));
    setDraftDuration(activeSchedule.slotDurationMinutes);
    setEditing(true);
  };

  const rangeLabel =
    view === "day"
      ? capitalizeFirst(
          anchor.toLocaleDateString("es-PE", {
            day: "numeric",
            month: "long",
            weekday: "long",
            year: "numeric",
          })
        )
      : `${formatDateShort(rangeStart)} – ${formatDateShort(
          addDays(rangeStart, 6)
        )} ${rangeStart.getFullYear()}`;

  const activeFilters: Array<{ label: string; onClear: () => void }> = [];
  if (specialtyCode) {
    activeFilters.push({
      label:
        (specialties ?? []).find((item) => item.code === specialtyCode)?.name ??
        specialtyCode,
      onClear: () => setSpecialtyCode(""),
    });
  }
  if (practitionerId) {
    activeFilters.push({
      label:
        activeSchedule?.practitionerName ??
        allSlots.find((slot) => slot.practitionerName)?.practitionerName ??
        "Profesional seleccionado",
      onClear: () => setPractitionerId(""),
    });
  }
  if (modality) {
    activeFilters.push({
      label: scheduleModalityLabel(modality).label,
      onClear: () => setModality(""),
    });
  }

  return (
    <div className="flex flex-col">
      <PageHeader
        actions={
          <div className="flex items-center gap-2">
            {canManage && (
              <Link
                className={buttonVariants({ size: "sm" })}
                to="/agenda/disponibilidad"
              >
                Nueva parrilla
              </Link>
            )}
            {canBook && (
              <Link
                className={buttonVariants({ size: "sm", variant: "outline" })}
                to="/agenda/agendar"
              >
                Agendar cita
              </Link>
            )}
          </div>
        }
        breadcrumbs={[{ label: "Maestro de Agenda" }, { label: "Calendario" }]}
        description="Consulta y administra las parrillas, cupos y citas de los profesionales."
        icon={CalendarRange}
        title="Calendario maestro"
      />

      <div className="space-y-4 p-6">
        <div className="grid gap-3 rounded-sm border bg-card p-4 md:grid-cols-5">
          <div className="space-y-1.5">
            <Label htmlFor="agenda-site-select">Sede</Label>
            <SiteSelect onChange={setSiteId} value={siteId} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="master-specialty">Especialidad</Label>
            <Select
              onValueChange={(value) => setSpecialtyCode(String(value))}
              value={specialtyCode}
            >
              <SelectTrigger id="master-specialty">
                <SelectValue placeholder="Todas las especialidades">
                  {(value) =>
                    (specialties ?? []).find((item) => item.code === value)
                      ?.name ?? "Todas las especialidades"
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
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="agenda-practitioner-select">Profesional</Label>
            <PractitionerSelect
              onChange={setPractitionerId}
              value={practitionerId}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="agenda-unit-select">Consultorio</Label>
            <ServiceUnitSelect
              onChange={setServiceUnitId}
              siteId={siteId}
              value={serviceUnitId}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="master-modality">Modalidad</Label>
            <Select
              onValueChange={(value) => setModality(String(value))}
              value={modality}
            >
              <SelectTrigger id="master-modality">
                <SelectValue placeholder="Todas las modalidades">
                  {(value) =>
                    scheduleModalityLabel(String(value)).label ||
                    "Todas las modalidades"
                  }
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
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Button
              aria-label="Semana anterior"
              onClick={() => shift(-1)}
              size="icon-sm"
              variant="outline"
            >
              <ChevronLeft size={16} />
            </Button>
            <Button
              aria-label="Semana siguiente"
              onClick={() => shift(1)}
              size="icon-sm"
              variant="outline"
            >
              <ChevronRight size={16} />
            </Button>
            <Button
              onClick={() => setAnchor(new Date())}
              size="sm"
              variant="outline"
            >
              Hoy
            </Button>
            <span className="ml-2 font-medium text-sm">{rangeLabel}</span>

            <div className="ml-2 flex items-center rounded-sm border p-0.5">
              {(["day", "week"] as const).map((option) => (
                <button
                  aria-pressed={view === option}
                  className={cn(
                    "rounded-[3px] px-2.5 py-1 font-medium text-xs transition-colors",
                    view === option
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                  key={option}
                  onClick={() => setView(option)}
                  type="button"
                >
                  {option === "day" ? "Día" : "Semana"}
                </button>
              ))}
            </div>
          </div>

          {activeFilters.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {activeFilters.map((filter) => (
                <span
                  className="inline-flex items-center gap-1.5 rounded-sm border border-primary/40 bg-primary/10 px-2 py-1 text-primary text-xs"
                  key={filter.label}
                >
                  {filter.label}
                  <button
                    aria-label={`Quitar ${filter.label}`}
                    onClick={filter.onClear}
                    type="button"
                  >
                    <X size={12} />
                  </button>
                </span>
              ))}
              <button
                className="text-primary text-xs hover:underline"
                onClick={() => {
                  setSpecialtyCode("");
                  setPractitionerId("");
                  setModality("");
                }}
                type="button"
              >
                Limpiar filtros
              </button>
            </div>
          )}
        </div>

        {!siteId && <SelectSiteNotice />}

        {siteId && (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard
                icon={CalendarDays}
                label="Parrilla activa"
                value={
                  activeSchedule
                    ? `${weekdaysLabel(activeSchedule.weekdays)} · ${activeSchedule.timeBlocks[0]?.startTime ?? "—"}–${activeSchedule.timeBlocks.at(-1)?.endTime ?? "—"}`
                    : "Sin parrilla en la semana"
                }
              />
              <StatCard
                icon={Clock}
                label="cupos disponibles"
                value={String(counters.available)}
              />
              <StatCard
                icon={CalendarRange}
                label="citas agendadas"
                value={String(counters.booked)}
              />
              <StatCard
                icon={PieChart}
                label="Ocupación"
                value={`${counters.occupancy}%`}
              />
            </div>

            <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
              <div className="rounded-sm border bg-card">
                <div className="flex flex-wrap items-center gap-4 border-b px-4 py-2.5 text-xs">
                  <LegendItem
                    className="border-emerald-500/40 bg-emerald-500/15"
                    label="Jornada disponible"
                  />
                  <LegendItem
                    className="border-primary/45 bg-primary/15"
                    label="Cita agendada"
                  />
                  <LegendItem
                    className="border-red-500/40 bg-red-500/15"
                    label="Bloqueado"
                  />
                  <LegendItem
                    className="border-border bg-muted"
                    label="Fuera de jornada"
                  />
                  {editing && (
                    <LegendItem
                      className="border-2 border-primary border-dashed bg-primary/5"
                      label="Vista previa"
                    />
                  )}
                </div>

                {slotsQuery.isLoading ? (
                  <p className="p-8 text-center text-muted-foreground text-sm">
                    Cargando disponibilidad…
                  </p>
                ) : (
                  <ParrillaGrid
                    days={gridDays}
                    onAddShift={
                      canManage
                        ? () => {
                            // Con parrilla, el día vacío se resuelve editándola;
                            // sin ella, lo que falta es crearla.
                            if (activeSchedule) {
                              startEditing();
                            } else {
                              navigate({ to: "/agenda/disponibilidad" });
                            }
                          }
                        : undefined
                    }
                    onSelectAppointment={(appointment, rect) => {
                      const slot = allSlots.find(
                        (row) => row.id === appointment.id
                      );
                      if (slot) {
                        setSelected({ anchor: rect, slot });
                      }
                    }}
                    showPreview={editing}
                  />
                )}
              </div>

              <aside className="rounded-sm border bg-card">
                {editing && activeSchedule && draft ? (
                  <>
                    <div className="flex items-center justify-between border-b px-4 py-3">
                      <p className="font-semibold text-sm">Editar parrilla</p>
                      <Button
                        aria-label="Cerrar edición"
                        onClick={() => setEditing(false)}
                        size="icon-xs"
                        variant="ghost"
                      >
                        <X size={14} />
                      </Button>
                    </div>
                    <ParrillaEditor
                      anchorDate={rangeStart}
                      draft={draft}
                      durationMinutes={draftDuration}
                      onClose={() => setEditing(false)}
                      onDraftChange={setDraft}
                      onDurationChange={setDraftDuration}
                      schedule={activeSchedule}
                    />
                  </>
                ) : (
                  <ScheduleSummaryPanel
                    canManage={canManage}
                    onDeactivate={() => setDeactivating(true)}
                    onEdit={startEditing}
                    schedule={activeSchedule}
                    upcomingExceptions={upcomingExceptions}
                  />
                )}
              </aside>
            </div>
          </>
        )}

        {selected && (
          <SlotDetailPopover
            anchor={selected.anchor}
            canBook={canBook}
            onClose={() => setSelected(null)}
            slot={selected.slot}
          />
        )}

        {activeSchedule && (
          <ParrillaDeactivateDialog
            onOpenChange={setDeactivating}
            open={deactivating}
            practitionerName={
              activeSchedule.practitionerName ?? "el servicio seleccionado"
            }
            scheduleId={activeSchedule.id}
          />
        )}
      </div>
    </div>
  );
}

function StatCard({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Clock;
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-center gap-3 rounded-sm border bg-card px-4 py-3">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-sm bg-primary/10 text-primary">
        <Icon size={17} />
      </span>
      <span className="min-w-0">
        <span className="block truncate font-semibold text-sm">{value}</span>
        <span className="block truncate text-muted-foreground text-xs">
          {label}
        </span>
      </span>
    </div>
  );
}

function LegendItem({
  className,
  label,
}: {
  className: string;
  label: string;
}) {
  return (
    <span className="flex items-center gap-1.5 text-muted-foreground">
      <span className={cn("size-3 rounded-[3px] border", className)} />
      {label}
    </span>
  );
}

/** Resumen de la parrilla vigente: el punto de entrada a la edición. */
function ScheduleSummaryPanel({
  canManage,
  onDeactivate,
  onEdit,
  schedule,
  upcomingExceptions,
}: {
  canManage: boolean;
  onDeactivate: () => void;
  onEdit: () => void;
  schedule: ScheduleRow | null;
  upcomingExceptions: ReadonlyArray<{
    endAt: Date;
    id: string;
    reason: string;
    startAt: Date;
  }>;
}) {
  if (!schedule) {
    return (
      <div className="space-y-3 p-6 text-center">
        <p className="text-muted-foreground text-sm">
          No hay parrilla configurada para los filtros seleccionados.
        </p>
        {canManage && (
          <Link
            className={buttonVariants({ size: "sm", className: "w-full" })}
            to="/agenda/disponibilidad"
          >
            Crear parrilla
          </Link>
        )}
      </div>
    );
  }

  const title = schedule.practitionerName ?? "Parrilla de servicio";

  return (
    <div className="flex flex-col" data-testid="parrilla-summary">
      <div className="space-y-3 border-b p-4">
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-sm bg-primary/10 font-semibold text-primary text-sm">
            {initialsFor(title)}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-semibold text-sm">
              {title}
            </span>
            <span className="block truncate text-muted-foreground text-xs">
              {schedule.specialtyName ?? "Sin especialidad"}
            </span>
          </span>
          <span
            className={cn(
              "rounded-sm border px-2 py-0.5 text-xs",
              schedule.status === "active"
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                : "border-border bg-muted text-muted-foreground"
            )}
          >
            {schedule.status === "active" ? "Activa" : "Archivada"}
          </span>
        </div>
        <p className="flex items-center gap-2 text-muted-foreground text-xs">
          <MapPin size={13} />
          {schedule.serviceUnitName ?? "Sin consultorio"}
        </p>
        <p className="flex items-center gap-2 text-muted-foreground text-xs">
          <Stethoscope size={13} />
          {scheduleModalityLabel(schedule.modality).label}
        </p>
      </div>

      <div className="space-y-2 border-b p-4">
        <p className="font-semibold text-[11px] text-muted-foreground uppercase tracking-wider">
          Parrilla vigente
        </p>
        <p className="text-sm">{vigencyLabel(schedule)}</p>
        <SummaryRow
          label={weekdaysLabel(schedule.weekdays)}
          value={schedule.timeBlocks
            .map((block) => `${block.startTime}–${block.endTime}`)
            .join(" / ")}
        />
        <SummaryRow
          label="Duración del cupo"
          value={`${schedule.slotDurationMinutes} min`}
        />
        <SummaryRow
          label="Tiempo de descanso"
          value={`${schedule.bufferMinutes} min`}
        />
        <SummaryRow
          label="Cupos generados"
          value={`${schedule.bookedSlots} de ${schedule.generatedSlots} ocupados`}
        />
      </div>

      <div className="space-y-2 p-4">
        {canManage && (
          <Button className="w-full" onClick={onEdit} type="button">
            <PencilLine size={14} /> Editar parrilla
          </Button>
        )}
        <Link
          className={buttonVariants({
            variant: "outline",
            className: "w-full",
          })}
          to="/agenda/admision"
        >
          <CalendarDays size={14} /> Ver agenda del día
        </Link>
        {canManage && (
          <>
            <Link
              className={buttonVariants({
                variant: "outline",
                className: "w-full",
              })}
              to="/agenda/bloqueos"
            >
              <Lock size={14} /> Registrar bloqueo
            </Link>
            <Button
              className="w-full"
              onClick={onDeactivate}
              type="button"
              variant="destructive"
            >
              Cancelar parrilla
            </Button>
          </>
        )}
      </div>

      {upcomingExceptions.length > 0 && (
        <div className="space-y-2 border-t p-4">
          <p className="font-semibold text-[11px] text-muted-foreground uppercase tracking-wider">
            Excepciones próximas
          </p>
          {upcomingExceptions.map((exception) => (
            <div className="flex items-start gap-3" key={exception.id}>
              <span className="flex w-10 shrink-0 flex-col items-center rounded-sm border py-1">
                <span className="font-semibold text-sm">
                  {exception.startAt.getDate()}
                </span>
                <span className="text-[10px] text-muted-foreground uppercase">
                  {exception.startAt
                    .toLocaleDateString("es-CO", { month: "short" })
                    .replace(".", "")}
                </span>
              </span>
              <span className="min-w-0">
                <span className="block truncate text-red-700 text-sm dark:text-red-400">
                  {exception.reason}
                </span>
                <span className="block text-muted-foreground text-xs tabular-nums">
                  {formatTime(exception.startAt)}–{formatTime(exception.endAt)}
                </span>
              </span>
            </div>
          ))}
          <Link
            className="block text-primary text-xs hover:underline"
            to="/agenda/bloqueos"
          >
            Ver todas las excepciones
          </Link>
        </div>
      )}
    </div>
  );
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <p className="flex items-center justify-between gap-3 text-sm">
      <span className="min-w-0 truncate text-muted-foreground">{label}</span>
      <span className="shrink-0 tabular-nums">{value}</span>
    </p>
  );
}

/** Detalle flotante anclado a la cita seleccionada. */
function SlotDetailPopover({
  slot,
  anchor,
  canBook,
  onClose,
}: {
  anchor: DOMRect;
  canBook: boolean;
  onClose: () => void;
  slot: SlotRow;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<{ left: number; top: number }>(
    () => ({
      left: Math.min(
        anchor.right + POPOVER_MARGIN,
        window.innerWidth - POPOVER_WIDTH - POPOVER_MARGIN
      ),
      top: Math.max(anchor.top, POPOVER_MARGIN),
    })
  );

  useLayoutEffect(() => {
    const height = cardRef.current?.offsetHeight ?? 0;
    setPlacement({
      left: Math.max(
        POPOVER_MARGIN,
        Math.min(
          anchor.right + POPOVER_MARGIN,
          window.innerWidth - POPOVER_WIDTH - POPOVER_MARGIN
        )
      ),
      top: Math.max(
        POPOVER_MARGIN,
        Math.min(anchor.top, window.innerHeight - height - POPOVER_MARGIN)
      ),
    });
  }, [anchor]);

  useEffect(() => {
    function handlePointerDown(event: MouseEvent) {
      if (!cardRef.current?.contains(event.target as Node)) {
        onClose();
      }
    }
    function handleKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      }
    }
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKey);
    };
  }, [onClose]);

  const durationMinutes = Math.round(
    (slot.endAt.getTime() - slot.startAt.getTime()) / 60_000
  );
  const isBooked = slot.status === "booked";
  const title = isBooked
    ? (slot.patientName ?? "Cita reservada")
    : (slot.practitionerName ?? "Cupo disponible");

  return createPortal(
    <div
      className="fixed z-50 rounded-sm border bg-card shadow-xl"
      data-testid="slot-detail"
      ref={cardRef}
      style={{ left: placement.left, top: placement.top, width: POPOVER_WIDTH }}
    >
      <div className="flex items-start gap-3 border-b p-4">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-sm bg-primary/10 font-semibold text-primary text-sm">
          {initialsFor(title)}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-sm">{title}</p>
          <p className="text-muted-foreground text-xs">
            {isBooked && slot.patientId
              ? `ID: ${slot.patientId.slice(0, 8).toUpperCase()}`
              : (SLOT_STATUS_CONFIG[slot.status]?.label ?? slot.status)}
          </p>
        </div>
        <Button onClick={onClose} size="icon-xs" type="button" variant="ghost">
          <X size={14} />
        </Button>
      </div>

      <div className="space-y-2 p-4 text-sm">
        <p className="flex items-center gap-2">
          <Stethoscope className="shrink-0 text-muted-foreground" size={14} />
          <span className="truncate">
            {slot.appointmentReason ?? slot.specialtyName ?? "Consulta"}
          </span>
        </p>
        <p className="flex items-center gap-2">
          <Clock className="shrink-0 text-muted-foreground" size={14} />
          {formatTime(slot.startAt)} – {formatTime(slot.endAt)} (
          {durationMinutes} min)
        </p>
        <p className="flex items-center gap-2">
          <User className="shrink-0 text-muted-foreground" size={14} />
          <span className="truncate">{slot.practitionerName ?? "—"}</span>
        </p>
        <p className="flex items-center gap-2">
          <MapPin className="shrink-0 text-muted-foreground" size={14} />
          <span className="truncate">
            {slot.serviceUnitName ?? "Sin consultorio"} ·{" "}
            {scheduleModalityLabel(slot.modality).label}
          </span>
        </p>
        <span
          className={cn(
            "inline-flex rounded-sm border px-2 py-0.5 text-xs",
            statusChipClass(slot.status)
          )}
        >
          {capitalizeFirst(
            SLOT_STATUS_CONFIG[slot.status]?.label ?? slot.status
          )}
        </span>
      </div>

      <div className="flex gap-2 border-t p-3">
        {slot.patientId ? (
          <Link
            className={buttonVariants({ size: "sm", className: "flex-1" })}
            params={{ patientId: slot.patientId }}
            to="/patients/$patientId"
          >
            Abrir historia
          </Link>
        ) : (
          canBook && (
            <Link
              className={buttonVariants({ size: "sm", className: "flex-1" })}
              to="/agenda/agendar"
            >
              Agendar en este cupo
            </Link>
          )
        )}
        {slot.appointmentId && (
          <Link
            className={buttonVariants({
              size: "sm",
              variant: "outline",
              className: "flex-1",
            })}
            params={{ appointmentId: slot.appointmentId }}
            to="/appointments/$appointmentId"
          >
            Ver cita
          </Link>
        )}
      </div>
    </div>,
    document.body
  );
}

function initialsFor(name: string): string {
  return name
    .split(" ")
    .filter((part) => part.length > 0)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}
