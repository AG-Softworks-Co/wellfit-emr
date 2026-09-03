/**
 * Wizard de agenda de admisión: Paciente/Tipo → Disponibilidad → Confirmación.
 * Soporta creación nueva y reprogramación (reschedule) de una cita existente,
 * con búsqueda de disponibilidad en vivo (PHI-free) y opción de forzar la
 * reserva si el usuario tiene `appointments.override` (Supervisor de Agenda).
 */
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  CADENCE_LABELS,
  RECURRENCE_CADENCES,
  type RecurrenceCadence,
} from "@wellfit-emr/api/scheduling/recurrence";
import {
  VISIT_TYPE_LABELS,
  type VisitType,
} from "@wellfit-emr/api/scheduling/visit-type";
import { Button } from "@wellfit-emr/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@wellfit-emr/ui/components/dialog";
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
  CalendarCheck2,
  Check,
  Clock,
  ShieldAlert,
  Sparkles,
  UserRound,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { useMyAccess } from "@/hooks/use-my-access";
import { PERMISSIONS } from "@/lib/permissions";
import { orpc, queryClient } from "@/utils/orpc";
import type { AppointmentRecord } from "./status-meta";
import { statusMeta } from "./status-meta";

interface AvailabilitySlot {
  available: boolean;
  endMinute: number;
  modality: string;
  practitionerId: string;
  practitionerName: string;
  serviceUnitId: string | null;
  specialtyName: string | null;
  startMinute: number;
}

interface AvailabilityDay {
  date: string;
  slots: AvailabilitySlot[];
  weekday: number;
}

interface AvailabilityResponse {
  days: AvailabilityDay[];
  durationMinutes: number;
}

type VisitTypeValue = VisitType;

interface SeriesPreviewOccurrence {
  available: boolean;
  issues: Array<{ code: string; message: string }>;
  scheduledAt: string | Date;
  seriesIndex: number;
}

interface SeriesPreview {
  durationMinutes: number;
  matched: number;
  occurrences: SeriesPreviewOccurrence[];
  summary: string;
  unmatched: number;
}

// Etiquetas de una sola fuente: los módulos puros del servidor.
const CADENCE_OPTIONS: Array<{ label: string; value: RecurrenceCadence }> =
  RECURRENCE_CADENCES.map((value) => ({ label: CADENCE_LABELS[value], value }));

const VISIT_TYPE_OPTIONS: Array<{ label: string; value: VisitTypeValue }> = (
  Object.keys(VISIT_TYPE_LABELS) as VisitTypeValue[]
).map((value) => ({ label: VISIT_TYPE_LABELS[value], value }));

export interface WizardDefaults {
  date?: Date;
  /** Abrir con el override premarcado (flujo de sobrecupo desde el drawer). */
  override?: boolean;
  patientId?: string;
  practitionerId?: string | null;
  siteId?: string;
  timeMinute?: number;
}

interface AppointmentWizardProps {
  appointment?: AppointmentRecord | null;
  defaults?: WizardDefaults;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}

const STEP_LABELS = ["Paciente", "Disponibilidad", "Confirmar"];

