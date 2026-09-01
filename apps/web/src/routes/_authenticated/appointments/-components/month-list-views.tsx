import { cn } from "@ibt-his-platform/ui/lib/utils";
import { Video } from "lucide-react";
import { useMemo, useState } from "react";

import {
  type AgendaAppointment,
  endOfAppointment,
  formatTime,
  modalityLabel,
  practitionerAccent,
  statusMeta,
} from "./agenda-model";
import {
  AppointmentStatusBadge,
  PractitionerAvatar,
} from "./agenda-primitives";

const MONTH_WEEKDAYS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
/** Citas visibles por celda antes de colapsar en «+N más». */
const MONTH_PREVIEW = 3;

/**
 * Vista mensual: densidad por estado y las primeras citas de forma compacta.
 * Nunca intenta dibujar todas las tarjetas (se volvería ilegible).
 */
export function MonthView({
  appointments,
  days,
  onSelectDay,
  onSelectAppointment,
}: {
  appointments: readonly AgendaAppointment[];
  days: readonly Date[];
  onSelectAppointment: (item: AgendaAppointment) => void;
  onSelectDay: (day: Date) => void;
}) {
  const byDay = useMemo(() => {
    const map = new Map<string, AgendaAppointment[]>();
    for (const item of appointments) {
      const key = item.scheduledAt.toDateString();
      map.set(key, [...(map.get(key) ?? []), item]);
    }
    return map;
  }, [appointments]);

  const today = new Date().toDateString();
  const gridMonth = days.at(Math.floor(days.length / 2))?.getMonth();

  return (
    <div className="overflow-hidden rounded-sm border bg-card">
      <div className="grid grid-cols-7 border-b bg-muted/40">
        {MONTH_WEEKDAYS.map((label) => (
          <div
            className="px-2 py-2 text-center font-semibold text-[11px] text-muted-foreground uppercase"
            key={label}
          >
            {label}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {days.map((day) => {
          const key = day.toDateString();
          const items = byDay.get(key) ?? [];
          const outside = day.getMonth() !== gridMonth;
          const statusCounts = new Map<string, number>();
          for (const item of items) {
            statusCounts.set(
              item.status,
              (statusCounts.get(item.status) ?? 0) + 1
            );
          }
          return (
            <div
              className={cn(
                "min-h-[112px] border-r border-b p-1.5",
                outside && "bg-muted/20",
                key === today && "bg-primary/5"
              )}
              key={day.toISOString()}
            >
              <div className="flex items-center justify-between">
                <button
                  aria-label={`Ver el día ${day.toLocaleDateString("es-CO")}`}
                  className={cn(
                    "rounded-sm px-1 font-semibold text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    outside && "text-muted-foreground/60",
                    key === today && "text-primary"
                  )}
                  onClick={() => onSelectDay(day)}
                  type="button"
                >
                  {day.getDate()}
                </button>
                {items.length > 0 && (
                  <span className="text-[10px] text-muted-foreground">
                    {items.length}
                  </span>
                )}
              </div>

              {statusCounts.size > 0 && (
                <div className="mt-0.5 flex flex-wrap gap-1">
                  {[...statusCounts.entries()].map(([status, count]) => (
                    <span
                      className="inline-flex items-center gap-0.5 text-[9px] text-muted-foreground"
                      key={status}
                      title={`${count} ${statusMeta(status).label}`}
                    >
                      <span
                        className={cn(
                          "size-1.5 rounded-full",
                          statusMeta(status).dot
                        )}
                      />
                      {count}
                    </span>
                  ))}
                </div>
              )}

              <ul className="mt-1 space-y-0.5">
                {items.slice(0, MONTH_PREVIEW).map((item) => (
                  <li key={item.appointmentId}>
                    <button
                      className="flex w-full items-center gap-1 rounded-sm px-1 py-0.5 text-left text-[10px] hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      onClick={() => onSelectAppointment(item)}
                      type="button"
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          "size-1.5 shrink-0 rounded-full",
                          statusMeta(item.status).dot
                        )}
                      />
                      <span className="shrink-0 tabular-nums">
                        {formatTime(item.scheduledAt)}
                      </span>
                      <span className="truncate">{item.patientName}</span>
                    </button>
                  </li>
                ))}
              </ul>

              {items.length > MONTH_PREVIEW && (
                <button
                  className="mt-0.5 px-1 text-[10px] text-primary hover:underline"
                  onClick={() => onSelectDay(day)}
                  type="button"
                >
                  +{items.length - MONTH_PREVIEW} más
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Filas por página en la vista Lista (carga progresiva con «Ver más»). */
const LIST_PAGE_SIZE = 25;

/** Vista Lista: orden cronológico con todos los datos administrativos. */
export function ListView({
  appointments,
  onSelect,
  selectedId,
}: {
  appointments: readonly AgendaAppointment[];
  onSelect: (item: AgendaAppointment) => void;
  selectedId: string | null;
}) {
  // Al cambiar el conjunto (filtros o periodo) se vuelve a la primera página.
  // Patrón de React para ajustar estado derivado sin `useEffect`.
  const signature = `${appointments.length}:${appointments[0]?.appointmentId ?? ""}`;
  const [pager, setPager] = useState({ signature, visible: LIST_PAGE_SIZE });
  if (pager.signature !== signature) {
    setPager({ signature, visible: LIST_PAGE_SIZE });
  }

  const rows = appointments.slice(0, pager.visible);
  const remaining = appointments.length - rows.length;

  return (
    <div className="overflow-hidden rounded-sm border bg-card">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">
            Citas del periodo seleccionado, en orden cronológico
          </caption>
          <thead className="border-b bg-muted/40 text-left text-[11px] text-muted-foreground uppercase tracking-wide">
            <tr>
              <th className="px-3 py-2.5" scope="col">
                Fecha y hora
              </th>
              <th className="px-3 py-2.5" scope="col">
                Paciente
              </th>
              <th className="px-3 py-2.5" scope="col">
                Documento
              </th>
              <th className="px-3 py-2.5" scope="col">
                Servicio
              </th>
              <th className="px-3 py-2.5" scope="col">
                Profesional
              </th>
              <th className="px-3 py-2.5" scope="col">
                Sede
              </th>
              <th className="px-3 py-2.5" scope="col">
                Modalidad
              </th>
              <th className="px-3 py-2.5" scope="col">
                Estado
              </th>
              <th className="px-3 py-2.5" scope="col">
                <span className="sr-only">Acciones</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((item) => {
              const accent = practitionerAccent(item.practitionerId);
              return (
                <tr
                  className={cn(
                    "border-b last:border-0 hover:bg-muted/40",
                    selectedId === item.appointmentId && "bg-primary/5"
                  )}
                  key={item.appointmentId}
                >
                  <td className="whitespace-nowrap px-3 py-2.5">
                    <span className="block">
                      {item.scheduledAt.toLocaleDateString("es-CO", {
                        day: "2-digit",
                        month: "short",
                        year: "numeric",
                      })}
                    </span>
                    <span className="text-muted-foreground text-xs tabular-nums">
                      {formatTime(item.scheduledAt)} –{" "}
                      {formatTime(endOfAppointment(item))}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 font-medium">
                    {item.patientName}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-muted-foreground text-xs">
                    {item.patientDocument}
                  </td>
                  <td className="px-3 py-2.5">
                    <span className="block">
                      {item.specialtyName ?? "Sin especialidad"}
                    </span>
                    <span className="text-muted-foreground text-xs">
                      {item.reason}
                    </span>
                  </td>
                  <td className="px-3 py-2.5">
                    <span className="flex items-center gap-1.5">
                      <span
                        aria-hidden="true"
                        className={cn("h-4 w-[3px] rounded-sm", accent.bar)}
                      />
                      <PractitionerAvatar
                        name={item.practitionerName}
                        practitionerId={item.practitionerId}
                        size={20}
                      />
                      <span className="truncate">
                        {item.practitionerName ?? "Sin asignar"}
                      </span>
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-xs">
                    {item.siteName ?? "—"}
                  </td>
                  <td className="px-3 py-2.5 text-xs">
                    <span className="flex items-center gap-1">
                      {item.modality === "telemedicina" && <Video size={12} />}
                      {modalityLabel(item.modality) ?? "—"}
                    </span>
                  </td>
                  <td className="px-3 py-2.5">
                    <AppointmentStatusBadge status={item.status} />
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <button
                      className="rounded-sm px-2 py-1 text-primary text-xs hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      onClick={() => onSelect(item)}
                      type="button"
                    >
                      Ver detalle
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between gap-3 border-t bg-muted/20 px-3 py-2 text-xs">
        <span aria-live="polite" className="text-muted-foreground">
          Mostrando {rows.length} de {appointments.length} citas
        </span>
        {remaining > 0 && (
          <button
            className="rounded-sm border bg-background px-3 py-1.5 font-medium transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() =>
              setPager((prev) => ({
                ...prev,
                visible: prev.visible + LIST_PAGE_SIZE,
              }))
            }
            type="button"
          >
            Ver {Math.min(remaining, LIST_PAGE_SIZE)} más
          </button>
        )}
      </div>
    </div>
  );
}
