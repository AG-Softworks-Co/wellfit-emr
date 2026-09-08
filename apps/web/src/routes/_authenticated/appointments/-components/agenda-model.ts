import {
  SCHEDULE_MODALITY_LABELS,
  scheduleModalityLabel,
} from "@ibt-his-platform/api/clinical/code-labels";
import type { LucideIcon } from "lucide-react";
import {
  CalendarCheck,
  CalendarClock,
  CheckCircle2,
  CircleSlash,
  LogIn,
  Stethoscope,
  XCircle,
} from "lucide-react";

/** Vistas del calendario. Semana es la predeterminada en escritorio. */
export type AgendaView = "day" | "week" | "month" | "list";

export interface AgendaAppointment {
  appointmentId: string;
  durationMinutes: number;
  encounterId: string | null;
  modality: string | null;
  notes: string | null;
  patientAge: number | null;
  patientDocument: string;
  patientId: string;
  patientName: string;
  patientPhone: string | null;
  patientSex: string | null;
  practitionerId: string | null;
  practitionerName: string | null;
  reason: string;
  scheduledAt: Date;
  serviceUnitId: string | null;
  serviceUnitName: string | null;
  siteId: string;
  siteName: string | null;
  specialtyCode: string | null;
  specialtyName: string | null;
  status: string;
  /** Sello para detectar que otro usuario modificó la cita. */
  updatedAt: Date;
}

export interface AgendaFreeSlot {
  durationMinutes: number;
  endAt: Date;
  id: string;
  modality: string;
  practitionerId: string | null;
  practitionerName: string | null;
  serviceUnitId: string | null;
  specialtyCode: string | null;
  startAt: Date;
}

export interface AgendaBlock {
  endAt: Date;
  exceptionType: string;
  id: string;
  practitionerId: string | null;
  reason: string;
  startAt: Date;
}

export interface AgendaCounts {
  arrived: number;
  cancelled: number;
  completed: number;
  confirmed: number;
  noShow: number;
  scheduled: number;
  total: number;
}

/**
 * Estado de la cita: nunca se comunica solo con color. Cada entrada aporta
 * texto, icono y clases accesibles para fondo/borde/texto.
 */
export interface StatusMeta {
  /** Fondo + borde de la tarjeta en el calendario. */
  card: string;
  /** Chip compacto para listas y panel de detalle. */
  chip: string;
  /** Punto de color para la leyenda y los indicadores. */
  dot: string;
  icon: LucideIcon;
  label: string;
  /** Descripción para tooltip y lector de pantalla. */
  tooltip: string;
}

export const STATUS_META: Record<string, StatusMeta> = {
  scheduled: {
    label: "Por confirmar",
    tooltip: "La cita está agendada pero el paciente aún no la confirma.",
    icon: CalendarClock,
    dot: "bg-amber-500",
    chip: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
    card: "border-amber-500/50 bg-amber-500/10 hover:bg-amber-500/15",
  },
  confirmed: {
    label: "Confirmada",
    tooltip: "El paciente confirmó su asistencia.",
    icon: CheckCircle2,
    dot: "bg-teal-600",
    chip: "border-teal-600/40 bg-teal-600/10 text-teal-700 dark:text-teal-300",
    card: "border-teal-600/50 bg-teal-600/10 hover:bg-teal-600/15",
  },
  arrived: {
    label: "En sala",
    tooltip: "El paciente llegó y espera ser atendido.",
    icon: LogIn,
    dot: "bg-violet-600",
    chip: "border-violet-600/40 bg-violet-600/10 text-violet-700 dark:text-violet-300",
    card: "border-violet-600/50 bg-violet-600/10 hover:bg-violet-600/15",
  },
  completed: {
    label: "Atendida",
    tooltip: "La atención se registró y cerró.",
    icon: Stethoscope,
    dot: "bg-emerald-600",
    chip: "border-emerald-600/40 bg-emerald-600/10 text-emerald-700 dark:text-emerald-300",
    card: "border-emerald-600/50 bg-emerald-600/10 hover:bg-emerald-600/15",
  },
  "no-show": {
    label: "No asistió",
    tooltip: "El paciente no se presentó a la cita.",
    icon: XCircle,
    dot: "bg-red-500",
    chip: "border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300",
    card: "border-red-500/50 bg-red-500/10 hover:bg-red-500/15",
  },
  cancelled: {
    label: "Cancelada",
    tooltip: "La cita se canceló y el cupo se liberó.",
    icon: CircleSlash,
    dot: "bg-slate-400",
    chip: "border-slate-400/40 bg-slate-400/10 text-slate-600 dark:text-slate-300",
    card: "border-slate-400/50 bg-slate-400/10 hover:bg-slate-400/15",
  },
};

export const STATUS_ORDER = [
  "scheduled",
  "confirmed",
  "arrived",
  "completed",
  "no-show",
  "cancelled",
] as const;

export function statusMeta(status: string): StatusMeta {
  return (
    STATUS_META[status] ?? {
      label: status,
      tooltip: status,
      icon: CalendarCheck,
      dot: "bg-muted-foreground",
      chip: "border-border bg-muted text-muted-foreground",
      card: "border-border bg-muted",
    }
  );
}

/** Del dominio. Ver la nota en `code-labels.ts`: esto estaba duplicado. */
export const MODALITY_LABELS = SCHEDULE_MODALITY_LABELS;

export function modalityLabel(code: string | null): string | null {
  if (!code) {
    return null;
  }
  return scheduleModalityLabel(code).label || code;
}

