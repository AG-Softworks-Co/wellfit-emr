import { cn } from "@ibt-his-platform/ui/lib/utils";
import { Plus } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import {
  type AgendaAppointment,
  type AgendaBlock,
  type AgendaFreeSlot,
  endOfAppointment,
  formatTime,
  startOfDay,
} from "./agenda-model";
import { AppointmentCard } from "./appointment-card";

const MS_HOUR = 3_600_000;
const MS_DAY = 86_400_000;
/** 30 min ≈ 34 px: suficiente para hora y nombre sin recortar. */
export const HOUR_HEIGHT = 68;
const DEFAULT_START_HOUR = 7;
const DEFAULT_END_HOUR = 18;
/** Máximo de citas simultáneas antes de colapsar en «+N». */
const MAX_LANES = 3;

export interface TimeGridColumn {
  /** Día que representa la columna. */
  day: Date;
  /** Cuando la vista Día se divide por profesional. */
  practitionerId?: string | null;
  subtitle?: string;
  title: string;
}

interface Band {
  height: number;
  top: number;
}

function bandFor(
  startAt: Date,
  endAt: Date,
  day: Date,
  startHour: number,
  endHour: number
): Band | null {
  const dayStart = startOfDay(day).getTime();
  const from = Math.max(startAt.getTime(), dayStart);
  const to = Math.min(endAt.getTime(), dayStart + MS_DAY);
  if (to <= from) {
    return null;
  }
  const gridHeight = (endHour - startHour) * HOUR_HEIGHT;
  const top = Math.max(
    0,
    ((from - dayStart) / MS_HOUR - startHour) * HOUR_HEIGHT
  );
  const bottom = Math.min(
    gridHeight,
    ((to - dayStart) / MS_HOUR - startHour) * HOUR_HEIGHT
  );
  return bottom - top <= 0 ? null : { top, height: bottom - top };
}

