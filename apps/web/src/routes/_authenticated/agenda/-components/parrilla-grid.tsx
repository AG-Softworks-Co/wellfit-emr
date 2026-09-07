import { cn } from "@ibt-his-platform/ui/lib/utils";
import { CalendarOff, Plus } from "lucide-react";
import { useMemo } from "react";

import { formatTime } from "./agenda-shared";

const MS_DAY = 86_400_000;
const MS_HOUR = 3_600_000;
const HOUR_HEIGHT = 42;
const DEFAULT_START_HOUR = 7;
const DEFAULT_END_HOUR = 19;
/** Franja mínima para que la etiqueta quepa sin recortarse. */
const LABEL_MIN_HEIGHT = 26;
const APPOINTMENT_MIN_HEIGHT = 34;
const APPOINTMENT_REASON_MIN_HEIGHT = 46;
/** Margen lateral de la columna de citas, en porcentaje del ancho del dia. */
const COLUMN_GUTTER_PERCENT = 4;

const DAY_SHORT = ["LUN", "MAR", "MIÉ", "JUE", "VIE", "SÁB", "DOM"];

function hatch(color: string): string {
  return `repeating-linear-gradient(45deg, ${color} 0 6px, transparent 6px 12px)`;
}

export interface GridAppointment {
  endAt: Date;
  id: string;
  /** Motivo o especialidad: la línea de contexto de la tarjeta. */
  reason: string | null;
  startAt: Date;
  status: string;
  title: string;
}

export interface GridBlock {
  endAt: Date;
  id: string;
  reason: string;
  startAt: Date;
}

/** Un turno de la jornada, ya resuelto a instantes de un día concreto. */
export interface GridShift {
  endAt: Date;
  label: string;
  startAt: Date;
}

export interface GridDay {
  appointments: GridAppointment[];
  blocks: GridBlock[];
  date: Date;
  /** Turnos propuestos por la edición en curso, dibujados como vista previa. */
  preview: GridShift[];
  /** Turnos configurados. Vacío = el día no tiene jornada. */
  shifts: GridShift[];
}

interface Band {
  height: number;
  top: number;
}

function dayStartOf(date: Date): Date {
  const start = new Date(date);
  start.setHours(0, 0, 0, 0);
  return start;
}

function bandFor(
  startAt: Date,
  endAt: Date,
  day: Date,
  startHour: number,
  endHour: number
): Band | null {
  const dayStart = dayStartOf(day).getTime();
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
  if (bottom - top <= 0) {
    return null;
  }
  return { top, height: bottom - top };
}

/**
 * El hueco entre dos turnos tiene nombre propio en el mostrador: si cae sobre
 * el mediodía es el almuerzo; si no, es un descanso sin más.
 */
function gapLabel(startAt: Date): string {
  const hour = startAt.getHours() + startAt.getMinutes() / 60;
  return hour >= 11 && hour <= 15 ? "Almuerzo" : "Descanso";
}

/** Huecos entre turnos consecutivos del mismo día. */
function buildGaps(
  shifts: readonly GridShift[]
): Array<{ endAt: Date; startAt: Date }> {
  const sorted = [...shifts].sort(
    (a, b) => a.startAt.getTime() - b.startAt.getTime()
  );
  const gaps: Array<{ endAt: Date; startAt: Date }> = [];
  for (let index = 1; index < sorted.length; index++) {
    const previous = sorted[index - 1];
    const current = sorted[index];
    if (previous && current && current.startAt > previous.endAt) {
      gaps.push({ startAt: previous.endAt, endAt: current.startAt });
    }
  }
  return gaps;
}

/**
 * Reparto horizontal de citas que se pisan.
 *
 * Con sobrecupo o con parrillas superpuestas dos citas pueden ocupar la misma
 * franja; dibujarlas una encima de otra escondería a un paciente. Se agrupan
 * los solapes y cada cita recibe su columna dentro del grupo.
 */