/**
 * Paleta de identificación por profesional. NO se usa como fondo de la
 * tarjeta (eso lo ocupa el estado): solo franja lateral, avatar e indicadores.
 */
const PRACTITIONER_ACCENTS = [
  { bar: "bg-sky-500", ring: "bg-sky-500/15 text-sky-700 dark:text-sky-300" },
  {
    bar: "bg-fuchsia-500",
    ring: "bg-fuchsia-500/15 text-fuchsia-700 dark:text-fuchsia-300",
  },
  {
    bar: "bg-orange-500",
    ring: "bg-orange-500/15 text-orange-700 dark:text-orange-300",
  },
  {
    bar: "bg-lime-600",
    ring: "bg-lime-600/15 text-lime-700 dark:text-lime-300",
  },
  {
    bar: "bg-indigo-500",
    ring: "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300",
  },
  {
    bar: "bg-rose-500",
    ring: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
  },
  {
    bar: "bg-cyan-600",
    ring: "bg-cyan-600/15 text-cyan-700 dark:text-cyan-300",
  },
];

/** Color estable por profesional (hash del id, no del orden de llegada). */
export function practitionerAccent(practitionerId: string | null) {
  if (!practitionerId) {
    return { bar: "bg-muted-foreground/40", ring: "bg-muted text-foreground" };
  }
  let hash = 0;
  for (let index = 0; index < practitionerId.length; index++) {
    hash = (hash * 31 + practitionerId.charCodeAt(index)) % 100_000;
  }
  return PRACTITIONER_ACCENTS[hash % PRACTITIONER_ACCENTS.length];
}

/** Prefijos de tratamiento que no aportan iniciales. */
const HONORIFIC_PREFIX = /^(Dr|Dra|Sr|Sra)\.?\s+/i;
const WHITESPACE = /\s+/;

/**
 * «Pedro Antonio Díaz Navarro» → «Pedro Díaz». En una rejilla de media hora no
 * cabe el nombre completo, y truncarlo deja al paciente irreconocible. El
 * nombre íntegro sigue en el tooltip y en la etiqueta accesible.
 */
export function shortPatientName(fullName: string): string {
  const parts = fullName.trim().split(WHITESPACE).filter(Boolean);
  if (parts.length <= 2) {
    return fullName.trim();
  }
  // Dos nombres y dos apellidos: primer nombre + primer apellido.
  const surnameIndex = parts.length >= 4 ? 2 : 1;
  return `${parts[0]} ${parts[surnameIndex]}`;
}

export function initialsOf(name: string | null): string {
  if (!name) {
    return "?";
  }
  return name
    .replace(HONORIFIC_PREFIX, "")
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

// ─── Fechas ─────────────────────────────────────────────────────────────────

export function startOfDay(date: Date): Date {
  const next = new Date(date);
  next.setHours(0, 0, 0, 0);
  return next;
}

export function endOfDay(date: Date): Date {
  const next = new Date(date);
  next.setHours(23, 59, 59, 999);
  return next;
}

export function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

/** Semana de lunes a domingo, como el resto del maestro de agenda. */
export function startOfWeek(date: Date): Date {
  const start = startOfDay(date);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  return start;
}

export function monthGridDays(anchor: Date): Date[] {
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const gridStart = startOfWeek(first);
  return Array.from({ length: 42 }, (_, index) => addDays(gridStart, index));
}

export function toDateInput(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function formatTime(date: Date): string {
  return date.toLocaleTimeString("es-PE", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function endOfAppointment(item: AgendaAppointment): Date {
  return new Date(item.scheduledAt.getTime() + item.durationMinutes * 60_000);
}

export function capitalizeFirst(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function formatDateLong(date: Date): string {
  return capitalizeFirst(
    date.toLocaleDateString("es-PE", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    })
  );
}

/** Rango que se consulta al backend según la vista activa. */
export function rangeForView(
  view: AgendaView,
  anchor: Date
): { days: Date[]; from: Date; to: Date } {
  if (view === "day") {
    return { from: startOfDay(anchor), to: endOfDay(anchor), days: [anchor] };
  }
  if (view === "month") {
    const days = monthGridDays(anchor);
    return {
      from: startOfDay(days[0]),
      to: endOfDay(days.at(-1) ?? anchor),
      days,
    };
  }
  if (view === "list") {
    const start = startOfWeek(anchor);
    return {
      from: startOfDay(start),
      to: endOfDay(addDays(start, 6)),
      days: Array.from({ length: 7 }, (_, i) => addDays(start, i)),
    };
  }
  const start = startOfWeek(anchor);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  return { from: startOfDay(start), to: endOfDay(addDays(start, 6)), days };
}

/** Rótulo del periodo visible en la barra de navegación. */
export function periodLabel(view: AgendaView, anchor: Date): string {
  if (view === "day") {
    return formatDateLong(anchor);
  }
  if (view === "month") {
    return capitalizeFirst(
      anchor.toLocaleDateString("es-PE", { month: "long", year: "numeric" })
    );
  }
  const start = startOfWeek(anchor);
  const end = addDays(start, 6);
  if (start.getMonth() === end.getMonth()) {
    return capitalizeFirst(
      `${start.getDate()}–${end.getDate()} de ${end.toLocaleDateString("es-PE", { month: "long" })} de ${end.getFullYear()}`
    );
  }
  const fmt = (value: Date) =>
    value
      .toLocaleDateString("es-PE", { day: "numeric", month: "short" })
      .replace(".", "");
  return `${fmt(start)} – ${fmt(end)} de ${end.getFullYear()}`;
}