/** Reparte citas que se cruzan en carriles paralelos (lado a lado). */
function assignLanes(items: readonly AgendaAppointment[]) {
  const sorted = [...items].sort(
    (a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime()
  );
  const laneEnds: number[] = [];
  const placed = sorted.map((item) => {
    const start = item.scheduledAt.getTime();
    const end = endOfAppointment(item).getTime();
    let lane = laneEnds.findIndex((laneEnd) => laneEnd <= start);
    if (lane === -1) {
      lane = laneEnds.length;
    }
    laneEnds[lane] = end;
    return { item, lane };
  });
  const laneCount = Math.max(1, laneEnds.length);
  return { laneCount, placed };
}

/** Ventana horaria visible, ajustada a la jornada real de los datos. */
function useHourWindow(
  appointments: readonly AgendaAppointment[],
  slots: readonly AgendaFreeSlot[]
) {
  return useMemo(() => {
    let min = DEFAULT_START_HOUR;
    let max = DEFAULT_END_HOUR;
    const consider = (start: Date, end: Date) => {
      min = Math.min(min, start.getHours());
      const endHour = end.getHours() + (end.getMinutes() > 0 ? 1 : 0);
      max = Math.max(max, endHour === 0 ? 24 : endHour);
    };
    for (const item of appointments) {
      consider(item.scheduledAt, endOfAppointment(item));
    }
    for (const slot of slots) {
      consider(slot.startAt, slot.endAt);
    }
    return { startHour: Math.max(0, min), endHour: Math.min(24, max) };
  }, [appointments, slots]);
}

/** Línea de la hora actual; se refresca cada minuto. */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/**
 * Rejilla horaria compartida por las vistas Día y Semana: una columna por día
 * (o por profesional en la vista Día) y filas por hora.
 */
export function TimeGrid({
  appointments,
  blocks,
  canCreate,
  canOverbook,
  columns,
  freeSlots,
  onCreate,
  onOverbook,
  onSelect,
  selectedId,
}: {
  appointments: readonly AgendaAppointment[];
  blocks: readonly AgendaBlock[];
  canCreate: boolean;
  /** `scheduling.manage`: habilita agendar por encima de la capacidad. */
  canOverbook: boolean;
  columns: readonly TimeGridColumn[];
  freeSlots: readonly AgendaFreeSlot[];
  onCreate: (slot: AgendaFreeSlot) => void;
  onOverbook: (at: Date, practitionerId: string | null) => void;
  onSelect: (item: AgendaAppointment) => void;
  selectedId: string | null;
}) {
  const { startHour, endHour } = useHourWindow(appointments, freeSlots);
  const hours = useMemo(
    () => Array.from({ length: endHour - startHour }, (_, i) => startHour + i),
    [startHour, endHour]
  );
  const gridHeight = hours.length * HOUR_HEIGHT;
  const now = useNow();
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  const matchesColumn = (
    column: TimeGridColumn,
    practitionerId: string | null,
    date: Date
  ) =>
    date.toDateString() === column.day.toDateString() &&
    (column.practitionerId === undefined ||
      column.practitionerId === practitionerId);

  return (
    <div className="overflow-x-auto rounded-sm border bg-card">
      <div
        className="grid min-w-[820px]"
        style={{
          gridTemplateColumns: `56px repeat(${columns.length}, minmax(0, 1fr))`,
        }}
      >
        {/* Cabecera fija durante el scroll vertical de la página */}
        <div className="sticky top-0 z-20 border-r border-b bg-muted/40" />
        {columns.map((column) => {
          const isToday = column.day.toDateString() === now.toDateString();
          return (
            <div
              className={cn(
                "sticky top-0 z-20 border-r border-b px-2 py-2 text-center last:border-r-0",
                isToday ? "bg-primary/10" : "bg-muted/40"
              )}
              key={`${column.title}-${column.day.toISOString()}`}
            >
              <p
                className={cn(
                  "font-semibold text-[13px]",
                  isToday && "text-primary"
                )}
              >
                {column.title}
              </p>
              {column.subtitle && (
                <p className="truncate text-[11px] text-muted-foreground">
                  {column.subtitle}
                </p>
              )}
            </div>
          );
        })}

        {/* Eje horario */}
        <div
          className="relative border-r bg-muted/10"
          style={{ height: gridHeight }}
        >
          {hours.map((hour, index) => (
            <span
              className="absolute right-2 -translate-y-1/2 text-[11px] text-muted-foreground tabular-nums"
              key={hour}
              style={{ top: index * HOUR_HEIGHT }}
            >
              {String(hour).padStart(2, "0")}:00
            </span>
          ))}
        </div>

        {columns.map((column) => {
          const columnKey = `${column.title}-${column.day.toISOString()}`;
          const dayAppointments = appointments.filter((item) =>
            matchesColumn(column, item.practitionerId, item.scheduledAt)
          );
          const daySlots = freeSlots.filter((slot) =>
            matchesColumn(column, slot.practitionerId, slot.startAt)
          );
          const dayBlocks = blocks.filter(
            (block) =>
              bandFor(
                block.startAt,
                block.endAt,
                column.day,
                startHour,
                endHour
              ) !== null &&
              (column.practitionerId === undefined ||
                block.practitionerId === null ||
                block.practitionerId === column.practitionerId)
          );
          const { laneCount, placed } = assignLanes(dayAppointments);
          const visibleLanes = Math.min(laneCount, MAX_LANES);
          const overflow = placed.filter(({ lane }) => lane >= MAX_LANES);
          const expanded = expandedKey === columnKey;
          const isToday = column.day.toDateString() === now.toDateString();
          const nowBand =
            isToday && now.getHours() >= startHour && now.getHours() < endHour
              ? ((now.getHours() * 60 + now.getMinutes()) / 60 - startHour) *
                HOUR_HEIGHT
              : null;

          return (
            <div
              className="relative border-r last:border-r-0"
              key={columnKey}
              style={{ height: gridHeight }}
            >
              {hours.map((hour, index) => (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 border-border/50 border-t"
                  key={hour}
                  style={{ top: index * HOUR_HEIGHT }}
                />
              ))}

              {/*
                Capa de sobrecupo al fondo del apilamiento: los cupos libres,
                las citas y los bloqueos se dibujan encima, así que solo recibe
                el clic el espacio SIN cupo disponible (pausas, fuera de
                jornada, franjas bloqueadas). Requiere `scheduling.manage`.
              */}
              {canOverbook &&
                hours.flatMap((hour, index) =>
                  [0, 30].map((minutes) => {
                    const at = new Date(startOfDay(column.day));
                    at.setHours(hour, minutes, 0, 0);
                    return (
                      <button
                        aria-label={`Agendar sobrecupo a las ${String(hour).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`}
                        className="absolute inset-x-0 opacity-0 transition-opacity hover:bg-amber-500/15 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                        key={`ob-${hour}-${minutes}`}
                        onClick={() =>
                          onOverbook(at, column.practitionerId ?? null)
                        }
                        style={{
                          top:
                            index * HOUR_HEIGHT + (minutes / 60) * HOUR_HEIGHT,
                          height: HOUR_HEIGHT / 2,
                        }}
                        title="Agendar sobrecupo (excede la capacidad)"
                        type="button"
                      />
                    );
                  })
                )}

              {/* Cupos libres: crear cita al seleccionarlos */}
              {daySlots.map((slot) => {
                const band = bandFor(
                  slot.startAt,
                  slot.endAt,
                  column.day,
                  startHour,
                  endHour
                );
                if (!band) {
                  return null;
                }
                return (
                  <button
                    aria-label={`Agendar cita a las ${formatTime(slot.startAt)}`}
                    className={cn(
                      "group absolute inset-x-[3px] flex items-center justify-center rounded-sm border border-emerald-500/25 border-dashed bg-emerald-500/[0.07] text-[10px] text-emerald-700 transition-colors dark:text-emerald-400",
                      canCreate
                        ? "hover:border-emerald-500/60 hover:bg-emerald-500/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        : "cursor-default"
                    )}
                    disabled={!canCreate}
                    key={slot.id}
                    onClick={() => onCreate(slot)}
                    style={{ top: band.top + 1, height: band.height - 2 }}
                    title={`Cupo libre ${formatTime(slot.startAt)}–${formatTime(slot.endAt)}`}
                    type="button"
                  >
                    {canCreate && band.height > 22 && (
                      <span className="flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                        <Plus size={11} /> Agendar
                      </span>
                    )}
                  </button>
                );
              })}

              {/* Bloqueos y periodos fuera de jornada */}
              {dayBlocks.map((block) => {
                const band = bandFor(
                  block.startAt,
                  block.endAt,
                  column.day,
                  startHour,
                  endHour
                );
                if (!band) {
                  return null;
                }
                return (
                  <div
                    className="absolute inset-x-[3px] overflow-hidden rounded-sm border border-border/70 px-1.5 py-0.5 text-[10px] text-muted-foreground"
                    key={`${block.id}-${columnKey}`}
                    style={{
                      top: band.top + 1,
                      height: Math.max(band.height - 2, 14),
                      backgroundImage:
                        "repeating-linear-gradient(45deg, rgba(120,120,130,0.16) 0 6px, transparent 6px 12px)",
                    }}
                    title={`Bloqueado: ${block.reason}`}
                  >
                    <span className="truncate">Bloqueado · {block.reason}</span>
                  </div>
                );
              })}

              {/* Citas, repartidas en carriles cuando se cruzan */}
              {placed.map(({ item, lane }) => {
                if (lane >= MAX_LANES && !expanded) {
                  return null;
                }
                const band = bandFor(
                  item.scheduledAt,
                  endOfAppointment(item),
                  column.day,
                  startHour,
                  endHour
                );
                if (!band) {
                  return null;
                }
                const lanes = expanded ? laneCount : visibleLanes;
                const width = 100 / lanes;
                return (
                  <AppointmentCard
                    density={
                      band.height < 30
                        ? "tiny"
                        : band.height < 52
                          ? "compact"
                          : "full"
                    }
                    item={item}
                    key={item.appointmentId}
                    onSelect={onSelect}
                    selected={selectedId === item.appointmentId}
                    style={{
                      top: band.top + 1,
                      height: Math.max(band.height - 2, 18),
                      left: `calc(${lane * width}% + 3px)`,
                      width: `calc(${width}% - 6px)`,
                    }}
                  />
                );
              })}

              {overflow.length > 0 && !expanded && (
                <button
                  className="absolute right-1 bottom-1 z-10 rounded-sm border bg-background px-1.5 py-0.5 font-medium text-[10px] shadow-sm hover:bg-muted"
                  onClick={() => setExpandedKey(columnKey)}
                  type="button"
                >
                  +{overflow.length} citas
                </button>
              )}
              {expanded && (
                <button
                  className="absolute right-1 bottom-1 z-10 rounded-sm border bg-background px-1.5 py-0.5 font-medium text-[10px] shadow-sm hover:bg-muted"
                  onClick={() => setExpandedKey(null)}
                  type="button"
                >
                  Contraer
                </button>
              )}

              {/* Indicador de hora actual */}
              {nowBand !== null && (
                <span className="sr-only">Hora actual: {formatTime(now)}</span>
              )}
              {nowBand !== null && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 z-20 flex items-center"
                  style={{ top: nowBand }}
                  title={`Hora actual ${formatTime(now)}`}
                >
                  <span className="-ml-1 size-2 rounded-full bg-red-500" />
                  <span className="h-px flex-1 bg-red-500" />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Etiqueta «Lun 24» para las cabeceras de la vista Semana. */
export function weekColumnTitle(day: Date): string {
  const weekday = day
    .toLocaleDateString("es-CO", { weekday: "short" })
    .replace(".", "");
  return `${weekday.charAt(0).toUpperCase()}${weekday.slice(1)} ${day.getDate()}`;
}
