/**
 * Panel de detalle de cita (drawer lateral): resumen del paciente, estado del
 * ciclo de vida, acciones habilitadas por estado y permisos, comprobante
 * imprimible y vínculo a la atención clínica cuando existe.
 */

import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Button } from "@wellfit-emr/ui/components/button";
import {
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from "@wellfit-emr/ui/components/drawer";
import { Input } from "@wellfit-emr/ui/components/input";
import { Label } from "@wellfit-emr/ui/components/label";
import {
  Ban,
  CalendarClock,
  CheckCheck,
  ClipboardList,
  FileText,
  LogIn,
  Printer,
  ShieldAlert,
  Stethoscope,
  UserRound,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useMyAccess } from "@/hooks/use-my-access";
import { PERMISSIONS } from "@/lib/permissions";
import { orpc, queryClient } from "@/utils/orpc";
import { printAppointmentReceipt } from "./receipt";
import type { AppointmentRecord } from "./status-meta";
import { statusMeta } from "./status-meta";

export interface OverbookPrefill {
  date: Date;
  practitionerId: string;
  siteId: string;
}

interface AppointmentDetailDrawerProps {
  appointment: AppointmentRecord | null;
  onChanged: () => void;
  onClose: () => void;
  onOverbook: (prefill: OverbookPrefill) => void;
  onReschedule: (appointment: AppointmentRecord) => void;
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <span className="shrink-0 text-muted-foreground text-xs">{label}</span>
      <span className="text-right font-medium text-sm">{value}</span>
    </div>
  );
}

