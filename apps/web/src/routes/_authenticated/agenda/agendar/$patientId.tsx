import { Button, buttonVariants } from "@ibt-his-platform/ui/components/button";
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
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowLeft,
  ArrowRight,
  Ban,
  CalendarCheck2,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  ListPlus,
  Loader2,
  MapPin,
  MessageSquare,
  Search,
  Stethoscope,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { PageHeader } from "@/components/page-header";
import { useMyAccess } from "@/hooks/use-my-access";
import { sexLabel } from "@/lib/clinical-labels";
import { PERMISSIONS } from "@/lib/permissions";

import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import { orpc, queryClient } from "@/utils/orpc";
import {
  addDays,
  ageFromBirthDate,
  capitalizeFirst,
  formatDateLong,
  formatTime,
  MODALITY_LABELS,
  SiteSelect,
  toDateInput,
} from "../-components/agenda-shared";
import { AppointmentHistoryDrawer } from "../-components/appointment-history-drawer";
import {
  DEFAULT_SERIES,
  type SeriesConfig,
  SeriesField,
  type VisitType,
  VisitTypeField,
} from "../-components/booking-extras";

/**
 * Contexto opcional que llega desde un cupo del calendario de `/appointments`.
 * Precarga sede, servicio, especialidad, modalidad, profesional, fecha y hora.
 */
const prefillSearchSchema = z.object({
  date: z.string().optional(),
  modality: z.string().optional(),
  practitionerId: z.string().optional(),
  serviceUnitId: z.string().optional(),
  siteId: z.string().optional(),
  slotId: z.string().optional(),
  specialtyCode: z.string().optional(),
});

export const Route = createFileRoute(
  "/_authenticated/agenda/agendar/$patientId"
)({
  beforeLoad: routeAccessBeforeLoad("/agenda/agendar"),
  component: AssignAppointmentPage,
  validateSearch: prefillSearchSchema,
});

const WEEK_HEADERS = ["Lu", "Ma", "Mi", "Ju", "Vi", "Sá", "Do"];
const DAY_STRIP_LENGTH = 5;

function startOfMonth(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

function endOfMonth(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth() + 1, 0, 23, 59, 59, 999);
}

/** Celdas del mes alineadas a semana de lunes a domingo. */
const VISIBLE_WEEKS = 3;

function mondayOf(date: Date): Date {
  const start = new Date(date);
  start.setHours(0, 0, 0, 0);
  return addDays(start, -((start.getDay() + 6) % 7));
}

/**
 * Ventana compacta de 3 semanas en vez del mes completo: la agenda se elige
 * entre los proximos dias, no navegando una rejilla de seis filas.
 */
function calendarWindow(month: Date, selected: Date): Date[] {
  const monthStart = startOfMonth(month);
  const anchor =
    selected.getFullYear() === month.getFullYear() &&
    selected.getMonth() === month.getMonth()
      ? selected
      : monthStart;
  const start = mondayOf(anchor);
  return Array.from({ length: VISIBLE_WEEKS * 7 }, (_, index) =>
    addDays(start, index)
  );
}

