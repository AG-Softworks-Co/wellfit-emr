import { Badge } from "@ibt-his-platform/ui/components/badge";
import { Button, buttonVariants } from "@ibt-his-platform/ui/components/button";
import { Label } from "@ibt-his-platform/ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@ibt-his-platform/ui/components/select";
import { cn } from "@ibt-his-platform/ui/lib/utils";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  Check,
  Clock,
  Inbox,
  Loader2,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";

import { PageHeader } from "@/components/page-header";
import { useMyAccess } from "@/hooks/use-my-access";
import { PERMISSIONS } from "@/lib/permissions";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import { orpc, queryClient } from "@/utils/orpc";

import { SiteSelect } from "./agenda/-components/agenda-shared";

/**
 * Lo que este servicio tiene pendiente de recibir.
 *
 * Sin bandeja, un traspaso entregado es un texto que nadie sabe que existe:
 * quedaría archivado en el episodio, y el episodio solo lo abre quien ya sabe
 * que ese paciente viene. Esta pantalla es la que convierte el traspaso en algo
 * que llega.
 *
 * Es de servicio y no de persona a propósito: el paciente llega a planta, y
 * quien lo recibe es quien esté de turno, no quien alguien eligiera media hora
 * antes.
 */

const searchSchema = z.object({
  serviceUnitId: z.string().optional(),
  siteId: z.string().optional(),
});

export const Route = createFileRoute("/_authenticated/traspasos")({
  beforeLoad: routeAccessBeforeLoad("/traspasos"),
  component: HandoffInboxPage,
  validateSearch: searchSchema,
});

interface InboxRow {
  assessment: string;
  background: string;
  deliveredAt: Date | string;
  encounterId: string;
  fromPractitionerName: string | null;
  fromServiceUnitName: string | null;
  id: string;
  recommendation: string | null;
  situation: string;
  toServiceUnitName: string | null;
}

function minutesSince(value: Date | string): number {
  return Math.max(
    0,
    Math.floor((Date.now() - new Date(value).getTime()) / 60_000)
  );
}

