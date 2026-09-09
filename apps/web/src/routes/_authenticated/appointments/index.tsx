import { buttonVariants } from "@ibt-his-platform/ui/components/button";
import { Textarea } from "@ibt-his-platform/ui/components/textarea";
import { cn } from "@ibt-his-platform/ui/lib/utils";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { AlertTriangle, CalendarDays, Plus } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { PageHeader } from "@/components/page-header";
import { useMyAccess } from "@/hooks/use-my-access";
import { PERMISSIONS } from "@/lib/permissions";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import { orpc, queryClient } from "@/utils/orpc";

import { RescheduleDialog } from "../agenda/-components/reschedule-dialog";
import { StartEncounterDialog } from "../agenda/-components/start-encounter-dialog";
import {
  AppointmentSummary,
  CalendarNavigation,
} from "./-components/agenda-header";
import {
  type AgendaAppointment,
  type AgendaFreeSlot,
  type AgendaView,
  addDays,
  formatTime,
  periodLabel,
  rangeForView,
  statusMeta,
  toDateInput,
} from "./-components/agenda-model";
import {
  CalendarLegend,
  EmptyState,
  ErrorState,
  LoadingState,
} from "./-components/agenda-primitives";
import { AppointmentDetailDrawer } from "./-components/appointment-detail-drawer";
import {
  ActiveFilterChips,
  type AgendaFilters,
  AppointmentFilters,
  type FilterChip,
} from "./-components/appointment-filters";
import { ListView, MonthView } from "./-components/month-list-views";
import { OverbookingDialog } from "./-components/overbooking-dialog";
import {
  SlotOfferDialog,
  type SlotRelease,
} from "./-components/slot-offer-dialog";
import { TimeGrid, weekColumnTitle } from "./-components/time-grid";

const searchSchema = z.object({
  date: z.string().optional(),
  modality: z.string().optional(),
  practitioners: z.array(z.string()).optional(),
  patientId: z.string().optional(),
  site: z.string().optional(),
  selected: z.string().optional(),
  specialty: z.string().optional(),
  status: z.string().optional(),
  unit: z.string().optional(),
  view: z.enum(["day", "week", "month", "list"]).optional(),
});

export const Route = createFileRoute("/_authenticated/appointments/")({
  beforeLoad: routeAccessBeforeLoad("/appointments"),
  component: AppointmentsAgendaPage,
  validateSearch: searchSchema,
});

type PendingAction =
  | { kind: "cancel"; item: AgendaAppointment }
  | { kind: "no-show"; item: AgendaAppointment };

