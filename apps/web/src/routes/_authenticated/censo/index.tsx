import { Badge } from "@ibt-his-platform/ui/components/badge";
import { Button } from "@ibt-his-platform/ui/components/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@ibt-his-platform/ui/components/card";
import { Label } from "@ibt-his-platform/ui/components/label";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { AlertTriangle, BedDouble, Stethoscope } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { SiteSelect } from "@/components/site-select";
import { TriageBadge } from "@/components/triage-badge";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import { orpc } from "@/utils/orpc";

function formatStay(minutes: number): string {
  if (minutes < 60) {
    return `${minutes} min`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const rest = minutes % 60;
    return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
  }
  return `${Math.floor(hours / 24)} d ${hours % 24} h`;
}

export const Route = createFileRoute("/_authenticated/censo/")({
  beforeLoad: routeAccessBeforeLoad("/censo"),
  component: CensusPage,
});

function CensusPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [siteId, setSiteId] = useState("");

  const { data: sites } = useQuery(
    orpc.facilities.listSites.queryOptions({ input: { limit: 25, offset: 0 } })
  );
  const activeSiteId = siteId || sites?.sites[0]?.id || "";

  const census = useQuery({
    ...orpc.emergency.census.queryOptions({ input: { siteId: activeSiteId } }),
    enabled: Boolean(activeSiteId),
  });

  const queue = useQuery({
    ...orpc.emergency.queue.queryOptions({ input: { siteId: activeSiteId } }),
    enabled: Boolean(activeSiteId),
  });

  const startCare = useMutation({
    ...orpc.emergency.startCare.mutationOptions(),
    onError: (error: Error) => toast.error(error.message),
    onSuccess: (_result, variables) => {
      queryClient.invalidateQueries();
      toast.success("Atención iniciada");
      // Iniciar la atención lleva al episodio. Quedarse en la cola obliga a
      // buscar al paciente otra vez, que es justo lo que la pantalla evita.
      navigate({
        params: { encounterId: variables.encounterId },
        search: { tab: "summary" },
        to: "/encounters/$encounterId",
      });
    },
  });

  const units = census.data?.units ?? [];
  const occupiedTotal = units.reduce((sum, unit) => sum + unit.occupied, 0);
  const capacityTotal = units.reduce((sum, unit) => sum + unit.capacity, 0);
  const allEntries = queue.data?.entries ?? [];
  // Dos listas, no una con distintivos: quien espera y quien ya está siendo
  // atendido son dos problemas distintos para quien mira la pantalla.
  const entries = allEntries.filter((entry) => entry.startedCareAt === null);
  const inCare = allEntries.filter((entry) => entry.startedCareAt !== null);
  const breached = queue.data?.breachedCount ?? 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-semibold text-2xl tracking-tight">
            Censo y emergencia
          </h1>
          <p className="text-muted-foreground text-sm">
            Ocupación por servicio y cola de emergencia, ordenada por prioridad.
          </p>
        </div>
        <div className="w-[260px] space-y-1">
          <Label htmlFor="censo-site">Sede</Label>
          <SiteSelect
            id="censo-site"
            onChange={setSiteId}
            value={activeSiteId}
          />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardContent className="pt-5">
            <p className="text-muted-foreground text-xs uppercase tracking-wide">
              Camas ocupadas
            </p>
            <p className="mt-1 font-semibold text-2xl tabular-nums">
              {occupiedTotal}
              <span className="ml-1 font-normal text-base text-muted-foreground">
                / {capacityTotal}
              </span>
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <p className="text-muted-foreground text-xs uppercase tracking-wide">
              En espera
            </p>
            <p className="mt-1 font-semibold text-2xl tabular-nums">
              {queue.data?.waitingCount ?? 0}
            </p>
          </CardContent>
        </Card>
        <Card
          className={
            breached > 0 ? "border-red-300 dark:border-red-900" : undefined
          }
        >
          <CardContent className="pt-5">
            <p className="text-muted-foreground text-xs uppercase tracking-wide">
              Fuera de objetivo
            </p>
            <p
              className={`mt-1 flex items-center gap-2 font-semibold text-2xl tabular-nums ${
                breached > 0 ? "text-red-700 dark:text-red-300" : ""
              }`}
            >
              {breached > 0 ? <AlertTriangle size={20} /> : null}
              {breached}
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Stethoscope size={16} />
              Cola de emergencia
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {queue.isLoading ? (
              <p className="text-muted-foreground text-sm">Cargando…</p>
            ) : null}
            {queue.error ? (
              <div className="rounded-sm border border-amber-300 bg-amber-50/80 px-3 py-2 text-amber-950 text-sm dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
                <p className="font-medium">No se pudo leer la cola.</p>
                <p className="mt-1 text-xs">
                  Su cuenta puede no tener acceso a esta sede. Un vacío aquí no
                  significaría que no hay pacientes esperando.
                </p>
              </div>
            ) : null}
            {!(queue.isLoading || queue.error) && entries.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                No hay pacientes clasificados en esta sede.
              </p>
            ) : null}

            {entries.map((entry) => (
              <div
                className={`rounded-sm border px-3 py-2 ${
                  entry.breached
                    ? "border-red-300 bg-red-50/60 dark:border-red-900 dark:bg-red-950/30"
                    : ""
                }`}
                key={entry.id}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-sm">
                    {entry.patientName ?? "Paciente"}
                  </span>
                  <TriageBadge priority={entry.priority} />
                </div>
                <p className="mt-1 text-muted-foreground text-xs">
                  {entry.reasonText}
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  <span className="text-xs tabular-nums">
                    Espera {formatStay(entry.waitedMinutes)}
                    {entry.targetMinutes === null
                      ? " · atención inmediata"
                      : ` · objetivo ${entry.targetMinutes} min`}
                  </span>
                  {entry.breached ? (
                    <Badge className="border-red-300 bg-red-100 text-red-900 dark:border-red-800 dark:bg-red-950/60 dark:text-red-100">
                      {entry.overdueMinutes > 0
                        ? `+${entry.overdueMinutes} min`
                        : "Sin espera admisible"}
                    </Badge>
                  ) : null}
                  {entry.startedCareAt ? (
                    <Badge className="border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-100">
                      En atención
                    </Badge>
                  ) : null}
                </div>
                <div className="mt-2 flex gap-2">
                  {entry.startedCareAt ? null : (
                    <Button
                      disabled={startCare.isPending}
                      onClick={() =>
                        startCare.mutate({ encounterId: entry.encounterId })
                      }
                      size="xs"
                    >
                      Iniciar atención
                    </Button>
                  )}
                  <Link
                    className="inline-flex h-7 items-center rounded-sm border px-2.5 font-medium text-xs hover:bg-muted"
                    params={{ encounterId: entry.encounterId }}
                    search={{ tab: "summary" }}
                    to="/encounters/$encounterId"
                  >
                    Abrir episodio
                  </Link>
                </div>
              </div>
            ))}
            {inCare.length > 0 ? (
              <div className="space-y-2 border-t pt-3">
                <p className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
                  En atención · {inCare.length}
                </p>
                {inCare.map((entry) => (
                  <div
                    className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-emerald-200 bg-emerald-50/40 px-3 py-2 dark:border-emerald-900 dark:bg-emerald-950/20"
                    key={entry.id}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-sm">
                          {entry.patientName ?? "Paciente"}
                        </span>
                        <TriageBadge
                          priority={entry.priority}
                          showLabel={false}
                        />
                      </div>
                      <p className="mt-0.5 text-muted-foreground text-xs tabular-nums">
                        Esperó {formatStay(entry.waitedMinutes)} · atendido
                        desde{" "}
                        {new Date(entry.startedCareAt ?? "").toLocaleTimeString(
                          "es-PE",
                          { hour: "2-digit", minute: "2-digit" }
                        )}
                      </p>
                    </div>
                    <Link
                      className="inline-flex h-7 shrink-0 items-center rounded-sm border px-2.5 font-medium text-xs hover:bg-muted"
                      params={{ encounterId: entry.encounterId }}
                      search={{ tab: "summary" }}
                      to="/encounters/$encounterId"
                    >
                      Abrir episodio
                    </Link>
                  </div>
                ))}
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <BedDouble size={16} />
              Ocupación por servicio
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {census.isLoading ? (
              <p className="text-muted-foreground text-sm">Cargando…</p>
            ) : null}
            {!census.isLoading && units.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                Esta sede no tiene servicios registrados.
              </p>
            ) : null}

            {units.map((unit) => (
              <div className="space-y-1.5" key={unit.serviceUnitId}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium text-sm">
                    {unit.serviceUnitName}
                  </span>
                  <span className="text-muted-foreground text-xs tabular-nums">
                    {unit.capacity > 0
                      ? `${unit.occupied}/${unit.capacity} · ${unit.ratio}%`
                      : `${unit.occupied} paciente${unit.occupied === 1 ? "" : "s"} · sin camas registradas`}
                  </span>
                </div>
                {unit.capacity > 0 ? (
                  <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                    <div
                      className={`h-full rounded-full ${
                        unit.ratio >= 90
                          ? "bg-red-500"
                          : unit.ratio >= 70
                            ? "bg-amber-500"
                            : "bg-emerald-500"
                      }`}
                      style={{ width: `${unit.ratio}%` }}
                    />
                  </div>
                ) : null}
                {unit.patients.length > 0 ? (
                  <ul className="space-y-1 pt-0.5">
                    {unit.patients.map((stay) => (
                      <li
                        className="flex flex-wrap items-center gap-2 text-xs"
                        key={stay.encounterId}
                      >
                        {stay.bedCode ? (
                          <Badge className="gap-1">
                            <BedDouble size={10} />
                            {stay.bedCode}
                          </Badge>
                        ) : null}
                        <Link
                          className="font-medium hover:underline"
                          params={{ encounterId: stay.encounterId }}
                          search={{ tab: "locations" }}
                          to="/encounters/$encounterId"
                        >
                          {stay.patientName ?? "Paciente"}
                        </Link>
                        <span className="text-muted-foreground tabular-nums">
                          {formatStay(stay.stayMinutes)}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
