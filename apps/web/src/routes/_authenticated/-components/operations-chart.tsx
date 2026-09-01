import { cn } from "@ibt-his-platform/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { ExternalLink } from "lucide-react";
import { useMemo, useState } from "react";

import {
  formatClock,
  OPERATION_SERIES,
  type OperationSeriesKey,
} from "./dashboard-model";

export interface HourlyBucket {
  completed: number;
  hour: number;
  inAttention: number;
  scheduled: number;
  waiting: number;
}

export interface SpecialtyBucket {
  booked: number;
  freeSlots: number;
  specialtyName: string;
  total: number;
}

const CHART_HEIGHT = 190;
const AXIS_WIDTH = 26;
const BAR_GAP = 6;

/** Redondea el máximo del eje a un múltiplo legible. */
function axisMax(values: readonly number[]): number {
  const peak = Math.max(1, ...values);
  const step = peak <= 10 ? 5 : peak <= 40 ? 10 : 20;
  return Math.ceil(peak / step) * step;
}

/**
 * Gráfico «Operación de hoy» en SVG inline: el proyecto no incorpora librería
 * de charts y el brief pide no añadir infraestructura innecesaria.
 * La misma información se expone en una tabla para lectores de pantalla.
 */
export function OperationsTimelineChart({
  agendaHref,
  byHour,
  bySpecialty,
  onSelectHour,
}: {
  agendaHref: string;
  byHour: readonly HourlyBucket[];
  bySpecialty: readonly SpecialtyBucket[];
  onSelectHour: (hour: number) => void;
}) {
  const [mode, setMode] = useState<"hour" | "specialty">("hour");
  const [hidden, setHidden] = useState<Set<OperationSeriesKey>>(new Set());
  const [hover, setHover] = useState<number | null>(null);
  const now = new Date();

  const visibleSeries = OPERATION_SERIES.filter((s) => !hidden.has(s.key));

  const totals = useMemo(
    () =>
      byHour.map((bucket) =>
        visibleSeries.reduce((sum, s) => sum + bucket[s.key], 0)
      ),
    [byHour, visibleSeries]
  );
  const max = axisMax(
    mode === "hour" ? totals : bySpecialty.map((s) => s.total)
  );

  const toggle = (key: OperationSeriesKey) => {
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  return (
    <section
      aria-label="Operación de hoy"
      className="flex min-w-0 flex-col rounded-xl border bg-card shadow-sm"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
        <h2 className="font-semibold text-[15px]">Operación de hoy</h2>
        <div className="flex items-center gap-2">
          <div
            aria-label="Agrupación del gráfico"
            className="flex overflow-hidden rounded-lg border"
            role="tablist"
          >
            {(["hour", "specialty"] as const).map((value) => (
              <button
                aria-selected={mode === value}
                className={cn(
                  "px-3 py-1 font-medium text-xs transition-colors",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  mode === value
                    ? "bg-primary text-primary-foreground"
                    : "bg-background text-muted-foreground hover:bg-muted"
                )}
                key={value}
                onClick={() => setMode(value)}
                role="tab"
                type="button"
              >
                {value === "hour" ? "Por hora" : "Por especialidad"}
              </button>
            ))}
          </div>
          <Link
            className="flex items-center gap-1 rounded-sm px-1 py-0.5 font-medium text-primary text-xs hover:underline"
            to={agendaHref}
          >
            Ver agenda
            <ExternalLink size={12} />
          </Link>
        </div>
      </header>

      <div className="flex min-w-0 flex-1 gap-4 p-4">
        <ul className="hidden shrink-0 flex-col gap-1.5 pt-1 sm:flex">
          {OPERATION_SERIES.map((series) => (
            <li key={series.key}>
              <button
                aria-pressed={!hidden.has(series.key)}
                className={cn(
                  "flex items-center gap-1.5 rounded-sm px-1 py-0.5 text-[11px] transition-opacity",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  hidden.has(series.key) && "opacity-40"
                )}
                onClick={() => toggle(series.key)}
                type="button"
              >
                <span className={cn("size-2.5 rounded-full", series.dot)} />
                {series.label}
              </button>
            </li>
          ))}
        </ul>

        <div className="min-w-0 flex-1">
          {mode === "hour" ? (
            <HourChart
              byHour={byHour}
              hover={hover}
              max={max}
              now={now}
              onHover={setHover}
              onSelectHour={onSelectHour}
              visibleSeries={visibleSeries}
            />
          ) : (
            <SpecialtyChart bySpecialty={bySpecialty} max={max} />
          )}
        </div>
      </div>

      <p className="border-t px-4 py-2 text-[11px] text-muted-foreground">
        La línea punteada indica la hora actual ({formatClock(now)}).
      </p>

      {/* Alternativa textual del gráfico para lectores de pantalla. */}
      <table className="sr-only">
        <caption>Operación de hoy por hora</caption>
        <thead>
          <tr>
            <th scope="col">Hora</th>
            {OPERATION_SERIES.map((s) => (
              <th key={s.key} scope="col">
                {s.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {byHour.map((bucket) => (
            <tr key={bucket.hour}>
              <th scope="row">{String(bucket.hour).padStart(2, "0")}:00</th>
              {OPERATION_SERIES.map((s) => (
                <td key={s.key}>{bucket[s.key]}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function HourChart({
  byHour,
  hover,
  max,
  now,
  onHover,
  onSelectHour,
  visibleSeries,
}: {
  byHour: readonly HourlyBucket[];
  hover: number | null;
  max: number;
  now: Date;
  onHover: (hour: number | null) => void;
  onSelectHour: (hour: number) => void;
  visibleSeries: readonly (typeof OPERATION_SERIES)[number][];
}) {
  if (byHour.length === 0) {
    return (
      <p className="py-12 text-center text-muted-foreground text-xs">
        No hay citas programadas para la sede y fecha seleccionadas.
      </p>
    );
  }

  const nowHour = now.getHours() + now.getMinutes() / 60;
  const first = byHour[0].hour;
  const last = byHour.at(-1)?.hour ?? first;
  const nowRatio =
    nowHour >= first && nowHour <= last + 1
      ? ((nowHour - first) / (last - first + 1)) * 100
      : null;

  return (
    <div className="relative">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 flex w-6 flex-col justify-between text-[10px] text-muted-foreground tabular-nums"
        style={{ height: CHART_HEIGHT }}
      >
        <span>{max}</span>
        <span>{Math.round(max / 2)}</span>
        <span>0</span>
      </div>

      <div
        className="relative ml-6 flex items-end gap-[6px]"
        style={{ height: CHART_HEIGHT }}
      >
        {[0, 0.5, 1].map((ratio) => (
          <span
            aria-hidden="true"
            className="absolute inset-x-0 border-border/60 border-t"
            key={ratio}
            style={{ bottom: `${ratio * 100}%` }}
          />
        ))}

        {nowRatio !== null && (
          <span
            aria-hidden="true"
            className="absolute inset-y-0 z-10 border-primary border-l border-dashed"
            style={{ left: `${nowRatio}%` }}
          >
            <span className="absolute -top-1 -translate-x-1/2 rounded bg-primary px-1 py-0.5 font-medium text-[10px] text-primary-foreground">
              {formatClock(now)}
            </span>
          </span>
        )}

        {byHour.map((bucket) => {
          const total = visibleSeries.reduce(
            (sum, s) => sum + bucket[s.key],
            0
          );
          return (
            <button
              aria-label={`${String(bucket.hour).padStart(2, "0")}:00 — ${total} citas. Abrir la agenda de esa hora.`}
              className="group relative flex h-full flex-1 cursor-pointer flex-col justify-end rounded-t focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              key={bucket.hour}
              onBlur={() => onHover(null)}
              onClick={() => onSelectHour(bucket.hour)}
              onFocus={() => onHover(bucket.hour)}
              onMouseEnter={() => onHover(bucket.hour)}
              onMouseLeave={() => onHover(null)}
              type="button"
            >
              {visibleSeries.map((series) => {
                const value = bucket[series.key];
                if (value === 0) {
                  return null;
                }
                return (
                  <span
                    className="block w-full first:rounded-t"
                    key={series.key}
                    style={{
                      backgroundColor: series.fill,
                      height: `${(value / max) * 100}%`,
                    }}
                  />
                );
              })}

              {hover === bucket.hour && (
                <span className="absolute bottom-full left-1/2 z-20 mb-1 w-max -translate-x-1/2 rounded-lg border bg-popover p-2 text-left shadow-lg">
                  <span className="block font-semibold text-xs">
                    {String(bucket.hour).padStart(2, "0")}:00
                  </span>
                  {OPERATION_SERIES.map((series) => (
                    <span
                      className="flex items-center gap-1.5 text-[11px]"
                      key={series.key}
                    >
                      <span className={cn("size-2 rounded-full", series.dot)} />
                      {series.label}
                      <span className="ml-auto pl-3 font-medium tabular-nums">
                        {bucket[series.key]}
                      </span>
                    </span>
                  ))}
                  <span className="mt-1 block border-t pt-1 font-semibold text-[11px]">
                    Total {total} citas
                  </span>
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div
        className="ml-6 flex gap-[6px] pt-1.5 text-[10px] text-muted-foreground tabular-nums"
        style={{ minWidth: 0 }}
      >
        {byHour.map((bucket) => (
          <span className="flex-1 text-center" key={bucket.hour}>
            {String(bucket.hour).padStart(2, "0")}:00
          </span>
        ))}
      </div>
    </div>
  );
}

function SpecialtyChart({
  bySpecialty,
  max,
}: {
  bySpecialty: readonly SpecialtyBucket[];
  max: number;
}) {
  if (bySpecialty.length === 0) {
    return (
      <p className="py-12 text-center text-muted-foreground text-xs">
        No hay cupos generados para la sede y fecha seleccionadas.
      </p>
    );
  }

  return (
    <ul className="space-y-2.5" style={{ minHeight: CHART_HEIGHT }}>
      {bySpecialty.map((item) => (
        <li key={item.specialtyName}>
          <p className="flex items-center justify-between text-xs">
            <span className="truncate">{item.specialtyName}</span>
            <span className="shrink-0 pl-2 text-muted-foreground tabular-nums">
              {item.booked}/{item.total}
            </span>
          </p>
          <span className="mt-1 block h-2.5 overflow-hidden rounded-full bg-muted">
            <span
              className="block h-full rounded-full bg-teal-600"
              style={{ width: `${(item.booked / max) * 100}%` }}
            />
          </span>
        </li>
      ))}
    </ul>
  );
}

export { AXIS_WIDTH, BAR_GAP };
