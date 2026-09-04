import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@ibt-his-platform/ui/components/card";
import { Input } from "@ibt-his-platform/ui/components/input";
import { Label } from "@ibt-his-platform/ui/components/label";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { PackageX, RotateCcw } from "lucide-react";
import { useState } from "react";

import { SiteSelect } from "@/components/site-select";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import { orpc } from "@/utils/orpc";

function soles(cents: number): string {
  return (cents / 100).toLocaleString("es-PE", {
    currency: "PEN",
    minimumFractionDigits: 2,
    style: "currency",
  });
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export const Route = createFileRoute("/_authenticated/desperdicio/")({
  beforeLoad: routeAccessBeforeLoad("/desperdicio"),
  component: WasteReportPage,
});

function WasteReportPage() {
  const [siteId, setSiteId] = useState("");
  const [from, setFrom] = useState(
    isoDate(new Date(Date.now() - 30 * 24 * 60 * 60 * 1000))
  );
  const [to, setTo] = useState(isoDate(new Date()));

  const { data: sites } = useQuery(
    orpc.facilities.listSites.queryOptions({ input: { limit: 25, offset: 0 } })
  );
  const activeSiteId = siteId || sites?.sites[0]?.id || "";

  const { data: reasons } = useQuery(
    orpc.medicationDispenses.listReturnReasons.queryOptions({ input: {} })
  );

  const report = useQuery({
    ...orpc.medicationDispenses.wasteReport.queryOptions({
      input: {
        from: new Date(`${from}T00:00:00`),
        siteId: activeSiteId,
        to: new Date(`${to}T23:59:59`),
      },
    }),
    enabled: Boolean(activeSiteId),
  });

  const labels = new Map(
    (reasons?.reasons ?? []).map((reason) => [reason.code, reason.displayName])
  );
  const rows = report.data?.byReason ?? [];
  const maxCents = Math.max(1, ...rows.map((row) => row.cents));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-semibold text-2xl tracking-tight">
            Desperdicio de medicamento
          </h1>
          <p className="max-w-prose text-muted-foreground text-sm">
            Solo cuenta lo que se destruye. Lo que vuelve a stock es una
            devolución, no una pérdida.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label htmlFor="w-from">Desde</Label>
            <Input
              className="w-[150px]"
              id="w-from"
              onChange={(event) => setFrom(event.target.value)}
              type="date"
              value={from}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="w-to">Hasta</Label>
            <Input
              className="w-[150px]"
              id="w-to"
              onChange={(event) => setTo(event.target.value)}
              type="date"
              value={to}
            />
          </div>
          <div className="w-[240px] space-y-1">
            <Label htmlFor="w-site">Sede</Label>
            <SiteSelect id="w-site" onChange={setSiteId} value={activeSiteId} />
          </div>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Card className="border-red-200 dark:border-red-900">
          <CardContent className="pt-5">
            <p className="flex items-center gap-1.5 text-muted-foreground text-xs uppercase tracking-wide">
              <PackageX size={13} />
              Desechado
            </p>
            <p className="mt-1 font-semibold text-2xl text-red-700 tabular-nums dark:text-red-300">
              {soles(report.data?.totalWastedCents ?? 0)}
            </p>
            <p className="mt-0.5 text-muted-foreground text-xs tabular-nums">
              {report.data?.totalWastedUnits ?? 0} unidades
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <p className="flex items-center gap-1.5 text-muted-foreground text-xs uppercase tracking-wide">
              <RotateCcw size={13} />
              Reintegrado a stock
            </p>
            <p className="mt-1 font-semibold text-2xl tabular-nums">
              {report.data?.restockedUnits ?? 0}
            </p>
            <p className="mt-0.5 text-muted-foreground text-xs">
              unidades recuperadas
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <p className="text-muted-foreground text-xs uppercase tracking-wide">
              Por causa administrativa
            </p>
            <p className="mt-1 font-semibold text-2xl tabular-nums">0</p>
            <p className="mt-0.5 text-muted-foreground text-xs">
              El catálogo no admite esa causal
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Desecho por causa</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {report.isLoading ? (
            <p className="text-muted-foreground text-sm">Cargando…</p>
          ) : null}
          {report.error ? (
            <div className="rounded-sm border border-amber-300 bg-amber-50/80 px-3 py-2 text-amber-950 text-sm dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
              <p className="font-medium">No se pudo leer el reporte.</p>
              <p className="mt-1 text-xs">
                Su cuenta puede no tener acceso a esta sede. Un cero aquí no
                significaría que no hubo desecho.
              </p>
            </div>
          ) : null}
          {!(report.isLoading || report.error) && rows.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              No se destruyó medicamento en este periodo.
            </p>
          ) : null}

          {rows.map((row) => (
            <div className="space-y-1.5" key={row.reasonCode}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-medium text-sm">
                  {labels.get(row.reasonCode) ?? row.reasonCode}
                </span>
                <span className="text-sm tabular-nums">
                  {soles(row.cents)}
                  <span className="ml-2 text-muted-foreground text-xs">
                    {row.units} u.
                  </span>
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-red-500"
                  style={{
                    width: `${Math.round((row.cents / maxCents) * 100)}%`,
                  }}
                />
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
