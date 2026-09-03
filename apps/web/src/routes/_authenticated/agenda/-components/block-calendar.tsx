import { cn } from "@ibt-his-platform/ui/lib/utils";
import { useCallback, useEffect, useMemo, useRef } from "react";

import { EXCEPTION_TYPE_LABELS, formatTime } from "./agenda-shared";

const MS_HOUR = 3_600_000;
const MS_DAY = 86_400_000;
const HOUR_HEIGHT = 46;
const SNAP_MINUTES = 15;
/** Cupos separados por menos de esto se dibujan como una sola franja continua. */
const MERGE_TOLERANCE_MS = 20 * 60_000;
const DEFAULT_START_HOUR = 7;
const DEFAULT_END_HOUR = 19;

/** Trama diagonal usada por bloqueos y por la franja de seleccion. */
function hatch(color: string): string {
  return `repeating-linear-gradient(45deg, ${color} 0 6px, transparent 6px 12px)`;
}

export interface CalendarSlot {
  endAt: Date;
  id: string;
  patientName: string | null;
  practitionerName: string | null;
  startAt: Date;
  status: string;
}

export interface CalendarException {
  endAt: Date;
  exceptionType: string;
  id: string;
  practitionerName: string | null;
  reason: string;
  startAt: Date;
}

export interface DraftRange {
  endAt: Date;
  startAt: Date;
}

interface Band {
  height: number;
  top: number;
}

/** «Lun 24 ago»: solo el día de la semana va en mayúscula inicial. */
function dayHeaderLabel(day: Date): string {
  const weekday = day
    .toLocaleDateString("es-PE", { weekday: "short" })
    .replace(".", "");
  const month = day
    .toLocaleDateString("es-PE", { month: "short" })
    .replace(".", "");
  return `${weekday.charAt(0).toUpperCase()}${weekday.slice(1)} ${day.getDate()} ${month}`;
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
  const rawTop = ((from - dayStart) / MS_HOUR - startHour) * HOUR_HEIGHT;
  const rawBottom = ((to - dayStart) / MS_HOUR - startHour) * HOUR_HEIGHT;
  const gridHeight = (endHour - startHour) * HOUR_HEIGHT;
  const top = Math.max(0, rawTop);
  const bottom = Math.min(gridHeight, rawBottom);
  if (bottom - top <= 0) {
    return null;
  }
  return { top, height: bottom - top };
}

function mergeRanges(
  ranges: ReadonlyArray<{ endAt: Date; startAt: Date }>
): Array<{ endAt: Date; startAt: Date }> {
  const sorted = [...ranges].sort(
    (a, b) => a.startAt.getTime() - b.startAt.getTime()
  );
  const merged: Array<{ endAt: Date; startAt: Date }> = [];
  for (const range of sorted) {
    const last = merged.at(-1);
    if (
      last &&
      range.startAt.getTime() - last.endAt.getTime() <= MERGE_TOLERANCE_MS
    ) {
      if (range.endAt.getTime() > last.endAt.getTime()) {
        last.endAt = range.endAt;
      }
      continue;
    }
    merged.push({ startAt: range.startAt, endAt: range.endAt });
  }
  return merged;
}

/** Ventana horaria visible: se ajusta a los datos del rango consultado. */
function useHourWindow(
  slots: readonly CalendarSlot[],
  exceptions: readonly CalendarException[],
  draft: DraftRange | null
) {
  return useMemo(() => {
    let min = DEFAULT_START_HOUR;
    let max = DEFAULT_END_HOUR;
    const consider = (startAt: Date, endAt: Date) => {
      min = Math.min(min, startAt.getHours());
      const endHour = endAt.getHours() + (endAt.getMinutes() > 0 ? 1 : 0);
      max = Math.max(max, endHour === 0 ? 24 : endHour);
    };
    for (const slot of slots) {
      consider(slot.startAt, slot.endAt);
    }
    for (const item of exceptions) {
      consider(item.startAt, item.endAt);
    }
    if (draft) {
      consider(draft.startAt, draft.endAt);
    }
    return { startHour: Math.max(0, min), endHour: Math.min(24, max) };
  }, [slots, exceptions, draft]);
}

