import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Button } from "@wellfit-emr/ui/components/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@wellfit-emr/ui/components/card";
import { Checkbox } from "@wellfit-emr/ui/components/checkbox";
import { Input } from "@wellfit-emr/ui/components/input";
import { Label } from "@wellfit-emr/ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@wellfit-emr/ui/components/select";
import { Textarea } from "@wellfit-emr/ui/components/textarea";
import { cn } from "@wellfit-emr/ui/lib/utils";
import {
  AlertTriangle,
  CalendarX2,
  Loader2,
  Lock,
  LockOpen,
  ShieldAlert,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { PageHeader } from "@/components/page-header";
import { useMyAccess } from "@/hooks/use-my-access";
import { PERMISSIONS } from "@/lib/permissions";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import { orpc, queryClient } from "@/utils/orpc";

import {
  EXCEPTION_TYPE_LABELS,
  formatDateLong,
  formatTime,
  localDateTime,
  PractitionerSelect,
  SectionLabel,
  SelectSiteNotice,
  SiteSelect,
  toDateInput,
} from "./-components/agenda-shared";

export const Route = createFileRoute("/_authenticated/agenda/bloqueos")({
  beforeLoad: routeAccessBeforeLoad("/agenda/bloqueos"),
  component: ExceptionsPage,
});

interface ExceptionFormState {
  endDate: string;
  endTime: string;
  exceptionType:
    | "holiday"
    | "vacation"
    | "training"
    | "maintenance"
    | "sick_leave"
    | "other";
  practitionerId: string;
  reason: string;
  siteId: string;
  startDate: string;
  startTime: string;
}

function initialForm(): ExceptionFormState {
  const today = toDateInput(new Date());
  return {
    siteId: "",
    practitionerId: "",
    exceptionType: "holiday",
    startDate: today,
    startTime: "08:00",
    endDate: today,
    endTime: "17:00",
    reason: "",
  };
}

function ExceptionsPage() {
  const [form, setForm] = useState<ExceptionFormState>(initialForm);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [pendingRelease, setPendingRelease] = useState<{
    blockedSlots: number;
    id: string;
    reason: string;
  } | null>(null);
  const { hasPermission } = useMyAccess();
  const canManage = hasPermission(PERMISSIONS.SCHEDULING_MANAGE);

  const update = <K extends keyof ExceptionFormState>(
    key: K,
    value: ExceptionFormState[K]
  ) => setForm((prev) => ({ ...prev, [key]: value }));

  const startAt = localDateTime(form.startDate, form.startTime);
  const endAt = localDateTime(form.endDate, form.endTime);
  const rangeValid =
    !(Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime())) &&
    endAt.getTime() > startAt.getTime();

  const { data: impact, isFetching: impactLoading } = useQuery({
    ...orpc.scheduling.previewExceptionImpact.queryOptions({
      input: {
        siteId: form.siteId,
        practitionerId: form.practitionerId || null,
        startAt,
        endAt,
      },
    }),
    enabled: Boolean(form.siteId) && rangeValid,
    retry: false,
    meta: { suppressAccessDeniedToast: true },
  });

  const { data: exceptionsData, isLoading: exceptionsLoading } = useQuery({
    ...orpc.scheduling.listExceptions.queryOptions({
      input: { siteId: form.siteId, limit: 50, offset: 0 },
    }),
    enabled: Boolean(form.siteId),
  });

  const invalidate = () => {
    queryClient.invalidateQueries({
      queryKey: orpc.scheduling.listExceptions.key({ type: "query" }),
    });
    queryClient.invalidateQueries({
      queryKey: orpc.scheduling.previewExceptionImpact.key({ type: "query" }),
    });
    queryClient.invalidateQueries({
      queryKey: orpc.scheduling.listSlots.key({ type: "query" }),
    });
    queryClient.invalidateQueries({
      queryKey: orpc.appointments.list.key({ type: "query" }),
    });
  };

  const createMutation = useMutation({
    ...orpc.scheduling.createException.mutationOptions(),
    onSuccess: (result) => {
      toast.success(
        `Bloqueo aplicado — ${result.blockedSlots} cupos bloqueados, ${result.cancelledAppointments} citas canceladas.`
      );
      setForm((prev) => ({ ...initialForm(), siteId: prev.siteId }));
      setConfirmCancel(false);
      invalidate();
    },
    onError: (error) => {
      toast.error(error.message || "No fue posible aplicar el bloqueo.");
    },
  });

  const releaseMutation = useMutation({
    ...orpc.scheduling.releaseException.mutationOptions(),
    onSuccess: (result) => {
      toast.success(
        `Bloqueo liberado — ${result.releasedSlots} cupos activos.`
      );
      setPendingRelease(null);
      invalidate();
    },
    onError: (error) => {
      toast.error(error.message || "No fue posible liberar el bloqueo.");
    },
  });

  const affected = impact?.affectedAppointments ?? [];
  const submitDisabled =
    !(form.siteId && form.reason.trim() && rangeValid && canManage) ||
    createMutation.isPending ||
    (affected.length > 0 && !confirmCancel);

  return (
    <div className="flex flex-col">
      <PageHeader
        breadcrumbs={[{ label: "Maestro de Agenda" }, { label: "Bloqueos" }]}
        description="Configure periodos de inactividad, feriados o descansos para el personal médico."
        icon={CalendarX2}
        iconBgClass="bg-red-500/10 text-red-600"
        title="Gestión de excepciones y bloqueos"
      />

      <div className="grid gap-6 p-6 lg:grid-cols-[minmax(0,380px)_1fr]">
        <Card className="h-fit rounded-sm border-t-2 border-t-red-600">
          <CardHeader className="border-b">
            <CardTitle className="flex items-center gap-2 text-base">
              <CalendarX2 className="text-red-600" size={18} />
              Nuevo bloqueo
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 pt-6">
            <div className="space-y-1.5">
              <Label htmlFor="exception-type">Tipo de excepción</Label>
              <Select
                onValueChange={(value) =>
                  update(
                    "exceptionType",
                    String(value) as ExceptionFormState["exceptionType"]
                  )
                }
                value={form.exceptionType}
              >
                <SelectTrigger id="exception-type">
                  <SelectValue>
                    {(value) =>
                      EXCEPTION_TYPE_LABELS[String(value)] ?? String(value)
                    }
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(EXCEPTION_TYPE_LABELS).map(
                    ([value, label]) => (
                      <SelectItem key={value} value={value}>
                        {label}
                      </SelectItem>
                    )
                  )}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="agenda-site-select">Sede</Label>
              <SiteSelect
                onChange={(value) => update("siteId", value)}
                value={form.siteId}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="agenda-practitioner-select">
                Profesional / recurso
              </Label>
              <PractitionerSelect
                onChange={(value) => update("practitionerId", value)}
                placeholder="Todos los profesionales"
                value={form.practitionerId}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="exception-start-date">Fecha inicio</Label>
                <Input
                  id="exception-start-date"
                  onChange={(event) => update("startDate", event.target.value)}
                  type="date"
                  value={form.startDate}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="exception-start-time">Hora inicio</Label>
                <Input
                  id="exception-start-time"
                  onChange={(event) => update("startTime", event.target.value)}
                  type="time"
                  value={form.startTime}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="exception-end-date">Fecha fin</Label>
                <Input
                  id="exception-end-date"
                  onChange={(event) => update("endDate", event.target.value)}
                  type="date"
                  value={form.endDate}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="exception-end-time">Hora fin</Label>
                <Input
                  id="exception-end-time"
                  onChange={(event) => update("endTime", event.target.value)}
                  type="time"
                  value={form.endTime}
                />
              </div>
            </div>

            {!rangeValid && (
              <p className="text-red-600 text-xs">
                La fecha/hora final debe ser posterior a la inicial.
              </p>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="exception-reason">
                Motivo justificado (interno)
              </Label>
              <Textarea
                id="exception-reason"
                onChange={(event) => update("reason", event.target.value)}
                placeholder="Detalle el motivo del bloqueo..."
                rows={3}
                value={form.reason}
              />
            </div>

            {affected.length > 0 && (
              <label
                className="flex cursor-pointer items-start gap-2 rounded-sm border border-red-500/40 bg-red-500/5 p-3 text-sm"
                htmlFor="confirm-cancel"
              >
                <Checkbox
                  checked={confirmCancel}
                  id="confirm-cancel"
                  onCheckedChange={(checked) =>
                    setConfirmCancel(checked === true)
                  }
                />
                <span>
                  Confirmo la cancelación masiva de {affected.length} cita(s)
                  programada(s) en este rango.
                </span>
              </label>
            )}

            <div className="flex justify-end gap-2 border-t pt-4">
              <Button
                onClick={() => {
                  setForm((prev) => ({
                    ...initialForm(),
                    siteId: prev.siteId,
                  }));
                  setConfirmCancel(false);
                }}
                type="button"
                variant="outline"
              >
                Cancelar
              </Button>
              <Button
                className="bg-red-600 text-white hover:bg-red-700"
                disabled={submitDisabled}
                onClick={() =>
                  createMutation.mutate({
                    siteId: form.siteId,
                    practitionerId: form.practitionerId || null,
                    exceptionType: form.exceptionType,
                    startAt,
                    endAt,
                    reason: form.reason.trim(),
                    cancelAffectedAppointments: confirmCancel,
                  })
                }
                type="button"
              >
                {createMutation.isPending ? (
                  <Loader2 className="mr-2 animate-spin" size={16} />
                ) : (
                  <Lock className="mr-2" size={16} />
                )}
                Aplicar bloqueo
              </Button>
            </div>
          </CardContent>
        </Card>

        <div className="space-y-6">
          {!form.siteId && (
            <SelectSiteNotice message="Seleccione una sede para analizar el impacto del bloqueo." />
          )}

          {form.siteId && rangeValid && (
            <div
              className={cn(
                "rounded-sm border p-4",
                affected.length > 0
                  ? "border-red-500/40 bg-red-500/5"
                  : "border-emerald-500/40 bg-emerald-500/5"
              )}
            >
              <div className="flex items-start gap-3">
                {affected.length > 0 ? (
                  <AlertTriangle className="mt-0.5 text-red-600" size={20} />
                ) : (
                  <ShieldAlert className="mt-0.5 text-emerald-600" size={20} />
                )}
                <div>
                  <p
                    className={cn(
                      "font-semibold text-lg",
                      affected.length > 0 ? "text-red-700" : "text-emerald-700"
                    )}
                  >
                    {affected.length > 0
                      ? "Impacto de agenda detectado"
                      : "Sin impacto sobre citas programadas"}
                  </p>
                  <p className="mt-1 text-sm">
                    {impactLoading && "Analizando el rango seleccionado..."}
                    {!impactLoading && (
                      <>
                        El rango seleccionado ({formatDateLong(startAt)},{" "}
                        {formatTime(startAt)} – {formatTime(endAt)}) afecta{" "}
                        <strong>{affected.length} cita(s) programada(s)</strong>{" "}
                        y <strong>{impact?.availableSlots ?? 0} cupo(s)</strong>{" "}
                        libres.
                        {affected.length > 0 &&
                          " Deberá reprogramar o confirmar la cancelación masiva para proceder."}
                      </>
                    )}
                  </p>
                </div>
              </div>
            </div>
          )}

          {form.siteId && affected.length > 0 && (
            <Card className="rounded-sm">
              <CardHeader className="border-b bg-muted/40">
                <CardTitle className="text-sm uppercase tracking-wide">
                  Citas afectadas ({affected.length})
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="border-b text-left text-muted-foreground text-xs uppercase">
                      <tr>
                        <th className="px-4 py-3">Hora</th>
                        <th className="px-4 py-3">Paciente</th>
                        <th className="px-4 py-3">Profesional</th>
                        <th className="px-4 py-3">Motivo</th>
                        <th className="px-4 py-3">Estado</th>
                      </tr>
                    </thead>
                    <tbody>
                      {affected.map((item) => (
                        <tr
                          className="border-b last:border-0"
                          key={item.appointmentId}
                        >
                          <td className="px-4 py-3 font-medium">
                            {formatTime(item.scheduledAt)} –{" "}
                            {formatTime(
                              new Date(
                                item.scheduledAt.getTime() +
                                  item.durationMinutes * 60_000
                              )
                            )}
                          </td>
                          <td className="px-4 py-3">
                            {item.patientName ?? "Reservado"}
                          </td>
                          <td className="px-4 py-3">
                            {item.practitionerName ?? "—"}
                          </td>
                          <td className="px-4 py-3">{item.reason}</td>
                          <td className="px-4 py-3">
                            <span className="rounded-sm border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-amber-700 text-xs dark:text-amber-300">
                              {item.status === "confirmed"
                                ? "Confirmada"
                                : "Programada"}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          )}

          {form.siteId && (
            <Card className="rounded-sm">
              <CardHeader className="border-b">
                <CardTitle className="text-base">
                  Bloqueos registrados
                  {exceptionsData ? ` (${exceptionsData.total})` : ""}
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                {exceptionsLoading && (
                  <p className="p-6 text-muted-foreground text-sm">
                    Cargando...
                  </p>
                )}
                {!exceptionsLoading &&
                  exceptionsData?.exceptions.length === 0 && (
                    <p className="p-6 text-muted-foreground text-sm">
                      No hay bloqueos registrados para esta sede.
                    </p>
                  )}
                {(exceptionsData?.exceptions.length ?? 0) > 0 && (
                  <div className="divide-y">
                    {exceptionsData?.exceptions.map((item) => (
                      <div
                        className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                        key={item.id}
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-sm">
                            {EXCEPTION_TYPE_LABELS[item.exceptionType] ??
                              item.exceptionType}{" "}
                            ·{" "}
                            <span className="text-muted-foreground">
                              {item.practitionerName ??
                                "Todos los profesionales"}
                            </span>
                          </p>
                          <p className="text-muted-foreground text-xs">
                            {formatDateLong(item.startAt)}{" "}
                            {formatTime(item.startAt)} →{" "}
                            {formatDateLong(item.endAt)}{" "}
                            {formatTime(item.endAt)}
                          </p>
                          <p className="mt-1 text-xs">{item.reason}</p>
                        </div>
                        <div className="flex items-center gap-3">
                          <div className="text-right text-xs">
                            <p>{item.blockedSlots} cupos bloqueados</p>
                            <p className="text-muted-foreground">
                              {item.affectedAppointments} citas canceladas
                            </p>
                          </div>
                          <SectionLabel
                            className={cn(
                              "rounded-sm border px-2 py-1",
                              item.status === "active"
                                ? "border-red-500/40 bg-red-500/10 text-red-700"
                                : "border-border bg-muted"
                            )}
                          >
                            {item.status === "active" ? "Activo" : "Liberado"}
                          </SectionLabel>
                          <Button
                            disabled={
                              !canManage ||
                              item.status !== "active" ||
                              releaseMutation.isPending
                            }
                            onClick={() =>
                              setPendingRelease({
                                id: item.id,
                                reason: item.reason,
                                blockedSlots: item.blockedSlots,
                              })
                            }
                            size="sm"
                            type="button"
                            variant="outline"
                          >
                            <LockOpen className="mr-1.5" size={14} />
                            Liberar
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      <ConfirmDialog
        confirmLabel="Liberar bloqueo"
        description="Los cupos bloqueados por esta excepción volverán a quedar disponibles para agendamiento."
        details={
          pendingRelease && (
            <div className="space-y-1">
              <p>
                <span className="text-muted-foreground">Motivo: </span>
                <span className="font-medium">{pendingRelease.reason}</span>
              </p>
              <p>
                <span className="text-muted-foreground">Cupos a liberar: </span>
                <span className="font-medium">
                  {pendingRelease.blockedSlots}
                </span>
              </p>
            </div>
          )
        }
        loading={releaseMutation.isPending}
        onConfirm={() => {
          if (pendingRelease) {
            releaseMutation.mutate({ id: pendingRelease.id });
          }
        }}
        onOpenChange={(open) => {
          if (!open) {
            setPendingRelease(null);
          }
        }}
        open={pendingRelease !== null}
        title="¿Liberar este bloqueo?"
      />
    </div>
  );
}
