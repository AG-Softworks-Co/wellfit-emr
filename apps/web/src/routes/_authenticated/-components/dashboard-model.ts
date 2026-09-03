import type { LucideIcon } from "lucide-react";
import {
  Activity,
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  CircleHelp,
  CircleSlash,
  Clock,
  Info,
  PieChart,
  ShieldAlert,
  UserX,
} from "lucide-react";

/** Severidad de alertas y tareas. El orden define la prioridad de la cola. */
export type Severity = "critical" | "high" | "medium" | "info";

export interface SeverityMeta {
  /** Fondo suave para la fila. */
  band: string;
  /** Color del icono. */
  icon: string;
  /** Etiqueta textual: la severidad nunca se comunica solo con color. */
  label: string;
}

export const SEVERITY_META: Record<Severity, SeverityMeta> = {
  critical: {
    label: "Crítica",
    icon: "text-red-600 dark:text-red-400",
    band: "bg-red-500/10",
  },
  high: {
    label: "Alta",
    icon: "text-amber-600 dark:text-amber-400",
    band: "bg-amber-500/10",
  },
  medium: {
    label: "Media",
    icon: "text-sky-600 dark:text-sky-400",
    band: "bg-sky-500/10",
  },
  info: {
    label: "Informativa",
    icon: "text-muted-foreground",
    band: "bg-muted",
  },
};

export const SEVERITY_ORDER: Record<Severity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  info: 3,
};

/** Icono por tipo de alerta, para no depender solo del color de severidad. */
export const ALERT_ICONS: Record<string, LucideIcon> = {
  waiting: AlertTriangle,
  unassigned: CalendarDays,
  rips: PieChart,
  results: Activity,
  consents: CheckCircle2,
  security: ShieldAlert,
};

export type ServiceStatus = "operational" | "degraded" | "down" | "unknown";

export const SERVICE_STATUS_META: Record<
  ServiceStatus,
  { dot: string; label: string; text: string }
> = {
  operational: {
    label: "Operativa",
    dot: "bg-emerald-500",
    text: "text-emerald-700 dark:text-emerald-400",
  },
  degraded: {
    label: "Degradada",
    dot: "bg-amber-500",
    text: "text-amber-700 dark:text-amber-400",
  },
  down: {
    label: "Interrumpida",
    dot: "bg-red-500",
    text: "text-red-700 dark:text-red-400",
  },
  unknown: {
    label: "Estado no disponible",
    dot: "bg-slate-400",
    text: "text-muted-foreground",
  },
};

/** Estado operativo del profesional dentro de su jornada. */
export const TEAM_STATUS_META: Record<
  string,
  { dot: string; label: string; text: string }
> = {
  in_attention: {
    label: "En atención",
    dot: "bg-violet-600",
    text: "text-violet-700 dark:text-violet-400",
  },
  available: {
    label: "Disponible",
    dot: "bg-emerald-500",
    text: "text-emerald-700 dark:text-emerald-400",
  },
  delayed: {
    label: "Retraso",
    dot: "bg-amber-500",
    text: "text-amber-700 dark:text-amber-400",
  },
  not_started: {
    label: "Sin iniciar",
    dot: "bg-slate-400",
    text: "text-muted-foreground",
  },
};

/** Series del gráfico «Operación de hoy». */
export const OPERATION_SERIES = [
  {
    key: "scheduled",
    label: "Programadas",
    fill: "#bfdbfe",
    dot: "bg-sky-300",
  },
  { key: "waiting", label: "En espera", fill: "#fbbf24", dot: "bg-amber-400" },
  {
    key: "inAttention",
    label: "En atención",
    fill: "#a78bfa",
    dot: "bg-violet-400",
  },
  {
    key: "completed",
    label: "Atendidas",
    fill: "#10b981",
    dot: "bg-emerald-500",
  },
] as const;

export type OperationSeriesKey = (typeof OPERATION_SERIES)[number]["key"];

export const METRIC_ICONS = {
  appointments: CalendarDays,
  completed: CheckCircle2,
  inProgress: Activity,
  noShow: UserX,
  occupancy: PieChart,
  waiting: Clock,
} as const;

export const FALLBACK_ICONS = {
  help: CircleHelp,
  info: Info,
  none: CircleSlash,
};

// ─── Formato ────────────────────────────────────────────────────────────────

export function capitalizeFirst(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function formatLongDate(date: Date): string {
  return capitalizeFirst(
    date.toLocaleDateString("es-PE", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    })
  );
}

export function formatClock(date: Date): string {
  return date.toLocaleTimeString("es-PE", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function toDateInput(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** «Hace 5 min» / «Hace 2 h». `null` cuando no se conoce la antigüedad. */
export function formatAge(minutes: number | null): string | null {
  if (minutes === null) {
    return null;
  }
  if (minutes < 60) {
    return `Hace ${minutes} min`;
  }
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `Hace ${hours} h` : `Hace ${Math.round(hours / 24)} d`;
}

/** Variación porcentual contra el periodo anterior. `null` si no hay base. */
export function trendPct(current: number, previous: number): number | null {
  if (previous === 0) {
    return null;
  }
  return Math.round(((current - previous) / previous) * 100);
}
