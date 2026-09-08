import { Button, buttonVariants } from "@ibt-his-platform/ui/components/button";
import { cn } from "@ibt-his-platform/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  ArrowRightLeft,
  BadgeCheck,
  ChevronDown,
  Clock,
  Eye,
  LogIn,
  MapPin,
  Phone,
  Stethoscope,
  User,
  UserX,
  Video,
  X,
  XCircle,
} from "lucide-react";
import { useState } from "react";

import { sexLabel } from "@/lib/clinical-labels";
import { orpc } from "@/utils/orpc";

import {
  type AgendaAppointment,
  endOfAppointment,
  formatDateLong,
  formatTime,
  modalityLabel,
  statusMeta,
} from "./agenda-model";
import {
  AppointmentStatusBadge,
  PractitionerAvatar,
} from "./agenda-primitives";

/** Traducción de los `actionCode` de auditoría al lenguaje de la agenda. */
const HISTORY_LABELS: Record<string, string> = {
  "scheduling.appointment.book": "Cita creada",
  "scheduling.slot.book": "Cupo reservado",
  "scheduling.appointment.confirmed": "Confirmada",
  "scheduling.appointment.arrived": "Llegada registrada",
  "scheduling.appointment.completed": "Atendida",
  "scheduling.appointment.no-show": "Marcada como no asistió",
  "scheduling.appointment.reschedule": "Reprogramada",
  "scheduling.appointment.start_encounter": "Atención iniciada",
  "scheduling.appointment.cancel": "Cancelada",
  "scheduling.slot.release": "Cupo liberado",
};

export interface AppointmentPermissions {
  canOpenEncounter: boolean;
  canReadEncounter: boolean;
  canWrite: boolean;
}

function DetailRow({
  icon: Icon,
  label,
  value,
}: {
  icon?: typeof Clock;
  label: string;
  value: React.ReactNode;
}) {
  return (
    <div className="flex gap-2 py-1">
      <dt className="flex w-[104px] shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground">
        {Icon && <Icon aria-hidden="true" size={12} />}
        {label}
      </dt>
      <dd className="min-w-0 flex-1 text-xs">{value}</dd>
    </div>
  );
}

/**
 * Panel lateral de la cita seleccionada. Las acciones se derivan del estado
 * actual y de los permisos: nunca se ofrece una transición que el backend
 * rechazaría (`APPOINTMENT_TRANSITIONS`).
 */
