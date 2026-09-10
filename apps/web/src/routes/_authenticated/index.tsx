import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Navigate, useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { z } from "zod";
import { useMyAccess } from "@/hooks/use-my-access";
import { authClient } from "@/lib/auth-client";
import { PERMISSIONS } from "@/lib/permissions";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import { orpc } from "@/utils/orpc";

import { DashboardHeader, QuickActions } from "./-components/dashboard-header";
import { MetricCards } from "./-components/dashboard-metrics";
import { toDateInput } from "./-components/dashboard-model";
import {
  AttentionQueue,
  ClinicalTeamPanel,
  CompliancePanel,
  type DashboardAlert,
  mfaAlert,
  OperationalTasksPanel,
  PatientFlow,
  ServiceHealthPanel,
  SpecialtyOccupancyPanel,
} from "./-components/dashboard-panels";
import {
  DashboardSkeleton,
  WidgetEmpty,
  WidgetError,
} from "./-components/dashboard-widgets";
import { OperationsTimelineChart } from "./-components/operations-chart";

const searchSchema = z.object({
  date: z.string().optional(),
  site: z.string().optional(),
});

export const Route = createFileRoute("/_authenticated/")({
  beforeLoad: routeAccessBeforeLoad("/"),
  component: DashboardByRole,
  validateSearch: searchSchema,
});

/**
 * A cada oficio, su inicio.
 *
 * El panel operativo es la herramienta de quien **coordina** una sede: cuenta
 * las citas de todos, la ocupación y los tiempos. Enseñárselo a un médico le
 * hace empezar el día leyendo números que no son suyos y buscando después a sus
 * pacientes; y con 18 citas en pantalla, ninguna es la que le toca.
 *
 * Por eso el clínico aterriza en su jornada. No se le niega el panel —esto no
 * es un permiso— sino que se le da primero lo que vino a hacer.
 *
 * Lo mismo vale para farmacia, y por la misma razón: el panel cuenta citas y
 * ocupación, y quien despacha medicamento no decide nada con eso. Su inicio es
 * el desperdicio, que es el indicador que trabaja a diario.
 */
const HOME_BY_ROLE: Record<string, string> = {
  nurse: "/mi-jornada",
  pharmacy: "/desperdicio",
  physician: "/mi-jornada",
};

function DashboardByRole() {
  const { clinicalRoleCodes, isLoading } = useMyAccess();

  if (isLoading) {
    return <DashboardSkeleton />;
  }

  /*
    Solo si **todos** sus roles tienen inicio propio y coinciden en cual. Quien
    ademas coordina necesita el panel, y llevarselo a una pantalla de oficio le
    escondería la herramienta por la que entró.
  */
  const homes = new Set(
    clinicalRoleCodes.map((code) => HOME_BY_ROLE[code] ?? "")
  );
  const [home] = [...homes];

  if (clinicalRoleCodes.length > 0 && homes.size === 1 && home) {
    return <Navigate replace to={home} />;
  }

  return <OperationalDashboard />;
}

/** Refresco en segundo plano del tablero. */
const REFRESH_MS = 60_000;

/** Rol de Better Auth en lenguaje del usuario. */
function roleLabel(role: string | null | undefined): string {
  if (role === "admin") {
    return "Administrador";
  }
  return role ? "Usuario" : "Usuario";
}

