import { cn } from "@wellfit-emr/ui/lib/utils";
import { Video } from "lucide-react";

import {
  type AgendaAppointment,
  endOfAppointment,
  formatTime,
  modalityLabel,
  practitionerAccent,
  statusMeta,
} from "./agenda-model";
import { PractitionerAvatar } from "./agenda-primitives";

/**
 * Tarjeta de cita del calendario. El fondo comunica el ESTADO; el profesional
 * se identifica con la franja lateral y el avatar, nunca con el fondo.
 */
export function AppointmentCard({
  compact,
  item,
  onSelect,
  selected,
  style,
}: {
  compact?: boolean;
  item: AgendaAppointment;
  onSelect: (item: AgendaAppointment) => void;
  selected: boolean;
  style?: React.CSSProperties;
}) {
  const meta = statusMeta(item.status);
  const accent = practitionerAccent(item.practitionerId);
  const StatusIcon = meta.icon;
  const isTele = item.modality === "telemedicina";
  const endAt = endOfAppointment(item);

  const description = [
    item.specialtyName ?? item.reason,
    meta.label,
    item.practitionerName,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <button
      aria-label={`${formatTime(item.scheduledAt)} ${item.patientName}. ${description}`}
      className={cn(
        "group absolute overflow-hidden rounded-sm border text-left transition-colors",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
        meta.card,
        selected && "ring-2 ring-primary ring-offset-1"
      )}
      onClick={() => onSelect(item)}
      style={style}
      title={`${formatTime(item.scheduledAt)}–${formatTime(endAt)} · ${item.patientName}\n${description}`}
      type="button"
    >
      {/* Franja lateral = identidad del profesional */}
      <span
        aria-hidden="true"
        className={cn("absolute inset-y-0 left-0 w-[3px]", accent.bar)}
      />
      <span className="block py-0.5 pr-1 pl-2">
        <span className="flex items-center gap-1">
          <span className="font-semibold text-[11px] tabular-nums">
            {formatTime(item.scheduledAt)}
          </span>
          {isTele && (
            <Video
              aria-label="Teleconsulta"
              className="shrink-0 opacity-70"
              size={10}
            />
          )}
          <StatusIcon
            aria-hidden="true"
            className="ml-auto shrink-0 opacity-80"
            size={11}
          />
        </span>
        <span className="block truncate font-medium text-[11px] leading-tight">
          {item.patientName}
        </span>
        {!compact && (
          <span className="flex items-center gap-1 truncate text-[10px] opacity-80">
            <PractitionerAvatar
              className="shrink-0"
              name={item.practitionerName}
              practitionerId={item.practitionerId}
              size={12}
            />
            <span className="truncate">
              {item.specialtyName ??
                modalityLabel(item.modality) ??
                item.reason}
            </span>
          </span>
        )}
      </span>
    </button>
  );
}
