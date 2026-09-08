import { Button } from "@ibt-his-platform/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@ibt-his-platform/ui/components/dropdown-menu";
import { cn } from "@ibt-his-platform/ui/lib/utils";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  CircleAlert,
  Eye,
  Info,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { useMyAccess } from "@/hooks/use-my-access";
import { PERMISSIONS } from "@/lib/permissions";
import { orpc, queryClient } from "@/utils/orpc";

/**
 * La campana: lo que el servicio tiene pendiente de atender.
 *
 * No es la bandeja de avisos al paciente —esa manda SMS y correo—. Aquí no
 * sale nada del sistema: es trabajo que alguien tiene que coger ahora, y por
 * eso vive en la barra superior y no en una pantalla a la que haya que ir.
 * Quien tiene que enterarse de un traspaso es justo quien no sabía que venía.
 *
 * Es reutilizable: consume `staffAlerts.list`, que no sabe nada de traspasos.
 * El siguiente tipo de aviso aparece aquí sin tocar este componente.
 */

/** Cada minuto: un aviso que envejece cambia de gravedad al leerlo. */
const REFRESH_MS = 60_000;

const SEVERITY_STYLE = {
  critical: {
    dot: "bg-red-500",
    icon: CircleAlert,
    row: "border-red-500/40 bg-red-500/5",
    text: "text-red-700",
  },
  info: {
    dot: "bg-blue-500",
    icon: Info,
    row: "border-border",
    text: "text-muted-foreground",
  },
  warning: {
    dot: "bg-amber-500",
    icon: AlertTriangle,
    row: "border-amber-500/40 bg-amber-500/5",
    text: "text-amber-700",
  },
} as const;

type Severity = keyof typeof SEVERITY_STYLE;

interface AlertRow {
  acknowledgedAt: Date | string | null;
  body: string;
  effectiveSeverity: Severity;
  entityId: string;
  entityType: string;
  id: string;
  minutesOpen: number;
  serviceUnitId: string | null;
  serviceUnitName: string | null;
  title: string;
}

function waitLabel(minutes: number): string {
  if (minutes < 1) {
    return "ahora";
  }
  if (minutes < 60) {
    return `hace ${minutes} min`;
  }
  const hours = Math.floor(minutes / 60);
  return `hace ${hours} h`;
}

/**
 * A dónde lleva cada aviso.
 *
 * Se resuelve aquí y no en la base: las rutas son de esta capa y cambian con
 * ella, y un aviso de hace un mes no puede quedarse apuntando a una dirección
 * que ya no existe.
 */
function targetFor(alert: AlertRow, siteId: string) {
  if (alert.entityType === "care_handoff") {
    return {
      search: {
        serviceUnitId: alert.serviceUnitId ?? undefined,
        siteId,
      },
      to: "/traspasos" as const,
    };
  }
  return null;
}

function AlertItem({
  alert,
  onAcknowledge,
  onOpen,
}: {
  alert: AlertRow;
  onAcknowledge: () => void;
  onOpen: (() => void) | null;
}) {
  const style = SEVERITY_STYLE[alert.effectiveSeverity];
  const Icon = style.icon;

  return (
    <li className={cn("rounded-sm border px-3 py-2", style.row)}>
      <div className="flex items-start gap-2">
        <Icon className={cn("mt-0.5 shrink-0", style.text)} size={14} />
        <div className="min-w-0 flex-1">
          <p className="font-medium text-sm leading-snug">{alert.title}</p>
          <p className="text-muted-foreground text-xs">{alert.body}</p>
          <p className="mt-1 flex items-center gap-2 text-[11px] text-muted-foreground">
            {waitLabel(alert.minutesOpen)}
            {alert.serviceUnitName && <span>· {alert.serviceUnitName}</span>}
            {alert.acknowledgedAt && (
              <span className="flex items-center gap-1">
                · <Eye size={10} /> alguien está en ello
              </span>
            )}
          </p>
        </div>
      </div>

      <div className="mt-1.5 flex items-center gap-2">
        {!alert.acknowledgedAt && (
          <Button
            className="h-6 px-2 text-[11px]"
            onClick={onAcknowledge}
            size="sm"
            type="button"
            variant="outline"
          >
            <Eye className="mr-1" size={11} />
            Lo veo yo
          </Button>
        )}
        {onOpen && (
          <Button
            className="ml-auto h-6 px-2 text-[11px]"
            onClick={onOpen}
            size="sm"
            type="button"
          >
            Abrir
            <ArrowRight className="ml-1" size={11} />
          </Button>
        )}
      </div>
    </li>
  );
}

