import { Button } from "@ibt-his-platform/ui/components/button";
import { Checkbox } from "@ibt-his-platform/ui/components/checkbox";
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
import { Textarea } from "@ibt-his-platform/ui/components/textarea";
import { cn } from "@ibt-his-platform/ui/lib/utils";
import { useMutation, useQueries, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowRightLeft,
  CalendarX2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Flag,
  Info,
  Loader2,
  Lock,
  LockOpen,
  Plus,
  Repeat,
  X,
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
  addDays,
  capitalizeFirst,
  EXCEPTION_TYPE_LABELS,
  formatDateLong,
  formatDateShort,
  formatTime,
  SelectSiteNotice,
  SiteSelect,
  startOfWeek,
  toDateInput,
} from "./-components/agenda-shared";
import {
  BlockCalendar,
  BlockMonthGrid,
  type CalendarException,
  CalendarLegend,
  type CalendarSlot,
  type DraftRange,
} from "./-components/block-calendar";
import { HolidayDialog } from "./-components/holiday-dialog";
import { RescheduleDialog } from "./-components/reschedule-dialog";

export const Route = createFileRoute("/_authenticated/agenda/bloqueos")({
  beforeLoad: routeAccessBeforeLoad("/agenda/bloqueos"),
  component: ExceptionsPage,
});

type ViewMode = "week" | "month";
/** Cómo se repite un bloqueo: cada N semanas, o el mismo ordinal cada mes. */
type Cadence = "weekly" | "monthly";
type ScopeMode = "practitioner" | "site";
type AffectedAction = "reschedule" | "cancel";
type ExceptionType =
  | "holiday"
  | "vacation"
  | "training"
  | "maintenance"
  | "sick_leave"
  | "other";

const MAX_REPEAT_WEEKS = 12;

interface AffectedAppointment {
  appointmentId: string;
  durationMinutes: number;
  patientId: string | null;
  patientName: string | null;
  practitionerName: string | null;
  reason: string;
  scheduledAt: Date;
  status: string;
}

/**
 * Último día del mes que queda N meses después del de `from`.
 *
 * Es el final de una repetición mensual contada en meses del calendario:
 * «durante 4 meses» desde el 6 de septiembre termina el 31 de diciembre, y así
 * caben exactamente cuatro ocurrencias —una por mes— y no cinco.
 */
function endOfMonthsAhead(from: Date, months: number): Date {
  return new Date(from.getFullYear(), from.getMonth() + months + 1, 0);
}

function defaultDraft(day: Date): DraftRange {
  const start = new Date(day);
  start.setHours(8, 0, 0, 0);
  const end = new Date(day);
  end.setHours(9, 0, 0, 0);
  return { startAt: start, endAt: end };
}

/** «24–30 de agosto de 2026» o «29 ago – 4 sep de 2026» si cruza de mes. */
function weekRangeLabel(start: Date, end: Date): string {
  const year = end.getFullYear();
  if (start.getMonth() === end.getMonth()) {
    const month = end.toLocaleDateString("es-PE", { month: "long" });
    return `${start.getDate()}–${end.getDate()} de ${month} de ${year}`;
  }
  return `${formatDateShort(start)} – ${formatDateShort(end)} de ${year}`;
}

function monthGridDays(anchor: Date): Date[] {
  const firstOfMonth = new Date(
    anchor.getFullYear(),
    anchor.getMonth(),
    1,
    0,
    0,
    0,
    0
  );
  const gridStart = startOfWeek(firstOfMonth);
  return Array.from({ length: 42 }, (_, index) => addDays(gridStart, index));
}

/** Radio del panel de bloqueo (el sistema de diseño no expone `RadioGroup`). */
function RadioRow({
  checked,
  description,
  disabled,
  id,
  label,
  name,
  onSelect,
}: {
  checked: boolean;
  description?: string;
  disabled?: boolean;
  id: string;
  label: string;
  name: string;
  onSelect: () => void;
}) {
  return (
    <label
      className={cn(
        "flex w-full cursor-pointer items-start gap-2.5 text-left text-sm",
        disabled && "cursor-not-allowed opacity-50"
      )}
      htmlFor={id}
    >
      <input
        checked={checked}
        className="mt-0.5 size-4 shrink-0 accent-primary"
        disabled={disabled}
        id={id}
        name={name}
        onChange={onSelect}
        type="radio"
      />
      <span className="min-w-0">
        <span className="block leading-snug">{label}</span>
        {description && (
          <span className="block text-[11px] text-muted-foreground">
            {description}
          </span>
        )}
      </span>
    </label>
  );
}