function waitLabel(minutes: number): string {
  if (minutes < 60) {
    return `${minutes} min`;
  }
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${minutes % 60} min`;
}

function InboxCard({
  onAccept,
  pending,
  row,
  staleMinutes,
}: {
  onAccept: () => void;
  pending: boolean;
  row: InboxRow;
  staleMinutes: number;
}) {
  const waited = minutesSince(row.deliveredAt);
  const stale = waited >= staleMinutes;

  return (
    <li
      className={cn(
        "rounded-sm border bg-card",
        stale && "border-amber-500/50 bg-amber-500/5"
      )}
    >
      <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
        <span className="flex items-center gap-1.5 font-medium text-sm">
          {row.fromServiceUnitName ?? "—"}
          <ArrowRight className="text-muted-foreground" size={13} />
          {row.toServiceUnitName ?? "—"}
        </span>
        <Badge
          className={cn(
            "gap-1",
            stale
              ? "border-amber-500/50 bg-amber-500/10 text-amber-800"
              : "border-border text-muted-foreground"
          )}
          variant="outline"
        >
          <Clock size={11} />
          {waitLabel(waited)}
          {stale ? " sin aceptar" : ""}
        </Badge>
        <span className="ml-auto text-[11px] text-muted-foreground">
          Entrega: {row.fromPractitionerName ?? "—"}
        </span>
      </div>

      <dl className="space-y-1.5 px-3 py-2.5 text-sm">
        <div>
          <dt className="font-medium text-[11px] text-muted-foreground uppercase">
            Situación
          </dt>
          <dd className="whitespace-pre-wrap">{row.situation}</dd>
        </div>
        <div>
          <dt className="font-medium text-[11px] text-muted-foreground uppercase">
            Antecedentes
          </dt>
          <dd className="whitespace-pre-wrap">{row.background}</dd>
        </div>
        <div>
          <dt className="font-medium text-[11px] text-muted-foreground uppercase">
            Evaluación
          </dt>
          <dd className="whitespace-pre-wrap">{row.assessment}</dd>
        </div>
        {row.recommendation && (
          <div>
            <dt className="font-medium text-[11px] text-muted-foreground uppercase">
              Recomendación
            </dt>
            <dd className="whitespace-pre-wrap">{row.recommendation}</dd>
          </div>
        )}
      </dl>

      <div className="flex flex-wrap items-center gap-2 border-t px-3 py-2">
        <Link
          className={buttonVariants({ size: "sm", variant: "outline" })}
          params={{ encounterId: row.encounterId }}
          search={{ tab: "handoff" }}
          to="/encounters/$encounterId"
        >
          Abrir la atención
        </Link>
        <Button
          className="ml-auto"
          disabled={pending}
          onClick={onAccept}
          size="sm"
          type="button"
        >
          {pending ? (
            <Loader2 className="mr-1 animate-spin" size={12} />
          ) : (
            <Check className="mr-1" size={12} />
          )}
          Aceptar traspaso
        </Button>
      </div>
    </li>
  );
}

function HandoffInboxPage() {
  const { hasPermission } = useMyAccess();
  const canManage = hasPermission(PERMISSIONS.CLINICAL_RECORDS_WRITE);

  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const siteId = search.siteId ?? "";
  const serviceUnitId = search.serviceUnitId ?? "";

  const patchSearch = (patch: z.infer<typeof searchSchema>) =>
    navigate({ replace: true, search: { ...search, ...patch } });

  const [acceptingId, setAcceptingId] = useState<string | null>(null);

  const { data: units } = useQuery({
    ...orpc.facilities.listServiceUnits.queryOptions({
      input: { limit: 50, offset: 0, siteId },
    }),
    enabled: Boolean(siteId),
  });

  const { data, isLoading } = useQuery({
    ...orpc.careHandoffs.inbox.queryOptions({
      input: { serviceUnitId, siteId },
    }),
    enabled: Boolean(siteId && serviceUnitId),
    /* Un traspaso pendiente envejece: la espera se mide en minutos. */
    refetchInterval: 60_000,
    retry: false,
  });

  const acceptMutation = useMutation({
    ...orpc.careHandoffs.accept.mutationOptions(),
    onError: (error) => {
      toast.error(error.message || "No fue posible aceptar el traspaso.");
      setAcceptingId(null);
    },
    onSuccess: () => {
      toast.success("Traspaso aceptado: la responsabilidad queda registrada.");
      setAcceptingId(null);
      /*
        La campana también, y no solo la bandeja: el aviso de este traspaso ya
        no describe nada. Un minuto viendo un aviso de algo que acaba de
        atenderse es lo que hace que la gente deje de mirar la campana.
      */
      for (const key of [
        orpc.careHandoffs.inbox.key({ type: "query" }),
        orpc.careHandoffs.listForEncounter.key({ type: "query" }),
        orpc.staffAlerts.list.key({ type: "query" }),
      ]) {
        queryClient.invalidateQueries({ queryKey: key });
      }
    },
  });

  const rows = (data?.handoffs ?? []) as InboxRow[];
  const staleMinutes = data?.staleMinutes ?? 30;

  return (
    <div className="flex flex-col">
      <PageHeader
        breadcrumbs={[{ label: "Clínico" }, { label: "Traspasos" }]}
        description="Pacientes que otro servicio entrega a este, con lo que hace falta saber para recibirlos."
        icon={ArrowLeftRight}
        title="Traspasos recibidos"
      />

      <div className="space-y-4 p-6">
        <div className="flex flex-wrap items-end gap-3 rounded-sm border bg-card p-3">
          <div className="min-w-[220px] flex-1 space-y-1.5">
            <Label htmlFor="handoff-site">Sede</Label>
            <SiteSelect
              onChange={(value) =>
                patchSearch({
                  serviceUnitId: undefined,
                  siteId: value || undefined,
                })
              }
              value={siteId}
            />
          </div>
          <div className="min-w-[220px] flex-1 space-y-1.5">
            <Label htmlFor="handoff-unit">Servicio que recibe</Label>
            <Select
              onValueChange={(value) =>
                patchSearch({ serviceUnitId: String(value) || undefined })
              }
              value={serviceUnitId}
            >
              <SelectTrigger disabled={!siteId} id="handoff-unit">
                <SelectValue placeholder="Elija el servicio" />
              </SelectTrigger>
              <SelectContent>
                {(units?.serviceUnits ?? []).map((unit) => (
                  <SelectItem key={unit.id} value={unit.id}>
                    {unit.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {data && rows.length > 0 && (
            <div className="flex items-center gap-2 text-sm">
              <Badge variant="outline">{rows.length} pendiente(s)</Badge>
              {data.staleCount > 0 && (
                <Badge className="gap-1 border-amber-500/50 bg-amber-500/10 text-amber-800">
                  <AlertTriangle size={11} />
                  {data.staleCount} sin aceptar en {staleMinutes} min
                </Badge>
              )}
            </div>
          )}
        </div>

        {!(siteId && serviceUnitId) && (
          <p className="rounded-sm border border-dashed p-10 text-center text-muted-foreground text-sm">
            Elija la sede y el servicio para ver lo que tiene pendiente de
            recibir.
          </p>
        )}

        {siteId && serviceUnitId && isLoading && (
          <p className="p-6 text-muted-foreground text-sm">Cargando...</p>
        )}

        {siteId && serviceUnitId && !isLoading && rows.length === 0 && (
          <div className="flex flex-col items-center gap-2 rounded-sm border border-dashed p-10 text-center">
            <Inbox className="text-muted-foreground/50" size={28} />
            <p className="font-medium text-sm">Nada pendiente de recibir</p>
            <p className="text-muted-foreground text-xs">
              Cuando otro servicio entregue un paciente a este, aparecerá aquí.
            </p>
          </div>
        )}

        <ul className="space-y-3">
          {rows.map((row) => (
            <InboxCard
              key={row.id}
              onAccept={() => {
                if (!canManage) {
                  toast.error(
                    "Aceptar un traspaso es asumir la responsabilidad: hace falta permiso de escritura clínica."
                  );
                  return;
                }
                setAcceptingId(row.id);
                acceptMutation.mutate({ id: row.id });
              }}
              pending={acceptingId === row.id}
              row={row}
              staleMinutes={staleMinutes}
            />
          ))}
        </ul>
      </div>
    </div>
  );
}