function layoutAppointments(
  appointments: readonly GridAppointment[]
): Array<{ column: number; columns: number; item: GridAppointment }> {
  const sorted = [...appointments].sort(
    (a, b) => a.startAt.getTime() - b.startAt.getTime()
  );
  const placed: Array<{
    column: number;
    columns: number;
    item: GridAppointment;
  }> = [];
  let cluster: typeof placed = [];
  let columnEnds: number[] = [];
  let clusterEnd = 0;

  const closeCluster = () => {
    for (const entry of cluster) {
      entry.columns = columnEnds.length;
    }
    cluster = [];
    columnEnds = [];
    clusterEnd = 0;
  };

  for (const item of sorted) {
    // Un hueco real cierra el grupo: sin solape no hay por qué estrechar nada.
    if (cluster.length > 0 && item.startAt.getTime() >= clusterEnd) {
      closeCluster();
    }
    let column = columnEnds.findIndex((end) => end <= item.startAt.getTime());
    if (column === -1) {
      column = columnEnds.length;
    }
    columnEnds[column] = item.endAt.getTime();
    const entry = { column, columns: 1, item };
    cluster.push(entry);
    placed.push(entry);
    clusterEnd = Math.max(clusterEnd, item.endAt.getTime());
  }
  closeCluster();

  return placed;
}

/** Ventana horaria visible, ajustada a lo que realmente hay en la semana. */
function useHourWindow(days: readonly GridDay[]) {
  return useMemo(() => {
    let min = DEFAULT_START_HOUR;
    let max = DEFAULT_END_HOUR;
    const stretch = (startAt: Date, endAt: Date) => {
      min = Math.min(min, startAt.getHours());
      const rawEnd = endAt.getHours() + (endAt.getMinutes() > 0 ? 1 : 0);
      max = Math.max(max, rawEnd === 0 ? 24 : rawEnd);
    };
    for (const day of days) {
      for (const shift of [...day.shifts, ...day.preview]) {
        stretch(shift.startAt, shift.endAt);
      }
      for (const item of day.appointments) {
        stretch(item.startAt, item.endAt);
      }
      for (const block of day.blocks) {
        stretch(block.startAt, block.endAt);
      }
    }
    return { startHour: Math.max(0, min), endHour: Math.min(24, max) };
  }, [days]);
}

/**
 * Rejilla semanal del maestro de agenda.
 *
 * Separa tres conceptos que antes se veían iguales: la **jornada** (bandas
 * continuas, sin repetir el nombre del profesional en cada media hora), las
 * **citas** (tarjetas individuales, lo único que lleva nombre de paciente) y
 * los **bloqueos** (trama diagonal con su motivo). Un día sin jornada lo dice
 * explícitamente en vez de aparecer vacío, que es indistinguible de un fallo.
 */
export function ParrillaGrid({
  days,
  onSelectAppointment,
  onAddShift,
  showPreview,
}: {
  days: GridDay[];
  onAddShift?: (day: Date) => void;
  onSelectAppointment?: (appointment: GridAppointment, anchor: DOMRect) => void;
  showPreview: boolean;
}) {
  const { startHour, endHour } = useHourWindow(days);
  const hours = useMemo(
    () => Array.from({ length: endHour - startHour }, (_, i) => startHour + i),
    [endHour, startHour]
  );
  const gridHeight = (endHour - startHour) * HOUR_HEIGHT;
  const now = new Date();

  return (
    <div className="overflow-x-auto" data-testid="parrilla-grid">
      <div className="flex min-w-[880px]">
        <div className="w-[62px] shrink-0 border-r">
          <div className="h-[52px] border-b px-2 py-2 text-[11px] text-muted-foreground">
            Hora
          </div>
          <div className="relative" style={{ height: gridHeight }}>
            {hours.map((hour, index) => (
              <span
                className="absolute right-2 text-[11px] text-muted-foreground tabular-nums"
                key={hour}
                style={{ top: index * HOUR_HEIGHT - 6 }}
              >
                {String(hour).padStart(2, "0")}:00
              </span>
            ))}
          </div>
        </div>

        {days.map((day) => (
          <DayColumn
            day={day}
            endHour={endHour}
            gridHeight={gridHeight}
            hours={hours}
            key={day.date.toISOString()}
            now={now}
            onAddShift={onAddShift}
            onSelectAppointment={onSelectAppointment}
            showPreview={showPreview}
            startHour={startHour}
          />
        ))}
      </div>
    </div>
  );
}

