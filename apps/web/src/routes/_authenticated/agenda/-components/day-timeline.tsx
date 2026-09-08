import {
  assignLanes,
  minutesOfDay,
} from "@ibt-his-platform/api/scheduling/timeline-lanes";
import { Button } from "@ibt-his-platform/ui/components/button";
import { cn } from "@ibt-his-platform/ui/lib/utils";
import type { LucideIcon } from "lucide-react";
import {
  Ban,
  CalendarPlus,
  CheckCircle2,
  CircleDot,
  Clock,
  Stethoscope,
  UserCheck,
  UserX,
  XCircle,
} from "lucide-react";
import { useMemo } from "react";

import { formatTime } from "./agenda-shared";

/**
 * La agenda del día como línea de tiempo, no como lista.
 *
 * La lista ordenaba las citas por hora, pero todas ocupaban el mismo alto: una
 * consulta de veinte minutos y una junta médica de dos horas se veían iguales,
 * y los huecos entre ellas no se veían en absoluto. Quien mira una agenda
 * necesita ver **cuánto dura cada cosa y dónde queda sitio**, y eso solo se lee
 * si el tiempo ocupa espacio.
 *
 * Aquí un minuto es siempre el mismo número de píxeles. Las citas simultáneas
 * —una por profesional a la misma hora, que es lo normal en una sede— se
 * reparten en carriles, que es lo que hace cualquier agenda cuando dos cosas
 * caen a la vez.
 */

/** Alto de media hora. Con esto un día de 07:00 a 20:30 cabe en un scroll. */
const HALF_HOUR_PX = 46;
const PX_PER_MINUTE = HALF_HOUR_PX / 30;

/** Margen antes y después de la jornada, para que el primer bloque respire. */
const EDGE_MINUTES = 30;

/**
 * A partir de cuántos carriles el bloque no cabe entero.
 *
 * Con cuatro columnas o más quedan unos setenta píxeles por cita: la etiqueta
 * de estado se comía el nombre del paciente. El estado pasa a ser el icono
 * junto a la hora, que ocupa diez píxeles y sigue diciendo lo mismo.
 */
const NARROW_LANES = 4;

export type EntryKind = "appointment" | "block" | "free";

export interface TimelineEntry {
  /** Solo en citas. */
  appointmentStatus?: string;
  /** Cuántos cupos contiene una franja libre: una franja no es un cupo. */
  count?: number;
  durationMinutes: number;
  endAt: Date;
  id: string;
  kind: EntryKind;
  /** Motivo del bloqueo, o el motivo de consulta de la cita. */
  note: string | null;
  practitionerName: string | null;
  serviceUnitName: string | null;
  specialtyName: string | null;
  startAt: Date;
  /** Nombre del paciente en una cita; en un hueco, no hay. */
  title: string;
}

interface StatusTone {
  accent: string;
  badge: string;
  icon: LucideIcon;
  label: string;
  surface: string;
}

/**
 * Cada estado lleva color, icono y palabra.
 *
 * El color solo no basta: quien no distingue verde de naranja tiene que poder
 * leer igual la agenda, y una impresión en blanco y negro también.
 */
const STATUS_TONES: Record<string, StatusTone> = {
  arrived: {
    accent: "bg-violet-500",
    badge: "border-violet-500/40 bg-violet-500/10 text-violet-700",
    icon: UserCheck,
    label: "En sala",
    surface: "border-violet-500/30 bg-violet-500/5",
  },
  cancelled: {
    accent: "bg-slate-400",
    badge: "border-slate-300 bg-slate-100 text-slate-600",
    icon: XCircle,
    label: "Cancelada",
    surface: "border-slate-300 bg-slate-50",
  },
  completed: {
    accent: "bg-teal-600",
    badge: "border-teal-600/40 bg-teal-600/10 text-teal-700",
    icon: CheckCircle2,
    label: "Atendida",
    surface: "border-teal-600/30 bg-teal-600/5",
  },
  confirmed: {
    accent: "bg-emerald-500",
    badge: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700",
    icon: CheckCircle2,
    label: "Confirmada",
    surface: "border-emerald-500/30 bg-emerald-500/5",
  },
  "no-show": {
    accent: "bg-amber-500",
    badge: "border-amber-500/40 bg-amber-500/10 text-amber-700",
    icon: UserX,
    label: "No asistió",
    surface: "border-amber-500/30 bg-amber-500/5",
  },
  scheduled: {
    accent: "bg-blue-500",
    badge: "border-blue-500/40 bg-blue-500/10 text-blue-700",
    icon: Clock,
    label: "Programada",
    surface: "border-blue-500/30 bg-blue-500/5",
  },
};

