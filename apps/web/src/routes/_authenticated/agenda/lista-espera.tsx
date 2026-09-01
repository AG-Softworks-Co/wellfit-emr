import { Button } from "@ibt-his-platform/ui/components/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@ibt-his-platform/ui/components/card";
import { Input } from "@ibt-his-platform/ui/components/input";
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
import { createFileRoute } from "@tanstack/react-router";
import { CalendarClock, ListPlus, Phone, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { PermissionGate } from "@/components/permission-gate";
import { PERMISSIONS } from "@/lib/permissions";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import { orpc, queryClient } from "@/utils/orpc";

import { SiteSelect } from "./-components/agenda-shared";

export const Route = createFileRoute("/_authenticated/agenda/lista-espera")({
  beforeLoad: routeAccessBeforeLoad("/agenda/lista-espera"),
  component: WaitlistPage,
});

/** La cola se ordena por antigüedad; la prioridad se marca aparte. */
function PriorityBadge({ priority }: { priority: string }) {
  const isPriority = priority === "priority";
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full px-2 py-0.5 font-medium text-[11px]",
        isPriority
          ? "bg-amber-500/15 text-amber-700 dark:text-amber-400"
          : "bg-muted text-muted-foreground"
      )}
    >
      {isPriority ? "Prioritaria" : "Normal"}
    </span>
  );
}

function WaitBadge({ days }: { days: number }) {
  // Más de 30 días esperando es la señal que hay que ver de un vistazo.
  const critical = days >= 30;
  return (
    <span
      className={cn(
        "shrink-0 font-medium text-xs tabular-nums",
        critical ? "text-red-600 dark:text-red-400" : "text-muted-foreground"
      )}
    >
      {days === 0 ? "hoy" : `${days} d`}
    </span>
  );
}

