import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Button } from "@wellfit-emr/ui/components/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@wellfit-emr/ui/components/card";
import { Label } from "@wellfit-emr/ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@wellfit-emr/ui/components/select";
import { cn } from "@wellfit-emr/ui/lib/utils";
import { BellRing, Check, Eye, Info, Phone, RotateCcw, X } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { PermissionGate } from "@/components/permission-gate";
import { PERMISSIONS } from "@/lib/permissions";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import { orpc, queryClient } from "@/utils/orpc";

export const Route = createFileRoute("/_authenticated/appointments/avisos")({
  beforeLoad: routeAccessBeforeLoad("/appointments/avisos"),
  component: NotificationsPage,
});

const KIND_LABELS: Record<string, string> = {
  appointment_cancelled: "Cita cancelada",
  appointment_reminder: "Recordatorio",
  appointment_rescheduled: "Cambio de horario",
  waitlist_offer: "Cupo disponible",
};

const CHANNEL_LABELS: Record<string, string> = {
  email: "Correo",
  phone_call: "Llamada",
  sms: "SMS",
  whatsapp: "WhatsApp",
};

const STATUS_STYLE: Record<string, { chip: string; label: string }> = {
  cancelled: { chip: "bg-muted text-muted-foreground", label: "Anulado" },
  expired: { chip: "bg-muted text-muted-foreground", label: "Caducado" },
  failed: {
    chip: "bg-red-500/15 text-red-700 dark:text-red-400",
    label: "Falló",
  },
  pending: {
    chip: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
    label: "Pendiente",
  },
  sent: {
    chip: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
    label: "Atendido",
  },
};

function StatusChip({ status }: { status: string }) {
  const style = STATUS_STYLE[status] ?? {
    chip: "bg-muted text-muted-foreground",
    label: status,
  };
  return (
    <span
      className={cn(
        "shrink-0 rounded-full px-2 py-0.5 font-medium text-[11px]",
        style.chip
      )}
    >
      {style.label}
    </span>
  );
}

function StatCard({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border bg-card p-3">
      <p className="text-[11px] text-muted-foreground uppercase tracking-wide">
        {label}
      </p>
      <p className="mt-1 font-semibold text-2xl tabular-nums">{value}</p>
    </div>
  );
}

