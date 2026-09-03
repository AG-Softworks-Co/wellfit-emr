/** Metadatos de estado de cita compartidos por la agenda (badges, chips, leyenda). */

export interface AppointmentStatusMeta {
  /** Clase de color de fondo para chips/paneles. */
  chip: string;
  /** Clase de color para el punto/leyenda. */
  dot: string;
  label: string;
}

export const APPOINTMENT_STATUS_META: Record<string, AppointmentStatusMeta> = {
  scheduled: {
    chip: "bg-sky-50 text-sky-700 dark:bg-sky-950 dark:text-sky-300",
    dot: "bg-sky-500",
    label: "Programada",
  },
  confirmed: {
    chip: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300",
    dot: "bg-emerald-500",
    label: "Confirmada",
  },
  "checked-in": {
    chip: "bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300",
    dot: "bg-blue-500",
    label: "En sala",
  },
  "in-progress": {
    chip: "bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300",
    dot: "bg-indigo-500",
    label: "En atención",
  },
  cancelled: {
    chip: "bg-slate-100 text-slate-500 line-through dark:bg-slate-800 dark:text-slate-400",
    dot: "bg-slate-400",
    label: "Cancelada",
  },
  completed: {
    chip: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
    dot: "bg-slate-600",
    label: "Completada",
  },
  "no-show": {
    chip: "bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300",
    dot: "bg-amber-500",
    label: "No asistió",
  },
};

const DEFAULT_STATUS_META: AppointmentStatusMeta = {
  chip: "bg-muted text-muted-foreground",
  dot: "bg-slate-500",
  label: "Programada",
};

export function statusMeta(status: string): AppointmentStatusMeta {
  return APPOINTMENT_STATUS_META[status] ?? DEFAULT_STATUS_META;
}

export const STATUS_ORDER = [
  "scheduled",
  "confirmed",
  "checked-in",
  "in-progress",
  "completed",
  "no-show",
  "cancelled",
] as const;

export interface AppointmentRecord {
  cancelledAt: string | Date | null;
  cancelledReason: string | null;
  checkedInAt: string | Date | null;
  durationMinutes: number;
  encounterId: string | null;
  id: string;
  notes: string | null;
  patientId: string;
  practitionerId: string | null;
  reason: string;
  scheduledAt: string | Date;
  /** Serie a la que pertenece la cita, si es parte de una (Lote 4). */
  seriesId?: string | null;
  seriesIndex?: number | null;
  serviceUnitId: string | null;
  siteId: string;
  status: string;
  typeId: string | null;
  /** Primera vez (`first_time`) o control (`follow_up`), si quedó registrado. */
  visitType?: string | null;
}

/** Estatus que ocupan un cupo de la agenda (se pintan en el calendario). */
export const ACTIVE_STATUSES = [
  "scheduled",
  "confirmed",
  "checked-in",
  "in-progress",
] as const;

export const TERMINAL_STATUSES = ["cancelled", "completed", "no-show"] as const;