function StatCard({
  hint,
  label,
  value,
}: {
  hint?: string;
  label: string;
  value: number | string;
}) {
  return (
    <div className="rounded-lg border bg-card p-3">
      <p className="text-[11px] text-muted-foreground uppercase tracking-wide">
        {label}
      </p>
      <p className="mt-1 font-semibold text-2xl tabular-nums">{value}</p>
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

function WaitlistPage() {
  const [siteId, setSiteId] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [search, setSearch] = useState("");

  useEffect(() => {
    document.title = "Lista de espera | IBT HIS Platform";
    return () => {
      document.title = "IBT HIS Platform";
    };
  }, []);

  const listQuery = useQuery({
    ...orpc.waitlist.list.queryOptions({
      input: {
        onlyOpen: true,
        siteId,
        ...(priorityFilter
          ? { priority: priorityFilter as "normal" | "priority" }
          : {}),
      },
    }),
    enabled: siteId.length > 0,
  });

  const resolveMutation = useMutation({
    ...orpc.waitlist.resolve.mutationOptions(),
    onError: (error: Error) => {
      toast.error(error.message || "No se pudo cerrar la solicitud");
    },
    onSuccess: () => {
      toast.success("Solicitud cerrada");
      queryClient.invalidateQueries({
        queryKey: orpc.waitlist.list.key({ type: "query" }),
      });
    },
  });

  const entries = listQuery.data?.entries ?? [];
  const stats = listQuery.data?.stats;

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) {
      return entries;
    }
    return entries.filter(
      (entry) =>
        entry.patientName.toLowerCase().includes(term) ||
        (entry.patientDocument ?? "").includes(term) ||
        entry.reason.toLowerCase().includes(term)
    );
  }, [entries, search]);

  return (
    <div className="flex flex-col">
      <PageHeader
        description="Pacientes que pidieron cita y todavía no tienen cupo"
        icon={CalendarClock}
        iconBgClass="bg-amber-50 text-amber-600"
        title="Lista de espera"
      />

      <div className="space-y-4 p-6">
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label className="text-[11px]">Sede</Label>
            <SiteSelect onChange={setSiteId} value={siteId} />
          </div>
          <div className="space-y-1">
            <Label className="text-[11px]">Prioridad</Label>
            <Select
              onValueChange={(v) => setPriorityFilter(v as string)}
              value={priorityFilter}
            >
              <SelectTrigger className="w-40">
                <SelectValue placeholder="Todas" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="">Todas</SelectItem>
                <SelectItem value="priority">Prioritaria</SelectItem>
                <SelectItem value="normal">Normal</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="min-w-[16rem] flex-1 space-y-1">
            <Label className="text-[11px]">Buscar</Label>
            <Input
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Paciente, documento o motivo"
              value={search}
            />
          </div>
        </div>

        {!siteId && (
          <EmptyState
            description="Elija una sede para ver quién está esperando cita."
            title="Seleccione una sede"
          />
        )}

        {siteId && stats && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="En espera" value={stats.total} />
            <StatCard label="Prioritarias" value={stats.priority} />
            <StatCard
              hint="días"
              label="Espera media"
              value={stats.averageWaitDays}
            />
            <StatCard
              hint="días"
              label="Espera más larga"
              value={stats.longestWaitDays}
            />
          </div>
        )}

        {siteId && !listQuery.isLoading && visible.length === 0 && (
          <EmptyState
            description="Nadie está esperando cita en esta sede con los filtros actuales."
            title="Sin solicitudes en espera"
          />
        )}

        {visible.length > 0 && (
          <Card size="sm">
            <CardHeader>
              <CardTitle>
                {visible.length} solicitud{visible.length === 1 ? "" : "es"} ·
                por orden de llegada
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <ul className="divide-y">
                {visible.map((entry) => (
                  <li
                    className="flex flex-wrap items-start gap-3 px-4 py-3"
                    key={entry.id}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate font-medium text-sm">
                          {entry.patientName}
                        </span>
                        <PriorityBadge priority={entry.priority} />
                        <WaitBadge days={entry.waitedDays} />
                      </div>
                      <p className="mt-0.5 truncate text-muted-foreground text-xs">
                        {entry.reason}
                        {entry.specialtyName ? ` · ${entry.specialtyName}` : ""}
                        {entry.practitionerName
                          ? ` · pidió a ${entry.practitionerName}`
                          : ""}
                      </p>
                      {(entry.earliestDate || entry.latestDate) && (
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          Puede asistir
                          {entry.earliestDate
                            ? ` desde ${entry.earliestDate}`
                            : ""}
                          {entry.latestDate ? ` hasta ${entry.latestDate}` : ""}
                        </p>
                      )}
                    </div>

                    <PermissionGate permission={PERMISSIONS.PATIENTS_WRITE}>
                      <Button
                        disabled={resolveMutation.isPending}
                        onClick={() => {
                          const motivo = prompt(
                            `¿Por qué se cierra la solicitud de ${entry.patientName}?`
                          );
                          if (motivo && motivo.trim().length > 0) {
                            resolveMutation.mutate({
                              id: entry.id,
                              resolutionReason: motivo.trim(),
                              status: "cancelled",
                            });
                          }
                        }}
                        size="sm"
                        variant="ghost"
                      >
                        <X className="mr-1" size={14} />
                        Cerrar
                      </Button>
                    </PermissionGate>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}

        <p className="flex items-start gap-2 text-muted-foreground text-xs">
          <Phone aria-hidden="true" className="mt-0.5 shrink-0" size={13} />
          Cuando un cupo queda libre, la agenda muestra a quién de esta lista se
          le puede ofrecer, en el orden en que hay que llamar: primero la
          prioridad clínica y después quien lleva más tiempo esperando.
        </p>

        <p className="flex items-start gap-2 text-muted-foreground text-xs">
          <ListPlus aria-hidden="true" className="mt-0.5 shrink-0" size={13} />
          Los pacientes entran a la lista desde «Agendar (admisión)» cuando no
          hay cupo disponible en la fecha que necesitan.
        </p>
      </div>
    </div>
  );
}