function AssignAppointmentPage() {
  const { patientId } = Route.useParams();
  const navigate = useNavigate();
  const { hasPermission } = useMyAccess();
  const canBook = hasPermission(PERMISSIONS.PATIENTS_WRITE);

  // Los filtros se completan en orden: cada paso acota el siguiente.
  // Precarga del cupo elegido en el calendario de `/appointments`.
  const prefill = Route.useSearch();
  const [siteId, setSiteId] = useState(prefill.siteId ?? "");
  const [serviceUnitId, setServiceUnitId] = useState(
    prefill.serviceUnitId ?? ""
  );
  const [specialtyCode, setSpecialtyCode] = useState(
    prefill.specialtyCode ?? ""
  );
  const [modality, setModality] = useState(prefill.modality ?? "");
  const [anyPractitioner, setAnyPractitioner] = useState(
    !prefill.practitionerId
  );
  const [practitionerId, setPractitionerId] = useState(
    prefill.practitionerId ?? ""
  );
  const [practitionerSearch, setPractitionerSearch] = useState("");
  const [notesOpen, setNotesOpen] = useState(false);

  const prefillDate = prefill.date
    ? new Date(`${prefill.date}T12:00:00`)
    : null;
  const [month, setMonth] = useState(() =>
    startOfMonth(prefillDate ?? new Date())
  );
  const [selectedDate, setSelectedDate] = useState(() =>
    toDateInput(prefillDate ?? new Date())
  );
  const [selectedSlotId, setSelectedSlotId] = useState(prefill.slotId ?? "");
  const [reason, setReason] = useState("");
  const [visitType, setVisitType] = useState<VisitType>("first_time");
  const [series, setSeries] = useState<SeriesConfig>(DEFAULT_SERIES);

  /**
   * Reservar una serie es otra operacion: crea N citas enlazadas en una
   * transaccion. Se mantiene aparte de `bookMutation` para que el camino
   * normal —una cita— siga siendo el simple.
   */
  const seriesMutation = useMutation({
    ...orpc.scheduling.bookSeries.mutationOptions(),
    onError: (error: Error) => {
      toast.error(error.message || "No fue posible reservar la serie.");
    },
    onSuccess: (result) => {
      toast.success(
        `Serie reservada: ${result.booked} citas. ${result.summary}`
      );
      queryClient.invalidateQueries({
        queryKey: orpc.scheduling.dayAvailability.key({ type: "query" }),
      });
      navigate({
        to: "/agenda/confirmacion/$appointmentId",
        params: { appointmentId: result.appointmentIds[0] ?? "" },
      });
    },
  });

  /**
   * Sin cupo, el paciente colgaba y la peticion se perdia. Anotarlo aqui es lo
   * que convierte una llamada sin resultado en demanda medible y en alguien a
   * quien llamar cuando se libere un hueco.
   */
  const waitlistMutation = useMutation({
    ...orpc.waitlist.add.mutationOptions(),
    onError: (error: Error) => {
      toast.error(error.message || "No se pudo anotar en la lista de espera");
    },
    onSuccess: () => {
      toast.success("Paciente anotado en la lista de espera");
    },
  });
  const [notes, setNotes] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const resetSelection = () => setSelectedSlotId("");

  const { data: patient } = useQuery(
    orpc.patients.get.queryOptions({ input: { id: patientId } })
  );

  const { data: specialties } = useQuery(
    orpc.scheduling.listSpecialties.queryOptions({ input: {} })
  );

  const { data: serviceUnitsData } = useQuery({
    ...orpc.facilities.listServiceUnits.queryOptions({
      input: { limit: 50, offset: 0, siteId: siteId || undefined },
    }),
    enabled: Boolean(siteId),
  });

  const monthRange = useMemo(
    () => ({ from: startOfMonth(month), to: endOfMonth(month) }),
    [month]
  );

  const filters = {
    serviceUnitId: serviceUnitId || undefined,
    specialtyCode: specialtyCode || undefined,
    modality: (modality || undefined) as
      | "presencial"
      | "telemedicina"
      | "domiciliaria"
      | undefined,
    practitionerId: anyPractitioner ? undefined : practitionerId || undefined,
  };

  // Cupos libres por día del mes: alimenta la tira de días y el calendario.
  const { data: calendar } = useQuery({
    ...orpc.scheduling.availabilityCalendar.queryOptions({
      input: {
        siteId,
        ...filters,
        fromDate: monthRange.from,
        toDate: monthRange.to,
      },
    }),
    enabled: Boolean(siteId),
  });

  const countByDate = useMemo(
    () =>
      new Map(
        (calendar?.days ?? []).map((day) => [day.date, day.availableSlots])
      ),
    [calendar]
  );

  const { data: practitionersData } = useQuery({
    ...orpc.scheduling.listAvailablePractitioners.queryOptions({
      input: {
        siteId,
        serviceUnitId: serviceUnitId || undefined,
        specialtyCode: specialtyCode || undefined,
        modality: filters.modality,
        fromDate: monthRange.from,
        toDate: monthRange.to,
      },
    }),
    enabled: Boolean(siteId),
  });

  const practitioners = (practitionersData?.practitioners ?? []).filter(
    (item) =>
      !practitionerSearch ||
      (item.practitionerName ?? "")
        .toLowerCase()
        .includes(practitionerSearch.toLowerCase())
  );

  const dayStart = useMemo(
    () => new Date(`${selectedDate}T00:00:00`),
    [selectedDate]
  );

  // Rejilla completa del día: incluye los cupos ya ocupados o vencidos.
  const { data: dayData, isFetching: slotsLoading } = useQuery({
    ...orpc.scheduling.dayAvailability.queryOptions({
      input: { siteId, date: dayStart, ...filters },
    }),
    enabled: Boolean(siteId) && !Number.isNaN(dayStart.getTime()),
  });

  const slots = dayData?.slots ?? [];
  const selectedSlot = slots.find((slot) => slot.id === selectedSlotId) ?? null;

  const needsBookingPractitioner = Boolean(
    selectedSlot &&
      (selectedSlot.requiresPractitionerSelection ||
        specialtyCode === "MEDFAM" ||
        !selectedSlot.practitionerId)
  );

  const dayStrip = useMemo(() => {
    const base = new Date(`${selectedDate}T00:00:00`);
    const start = Number.isNaN(base.getTime()) ? new Date() : base;
    return Array.from({ length: DAY_STRIP_LENGTH }, (_, index) =>
      addDays(start, index - 2)
    );
  }, [selectedDate]);

  const bookMutation = useMutation({
    ...orpc.scheduling.bookSlot.mutationOptions(),
    onSuccess: (result) => {
      for (const key of [
        orpc.scheduling.searchAvailability.key({ type: "query" }),
        orpc.scheduling.availabilityCalendar.key({ type: "query" }),
        orpc.scheduling.dayAvailability.key({ type: "query" }),
        orpc.scheduling.listSlots.key({ type: "query" }),
        orpc.appointments.list.key({ type: "query" }),
      ]) {
        queryClient.invalidateQueries({ queryKey: key });
      }
      setConfirmOpen(false);
      navigate({
        to: "/agenda/confirmacion/$appointmentId",
        params: { appointmentId: result.appointmentId },
      });
    },
    onError: (error) => {
      toast.error(error.message || "No fue posible agendar la cita.");
      setConfirmOpen(false);
    },
  });

  const patientName = patient
    ? [
        patient.firstName,
        patient.middleName,
        patient.lastName1,
        patient.lastName2,
      ]
        .filter(Boolean)
        .join(" ")
    : "";

  const serviceUnitName =
    serviceUnitsData?.serviceUnits.find((unit) => unit.id === serviceUnitId)
      ?.name ?? null;
  const specialtyName =
    (specialties ?? []).find((item) => item.code === specialtyCode)?.name ??
    null;
  const practitionerName = anyPractitioner
    ? "Cualquier profesional disponible"
    : (practitioners.find((item) => item.practitionerId === practitionerId)
        ?.practitionerName ?? "Profesional");

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <PageHeader
        actions={
          <Button
            disabled={!patient}
            onClick={() => setHistoryOpen(true)}
            size="sm"
            type="button"
            variant="outline"
          >
            <CalendarClock className="mr-1.5" size={14} />
            Historial de citas
          </Button>
        }
        breadcrumbs={[
          { label: "Maestro de Agenda" },
          { label: "Admisión", to: "/agenda/agendar" },
          { label: "Seleccionar disponibilidad" },
        ]}
        description="Paso 2 de 3 · Define el servicio y selecciona un horario"
        icon={CalendarCheck2}
        title="Seleccionar disponibilidad"
      />

      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b bg-card px-4 py-2.5">
        <Link
          className={buttonVariants({ size: "sm", variant: "outline" })}
          to="/agenda/agendar"
        >
          <ArrowLeft className="mr-1.5" size={14} />
          Volver
        </Link>
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 font-semibold text-primary text-sm">
          {patient
            ? `${patient.firstName.at(0) ?? ""}${patient.lastName1.at(0) ?? ""}`.toUpperCase()
            : "…"}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-sm">
            {patientName || "Cargando paciente..."}
          </p>
          {patient && (
            <p className="text-muted-foreground text-xs">
              {patient.primaryDocumentType} {patient.primaryDocumentNumber} ·{" "}
              {ageFromBirthDate(patient.birthDate)} años ·{" "}
              {sexLabel(patient.sexAtBirth)}
            </p>
          )}
        </div>
        <Link
          className={buttonVariants({ size: "sm", variant: "outline" })}
          params={{ patientId }}
          to="/patients/$patientId"
        >
          <Eye className="mr-1.5" size={14} />
          Ver ficha
        </Link>
      </div>

      <div className="grid min-h-0 flex-1 gap-3 p-3 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
        <section className="flex min-h-0 flex-col overflow-hidden rounded-sm border bg-card">
          <header className="shrink-0 border-b px-4 py-3">
            <h2 className="font-semibold text-sm">Datos de la cita</h2>
            <p className="text-muted-foreground text-xs">
              Selecciona los datos en orden para consultar disponibilidad.
            </p>
          </header>

          <div className="min-h-0 flex-1 space-y-3 overflow-auto px-4 py-3">
            <StepField label="Sede" required step={1}>
              <SiteSelect
                onChange={(value) => {
                  setSiteId(value);
                  setServiceUnitId("");
                  setPractitionerId("");
                  resetSelection();
                }}
                value={siteId}
              />
            </StepField>

            <StepField label="Servicio para la cita" required step={2}>
              <Select
                disabled={!siteId}
                onValueChange={(value) => {
                  setServiceUnitId(String(value));
                  setPractitionerId("");
                  resetSelection();
                }}
                value={serviceUnitId}
              >
                <SelectTrigger id="booking-service-unit">
                  <SelectValue placeholder="Seleccionar servicio...">
                    {(value) =>
                      serviceUnitsData?.serviceUnits.find(
                        (unit) => unit.id === value
                      )?.name ?? "Seleccionar servicio..."
                    }
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {(serviceUnitsData?.serviceUnits ?? []).map((unit) => (
                    <SelectItem key={unit.id} value={unit.id}>
                      {unit.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </StepField>

            <StepField label="Especialidad" required step={3}>
              <Select
                disabled={!serviceUnitId}
                onValueChange={(value) => {
                  setSpecialtyCode(String(value));
                  setPractitionerId("");
                  resetSelection();
                }}
                value={specialtyCode}
              >
                <SelectTrigger id="booking-specialty">
                  <SelectValue placeholder="Seleccionar especialidad...">
                    {(value) =>
                      (specialties ?? []).find((item) => item.code === value)
                        ?.name ?? "Seleccionar especialidad..."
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
            </StepField>

            <StepField label="Modalidad" required step={4}>
              <Select
                disabled={!specialtyCode}
                onValueChange={(value) => {
                  setModality(String(value));
                  resetSelection();
                }}
                value={modality}
              >
                <SelectTrigger id="booking-modality">
                  <SelectValue placeholder="Seleccionar modalidad...">
                    {(value) =>
                      MODALITY_LABELS[String(value)] ??
                      "Seleccionar modalidad..."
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
            </StepField>

            <div className="space-y-2">
              <p className="font-medium text-sm">
                <span className="text-muted-foreground">5.</span> Profesional
              </p>

              <button
                className={cn(
                  "flex w-full items-start gap-2.5 rounded-sm border p-3 text-left transition-colors",
                  anyPractitioner
                    ? "border-primary bg-primary/5"
                    : "border-border hover:border-primary/50"
                )}
                onClick={() => {
                  setAnyPractitioner(true);
                  setPractitionerId("");
                  resetSelection();
                }}
                type="button"
              >
                <RadioDot checked={anyPractitioner} />
                <span className="min-w-0">
                  <span className="block font-medium text-xs">
                    Cualquier profesional disponible
                  </span>
                  <span className="block text-[11px] text-muted-foreground">
                    Mostraremos todos los horarios compatibles
                  </span>
                </span>
              </button>

              <button
                className={cn(
                  "flex w-full items-start gap-2.5 rounded-sm border p-3 text-left transition-colors",
                  anyPractitioner
                    ? "border-border hover:border-primary/50"
                    : "border-primary bg-primary/5"
                )}
                onClick={() => {
                  setAnyPractitioner(false);
                  resetSelection();
                }}
                type="button"
              >
                <RadioDot checked={!anyPractitioner} />
                <span className="font-medium text-xs">
                  Elegir un profesional específico
                </span>
              </button>

              {!anyPractitioner && (
                <div className="space-y-1.5">
                  <div className="relative">
                    <Search
                      className="absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground"
                      size={13}
                    />
                    <Input
                      className="pl-7"
                      disabled={!siteId}
                      id="practitioner-filter"
                      onChange={(event) =>
                        setPractitionerSearch(event.target.value)
                      }
                      placeholder="Buscar profesional"
                      value={practitionerSearch}
                    />
                  </div>
                  <div className="max-h-44 space-y-1 overflow-auto">
                    {practitioners.map((item) => (
                      <button
                        className={cn(
                          "flex w-full items-center gap-2.5 rounded-sm border p-2 text-left transition-colors",
                          practitionerId === item.practitionerId
                            ? "border-primary bg-primary/5"
                            : "border-border hover:border-primary/50"
                        )}
                        key={item.practitionerId}
                        onClick={() => {
                          setPractitionerId(item.practitionerId);
                          resetSelection();
                        }}
                        type="button"
                      >
                        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted font-semibold text-[10px]">
                          {(item.practitionerName ?? "?")
                            .split(" ")
                            .slice(0, 2)
                            .map((part) => part.at(0)?.toUpperCase() ?? "")
                            .join("")}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium text-xs">
                            {item.practitionerName ?? "—"}
                          </span>
                          <span className="block truncate text-[11px] text-muted-foreground">
                            {item.specialtyName ?? "Sin especialidad"}
                          </span>
                        </span>
                        <span className="shrink-0 text-[11px] text-muted-foreground">
                          {item.availableSlots} cupos
                        </span>
                      </button>
                    ))}
                    {siteId && practitioners.length === 0 && (
                      <p className="rounded-sm border border-dashed p-3 text-center text-muted-foreground text-xs">
                        No hay profesionales con cupos para estos filtros.
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Observaciones: colapsable al pie, se despliega hacia abajo. */}
          <div className="shrink-0 border-t">
            <button
              aria-expanded={notesOpen}
              className="flex w-full items-center gap-2 px-4 py-3 text-left transition-colors hover:bg-accent"
              onClick={() => setNotesOpen((open) => !open)}
              type="button"
            >
              <MessageSquare className="text-muted-foreground" size={15} />
              <span className="flex-1 font-medium text-sm">
                Observaciones de la cita
              </span>
              {reason.trim() && (
                <span className="rounded-sm bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">
                  Motivo listo
                </span>
              )}
              <ChevronDown
                className={cn(
                  "text-muted-foreground transition-transform",
                  notesOpen && "rotate-180"
                )}
                size={16}
              />
            </button>
            {notesOpen && (
              <div className="space-y-2 border-t px-4 py-3">
                <div className="space-y-1">
                  <Label htmlFor="booking-reason">
                    Motivo de consulta <span className="text-red-600">*</span>
                  </Label>
                  <Input
                    id="booking-reason"
                    onChange={(event) => setReason(event.target.value)}
                    placeholder="Ej. Control de hipertensión"
                    value={reason}
                  />
                </div>
                <VisitTypeField
                  onChange={setVisitType}
                  patientId={patientId}
                  specialtyCode={specialtyCode}
                  value={visitType}
                />
                <div className="space-y-1">
                  <Label htmlFor="booking-notes">Notas (opcional)</Label>
                  <Textarea
                    id="booking-notes"
                    onChange={(event) => setNotes(event.target.value)}
                    placeholder="Información adicional para el profesional..."
                    rows={2}
                    value={notes}
                  />
                </div>
                <SeriesField
                  onChange={setSeries}
                  patientId={patientId}
                  reason={reason}
                  siteId={siteId}
                  slotId={selectedSlotId}
                  value={series}
                />
              </div>
            )}
          </div>
        </section>

        <section className="flex min-h-0 flex-col overflow-hidden rounded-sm border bg-card">
          <header className="flex shrink-0 items-start justify-between gap-3 border-b px-4 py-3">
            <div className="min-w-0">
              <h2 className="font-semibold text-sm">
                <span className="text-muted-foreground">6.</span> Fecha y hora
              </h2>
              <p className="truncate text-muted-foreground text-xs">
                {[practitionerName, serviceUnitName, specialtyName]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            <Button
              onClick={() => {
                const today = new Date();
                setMonth(startOfMonth(today));
                setSelectedDate(toDateInput(today));
                resetSelection();
              }}
              size="sm"
              type="button"
              variant="outline"
            >
              Hoy
            </Button>
          </header>

          <div className="min-h-0 flex-1 space-y-3 overflow-auto px-4 py-3">
            {!siteId && (
              <p className="rounded-sm border border-dashed px-4 py-12 text-center text-muted-foreground text-sm">
                Seleccione la sede y el servicio para consultar la
                disponibilidad.
              </p>
            )}

            {siteId && (
              <>
                <div className="grid grid-cols-5 gap-2">
                  {dayStrip.map((day) => {
                    const key = toDateInput(day);
                    const cupos = countByDate.get(key) ?? 0;
                    const active = key === selectedDate;
                    return (
                      <button
                        className={cn(
                          "rounded-sm border px-2 py-2 text-center transition-colors",
                          active
                            ? "border-primary bg-primary/5"
                            : "border-border hover:border-primary/50",
                          cupos === 0 && !active && "opacity-60"
                        )}
                        key={key}
                        onClick={() => {
                          setSelectedDate(key);
                          resetSelection();
                          if (day.getMonth() !== month.getMonth()) {
                            setMonth(startOfMonth(day));
                          }
                        }}
                        type="button"
                      >
                        <span className="block text-[10px] text-muted-foreground uppercase">
                          {day.toLocaleDateString("es-CO", {
                            weekday: "short",
                          })}
                        </span>
                        <span
                          className={cn(
                            "block font-semibold text-xl leading-tight",
                            active && "text-primary"
                          )}
                        >
                          {day.getDate()}
                        </span>
                        <span
                          className={cn(
                            "block text-[10px]",
                            cupos > 0
                              ? "text-muted-foreground"
                              : "text-muted-foreground/70"
                          )}
                        >
                          {cupos > 0 ? `${cupos} cupos` : "Sin cupos"}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="rounded-sm border p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <Button
                      onClick={() =>
                        setMonth(
                          new Date(month.getFullYear(), month.getMonth() - 1, 1)
                        )
                      }
                      size="icon-xs"
                      type="button"
                      variant="outline"
                    >
                      <ChevronLeft size={14} />
                    </Button>
                    <span className="font-medium text-sm">
                      {capitalizeFirst(
                        month.toLocaleDateString("es-CO", {
                          month: "long",
                          year: "numeric",
                        })
                      )}
                    </span>
                    <Button
                      onClick={() =>
                        setMonth(
                          new Date(month.getFullYear(), month.getMonth() + 1, 1)
                        )
                      }
                      size="icon-xs"
                      type="button"
                      variant="outline"
                    >
                      <ChevronRight size={14} />
                    </Button>
                  </div>
                  <div className="grid grid-cols-7 gap-1 text-center">
                    {WEEK_HEADERS.map((header) => (
                      <span
                        className="py-1 font-medium text-[11px] text-muted-foreground"
                        key={header}
                      >
                        {header}
                      </span>
                    ))}
                    {calendarWindow(month, dayStart).map((day) => {
                      const key = toDateInput(day);
                      const cupos = countByDate.get(key) ?? 0;
                      const inMonth = day.getMonth() === month.getMonth();
                      const active = key === selectedDate;
                      return (
                        <button
                          className={cn(
                            "relative flex h-8 items-center justify-center rounded-sm text-xs transition-colors",
                            inMonth
                              ? "text-foreground"
                              : "text-muted-foreground/40",
                            active
                              ? "bg-primary font-semibold text-primary-foreground"
                              : "hover:bg-accent",
                            cupos === 0 && !active && "text-muted-foreground/50"
                          )}
                          key={key}
                          onClick={() => {
                            setSelectedDate(key);
                            resetSelection();
                            // Al tocar un dia de otro mes, el calendario lo sigue.
                            if (!inMonth) {
                              setMonth(startOfMonth(day));
                            }
                          }}
                          type="button"
                        >
                          {day.getDate()}
                          {cupos === 0 && !active && (
                            <Ban
                              className="absolute right-0.5 bottom-0.5 text-muted-foreground/40"
                              size={9}
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold text-sm">
                      Horarios disponibles
                    </p>
                    <p className="text-muted-foreground text-xs">
                      {formatDateLong(dayStart)}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-4 text-xs">
                    <LegendItem label="Disponible" variant="available" />
                    <LegendItem label="Seleccionado" variant="selected" />
                    <LegendItem label="No disponible" variant="unavailable" />
                  </div>

                  {slotsLoading && (
                    <p className="text-muted-foreground text-xs">
                      Buscando cupos...
                    </p>
                  )}
                  {!slotsLoading && slots.length === 0 && (
                    <div className="space-y-3 rounded-sm border border-dashed px-4 py-6 text-center">
                      <p className="text-muted-foreground text-xs">
                        No hay agenda publicada este día con los filtros
                        seleccionados.
                      </p>
                      {/*
                        Aquí es donde se perdía la demanda: sin cupo, el
                        paciente colgaba y no quedaba rastro de que lo pidió.
                      */}
                      <Button
                        disabled={waitlistMutation.isPending}
                        onClick={() => {
                          if (!(siteId && reason.trim())) {
                            toast.error(
                              "Indique el motivo de la consulta antes de anotar al paciente en la lista de espera."
                            );
                            return;
                          }
                          waitlistMutation.mutate({
                            modality: "presencial",
                            patientId,
                            priority: "normal",
                            reason: reason.trim(),
                            siteId,
                            ...(specialtyCode ? { specialtyCode } : {}),
                          });
                        }}
                        size="sm"
                        type="button"
                        variant="outline"
                      >
                        <ListPlus className="mr-1.5" size={14} />
                        Anotar en lista de espera
                      </Button>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
                    {slots.map((slot) => {
                      const selected = slot.id === selectedSlotId;
                      return (
                        <button
                          className={cn(
                            "relative rounded-sm border px-2 py-2 text-center transition-colors",
                            slot.bookable
                              ? "border-border bg-background hover:border-primary"
                              : "cursor-not-allowed border-border/60 bg-muted/60 text-muted-foreground",
                            selected &&
                              "border-primary bg-primary text-primary-foreground"
                          )}
                          disabled={!slot.bookable}
                          key={slot.id}
                          onClick={() => setSelectedSlotId(slot.id)}
                          type="button"
                        >
                          <span className="block font-semibold text-sm">
                            {formatTime(slot.startAt)}
                          </span>
                          <span className="block truncate text-[11px] opacity-80">
                            {slot.bookable
                              ? (slot.practitionerName ?? "Área")
                              : "No disponible"}
                          </span>
                          {selected && (
                            <Check
                              className="absolute top-1.5 right-1.5"
                              size={13}
                            />
                          )}
                          {!(slot.bookable || selected) && (
                            <Ban
                              className="absolute top-1.5 right-1.5 opacity-60"
                              size={13}
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </div>
        </section>
      </div>

      <div className="shrink-0 border-t bg-card px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {selectedSlot ? (
            <div className="flex items-center gap-3">
              <span className="flex size-10 items-center justify-center rounded-full bg-primary/10 text-primary">
                <CalendarCheck2 size={18} />
              </span>
              <div>
                <p className="font-semibold text-sm">
                  {capitalizeFirst(formatDateLong(selectedSlot.startAt))} ·{" "}
                  {formatTime(selectedSlot.startAt)}
                </p>
                <p className="text-muted-foreground text-xs">
                  {selectedSlot.practitionerName ?? "Cualquier profesional"} ·{" "}
                  {MODALITY_LABELS[selectedSlot.modality] ??
                    selectedSlot.modality}
                  {serviceUnitName ? ` · ${serviceUnitName}` : ""}
                </p>
              </div>
            </div>
          ) : (
            <p className="text-muted-foreground text-sm">
              Seleccione un horario disponible para continuar.
            </p>
          )}

          <div className="flex items-center gap-4">
            {selectedSlot && (
              <Button
                className="h-auto p-0"
                onClick={resetSelection}
                type="button"
                variant="link"
              >
                Quitar selección
              </Button>
            )}
            <Button
              disabled={!(selectedSlot && canBook)}
              onClick={() => {
                if (!reason.trim()) {
                  setNotesOpen(true);
                  toast.error("Indique el motivo de consulta para continuar.");
                  return;
                }
                setConfirmOpen(true);
              }}
              type="button"
            >
              Continuar
              <ArrowRight className="ml-2" size={16} />
            </Button>
          </div>
        </div>
      </div>

      <ConfirmDialog
        confirmLabel={
          series.enabled
            ? "Confirmar y reservar la serie"
            : "Confirmar y asignar"
        }
        description="Revise los datos antes de reservar el cupo. La cita quedará registrada en el sistema."
        details={
          selectedSlot && (
            <div className="space-y-3">
              <div className="flex items-center gap-3 rounded-sm border bg-card p-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 font-semibold text-primary text-sm">
                  {patient
                    ? `${patient.firstName.at(0) ?? ""}${patient.lastName1.at(0) ?? ""}`.toUpperCase()
                    : "—"}
                </span>
                <div className="min-w-0">
                  <p className="truncate font-semibold text-sm">
                    {patientName}
                  </p>
                  {patient && (
                    <p className="text-[11px] text-muted-foreground">
                      {patient.primaryDocumentType}{" "}
                      {patient.primaryDocumentNumber} ·{" "}
                      {ageFromBirthDate(patient.birthDate)} años ·{" "}
                      {sexLabel(patient.sexAtBirth)}
                    </p>
                  )}
                </div>
              </div>

              <dl className="grid gap-x-4 gap-y-2.5 rounded-sm border bg-muted/30 p-3 sm:grid-cols-2">
                <ReviewRow
                  icon={Clock}
                  label="Fecha y hora"
                  secondary={`${formatTime(selectedSlot.startAt)} – ${formatTime(
                    selectedSlot.endAt
                  )} · ${selectedSlot.durationMinutes} min`}
                  value={formatDateLong(selectedSlot.startAt)}
                />
                <ReviewRow
                  icon={Stethoscope}
                  label="Profesional"
                  secondary={selectedSlot.specialtyName ?? "Sin especialidad"}
                  value={selectedSlot.practitionerName ?? "Por asignar"}
                />
                <ReviewRow
                  icon={MapPin}
                  label="Servicio"
                  secondary={
                    MODALITY_LABELS[selectedSlot.modality] ??
                    selectedSlot.modality
                  }
                  value={
                    selectedSlot.serviceUnitName ??
                    serviceUnitName ??
                    "Sin consultorio"
                  }
                />
                <ReviewRow
                  icon={CalendarCheck2}
                  label="Motivo"
                  secondary={notes.trim() || undefined}
                  value={reason.trim()}
                />
              </dl>
            </div>
          )
        }
        loading={bookMutation.isPending || seriesMutation.isPending}
        onConfirm={() => {
          if (!selectedSlot) {
            return;
          }
          if (needsBookingPractitioner && !practitionerId) {
            toast.error(
              "Seleccione el profesional que atenderá antes de confirmar."
            );
            return;
          }
          if (series.enabled) {
            seriesMutation.mutate({
              cadence: series.cadence,
              firstSlotId: selectedSlot.id,
              notes: notes.trim() || null,
              occurrences: series.occurrences,
              patientId,
              reason: reason.trim(),
              siteId,
              ...(needsBookingPractitioner
                ? { practitionerId }
                : {}),
            });
            return;
          }
          bookMutation.mutate({
            slotId: selectedSlot.id,
            patientId,
            reason: reason.trim(),
            notes: notes.trim() || null,
            visitType,
            ...(needsBookingPractitioner ? { practitionerId } : {}),
          });
        }}
        onOpenChange={setConfirmOpen}
        open={confirmOpen}
        title="Confirmar asignación de cita"
      />

      <AppointmentHistoryDrawer
        onClose={() => setHistoryOpen(false)}
        open={historyOpen}
        patientId={patientId}
        patientName={patientName}
      />

      {bookMutation.isPending && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-background/60">
          <Loader2 className="animate-spin text-primary" size={28} />
        </div>
      )}
    </div>
  );
}

/** Campo numerado con marca de completado, como en el flujo guiado. */
/** Campo numerado: la numeracion guia el orden, sin adornos de estado. */
function StepField({
  step,
  label,
  required = false,
  children,
}: {
  children: React.ReactNode;
  label: string;
  required?: boolean;
  step: number;
}) {
  return (
    <div className="space-y-1">
      <p className="font-medium text-sm">
        <span className="text-muted-foreground">{step}.</span> {label}
        {required && <span className="ml-0.5 text-red-600">*</span>}
      </p>
      {children}
    </div>
  );
}

function RadioDot({ checked }: { checked: boolean }) {
  return (
    <span
      className={cn(
        "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border-2",
        checked ? "border-primary" : "border-muted-foreground/40"
      )}
    >
      {checked && <span className="size-2 rounded-full bg-primary" />}
    </span>
  );
}

function LegendItem({
  label,
  variant,
}: {
  label: string;
  variant: "available" | "selected" | "unavailable";
}) {
  return (
    <span className="flex items-center gap-1.5 text-muted-foreground">
      <span
        className={cn(
          "flex size-4 items-center justify-center rounded-sm border",
          variant === "available" && "border-border bg-background",
          variant === "selected" && "border-primary bg-primary text-white",
          variant === "unavailable" && "border-border/60 bg-muted"
        )}
      >
        {variant === "selected" && <Check size={10} />}
        {variant === "unavailable" && <Ban className="opacity-50" size={10} />}
      </span>
      {label}
    </span>
  );
}

function ReviewRow({
  icon: Icon,
  label,
  value,
  secondary,
}: {
  icon: React.ElementType;
  label: string;
  secondary?: string;
  value: string;
}) {
  return (
    <div className="flex items-start gap-2">
      <Icon className="mt-0.5 shrink-0 text-muted-foreground" size={14} />
      <div className="min-w-0">
        <dt className="text-[10px] text-muted-foreground uppercase tracking-wide">
          {label}
        </dt>
        <dd className="font-medium text-xs">{value}</dd>
        {secondary && (
          <dd className="text-[11px] text-muted-foreground">{secondary}</dd>
        )}
      </div>
    </div>
  );
}
