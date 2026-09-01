import { cn } from "@ibt-his-platform/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { ChevronRight, TrendingDown, TrendingUp } from "lucide-react";

import { METRIC_ICONS, trendPct } from "./dashboard-model";

export interface DashboardMetrics {
  appointments: { confirmed: number; previousTotal: number; total: number };
  completed: { count: number; pctOfAgenda: number };
  inProgress: { activeUnits: number; count: number };
  noShow: { count: number; pct: number };
  occupancy: {
    bookedSlots: number;
    freeSlots: number;
    pct: number;
    totalSlots: number;
  };
  waiting: { count: number; overThreshold: number; thresholdMinutes: number };
}

interface MetricSpec {
  accent: string;
  hint: string;
  icon: (typeof METRIC_ICONS)[keyof typeof METRIC_ICONS];
  label: string;
  secondary: string;
  to: string;
  /** Variación contra el mismo día de la semana anterior. */
  trend: number | null;
  value: string;
}

function buildSpecs(
  metrics: DashboardMetrics,
  siteId: string,
  date: string
): MetricSpec[] {
  const agenda = `/appointments?site=${siteId}&date=${date}`;
  return [
    {
      label: "Citas de hoy",
      value: String(metrics.appointments.total),
      secondary: `${metrics.appointments.confirmed} confirmadas`,
      trend: trendPct(
        metrics.appointments.total,
        metrics.appointments.previousTotal
      ),
      icon: METRIC_ICONS.appointments,
      accent: "bg-sky-500/10 text-sky-600 dark:text-sky-400",
      hint: "Citas no eliminadas de la sede y fecha seleccionadas.",
      to: agenda,
    },
    {
      label: "Pacientes en espera",
      value: String(metrics.waiting.count),
      secondary: `${metrics.waiting.overThreshold} con espera > ${metrics.waiting.thresholdMinutes} min`,
      trend: null,
      icon: METRIC_ICONS.waiting,
      accent: "bg-amber-500/10 text-amber-600 dark:text-amber-400",
      hint: "Pacientes que registraron llegada y aún no inician atención.",
      to: "/agenda/admision",
    },
    {
      label: "Atenciones en curso",
      value: String(metrics.inProgress.count),
      secondary: `${metrics.inProgress.activeUnits} consultorios activos`,
      trend: null,
      icon: METRIC_ICONS.inProgress,
      accent: "bg-violet-500/10 text-violet-600 dark:text-violet-400",
      hint: "Atenciones iniciadas que todavía no se han cerrado.",
      to: "/encounters",
    },
    {
      label: "Atendidas",
      value: String(metrics.completed.count),
      secondary: `${metrics.completed.pctOfAgenda}% de la agenda`,
      trend: null,
      icon: METRIC_ICONS.completed,
      accent: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
      hint: "Citas cerradas correctamente en la fecha seleccionada.",
      to: `${agenda}&status=completed`,
    },
    {
      label: "No asistieron",
      value: String(metrics.noShow.count),
      secondary: `${metrics.noShow.pct}% del día`,
      trend: null,
      icon: METRIC_ICONS.noShow,
      accent: "bg-red-500/10 text-red-600 dark:text-red-400",
      hint: "Citas marcadas como inasistencia. No incluye canceladas.",
      to: `${agenda}&status=no-show`,
    },
    {
      label: "Ocupación de agenda",
      value: `${metrics.occupancy.pct}%`,
      secondary: `${metrics.occupancy.freeSlots} cupos disponibles`,
      trend: null,
      icon: METRIC_ICONS.occupancy,
      accent: "bg-teal-500/10 text-teal-600 dark:text-teal-400",
      hint: "Cupos reservados sobre la capacidad del día. Excluye bloqueos.",
      to: "/agenda/disponibilidad",
    },
  ];
}

/** Fila de indicadores principales. Cada uno navega a su detalle. */
export function MetricCards({
  date,
  metrics,
  siteId,
}: {
  date: string;
  metrics: DashboardMetrics;
  siteId: string;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
      {buildSpecs(metrics, siteId, date).map((spec) => (
        <MetricCard key={spec.label} spec={spec} />
      ))}
    </div>
  );
}

function MetricCard({ spec }: { spec: MetricSpec }) {
  const Icon = spec.icon;
  const positive = spec.trend !== null && spec.trend >= 0;
  const TrendIcon = positive ? TrendingUp : TrendingDown;

  return (
    <Link
      aria-label={`${spec.label}: ${spec.value}. ${spec.secondary}`}
      className={cn(
        "group flex min-h-24 flex-col justify-between rounded-xl border bg-card p-3 shadow-sm transition-colors",
        "hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      )}
      title={spec.hint}
      to={spec.to}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className={cn(
              "flex size-8 items-center justify-center rounded-lg",
              spec.accent
            )}
          >
            <Icon size={16} />
          </span>
          <span className="font-medium text-muted-foreground text-xs">
            {spec.label}
          </span>
        </span>
        <ChevronRight
          aria-hidden="true"
          className="shrink-0 text-muted-foreground/50 transition-transform group-hover:translate-x-0.5"
          size={14}
        />
      </div>

      <div className="mt-1">
        <p className="font-semibold text-2xl tabular-nums leading-none">
          {spec.value}
        </p>
        <p className="mt-1 truncate text-[11px] text-muted-foreground">
          {spec.secondary}
        </p>
        {spec.trend !== null && (
          <p
            className={cn(
              "mt-1 flex items-center gap-1 text-[11px]",
              positive
                ? "text-emerald-600 dark:text-emerald-400"
                : "text-red-600 dark:text-red-400"
            )}
          >
            <TrendIcon aria-hidden="true" size={11} />
            {positive ? "+" : ""}
            {spec.trend}% vs. semana anterior
          </p>
        )}
      </div>
    </Link>
  );
}