export function BlockCalendar({
  days,
  slots,
  exceptions,
  draft,
  editable,
  onDraftChange,
  onExceptionClick,
}: {
  days: Date[];
  draft: DraftRange | null;
  editable: boolean;
  exceptions: readonly CalendarException[];
  onDraftChange: (range: DraftRange | null) => void;
  onExceptionClick: (exceptionId: string) => void;
  slots: readonly CalendarSlot[];
}) {
  const { startHour, endHour } = useHourWindow(slots, exceptions, draft);
  const hours = useMemo(
    () => Array.from({ length: endHour - startHour }, (_, i) => startHour + i),
    [startHour, endHour]
  );
  const gridHeight = hours.length * HOUR_HEIGHT;
  const dragRef = useRef<{
    anchorMinutes: number;
    columnTop: number;
    day: Date;
  } | null>(null);

  const byDay = useMemo(() => {
    const map = new Map<
      string,
      { available: CalendarSlot[]; booked: CalendarSlot[]; minutes: number }
    >();
    for (const day of days) {
      map.set(day.toDateString(), { available: [], booked: [], minutes: 0 });
    }
    for (const slot of slots) {
      const bucket = map.get(slot.startAt.toDateString());
      if (!bucket) {
        continue;
      }
      bucket.minutes +=
        (slot.endAt.getTime() - slot.startAt.getTime()) / 60_000;
      if (slot.status === "booked") {
        bucket.booked.push(slot);
      } else if (slot.status === "available") {
        bucket.available.push(slot);
      }
    }
    return map;
  }, [days, slots]);

  const minutesAt = useCallback(
    (clientY: number, columnTop: number): number => {
      const raw = ((clientY - columnTop) / HOUR_HEIGHT + startHour) * 60;
      const snapped = Math.round(raw / SNAP_MINUTES) * SNAP_MINUTES;
      return Math.min(Math.max(snapped, startHour * 60), endHour * 60);
    },
    [startHour, endHour]
  );

  const emit = useCallback(
    (day: Date, fromMinutes: number, toMinutes: number) => {
      const base = dayStartOf(day).getTime();
      onDraftChange({
        startAt: new Date(base + fromMinutes * 60_000),
        endAt: new Date(base + toMinutes * 60_000),
      });
    },
    [onDraftChange]
  );

  // El arrastre se sigue en `window`: así continúa aunque el puntero salga de
  // la columna o se suelte fuera de la rejilla.
  useEffect(() => {
    const handleMove = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) {
        return;
      }
      const minutes = minutesAt(event.clientY, drag.columnTop);
      const from = Math.min(drag.anchorMinutes, minutes);
      const to = Math.max(drag.anchorMinutes, minutes);
      emit(drag.day, from, Math.max(to, from + SNAP_MINUTES));
    };
    const handleUp = () => {
      dragRef.current = null;
    };
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", handleUp);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleUp);
    };
  }, [emit, minutesAt]);

  const handlePointerDown = (
    event: React.PointerEvent<HTMLDivElement>,
    day: Date
  ) => {
    if (!editable || event.button !== 0) {
      return;
    }
    const columnTop = event.currentTarget.getBoundingClientRect().top;
    const minutes = minutesAt(event.clientY, columnTop);
    dragRef.current = { day, anchorMinutes: minutes, columnTop };
    emit(day, minutes, Math.min(minutes + 60, endHour * 60));
  };

  const today = new Date().toDateString();

  return (
    <div className="overflow-x-auto rounded-sm border bg-card">
      <div
        className="grid min-w-[820px]"
        style={{
          gridTemplateColumns: `56px repeat(${days.length}, minmax(0, 1fr))`,
        }}
      >
        <div className="border-r border-b bg-muted/30" />
        {days.map((day) => {
          const bucket = byDay.get(day.toDateString());
          const isToday = day.toDateString() === today;
          const isDraftDay =
            draft !== null &&
            draft.startAt.toDateString() === day.toDateString();
          return (
            <div
              className={cn(
                "border-r border-b px-2 py-2 text-center last:border-r-0",
                isToday ? "bg-primary/10" : "bg-muted/30",
                isDraftDay && "bg-primary/15 ring-1 ring-primary/50 ring-inset"
              )}
              key={day.toISOString()}
            >
              <p
                className={cn(
                  "font-semibold text-[13px]",
                  isToday && "text-primary"
                )}
              >
                {dayHeaderLabel(day)}
              </p>
              <p className="text-[11px] text-muted-foreground">
                {bucket && bucket.minutes > 0
                  ? `${Math.round((bucket.minutes / 60) * 10) / 10} h`
                  : "sin agenda"}
              </p>
            </div>
          );
        })}

        <div
          className="relative border-r bg-muted/10"
          style={{ height: gridHeight }}
        >
          {hours.map((hour, index) => (
            <div
              className="absolute right-2 -translate-y-1/2 text-[11px] text-muted-foreground tabular-nums"
              key={hour}
              style={{ top: index * HOUR_HEIGHT }}
            >
              {String(hour).padStart(2, "0")}:00
            </div>
          ))}
        </div>

        {days.map((day) => {
          const bucket = byDay.get(day.toDateString());
          const availableBands = mergeRanges(bucket?.available ?? []);
          const dayExceptions = exceptions.filter(
            (item) =>
              bandFor(item.startAt, item.endAt, day, startHour, endHour) !==
              null
          );
          const draftBand =
            draft &&
            bandFor(draft.startAt, draft.endAt, day, startHour, endHour);

          return (
            <div
              className={cn(
                "relative border-r last:border-r-0",
                editable && "cursor-crosshair select-none"
              )}
              data-day={day.toDateString()}
              key={day.toISOString()}
              onPointerDown={(event) => handlePointerDown(event, day)}
              style={{ height: gridHeight }}
            >
              {hours.map((hour, index) => (
                <div
                  className="absolute inset-x-0 border-border/50 border-t"
                  key={hour}
                  style={{ top: index * HOUR_HEIGHT }}
                />
              ))}

              {availableBands.map((range) => {
                const band = bandFor(
                  range.startAt,
                  range.endAt,
                  day,
                  startHour,
                  endHour
                );
                if (!band) {
                  return null;
                }
                return (
                  <div
                    className="absolute inset-x-[3px] rounded-sm border border-emerald-500/25 bg-emerald-500/10"
                    key={`av-${range.startAt.toISOString()}`}
                    style={{ top: band.top, height: band.height }}
                  />
                );
              })}

              {(bucket?.booked ?? []).map((slot) => {
                const band = bandFor(
                  slot.startAt,
                  slot.endAt,
                  day,
                  startHour,
                  endHour
                );
                if (!band) {
                  return null;
                }
                return (
                  <div
                    className="absolute inset-x-[5px] overflow-hidden rounded-sm border border-blue-500/50 border-l-2 border-l-blue-600 bg-blue-500/10 px-1.5 py-0.5 text-[11px] leading-tight"
                    key={slot.id}
                    style={{
                      top: band.top + 1,
                      height: Math.max(band.height - 2, 16),
                    }}
                    title={`${slot.patientName ?? "Cita reservada"} - ${formatTime(slot.startAt)} a ${formatTime(slot.endAt)}`}
                  >
                    <p className="truncate font-medium text-blue-800 dark:text-blue-300">
                      {slot.patientName ?? "Cita reservada"}
                    </p>
                    <p className="truncate text-[10px] text-blue-700/80 dark:text-blue-400/80">
                      {formatTime(slot.startAt)} – {formatTime(slot.endAt)}
                    </p>
                  </div>
                );
              })}

              {dayExceptions.map((item) => {
                const band = bandFor(
                  item.startAt,
                  item.endAt,
                  day,
                  startHour,
                  endHour
                );
                if (!band) {
                  return null;
                }
                return (
                  <button
                    className="absolute inset-x-[3px] overflow-hidden rounded-sm border border-red-500/50 px-1.5 py-0.5 text-left text-[11px] leading-tight hover:border-red-600"
                    key={`${item.id}-${day.toISOString()}`}
                    onClick={() => onExceptionClick(item.id)}
                    onPointerDown={(event) => event.stopPropagation()}
                    style={{
                      top: band.top + 1,
                      height: Math.max(band.height - 2, 16),
                      backgroundImage: hatch("rgba(239,68,68,0.28)"),
                      backgroundColor: "rgba(239,68,68,0.06)",
                    }}
                    title={`${EXCEPTION_TYPE_LABELS[item.exceptionType] ?? item.exceptionType}: ${item.reason}`}
                    type="button"
                  >
                    <p className="truncate font-medium text-red-800 dark:text-red-300">
                      {item.reason}
                    </p>
                    <p className="truncate text-[10px] text-red-700/80 dark:text-red-400/80">
                      {formatTime(item.startAt)} – {formatTime(item.endAt)}
                    </p>
                  </button>
                );
              })}

              {draftBand && draft && (
                <div
                  className="pointer-events-none absolute inset-x-[2px] z-10 overflow-hidden rounded-sm border-2 border-red-600 px-1.5 py-0.5 text-[11px] leading-tight shadow-lg"
                  data-testid="draft-block"
                  style={{
                    top: draftBand.top,
                    height: Math.max(draftBand.height, 18),
                    backgroundImage: hatch("rgba(220,38,38,0.35)"),
                    backgroundColor: "rgba(254,226,226,0.85)",
                  }}
                >
                  <p className="truncate font-semibold text-red-800">
                    Nuevo bloqueo
                  </p>
                  <p className="truncate text-[10px] text-red-700">
                    {formatTime(draft.startAt)} – {formatTime(draft.endAt)}
                  </p>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function CalendarLegend() {
  return (
    <div className="flex flex-wrap items-center gap-4 px-1 text-[11px] text-muted-foreground">
      <span className="flex items-center gap-1.5">
        <span className="size-2.5 rounded-full bg-emerald-500" /> Disponible
      </span>
      <span className="flex items-center gap-1.5">
        <span className="size-2.5 rounded-full bg-blue-600" /> Cita programada
      </span>
      <span className="flex items-center gap-1.5">
        <span
          className="size-3 rounded-[2px] border border-red-500/60"
          style={{ backgroundImage: hatch("rgba(239,68,68,0.4)") }}
        />
        Bloqueado
      </span>
      <span className="flex items-center gap-1.5">
        <span className="size-3 rounded-[2px] border-2 border-red-600" />
        Selección actual
      </span>
    </div>
  );
}

const MONTH_WEEKDAYS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];

/** Vista mensual: densidad de citas, cupos y bloqueos por dia. */
export function BlockMonthGrid({
  days,
  slots,
  exceptions,
  onSelectDay,
}: {
  days: Date[];
  exceptions: readonly CalendarException[];
  onSelectDay: (day: Date) => void;
  slots: readonly CalendarSlot[];
}) {
  const stats = useMemo(() => {
    const map = new Map<
      string,
      { available: number; blocked: number; booked: number }
    >();
    for (const day of days) {
      map.set(day.toDateString(), { available: 0, blocked: 0, booked: 0 });
    }
    for (const slot of slots) {
      const bucket = map.get(slot.startAt.toDateString());
      if (!bucket) {
        continue;
      }
      if (slot.status === "booked") {
        bucket.booked++;
      } else if (slot.status === "available") {
        bucket.available++;
      } else if (slot.status === "blocked") {
        bucket.blocked++;
      }
    }
    return map;
  }, [days, slots]);

  const exceptionCount = useMemo(() => {
    const map = new Map<string, number>();
    for (const day of days) {
      const dayStart = dayStartOf(day).getTime();
      const dayEnd = dayStart + MS_DAY;
      const hits = exceptions.filter(
        (item) =>
          item.startAt.getTime() < dayEnd && item.endAt.getTime() > dayStart
      ).length;
      map.set(day.toDateString(), hits);
    }
    return map;
  }, [days, exceptions]);

  const today = new Date().toDateString();
  const monthOfGrid = days.at(Math.floor(days.length / 2))?.getMonth();

  return (
    <div className="overflow-hidden rounded-sm border bg-card">
      <div className="grid grid-cols-7 border-b bg-muted/30">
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
          const bucket = stats.get(key);
          const blocks = exceptionCount.get(key) ?? 0;
          const outside = day.getMonth() !== monthOfGrid;
          return (
            <button
              className={cn(
                "min-h-[92px] border-r border-b p-2 text-left transition-colors hover:bg-muted/50",
                outside && "bg-muted/20 text-muted-foreground/60",
                key === today && "bg-primary/5"
              )}
              key={day.toISOString()}
              onClick={() => onSelectDay(day)}
              type="button"
            >
              <span
                className={cn(
                  "font-semibold text-sm",
                  key === today && "text-primary"
                )}
              >
                {day.getDate()}
              </span>
              <span className="mt-1.5 flex flex-col gap-1">
                {blocks > 0 && (
                  <span className="inline-flex w-fit items-center gap-1 rounded-sm border border-red-500/40 bg-red-500/10 px-1.5 py-0.5 text-[10px] text-red-700 dark:text-red-300">
                    {blocks} bloqueo{blocks === 1 ? "" : "s"}
                  </span>
                )}
                {(bucket?.booked ?? 0) > 0 && (
                  <span className="inline-flex w-fit items-center gap-1 rounded-sm border border-blue-500/40 bg-blue-500/10 px-1.5 py-0.5 text-[10px] text-blue-700 dark:text-blue-300">
                    {bucket?.booked} cita{bucket?.booked === 1 ? "" : "s"}
                  </span>
                )}
                {(bucket?.available ?? 0) > 0 && (
                  <span className="inline-flex w-fit items-center gap-1 rounded-sm border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-700 dark:text-emerald-300">
                    {bucket?.available} cupos
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
