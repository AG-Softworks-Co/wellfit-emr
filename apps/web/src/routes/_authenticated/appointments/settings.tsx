import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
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
import {
  AlertTriangle,
  CalendarClock,
  Plus,
  Settings,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { PageHeader } from "@/components/page-header";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import { orpc, queryClient } from "@/utils/orpc";

export const Route = createFileRoute("/_authenticated/appointments/settings")({
  beforeLoad: routeAccessBeforeLoad("/appointments/settings"),
  component: SchedulingSettingsPage,
});

const DAY_LABELS = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];

const SPECIALTY_OPTIONS: ReadonlyArray<{ code: string; name: string }> = [
  { code: "MEDGEN", name: "Medicina General" },
  { code: "MEDFAM", name: "Medicina Familiar" },
  { code: "MEDINT", name: "Medicina Interna" },
  { code: "PEDIAT", name: "Pediatría" },
  { code: "GINOBS", name: "Ginecología y Obstetricia" },
  { code: "CIRGEN", name: "Cirugía General" },
  { code: "ORTOPE", name: "Ortopedia y Traumatología" },
  { code: "CARDIO", name: "Cardiología" },
  { code: "DERMAT", name: "Dermatología" },
  { code: "PSIQUI", name: "Psiquiatría" },
  { code: "NUTRIC", name: "Nutrición y Dietética" },
  { code: "ENFERM", name: "Enfermería" },
];

const MODALITY_OPTIONS = [
  "presencial",
  "telemedicina",
  "domiciliaria",
] as const;

function modalityLabel(modality: string): string {
  return modality === "presencial"
    ? "Presencial"
    : modality === "telemedicina"
      ? "Telemedicina"
      : "Domiciliaria";
}

function timeToMinute(time: string): number {
  const [hours, minutes] = time
    .split(":")
    .map((part) => Number.parseInt(part, 10));
  return (hours || 0) * 60 + (minutes || 0);
}

function minuteToTime(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
}

function invalidateScheduling() {
  queryClient.invalidateQueries({
    queryKey: orpc.scheduling.schedules.list.key({ type: "query" }),
  });
  queryClient.invalidateQueries({
    queryKey: orpc.scheduling.blocks.list.key({ type: "query" }),
  });
  queryClient.invalidateQueries({
    queryKey: orpc.appointments.getAvailableSlots.key({ type: "query" }),
  });
}