function AppointmentsAgendaPage() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const { hasPermission, organizationWideSites, siteIds } = useMyAccess();

  const canWrite = hasPermission(PERMISSIONS.PATIENTS_WRITE);
  const canReadEncounter = hasPermission(PERMISSIONS.ENCOUNTERS_READ);
  const canOpenEncounter = hasPermission(PERMISSIONS.ENCOUNTERS_WRITE);
  const canManagePractitioners = hasPermission(PERMISSIONS.SCHEDULING_MANAGE);
  /*
    Quien no puede mirar la agenda de otro tampoco necesita el control para
    pedirla. El servidor ya se la niega desde el vínculo usuario→profesional:
    dejar el filtro sería ofrecer un botón que solo puede fallar.
  */
  const ownAgendaOnly = !hasPermission(PERMISSIONS.SCHEDULING_VIEW_ANY_AGENDA);
  const siteChoices = organizationWideSites
    ? Number.POSITIVE_INFINITY
    : siteIds.length;

  const [rescheduling, setRescheduling] = useState<AgendaAppointment | null>(
    null
  );
  const [startingEncounter, setStartingEncounter] =
    useState<AgendaAppointment | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(
    null
  );
  const [actionReason, setActionReason] = useState("");
  /**
   * El buscador acepta nombre y documento del paciente: se queda en memoria y
   * NO viaja en la URL, que quedaría en el historial de estaciones compartidas
   * (Ley 1581 de 2012). Los filtros estructurales sí son compartibles.
   */
  const [searchTerm, setSearchTerm] = useState("");
  const [overbooking, setOverbooking] = useState<{
    at: Date;
    practitionerId: string | null;
    practitionerName: string | null;
    serviceUnitId: string | null;
  } | null>(null);
  /** `updatedAt` de la cita abierta la última vez que el usuario la vio. */
  const [seenUpdatedAt, setSeenUpdatedAt] = useState<string | null>(null);

  // ── Estado en la URL: sobrevive recargas, back/forward y cambio de vista ──
  // En móvil la semana de 7 columnas es ilegible: se abre en Día.
  const defaultView: AgendaView =
    typeof window !== "undefined" && window.innerWidth < 768 ? "day" : "week";
  const view: AgendaView = search.view ?? defaultView;
  const anchor = useMemo(
    () => (search.date ? new Date(`${search.date}T12:00:00`) : new Date()),
    [search.date]
  );
  /*
    La sede de quien trabaja en una sola no se elige: se sabe. Sin esto, el
    médico abría su agenda en blanco y el primer paso del día era contestar una
    pregunta con una única respuesta posible.
  */
  const defaultSiteId = siteIds.length === 1 ? (siteIds[0] ?? "") : "";
  const filters: AgendaFilters = useMemo(
    () => ({
      siteId: search.site ?? defaultSiteId,
      practitionerIds: search.practitioners ?? [],
      specialtyCode: search.specialty ?? "",
      modality: search.modality ?? "",
      status: search.status ?? "",
      search: searchTerm,
      serviceUnitId: search.unit ?? "",
    }),
    [search, searchTerm, defaultSiteId]
  );
  const siteId = filters.siteId;

  const patch = useCallback(
    (next: Record<string, unknown>) => {
      navigate({ replace: true, search: (prev) => ({ ...prev, ...next }) });
    },
    [navigate]
  );

  /** Mapea el filtro al parámetro de URL; el valor vacío lo borra. */
  const updateFilters = useCallback(
    (partial: Partial<AgendaFilters>) => {
      const next: Record<string, unknown> = {};
      if (partial.siteId !== undefined) {
        next.site = partial.siteId || undefined;
      }
      if (partial.practitionerIds !== undefined) {
        next.practitioners =
          partial.practitionerIds.length > 0
            ? partial.practitionerIds
            : undefined;
      }
      if (partial.specialtyCode !== undefined) {
        next.specialty = partial.specialtyCode || undefined;
      }
      if (partial.modality !== undefined) {
        next.modality = partial.modality || undefined;
      }
      if (partial.status !== undefined) {
        next.status = partial.status || undefined;
      }
      if (partial.search !== undefined) {
        setSearchTerm(partial.search);
      }
      if (partial.serviceUnitId !== undefined) {
        next.unit = partial.serviceUnitId || undefined;
      }
      // Cambiar de sede invalida el profesional y el consultorio elegidos.
      if (partial.siteId !== undefined) {
        next.practitioners = undefined;
        next.unit = undefined;
      }
      patch(next);
    },
    [patch]
  );

  const { days, from, to } = useMemo(
    () => rangeForView(view, anchor),
    [view, anchor]
  );

  const boardQuery = useQuery({
    ...orpc.scheduling.agendaBoard.queryOptions({
      input: {
        siteId,
        fromDate: from,
        toDate: to,
        practitionerIds:
          filters.practitionerIds.length > 0
            ? filters.practitionerIds
            : undefined,
        specialtyCode: filters.specialtyCode || undefined,
        modality: (filters.modality || undefined) as
          | "presencial"
          | "telemedicina"
          | "domiciliaria"
          | undefined,
        status: (filters.status || undefined) as
          | "scheduled"
          | "confirmed"
          | "arrived"
          | "completed"
          | "cancelled"
          | "no-show"
          | undefined,
        search: filters.search || undefined,
        includeSlots: view === "day" || view === "week",
      },
    }),
    enabled: Boolean(siteId),
    placeholderData: (previous) => previous,
    // Otro usuario puede mover la agenda: se refresca en segundo plano y al
    // volver a la pestaña, sin descartar lo que el usuario está viendo.
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  });

  const practitionersQuery = useQuery({
    ...orpc.scheduling.agendaPractitioners.queryOptions({
      input: { siteId, fromDate: from, toDate: to },
    }),
    enabled: Boolean(siteId),
    meta: { suppressAccessDeniedToast: true },
  });

  const board = boardQuery.data;
  const appointments = useMemo(() => {
    let rows = (board?.appointments ?? []) as AgendaAppointment[];
    if (filters.serviceUnitId) {
      rows = rows.filter((row) => row.serviceUnitId === filters.serviceUnitId);
    }
    // La ficha del paciente enlaza aquí con `?patientId=`.
    if (search.patientId) {
      rows = rows.filter((row) => row.patientId === search.patientId);
    }
    return rows;
  }, [board, filters.serviceUnitId, search.patientId]);

  const selected =
    appointments.find((item) => item.appointmentId === search.selected) ?? null;

  // Al abrir una cita se guarda su sello; si el refetch trae uno distinto,
  // significa que alguien más la modificó mientras estaba abierta.
  useEffect(() => {
    if (!selected) {
      setSeenUpdatedAt(null);
      return;
    }
    setSeenUpdatedAt((previous) =>
      previous === null ? selected.updatedAt.toISOString() : previous
    );
  }, [selected]);

  const staleSelection =
    selected !== null &&
    seenUpdatedAt !== null &&
    seenUpdatedAt !== selected.updatedAt.toISOString();

  const invalidate = () => {
    queryClient.invalidateQueries({
      queryKey: orpc.scheduling.agendaBoard.key({ type: "query" }),
    });
    queryClient.invalidateQueries({
      queryKey: orpc.scheduling.appointmentHistory.key({ type: "query" }),
    });
    queryClient.invalidateQueries({
      queryKey: orpc.appointments.list.key({ type: "query" }),
    });
  };

  const statusMutation = useMutation({
    ...orpc.scheduling.setAppointmentStatus.mutationOptions(),
    onSuccess: (result) => {
      toast.success(`Cita actualizada a "${statusMeta(result.status).label}".`);
      setSeenUpdatedAt(null);
      setPendingAction(null);
      setActionReason("");
      invalidate();
    },
    onError: (error) => {
      toast.error(error.message || "No fue posible actualizar la cita.");
      // Un CONFLICT significa datos viejos: se recargan de inmediato.
      invalidate();
    },
  });

  /**
   * Tras cancelar se abre el diálogo del cupo: dice qué pasó con él y a quién
   * de la lista de espera se le puede ofrecer. Antes el hueco se quedaba ahí
   * sin que nadie lo supiera.
   */
  const [slotRelease, setSlotRelease] = useState<SlotRelease | null>(null);

  const cancelMutation = useMutation({
    ...orpc.appointments.cancel.mutationOptions(),
    onSuccess: (result) => {
      // El mensaje lo redacta el servidor: es el que sabe si el cupo volvió
      // a la agenda o se retiró, y por qué.
      toast.success(result.slotRelease.message);
      setSlotRelease(result.slotRelease);
      setPendingAction(null);
      setActionReason("");
      patch({ selected: undefined });
      invalidate();
    },
    onError: (error) => {
      toast.error(error.message || "No fue posible cancelar la cita.");
      invalidate();
    },
  });

  // ── Chips de filtros activos ─────────────────────────────────────────────
  const chips = useMemo<FilterChip[]>(() => {
    const list: FilterChip[] = [];
    for (const id of filters.practitionerIds) {
      const found = practitionersQuery.data?.practitioners.find(
        (item) => item.practitionerId === id
      );
      list.push({
        key: `practitioner-${id}`,
        label: found?.practitionerName ?? "Profesional",
        onRemove: () =>
          updateFilters({
            practitionerIds: filters.practitionerIds.filter(
              (value) => value !== id
            ),
          }),
      });
    }
    if (filters.specialtyCode) {
      list.push({
        key: "specialty",
        label:
          appointments.find(
            (item) => item.specialtyCode === filters.specialtyCode
          )?.specialtyName ?? "Especialidad",
        onRemove: () => updateFilters({ specialtyCode: "" }),
      });
    }
    if (filters.modality) {
      list.push({
        key: "modality",
        label: filters.modality,
        onRemove: () => updateFilters({ modality: "" }),
      });
    }
    if (filters.status) {
      list.push({
        key: "status",
        label: statusMeta(filters.status).label,
        onRemove: () => updateFilters({ status: "" }),
      });
    }
    if (filters.search) {
      list.push({
        key: "search",
        label: `“${filters.search}”`,
        onRemove: () => setSearchTerm(""),
      });
    }
    if (filters.serviceUnitId) {
      list.push({
        key: "unit",
        label: "Consultorio",
        onRemove: () => updateFilters({ serviceUnitId: "" }),
      });
    }
    if (search.patientId) {
      list.push({
        key: "patient",
        label:
          appointments.find((item) => item.patientId === search.patientId)
            ?.patientName ?? "Paciente",
        onRemove: () => patch({ patientId: undefined }),
      });
    }
    return list;
  }, [
    filters,
    practitionersQuery.data,
    appointments,
    updateFilters,
    search.patientId,
    patch,
  ]);

  const shift = (direction: number) => {
    const step = view === "day" ? 1 : view === "month" ? 0 : 7;
    const next =
      view === "month"
        ? new Date(anchor.getFullYear(), anchor.getMonth() + direction, 1)
        : addDays(anchor, direction * step);
    patch({ date: toDateInput(next) });
  };

  /** Abre Admisión con el cupo precargado (sede, servicio, profesional, hora). */
  const openSlotBooking = (slot: AgendaFreeSlot) => {
    navigate({
      to: "/agenda/agendar",
      search: {
        slotId: slot.id,
        siteId,
        date: toDateInput(slot.startAt),
        practitionerId: slot.practitionerId ?? undefined,
        serviceUnitId: slot.serviceUnitId ?? undefined,
        specialtyCode: slot.specialtyCode ?? undefined,
        modality: slot.modality,
      },
    });
  };

  /**
   * Vista Día: una columna por profesional con agenda ese día (así se comparan
   * consultorios lado a lado). Semana: una columna por día.
   */
  const columns = useMemo(() => {
    if (view !== "day") {
      return days.map((day) => ({ day, title: weekColumnTitle(day) }));
    }
    const catalog = practitionersQuery.data?.practitioners ?? [];
    const active = new Map<string, { name: string | null; unit: string }>();
    for (const item of appointments) {
      if (item.practitionerId) {
        active.set(item.practitionerId, {
          name: item.practitionerName,
          unit: item.serviceUnitName ?? "",
        });
      }
    }
    for (const slot of board?.freeSlots ?? []) {
      if (slot.practitionerId && !active.has(slot.practitionerId)) {
        const meta = catalog.find(
          (row) => row.practitionerId === slot.practitionerId
        );
        active.set(slot.practitionerId, {
          name: slot.practitionerName,
          unit: meta?.serviceUnitNames.join(", ") ?? "",
        });
      }
    }
    if (active.size === 0) {
      return [
        {
          day: anchor,
          title: weekColumnTitle(anchor),
          subtitle:
            appointments.length === 1
              ? "1 cita"
              : `${appointments.length} citas`,
        },
      ];
    }
    return [...active.entries()]
      .sort(([, a], [, b]) => (a.name ?? "").localeCompare(b.name ?? ""))
      .map(([practitionerId, meta]) => ({
        day: anchor,
        practitionerId,
        title: meta.name ?? "Sin asignar",
        subtitle: meta.unit || undefined,
      }));
  }, [view, anchor, days, appointments, board, practitionersQuery.data]);

  const hasFilters = chips.length > 0;
  const isEmpty = !boardQuery.isLoading && appointments.length === 0;

  return (
    <div className="flex flex-col">
      <PageHeader
        actions={
          canWrite ? (
            <Link
              className={buttonVariants({ size: "sm" })}
              to="/agenda/agendar"
            >
              <Plus className="mr-1.5" size={16} />
              Nueva cita
            </Link>
          ) : undefined
        }
        description="Consulta, filtra y gestiona las citas programadas."
        icon={CalendarDays}
        title="Agenda de citas"
      />

      <div className="space-y-4 p-6" data-print-area>
        <div data-print-hidden="true">
          <CalendarNavigation
            onPrint={() => window.print()}
            onShift={shift}
            onToday={() => patch({ date: undefined })}
            onViewChange={(next) => patch({ view: next })}
            periodLabel={periodLabel(view, anchor)}
            view={view}
          />
        </div>

        <div
          className="space-y-3 rounded-sm border bg-card p-3"
          data-print-hidden="true"
        >
          <AppointmentFilters
            canManagePractitioners={canManagePractitioners}
            filters={filters}
            onChange={updateFilters}
            ownAgendaOnly={ownAgendaOnly}
            practitioners={practitionersQuery.data?.practitioners ?? []}
            practitionersLoading={practitionersQuery.isLoading}
            siteChoices={siteChoices}
          />
          <ActiveFilterChips
            chips={chips}
            onClear={() =>
              // La sede no es un filtro removible: es el alcance obligatorio
              // de la consulta, así que sobrevive a «Limpiar filtros».
              {
                setSearchTerm("");
                navigate({
                  replace: true,
                  search: {
                    view,
                    date: search.date,
                    site: siteId || undefined,
                  },
                });
              }
            }
          />
        </div>

        {!siteId && (
          <EmptyState
            description="Seleccione una sede para consultar la agenda de citas."
            title="Sin sede seleccionada"
          />
        )}

        {siteId && (
          <>
            <AppointmentSummary
              activeStatus={filters.status}
              counts={
                board?.counts ?? {
                  total: 0,
                  scheduled: 0,
                  confirmed: 0,
                  arrived: 0,
                  completed: 0,
                  cancelled: 0,
                  noShow: 0,
                }
              }
              onToggleStatus={(status) =>
                updateFilters({
                  status: filters.status === status ? "" : status,
                })
              }
            />

            <div
              className={cn(
                "grid gap-4",
                selected ? "lg:grid-cols-[minmax(0,1fr)_330px]" : "grid-cols-1"
              )}
            >
              <div className="min-w-0 space-y-3">
                {boardQuery.isLoading && <LoadingState />}

                {boardQuery.isError && (
                  <ErrorState
                    message={(boardQuery.error as Error | null)?.message}
                    onRetry={() => boardQuery.refetch()}
                  />
                )}

                {!(boardQuery.isLoading || boardQuery.isError) && (
                  <>
                    {isEmpty && (
                      <EmptyState
                        description={
                          hasFilters
                            ? "Ninguna cita coincide con los filtros aplicados. Ajuste o limpie los filtros."
                            : "No hay citas programadas en el periodo seleccionado."
                        }
                        icon={hasFilters ? "search" : "calendar"}
                        title={
                          hasFilters
                            ? "Sin resultados"
                            : "Agenda vacía en este periodo"
                        }
                      />
                    )}

                    {!isEmpty && (view === "day" || view === "week") && (
                      <TimeGrid
                        appointments={appointments}
                        blocks={board?.blocks ?? []}
                        canCreate={canWrite}
                        canOverbook={canManagePractitioners && canWrite}
                        columns={columns}
                        freeSlots={board?.freeSlots ?? []}
                        onCreate={openSlotBooking}
                        onOverbook={(at, practitionerId) =>
                          setOverbooking({
                            at,
                            practitionerId,
                            practitionerName:
                              practitionersQuery.data?.practitioners.find(
                                (row) => row.practitionerId === practitionerId
                              )?.practitionerName ?? null,
                            serviceUnitId: null,
                          })
                        }
                        onSelect={(item) =>
                          patch({ selected: item.appointmentId })
                        }
                        selectedId={search.selected ?? null}
                      />
                    )}

                    {!isEmpty && view === "month" && (
                      <MonthView
                        appointments={appointments}
                        days={days}
                        onSelectAppointment={(item) =>
                          patch({ selected: item.appointmentId })
                        }
                        onSelectDay={(day) =>
                          patch({ view: "day", date: toDateInput(day) })
                        }
                      />
                    )}

                    {!isEmpty && view === "list" && (
                      <ListView
                        appointments={appointments}
                        onSelect={(item) =>
                          patch({ selected: item.appointmentId })
                        }
                        selectedId={search.selected ?? null}
                      />
                    )}
                  </>
                )}

                <CalendarLegend className="py-1" />
              </div>

              {/* Escritorio: columna. Tablet/móvil: drawer superpuesto. */}
              {selected && (
                <>
                  <button
                    aria-label="Cerrar detalle"
                    className="fixed inset-0 z-40 bg-black/40 lg:hidden"
                    onClick={() => patch({ selected: undefined })}
                    type="button"
                  />
                  <div className="fixed inset-y-0 right-0 z-50 flex w-full max-w-[360px] flex-col bg-card shadow-2xl lg:static lg:z-auto lg:w-auto lg:max-w-none lg:shadow-none">
                    {staleSelection && (
                      <div
                        className="flex items-start gap-2 border-amber-500/40 border-b bg-amber-500/10 px-4 py-2.5 text-amber-800 text-xs dark:text-amber-300"
                        role="status"
                      >
                        <AlertTriangle className="mt-0.5 shrink-0" size={14} />
                        <span className="min-w-0 flex-1">
                          Otro usuario modificó esta cita. Los datos mostrados
                          ya se actualizaron.
                        </span>
                        <button
                          className="shrink-0 font-medium underline"
                          onClick={() =>
                            setSeenUpdatedAt(selected.updatedAt.toISOString())
                          }
                          type="button"
                        >
                          Entendido
                        </button>
                      </div>
                    )}
                    <AppointmentDetailDrawer
                      item={selected}
                      onArrive={() =>
                        statusMutation.mutate({
                          appointmentId: selected.appointmentId,
                          status: "arrived",
                          expectedUpdatedAt: selected.updatedAt,
                        })
                      }
                      onCancel={() =>
                        setPendingAction({ kind: "cancel", item: selected })
                      }
                      onClose={() => patch({ selected: undefined })}
                      onComplete={() =>
                        statusMutation.mutate({
                          appointmentId: selected.appointmentId,
                          status: "completed",
                          expectedUpdatedAt: selected.updatedAt,
                        })
                      }
                      onConfirm={() =>
                        statusMutation.mutate({
                          appointmentId: selected.appointmentId,
                          status: "confirmed",
                          expectedUpdatedAt: selected.updatedAt,
                        })
                      }
                      onNoShow={() =>
                        setPendingAction({ kind: "no-show", item: selected })
                      }
                      onReschedule={() => setRescheduling(selected)}
                      onStartEncounter={() => setStartingEncounter(selected)}
                      pending={statusMutation.isPending}
                      permissions={{
                        canWrite,
                        canOpenEncounter,
                        canReadEncounter,
                      }}
                    />
                  </div>
                </>
              )}
            </div>
          </>
        )}
      </div>

      {rescheduling && (
        <RescheduleDialog
          appointmentId={rescheduling.appointmentId}
          currentPractitionerId={rescheduling.practitionerId}
          currentPractitionerName={rescheduling.practitionerName}
          currentScheduledAt={rescheduling.scheduledAt}
          currentServiceUnitName={rescheduling.serviceUnitName}
          expectedUpdatedAt={rescheduling.updatedAt}
          onClose={() => setRescheduling(null)}
          onRescheduled={invalidate}
          patientName={rescheduling.patientName}
          siteId={rescheduling.siteId}
        />
      )}

      {overbooking && (
        <OverbookingDialog
          onClose={() => setOverbooking(null)}
          onCreated={invalidate}
          practitionerId={overbooking.practitionerId}
          practitionerName={overbooking.practitionerName}
          practitioners={practitionersQuery.data?.practitioners ?? []}
          scheduledAt={overbooking.at}
          serviceUnitId={overbooking.serviceUnitId}
          siteId={siteId}
        />
      )}

      {startingEncounter && (
        <StartEncounterDialog
          appointmentId={startingEncounter.appointmentId}
          defaultServiceUnitId={startingEncounter.serviceUnitId}
          onClose={() => setStartingEncounter(null)}
          onStarted={invalidate}
          patientName={startingEncounter.patientName}
          reason={startingEncounter.reason}
          siteId={startingEncounter.siteId}
        />
      )}

      <ConfirmDialog
        confirmLabel={
          pendingAction?.kind === "cancel"
            ? "Cancelar cita"
            : "Marcar no asistió"
        }
        description={
          pendingAction?.kind === "cancel"
            ? "El cupo vuelve a quedar disponible y el paciente deberá reagendar. La acción queda registrada en el historial."
            : "El cupo se considera consumido: no vuelve a quedar disponible. La acción queda registrada en el historial."
        }
        destructive
        details={
          pendingAction && (
            <div className="space-y-2">
              <p>
                <span className="text-muted-foreground">Paciente: </span>
                <span className="font-medium">
                  {pendingAction.item.patientName}
                </span>
              </p>
              <p>
                <span className="text-muted-foreground">Horario: </span>
                <span className="font-medium">
                  {formatTime(pendingAction.item.scheduledAt)}
                </span>
              </p>
              {pendingAction.kind === "cancel" && (
                <div className="space-y-1">
                  <label
                    className="block text-muted-foreground"
                    htmlFor="cancel-reason"
                  >
                    Motivo de la cancelación *
                  </label>
                  <Textarea
                    id="cancel-reason"
                    onChange={(event) => setActionReason(event.target.value)}
                    placeholder="Indique el motivo…"
                    rows={2}
                    value={actionReason}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Se notificará al paciente solo después de confirmar.
                  </p>
                </div>
              )}
            </div>
          )
        }
        loading={statusMutation.isPending || cancelMutation.isPending}
        onConfirm={() => {
          if (!pendingAction) {
            return;
          }
          if (pendingAction.kind === "cancel") {
            if (!actionReason.trim()) {
              toast.error("Indique el motivo de la cancelación.");
              return;
            }
            cancelMutation.mutate({
              id: pendingAction.item.appointmentId,
              cancelledReason: actionReason.trim(),
              expectedUpdatedAt: pendingAction.item.updatedAt,
            });
            return;
          }
          statusMutation.mutate({
            appointmentId: pendingAction.item.appointmentId,
            status: "no-show",
            expectedUpdatedAt: pendingAction.item.updatedAt,
          });
        }}
        onOpenChange={(open) => {
          if (!open) {
            setPendingAction(null);
            setActionReason("");
          }
        }}
        open={pendingAction !== null}
        title={
          pendingAction?.kind === "cancel"
            ? "¿Cancelar esta cita?"
            : "¿Registrar inasistencia?"
        }
      />

      <SlotOfferDialog
        onClose={() => setSlotRelease(null)}
        onScheduled={invalidate}
        release={slotRelease}
      />
    </div>
  );
}