const FALLBACK_TONE: StatusTone = {
  accent: "bg-slate-400",
  badge: "border-border bg-muted text-muted-foreground",
  icon: CircleDot,
  label: "Cita",
  surface: "border-border bg-card",
};

export const STATUS_LEGEND = [
  "scheduled",
  "confirmed",
  "arrived",
  "completed",
  "no-show",
  "cancelled",
] as const;

export function statusTone(status: string): StatusTone {
  return STATUS_TONES[status] ?? FALLBACK_TONE;
}

/** Las marcas de media hora que se pintan al margen izquierdo. */
function halfHourMarks(fromMinutes: number, toMinutes: number): number[] {
  const first = Math.floor(fromMinutes / 30) * 30;
  const marks: number[] = [];
  for (let minute = first; minute <= toMinutes; minute += 30) {
    marks.push(minute);
  }
  return marks;
}

function minutesLabel(minutes: number): string {
  const hours = `${Math.floor(minutes / 60)}`.padStart(2, "0");
  return `${hours}:${`${minutes % 60}`.padStart(2, "0")}`;
}

function AppointmentBlock({
  entry,
  narrow,
  selected,
}: {
  entry: TimelineEntry;
  /** Muchos profesionales a la vez dejan carriles de pocos píxeles. */
  narrow: boolean;
  selected: boolean;
}) {
  const tone = statusTone(entry.appointmentStatus ?? "");
  const Icon = tone.icon;
  /* Por debajo de media hora no cabe la ficha entera: se enseña lo esencial. */
  const compact = entry.durationMinutes < 30;

  return (
    <span
      className={cn(
        "flex h-full min-w-0 gap-2 overflow-hidden rounded-sm border pr-2 pl-0 text-left transition-shadow",
        tone.surface,
        selected && "ring-2 ring-primary ring-offset-1"
      )}
    >
      <span className={cn("w-1 shrink-0 rounded-l-sm", tone.accent)} />
      <span className="flex min-w-0 flex-1 flex-col justify-center py-1">
        <span
          className={cn(
            "flex min-w-0 gap-1.5",
            narrow ? "flex-col" : "items-baseline gap-2"
          )}
        >
          <span className="flex shrink-0 items-center gap-1 font-semibold text-[11px] tabular-nums">
            {narrow && <Icon className={cn("shrink-0")} size={10} />}
            {formatTime(entry.startAt)}
            {narrow ? "" : ` – ${formatTime(entry.endAt)}`}
          </span>
          <span
            className={cn(
              "truncate font-medium",
              narrow ? "text-[11px]" : "text-sm"
            )}
          >
            {entry.title}
          </span>
        </span>
        {!compact && (
          <span className="truncate text-[11px] text-muted-foreground">
            {[
              entry.specialtyName,
              entry.practitionerName,
              entry.serviceUnitName,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        )}
      </span>
      {!narrow && (
        <span
          className={cn(
            "my-1 flex h-fit shrink-0 items-center gap-1 self-start rounded-sm border px-1.5 py-0.5 font-medium text-[10px]",
            tone.badge
          )}
        >
          <Icon size={11} />
          {tone.label}
        </span>
      )}
    </span>
  );
}

function FreeBlock({
  canBook,
  entry,
  onBook,
}: {
  canBook: boolean;
  entry: TimelineEntry;
  onBook: () => void;
}) {
  return (
    <span className="flex h-full min-w-0 flex-col gap-1 overflow-hidden rounded-sm border border-emerald-500/40 border-dashed bg-emerald-500/5 px-2 py-1">
      <span className="min-w-0">
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span className="shrink-0 font-semibold text-[11px] text-emerald-800 tabular-nums">
            {formatTime(entry.startAt)} – {formatTime(entry.endAt)}
          </span>
          <span className="truncate font-medium text-emerald-800 text-xs uppercase tracking-wide">
            Espacio disponible
          </span>
          {(entry.count ?? 1) > 1 && (
            <span className="shrink-0 rounded-sm border border-emerald-500/40 px-1 font-medium text-[10px] text-emerald-700">
              {entry.count} cupos
            </span>
          )}
        </span>
        {entry.durationMinutes >= 30 && (
          <span className="block truncate text-[11px] text-muted-foreground">
            {[
              entry.specialtyName,
              entry.practitionerName,
              entry.serviceUnitName,
            ]
              .filter(Boolean)
              .join(" · ") || "Sin profesional asignado"}
          </span>
        )}
      </span>
      {canBook && (
        <Button
          className="h-6 shrink-0 px-2 text-[11px]"
          onClick={onBook}
          size="sm"
        >
          <CalendarPlus className="mr-1" size={12} />
          Agendar
        </Button>
      )}
    </span>
  );
}

function BlockedBlock({ entry }: { entry: TimelineEntry }) {
  return (
    <span className="flex h-full min-w-0 items-center gap-2 overflow-hidden rounded-sm border border-slate-300 bg-[repeating-linear-gradient(135deg,transparent,transparent_6px,rgb(148_163_184/0.18)_6px,rgb(148_163_184/0.18)_12px)] px-2">
      <Ban className="shrink-0 text-slate-500" size={13} />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="shrink-0 font-semibold text-[11px] text-slate-600 tabular-nums">
            {formatTime(entry.startAt)} – {formatTime(entry.endAt)}
          </span>
          <span className="truncate font-medium text-slate-700 text-xs uppercase tracking-wide">
            Bloqueado
          </span>
        </span>
        <span className="block truncate text-[11px] text-muted-foreground">
          {[entry.note, entry.practitionerName].filter(Boolean).join(" · ") ||
            "Sin motivo registrado"}
        </span>
      </span>
    </span>
  );
}

export function DayTimeline({
  canBook,
  entries,
  isToday,
  onBookFree,
  onSelect,
  selectedId,
}: {
  canBook: boolean;
  entries: readonly TimelineEntry[];
  isToday: boolean;
  onBookFree: (entry: TimelineEntry) => void;
  onSelect: (entry: TimelineEntry) => void;
  selectedId: string | null;
}) {
  const placed = useMemo(
    () =>
      assignLanes(
        entries.map((entry) => ({
          endMinutes: minutesOfDay(entry.endAt),
          entry,
          id: entry.id,
          startMinutes: minutesOfDay(entry.startAt),
        }))
      ),
    [entries]
  );

  const bounds = useMemo(() => {
    if (placed.length === 0) {
      return null;
    }
    const starts = placed.map((row) => row.item.startMinutes);
    const ends = placed.map((row) => row.item.endMinutes);
    return {
      from: Math.max(0, Math.min(...starts) - EDGE_MINUTES),
      to: Math.min(24 * 60, Math.max(...ends) + EDGE_MINUTES),
    };
  }, [placed]);

  if (!bounds) {
    return null;
  }

  const height = (bounds.to - bounds.from) * PX_PER_MINUTE;
  const marks = halfHourMarks(bounds.from, bounds.to);
  const nowMinutes = minutesOfDay(new Date());
  const showNow =
    isToday && nowMinutes >= bounds.from && nowMinutes <= bounds.to;

  return (
    <div className="relative flex min-h-0 flex-1 overflow-auto">
      {/* Regla de horas */}
      <div className="sticky left-0 z-10 w-14 shrink-0 border-r bg-card">
        <div className="relative" style={{ height }}>
          {marks.map((minute) => (
            <span
              className={cn(
                "absolute right-2 -translate-y-1/2 text-[11px] tabular-nums",
                minute % 60 === 0
                  ? "font-medium text-foreground"
                  : "text-muted-foreground"
              )}
              key={minute}
              style={{ top: (minute - bounds.from) * PX_PER_MINUTE }}
            >
              {minutesLabel(minute)}
            </span>
          ))}
        </div>
      </div>

      {/* Lienzo */}
      <div className="relative min-w-0 flex-1" style={{ height }}>
        {marks.map((minute) => (
          <span
            className={cn(
              "absolute inset-x-0 border-t",
              minute % 60 === 0 ? "border-border" : "border-border/40"
            )}
            key={minute}
            style={{ top: (minute - bounds.from) * PX_PER_MINUTE }}
          />
        ))}

        {showNow && (
          <div
            className="pointer-events-none absolute inset-x-0 z-20 flex items-center gap-1"
            style={{ top: (nowMinutes - bounds.from) * PX_PER_MINUTE }}
          >
            <span className="rounded-sm bg-red-600 px-1 py-0.5 font-medium text-[10px] text-white tabular-nums">
              {minutesLabel(nowMinutes)}
            </span>
            <span className="h-px flex-1 bg-red-500" />
          </div>
        )}

        {placed.map(({ item, lane, laneCount }) => {
          const entry = item.entry;
          const top = (item.startMinutes - bounds.from) * PX_PER_MINUTE;
          const blockHeight = Math.max(
            22,
            (item.endMinutes - item.startMinutes) * PX_PER_MINUTE - 3
          );
          const width = `calc((100% - 8px) / ${laneCount})`;
          const left = `calc(4px + (100% - 8px) * ${lane} / ${laneCount})`;

          if (entry.kind === "appointment") {
            return (
              <button
                className="absolute cursor-pointer text-left"
                key={entry.id}
                onClick={() => onSelect(entry)}
                style={{ height: blockHeight, left, top, width }}
                type="button"
              >
                <AppointmentBlock
                  entry={entry}
                  narrow={laneCount >= NARROW_LANES}
                  selected={entry.id === selectedId}
                />
              </button>
            );
          }

          return (
            <div
              className="absolute"
              key={entry.id}
              style={{ height: blockHeight, left, top, width }}
            >
              {entry.kind === "free" ? (
                <FreeBlock
                  canBook={canBook}
                  entry={entry}
                  onBook={() => onBookFree(entry)}
                />
              ) : (
                <BlockedBlock entry={entry} />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Leyenda accesible: color, icono y palabra para cada estado. */
export function StatusLegend() {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
      {STATUS_LEGEND.map((status) => {
        const tone = statusTone(status);
        const Icon = tone.icon;
        return (
          <span
            className="flex items-center gap-1.5 text-muted-foreground"
            key={status}
          >
            <span className={cn("size-2 rounded-full", tone.accent)} />
            <Icon size={11} />
            {tone.label}
          </span>
        );
      })}
      <span className="flex items-center gap-1.5 text-muted-foreground">
        <span className="size-2 rounded-full border border-emerald-500 border-dashed" />
        <CalendarPlus size={11} />
        Espacio disponible
      </span>
      <span className="flex items-center gap-1.5 text-muted-foreground">
        <span className="size-2 rounded-full bg-slate-400" />
        <Ban size={11} />
        Bloqueado
      </span>
      <span className="flex items-center gap-1.5 text-muted-foreground">
        <Stethoscope size={11} />
        Consulta
      </span>
    </div>
  );
}