export function StaffAlertBell() {
  const { hasPermission, organizationWideSites, siteIds } = useMyAccess();
  const canRead = hasPermission(PERMISSIONS.CLINICAL_RECORDS_READ);
  const canAcknowledge = hasPermission(PERMISSIONS.CLINICAL_RECORDS_WRITE);

  const navigate = useNavigate();
  const [open, setOpen] = useState(false);

  /*
    La sede del usuario. Un aviso es de un sitio concreto, y quien trabaja en
    el policlínico no tiene por qué enterarse de lo que pasa en el hospital.

    Quien tiene alcance sobre toda la organización no tiene «su» sede, así que
    se toma la primera del catálogo: es una elección arbitraria y por eso el
    panel dice de qué sede habla. Elegirla a mano es lo siguiente, no algo que
    se pueda adivinar aquí.
  */
  const { data: sites } = useQuery({
    ...orpc.facilities.listSites.queryOptions({
      input: { limit: 1, offset: 0 },
    }),
    enabled: canRead && organizationWideSites,
  });

  const siteId = siteIds[0] ?? sites?.sites?.[0]?.id ?? "";
  const siteName = sites?.sites?.[0]?.name ?? null;

  const { data } = useQuery({
    ...orpc.staffAlerts.list.queryOptions({ input: { siteId } }),
    enabled: canRead && Boolean(siteId),
    refetchInterval: REFRESH_MS,
    retry: false,
    meta: { suppressAccessDeniedToast: true },
  });

  const acknowledgeMutation = useMutation({
    ...orpc.staffAlerts.acknowledge.mutationOptions(),
    onError: (error) => {
      toast.error(error.message || "No fue posible marcar el aviso.");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: orpc.staffAlerts.list.key({ type: "query" }),
      });
    },
  });

  if (!(canRead && siteId)) {
    return null;
  }

  const alerts = (data?.alerts ?? []) as AlertRow[];
  const counts = data?.counts ?? { critical: 0, info: 0, warning: 0 };
  const urgent = counts.critical + counts.warning;

  return (
    <DropdownMenu onOpenChange={setOpen} open={open}>
      <DropdownMenuTrigger
        aria-label={
          alerts.length === 0
            ? "Sin avisos pendientes"
            : `${alerts.length} aviso(s) pendiente(s)`
        }
        className="relative inline-flex size-9 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        <Bell size={18} />
        {alerts.length > 0 && (
          <span
            className={cn(
              "absolute -top-0.5 -right-0.5 flex min-w-4 items-center justify-center rounded-full px-1 font-semibold text-[10px] text-white",
              urgent > 0 ? "bg-red-600" : "bg-blue-600"
            )}
          >
            {alerts.length > 9 ? "9+" : alerts.length}
          </span>
        )}
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" className="w-96 p-0">
        <div className="flex items-center justify-between border-b px-3 py-2">
          <span className="min-w-0">
            <span className="block font-semibold text-sm">
              Avisos del servicio
            </span>
            {organizationWideSites && siteName && (
              <span className="block truncate text-[11px] text-muted-foreground">
                {siteName}
              </span>
            )}
          </span>
          {alerts.length > 0 && (
            <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              {(["critical", "warning", "info"] as const)
                .filter((severity) => counts[severity] > 0)
                .map((severity) => (
                  <span className="flex items-center gap-1" key={severity}>
                    <span
                      className={cn(
                        "size-1.5 rounded-full",
                        SEVERITY_STYLE[severity].dot
                      )}
                    />
                    {counts[severity]}
                  </span>
                ))}
            </span>
          )}
        </div>

        {alerts.length === 0 ? (
          <p className="px-3 py-8 text-center text-muted-foreground text-sm">
            Nada pendiente de atender.
          </p>
        ) : (
          <ul className="max-h-[60vh] space-y-2 overflow-y-auto p-2">
            {alerts.map((alert) => {
              const target = targetFor(alert, siteId);
              return (
                <AlertItem
                  alert={alert}
                  key={alert.id}
                  onAcknowledge={() => {
                    if (!canAcknowledge) {
                      toast.error(
                        "Hace falta permiso de escritura clínica para tomar un aviso."
                      );
                      return;
                    }
                    acknowledgeMutation.mutate({ id: alert.id });
                  }}
                  onOpen={
                    target
                      ? () => {
                          setOpen(false);
                          navigate(target);
                        }
                      : null
                  }
                />
              );
            })}
          </ul>
        )}

        <p className="border-t px-3 py-2 text-[11px] text-muted-foreground">
          Un aviso se apaga cuando se atiende, no al leerlo.
        </p>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
