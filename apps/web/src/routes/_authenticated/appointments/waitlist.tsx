import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Button } from "@wellfit-emr/ui/components/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@wellfit-emr/ui/components/card";
import { Input } from "@wellfit-emr/ui/components/input";
import { Label } from "@wellfit-emr/ui/components/label";
import { SearchSelect } from "@wellfit-emr/ui/components/search-select";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@wellfit-emr/ui/components/select";
import { cn } from "@wellfit-emr/ui/lib/utils";
import { CalendarPlus, Clock, PhoneCall, UserPlus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";

import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { PermissionGate } from "@/components/permission-gate";
import { useMyAccess } from "@/hooks/use-my-access";
import { PERMISSIONS } from "@/lib/permissions";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import { orpc, queryClient } from "@/utils/orpc";

const searchSchema = z.object({
  site: z.string().optional(),
});

export const Route = createFileRoute("/_authenticated/appointments/waitlist")({
  beforeLoad: routeAccessBeforeLoad("/appointments/waitlist"),
  component: WaitlistPage,
  validateSearch: searchSchema,
});

interface WaitlistEntry {
  earliestDate: string | null;
  id: string;
  latestDate: string | null;
  modality: string;
  patientId: string;
  patientName: string;
  practitionerId: string | null;
  practitionerName: string | null;
  priority: string;
  reason: string;
  requestedAt: Date;
  siteId: string;
  specialtyCode: string | null;
  specialtyName: string | null;
  status: string;
  waitedDays: number;
}

const STATUS_LABELS: Record<string, string> = {
  booked: "Agendada",
  cancelled: "Cancelada",
  expired: "Vencida",
  offered: "Ofrecida",
  waiting: "En espera",
};

const MODALITY_LABELS: Record<string, string> = {
  domiciliaria: "Domiciliaria",
  presencial: "Presencial",
  telemedicina: "Telemedicina",
};

function PriorityChip({ priority }: { priority: string }) {
  const isPriority = priority === "priority";
  return (
    <span
      className={cn(
        "shrink-0 rounded-full px-2 py-0.5 font-medium text-[11px]",
        isPriority
          ? "bg-red-500/15 text-red-700 dark:text-red-400"
          : "bg-muted text-muted-foreground"
      )}
    >
      {isPriority ? "Prioritaria" : "Normal"}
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

function WaitlistPage() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const { hasPermission } = useMyAccess();
  const canOverride = hasPermission(PERMISSIONS.APPOINTMENTS_OVERRIDE);
  const [siteId, setSiteId] = useState(search.site ?? "");
  const [showForm, setShowForm] = useState(false);
  const [patientId, setPatientId] = useState("");
  const [searchPatient, setSearchPatient] = useState("");
  const [queryPatient, setQueryPatient] = useState("");
  const [reason, setReason] = useState("");
  const [priority, setPriority] = useState("normal");
  const [modality, setModality] = useState("presencial");
  const [specialtyCode, setSpecialtyCode] = useState("");
  const [practitionerId, setPractitionerId] = useState("");
  const [searchPractitioner, setSearchPractitioner] = useState("");
  const [earliestDate, setEarliestDate] = useState("");
  const [latestDate, setLatestDate] = useState("");
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [bookingId, setBookingId] = useState<string | null>(null);
  const [bookAt, setBookAt] = useState("");
  const [bookTypeId, setBookTypeId] = useState("");
  const [bookDuration, setBookDuration] = useState(30);
  const [bookOverrideReason, setBookOverrideReason] = useState("");
  const [bookIssues, setBookIssues] = useState<Array<{ message: string }>>([]);

  useEffect(() => {
    document.title = "Lista de espera | WellFit EMR";
    return () => {
      document.title = "WellFit EMR";
    };
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => setQueryPatient(searchPatient), 300);
    return () => clearTimeout(timer);
  }, [searchPatient]);

  const { data: sitesData } = useQuery(
    orpc.facilities.listSites.queryOptions({ input: { limit: 100, offset: 0 } })
  );

  const listQuery = useQuery({
    ...orpc.waitlist.list.queryOptions({ input: { siteId } }),
    enabled: siteId.length > 0,
  });

  const { data: patientsData, isLoading: patientsLoading } = useQuery({
    ...orpc.patients.list.queryOptions({
      input: {
        limit: 20,
        offset: 0,
        search: queryPatient || undefined,
        siteId: siteId || undefined,
      },
    }),
    enabled: showForm && siteId.length > 0,
  });

  const { data: practitionersData } = useQuery({
    ...orpc.facilities.listPractitioners.queryOptions({
      input: {
        limit: 20,
        offset: 0,
        search: searchPractitioner || undefined,
      },
    }),
    enabled: showForm,
  });

  const { data: filtersData } = useQuery({
    ...orpc.scheduling.availability.filters.queryOptions({
      input: { siteId: siteId || "none" },
    }),
    enabled: showForm && siteId.length > 0,
  });

  const { data: appointmentTypesData } = useQuery(
    orpc.scheduling.types.list.queryOptions({})
  );
  const appointmentTypes = (appointmentTypesData ?? []) as Array<{
    defaultDurationMinutes: number;
    id: string;
    name: string;
  }>;

  const invalidate = () => {
    queryClient.invalidateQueries({
      queryKey: orpc.waitlist.list.key({ type: "query" }),
    });
  };

  const addMutation = useMutation({
    ...orpc.waitlist.add.mutationOptions(),
    onError: (error: Error) => toast.error(error.message),
    onSuccess: () => {
      toast.success("Paciente anotado en la lista de espera");
      setShowForm(false);
      setPatientId("");
      setReason("");
      setPriority("normal");
      setSpecialtyCode("");
      setPractitionerId("");
      setEarliestDate("");
      setLatestDate("");
      invalidate();
    },
  });

  const offerMutation = useMutation({
    ...orpc.waitlist.offer.mutationOptions(),
    onError: (error: Error) => toast.error(error.message),
    onSuccess: () => {
      toast.success("Cupo ofrecido: queda marcado para llamar al paciente");
      invalidate();
    },
  });

  const cancelMutation = useMutation({
    ...orpc.waitlist.resolve.mutationOptions(),
    onError: (error: Error) => toast.error(error.message),
    onSuccess: () => {
      toast.success("Solicitud cerrada");
      setCancellingId(null);
      setCancelReason("");
      invalidate();
    },
  });

  const bookMutation = useMutation({
    ...orpc.waitlist.bookFromWaitlist.mutationOptions(),
    onError: (error: Error) => {
      const issues = (
        error as unknown as { data?: { issues?: Array<{ message: string }> } }
      ).data?.issues;
      if (issues?.length) {
        setBookIssues(issues);
        if (!canOverride) {
          toast.error(
            "El horario no está disponible y no tienes permiso de override. Pide apoyo a un supervisor."
          );
        }
      } else {
        toast.error(error.message);
      }
    },
    onSuccess: (data) => {
      toast.success("Cita agendada desde la lista de espera");
      if (data.warning) {
        toast.warning(data.warning);
      }
      setBookingId(null);
      setBookAt("");
      setBookTypeId("");
      setBookDuration(30);
      setBookOverrideReason("");
      setBookIssues([]);
      invalidate();
    },
  });

  // El servidor ya devuelve el orden (prioridad, luego antigüedad): no re-ordenar aquí.
  const entries = (listQuery.data?.entries ?? []) as WaitlistEntry[];

  const stats = listQuery.data?.stats;
  const selectedSpecialty = filtersData?.specialties.find(
    (specialty) => specialty.code === specialtyCode
  );

  function submitBook(entry: WaitlistEntry, override: boolean) {
    if (!bookAt) {
      toast.error("Elija la fecha y hora del cupo.");
      return;
    }
    if (override && !bookOverrideReason.trim()) {
      toast.error("El override exige un motivo auditable.");
      return;
    }
    bookMutation.mutate({
      durationMinutes: bookDuration,
      id: entry.id,
      override: override || undefined,
      overrideReason: override ? bookOverrideReason.trim() : undefined,
      scheduledAt: new Date(bookAt),
      typeId: bookTypeId || null,
    });
  }

  function openBooking(entry: WaitlistEntry) {
    setBookingId(entry.id);
    setBookAt("");
    setBookTypeId("");
    setBookDuration(30);
    setBookOverrideReason("");
    setBookIssues([]);
  }

  function submitAdd() {
    if (!(patientId && reason.trim())) {
      toast.error("Elija el paciente y escriba el motivo.");
      return;
    }
    addMutation.mutate({
      earliestDate: earliestDate || null,
      latestDate: latestDate || null,
      modality: modality as "presencial" | "telemedicina" | "domiciliaria",
      patientId,
      practitionerId: practitionerId || null,
      priority: priority as "normal" | "priority",
      reason: reason.trim(),
      siteId,
      specialtyCode: specialtyCode || null,
      specialtyName: selectedSpecialty?.name ?? null,
    });
  }

  return (
    <div className="flex flex-col">
      <PageHeader
        description="Pacientes sin cupo, en el orden en que hay que llamarlos cuando se libere uno"
        icon={Clock}
        iconBgClass="bg-sky-50 text-sky-600"
        title="Lista de espera"
      />

      <div className="space-y-4 p-6">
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
          <PermissionGate permission={PERMISSIONS.PATIENTS_WRITE}>
            <Button
              disabled={!siteId}
              onClick={() => setShowForm((open) => !open)}
              variant="outline"
            >
              <UserPlus className="mr-1" size={14} />
              {showForm ? "Ocultar formulario" : "Anotar en lista"}
            </Button>
          </PermissionGate>
        </div>

        {!siteId && (
          <EmptyState
            description="Elija una sede para ver su lista de espera."
            title="Seleccione una sede"
          />
        )}

        {siteId && stats && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="En espera" value={stats.total} />
            <StatCard label="Prioritarias" value={stats.priority} />
            <StatCard
              label="Espera media (días)"
              value={stats.averageWaitDays}
            />
            <StatCard
              label="Espera máxima (días)"
              value={stats.longestWaitDays}
            />
          </div>
        )}

        {showForm && siteId && (
          <Card size="sm">
            <CardHeader>
              <CardTitle>Anotar paciente en la lista</CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Paciente *</Label>
                <SearchSelect
                  emptyMessage="Escribe para buscar pacientes"
                  loading={patientsLoading}
                  onChange={(value) => setPatientId(value ?? "")}
                  onSearchChange={setSearchPatient}
                  options={(patientsData?.patients ?? []).map((patient) => ({
                    description: `${patient.primaryDocumentType} ${patient.primaryDocumentNumber}`,
                    label: `${patient.firstName} ${patient.lastName1}`,
                    value: patient.id,
                  }))}
                  placeholder="Buscar paciente..."
                  search={searchPatient}
                  value={patientId}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Motivo *</Label>
                <Input
                  onChange={(event) => setReason(event.target.value)}
                  placeholder="Ej.: Control de tensión arterial..."
                  value={reason}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Prioridad</Label>
                <Select
                  onValueChange={(value) => setPriority(String(value))}
                  value={priority}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="normal">Normal</SelectItem>
                    <SelectItem value="priority">Prioritaria</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Modalidad</Label>
                <Select
                  onValueChange={(value) => setModality(String(value))}
                  value={modality}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="presencial">Presencial</SelectItem>
                    <SelectItem value="telemedicina">Telemedicina</SelectItem>
                    <SelectItem value="domiciliaria">Domiciliaria</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Especialidad</Label>
                <Select
                  onValueChange={(value) =>
                    setSpecialtyCode(value === "any" ? "" : String(value))
                  }
                  value={specialtyCode || "any"}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Cualquiera" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="any">Cualquiera</SelectItem>
                    {(filtersData?.specialties ?? []).map((specialty) => (
                      <SelectItem key={specialty.code} value={specialty.code}>
                        {specialty.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Profesional (opcional)</Label>
                <SearchSelect
                  emptyMessage="Cualquiera de la especialidad"
                  onChange={(value) => setPractitionerId(value ?? "")}
                  onSearchChange={setSearchPractitioner}
                  options={(practitionersData?.practitioners ?? []).map(
                    (practitioner) => ({
                      description: practitioner.rethusNumber
                        ? `Rethus ${practitioner.rethusNumber}`
                        : `${practitioner.documentType} ${practitioner.documentNumber}`,
                      label: practitioner.fullName,
                      value: practitioner.id,
                    })
                  )}
                  placeholder="Cualquiera..."
                  search={searchPractitioner}
                  value={practitionerId}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Puede venir desde</Label>
                <Input
                  onChange={(event) => setEarliestDate(event.target.value)}
                  type="date"
                  value={earliestDate}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Hasta</Label>
                <Input
                  onChange={(event) => setLatestDate(event.target.value)}
                  type="date"
                  value={latestDate}
                />
              </div>
              <div className="sm:col-span-2">
                <Button disabled={addMutation.isPending} onClick={submitAdd}>
                  <UserPlus className="mr-1" size={14} />
                  Anotar en lista
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        {siteId && !listQuery.isLoading && entries.length === 0 && (
          <EmptyState
            description="Nadie está esperando en esta sede."
            title="Lista vacía"
          />
        )}

        {entries.length > 0 && (
          <Card size="sm">
            <CardHeader>
              <CardTitle>
                {entries.length} en espera · primero la prioridad, luego la
                antigüedad
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <ul className="divide-y">
                {entries.map((entry) => (
                  <li className="space-y-1.5 px-4 py-3" key={entry.id}>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-sm">
                        {entry.patientName}
                      </span>
                      <PriorityChip priority={entry.priority} />
                      <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                        {STATUS_LABELS[entry.status] ?? entry.status}
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        {entry.specialtyName ?? "Cualquiera"} ·{" "}
                        {MODALITY_LABELS[entry.modality] ?? entry.modality}
                        {entry.practitionerName
                          ? ` · ${entry.practitionerName}`
                          : ""}
                      </span>
                    </div>
                    <p className="text-muted-foreground text-xs leading-snug">
                      {entry.reason} · espera {entry.waitedDays}{" "}
                      {entry.waitedDays === 1 ? "día" : "días"}
                      {entry.earliestDate || entry.latestDate
                        ? ` · ventana ${entry.earliestDate ?? "…"} → ${entry.latestDate ?? "…"}`
                        : ""}
                    </p>
                    <PermissionGate permission={PERMISSIONS.PATIENTS_WRITE}>
                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        {entry.status === "waiting" && (
                          <Button
                            disabled={offerMutation.isPending}
                            onClick={() =>
                              offerMutation.mutate({ id: entry.id })
                            }
                            size="sm"
                            variant="outline"
                          >
                            <PhoneCall className="mr-1" size={13} />
                            Ofrecer cupo
                          </Button>
                        )}
                        <Button onClick={() => openBooking(entry)} size="sm">
                          <CalendarPlus className="mr-1" size={13} />
                          Agendar
                        </Button>
                        <Button
                          onClick={() =>
                            navigate({
                              search: {
                                // Deep-link explícito al wizard (navegación, no
                                // búsqueda libre): la caja de búsqueda de esta
                                // página ya vive en memoria (`searchPatient`).
                                // El wizard lo consume una sola vez para
                                // pre-rellenar y no persiste PHI de búsqueda.
                                patientId: entry.patientId,
                                practitionerId:
                                  entry.practitionerId ?? undefined,
                                site: entry.siteId,
                              },
                              to: "/appointments",
                            })
                          }
                          size="sm"
                          variant="outline"
                        >
                          <CalendarPlus className="mr-1" size={13} />
                          Agendar en el wizard
                        </Button>
                        {bookingId === entry.id && (
                          <div className="w-full space-y-2 rounded-sm border border-sky-300 bg-sky-50 p-3 dark:border-sky-800 dark:bg-sky-950/40">
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                              <div className="space-y-1">
                                <Label>Fecha y hora *</Label>
                                <Input
                                  onChange={(event) =>
                                    setBookAt(event.target.value)
                                  }
                                  type="datetime-local"
                                  value={bookAt}
                                />
                              </div>
                              <div className="space-y-1">
                                <Label>Tipo (duración)</Label>
                                <Select
                                  onValueChange={(raw) => {
                                    const value = String(raw);
                                    setBookTypeId(value === "any" ? "" : value);
                                    const type = appointmentTypes.find(
                                      (t) => t.id === value
                                    );
                                    if (type) {
                                      setBookDuration(
                                        type.defaultDurationMinutes
                                      );
                                    }
                                  }}
                                  value={bookTypeId || "any"}
                                >
                                  <SelectTrigger>
                                    <SelectValue placeholder="Duración manual" />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="any">
                                      Duración manual ({bookDuration} min)
                                    </SelectItem>
                                    {appointmentTypes.map((type) => (
                                      <SelectItem key={type.id} value={type.id}>
                                        {type.name} (
                                        {type.defaultDurationMinutes} min)
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </div>
                              <div className="space-y-1">
                                <Label>Duración (min)</Label>
                                <Input
                                  min={5}
                                  onChange={(event) =>
                                    setBookDuration(
                                      Number(event.target.value) || 30
                                    )
                                  }
                                  type="number"
                                  value={bookDuration}
                                />
                              </div>
                            </div>
                            {bookIssues.length > 0 && (
                              <ul className="list-disc space-y-0.5 pl-5 text-amber-800 text-xs dark:text-amber-300">
                                {bookIssues.map((issue, index) => (
                                  <li key={index}>{issue.message}</li>
                                ))}
                                {!canOverride && (
                                  <li>
                                    No tienes permiso de override: pide apoyo a
                                    un supervisor de agenda.
                                  </li>
                                )}
                              </ul>
                            )}
                            {bookIssues.length > 0 && canOverride && (
                              <div className="space-y-1">
                                <Label>Motivo del override *</Label>
                                <Input
                                  onChange={(event) =>
                                    setBookOverrideReason(event.target.value)
                                  }
                                  placeholder="Ej.: urgencia vital, orden médica..."
                                  value={bookOverrideReason}
                                />
                              </div>
                            )}
                            <div className="flex flex-wrap gap-2">
                              <Button
                                disabled={bookMutation.isPending}
                                onClick={() => submitBook(entry, false)}
                                size="sm"
                              >
                                Confirmar agendamiento
                              </Button>
                              {bookIssues.length > 0 && canOverride && (
                                <Button
                                  disabled={
                                    bookMutation.isPending ||
                                    !bookOverrideReason.trim()
                                  }
                                  onClick={() => submitBook(entry, true)}
                                  size="sm"
                                  variant="destructive"
                                >
                                  Agendar con override
                                </Button>
                              )}
                              <Button
                                onClick={() => {
                                  setBookingId(null);
                                  setBookIssues([]);
                                }}
                                size="sm"
                                variant="ghost"
                              >
                                Atrás
                              </Button>
                            </div>
                          </div>
                        )}
                        {cancellingId === entry.id ? (
                          <span className="flex flex-wrap items-center gap-2">
                            <Input
                              className="h-8 w-56"
                              onChange={(event) =>
                                setCancelReason(event.target.value)
                              }
                              placeholder="Motivo del cierre..."
                              value={cancelReason}
                            />
                            <Button
                              disabled={
                                cancelMutation.isPending ||
                                cancelReason.trim().length === 0
                              }
                              onClick={() =>
                                cancelMutation.mutate({
                                  id: entry.id,
                                  resolutionReason: cancelReason.trim(),
                                  status: "cancelled",
                                })
                              }
                              size="sm"
                              variant="destructive"
                            >
                              Confirmar cierre
                            </Button>
                            <Button
                              onClick={() => {
                                setCancellingId(null);
                                setCancelReason("");
                              }}
                              size="sm"
                              variant="ghost"
                            >
                              Atrás
                            </Button>
                          </span>
                        ) : (
                          <Button
                            onClick={() => setCancellingId(entry.id)}
                            size="sm"
                            variant="ghost"
                          >
                            <X className="mr-1" size={13} />
                            Cerrar solicitud
                          </Button>
                        )}
                      </div>
                    </PermissionGate>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