function ExceptionsPage() {
  const { hasPermission } = useMyAccess();
  const canManage = hasPermission(PERMISSIONS.SCHEDULING_MANAGE);

  const [siteId, setSiteId] = useState("");
  const [practitionerId, setPractitionerId] = useState("");
  const [specialtyCode, setSpecialtyCode] = useState("");
  const [view, setView] = useState<ViewMode>("week");
  const [anchor, setAnchor] = useState(() => new Date());

  const [panelOpen, setPanelOpen] = useState(false);
  const [draft, setDraft] = useState<DraftRange | null>(null);
  const [exceptionType, setExceptionType] = useState<ExceptionType>("training");
  const [scope, setScope] = useState<ScopeMode>("practitioner");
  const [reason, setReason] = useState("");
  const [repeat, setRepeat] = useState(false);
  const [repeatWeeks, setRepeatWeeks] = useState(4);
  const [cadence, setCadence] = useState<Cadence>("weekly");
  const [holidaysOpen, setHolidaysOpen] = useState(false);
  const [affectedAction, setAffectedAction] =
    useState<AffectedAction>("reschedule");

  const [showAffected, setShowAffected] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [pendingRelease, setPendingRelease] = useState<string | null>(null);
  const [rescheduling, setRescheduling] = useState<AffectedAppointment | null>(
    null
  );

  const { data: specialties } = useQuery(
    orpc.scheduling.listSpecialties.queryOptions({ input: {} })
  );

  const { rangeStart, rangeEnd, days } = useMemo(() => {
    if (view === "month") {
      const grid = monthGridDays(anchor);
      const end = new Date(grid.at(-1) ?? anchor);
      end.setHours(23, 59, 59, 999);
      return { rangeStart: grid[0], rangeEnd: end, days: grid };
    }
    const start = startOfWeek(anchor);
    const weekDays = Array.from({ length: 7 }, (_, index) =>
      addDays(start, index)
    );
    const end = addDays(start, 6);
    end.setHours(23, 59, 59, 999);
    return { rangeStart: start, rangeEnd: end, days: weekDays };
  }, [anchor, view]);

  const { data: slotData, isLoading: slotsLoading } = useQuery({
    ...orpc.scheduling.listSlots.queryOptions({
      input: {
        siteId,
        practitionerId: practitionerId || undefined,
        specialtyCode: specialtyCode || undefined,
        fromDate: rangeStart,
        toDate: rangeEnd,
        limit: 2000,
      },
    }),
    enabled: Boolean(siteId),
  });

  const { data: exceptionsData, isLoading: exceptionsLoading } = useQuery({
    ...orpc.scheduling.listExceptions.queryOptions({
      input: { siteId, limit: 200, offset: 0 },
    }),
    enabled: Boolean(siteId),
  });

  const slots = (slotData?.slots ?? []) as CalendarSlot[];
  const allExceptions = exceptionsData?.exceptions ?? [];

  const visibleExceptions = useMemo<CalendarException[]>(() => {
    const from = rangeStart.getTime();
    const to = rangeEnd.getTime();
    return allExceptions
      .filter(
        (item) =>
          item.status === "active" &&
          item.startAt.getTime() <= to &&
          item.endAt.getTime() >= from &&
          (practitionerId
            ? item.practitionerId === practitionerId ||
              item.practitionerId === null
            : true)
      )
      .map((item) => ({
        id: item.id,
        startAt: item.startAt,
        endAt: item.endAt,
        exceptionType: item.exceptionType,
        practitionerName: item.practitionerName ?? null,
        reason: item.reason,
      }));
  }, [allExceptions, rangeStart, rangeEnd, practitionerId]);

  /*
    Ocurrencias del bloqueo.

    Cuando se repite, las calcula el servidor: es el mismo módulo que las va a
    materializar, así que lo que se enseña aquí y lo que se guarda no pueden
    separarse. Antes se calculaban aquí sumando semanas, y con la cadencia
    mensual —«el primer lunes de cada mes»— eso ya no vale.
  */
  const recurringInput = useMemo(() => {
    if (!(draft && repeat && siteId)) {
      return null;
    }
    /*
      El campo dice «durante N», y N son semanas o meses según la cadencia. En
      la mensual no vale multiplicar por 31: sobraban días del mes siguiente
      y «durante 4 meses» daba cinco bloqueos. Se cuenta por meses del
      calendario y se termina al cerrar el último.
    */
    const until =
      cadence === "monthly"
        ? endOfMonthsAhead(draft.startAt, repeatWeeks - 1)
        : addDays(draft.startAt, (repeatWeeks - 1) * 7);
    return {
      cadence,
      endTime: formatTime(draft.endAt),
      fromDate: toDateInput(draft.startAt),
      siteId,
      startTime: formatTime(draft.startAt),
      untilDate: toDateInput(until),
      weekOfMonth: Math.floor((draft.startAt.getDate() - 1) / 7) + 1,
      weekdays: [draft.startAt.getDay()],
    };
  }, [cadence, draft, repeat, repeatWeeks, siteId]);

  const recurringPreview = useQuery({
    ...orpc.scheduling.previewRecurringBlock.queryOptions({
      input: recurringInput ?? {
        cadence: "weekly" as const,
        endTime: "09:00",
        fromDate: "2026-01-01",
        siteId: "",
        startTime: "08:00",
        untilDate: "2026-01-01",
        weekdays: [1],
      },
    }),
    enabled: recurringInput !== null && panelOpen,
    retry: false,
    meta: { suppressAccessDeniedToast: true },
  });

  const occurrences = useMemo<DraftRange[]>(() => {
    if (!draft) {
      return [];
    }
    if (!repeat) {
      return [{ startAt: draft.startAt, endAt: draft.endAt }];
    }
    return (recurringPreview.data?.occurrences ?? []).map((occurrence) => ({
      startAt: new Date(occurrence.startAt),
      endAt: new Date(occurrence.endAt),
    }));
  }, [draft, recurringPreview.data, repeat]);

  const scopedPractitionerId =
    scope === "practitioner" && practitionerId ? practitionerId : null;

  const impactQueries = useQueries({
    queries: occurrences.map((range) => ({
      ...orpc.scheduling.previewExceptionImpact.queryOptions({
        input: {
          siteId,
          practitionerId: scopedPractitionerId,
          startAt: range.startAt,
          endAt: range.endAt,
        },
      }),
      enabled: Boolean(siteId) && panelOpen,
      retry: false,
      meta: { suppressAccessDeniedToast: true },
    })),
  });

  const impactLoading = impactQueries.some((query) => query.isFetching);
  const affected = useMemo<AffectedAppointment[]>(
    () =>
      impactQueries.flatMap(
        (query) => query.data?.affectedAppointments ?? []
      ) as AffectedAppointment[],
    [impactQueries]
  );
  const affectedSlots = impactQueries.reduce(
    (total, query) => total + (query.data?.availableSlots ?? 0),
    0
  );

  const invalidate = () => {
    for (const key of [
      orpc.scheduling.listExceptions.key({ type: "query" }),
      orpc.scheduling.previewExceptionImpact.key({ type: "query" }),
      orpc.scheduling.listSlots.key({ type: "query" }),
      orpc.appointments.list.key({ type: "query" }),
    ]) {
      queryClient.invalidateQueries({ queryKey: key });
    }
  };

  const resetDraft = () => {
    setPanelOpen(false);
    setDraft(null);
    setReason("");
    setRepeat(false);
    setRepeatWeeks(4);
    setCadence("weekly");
    setAffectedAction("reschedule");
    setReviewOpen(false);
  };

  const createMutation = useMutation({
    ...orpc.scheduling.createException.mutationOptions(),
    onError: (error) => {
      toast.error(error.message || "No fue posible aplicar el bloqueo.");
    },
  });

  const recurringMutation = useMutation({
    ...orpc.scheduling.createRecurringBlock.mutationOptions(),
    onError: (error) => {
      toast.error(error.message || "No fue posible aplicar la repetición.");
    },
  });

  const releaseSeriesMutation = useMutation({
    ...orpc.scheduling.releaseExceptionSeries.mutationOptions(),
    onError: (error) => {
      toast.error(error.message || "No fue posible liberar la serie.");
    },
    onSuccess: (result) => {
      toast.success(
        `Serie liberada — ${result.releasedBlocks} bloqueos y ${result.releasedSlots} cupos activos.`
      );
      setDetailId(null);
      invalidate();
    },
  });

  const releaseMutation = useMutation({
    ...orpc.scheduling.releaseException.mutationOptions(),
    onSuccess: (result) => {
      toast.success(
        `Bloqueo liberado — ${result.releasedSlots} cupos activos.`
      );
      setPendingRelease(null);
      setDetailId(null);
      invalidate();
    },
    onError: (error) => {
      toast.error(error.message || "No fue posible liberar el bloqueo.");
    },
  });

  /*
    Un bloqueo que se repite se crea de una vez, no en un bucle de llamadas.

    Antes se llamaba a `createException` una vez por semana desde el navegador:
    si la tercera fallaba, quedaban dos bloqueos sueltos y ninguna forma de
    saber que pertenecían a la misma cosa. Ahora el servidor las escribe bajo
    una sola transacción y les pone un identificador de serie, que es lo que
    permite deshacerlas juntas.
  */
  const applyBlocks = async () => {
    if (repeat && recurringInput) {
      const result = await recurringMutation.mutateAsync({
        ...recurringInput,
        cancelAffectedAppointments: affectedAction === "cancel",
        exceptionType,
        practitionerId: scopedPractitionerId,
        reason: reason.trim(),
      });
      toast.success(
        `${result.createdBlocks} bloqueo(s) aplicado(s) — ${result.blockedSlots} cupos bloqueados, ${result.cancelledAppointments} citas canceladas.`
      );
      resetDraft();
      invalidate();
      return;
    }

    const range = occurrences[0];
    if (!range) {
      return;
    }
    const result = await createMutation.mutateAsync({
      siteId,
      practitionerId: scopedPractitionerId,
      exceptionType,
      startAt: range.startAt,
      endAt: range.endAt,
      reason: reason.trim(),
      cancelAffectedAppointments: affectedAction === "cancel",
    });
    toast.success(
      `Bloqueo aplicado — ${result.blockedSlots} cupos bloqueados, ${result.cancelledAppointments} citas canceladas.`
    );
    resetDraft();
    invalidate();
  };

  const rangeLabel =
    view === "month"
      ? anchor.toLocaleDateString("es-PE", { month: "long", year: "numeric" })
      : weekRangeLabel(rangeStart, addDays(rangeStart, 6));

  const shift = (direction: number) => {
    setAnchor((prev) =>
      view === "month"
        ? new Date(prev.getFullYear(), prev.getMonth() + direction, 1)
        : addDays(prev, direction * 7)
    );
  };

  const openPanel = () => {
    setView("week");
    setPanelOpen(true);
    if (!draft) {
      setDraft(defaultDraft(anchor));
    }
  };

  const detail = allExceptions.find((item) => item.id === detailId) ?? null;
  const releaseTarget =
    allExceptions.find((item) => item.id === pendingRelease) ?? null;
  const blockingOnReschedule =
    affectedAction === "reschedule" && affected.length > 0;
  const rangeValid =
    draft !== null && draft.endAt.getTime() > draft.startAt.getTime();
  const canSubmit =
    canManage &&
    Boolean(siteId) &&
    rangeValid &&
    reason.trim().length > 0 &&
    !blockingOnReschedule &&
    !(createMutation.isPending || recurringMutation.isPending) &&
    (!repeat || occurrences.length > 0);

  const draftDate = draft ? toDateInput(draft.startAt) : "";

  const patchDraft = (part: {
    date?: string;
    endTime?: string;
    startTime?: string;
  }) => {
    setDraft((prev) => {
      const base = prev ?? defaultDraft(anchor);
      const date = part.date ?? toDateInput(base.startAt);
      const startTime =
        part.startTime ??
        `${String(base.startAt.getHours()).padStart(2, "0")}:${String(base.startAt.getMinutes()).padStart(2, "0")}`;
      const endTime =
        part.endTime ??
        `${String(base.endAt.getHours()).padStart(2, "0")}:${String(base.endAt.getMinutes()).padStart(2, "0")}`;
      const startAt = new Date(`${date}T${startTime}:00`);
      const endAt = new Date(`${date}T${endTime}:00`);
      if (Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime())) {
        return base;
      }
      return { startAt, endAt };
    });
  };

  return (
    <div className="flex flex-col">
      <PageHeader
        actions={
          canManage ? (
            <div className="flex items-center gap-2">
              <Button
                disabled={!siteId}
                onClick={() => setHolidaysOpen(true)}
                size="sm"
                type="button"
                variant="outline"
              >
                <Flag className="mr-1.5" size={16} />
                Feriados nacionales
              </Button>
              <Button onClick={openPanel} size="sm" type="button">
                <Plus className="mr-1.5" size={16} />
                Nuevo bloqueo
              </Button>
            </div>
          ) : undefined
        }
        breadcrumbs={[{ label: "Maestro de Agenda" }, { label: "Bloqueos" }]}
        description="Bloquea periodos no disponibles y revisa su impacto antes de aplicar cambios."
        icon={CalendarX2}
        iconBgClass="bg-red-500/10 text-red-600"
        title="Bloqueos de agenda"
      />

      <div className="space-y-4 p-6">
        {/* Filtros + navegación */}
        <div className="flex flex-wrap items-end gap-3 rounded-sm border bg-card p-3">
          <div className="min-w-[200px] flex-1 space-y-1.5">
            <Label htmlFor="agenda-site-select">Sede</Label>
            <SiteSelect onChange={setSiteId} value={siteId} />
          </div>
          <div className="min-w-[200px] flex-1 space-y-1.5">
            <Label htmlFor="agenda-practitioner-select">
              Profesional o recurso
            </Label>
            <PractitionerSelect
              onChange={setPractitionerId}
              value={practitionerId}
            />
          </div>
          <div className="min-w-[190px] flex-1 space-y-1.5">
            <Label htmlFor="block-specialty">Especialidad</Label>
            <Select
              onValueChange={(value) => setSpecialtyCode(String(value))}
              value={specialtyCode}
            >
              <SelectTrigger id="block-specialty">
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

          <div className="flex items-center gap-1.5">
            <Button onClick={() => shift(-1)} size="icon-sm" variant="outline">
              <ChevronLeft size={16} />
            </Button>
            <span
              className={cn(
                "min-w-[200px] text-center font-medium text-sm",
                view === "month" && "capitalize"
              )}
            >
              {rangeLabel}
            </span>
            <Button onClick={() => shift(1)} size="icon-sm" variant="outline">
              <ChevronRight size={16} />
            </Button>
            <Button
              onClick={() => setAnchor(new Date())}
              size="sm"
              variant="outline"
            >
              Hoy
            </Button>
          </div>

          <div className="flex overflow-hidden rounded-sm border">
            {(["week", "month"] as ViewMode[]).map((mode) => (
              <button
                className={cn(
                  "px-4 py-1.5 font-medium text-sm transition-colors",
                  view === mode
                    ? "bg-primary text-primary-foreground"
                    : "bg-background text-muted-foreground hover:bg-muted"
                )}
                key={mode}
                onClick={() => setView(mode)}
                type="button"
              >
                {mode === "week" ? "Semana" : "Mes"}
              </button>
            ))}
          </div>
        </div>

        {!siteId && (
          <SelectSiteNotice message="Seleccione una sede para ver la agenda y registrar bloqueos." />
        )}

        {siteId && (
          <div
            className={cn(
              "grid gap-4",
              panelOpen ? "xl:grid-cols-[minmax(0,1fr)_360px]" : "grid-cols-1"
            )}
          >
            <div className="min-w-0 space-y-3">
              {slotsLoading && (
                <p className="rounded-sm border bg-card p-6 text-muted-foreground text-sm">
                  Cargando disponibilidad...
                </p>
              )}

              {!slotsLoading && view === "week" && (
                <BlockCalendar
                  days={days}
                  draft={panelOpen ? draft : null}
                  editable={canManage && panelOpen}
                  exceptions={visibleExceptions}
                  onDraftChange={setDraft}
                  onExceptionClick={setDetailId}
                  slots={slots}
                />
              )}

              {!slotsLoading && view === "month" && (
                <BlockMonthGrid
                  days={days}
                  exceptions={visibleExceptions}
                  onSelectDay={(day) => {
                    setAnchor(day);
                    setView("week");
                  }}
                  slots={slots}
                />
              )}

              {view === "week" && <CalendarLegend />}

              {canManage && !panelOpen && view === "week" && (
                <p className="text-muted-foreground text-xs">
                  Use <strong>Nuevo bloqueo</strong> para dibujar el periodo
                  directamente sobre el calendario.
                </p>
              )}

              <RegisteredBlocks
                canManage={canManage}
                exceptions={allExceptions}
                loading={exceptionsLoading}
                onDetail={setDetailId}
              />
            </div>

            {panelOpen && (
              <aside className="min-w-0">
                <div className="sticky top-4 space-y-4 rounded-sm border bg-card p-4">
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="font-semibold text-base">Nuevo bloqueo</h2>
                    <Button
                      onClick={resetDraft}
                      size="icon-xs"
                      type="button"
                      variant="ghost"
                    >
                      <X size={14} />
                    </Button>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="exception-type">Tipo de bloqueo</Label>
                    <Select
                      onValueChange={(value) =>
                        setExceptionType(String(value) as ExceptionType)
                      }
                      value={exceptionType}
                    >
                      <SelectTrigger id="exception-type">
                        <SelectValue>
                          {(value) =>
                            EXCEPTION_TYPE_LABELS[String(value)] ??
                            String(value)
                          }
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {Object.entries(EXCEPTION_TYPE_LABELS).map(
                          ([value, label]) => (
                            <SelectItem key={value} value={value}>
                              {label}
                            </SelectItem>
                          )
                        )}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2">
                    <Label>Alcance</Label>
                    <RadioRow
                      checked={scope === "practitioner"}
                      description={
                        practitionerId
                          ? undefined
                          : "Seleccione un profesional en el filtro superior."
                      }
                      disabled={!practitionerId}
                      id="scope-practitioner"
                      label="Solo este profesional"
                      name="scope"
                      onSelect={() => setScope("practitioner")}
                    />
                    <RadioRow
                      checked={scope === "site" || !practitionerId}
                      id="scope-site"
                      label="Todos los profesionales de la sede"
                      name="scope"
                      onSelect={() => setScope("site")}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="block-date">Fecha</Label>
                    <Input
                      id="block-date"
                      onChange={(event) =>
                        patchDraft({ date: event.target.value })
                      }
                      type="date"
                      value={draftDate}
                    />
                    {draft && (
                      <p className="text-[11px] text-muted-foreground">
                        {capitalizeFirst(formatDateLong(draft.startAt))}
                      </p>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="block-start">Inicio</Label>
                      <Input
                        id="block-start"
                        onChange={(event) =>
                          patchDraft({ startTime: event.target.value })
                        }
                        type="time"
                        value={draft ? formatTime(draft.startAt) : ""}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="block-end">Fin</Label>
                      <Input
                        id="block-end"
                        onChange={(event) =>
                          patchDraft({ endTime: event.target.value })
                        }
                        type="time"
                        value={draft ? formatTime(draft.endAt) : ""}
                      />
                    </div>
                  </div>

                  {!rangeValid && (
                    <p className="text-red-600 text-xs">
                      La hora final debe ser posterior a la inicial.
                    </p>
                  )}

                  <div className="space-y-1.5">
                    <Label htmlFor="block-reason">Motivo interno</Label>
                    <Textarea
                      id="block-reason"
                      onChange={(event) => setReason(event.target.value)}
                      placeholder="Capacitación institucional..."
                      rows={2}
                      value={reason}
                    />
                  </div>

                  <div className="space-y-2">
                    <label
                      className="flex cursor-pointer items-center gap-2 text-sm"
                      htmlFor="block-repeat"
                    >
                      <Checkbox
                        checked={repeat}
                        id="block-repeat"
                        onCheckedChange={(checked) =>
                          setRepeat(checked === true)
                        }
                      />
                      <Repeat size={14} />
                      Repetir bloqueo
                    </label>
                    {repeat && (
                      <div className="space-y-2 pl-6">
                        <Select
                          onValueChange={(value) =>
                            setCadence(value as Cadence)
                          }
                          value={cadence}
                        >
                          <SelectTrigger className="h-8" id="block-cadence">
                            <SelectValue>
                              {(value) =>
                                value === "monthly"
                                  ? "Cada mes, el mismo día de la semana"
                                  : "Cada semana"
                              }
                            </SelectValue>
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="weekly">Cada semana</SelectItem>
                            <SelectItem value="monthly">
                              Cada mes, el mismo día de la semana
                            </SelectItem>
                          </SelectContent>
                        </Select>
                        <p className="text-muted-foreground text-xs">
                          {recurringPreview.isLoading
                            ? "Calculando las fechas..."
                            : (recurringPreview.data?.description ??
                              "Elija fecha y horas para ver la repetición.")}
                          {occurrences.length > 0
                            ? ` · ${occurrences.length} ocurrencia(s)`
                            : ""}
                        </p>
                      </div>
                    )}
                    {repeat && (
                      <div className="flex items-center gap-2 pl-6">
                        <span className="text-muted-foreground text-xs">
                          Durante
                        </span>
                        <Input
                          className="h-8 w-16"
                          max={MAX_REPEAT_WEEKS}
                          min={2}
                          onChange={(event) =>
                            setRepeatWeeks(
                              Math.min(
                                MAX_REPEAT_WEEKS,
                                Math.max(
                                  2,
                                  Number.parseInt(event.target.value, 10) || 2
                                )
                              )
                            )
                          }
                          type="number"
                          value={repeatWeeks}
                        />
                        <span className="text-muted-foreground text-xs">
                          {cadence === "monthly" ? "meses" : "semanas"}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Impacto */}
                  {rangeValid && (
                    <div
                      className={cn(
                        "rounded-sm border p-3 text-xs",
                        affected.length > 0
                          ? "border-amber-500/50 bg-amber-500/10"
                          : "border-emerald-500/40 bg-emerald-500/5"
                      )}
                    >
                      <div className="flex items-start gap-2">
                        <AlertTriangle
                          className={cn(
                            "mt-0.5 shrink-0",
                            affected.length > 0
                              ? "text-amber-600"
                              : "text-emerald-600"
                          )}
                          size={14}
                        />
                        <div className="min-w-0 space-y-2">
                          <p className="leading-snug">
                            {impactLoading
                              ? "Analizando el rango seleccionado..."
                              : `Este bloqueo afecta ${affected.length} cita${affected.length === 1 ? "" : "s"} programada${affected.length === 1 ? "" : "s"} y ${affectedSlots} cupo${affectedSlots === 1 ? "" : "s"} disponible${affectedSlots === 1 ? "" : "s"}.`}
                          </p>
                          {affected.length > 0 && (
                            <Button
                              className="h-7"
                              onClick={() => setShowAffected(true)}
                              size="sm"
                              type="button"
                              variant="outline"
                            >
                              Ver cita{affected.length === 1 ? "" : "s"}{" "}
                              afectada{affected.length === 1 ? "" : "s"}
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {affected.length > 0 && (
                    <div className="space-y-2">
                      <Label>
                        Qué hacer con la{affected.length === 1 ? "" : "s"} cita
                        {affected.length === 1 ? "" : "s"} afectada
                        {affected.length === 1 ? "" : "s"}
                      </Label>
                      <RadioRow
                        checked={affectedAction === "reschedule"}
                        description="El bloqueo no se aplica hasta liberar la agenda."
                        id="affected-reschedule"
                        label="Reubicar cita antes de bloquear"
                        name="affected-action"
                        onSelect={() => setAffectedAction("reschedule")}
                      />
                      <RadioRow
                        checked={affectedAction === "cancel"}
                        description="Se cancelan las citas dejando el motivo del bloqueo."
                        id="affected-cancel"
                        label="Cancelar cita y notificar paciente"
                        name="affected-action"
                        onSelect={() => setAffectedAction("cancel")}
                      />
                    </div>
                  )}

                  <p className="flex items-start gap-2 rounded-sm border bg-muted/40 p-2.5 text-[11px] text-muted-foreground">
                    <Info className="mt-0.5 shrink-0" size={13} />
                    No se aplicarán cambios hasta confirmar el siguiente paso.
                  </p>

                  <Button
                    className="w-full bg-red-600 text-white hover:bg-red-700"
                    disabled={!canSubmit}
                    onClick={() => setReviewOpen(true)}
                    type="button"
                  >
                    {createMutation.isPending ? (
                      <Loader2 className="mr-2 animate-spin" size={16} />
                    ) : (
                      <Lock className="mr-2" size={16} />
                    )}
                    Revisar y aplicar bloqueo
                  </Button>
                  <Button
                    className="w-full"
                    onClick={resetDraft}
                    type="button"
                    variant="outline"
                  >
                    Cancelar
                  </Button>
                </div>
              </aside>
            )}
          </div>
        )}
      </div>

      {/* Citas afectadas */}
      <Dialog
        onOpenChange={setShowAffected}
        open={showAffected && affected.length > 0}
      >
        <DialogContent className="max-w-2xl">
          <DialogTitle>Citas afectadas ({affected.length})</DialogTitle>
          <DialogDescription>
            Reubique cada cita en otro cupo o elija cancelarlas al aplicar el
            bloqueo.
          </DialogDescription>
          <div className="max-h-[50vh] overflow-y-auto rounded-sm border">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/40 text-left text-[11px] text-muted-foreground uppercase">
                <tr>
                  <th className="px-3 py-2">Fecha y hora</th>
                  <th className="px-3 py-2">Paciente</th>
                  <th className="px-3 py-2">Profesional</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {affected.map((item) => (
                  <tr
                    className="border-b last:border-0"
                    key={item.appointmentId}
                  >
                    <td className="px-3 py-2">
                      <span className="block">
                        {capitalizeFirst(formatDateLong(item.scheduledAt))}
                      </span>
                      <span className="text-muted-foreground text-xs">
                        {formatTime(item.scheduledAt)} · {item.durationMinutes}{" "}
                        min
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      {item.patientName ?? "Reservado"}
                    </td>
                    <td className="px-3 py-2">
                      {item.practitionerName ?? "—"}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <Button
                        onClick={() => setRescheduling(item)}
                        size="sm"
                        type="button"
                        variant="outline"
                      >
                        <ArrowRightLeft className="mr-1.5" size={14} />
                        Reubicar
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </DialogContent>
      </Dialog>

      {rescheduling && (
        <RescheduleDialog
          appointmentId={rescheduling.appointmentId}
          currentPractitionerName={rescheduling.practitionerName}
          currentScheduledAt={rescheduling.scheduledAt}
          onClose={() => setRescheduling(null)}
          onRescheduled={invalidate}
          patientName={rescheduling.patientName ?? "Paciente"}
          siteId={siteId}
        />
      )}

      {/* Detalle de un bloqueo registrado */}
      <Dialog
        onOpenChange={(open) => !open && setDetailId(null)}
        open={detail !== null}
      >
        <DialogContent className="max-w-lg">
          <DialogTitle>Detalle del bloqueo</DialogTitle>
          <DialogDescription>
            {detail
              ? (EXCEPTION_TYPE_LABELS[detail.exceptionType] ??
                detail.exceptionType)
              : ""}
          </DialogDescription>
          {detail && (
            <dl className="space-y-2 rounded-sm border p-3 text-sm">
              <DetailRow label="Motivo" value={detail.reason} />
              <DetailRow
                label="Periodo"
                value={`${formatDateLong(detail.startAt)} · ${formatTime(detail.startAt)} – ${formatTime(detail.endAt)}`}
              />
              <DetailRow
                label="Alcance"
                value={
                  detail.practitionerName ??
                  "Todos los profesionales de la sede"
                }
              />
              <DetailRow
                label="Impacto"
                value={`${detail.blockedSlots} cupos bloqueados · ${detail.affectedAppointments} citas canceladas`}
              />
              <DetailRow
                label="Estado"
                value={detail.status === "active" ? "Activo" : "Liberado"}
              />
              {detail.recurrenceLabel && (
                <DetailRow label="Repetición" value={detail.recurrenceLabel} />
              )}
            </dl>
          )}
          <div className="flex justify-end gap-2">
            <Button
              onClick={() => {
                if (detail) {
                  setAnchor(new Date(detail.startAt));
                  setView("week");
                  setDetailId(null);
                }
              }}
              type="button"
              variant="outline"
            >
              Ver en calendario
            </Button>
            {detail?.seriesId && (
              <Button
                disabled={
                  !canManage ||
                  detail.status !== "active" ||
                  releaseSeriesMutation.isPending
                }
                onClick={() =>
                  detail.seriesId &&
                  releaseSeriesMutation.mutate({ seriesId: detail.seriesId })
                }
                type="button"
                variant="outline"
              >
                <LockOpen className="mr-1.5" size={14} />
                Liberar toda la serie
              </Button>
            )}
            <Button
              className="bg-red-600 text-white hover:bg-red-700"
              disabled={!canManage || detail?.status !== "active"}
              onClick={() => detail && setPendingRelease(detail.id)}
              type="button"
            >
              <LockOpen className="mr-1.5" size={14} />
              Liberar bloqueo
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        confirmLabel={`Aplicar ${occurrences.length} bloqueo(s)`}
        description="Los cupos disponibles del periodo quedarán bloqueados y no podrán agendarse."
        destructive
        details={
          draft && (
            <div className="space-y-1">
              <p>
                <span className="text-muted-foreground">Tipo: </span>
                <span className="font-medium">
                  {EXCEPTION_TYPE_LABELS[exceptionType]}
                </span>
              </p>
              <p>
                <span className="text-muted-foreground">Alcance: </span>
                <span className="font-medium">
                  {scopedPractitionerId
                    ? "Solo el profesional seleccionado"
                    : "Todos los profesionales de la sede"}
                </span>
              </p>
              <p>
                <span className="text-muted-foreground">Fecha(s): </span>
                <span className="font-medium">
                  {occurrences
                    .map((range) => formatDateShort(range.startAt))
                    .join(", ")}
                </span>
              </p>
              <p>
                <span className="text-muted-foreground">Horario: </span>
                <span className="font-medium">
                  {formatTime(draft.startAt)} – {formatTime(draft.endAt)}
                </span>
              </p>
              <p>
                <span className="text-muted-foreground">Impacto: </span>
                <span className="font-medium">
                  {affectedSlots} cupos · {affected.length} citas
                  {affected.length > 0 && affectedAction === "cancel"
                    ? " (se cancelarán)"
                    : ""}
                </span>
              </p>
            </div>
          )
        }
        loading={createMutation.isPending}
        onConfirm={applyBlocks}
        onOpenChange={setReviewOpen}
        open={reviewOpen}
        title="¿Aplicar este bloqueo?"
      />

      <ConfirmDialog
        confirmLabel="Liberar bloqueo"
        description="Los cupos bloqueados por esta excepción volverán a quedar disponibles para agendamiento."
        details={
          releaseTarget && (
            <div className="space-y-1">
              <p>
                <span className="text-muted-foreground">Motivo: </span>
                <span className="font-medium">{releaseTarget.reason}</span>
              </p>
              <p>
                <span className="text-muted-foreground">Cupos a liberar: </span>
                <span className="font-medium">
                  {releaseTarget.blockedSlots}
                </span>
              </p>
            </div>
          )
        }
        loading={releaseMutation.isPending}
        onConfirm={() => {
          if (pendingRelease) {
            releaseMutation.mutate({ id: pendingRelease });
          }
        }}
        onOpenChange={(open) => !open && setPendingRelease(null)}
        open={pendingRelease !== null}
        title="¿Liberar este bloqueo?"
      />

      <HolidayDialog
        canManage={canManage}
        onApplied={invalidate}
        onOpenChange={setHolidaysOpen}
        open={holidaysOpen}
        siteId={siteId}
      />
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-2">
      <dt className="w-24 shrink-0 text-muted-foreground text-xs">{label}</dt>
      <dd className="min-w-0 flex-1 text-sm">{value}</dd>
    </div>
  );
}

interface ExceptionRow {
  affectedAppointments: number;
  blockedSlots: number;
  endAt: Date;
  exceptionType: string;
  id: string;
  practitionerName: string | null;
  reason: string;
  startAt: Date;
  status: string;
}

function RegisteredBlocks({
  exceptions,
  loading,
  canManage,
  onDetail,
}: {
  canManage: boolean;
  exceptions: readonly ExceptionRow[];
  loading: boolean;
  onDetail: (id: string) => void;
}) {
  return (
    <div className="overflow-hidden rounded-sm border bg-card">
      <div className="border-b px-4 py-3">
        <h2 className="font-semibold text-base">
          Bloqueos registrados
          {exceptions.length > 0 ? ` (${exceptions.length})` : ""}
        </h2>
      </div>
      {loading && (
        <p className="p-6 text-muted-foreground text-sm">Cargando...</p>
      )}
      {!loading && exceptions.length === 0 && (
        <p className="p-6 text-muted-foreground text-sm">
          No hay bloqueos registrados para esta sede.
        </p>
      )}
      {!loading && exceptions.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/30 text-left text-[11px] text-muted-foreground uppercase tracking-wide">
              <tr>
                <th className="px-4 py-2.5">Estado</th>
                <th className="px-4 py-2.5">Fecha(s)</th>
                <th className="px-4 py-2.5">Horario</th>
                <th className="px-4 py-2.5">Motivo</th>
                <th className="px-4 py-2.5">Alcance</th>
                <th className="px-4 py-2.5">Impacto</th>
                <th className="px-4 py-2.5">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {exceptions.map((item) => (
                <tr className="border-b last:border-0" key={item.id}>
                  <td className="px-4 py-2.5">
                    <span className="flex items-center gap-1.5">
                      <span
                        className={cn(
                          "size-2 rounded-full",
                          item.status === "active"
                            ? "bg-emerald-500"
                            : "bg-slate-400"
                        )}
                      />
                      {item.status === "active" ? "Activo" : "Liberado"}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5">
                    {item.startAt.toLocaleDateString("es-PE", {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                    })}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5 tabular-nums">
                    {formatTime(item.startAt)} – {formatTime(item.endAt)}
                  </td>
                  <td className="px-4 py-2.5">
                    <span className="block">{item.reason}</span>
                    <span className="text-[11px] text-muted-foreground">
                      {EXCEPTION_TYPE_LABELS[item.exceptionType] ??
                        item.exceptionType}
                    </span>
                  </td>
                  <td className="px-4 py-2.5">
                    {item.practitionerName ?? "Todos los profesionales"}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-muted-foreground">
                    {item.blockedSlots} cupos · {item.affectedAppointments}{" "}
                    citas
                  </td>
                  <td className="px-4 py-2.5">
                    <Button
                      className="h-7 px-2 text-primary"
                      disabled={!canManage}
                      onClick={() => onDetail(item.id)}
                      size="sm"
                      type="button"
                      variant="ghost"
                    >
                      Ver detalle
                      <ExternalLink className="ml-1.5" size={13} />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
