import { Button, buttonVariants } from "@ibt-his-platform/ui/components/button";
import { cn } from "@ibt-his-platform/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, ChevronRight, ShieldAlert } from "lucide-react";

import {
  ALERT_ICONS,
  formatAge,
  formatClock,
  SERVICE_STATUS_META,
  SEVERITY_META,
  type ServiceStatus,
  type Severity,
  TEAM_STATUS_META,
} from "./dashboard-model";
import { DashboardWidget } from "./dashboard-widgets";

// ─── Requiere atención ──────────────────────────────────────────────────────

export interface DashboardAlert {
  actionLabel: string;
  actionRoute: string;
  ageMinutes: number | null;
  context: string;
  count: number;
  id: string;
  kind: string;
  severity: Severity;
  title: string;
}

/** Cola priorizada de alertas accionables. */
export function AttentionQueue({
  alerts,
  dismissed,
  onDismiss,
}: {
  alerts: readonly DashboardAlert[];
  dismissed: ReadonlySet<string>;
  onDismiss: (id: string) => void;
}) {
  const visible = alerts.filter((alert) => !dismissed.has(alert.id));

  return (
    <div id="attention-queue">
      <DashboardWidget
        action={{ label: "Ver todas", to: "/regulatory-tasks" }}
        count={
          visible.length > 0 ? (
            <span className="rounded-full bg-red-500/10 px-2 py-0.5 font-medium text-[11px] text-red-700 dark:text-red-400">
              {visible.length === 1
                ? "1 pendiente"
                : `${visible.length} pendientes`}
            </span>
          ) : undefined
        }
        empty={{
          show: visible.length === 0,
          message: "No hay situaciones que requieran atención ahora mismo.",
        }}
        hint="Situaciones ordenadas por severidad que requieren intervención."
        title="Requiere atención"
      >
        <ul className="divide-y">
          {visible.map((alert) => {
            const meta = SEVERITY_META[alert.severity];
            const Icon = ALERT_ICONS[alert.kind] ?? AlertTriangle;
            const age = formatAge(alert.ageMinutes);
            return (
              <li className="flex items-start gap-3 py-2.5" key={alert.id}>
                <span
                  aria-hidden="true"
                  className={cn(
                    "flex size-8 shrink-0 items-center justify-center rounded-lg",
                    meta.band,
                    meta.icon
                  )}
                >
                  <Icon size={16} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-[13px] leading-tight">
                    {alert.title}
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    <span className="sr-only">Severidad {meta.label}. </span>
                    {alert.context}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {age && (
                    <span className="hidden text-[11px] text-muted-foreground sm:inline">
                      {age}
                    </span>
                  )}
                  <Link
                    className={buttonVariants({
                      size: "xs",
                      variant: "outline",
                    })}
                    to={alert.actionRoute}
                  >
                    {alert.actionLabel}
                  </Link>
                  <Button
                    aria-label={`Marcar como revisada: ${alert.title}`}
                    className="text-muted-foreground"
                    onClick={() => onDismiss(alert.id)}
                    size="icon-xs"
                    title="Marcar como revisada"
                    type="button"
                    variant="ghost"
                  >
                    ✓
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      </DashboardWidget>
    </div>
  );
}

/** Alerta compacta de 2FA: sustituye al banner amarillo permanente. */
export function mfaAlert(): DashboardAlert {
  return {
    id: "mfa-enrollment",
    kind: "security",
    severity: "medium",
    title: "Configurar autenticación en dos pasos",
    context: "Su rol la requiere para acciones privilegiadas",
    count: 1,
    ageMinutes: null,
    actionLabel: "Configurar",
    actionRoute: "/settings/security",
  };
}

// ─── Agenda y flujo de pacientes ────────────────────────────────────────────

export interface PatientFlowData {
  arrived: number;
  completed: number;
  inAttention: number;
  inRoom: number;
  scheduled: number;
}

export interface UpcomingAppointment {
  appointmentId: string;
  patientName: string;
  practitionerName: string | null;
  scheduledAt: Date;
  specialtyName: string | null;
  status: string;
}

const FLOW_STAGES = [
  { key: "scheduled", label: "Programadas", tone: "bg-sky-500/10" },
  { key: "arrived", label: "Llegaron", tone: "bg-teal-500/10" },
  { key: "inRoom", label: "En sala", tone: "bg-amber-500/10" },
  { key: "inAttention", label: "En atención", tone: "bg-violet-500/10" },
  { key: "completed", label: "Atendidas", tone: "bg-emerald-500/10" },
] as const;

const APPOINTMENT_STATUS_LABELS: Record<string, string> = {
  scheduled: "Por confirmar",
  confirmed: "Confirmada",
  arrived: "Llegó",
  completed: "Atendida",
  "no-show": "No asistió",
  cancelled: "Cancelada",
};

const APPOINTMENT_STATUS_DOTS: Record<string, string> = {
  scheduled: "bg-amber-500",
  confirmed: "bg-teal-600",
  arrived: "bg-violet-600",
  completed: "bg-emerald-600",
  "no-show": "bg-red-500",
  cancelled: "bg-slate-400",
};

export function PatientFlow({
  agendaHref,
  flow,
  upcoming,
}: {
  agendaHref: string;
  flow: PatientFlowData;
  upcoming: readonly UpcomingAppointment[];
}) {
  return (
    <DashboardWidget
      hint="Avance de los pacientes del día por etapa."
      title="Agenda y flujo de pacientes"
    >
      <ol className="flex flex-wrap gap-1.5">
        {FLOW_STAGES.map((stage) => {
          const value = flow[stage.key];
          const share =
            flow.scheduled === 0
              ? 0
              : Math.round((value / flow.scheduled) * 100);
          return (
            <li className="min-w-[86px] flex-1" key={stage.key}>
              <Link
                aria-label={`${stage.label}: ${value} pacientes, ${share}% de la agenda`}
                className={cn(
                  "flex flex-col items-center rounded-lg px-2 py-2 transition-colors",
                  "hover:ring-1 hover:ring-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  stage.tone
                )}
                title={`${stage.label} · ${share}% de la agenda`}
                to={agendaHref}
              >
                <span className="font-medium text-[11px] text-muted-foreground">
                  {stage.label}
                </span>
                <span className="font-semibold text-lg tabular-nums leading-none">
                  {value}
                </span>
                <span className="text-[10px] text-muted-foreground tabular-nums">
                  {share}%
                </span>
              </Link>
            </li>
          );
        })}
      </ol>

      <div className="mt-4">
        <div className="flex items-center justify-between">
          <h3 className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
            Próximas citas
          </h3>
          <Link
            className="font-medium text-primary text-xs hover:underline"
            to={agendaHref}
          >
            Ver todas
          </Link>
        </div>

        {upcoming.length === 0 ? (
          <p className="mt-2 rounded-lg border border-dashed px-3 py-4 text-center text-muted-foreground text-xs">
            No quedan citas próximas para esta sede y fecha.
          </p>
        ) : (
          <table className="mt-2 w-full text-xs">
            <thead className="text-left text-[10px] text-muted-foreground uppercase">
              <tr>
                <th className="pb-1" scope="col">
                  Hora
                </th>
                <th className="pb-1" scope="col">
                  Paciente
                </th>
                <th className="hidden pb-1 sm:table-cell" scope="col">
                  Profesional
                </th>
                <th className="hidden pb-1 md:table-cell" scope="col">
                  Servicio
                </th>
                <th className="pb-1" scope="col">
                  Estado
                </th>
              </tr>
            </thead>
            <tbody>
              {upcoming.map((item) => (
                <tr className="border-t" key={item.appointmentId}>
                  <td className="py-1.5 tabular-nums">
                    {formatClock(item.scheduledAt)}
                  </td>
                  <td className="py-1.5">
                    <Link
                      className="hover:underline"
                      params={{ appointmentId: item.appointmentId }}
                      to="/appointments/$appointmentId"
                    >
                      {item.patientName}
                    </Link>
                  </td>
                  <td className="hidden py-1.5 sm:table-cell">
                    {item.practitionerName ?? "Sin asignar"}
                  </td>
                  <td className="hidden py-1.5 md:table-cell">
                    {item.specialtyName ?? "—"}
                  </td>
                  <td className="py-1.5">
                    <span className="flex items-center gap-1.5">
                      <span
                        aria-hidden="true"
                        className={cn(
                          "size-2 rounded-full",
                          APPOINTMENT_STATUS_DOTS[item.status] ?? "bg-muted"
                        )}
                      />
                      {APPOINTMENT_STATUS_LABELS[item.status] ?? item.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </DashboardWidget>
  );
}

// ─── Ocupación por especialidad ─────────────────────────────────────────────

export interface SpecialtyOccupancy {
  booked: number;
  freeSlots: number;
  pct: number;
  saturated: boolean;
  specialtyCode: string | null;
  specialtyName: string;
  total: number;
}

export function SpecialtyOccupancyPanel({
  items,
}: {
  items: readonly SpecialtyOccupancy[];
}) {
  return (
    <DashboardWidget
      action={{ label: "Ver todas", to: "/agenda/disponibilidad" }}
      empty={{
        show: items.length === 0,
        message: "No hay cupos generados para la sede y fecha seleccionadas.",
      }}
      hint="Cupos reservados sobre la capacidad de cada especialidad."
      title="Ocupación por especialidad"
    >
      <ul className="space-y-3">
        {items.map((item) => (
          <li key={item.specialtyName}>
            <Link
              aria-label={`${item.specialtyName}: ${item.pct}% de ocupación, ${item.freeSlots} cupos libres de ${item.total}`}
              className="block rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              title={`${item.booked} reservados · ${item.freeSlots} libres · ${item.total} cupos`}
              to="/agenda/disponibilidad"
            >
              <p className="flex items-center justify-between text-xs">
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate">{item.specialtyName}</span>
                  {item.saturated && (
                    <AlertTriangle
                      aria-label="Especialidad saturada"
                      className="shrink-0 text-amber-600"
                      size={12}
                    />
                  )}
                </span>
                <span className="shrink-0 pl-2 font-semibold tabular-nums">
                  {item.pct}%
                </span>
              </p>
              <span className="mt-1 flex items-center gap-2">
                <span className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                  <span
                    className={cn(
                      "block h-full rounded-full",
                      item.saturated ? "bg-amber-500" : "bg-teal-600"
                    )}
                    style={{ width: `${item.pct}%` }}
                  />
                </span>
                <span className="w-16 shrink-0 text-right text-[11px] text-muted-foreground tabular-nums">
                  {item.freeSlots} cupos
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </DashboardWidget>
  );
}

// ─── Equipo clínico ─────────────────────────────────────────────────────────

export interface TeamMember {
  delayMinutes: number | null;
  practitionerId: string;
  practitionerName: string | null;
  serviceUnitName: string | null;
  specialtyName: string | null;
  startAt: Date | null;
  status: string;
}

export interface ClinicalTeam {
  active: number;
  members: readonly TeamMember[];
  notStarted: number;
  paused: number;
  scheduled: number;
}

/** Prefijos de tratamiento que no aportan iniciales. */
const HONORIFIC_PREFIX = /^(Dr|Dra)\.?\s+/i;

function initials(name: string | null): string {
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

export function ClinicalTeamPanel({ team }: { team: ClinicalTeam }) {
  const counters = [
    { label: "Programados", value: team.scheduled, tone: "text-foreground" },
    { label: "Activos", value: team.active, tone: "text-emerald-600" },
    { label: "En pausa", value: team.paused, tone: "text-amber-600" },
    {
      label: "Sin iniciar",
      value: team.notStarted,
      tone: "text-muted-foreground",
    },
  ];

  return (
    <DashboardWidget
      action={{ label: "Ver todos", to: "/facilities/practitioners" }}
      empty={{
        show: team.members.length === 0,
        message: "Ningún profesional tiene agenda en esta sede y fecha.",
      }}
      hint="Estado operativo de los profesionales con agenda hoy."
      title="Equipo clínico"
    >
      <dl className="mb-3 grid grid-cols-4 gap-1 text-center">
        {counters.map((counter) => (
          <div key={counter.label}>
            <dd
              className={cn(
                "font-semibold text-lg tabular-nums leading-none",
                counter.tone
              )}
            >
              {counter.value}
            </dd>
            <dt className="mt-0.5 text-[10px] text-muted-foreground">
              {counter.label}
            </dt>
          </div>
        ))}
      </dl>

      <ul className="divide-y">
        {team.members.map((member) => {
          const meta =
            TEAM_STATUS_META[member.status] ?? TEAM_STATUS_META.not_started;
          return (
            <li key={member.practitionerId}>
              <Link
                className="flex items-center gap-2.5 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                params={{ practitionerId: member.practitionerId }}
                to="/facilities/practitioners/$practitionerId"
              >
                <span
                  aria-hidden="true"
                  className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted font-semibold text-[11px]"
                >
                  {initials(member.practitionerName)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-[13px]">
                    {member.practitionerName ?? "Sin nombre"}
                  </span>
                  <span
                    className={cn(
                      "flex items-center gap-1.5 text-[11px]",
                      meta.text
                    )}
                  >
                    <span className={cn("size-1.5 rounded-full", meta.dot)} />
                    {meta.label}
                    {member.delayMinutes !== null &&
                      ` ${member.delayMinutes} min`}
                  </span>
                </span>
                <span className="shrink-0 text-right text-[11px] text-muted-foreground">
                  {member.serviceUnitName ?? "—"}
                </span>
                <ChevronRight
                  aria-hidden="true"
                  className="shrink-0 text-muted-foreground/50"
                  size={14}
                />
              </Link>
            </li>
          );
        })}
      </ul>
    </DashboardWidget>
  );
}

// ─── Tareas operativas ──────────────────────────────────────────────────────

export interface OperationalTask {
  count: number;
  dueLabel: string | null;
  kind: string;
  label: string;
  owner: string | null;
  route: string;
  severity: Severity;
}

export function OperationalTasksPanel({
  tasks,
}: {
  tasks: readonly OperationalTask[];
}) {
  return (
    <DashboardWidget
      action={{ label: "Ver todas", to: "/regulatory-tasks" }}
      empty={{
        show: tasks.length === 0,
        message: "No hay tareas administrativas pendientes.",
      }}
      hint="Pendientes administrativos ordenados por severidad."
      title="Tareas operativas"
    >
      <ul className="divide-y">
        {tasks.map((task) => {
          const meta = SEVERITY_META[task.severity];
          return (
            <li key={task.kind}>
              <Link
                className="flex items-center gap-2.5 py-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                to={task.route}
              >
                <span
                  className={cn(
                    "flex size-7 shrink-0 items-center justify-center rounded-lg font-semibold text-xs tabular-nums",
                    meta.band,
                    meta.icon
                  )}
                >
                  {task.count}
                </span>
                <span className="min-w-0 flex-1 truncate text-[13px]">
                  {task.label}
                  <span className="sr-only"> — severidad {meta.label}</span>
                </span>
                {task.owner && (
                  <span className="hidden shrink-0 text-[11px] text-muted-foreground sm:inline">
                    {task.owner}
                  </span>
                )}
                {task.dueLabel && (
                  <span className="shrink-0 text-[11px] text-muted-foreground">
                    {task.dueLabel}
                  </span>
                )}
                <ChevronRight
                  aria-hidden="true"
                  className="shrink-0 text-muted-foreground/50"
                  size={14}
                />
              </Link>
            </li>
          );
        })}
      </ul>
    </DashboardWidget>
  );
}

// ─── Cumplimiento e interoperabilidad ───────────────────────────────────────

export interface ComplianceData {
  consents: { pct: number; pending: number; total: number };
  ihce: { failed: number; status: string };
  rips: { pct: number; total: number; withErrors: number };
}

export function CompliancePanel({ data }: { data: ComplianceData }) {
  const rows = [
    {
      label: "RIPS",
      to: "/rips-exports",
      primary:
        data.rips.total === 0
          ? "Sin exports registrados"
          : `${data.rips.pct}% completos`,
      detail:
        data.rips.withErrors > 0
          ? `${data.rips.withErrors} registros con error`
          : null,
      alert: data.rips.withErrors > 0,
    },
    {
      label: "Consentimientos informados",
      to: "/consents",
      primary:
        data.consents.total === 0
          ? "Sin consentimientos registrados"
          : `${data.consents.pct}% vigentes`,
      detail:
        data.consents.pending > 0 ? `${data.consents.pending} revocados` : null,
      alert: data.consents.pending > 0,
    },
    {
      label: "IHCE / FHIR",
      to: "/ihce-bundles",
      primary:
        data.ihce.status === "unknown"
          ? "Estado no disponible"
          : data.ihce.status === "degraded"
            ? "Con incidencias"
            : "Operativo",
      detail:
        data.ihce.failed > 0 ? `${data.ihce.failed} bundles con error` : null,
      alert: data.ihce.status === "degraded",
    },
  ];

  return (
    <DashboardWidget
      action={{ label: "Ver detalle", to: "/regulatory-tasks" }}
      hint="Completitud regulatoria y estado de interoperabilidad."
      title="Cumplimiento e interoperabilidad"
    >
      <ul className="divide-y">
        {rows.map((row) => (
          <li key={row.label}>
            <Link
              className="flex items-center justify-between gap-3 py-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              to={row.to}
            >
              <span className="min-w-0 truncate text-[13px]">{row.label}</span>
              <span className="shrink-0 text-right">
                <span className="block font-medium text-xs">{row.primary}</span>
                {row.detail && (
                  <span
                    className={cn(
                      "block text-[11px]",
                      row.alert
                        ? "text-amber-600 dark:text-amber-400"
                        : "text-muted-foreground"
                    )}
                  >
                    {row.detail}
                  </span>
                )}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </DashboardWidget>
  );
}

// ─── Estado de servicios ────────────────────────────────────────────────────

export interface ServiceHealthItem {
  checkedAt: Date | null;
  detail: string;
  key: string;
  label: string;
  status: ServiceStatus;
}

export function ServiceHealthPanel({
  services,
}: {
  services: readonly ServiceHealthItem[];
}) {
  const lastCheck = services
    .map((s) => s.checkedAt)
    .filter((value): value is Date => value !== null)
    .sort((a, b) => b.getTime() - a.getTime())
    .at(0);

  return (
    <DashboardWidget
      hint="Comprobación técnica de los servicios del sistema."
      title="Estado de servicios"
    >
      <ul className="grid gap-2 sm:grid-cols-2">
        {services.map((service) => {
          const meta = SERVICE_STATUS_META[service.status];
          return (
            <li
              className="rounded-lg border px-3 py-2"
              key={service.key}
              title={service.detail}
            >
              <p className="truncate font-medium text-xs">{service.label}</p>
              <p
                className={cn(
                  "mt-0.5 flex items-center gap-1.5 text-[11px]",
                  meta.text
                )}
              >
                <span className={cn("size-2 rounded-full", meta.dot)} />
                {meta.label}
              </p>
              {service.detail !== meta.label && (
                <p className="mt-0.5 truncate text-[10px] text-muted-foreground">
                  {service.detail}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {lastCheck && (
        <p className="mt-2 flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <ShieldAlert aria-hidden="true" size={11} />
          Última comprobación: {formatClock(lastCheck)}
        </p>
      )}
    </DashboardWidget>
  );
}