function SchedulingSettingsPage() {
  const today = new Date();
  const todayInput = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;

  const [armedDeleteId, setArmedDeleteId] = useState<string | null>(null);
  const [practitionerSearch, setPractitionerSearch] = useState("");
  const [selectedPractitionerId, setSelectedPractitionerId] = useState("");
  const [selectedSiteId, setSelectedSiteId] = useState("");

  const { data: sitesData } = useQuery(
    orpc.facilities.listSites.queryOptions({ input: { limit: 100, offset: 0 } })
  );

  useEffect(() => {
    if (!selectedSiteId && sitesData?.sites.length) {
      setSelectedSiteId(sitesData.sites[0].id);
    }
  }, [selectedSiteId, sitesData]);

  const { data: practitionersData } = useQuery(
    orpc.facilities.listPractitioners.queryOptions({
      input: { limit: 50, offset: 0 },
    })
  );

  const { data: schedules } = useQuery({
    ...orpc.scheduling.schedules.list.queryOptions({
      input: { practitionerId: selectedPractitionerId, siteId: selectedSiteId },
    }),
    enabled: Boolean(selectedPractitionerId && selectedSiteId),
  });

  const { data: blocks } = useQuery({
    ...orpc.scheduling.blocks.list.queryOptions({
      input: {
        siteId: selectedSiteId,
        fromDate: `${todayInput}T00:00:00`,
        toDate: new Date(today.getTime() + 60 * 86_400_000).toISOString(),
      },
    }),
    enabled: Boolean(selectedSiteId),
  });

  const { data: appointmentTypes } = useQuery(
    orpc.scheduling.types.list.queryOptions({})
  );

  const createScheduleMutation = useMutation({
    ...orpc.scheduling.schedules.create.mutationOptions(),
    onSuccess: () => {
      toast.success("Horario creado");
      invalidateScheduling();
    },
    onError: (error) => toast.error(error.message || "Error al crear horario"),
  });

  const deleteScheduleMutation = useMutation({
    ...orpc.scheduling.schedules.delete.mutationOptions(),
    onSuccess: () => {
      toast.success("Horario eliminado");
      invalidateScheduling();
    },
    onError: (error) => toast.error(error.message || "Error al eliminar"),
  });

  const createBlockMutation = useMutation({
    ...orpc.scheduling.blocks.create.mutationOptions(),
    onSuccess: () => {
      toast.success("Bloque creado");
      setBlockReason("");
      setBlockStart("");
      setBlockEnd("");
      invalidateScheduling();
    },
    onError: (error) => toast.error(error.message || "Error al crear bloque"),
  });

  const deleteBlockMutation = useMutation({
    ...orpc.scheduling.blocks.delete.mutationOptions(),
    onSuccess: () => {
      toast.success("Bloque eliminado");
      invalidateScheduling();
    },
    onError: (error) => toast.error(error.message || "Error al eliminar"),
  });

  const createTypeMutation = useMutation({
    ...orpc.scheduling.types.create.mutationOptions(),
    onSuccess: () => {
      toast.success("Tipo de cita creado");
      queryClient.invalidateQueries({
        queryKey: orpc.scheduling.types.list.key({ type: "query" }),
      });
    },
    onError: (error) =>
      toast.error(error.message || "Error al crear tipo de cita"),
  });

  const updateTypeMutation = useMutation({
    ...orpc.scheduling.types.update.mutationOptions(),
    onSuccess: () => {
      toast.success("Tipo de cita actualizado");
      queryClient.invalidateQueries({
        queryKey: orpc.scheduling.types.list.key({ type: "query" }),
      });
    },
    onError: (error) => toast.error(error.message || "Error al actualizar"),
  });

  useEffect(() => {
    document.title = "Configuración de agenda | WellFit EMR";
    return () => {
      document.title = "WellFit EMR";
    };
  }, []);

  const [newSchedule, setNewSchedule] = useState({
    bufferMinutes: 0,
    modality: "presencial" as (typeof MODALITY_OPTIONS)[number],
    specialtyCode: "",
    startTime: "08:00",
    endTime: "12:00",
    slotMinutes: 30,
    weekday: 1,
  });

  function handleAddSchedule() {
    if (!(selectedPractitionerId && selectedSiteId)) {
      toast.error("Selecciona profesional y sede");
      return;
    }
    const specialty = SPECIALTY_OPTIONS.find(
      (option) => option.code === newSchedule.specialtyCode
    );
    createScheduleMutation.mutate({
      practitionerId: selectedPractitionerId,
      siteId: selectedSiteId,
      specialtyCode: specialty?.code ?? null,
      specialtyName: specialty?.name ?? null,
      modality: newSchedule.modality,
      weekday: newSchedule.weekday,
      startMinute: timeToMinute(newSchedule.startTime),
      endMinute: timeToMinute(newSchedule.endTime),
      slotMinutes: newSchedule.slotMinutes,
      bufferMinutes: newSchedule.bufferMinutes,
    });
  }

  const [blockStart, setBlockStart] = useState("");
  const [blockEnd, setBlockEnd] = useState("");
  const [blockReason, setBlockReason] = useState("");
  const [blockPractitionerId, setBlockPractitionerId] = useState("");
  const [blockPractitionerSearch, setBlockPractitionerSearch] = useState("");
  const [blockImpact, setBlockImpact] = useState<{
    affectedAppointments: number;
    affectedPractitioners: number;
  } | null>(null);

  const blockImpactMutation = useMutation({
    ...orpc.scheduling.blocks.previewImpact.mutationOptions(),
    onSuccess: (data) => setBlockImpact(data),
    onError: (error: Error) => toast.error(error.message),
  });

  function analyzeBlockImpact() {
    if (!(blockStart && blockEnd)) {
      toast.error("Selecciona inicio y fin del bloque");
      return;
    }
    setBlockImpact(null);
    blockImpactMutation.mutate({
      siteId: selectedSiteId,
      practitionerId: blockPractitionerId || null,
      startsAt: `${blockStart}T00:00:00`,
      endsAt: `${blockEnd}T23:59:59`,
    });
  }

  function handleAddBlock() {
    if (!(blockReason && selectedSiteId)) {
      return;
    }
    if (!(blockStart && blockEnd)) {
      toast.error("Selecciona inicio y fin del bloque");
      return;
    }
    createBlockMutation.mutate({
      siteId: selectedSiteId,
      practitionerId: blockPractitionerId || null,
      startsAt: `${blockStart}T00:00:00`,
      endsAt: `${blockEnd}T23:59:59`,
      reason: blockReason,
    });
    setBlockImpact(null);
  }

  const [newType, setNewType] = useState({
    name: "",
    defaultDurationMinutes: 30,
  });

  return (
    <div className="space-y-6">
      <PageHeader
        description="Horarios semanales, bloques y tipos de cita"
        icon={Settings}
        iconBgClass="bg-violet-100 text-violet-600"
        title="Configuración de agenda"
      />

      <Card className="shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-lg">
            <CalendarClock size={16} />
            Plantilla semanal por profesional
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Profesional</Label>
              <SearchSelect
                emptyMessage="Escribe para buscar profesionales"
                onChange={(v) => setSelectedPractitionerId(v)}
                onSearchChange={setPractitionerSearch}
                options={
                  practitionersData?.practitioners.map((p) => ({
                    value: p.id,
                    label: p.fullName,
                    description: p.documentNumber,
                  })) ?? []
                }
                placeholder="Buscar profesional..."
                search={practitionerSearch}
                value={selectedPractitionerId}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-[10px]">Sede</Label>
              <Select
                onValueChange={(v) => setSelectedSiteId(String(v))}
                value={selectedSiteId}
              >
                <SelectTrigger className="w-48">
                  <SelectValue placeholder="Selecciona...">
                    {
                      sitesData?.sites.find(
                        (site) => site.id === selectedSiteId
                      )?.name
                    }
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {sitesData?.sites.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {selectedPractitionerId && (
            <div className="space-y-2">
              <div className="font-medium text-sm">Franjas semanales</div>
              <div className="grid grid-cols-1 gap-3 rounded-sm border bg-muted/20 p-3 sm:grid-cols-5">
                <div className="space-y-1">
                  <Label className="text-[10px]">Día</Label>
                  <Select
                    onValueChange={(v) =>
                      setNewSchedule((s) => ({
                        ...s,
                        weekday: Number.parseInt(String(v), 10),
                      }))
                    }
                    value={String(newSchedule.weekday)}
                  >
                    <SelectTrigger>
                      <SelectValue>
                        {DAY_LABELS[newSchedule.weekday] ??
                          String(newSchedule.weekday)}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {DAY_LABELS.map((label, index) => (
                        <SelectItem key={label} value={String(index)}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-[10px]">Inicio</Label>
                  <Input
                    onChange={(e) =>
                      setNewSchedule((s) => ({
                        ...s,
                        startTime: e.target.value,
                      }))
                    }
                    type="time"
                    value={newSchedule.startTime}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[10px]">Fin</Label>
                  <Input
                    onChange={(e) =>
                      setNewSchedule((s) => ({ ...s, endTime: e.target.value }))
                    }
                    type="time"
                    value={newSchedule.endTime}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[10px]">Slot (min)</Label>
                  <Input
                    onChange={(e) =>
                      setNewSchedule((s) => ({
                        ...s,
                        slotMinutes: Number.parseInt(e.target.value, 10) || 30,
                      }))
                    }
                    type="number"
                    value={newSchedule.slotMinutes}
                  />
                </div>
                <Button
                  className="shadow-sm"
                  disabled={createScheduleMutation.isPending}
                  onClick={handleAddSchedule}
                  size="sm"
                >
                  <Plus size={14} />
                  <span className="ml-1">Agregar</span>
                </Button>
              </div>
              <div className="grid grid-cols-1 gap-3 rounded-sm border bg-muted/20 p-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <Label className="text-[10px]">Especialidad</Label>
                  <Select
                    onValueChange={(v) =>
                      setNewSchedule((s) => ({
                        ...s,
                        specialtyCode: v === "none" ? "" : String(v),
                      }))
                    }
                    value={newSchedule.specialtyCode || "none"}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Sin especialidad">
                        {newSchedule.specialtyCode
                          ? (SPECIALTY_OPTIONS.find(
                              (specialty) =>
                                specialty.code === newSchedule.specialtyCode
                            )?.name ?? newSchedule.specialtyCode)
                          : "Sin especialidad"}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Sin especialidad</SelectItem>
                      {SPECIALTY_OPTIONS.map((specialty) => (
                        <SelectItem key={specialty.code} value={specialty.code}>
                          {specialty.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-[10px]">Modalidad</Label>
                  <Select
                    onValueChange={(v) =>
                      setNewSchedule((s) => ({
                        ...s,
                        modality: v as (typeof MODALITY_OPTIONS)[number],
                      }))
                    }
                    value={newSchedule.modality}
                  >
                    <SelectTrigger>
                      <SelectValue>
                        {modalityLabel(newSchedule.modality)}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {MODALITY_OPTIONS.map((modality) => (
                        <SelectItem key={modality} value={modality}>
                          {modalityLabel(modality)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-[10px]">Buffer (min)</Label>
                  {/* TODO(lote-post): campo de tope diario de sobrecupo
                      (`overbookingLimitPerDay`, P3-8 del review): el backend ya
                      lo acepta en schedules.create/update, falta el input aquí
                      y su columna en el listado. */}
                  <Input
                    max={120}
                    min={0}
                    onChange={(e) =>
                      setNewSchedule((s) => ({
                        ...s,
                        bufferMinutes: Number.parseInt(e.target.value, 10) || 0,
                      }))
                    }
                    type="number"
                    value={newSchedule.bufferMinutes}
                  />
                </div>
              </div>
              <div className="space-y-1">
                {schedules?.map((schedule) => (
                  <div
                    className="flex items-center gap-3 rounded-sm border bg-card p-2 text-sm"
                    key={schedule.id}
                  >
                    <span className="w-10 font-medium">
                      {DAY_LABELS[schedule.weekday]}
                    </span>
                    <span className="font-mono text-xs">
                      {minuteToTime(schedule.startMinute)}–
                      {minuteToTime(schedule.endMinute)}
                    </span>
                    <span className="text-muted-foreground text-xs">
                      slots de {schedule.slotMinutes} min
                      {schedule.bufferMinutes > 0
                        ? ` · buffer ${schedule.bufferMinutes} min`
                        : ""}
                    </span>
                    {schedule.specialtyName && (
                      <span className="rounded-full bg-muted px-2 py-0.5 font-medium text-[10px]">
                        {schedule.specialtyName}
                      </span>
                    )}
                    <span className="rounded-full border px-2 py-0.5 text-[10px] text-muted-foreground">
                      {modalityLabel(schedule.modality)}
                    </span>
                    <Button
                      aria-label={
                        armedDeleteId === schedule.id
                          ? "Confirmar eliminación del horario"
                          : "Eliminar horario"
                      }
                      className="ml-auto"
                      disabled={deleteScheduleMutation.isPending}
                      onClick={() => {
                        if (armedDeleteId === schedule.id) {
                          deleteScheduleMutation.mutate({ id: schedule.id });
                          setArmedDeleteId(null);
                          return;
                        }
                        setArmedDeleteId(schedule.id);
                      }}
                      size="icon"
                      variant={
                        armedDeleteId === schedule.id ? "destructive" : "ghost"
                      }
                    >
                      {armedDeleteId === schedule.id ? (
                        <CalendarClock size={14} />
                      ) : (
                        <Trash2 size={14} />
                      )}
                    </Button>
                  </div>
                ))}
                {(schedules?.length ?? 0) === 0 && (
                  <p className="text-muted-foreground text-sm">
                    Sin franjas configuradas para este profesional.
                  </p>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="shadow-sm">
        <CardHeader className="pb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex size-8 items-center justify-center rounded-sm bg-violet-100 text-violet-600 shadow-md">
              <CalendarClock size={16} />
            </div>
            <CardTitle>Bloques y cierres</CardTitle>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-3 rounded-sm border bg-muted/20 p-3 sm:grid-cols-5">
            <div className="space-y-1">
              <Label className="text-[10px]">Desde</Label>
              <Input
                onChange={(e) => {
                  setBlockStart(e.target.value);
                  setBlockImpact(null);
                }}
                type="date"
                value={blockStart}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-[10px]">Hasta</Label>
              <Input
                onChange={(e) => {
                  setBlockEnd(e.target.value);
                  setBlockImpact(null);
                }}
                type="date"
                value={blockEnd}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-[10px]">Motivo</Label>
              <Input
                onChange={(e) => {
                  setBlockReason(e.target.value);
                  setBlockImpact(null);
                }}
                placeholder="Motivo del bloque"
                value={blockReason}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-[10px]">Profesional (opcional)</Label>
              <SearchSelect
                clearable
                emptyMessage="Escribe para buscar profesionales"
                onChange={(v) => {
                  setBlockPractitionerId(v);
                  setBlockImpact(null);
                }}
                onSearchChange={setBlockPractitionerSearch}
                options={
                  practitionersData?.practitioners.map((p) => ({
                    value: p.id,
                    label: p.fullName,
                  })) ?? []
                }
                placeholder="Toda la sede..."
                search={blockPractitionerSearch}
                value={blockPractitionerId}
              />
            </div>
            <div className="flex gap-2">
              <Button
                disabled={blockImpactMutation.isPending}
                onClick={analyzeBlockImpact}
                size="sm"
                variant="outline"
              >
                <AlertTriangle size={14} />
                Impacto
              </Button>
              <Button
                className="shadow-sm"
                disabled={createBlockMutation.isPending}
                onClick={() => {
                  if (!blockImpact) {
                    analyzeBlockImpact();
                    return;
                  }
                  if (blockImpact.affectedAppointments > 0) {
                    return;
                  }
                  handleAddBlock();
                }}
                size="sm"
              >
                <Plus size={14} />
                <span className="ml-1">Bloquear</span>
              </Button>
            </div>
          </div>

          {blockImpact && (
            <div
              className={`rounded-sm border p-3 text-sm ${
                blockImpact.affectedAppointments > 0
                  ? "border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/40"
                  : "border-emerald-300 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950/40"
              }`}
            >
              {blockImpact.affectedAppointments > 0 ? (
                <>
                  <p className="flex items-center gap-1.5 font-medium">
                    <AlertTriangle className="text-amber-600" size={14} />
                    El bloque solapa con {blockImpact.affectedAppointments} cita
                    {blockImpact.affectedAppointments === 1 ? "" : "s"} de{" "}
                    {blockImpact.affectedPractitioners} profesional
                    {blockImpact.affectedPractitioners === 1 ? "" : "es"}.
                  </p>
                  <p className="mt-1 text-muted-foreground text-xs">
                    Las citas afectadas seguirán visibles pero el horario
                    quedará bloqueado para nuevas reservas. ¿Confirmas el
                    bloqueo?
                  </p>
                  <div className="mt-2 flex gap-2">
                    <Button
                      onClick={handleAddBlock}
                      size="sm"
                      variant="default"
                    >
                      Confirmar bloqueo
                    </Button>
                    <Button
                      onClick={() => setBlockImpact(null)}
                      size="sm"
                      variant="ghost"
                    >
                      Descartar
                    </Button>
                  </div>
                </>
              ) : (
                <p className="font-medium">
                  Sin citas activas en el rango: el bloqueo no afecta ninguna
                  cita programada.
                </p>
              )}
            </div>
          )}

          <div className="space-y-1">
            {blocks?.map((block) => (
              <div
                className="flex items-center justify-between rounded-sm border bg-muted/20 p-3 text-sm"
                key={block.id}
              >
                <div>
                  <p className="font-medium">
                    {block.practitionerId
                      ? (practitionersData?.practitioners.find(
                          (p) => p.id === block.practitionerId
                        )?.fullName ?? block.practitionerId)
                      : "Toda la sede"}
                  </p>
                  <p className="text-muted-foreground text-xs">
                    {new Date(block.startsAt).toLocaleDateString("es-CO")} –{" "}
                    {new Date(block.endsAt).toLocaleDateString("es-CO")} ·{" "}
                    {block.reason}
                  </p>
                </div>
                <Button
                  aria-label={
                    armedDeleteId === block.id
                      ? "Confirmar eliminación del bloque"
                      : "Eliminar bloque"
                  }
                  disabled={deleteBlockMutation.isPending}
                  onClick={() => {
                    if (armedDeleteId === block.id) {
                      deleteBlockMutation.mutate({ id: block.id });
                      setArmedDeleteId(null);
                      return;
                    }
                    setArmedDeleteId(block.id);
                  }}
                  size="icon"
                  variant={armedDeleteId === block.id ? "destructive" : "ghost"}
                >
                  {armedDeleteId === block.id ? (
                    <CalendarClock size={14} />
                  ) : (
                    <X size={14} />
                  )}
                </Button>
              </div>
            ))}
            {(blocks?.length ?? 0) === 0 && (
              <p className="text-muted-foreground text-sm">
                Sin bloques programados.
              </p>
            )}
          </div>
        </CardContent>
      </Card>

      <Card className="shadow-sm">
        <CardHeader className="pb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex size-8 items-center justify-center rounded-sm bg-amber-100 text-amber-600 shadow-sm">
              <CalendarClock size={16} />
            </div>
            <CardTitle>Tipos de cita</CardTitle>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <Label className="text-[10px]">Nombre</Label>
              <Input
                className="w-56"
                onChange={(e) =>
                  setNewType((t) => ({ ...t, name: e.target.value }))
                }
                placeholder="Ej. Valoración"
                value={newType.name}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-[10px]">Duración (min)</Label>
              <Input
                className="w-24"
                onChange={(e) =>
                  setNewType((t) => ({
                    ...t,
                    defaultDurationMinutes:
                      Number.parseInt(e.target.value, 10) || 30,
                  }))
                }
                type="number"
                value={newType.defaultDurationMinutes}
              />
            </div>
            <Button
              className="shadow-sm"
              disabled={createTypeMutation.isPending || !newType.name}
              onClick={() => createTypeMutation.mutate(newType)}
              size="sm"
            >
              <Plus size={14} />
              <span className="ml-1">Crear tipo</span>
            </Button>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {appointmentTypes?.map((type) => (
              <div
                className="flex items-center justify-between rounded-sm border p-3"
                key={type.id}
              >
                <div>
                  <p className="font-medium text-sm">
                    {type.name}{" "}
                    {!type.active && (
                      <span className="text-muted-foreground">(inactivo)</span>
                    )}
                  </p>
                  <p className="font-mono text-muted-foreground text-xs">
                    {type.defaultDurationMinutes} min
                  </p>
                </div>
                <Button
                  aria-label={
                    type.active ? "Desactivar tipo" : "Activar tipo de cita"
                  }
                  onClick={() =>
                    updateTypeMutation.mutate({
                      active: !type.active,
                      id: type.id,
                    })
                  }
                  size="sm"
                  variant="ghost"
                >
                  {type.active ? "Desactivar" : "Activar"}
                </Button>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
