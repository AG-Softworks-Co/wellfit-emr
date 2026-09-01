import { cn } from "@ibt-his-platform/ui/lib/utils";
import { Video } from "lucide-react";

import {
  type AgendaAppointment,
  endOfAppointment,
  formatTime,
  modalityLabel,
  practitionerAccent,
  shortPatientName,
  statusMeta,
} from "./agenda-model";
import { PractitionerAvatar } from "./agenda-primitives";

/**
 * Cuánta información cabe en la tarjeta según su alto real:
 * - `tiny` (< 30 px): una sola línea, hora y nombre juntos.
 * - `compact` (30–52 px): hora arriba, nombre debajo.
 * - `full` (> 52 px): añade profesional y especialidad.
 */
export type CardDensity = "tiny" | "compact" | "full";

/**
 * Tarjeta de cita del calendario. El fondo comunica el ESTADO; el profesional
 * se identifica con la franja lateral y el avatar, nunca con el fondo.
 *
 * En la rejilla una cita de 30 minutos mide ~34 px: no cabe el nombre completo,
 * así que se muestra «Nombre Apellido» y el resto queda en el tooltip y en la
 * etiqueta accesible, que sí llevan el nombre íntegro.
 */
export function AppointmentCard({
  density = "compact",
  item,
  onSelect,
  selected,
  style,
}: {
  density?: CardDensity;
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
  const short = shortPatientName(item.patientName);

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
        "group absolute flex overflow-hidden rounded-sm border text-left transition-colors",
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
      <span aria-hidden="true" className={cn("w-[3px] shrink-0", accent.bar)} />

      {density === "tiny" ? (
        <span className="flex min-w-0 flex-1 items-center gap-1 px-1.5">
          <span className="shrink-0 font-semibold text-[10px] tabular-nums">
            {formatTime(item.scheduledAt)}
          </span>
          <span className="min-w-0 flex-1 truncate font-medium text-[10px]">
            {short}
          </span>
          <StatusIcon
            aria-hidden="true"
            className="shrink-0 opacity-80"
            size={10}
          />
        </span>
      ) : (
        <span className="flex min-w-0 flex-1 flex-col justify-center px-1.5 py-0.5">
          <span className="flex items-center gap-1">
            <span className="shrink-0 font-semibold text-[11px] tabular-nums leading-none">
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

          <span className="mt-0.5 block truncate font-medium text-[11px] leading-tight">
            {short}
          </span>

          {density === "full" && (
            <span className="mt-0.5 flex items-center gap-1 text-[10px] opacity-80">
              <PractitionerAvatar
                className="shrink-0"
                name={item.practitionerName}
                practitionerId={item.practitionerId}
                size={12}
              />
              <span className="min-w-0 truncate">
                {item.specialtyName ??
                  modalityLabel(item.modality) ??
                  item.reason}
              </span>
            </span>
          )}
        </span>
      )}
    </button>
  );
}
