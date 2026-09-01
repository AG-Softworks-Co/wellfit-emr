import { Button } from "@ibt-his-platform/ui/components/button";
import { Input } from "@ibt-his-platform/ui/components/input";
import { cn } from "@ibt-his-platform/ui/lib/utils";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import {
  ageFrom,
  formatBirthDate,
  maskBirthDateInput,
  parseBirthDate,
} from "./patient-form-model";

const MONTHS = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
];

const WEEKDAYS = ["L", "M", "X", "J", "V", "S", "D"];
const DECADE_SPAN = 10;
const PANEL_WIDTH = 300;

type PickerTab = "day" | "month" | "year";

/**
 * Selector de fecha de nacimiento. Está optimizado para fechas lejanas: se
 * puede escribir directamente con máscara, saltar por décadas y elegir el año
 * de un golpe, sin retroceder mes a mes.
 */
export function BirthDatePicker({
  error,
  id,
  onChange,
  value,
}: {
  error?: string;
  id: string;
  onChange: (value: string) => void;
  value: string;
}) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<PickerTab>("year");
  const triggerRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState({ left: 0, top: 0 });

  const parsed = parseBirthDate(value);
  const today = useMemo(() => new Date(), []);
  const [draft, setDraft] = useState(() => parsed ?? new Date(1990, 0, 1));
  const [decadeStart, setDecadeStart] = useState(
    () => Math.floor((parsed ?? new Date(1990, 0, 1)).getFullYear() / 10) * 10
  );

  useEffect(() => {
    if (!open) {
      return;
    }
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      setPlacement({
        left: Math.min(rect.left, window.innerWidth - PANEL_WIDTH - 8),
        top: rect.bottom + 4,
      });
    }
    const handlePointer = (event: MouseEvent) => {
      if (
        !(
          panelRef.current?.contains(event.target as Node) ||
          triggerRef.current?.contains(event.target as Node)
        )
      ) {
        setOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointer);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handlePointer);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  const age = parsed ? ageFrom(parsed, today) : null;
  const futureDate = parsed !== null && parsed.getTime() > today.getTime();

  const openPicker = () => {
    const base = parsed ?? new Date(1990, 0, 1);
    setDraft(base);
    setDecadeStart(Math.floor(base.getFullYear() / 10) * 10);
    setTab(parsed ? "day" : "year");
    setOpen(true);
  };

  const apply = () => {
    onChange(formatBirthDate(draft));
    setOpen(false);
  };

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2" ref={triggerRef}>
        <div className="relative flex-1">
          <Input
            aria-describedby={error ? `${id}-error` : `${id}-age`}
            aria-invalid={Boolean(error)}
            className="pr-9"
            id={id}
            inputMode="numeric"
            onChange={(event) =>
              onChange(maskBirthDateInput(event.target.value))
            }
            placeholder="DD/MM/AAAA"
            value={value}
          />
          <button
            aria-label="Abrir el calendario para elegir la fecha de nacimiento"
            className="absolute top-1/2 right-1 flex size-7 -translate-y-1/2 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={openPicker}
            type="button"
          >
            <CalendarDays size={16} />
          </button>
        </div>
        <span
          className="w-16 shrink-0 text-muted-foreground text-xs"
          id={`${id}-age`}
        >
          {age !== null && !futureDate ? `${age} años` : ""}
        </span>
      </div>

      {error && (
        <p className="text-red-600 text-xs" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}

      {open &&
        createPortal(
          <div
            aria-label="Seleccionar fecha de nacimiento"
            className="fixed z-50 rounded-lg border bg-popover p-3 shadow-xl"
            ref={panelRef}
            role="dialog"
            style={{
              left: placement.left,
              top: placement.top,
              width: PANEL_WIDTH,
            }}
          >
            <div
              className="mb-2 flex overflow-hidden rounded-md border"
              role="tablist"
            >
              {(["day", "month", "year"] as PickerTab[]).map((value_) => (
                <button
                  aria-selected={tab === value_}
                  className={cn(
                    "flex-1 py-1 font-medium text-xs transition-colors",
                    tab === value_
                      ? "bg-primary text-primary-foreground"
                      : "bg-background text-muted-foreground hover:bg-muted"
                  )}
                  key={value_}
                  onClick={() => setTab(value_)}
                  role="tab"
                  type="button"
                >
                  {value_ === "day"
                    ? "Día"
                    : value_ === "month"
                      ? "Mes"
                      : "Año"}
                </button>
              ))}
            </div>

            <div className="mb-2 grid grid-cols-2 gap-2">
              <select
                aria-label="Mes"
                className="h-8 rounded-md border bg-background px-2 text-xs"
                onChange={(event) =>
                  setDraft(
                    new Date(
                      draft.getFullYear(),
                      Number(event.target.value),
                      Math.min(
                        draft.getDate(),
                        daysInMonth(
                          draft.getFullYear(),
                          Number(event.target.value)
                        )
                      ),
                      12
                    )
                  )
                }
                value={draft.getMonth()}
              >
                {MONTHS.map((month, index) => (
                  <option key={month} value={index}>
                    {month}
                  </option>
                ))}
              </select>
              <input
                aria-label="Ir al año"
                className="h-8 rounded-md border bg-background px-2 text-xs"
                inputMode="numeric"
                max={today.getFullYear()}
                min={1900}
                onChange={(event) => {
                  const year = Number(event.target.value);
                  if (year >= 1900 && year <= today.getFullYear()) {
                    setDraft(
                      new Date(year, draft.getMonth(), draft.getDate(), 12)
                    );
                    setDecadeStart(Math.floor(year / 10) * 10);
                  }
                }}
                type="number"
                value={draft.getFullYear()}
              />
            </div>

            {tab === "year" && (
              <YearGrid
                current={draft.getFullYear()}
                decadeStart={decadeStart}
                maxYear={today.getFullYear()}
                onDecadeChange={setDecadeStart}
                onSelect={(year) => {
                  setDraft(
                    new Date(year, draft.getMonth(), draft.getDate(), 12)
                  );
                  setTab("month");
                }}
              />
            )}

            {tab === "month" && (
              <div className="grid grid-cols-3 gap-1">
                {MONTHS.map((month, index) => (
                  <button
                    className={cn(
                      "rounded-md px-1 py-1.5 text-xs transition-colors hover:bg-muted",
                      draft.getMonth() === index &&
                        "bg-primary text-primary-foreground hover:bg-primary"
                    )}
                    key={month}
                    onClick={() => {
                      setDraft(
                        new Date(
                          draft.getFullYear(),
                          index,
                          draft.getDate(),
                          12
                        )
                      );
                      setTab("day");
                    }}
                    type="button"
                  >
                    {month.slice(0, 3)}
                  </button>
                ))}
              </div>
            )}

            {tab === "day" && (
              <DayGrid
                draft={draft}
                maxDate={today}
                onSelect={(day) =>
                  setDraft(
                    new Date(draft.getFullYear(), draft.getMonth(), day, 12)
                  )
                }
              />
            )}

            <p className="mt-2 text-[11px] text-muted-foreground">
              También puedes escribir DD/MM/AAAA
            </p>

            <div className="mt-2 flex gap-2">
              <Button
                className="flex-1"
                onClick={() => setOpen(false)}
                size="sm"
                type="button"
                variant="outline"
              >
                Cancelar
              </Button>
              <Button
                className="flex-1"
                onClick={apply}
                size="sm"
                type="button"
              >
                Aplicar
              </Button>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}

function daysInMonth(year: number, month: number): number {
  return new Date(year, month + 1, 0).getDate();
}

function YearGrid({
  current,
  decadeStart,
  maxYear,
  onDecadeChange,
  onSelect,
}: {
  current: number;
  decadeStart: number;
  maxYear: number;
  onDecadeChange: (start: number) => void;
  onSelect: (year: number) => void;
}) {
  const years = Array.from({ length: DECADE_SPAN }, (_, i) => decadeStart + i);
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <button
          aria-label="Década anterior"
          className="rounded-sm p-1 hover:bg-muted"
          onClick={() => onDecadeChange(decadeStart - DECADE_SPAN)}
          type="button"
        >
          <ChevronLeft size={14} />
        </button>
        <span className="font-medium text-xs tabular-nums">
          {decadeStart}–{decadeStart + DECADE_SPAN - 1}
        </span>
        <button
          aria-label="Década siguiente"
          className="rounded-sm p-1 hover:bg-muted disabled:opacity-40"
          disabled={decadeStart + DECADE_SPAN > maxYear}
          onClick={() => onDecadeChange(decadeStart + DECADE_SPAN)}
          type="button"
        >
          <ChevronRight size={14} />
        </button>
      </div>
      <div className="grid grid-cols-5 gap-1">
        {years.map((year) => (
          <button
            className={cn(
              "rounded-md px-1 py-1.5 text-xs tabular-nums transition-colors hover:bg-muted disabled:opacity-30",
              current === year &&
                "bg-primary text-primary-foreground hover:bg-primary"
            )}
            disabled={year > maxYear}
            key={year}
            onClick={() => onSelect(year)}
            type="button"
          >
            {year}
          </button>
        ))}
      </div>
    </div>
  );
}

function DayGrid({
  draft,
  maxDate,
  onSelect,
}: {
  draft: Date;
  maxDate: Date;
  onSelect: (day: number) => void;
}) {
  const year = draft.getFullYear();
  const month = draft.getMonth();
  const total = daysInMonth(year, month);
  // Semana de lunes a domingo.
  const offset = (new Date(year, month, 1).getDay() + 6) % 7;

  return (
    <div>
      <div className="grid grid-cols-7 gap-0.5 text-center text-[10px] text-muted-foreground">
        {WEEKDAYS.map((day) => (
          <span key={day}>{day}</span>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-0.5">
        {Array.from({ length: offset }, (_, i) => (
          <span key={`pad-${i}`} />
        ))}
        {Array.from({ length: total }, (_, i) => i + 1).map((day) => {
          const date = new Date(year, month, day, 12);
          return (
            <button
              className={cn(
                "rounded-md py-1 text-xs tabular-nums transition-colors hover:bg-muted disabled:opacity-30",
                draft.getDate() === day &&
                  "bg-primary text-primary-foreground hover:bg-primary"
              )}
              disabled={date.getTime() > maxDate.getTime()}
              key={day}
              onClick={() => onSelect(day)}
              type="button"
            >
              {day}
            </button>
          );
        })}
      </div>
    </div>
  );
}