export function AppointmentDetailDrawer({
  item,
  onCancel,
  onClose,
  onConfirm,
  onArrive,
  onComplete,
  onNoShow,
  onReschedule,
  onStartEncounter,
  pending,
  permissions,
}: {
  item: AgendaAppointment;
  onArrive: () => void;
  onCancel: () => void;
  onClose: () => void;
  onComplete: () => void;
  onConfirm: () => void;
  onNoShow: () => void;
  onReschedule: () => void;
  onStartEncounter: () => void;
  pending: boolean;
  permissions: AppointmentPermissions;
}) {
  const [moreOpen, setMoreOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const meta = statusMeta(item.status);
  const endAt = endOfAppointment(item);
  const closed =
    item.status === "cancelled" ||
    item.status === "completed" ||
    item.status === "no-show";
  const { canWrite, canOpenEncounter, canReadEncounter } = permissions;

  // «No asistió» solo tiene sentido una vez llegada la hora y antes de atender.
  const noShowAllowed =
    canWrite &&
    (item.status === "scheduled" || item.status === "confirmed") &&
    item.scheduledAt.getTime() <= Date.now();

  const { data: history, isLoading: historyLoading } = useQuery({
    ...orpc.scheduling.appointmentHistory.queryOptions({
      input: { appointmentId: item.appointmentId },
    }),
    enabled: historyOpen,
    meta: { suppressAccessDeniedToast: true },
  });

  return (
    <aside
      aria-label={`Detalle de la cita de ${item.patientName}`}
      className="flex h-full flex-col overflow-y-auto border-l bg-card"
    >
      <div className="flex items-start justify-between gap-2 border-b p-4">
        <div className="min-w-0">
          <p className="font-semibold text-base">Detalle de la cita</p>
          <AppointmentStatusBadge className="mt-1.5" status={item.status} />
        </div>
        <Button
          aria-label="Cerrar detalle"
          onClick={onClose}
          size="icon-sm"
          type="button"
          variant="ghost"
        >
          <X size={15} />
        </Button>
      </div>

      {/* Paciente */}
      <div className="flex items-start gap-3 border-b p-4">
        <PractitionerAvatar
          name={item.patientName}
          practitionerId={item.patientId}
          size={44}
        />
        <div className="min-w-0">
          <p className="font-semibold text-sm leading-tight">
            {item.patientName}
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            {item.patientDocument}
          </p>
          <p className="text-[11px] text-muted-foreground">
            {[
              item.patientAge === null ? null : `${item.patientAge} años`,
              item.patientSex ? sexLabel(item.patientSex).label : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {item.patientPhone && (
            <p className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
              <Phone size={11} /> {item.patientPhone}
            </p>
          )}
        </div>
      </div>

      {/* Datos de la cita */}
      <dl className="border-b p-4">
        <DetailRow
          icon={Clock}
          label="Fecha"
          value={formatDateLong(item.scheduledAt)}
        />
        <DetailRow
          icon={Clock}
          label="Horario"
          value={`${formatTime(item.scheduledAt)} – ${formatTime(endAt)} · ${item.durationMinutes} min`}
        />
        <DetailRow
          icon={Stethoscope}
          label="Servicio"
          value={item.specialtyName ?? "Sin especialidad"}
        />
        <DetailRow
          icon={User}
          label="Profesional"
          value={item.practitionerName ?? "Sin asignar"}
        />
        <DetailRow icon={MapPin} label="Sede" value={item.siteName ?? "—"} />
        <DetailRow
          label="Consultorio"
          value={item.serviceUnitName ?? "Sin consultorio"}
        />
        <DetailRow
          icon={item.modality === "telemedicina" ? Video : undefined}
          label="Modalidad"
          value={modalityLabel(item.modality) ?? "—"}
        />
        <DetailRow label="Motivo" value={item.reason} />
        {item.notes && (
          <DetailRow label="Nota administrativa" value={item.notes} />
        )}
      </dl>

      {/* Acciones según estado y permisos */}
      <div className="space-y-2 border-b p-4">
        {item.encounterId && canReadEncounter && (
          <Link
            className={buttonVariants({ className: "w-full justify-start" })}
            params={{ encounterId: item.encounterId }}
            search={{ tab: undefined }}
            to="/encounters/$encounterId"
          >
            <Stethoscope className="mr-2" size={14} />
            Ver atención
          </Link>
        )}
        {!(item.encounterId || closed) && canOpenEncounter && (
          <Button
            className={cn(
              "w-full justify-start",
              item.status === "arrived" && "bg-primary"
            )}
            onClick={onStartEncounter}
            type="button"
            variant={item.status === "arrived" ? "default" : "outline"}
          >
            <Stethoscope className="mr-2" size={14} />
            Iniciar atención
          </Button>
        )}

        <Link
          className={buttonVariants({
            variant: "outline",
            className: "w-full justify-start",
          })}
          params={{ patientId: item.patientId }}
          to="/patients/$patientId"
        >
          <Eye className="mr-2" size={14} />
          Ver paciente
        </Link>

        {item.status === "scheduled" && (
          <Button
            className="w-full justify-start"
            disabled={!canWrite || pending}
            onClick={onConfirm}
            type="button"
            variant="outline"
          >
            <BadgeCheck className="mr-2" size={14} />
            Confirmar cita
          </Button>
        )}

        {(item.status === "scheduled" || item.status === "confirmed") && (
          <Button
            className="w-full justify-start"
            disabled={!canWrite || pending}
            onClick={onArrive}
            type="button"
            variant="outline"
          >
            <LogIn className="mr-2" size={14} />
            Registrar llegada
          </Button>
        )}

        {item.status === "arrived" && (
          <Button
            className="w-full justify-start"
            disabled={!canWrite || pending}
            onClick={onComplete}
            type="button"
            variant="outline"
          >
            <BadgeCheck className="mr-2" size={14} />
            Marcar atendida
          </Button>
        )}

        {!closed && (
          <Button
            className="w-full justify-start"
            disabled={!canWrite}
            onClick={onReschedule}
            type="button"
            variant="outline"
          >
            <ArrowRightLeft className="mr-2" size={14} />
            Reprogramar
          </Button>
        )}

        {/* Acciones destructivas, agrupadas y con confirmación */}
        {!closed && canWrite && (
          <div className="rounded-sm border">
            <button
              aria-expanded={moreOpen}
              className="flex w-full items-center justify-between px-3 py-2 text-sm hover:bg-muted/50"
              onClick={() => setMoreOpen((value) => !value)}
              type="button"
            >
              Más acciones
              <ChevronDown
                className={cn("transition-transform", moreOpen && "rotate-180")}
                size={14}
              />
            </button>
            {moreOpen && (
              <div className="space-y-1 border-t p-1">
                <Button
                  className="w-full justify-start"
                  disabled={!noShowAllowed}
                  onClick={onNoShow}
                  title={
                    noShowAllowed
                      ? undefined
                      : "Disponible solo desde la hora programada y antes de atender."
                  }
                  type="button"
                  variant="ghost"
                >
                  <UserX className="mr-2" size={14} />
                  Marcar no asistencia
                </Button>
                <Button
                  className="w-full justify-start text-red-600 hover:text-red-700"
                  onClick={onCancel}
                  type="button"
                  variant="ghost"
                >
                  <XCircle className="mr-2" size={14} />
                  Cancelar cita
                </Button>
              </div>
            )}
          </div>
        )}

        {closed && (
          <p className="rounded-sm border border-dashed p-3 text-center text-[11px] text-muted-foreground">
            La cita está {meta.label.toLowerCase()}: no admite más cambios.
          </p>
        )}
      </div>

      {/* Historial */}
      <div className="p-4">
        <p className="font-semibold text-muted-foreground text-xs uppercase tracking-wide">
          Historial del evento
        </p>
        {!historyOpen && (
          <Button
            className="mt-2 w-full"
            onClick={() => setHistoryOpen(true)}
            size="sm"
            type="button"
            variant="outline"
          >
            Ver historial completo
          </Button>
        )}
        {historyOpen && (
          <div className="mt-2 space-y-2">
            {historyLoading && (
              <p className="text-muted-foreground text-xs">Cargando…</p>
            )}
            {!historyLoading && (history?.events.length ?? 0) === 0 && (
              <p className="text-muted-foreground text-xs">
                Sin eventos registrados para esta cita.
              </p>
            )}
            <ol className="space-y-2">
              {(history?.events ?? []).map((event) => (
                <li className="flex items-start gap-2 text-xs" key={event.id}>
                  <span
                    aria-hidden="true"
                    className={cn(
                      "mt-1 size-2 shrink-0 rounded-full",
                      event.resultCode === "success"
                        ? "bg-emerald-500"
                        : "bg-red-500"
                    )}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">
                      {HISTORY_LABELS[event.actionCode] ?? event.actionCode}
                    </span>
                    <span className="block text-[11px] text-muted-foreground">
                      {event.occurredAt.toLocaleString("es-PE", {
                        day: "2-digit",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                        hour12: false,
                      })}
                      {event.actorName ? ` · ${event.actorName}` : ""}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>
    </aside>
  );
}