function DayColumn({
  day,
  endHour,
  gridHeight,
  hours,
  now,
  onAddShift,
  onSelectAppointment,
  showPreview,
  startHour,
}: {
  day: GridDay;
  endHour: number;
  gridHeight: number;
  hours: number[];
  now: Date;
  onAddShift?: (day: Date) => void;
  onSelectAppointment?: (appointment: GridAppointment, anchor: DOMRect) => void;
  showPreview: boolean;
  startHour: number;
}) {
  const isToday = day.date.toDateString() === now.toDateString();
  const weekdayIndex = (day.date.getDay() + 6) % 7;
  const hasShifts = day.shifts.length > 0;
  const gaps = useMemo(() => buildGaps(day.shifts), [day.shifts]);
  const laidOut = useMemo(
    () => layoutAppointments(day.appointments),
    [day.appointments]
  );
  const nowOffset =
    isToday && now.getHours() >= startHour && now.getHours() < endHour
      ? (now.getHours() + now.getMinutes() / 60 - startHour) * HOUR_HEIGHT
      : null;

  return (
    <div
      className={cn(
        "min-w-0 flex-1 border-r last:border-r-0",
        !hasShifts && "bg-muted/25"
      )}
      data-testid="parrilla-day"
    >
      <div
        className={cn(
          "flex h-[52px] flex-col items-center justify-center border-b",
          isToday && "bg-primary/10"
        )}
      >
        <span className="font-semibold text-[10px] text-muted-foreground uppercase tracking-wider">
          {DAY_SHORT[weekdayIndex]}
        </span>
        <span
          className={cn(
            "font-semibold text-sm",
            isToday &&
              "flex size-6 items-center justify-center rounded-full bg-primary text-primary-foreground"
          )}
        >
          {day.date.getDate()}
        </span>
      </div>

      <div className="relative" style={{ height: gridHeight }}>
        {hours.map((hour, index) => (
          <div
            className="absolute inset-x-0 border-border/60 border-t"
            key={hour}
            style={{ top: index * HOUR_HEIGHT }}
          />
        ))}

        {day.shifts.map((shift) => {
          const band = bandFor(
            shift.startAt,
            shift.endAt,
            day.date,
            startHour,
            endHour
          );
          if (!band) {
            return null;
          }
          return (
            <div
              className="absolute inset-x-[3px] rounded-sm border border-emerald-500/35 bg-emerald-500/10"
              data-testid="parrilla-shift"
              key={`shift-${shift.startAt.toISOString()}`}
              style={{ top: band.top, height: band.height }}
            >
              {band.height >= LABEL_MIN_HEIGHT && (
                <span className="block px-2 pt-1 text-[10px] text-emerald-700 leading-tight dark:text-emerald-300">
                  Jornada disponible · {formatTime(shift.startAt)}–
                  {formatTime(shift.endAt)}
                </span>
              )}
            </div>
          );
        })}

        {gaps.map((gap) => {
          const band = bandFor(
            gap.startAt,
            gap.endAt,
            day.date,
            startHour,
            endHour
          );
          if (!band) {
            return null;
          }
          return (
            <div
              className="absolute inset-x-[3px] flex items-center justify-center rounded-sm bg-muted/70 text-[10px] text-muted-foreground"
              key={`gap-${gap.startAt.toISOString()}`}
              style={{ top: band.top, height: band.height }}
            >
              {band.height >= LABEL_MIN_HEIGHT &&
                `${gapLabel(gap.startAt)} · No disponible`}
            </div>
          );
        })}

        {showPreview &&
          day.preview.map((shift) => {
            const band = bandFor(
              shift.startAt,
              shift.endAt,
              day.date,
              startHour,
              endHour
            );
            if (!band) {
              return null;
            }
            return (
              <div
                className="pointer-events-none absolute inset-x-[3px] rounded-sm border-2 border-primary border-dashed bg-primary/5"
                data-testid="parrilla-preview"
                key={`preview-${shift.startAt.toISOString()}`}
                style={{ top: band.top, height: band.height }}
              >
                {band.height >= LABEL_MIN_HEIGHT && (
                  <span className="block px-2 pt-1 text-[10px] text-primary">
                    Vista previa
                  </span>
                )}
              </div>
            );
          })}

        {day.blocks.map((block) => {
          const band = bandFor(
            block.startAt,
            block.endAt,
            day.date,
            startHour,
            endHour
          );
          if (!band) {
            return null;
          }
          return (
            <div
              className="absolute inset-x-[3px] overflow-hidden rounded-sm border border-red-500/40 bg-red-500/5"
              data-testid="parrilla-block"
              key={`block-${block.id}`}
              style={{ top: band.top, height: band.height }}
            >
              <span
                className="absolute inset-0"
                style={{ backgroundImage: hatch("rgba(239,68,68,0.28)") }}
              />
              {band.height >= LABEL_MIN_HEIGHT && (
                <span className="relative block px-2 pt-1 text-[10px] text-red-700 leading-tight dark:text-red-300">
                  {formatTime(block.startAt)}–{formatTime(block.endAt)}
                  <br />
                  Bloqueo · {block.reason}
                </span>
              )}
            </div>
          );
        })}

        {laidOut.map(({ column, columns, item }) => {
          const band = bandFor(
            item.startAt,
            item.endAt,
            day.date,
            startHour,
            endHour
          );
          if (!band) {
            return null;
          }
          const width = (100 - COLUMN_GUTTER_PERCENT) / columns;
          return (
            <button
              className="absolute overflow-hidden rounded-sm border border-primary/45 bg-primary/10 px-2 py-1 text-left transition-colors hover:bg-primary/20"
              data-testid="parrilla-appointment"
              key={item.id}
              onClick={(event) =>
                onSelectAppointment?.(
                  item,
                  event.currentTarget.getBoundingClientRect()
                )
              }
              style={{
                height: Math.max(band.height, APPOINTMENT_MIN_HEIGHT),
                left: `${COLUMN_GUTTER_PERCENT / 2 + column * width}%`,
                top: band.top,
                width: `${width}%`,
              }}
              type="button"
            >
              <span className="block font-semibold text-[10px] text-primary tabular-nums">
                {formatTime(item.startAt)}
              </span>
              <span className="block truncate font-medium text-[11px] leading-tight">
                {item.title}
              </span>
              {band.height >= APPOINTMENT_REASON_MIN_HEIGHT && (
                <span className="block truncate text-[10px] text-muted-foreground">
                  {item.reason ?? "Consulta"}
                </span>
              )}
            </button>
          );
        })}

        {!hasShifts && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-2 text-center">
            <CalendarOff className="text-muted-foreground/60" size={20} />
            <span className="text-[11px] text-muted-foreground leading-tight">
              Sin jornada
              <br />
              configurada
            </span>
            {onAddShift && (
              <button
                className="inline-flex items-center gap-1 rounded-sm border bg-background px-2 py-1 text-[11px] hover:bg-muted"
                onClick={() => onAddShift(day.date)}
                type="button"
              >
                <Plus size={12} /> Agregar jornada
              </button>
            )}
          </div>
        )}

        {nowOffset !== null && (
          <div
            className="pointer-events-none absolute inset-x-0 z-10 border-red-500 border-t-2"
            style={{ top: nowOffset }}
          >
            <span className="absolute left-0 -translate-y-1/2 rounded-sm bg-red-500 px-1 font-semibold text-[9px] text-white tabular-nums">
              {formatTime(now)}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