function OperationalDashboard() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const { hasPermission, requiresMfaEnrollment } = useMyAccess();
  const { data: session } = authClient.useSession();

  const canWrite = hasPermission(PERMISSIONS.PATIENTS_WRITE);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());

  // Sede y fecha viven en la URL: sobreviven a recargas y a la navegación.
  const date = search.date ?? toDateInput(new Date());
  const siteId = search.site ?? "";

  const patch = (next: Record<string, unknown>) => {
    navigate({ replace: true, search: (prev) => ({ ...prev, ...next }) });
  };

  const { data: sites } = useQuery(
    orpc.facilities.listSites.queryOptions({ input: { limit: 1, offset: 0 } })
  );

  // Sin sede en la URL se toma la primera disponible, para que el tablero
  // muestre datos desde el primer render.
  const effectiveSiteId = siteId || (sites?.sites.at(0)?.id ?? "");

  const summaryQuery = useQuery({
    ...orpc.dashboard.operationalSummary.queryOptions({
      input: {
        siteId: effectiveSiteId,
        date: new Date(`${date}T12:00:00`),
      },
    }),
    enabled: Boolean(effectiveSiteId),
    placeholderData: (previous) => previous,
    refetchInterval: REFRESH_MS,
    refetchOnWindowFocus: true,
  });

  const summary = summaryQuery.data;

  // `alerts === null` significa que el rol no puede ver alertas: el panel se
  // oculta en vez de mostrar una cola vacía que nunca se va a llenar.
  const canSeeAlerts = summary?.alerts !== null || requiresMfaEnrollment;
  const alerts = useMemo<DashboardAlert[]>(() => {
    const list = [...((summary?.alerts ?? []) as DashboardAlert[])];
    if (requiresMfaEnrollment) {
      list.push(mfaAlert());
    }
    return list;
  }, [summary, requiresMfaEnrollment]);

  const agendaHref = `/appointments?site=${effectiveSiteId}&date=${date}`;

  if (summaryQuery.isLoading) {
    return (
      <div className="flex flex-col">
        <DashboardHeader
          alertCount={0}
          date={date}
          generatedAt={null}
          isFetching
          onDateChange={(value) => patch({ date: value })}
          onRefresh={() => summaryQuery.refetch()}
          onSiteChange={(value) => patch({ site: value })}
          siteId={effectiveSiteId}
          stale={false}
          userName={session?.user.name ?? "—"}
          userRole={roleLabel(session?.user.role)}
        />
        <div className="p-6">
          <DashboardSkeleton />
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col">
      <DashboardHeader
        alertCount={alerts.filter((a) => !dismissed.has(a.id)).length}
        date={date}
        generatedAt={summary?.generatedAt ?? null}
        isFetching={summaryQuery.isFetching}
        onDateChange={(value) => patch({ date: value })}
        onRefresh={() => summaryQuery.refetch()}
        onSiteChange={(value) => patch({ site: value })}
        siteId={effectiveSiteId}
        stale={summaryQuery.isError}
        userName={session?.user.name ?? "—"}
        userRole={roleLabel(session?.user.role)}
      />

      <div className="space-y-4 p-6">
        <QuickActions canWrite={canWrite} />

        {!effectiveSiteId && (
          <WidgetEmpty message="Seleccione una sede para ver la operación del día." />
        )}

        {summaryQuery.isError && (
          <WidgetError
            onRetry={() => summaryQuery.refetch()}
            title="el panel operativo"
          />
        )}

        {summary && (
          <>
            {summary.metrics && (
              <MetricCards
                date={date}
                metrics={summary.metrics}
                siteId={effectiveSiteId}
              />
            )}

            <div className="grid gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
              <OperationsTimelineChart
                agendaHref={agendaHref}
                byHour={summary.hourly}
                bySpecialty={summary.specialtyOccupancy ?? []}
                onSelectHour={() => navigate({ to: agendaHref })}
              />
              {canSeeAlerts && (
                <AttentionQueue
                  alerts={alerts}
                  dismissed={dismissed}
                  onDismiss={(id) =>
                    setDismissed((prev) => new Set(prev).add(id))
                  }
                />
              )}
            </div>

            <div className="grid gap-4 lg:grid-cols-3">
              {summary.patientFlow && (
                <PatientFlow
                  agendaHref={agendaHref}
                  flow={summary.patientFlow}
                  upcoming={summary.upcoming ?? []}
                />
              )}
              {summary.specialtyOccupancy && (
                <SpecialtyOccupancyPanel items={summary.specialtyOccupancy} />
              )}
              {summary.clinicalTeam && (
                <ClinicalTeamPanel team={summary.clinicalTeam} />
              )}
            </div>

            <div className="grid gap-4 lg:grid-cols-3">
              {summary.tasks && <OperationalTasksPanel tasks={summary.tasks} />}
              {summary.compliance && (
                <CompliancePanel data={summary.compliance} />
              )}
              <ServiceHealthPanel services={summary.services} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