function toDateInputValue(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function parseDateInputValue(value: string): Date | null {
  const [year, month, day] = value
    .split("-")
    .map((part) => Number.parseInt(part, 10));
  if (!(year && month && day)) {
    return null;
  }
  return new Date(year, month - 1, day, 12, 0, 0, 0);
}

export function AppointmentDetailDrawer({
  appointment,
  onChanged,
  onClose,
  onOverbook,
  onReschedule,
}: AppointmentDetailDrawerProps) {
  const { hasPermission } = useMyAccess();
  const navigate = useNavigate();
  const [cancelStep, setCancelStep] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [noShowStep, setNoShowStep] = useState(false);
  const [noShowReason, setNoShowReason] = useState("");
  const [releaseInfo, setReleaseInfo] = useState<{
    candidates: Array<{
      id: string;
      patientName: string;
      priority: string;
      waitedDays: number;
    }>;
    message: string;
  } | null>(null);
  // Día cuyo tope se consulta: por defecto el de la cita; el usuario puede
  // cambiarlo y el conteo se reconsulta (el tope real lo decide la política
  // por franja al confirmar, esto es solo un estimado del día).
  const [overbookDay, setOverbookDay] = useState("");
  const appointmentId = appointment?.id ?? null;
  const resetScheduledAt = appointment?.scheduledAt ?? null;

  useEffect(() => {
    const resetForAppointment = appointmentId;
    if (!resetForAppointment) {
      return;
    }
    setCancelStep(false);
    setCancelReason("");
    setNoShowStep(false);
    setNoShowReason("");
    setReleaseInfo(null);
    if (resetScheduledAt) {
      setOverbookDay(toDateInputValue(new Date(resetScheduledAt)));
    }
  }, [appointmentId, resetScheduledAt]);

  const status = appointment?.status ?? "";
  const meta = statusMeta(status);
  const isActive = ["scheduled", "confirmed"].includes(status);
  const open = Boolean(appointment);

  const { data: patient } = useQuery({
    ...orpc.patients.get.queryOptions({
      input: { id: appointment?.patientId ?? "" },
    }),
    enabled: open,
  });

  const { data: types } = useQuery(orpc.scheduling.types.list.queryOptions({}));

  const { data: practitioner } = useQuery({
    ...orpc.facilities.getPractitioner.queryOptions({
      input: { id: appointment?.practitionerId ?? "" },
    }),
    enabled: Boolean(appointment?.practitionerId),
  });

  const { data: site } = useQuery({
    ...orpc.facilities.getSite.queryOptions({
      input: { id: appointment?.siteId ?? "" },
    }),
    enabled: open,
  });

  const { data: serviceUnit } = useQuery({
    ...orpc.facilities.getServiceUnit.queryOptions({
      input: { id: appointment?.serviceUnitId ?? "" },
    }),
    enabled: Boolean(appointment?.serviceUnitId),
  });

  const canOverride = hasPermission(PERMISSIONS.APPOINTMENTS_OVERRIDE);
  const showOverbook =
    canOverride && Boolean(appointment?.practitionerId) && open;

  const overbookProbe =
    parseDateInputValue(overbookDay) ??
    (appointment ? new Date(appointment.scheduledAt) : new Date());

  const { data: overbookStatus } = useQuery({
    ...orpc.scheduling.overbookingStatus.queryOptions({
      input: {
        date: overbookProbe,
        practitionerId: appointment?.practitionerId ?? "",
        siteId: appointment?.siteId ?? "",
      },
    }),
    enabled: showOverbook,
  });

  function openOverbookWizard() {
    if (!(appointment?.practitionerId && appointment)) {
      return;
    }
    onOverbook({
      date: overbookProbe,
      practitionerId: appointment.practitionerId,
      siteId: appointment.siteId,
    });
  }

  function invalidate() {
    queryClient.invalidateQueries({
      queryKey: orpc.appointments.list.key({ type: "query" }),
    });
    onChanged();
  }

  const confirmMutation = useMutation({
    ...orpc.appointments.confirm.mutationOptions(),
    onSuccess: () => {
      toast.success("Cita confirmada");
      invalidate();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const checkInMutation = useMutation({
    ...orpc.appointments.checkIn.mutationOptions(),
    onSuccess: () => {
      toast.success("Paciente registrado en sala");
      invalidate();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const completeMutation = useMutation({
    ...orpc.appointments.complete.mutationOptions(),
    onSuccess: () => {
      toast.success("Cita completada");
      invalidate();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const noShowMutation = useMutation({
    ...orpc.appointments.markNoShow.mutationOptions(),
    onSuccess: () => {
      toast.success("Cita marcada como no asistió");
      invalidate();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const cancelMutation = useMutation({
    ...orpc.appointments.cancel.mutationOptions(),
    onSuccess: (data) => {
      toast.success("Cita cancelada");
      if (
        data.releaseDecision?.action === "republish" &&
        (data.candidates?.length ?? 0) > 0
      ) {
        setReleaseInfo({
          candidates: data.candidates ?? [],
          message: data.releaseDecision.message,
        });
      } else if (data.releaseDecision) {
        toast.info(data.releaseDecision.message);
      }
      invalidate();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const startEncounterMutation = useMutation({
    ...orpc.appointments.startEncounter.mutationOptions(),
    onSuccess: () => {
      toast.success("Atención iniciada y vinculada a la cita");
      invalidate();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  if (!appointment) {
    return null;
  }

  const typeName =
    types?.find((type) => type.id === appointment.typeId)?.name ?? "Consulta";
  const detail: AppointmentRecord = appointment;

  function printReceipt() {
    printAppointmentReceipt({
      appointment: detail,
      patient: patient
        ? {
            documentLabel: `${patient.primaryDocumentType} ${patient.primaryDocumentNumber}`,
            firstName: patient.firstName,
            lastName1: patient.lastName1,
          }
        : null,
      practitionerName: practitioner?.fullName,
      serviceUnitName: serviceUnit?.name,
      siteName: site?.name,
      statusLabel: meta.label,
      typeName,
    });
  }

  return (
    <Drawer
      onOpenChange={(nextOpen) => (nextOpen ? undefined : onClose())}
      open={open}
    >
      <DrawerContent>
        <DrawerHeader>
          <div className="flex items-center gap-2">
            <span className={`size-2.5 rounded-full ${meta.dot}`} />
            <DrawerTitle>Detalle de la cita</DrawerTitle>
          </div>
          <Button
            aria-label="Cerrar"
            onClick={onClose}
            size="icon"
            variant="ghost"
          >
            <X size={16} />
          </Button>
        </DrawerHeader>

        <DrawerBody>
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="flex items-center gap-1.5 font-bold text-lg">
                <UserRound className="text-muted-foreground" size={16} />
                {patient
                  ? `${patient.firstName} ${patient.lastName1}`
                  : "Paciente"}
              </p>
              <p className="text-muted-foreground text-xs">
                {patient
                  ? `${patient.primaryDocumentType} ${patient.primaryDocumentNumber}`
                  : ""}
              </p>
            </div>
            <span
              className={`rounded-full px-3 py-1 font-semibold text-xs ${meta.chip}`}
            >
              {meta.label}
            </span>
          </div>

          <div className="rounded-sm border bg-muted/30 p-3.5">
            <p className="mb-2.5 font-semibold text-muted-foreground text-xs uppercase tracking-wide">
              Datos de la cita
            </p>
            <div className="space-y-2">
              <InfoRow
                label="Fecha"
                value={new Date(appointment.scheduledAt).toLocaleString(
                  "es-CO",
                  { dateStyle: "full", timeStyle: "short" }
                )}
              />
              <InfoRow label="Tipo" value={typeName} />
              <InfoRow
                label="Duración"
                value={`${appointment.durationMinutes} min`}
              />
              {practitioner && (
                <InfoRow label="Profesional" value={practitioner.fullName} />
              )}
              {site && <InfoRow label="Sede" value={site.name} />}
              {serviceUnit && (
                <InfoRow label="Unidad" value={serviceUnit.name} />
              )}
              <InfoRow label="Motivo" value={appointment.reason} />
              {appointment.seriesId && (
                <InfoRow
                  label="Serie"
                  value={
                    appointment.seriesIndex
                      ? `Cita ${appointment.seriesIndex} de la serie`
                      : "Parte de una serie"
                  }
                />
              )}
              {appointment.notes && (
                <InfoRow label="Notas" value={appointment.notes} />
              )}
              {appointment.cancelledReason && (
                <InfoRow
                  label="Motivo de cancelación"
                  value={appointment.cancelledReason}
                />
              )}
            </div>
          </div>

          {showOverbook && (
            <div className="rounded-sm border border-amber-300 bg-amber-50 p-3.5 dark:border-amber-800 dark:bg-amber-950/40">
              <p className="mb-1 flex items-center gap-1.5 font-semibold text-xs">
                <ShieldAlert className="text-amber-600" size={13} />
                Sobrecupo (solo supervisores y médicos)
              </p>
              <p className="mb-1 text-muted-foreground text-xs">
                {overbookStatus
                  ? overbookStatus.scheduleExists
                    ? `Estimado del día: ${overbookStatus.existingOverbookingsToday} de ${overbookStatus.maxPerDay} sobrecupos.`
                    : overbookStatus.message
                  : "Consultando el tope del día..."}
              </p>
              <p className="mb-2 text-muted-foreground text-xs">
                El tope real se decide por franja al confirmar en el wizard.
              </p>
              <div className="mb-2 space-y-1.5">
                <Label htmlFor="overbook-day">Día del sobrecupo</Label>
                <Input
                  id="overbook-day"
                  onChange={(event) => setOverbookDay(event.target.value)}
                  type="date"
                  value={overbookDay}
                />
              </div>
              <Button
                className="w-full"
                onClick={openOverbookWizard}
                size="sm"
                variant="outline"
              >
                <ShieldAlert size={14} />
                Agendar sobrecupo este día
              </Button>
            </div>
          )}

          {appointment.encounterId && (
            <div className="rounded-sm border border-indigo-200 bg-indigo-50 p-3.5 dark:border-indigo-900 dark:bg-indigo-950/40">
              <p className="mb-1 flex items-center gap-1.5 font-semibold text-xs">
                <Stethoscope size={13} />
                Vinculada a una atención clínica
              </p>{" "}
              <Link
                className="font-medium text-primary text-sm hover:underline"
                onClick={onClose}
                params={{ encounterId: appointment.encounterId }}
                search={{ tab: undefined }}
                to="/encounters/$encounterId"
              >
                Abrir atención →
              </Link>
            </div>
          )}

          {isActive && hasPermission(PERMISSIONS.PATIENTS_WRITE) && (
            <div className="space-y-2 border-t pt-4">
              <p className="font-semibold text-muted-foreground text-xs uppercase tracking-wide">
                Acciones
              </p>
              <div className="flex flex-wrap gap-2">
                {status === "scheduled" && (
                  <Button
                    onClick={() =>
                      confirmMutation.mutate({ id: appointment.id })
                    }
                    size="sm"
                    variant="outline"
                  >
                    <CheckCheck size={14} />
                    Confirmar
                  </Button>
                )}
                {isActive && (
                  <Button
                    onClick={() =>
                      checkInMutation.mutate({ id: appointment.id })
                    }
                    size="sm"
                  >
                    <LogIn size={14} />
                    Check-in
                  </Button>
                )}
                {isActive && (
                  <Button
                    onClick={() => onReschedule(appointment)}
                    size="sm"
                    variant="outline"
                  >
                    <CalendarClock size={14} />
                    Reprogramar
                  </Button>
                )}
                {(status === "checked-in" || status === "in-progress") && (
                  <Button
                    onClick={() =>
                      completeMutation.mutate({ id: appointment.id })
                    }
                    size="sm"
                    variant="outline"
                  >
                    <ClipboardList size={14} />
                    Completar
                  </Button>
                )}
                {(status === "confirmed" || status === "checked-in") &&
                  hasPermission(PERMISSIONS.ENCOUNTERS_WRITE) && (
                    <Button
                      onClick={() =>
                        startEncounterMutation.mutate({
                          id: appointment.id,
                          serviceUnitId: appointment.serviceUnitId ?? "",
                        })
                      }
                      size="sm"
                      variant="secondary"
                    >
                      <Stethoscope size={14} />
                      Iniciar atención
                    </Button>
                  )}
              </div>
            </div>
          )}

          {(status === "scheduled" ||
            status === "confirmed" ||
            status === "checked-in") &&
            hasPermission(PERMISSIONS.PATIENTS_WRITE) && (
              <div className="space-y-2 border-t pt-4">
                {noShowStep ? (
                  <div className="rounded-sm border border-amber-300 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/40">
                    <Label htmlFor="no-show-reason">Motivo (obligatorio)</Label>
                    <Input
                      id="no-show-reason"
                      onChange={(event) => setNoShowReason(event.target.value)}
                      placeholder="Ej.: no se presentó, canceló tarde..."
                      value={noShowReason}
                    />
                    <div className="mt-2 flex gap-2">
                      <Button
                        disabled={noShowReason.trim().length === 0}
                        onClick={() =>
                          noShowMutation.mutate({
                            id: appointment.id,
                            reason: noShowReason,
                          })
                        }
                        size="sm"
                        variant="destructive"
                      >
                        Confirmar no asistió
                      </Button>
                      <Button
                        onClick={() => setNoShowStep(false)}
                        size="sm"
                        variant="ghost"
                      >
                        Cancelar
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button
                    className="w-full"
                    onClick={() => setNoShowStep(true)}
                    size="sm"
                    variant="outline"
                  >
                    <Ban size={14} />
                    No asistió
                  </Button>
                )}

                {cancelStep ? (
                  <div className="rounded-sm border border-red-300 bg-red-50 p-3 dark:border-red-900 dark:bg-red-950/40">
                    <Label htmlFor="cancel-reason">Motivo de cancelación</Label>
                    <Input
                      id="cancel-reason"
                      onChange={(event) => setCancelReason(event.target.value)}
                      placeholder="Ej.: paciente solicita cancelación..."
                      value={cancelReason}
                    />
                    <div className="mt-2 flex gap-2">
                      <Button
                        disabled={cancelReason.trim().length === 0}
                        onClick={() =>
                          cancelMutation.mutate({
                            id: appointment.id,
                            cancelledReason: cancelReason,
                          })
                        }
                        size="sm"
                        variant="destructive"
                      >
                        Confirmar cancelación
                      </Button>
                      <Button
                        onClick={() => setCancelStep(false)}
                        size="sm"
                        variant="ghost"
                      >
                        Volver
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button
                    className="w-full"
                    onClick={() => setCancelStep(true)}
                    size="sm"
                    variant="outline"
                  >
                    <Ban size={14} />
                    Cancelar cita
                  </Button>
                )}
              </div>
            )}

          {releaseInfo && (
            <div className="space-y-2 rounded-sm border border-sky-300 bg-sky-50 p-3 dark:border-sky-800 dark:bg-sky-950/40">
              <p className="font-medium text-sky-900 text-xs leading-snug dark:text-sky-200">
                {releaseInfo.message}
              </p>
              <ul className="space-y-1">
                {releaseInfo.candidates.map((candidate) => (
                  <li
                    className="flex items-center justify-between gap-2 text-xs"
                    key={candidate.id}
                  >
                    <span className="font-medium">{candidate.patientName}</span>
                    <span className="shrink-0 text-muted-foreground">
                      {candidate.priority === "priority"
                        ? "Prioritaria · "
                        : ""}
                      {candidate.waitedDays}{" "}
                      {candidate.waitedDays === 1 ? "día" : "días"} en espera
                    </span>
                  </li>
                ))}
              </ul>
              <Button
                className="w-full"
                onClick={() => {
                  onClose();
                  navigate({
                    search: { site: appointment.siteId },
                    to: "/appointments/waitlist",
                  });
                }}
                size="sm"
              >
                <CalendarClock size={14} />
                Ofrecer desde la lista de espera
              </Button>
            </div>
          )}

          <div className="border-t pt-4">
            <Button
              className="w-full"
              onClick={printReceipt}
              size="sm"
              variant="outline"
            >
              <Printer size={14} />
              Comprobante imprimible
            </Button>
            {appointment.encounterId && (
              <Button
                className="mt-2 w-full"
                onClick={onClose}
                size="sm"
                variant="ghost"
              >
                <FileText size={14} />
                Ver expediente de la atención
              </Button>
            )}
          </div>
        </DrawerBody>
      </DrawerContent>
    </Drawer>
  );
}