function formatMinute(minute: number): string {
  const hours = Math.floor(minute / 60) % 24;
  const minutes = minute % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function toDateInput(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function parseDateInput(value: string): Date {
  const [year, month, day] = value
    .split("-")
    .map((part) => Number.parseInt(part, 10));
  if (!(year && month && day)) {
    return new Date();
  }
  return new Date(year, month - 1, day);
}

function describeConflict(error: unknown, fallback: string): string {
  const issues = (error as { data?: { issues?: Array<{ message: string }> } })
    .data?.issues;
  if (issues?.length) {
    return issues.map((issue) => issue.message).join(" · ");
  }
  return error instanceof Error ? error.message : fallback;
}

export function AppointmentWizard({
  appointment,
  defaults,
  onOpenChange,
  open,
}: AppointmentWizardProps) {
  const isReschedule = Boolean(appointment);
  const { hasPermission } = useMyAccess();
  const canOverride = hasPermission(PERMISSIONS.APPOINTMENTS_OVERRIDE);

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [patientId, setPatientId] = useState("");
  const [typeId, setTypeId] = useState("");
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [durationMinutes, setDurationMinutes] = useState(30);
  const [siteId, setSiteId] = useState(defaults?.siteId ?? "");
  const [serviceUnitId, setServiceUnitId] = useState<string | null>(null);
  const [specialtyCode, setSpecialtyCode] = useState<string | null>(null);
  const [modality, setModality] = useState<
    "presencial" | "telemedicina" | "domiciliaria" | null
  >(null);
  const [practitionerId, setPractitionerId] = useState<string>("");
  const [walkIn, setWalkIn] = useState(false);
  const [selectedDate, setSelectedDate] = useState(
    defaults?.date ? new Date(defaults.date) : new Date()
  );
  const [selectedSlot, setSelectedSlot] = useState<AvailabilitySlot | null>(
    null
  );
  const [walkInTime, setWalkInTime] = useState("09:00");
  const [override, setOverride] = useState(false);
  const [overrideReason, setOverrideReason] = useState("");
  const [visitType, setVisitType] = useState<VisitTypeValue | "">("");
  const [visitTypeTouched, setVisitTypeTouched] = useState(false);
  const [seriesMode, setSeriesMode] = useState(false);
  const [cadence, setCadence] = useState<RecurrenceCadence>("weekly");
  const [occurrences, setOccurrences] = useState(3);
  const [seriesTime, setSeriesTime] = useState("10:00");
  const [seriesPreview, setSeriesPreview] = useState<SeriesPreview | null>(
    null
  );
  const [previewKey, setPreviewKey] = useState("");
  const [previewPending, setPreviewPending] = useState(false);
  const [searchPatient, setSearchPatient] = useState("");
  const [searchPractitioner, setSearchPractitioner] = useState("");
  const [searchServiceUnit, setSearchServiceUnit] = useState("");
  const [queryPatient, setQueryPatient] = useState("");

  useEffect(() => {
    if (!open) {
      return;
    }
    // Reset al abrir; en modo reprogramación se precarga desde la cita.
    setStep(1);
    setReason("");
    setNotes("");
    setSelectedSlot(null);
    setOverride(defaults?.override ?? false);
    setOverrideReason("");
    setVisitType(
      (appointment?.visitType as VisitTypeValue | null | undefined) ?? ""
    );
    setVisitTypeTouched(Boolean(appointment?.visitType));
    setSeriesMode(false);
    setCadence("weekly");
    setOccurrences(3);
    setSeriesTime("10:00");
    setSeriesPreview(null);
    setPreviewKey("");
    setWalkIn(defaults?.practitionerId === null);
    setDurationMinutes(30);
    if (appointment) {
      setPatientId(appointment.patientId);
      setTypeId(appointment.typeId ?? "");
      setReason(appointment.reason);
      setNotes(appointment.notes ?? "");
      setDurationMinutes(appointment.durationMinutes);
      setSiteId(appointment.siteId);
      setServiceUnitId(appointment.serviceUnitId);
      setPractitionerId(appointment.practitionerId ?? "");
      setSelectedDate(new Date(appointment.scheduledAt));
    } else {
      setPatientId(defaults?.patientId ?? "");
      setPractitionerId(defaults?.practitionerId ?? "");
      setSiteId(defaults?.siteId ?? "");
      setServiceUnitId(null);
      setTypeId("");
      if (defaults?.date) {
        setSelectedDate(new Date(defaults.date));
      }
    }
  }, [appointment, defaults, open]);

  useEffect(() => {
    const timer = setTimeout(() => setQueryPatient(searchPatient), 300);
    return () => clearTimeout(timer);
  }, [searchPatient]);

  const today = useMemo(() => {
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    return now;
  }, []);

  const { data: patientsData, isLoading: patientsLoading } = useQuery(
    orpc.patients.list.queryOptions({
      input: {
        limit: 20,
        offset: 0,
        search: queryPatient || undefined,
        siteId: siteId || undefined,
      },
    })
  );

  const { data: selectedPatient } = useQuery({
    ...orpc.patients.get.queryOptions({ input: { id: patientId } }),
    enabled: Boolean(patientId),
  });

  const { data: typesData } = useQuery(
    orpc.scheduling.types.list.queryOptions({})
  );

  const { data: sitesData } = useQuery(
    orpc.facilities.listSites.queryOptions({ input: { limit: 100, offset: 0 } })
  );

  const { data: serviceUnitsData } = useQuery(
    orpc.facilities.listServiceUnits.queryOptions({
      input: {
        limit: 20,
        offset: 0,
        search: searchServiceUnit || undefined,
      },
    })
  );

  const practitionersQuery = useQuery(
    orpc.facilities.listPractitioners.queryOptions({
      input: {
        limit: 20,
        offset: 0,
        search: searchPractitioner || undefined,
      },
    })
  );
  const practitionersData = practitionersQuery.data;

  const { data: filtersData } = useQuery({
    ...orpc.scheduling.availability.filters.queryOptions({
      input: { siteId: siteId || "none" },
    }),
    enabled: Boolean(siteId && !walkIn),
  });

  const availabilityQuery = useQuery({
    ...orpc.scheduling.availability.search.queryOptions({
      input: {
        durationMinutes,
        excludeAppointmentId: isReschedule
          ? (appointment?.id ?? undefined)
          : undefined,
        fromDate: selectedDate,
        modality: modality ?? undefined,
        practitionerId: practitionerId || undefined,
        serviceUnitId: serviceUnitId ?? undefined,
        siteId: siteId || "none",
        specialtyCode: specialtyCode ?? undefined,
        toDate: selectedDate,
        typeId: typeId || undefined,
      },
    }),
    enabled: Boolean(siteId && !walkIn && step >= 2),
  });

  const availability = availabilityQuery.data as
    | AvailabilityResponse
    | undefined;

  const { data: historyData } = useQuery({
    ...orpc.appointments.list.queryOptions({
      input: {
        limit: 5,
        offset: 0,
        patientId: patientId || "none",
      },
    }),
    enabled: Boolean(patientId),
  });

  // Sugerencia de primera vez / control desde el historial de 12 meses. Solo
  // para citas nuevas: en reprogramación el tipo ya viene de la cita.
  const { data: visitTypeSuggestion } = useQuery({
    ...orpc.scheduling.suggestVisitType.queryOptions({
      input: {
        patientId: patientId || "none",
        practitionerId: practitionerId || undefined,
        siteId: siteId || undefined,
        specialtyCode: specialtyCode ?? undefined,
      },
    }),
    enabled: Boolean(
      open &&
        !isReschedule &&
        patientId &&
        siteId &&
        (specialtyCode || practitionerId)
    ),
  });

  useEffect(() => {
    if (visitTypeSuggestion && !visitTypeTouched) {
      setVisitType(visitTypeSuggestion.visitType);
    }
  }, [visitTypeSuggestion, visitTypeTouched]);

  function seriesStartDate(): Date {
    const [hours, minutes] = seriesTime
      .split(":")
      .map((part) => Number.parseInt(part, 10));
    const date = new Date(selectedDate);
    date.setHours(hours ?? 10, minutes ?? 0, 0, 0);
    return date;
  }

  function seriesParamsKey(): string {
    return JSON.stringify([
      patientId,
      siteId,
      practitionerId,
      typeId,
      durationMinutes,
      seriesStartDate().toISOString(),
      cadence,
      occurrences,
    ]);
  }

  const seriesPreviewFresh =
    seriesPreview !== null && previewKey === seriesParamsKey();

  async function runSeriesPreview() {
    setPreviewPending(true);
    try {
      const data = (await queryClient.fetchQuery(
        orpc.scheduling.previewSeries.queryOptions({
          input: {
            cadence,
            durationMinutes,
            occurrences,
            patientId,
            practitionerId,
            siteId,
            startAt: seriesStartDate(),
            typeId: typeId || undefined,
          },
        })
      )) as SeriesPreview;
      setSeriesPreview(data);
      setPreviewKey(seriesParamsKey());
    } catch (error) {
      setSeriesPreview(null);
      setPreviewKey("");
      toast.error(describeConflict(error, "No se pudo previsualizar la serie"));
    } finally {
      setPreviewPending(false);
    }
  }

  // Agrupa los cupos del día por profesional (útil con "Cualquier profesional").
  const slotsByPractitioner = useMemo(() => {
    const grouped = new Map<
      string,
      { name: string; slots: AvailabilitySlot[] }
    >();
    const day = availability?.days[0];
    if (!day) {
      return grouped;
    }
    for (const slot of day.slots) {
      const group = grouped.get(slot.practitionerId) ?? {
        name: slot.practitionerName,
        slots: [],
      };
      group.slots.push(slot);
      grouped.set(slot.practitionerId, group);
    }
    return grouped;
  }, [availability]);

  const availableCount = useMemo(
    () =>
      [...slotsByPractitioner.values()].reduce(
        (sum, group) =>
          sum + group.slots.filter((slot) => slot.available).length,
        0
      ),
    [slotsByPractitioner]
  );

  const selectedType = typesData?.find((type) => type.id === typeId);

  function selectType(nextTypeId: string) {
    setTypeId(nextTypeId);
    const type = typesData?.find((item) => item.id === nextTypeId);
    if (type) {
      setDurationMinutes(type.defaultDurationMinutes);
    }
  }

  function canGoNext(): boolean {
    if (step === 1) {
      return Boolean(patientId && siteId && reason.trim().length > 0);
    }
    if (step === 2) {
      if (seriesMode) {
        return Boolean(practitionerId && !walkIn);
      }
      return walkIn || Boolean(selectedSlot);
    }
    return true;
  }

  function scheduledAtDate(): Date {
    if (walkIn) {
      const [hours, minutes] = walkInTime
        .split(":")
        .map((part) => Number.parseInt(part, 10));
      const date = new Date(selectedDate);
      date.setHours(hours ?? 9, minutes ?? 0, 0, 0);
      return date;
    }
    if (selectedSlot) {
      const date = new Date(selectedDate);
      date.setHours(
        Math.floor(selectedSlot.startMinute / 60),
        selectedSlot.startMinute % 60,
        0,
        0
      );
      return date;
    }
    return new Date(selectedDate);
  }

  const createMutation = useMutation({
    ...orpc.appointments.create.mutationOptions(),
    onSuccess: () => {
      toast.success(isReschedule ? "Cita reprogramada" : "Cita agendada");
      queryClient.invalidateQueries({
        queryKey: orpc.appointments.list.key({ type: "query" }),
      });
      onOpenChange(false);
    },
    onError: (error) => {
      toast.error(describeConflict(error, "No se pudo agendar la cita"));
    },
  });

  const updateMutation = useMutation({
    ...orpc.appointments.update.mutationOptions(),
    onSuccess: () => {
      toast.success("Cita reprogramada");
      queryClient.invalidateQueries({
        queryKey: orpc.appointments.list.key({ type: "query" }),
      });
      onOpenChange(false);
    },
    onError: (error) => {
      toast.error(describeConflict(error, "No se pudo reprogramar la cita"));
    },
  });

  const bookSeriesMutation = useMutation({
    ...orpc.appointments.bookSeries.mutationOptions(),
    onSuccess: (data) => {
      toast.success(
        `Serie agendada: ${data.createdCount} de ${data.createdCount + data.failedCount} citas`
      );
      if (data.failedCount > 0) {
        toast.warning(
          `${data.failedCount} fecha${data.failedCount === 1 ? "" : "s"} sin cupo: ${data.failed.map((row) => new Date(row.scheduledAt).toLocaleDateString("es-CO", { day: "numeric", month: "short" })).join(", ")}`
        );
      }
      queryClient.invalidateQueries({
        queryKey: orpc.appointments.list.key({ type: "query" }),
      });
      onOpenChange(false);
    },
    onError: (error) => {
      toast.error(describeConflict(error, "No se pudo agendar la serie"));
    },
  });

  function submit() {
    if (seriesMode && !isReschedule) {
      if (!(seriesPreviewFresh && seriesPreview)) {
        toast.warning("Primero ve la vista previa de la serie.");
        return;
      }
      bookSeriesMutation.mutate({
        cadence,
        durationMinutes,
        notes: notes || null,
        occurrences,
        override: override || undefined,
        overrideReason: override ? overrideReason : undefined,
        patientId,
        practitionerId,
        reason,
        siteId,
        startAt: seriesStartDate(),
        typeId: typeId || null,
        visitType: visitType || null,
      });
      return;
    }

    const scheduledAt = scheduledAtDate();
    const common = {
      durationMinutes,
      notes: notes || null,
      override: override || undefined,
      overrideReason: override ? overrideReason : undefined,
      visitType: visitType || null,
    };

    if (isReschedule && appointment) {
      // TODO(lote-post): enviar appointment.updatedAt como expectedUpdatedAt en esta mutación.
      updateMutation.mutate({
        id: appointment.id,
        ...common,
        practitionerId:
          selectedSlot?.practitionerId ??
          (walkIn ? null : practitionerId || null),
        reason,
        scheduledAt,
        serviceUnitId: selectedSlot?.serviceUnitId ?? serviceUnitId ?? null,
        siteId,
        typeId: typeId || null,
      });
      return;
    }

    createMutation.mutate({
      ...common,
      patientId,
      practitionerId:
        selectedSlot?.practitionerId ??
        (walkIn ? null : practitionerId || null),
      reason,
      scheduledAt,
      serviceUnitId: selectedSlot?.serviceUnitId ?? serviceUnitId ?? null,
      siteId,
      typeId: typeId || null,
    });
  }

  function renderStepIndicator() {
    return (
      <div className="flex items-center gap-2">
        {STEP_LABELS.map((label, index) => {
          const stepNumber = (index + 1) as 1 | 2 | 3;
          const active = step === stepNumber;
          const done = step > stepNumber;
          return (
            <div className="flex items-center gap-2" key={label}>
              <div
                className={`flex size-7 items-center justify-center rounded-full border font-semibold text-xs ${
                  done
                    ? "border-emerald-500 bg-emerald-500 text-white"
                    : active
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-muted-foreground/30 text-muted-foreground"
                }`}
              >
                {done ? <Check size={14} /> : stepNumber}
              </div>
              <span
                className={`font-medium text-xs ${active ? "text-foreground" : "text-muted-foreground"}`}
              >
                {label}
              </span>
              {index < STEP_LABELS.length - 1 && (
                <div className="h-px w-6 bg-muted-foreground/20" />
              )}
            </div>
          );
        })}
      </div>
    );
  }

  function renderStepOne() {
    return (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="wizard-patient">
            Paciente {!isReschedule && "*"}
          </Label>
          <SearchSelect
            disabled={isReschedule}
            emptyMessage="Escribe para buscar pacientes"
            loading={patientsLoading}
            onChange={(value) => setPatientId(value ?? "")}
            onSearchChange={setSearchPatient}
            options={[
              ...(selectedPatient
                ? [
                    {
                      description: selectedPatient.primaryDocumentType
                        ? `${selectedPatient.primaryDocumentType} ${selectedPatient.primaryDocumentNumber}`
                        : "",
                      label: `${selectedPatient.firstName} ${selectedPatient.lastName1}`,
                      value: selectedPatient.id,
                    },
                  ]
                : []),
              ...(patientsData?.patients ?? [])
                .filter((patient) => patient.id !== patientId)
                .map((patient) => ({
                  description: `${patient.primaryDocumentType} ${patient.primaryDocumentNumber}`,
                  label: `${patient.firstName} ${patient.lastName1}`,
                  value: patient.id,
                })),
            ]}
            placeholder="Buscar paciente..."
            required={!isReschedule}
            search={isReschedule ? "" : searchPatient}
            value={patientId}
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="wizard-type">Tipo de cita</Label>
          <SearchSelect
            disabled={isReschedule}
            emptyMessage="Tipos de cita"
            onChange={(value) => selectType(value ?? "")}
            onSearchChange={() => undefined}
            options={
              typesData?.map((type) => ({
                description: `${type.defaultDurationMinutes} min`,
                label: type.name,
                value: type.id,
              })) ?? []
            }
            placeholder="Selecciona el tipo de cita..."
            search=""
            value={typeId}
          />
        </div>

        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="wizard-reason">Motivo de la cita *</Label>
          <Input
            disabled={isReschedule}
            id="wizard-reason"
            onChange={(event) => setReason(event.target.value)}
            placeholder="Ej.: Control de tensión arterial, valoración de rodilla..."
            value={reason}
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="wizard-duration">Duración (minutos)</Label>
          <Input
            disabled={isReschedule || Boolean(selectedType)}
            id="wizard-duration"
            max={480}
            min={5}
            onChange={(event) =>
              setDurationMinutes(Number.parseInt(event.target.value, 10) || 30)
            }
            type="number"
            value={durationMinutes}
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="wizard-notes">Notas (opcional)</Label>
          <Input
            id="wizard-notes"
            onChange={(event) => setNotes(event.target.value)}
            placeholder="Indicaciones para la cita..."
            value={notes}
          />
        </div>

        {!isReschedule && (
          <div className="space-y-1.5">
            <Label>Tipo de consulta</Label>
            <Select
              onValueChange={(value) => {
                setVisitType(value as VisitTypeValue);
                setVisitTypeTouched(true);
              }}
              value={visitType || undefined}
            >
              <SelectTrigger>
                <SelectValue placeholder="Selecciona...">
                  {visitType ? VISIT_TYPE_LABELS[visitType] : undefined}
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
            {visitTypeSuggestion && (
              <p className="text-muted-foreground text-xs">
                Sugerido: {VISIT_TYPE_LABELS[visitTypeSuggestion.visitType]}
                {visitTypeSuggestion.specialtyName
                  ? ` (${visitTypeSuggestion.specialtyName})`
                  : ""}
                {" — "}
                {visitTypeSuggestion.reason}
              </p>
            )}
          </div>
        )}

        {historyData?.appointments && historyData.appointments.length > 0 && (
          <div className="sm:col-span-2">
            <p className="mb-1.5 font-medium text-muted-foreground text-xs">
              Citas recientes del paciente
            </p>
            <div className="space-y-1">
              {historyData.appointments.map((item) => (
                <div
                  className="flex items-center justify-between rounded-sm border bg-muted/30 px-2.5 py-1.5 text-xs"
                  key={item.id}
                >
                  <span className="flex items-center gap-1.5">
                    <Clock className="text-muted-foreground" size={12} />
                    {new Date(item.scheduledAt).toLocaleString("es-CO", {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="max-w-48 truncate text-muted-foreground">
                      {item.reason}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 font-medium ${statusMeta(item.status).chip}`}
                    >
                      {statusMeta(item.status).label}
                    </span>
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  function renderStepTwo() {
    return (
      <div className="space-y-4">
        {!isReschedule && (
          <div className="rounded-sm border p-3.5">
            <label className="flex cursor-pointer items-center gap-2">
              <input
                checked={seriesMode}
                className="size-4 accent-primary"
                disabled={walkIn || !practitionerId}
                onChange={(event) => {
                  setSeriesMode(event.target.checked);
                  setSeriesPreview(null);
                  setPreviewKey("");
                  setSelectedSlot(null);
                }}
                type="checkbox"
              />
              <span className="font-medium text-sm">
                Agendar como serie (controles repetidos)
              </span>
            </label>
            <p className="mt-1 text-muted-foreground text-xs">
              {walkIn || !practitionerId
                ? "La serie necesita un profesional asignado."
                : "Se reservan varias citas con la misma cadencia; cada fecha se valida contra la agenda."}
            </p>

            {seriesMode && (
              <div className="mt-3 space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label>Cadencia</Label>
                    <Select
                      onValueChange={(value) => {
                        setCadence(value as RecurrenceCadence);
                        setSeriesPreview(null);
                      }}
                      value={cadence}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Cadencia">
                          {
                            CADENCE_OPTIONS.find(
                              (option) => option.value === cadence
                            )?.label
                          }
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
                  <div className="space-y-1.5">
                    <Label htmlFor="wizard-occurrences">
                      Ocurrencias (2–12)
                    </Label>
                    <Input
                      id="wizard-occurrences"
                      max={12}
                      min={2}
                      onChange={(event) => {
                        setOccurrences(
                          Math.min(
                            12,
                            Math.max(
                              2,
                              Number.parseInt(event.target.value, 10) || 2
                            )
                          )
                        );
                        setSeriesPreview(null);
                      }}
                      type="number"
                      value={occurrences}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="wizard-series-date">Primera cita</Label>
                    <Input
                      id="wizard-series-date"
                      min={toDateInput(today)}
                      onChange={(event) => {
                        setSelectedDate(parseDateInput(event.target.value));
                        setSeriesPreview(null);
                      }}
                      type="date"
                      value={toDateInput(selectedDate)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="wizard-series-time">Hora</Label>
                    <Input
                      id="wizard-series-time"
                      onChange={(event) => {
                        setSeriesTime(event.target.value);
                        setSeriesPreview(null);
                      }}
                      type="time"
                      value={seriesTime}
                    />
                  </div>
                </div>

                <Button
                  disabled={
                    previewPending || !practitionerId || !siteId || !patientId
                  }
                  onClick={runSeriesPreview}
                  type="button"
                  variant="outline"
                >
                  <CalendarCheck2 size={14} />
                  {previewPending
                    ? "Consultando agenda..."
                    : "Ver vista previa de la serie"}
                </Button>

                {seriesPreview && (
                  <div className="rounded-sm border bg-muted/30 p-3">
                    <p className="mb-2 text-xs">{seriesPreview.summary}</p>
                    <ul className="max-h-44 space-y-1 overflow-y-auto">
                      {seriesPreview.occurrences.map((row) => (
                        <li
                          className="flex items-start justify-between gap-2 text-xs"
                          key={row.seriesIndex}
                        >
                          <span className="font-medium">
                            {row.seriesIndex}.{" "}
                            {new Date(row.scheduledAt).toLocaleDateString(
                              "es-CO",
                              {
                                dateStyle: "medium",
                                timeStyle: "short",
                              }
                            )}
                          </span>
                          <span
                            className={`shrink-0 rounded-full px-2 py-0.5 font-medium ${
                              row.available
                                ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                                : "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                            }`}
                          >
                            {row.available ? "Con cupo" : "Sin cupo"}
                          </span>
                        </li>
                      ))}
                    </ul>
                    {!seriesPreviewFresh && (
                      <p className="mt-2 text-amber-700 text-xs dark:text-amber-300">
                        Cambiaste los datos: vuelve a ver la vista previa antes
                        de confirmar.
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>Sede *</Label>
            <Select
              onValueChange={(value) => setSiteId(String(value))}
              value={siteId}
            >
              <SelectTrigger>
                <SelectValue placeholder="Selecciona la sede">
                  {sitesData?.sites.find((site) => site.id === siteId)?.name}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {sitesData?.sites.map((site) => (
                  <SelectItem key={site.id} value={site.id}>
                    {site.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label>Profesional</Label>
            <div className="flex gap-2">
              <SearchSelect
                clearable
                emptyMessage="Escribe para buscar profesionales"
                loading={practitionersQuery.isLoading}
                onChange={(value) => {
                  setPractitionerId(value ?? "");
                  setSelectedSlot(null);
                }}
                onSearchChange={setSearchPractitioner}
                options={
                  practitionersData?.practitioners.map((practitioner) => ({
                    label: practitioner.fullName,
                    value: practitioner.id,
                  })) ?? []
                }
                placeholder="Cualquier profesional"
                search={searchPractitioner}
                value={practitionerId}
              />
              <Button
                className="shrink-0"
                onClick={() => {
                  setWalkIn(true);
                  setSelectedSlot(null);
                  setSeriesMode(false);
                  setSeriesPreview(null);
                }}
                type="button"
                variant={walkIn ? "secondary" : "outline"}
              >
                <UserRound size={14} />
                Sin profesional
              </Button>
            </div>
          </div>

          {!walkIn && (
            <>
              <div className="space-y-1.5">
                <Label>Especialidad</Label>
                <Select
                  onValueChange={(value) => {
                    const next = String(value);
                    setSpecialtyCode(next === "all" ? null : next);
                    setSelectedSlot(null);
                  }}
                  value={specialtyCode ?? "all"}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Todas">
                      {specialtyCode
                        ? (filtersData?.specialties.find(
                            (specialty) => specialty.code === specialtyCode
                          )?.name ?? specialtyCode)
                        : "Todas"}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todas</SelectItem>
                    {filtersData?.specialties.map((specialty) => (
                      <SelectItem key={specialty.code} value={specialty.code}>
                        {specialty.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label>Modalidad</Label>
                <Select
                  onValueChange={(value) => {
                    const next = String(value);
                    setModality(
                      next === "all"
                        ? null
                        : (next as
                            | "presencial"
                            | "telemedicina"
                            | "domiciliaria")
                    );
                    setSelectedSlot(null);
                  }}
                  value={modality ?? "all"}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Todas">
                      {modality
                        ? modality === "presencial"
                          ? "Presencial"
                          : modality === "telemedicina"
                            ? "Telemedicina"
                            : "Domiciliaria"
                        : "Todas"}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todas</SelectItem>
                    {(filtersData?.modalities ?? []).map((item) => (
                      <SelectItem key={item} value={item}>
                        {item === "presencial"
                          ? "Presencial"
                          : item === "telemedicina"
                            ? "Telemedicina"
                            : "Domiciliaria"}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <Label>Unidad de servicio</Label>
                <SearchSelect
                  clearable
                  emptyMessage="Todas las unidades"
                  loading={false}
                  onChange={(value) => {
                    setServiceUnitId(value ?? null);
                    setSelectedSlot(null);
                  }}
                  onSearchChange={setSearchServiceUnit}
                  options={
                    serviceUnitsData?.serviceUnits.map((unit) => ({
                      label: unit.name,
                      value: unit.id,
                    })) ?? []
                  }
                  placeholder="Cualquier unidad"
                  search={searchServiceUnit}
                  value={serviceUnitId ?? ""}
                />
              </div>
            </>
          )}
        </div>

        {walkIn ? (
          <div className="rounded-sm border bg-muted/30 p-4">
            <p className="mb-2 flex items-center gap-1.5 font-medium text-sm">
              <UserRound size={15} />
              Registro directo (walk-in)
            </p>
            <p className="mb-3 text-muted-foreground text-xs">
              La cita se crea sin profesional asignado; valida que el paciente
              no tenga otra cita cruzada y respeta los cierres de la sede.
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="wizard-walkin-date">Fecha</Label>
                <Input
                  id="wizard-walkin-date"
                  min={toDateInput(today)}
                  onChange={(event) =>
                    setSelectedDate(parseDateInput(event.target.value))
                  }
                  type="date"
                  value={toDateInput(selectedDate)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="wizard-walkin-time">Hora</Label>
                <Input
                  id="wizard-walkin-time"
                  onChange={(event) => setWalkInTime(event.target.value)}
                  type="time"
                  value={walkInTime}
                />
              </div>
            </div>
          </div>
        ) : (
          <div className="rounded-sm border bg-muted/30 p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <p className="flex items-center gap-1.5 font-medium text-sm">
                <Sparkles className="text-primary" size={15} />
                Disponibilidad del día
              </p>
              <div className="flex items-center gap-1.5">
                <Button
                  aria-label="Día anterior"
                  onClick={() => {
                    const prev = new Date(selectedDate);
                    prev.setDate(prev.getDate() - 1);
                    setSelectedDate(prev);
                    setSelectedSlot(null);
                  }}
                  size="icon"
                  type="button"
                  variant="ghost"
                >
                  <ArrowLeft size={15} />
                </Button>
                <Input
                  className="w-40"
                  min={toDateInput(today)}
                  onChange={(event) => {
                    setSelectedDate(parseDateInput(event.target.value));
                    setSelectedSlot(null);
                  }}
                  type="date"
                  value={toDateInput(selectedDate)}
                />
                <Button
                  aria-label="Día siguiente"
                  onClick={() => {
                    const next = new Date(selectedDate);
                    next.setDate(next.getDate() + 1);
                    setSelectedDate(next);
                    setSelectedSlot(null);
                  }}
                  size="icon"
                  type="button"
                  variant="ghost"
                >
                  <ArrowRight size={15} />
                </Button>
              </div>
            </div>

            {availabilityQuery.isLoading ? (
              <p className="py-6 text-center text-muted-foreground text-sm">
                Consultando disponibilidad...
              </p>
            ) : slotsByPractitioner.size === 0 ? (
              <div className="py-6 text-center">
                <CalendarCheck2 className="mx-auto mb-1.5 size-6 text-muted-foreground" />
                <p className="text-sm">
                  Sin disponibilidad para este día con los filtros actuales.
                </p>
                <p className="text-muted-foreground text-xs">
                  {availableCount > 0
                    ? "Revisa las franjas ocupadas o cambia de profesional."
                    : "Ajusta los filtros o elige otro día."}
                </p>
              </div>
            ) : (
              <div className="max-h-72 space-y-3 overflow-y-auto pr-1">
                {[...slotsByPractitioner.entries()].map(
                  ([practitionerKey, group]) => (
                    <div key={practitionerKey}>
                      <div className="mb-1.5 flex items-center gap-2">
                        <span className="font-semibold text-xs">
                          {group.name}
                        </span>
                        <span className="text-[11px] text-muted-foreground">
                          {group.slots.filter((slot) => slot.available).length}{" "}
                          libres · {group.slots.length} en total
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5 md:grid-cols-6">
                        {group.slots.map((slot) => {
                          const selected =
                            selectedSlot?.practitionerId ===
                              slot.practitionerId &&
                            selectedSlot?.startMinute === slot.startMinute;
                          return (
                            <button
                              aria-label={`${formatMinute(slot.startMinute)} ${slot.available ? "disponible" : "ocupado"}`}
                              className={`rounded-sm border px-1.5 py-1.5 font-mono text-xs transition-all disabled:cursor-not-allowed disabled:opacity-40 ${
                                selected
                                  ? "border-primary bg-primary text-primary-foreground shadow-sm"
                                  : slot.available
                                    ? "border-emerald-300 bg-emerald-50 text-emerald-800 hover:border-emerald-500 hover:shadow-sm dark:bg-emerald-950 dark:text-emerald-300"
                                    : "border-muted bg-muted/40 text-muted-foreground line-through"
                              }`}
                              disabled={!slot.available}
                              key={`${slot.practitionerId}-${slot.startMinute}`}
                              onClick={() => {
                                setSelectedSlot(slot);
                                setWalkIn(false);
                              }}
                              type="button"
                            >
                              {formatMinute(slot.startMinute)}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )
                )}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  function renderStepThree() {
    const patientName = selectedPatient
      ? `${selectedPatient.firstName} ${selectedPatient.lastName1}`
      : isReschedule
        ? "Paciente"
        : "";
    return (
      <div className="space-y-4">
        {seriesMode && !isReschedule && seriesPreview ? (
          <div className="rounded-sm border p-4">
            <p className="mb-3 flex items-center gap-1.5 font-medium text-sm">
              <Check className="text-emerald-500" size={15} />
              Resumen de la serie ({seriesPreview.matched} de{" "}
              {seriesPreview.occurrences.length} con cupo)
            </p>
            <p className="mb-2 text-muted-foreground text-xs">
              {seriesPreview.summary} Las fechas sin cupo no se agendan: quedan
              por fuera de la serie.
            </p>
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Paciente</dt>
                <dd className="font-medium">{patientName}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Tipo de consulta</dt>
                <dd className="font-medium">
                  {visitType ? VISIT_TYPE_LABELS[visitType] : "Sin definir"}
                </dd>
              </div>
            </dl>
          </div>
        ) : (
          <div className="rounded-sm border p-4">
            <p className="mb-3 flex items-center gap-1.5 font-medium text-sm">
              <Check className="text-emerald-500" size={15} />
              Resumen de la cita
            </p>
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Paciente</dt>
                <dd className="font-medium">{patientName}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Tipo</dt>
                <dd className="font-medium">
                  {selectedType?.name ?? "Consulta"}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Fecha</dt>
                <dd className="font-medium">
                  {scheduledAtDate().toLocaleDateString("es-CO", {
                    dateStyle: "full",
                  })}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Hora</dt>
                <dd className="font-medium">
                  {scheduledAtDate().toLocaleTimeString("es-CO", {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Profesional</dt>
                <dd className="font-medium">
                  {selectedSlot?.practitionerName ??
                    (practitionerId
                      ? practitionersData?.practitioners.find(
                          (practitioner) => practitioner.id === practitionerId
                        )?.fullName
                      : walkIn
                        ? "Sin profesional"
                        : "Cualquiera disponible")}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Duración</dt>
                <dd className="font-medium">{durationMinutes} min</dd>
              </div>
            </dl>
          </div>
        )}

        {canOverride && (step === 3 || step === 2) && (
          <div className="rounded-sm border border-amber-300 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/40">
            <label className="flex cursor-pointer items-center gap-2">
              <input
                checked={override}
                className="size-4 accent-amber-600"
                onChange={(event) => setOverride(event.target.checked)}
                type="checkbox"
              />
              <span className="flex items-center gap-1.5 font-medium text-sm">
                <ShieldAlert className="text-amber-600" size={14} />
                Forzar programación (salta reglas de la agenda)
              </span>
            </label>
            {override && (
              <Input
                className="mt-2"
                onChange={(event) => setOverrideReason(event.target.value)}
                placeholder="Motivo del override (obligatorio y auditado)"
                value={overrideReason}
              />
            )}
            <p className="mt-1.5 text-muted-foreground text-xs">
              Disponible solo para Supervisores de Agenda y médicos. La acción
              queda registrada en auditoría.
            </p>
          </div>
        )}
      </div>
    );
  }

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {isReschedule ? "Reprogramar cita" : "Nueva cita"}
          </DialogTitle>
          <DialogDescription>
            {isReschedule
              ? "Busca un nuevo horario disponible para la cita."
              : "Agenda una cita en tres pasos: paciente, disponibilidad y confirmación."}
          </DialogDescription>
        </DialogHeader>

        <div className="mb-5">{renderStepIndicator()}</div>

        {step === 1 && renderStepOne()}
        {step === 2 && renderStepTwo()}
        {step === 3 && renderStepThree()}

        <div className="mt-6 flex items-center justify-between border-t pt-4">
          <Button
            disabled={step === 1}
            onClick={() =>
              setStep((current) =>
                current === 1 ? 1 : ((current - 1) as 1 | 2 | 3)
              )
            }
            type="button"
            variant="outline"
          >
            <ArrowLeft size={14} />
            Atrás
          </Button>
          <div className="flex items-center gap-2">
            {availableCount > 0 && step === 2 && (
              <span className="text-muted-foreground text-xs">
                {availableCount} cupo{availableCount === 1 ? "" : "s"} libre
                {availableCount === 1 ? "" : "s"} hoy
              </span>
            )}
            {step < 3 ? (
              <Button
                disabled={!canGoNext()}
                onClick={() => setStep((step + 1) as 1 | 2 | 3)}
                type="button"
              >
                Continuar
                <ArrowRight size={14} />
              </Button>
            ) : (
              <Button
                disabled={
                  !canGoNext() ||
                  (seriesMode &&
                    !isReschedule &&
                    (!seriesPreviewFresh || previewPending)) ||
                  (override && overrideReason.trim().length === 0) ||
                  createMutation.isPending ||
                  updateMutation.isPending ||
                  bookSeriesMutation.isPending
                }
                onClick={submit}
                type="button"
              >
                {isReschedule
                  ? "Reprogramar cita"
                  : seriesMode
                    ? `Confirmar serie (${seriesPreview?.matched ?? 0} citas)`
                    : "Confirmar cita"}
                <CalendarCheck2 size={14} />
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