function NotificationsPage() {
  const [siteId, setSiteId] = useState("");
  const [statusFilter, setStatusFilter] = useState("pending");
  const [revealed, setRevealed] = useState<Record<string, string>>({});

  useEffect(() => {
    document.title = "Avisos a pacientes | WellFit EMR";
    return () => {
      document.title = "WellFit EMR";
    };
  }, []);

  const { data: sitesData } = useQuery(
    orpc.facilities.listSites.queryOptions({ input: { limit: 100, offset: 0 } })
  );

  const listQuery = useQuery({
    ...orpc.notifications.list.queryOptions({
      input: {
        limit: 100,
        siteId,
        ...(statusFilter
          ? {
              status: statusFilter as
                | "pending"
                | "sent"
                | "failed"
                | "cancelled"
                | "expired",
            }
          : {}),
      },
    }),
    enabled: siteId.length > 0,
  });

  const invalidate = () =>
    queryClient.invalidateQueries({
      queryKey: orpc.notifications.list.key({ type: "query" }),
    });

  const revealMutation = useMutation({
    ...orpc.notifications.revealRecipient.mutationOptions(),
    onError: (error: Error) => toast.error(error.message),
  });

  const handleMutation = useMutation({
    ...orpc.notifications.markHandled.mutationOptions(),
    onError: (error: Error) => toast.error(error.message),
    onSuccess: () => {
      toast.success("Aviso cerrado");
      invalidate();
    },
  });

  const retryMutation = useMutation({
    ...orpc.notifications.retry.mutationOptions(),
    onError: (error: Error) => toast.error(error.message),
    onSuccess: () => {
      toast.success("Aviso puesto de nuevo en cola");
      invalidate();
    },
  });

  const items = listQuery.data?.items ?? [];
  const counts = listQuery.data?.counts;

  return (
    <div className="flex flex-col">
      <PageHeader
        description="Recordatorios y avisos que hay que hacer llegar al paciente"
        icon={BellRing}
        iconBgClass="bg-violet-50 text-violet-600"
        title="Avisos a pacientes"
      />

      <div className="space-y-4 p-6">
        <p className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-amber-800 text-xs leading-snug dark:text-amber-300">
          <Info aria-hidden="true" className="mt-0.5 shrink-0" size={14} />
          <span>
            <strong>No hay proveedor de SMS ni de correo conectado.</strong> Los
            avisos no se envían solos: quedan aquí con el mensaje ya redactado
            para que alguien llame y lo marque como atendido. Cuando se conecte
            un proveedor, esta misma bandeja pasa a despacharse sola.
          </span>
        </p>

        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label className="text-[11px]">Sede</Label>
            <Select
              onValueChange={(value) => setSiteId(String(value))}
              value={siteId}
            >
              <SelectTrigger className="w-56">
                <SelectValue placeholder="Selecciona la sede" />
              </SelectTrigger>
              <SelectContent>
                {sitesData?.sites.map((site) => (
                  <SelectItem key={site.id} value={site.id}>
                    {site.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label className="text-[11px]">Estado</Label>
            <Select
              onValueChange={(v) => setStatusFilter(v as string)}
              value={statusFilter}
            >
              <SelectTrigger className="w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="pending">Pendiente</SelectItem>
                <SelectItem value="sent">Atendido</SelectItem>
                <SelectItem value="failed">Falló</SelectItem>
                <SelectItem value="cancelled">Anulado</SelectItem>
                <SelectItem value="expired">Caducado</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {!siteId && (
          <EmptyState
            description="Elija una sede para ver los avisos pendientes."
            title="Seleccione una sede"
          />
        )}

        {siteId && counts && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="Pendientes" value={counts.pending} />
            <StatCard label="Atendidos" value={counts.sent} />
            <StatCard label="Fallidos" value={counts.failed} />
            <StatCard label="Anulados" value={counts.cancelled} />
          </div>
        )}

        {siteId && !listQuery.isLoading && items.length === 0 && (
          <EmptyState
            description="No hay avisos con ese estado en esta sede."
            title="Sin avisos"
          />
        )}

        {items.length > 0 && (
          <Card size="sm">
            <CardHeader>
              <CardTitle>
                {items.length} aviso{items.length === 1 ? "" : "s"} · por fecha
                de envío
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <ul className="divide-y">
                {items.map((item) => (
                  <li className="space-y-1.5 px-4 py-3" key={item.id}>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-sm">
                        {item.patientName}
                      </span>
                      <StatusChip status={item.status} />
                      <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                        {KIND_LABELS[item.kind] ?? item.kind}
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        {CHANNEL_LABELS[item.channel] ?? item.channel} ·{" "}
                        {revealed[item.id] ?? item.recipient}
                      </span>
                    </div>

                    <p className="text-muted-foreground text-xs leading-snug">
                      {item.body}
                    </p>

                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <span className="text-[11px] text-muted-foreground">
                        Programado:{" "}
                        {new Date(item.scheduledFor).toLocaleString("es-CO", {
                          day: "2-digit",
                          hour: "2-digit",
                          minute: "2-digit",
                          month: "short",
                        })}
                      </span>

                      {!revealed[item.id] && (
                        <Button
                          onClick={async () => {
                            const result = await revealMutation.mutateAsync({
                              id: item.id,
                            });
                            setRevealed((prev) => ({
                              ...prev,
                              [item.id]: result.recipient,
                            }));
                          }}
                          size="sm"
                          title="Ver el dato de contacto completo (queda auditado)"
                          variant="ghost"
                        >
                          <Eye className="mr-1" size={13} />
                          Ver contacto
                        </Button>
                      )}

                      <PermissionGate permission={PERMISSIONS.PATIENTS_WRITE}>
                        {item.status === "pending" && (
                          <>
                            <Button
                              disabled={handleMutation.isPending}
                              onClick={() =>
                                handleMutation.mutate({
                                  id: item.id,
                                  status: "sent",
                                })
                              }
                              size="sm"
                            >
                              <Check className="mr-1" size={13} />
                              Marcar avisado
                            </Button>
                            <Button
                              disabled={handleMutation.isPending}
                              onClick={() =>
                                handleMutation.mutate({
                                  id: item.id,
                                  status: "cancelled",
                                })
                              }
                              size="sm"
                              variant="ghost"
                            >
                              <X className="mr-1" size={13} />
                              No aplica
                            </Button>
                          </>
                        )}
                        {(item.status === "failed" ||
                          item.status === "expired") && (
                          <Button
                            disabled={retryMutation.isPending}
                            onClick={() =>
                              retryMutation.mutate({ id: item.id })
                            }
                            size="sm"
                            variant="outline"
                          >
                            <RotateCcw className="mr-1" size={13} />
                            Reintentar
                          </Button>
                        )}
                      </PermissionGate>
                    </div>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}

        <p className="flex items-start gap-2 text-muted-foreground text-xs">
          <Phone aria-hidden="true" className="mt-0.5 shrink-0" size={13} />
          Los recordatorios se programan solos al agendar, 24 horas antes de la
          cita. Al cancelar o reprogramar una cita, su recordatorio se anula y
          se genera el aviso correspondiente.
        </p>
      </div>
    </div>
  );
}
