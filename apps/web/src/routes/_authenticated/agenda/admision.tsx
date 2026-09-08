import { buildDayAlerts } from "@ibt-his-platform/api/scheduling/day-alerts";
import { mergeContiguous } from "@ibt-his-platform/api/scheduling/free-gaps";
import { Button, buttonVariants } from "@ibt-his-platform/ui/components/button";
import { Input } from "@ibt-his-platform/ui/components/input";
import { Label } from "@ibt-his-platform/ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@ibt-his-platform/ui/components/select";
import { Textarea } from "@ibt-his-platform/ui/components/textarea";
import { cn } from "@ibt-his-platform/ui/lib/utils";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowRightLeft,
  BadgeCheck,
  CalendarCheck,
  CalendarDays,
  CalendarPlus,
  CalendarX2,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardList,
  Clock,
  Eye,
  ListChecks,
  LogIn,
  Plus,
  Search,
  Stethoscope,
  UserCheck,
  UserX,
  XCircle,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { PageHeader } from "@/components/page-header";
import { PractitionerSelect } from "@/components/practitioner-select";
import { useMyAccess } from "@/hooks/use-my-access";
import { PERMISSIONS } from "@/lib/permissions";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import { orpc, queryClient } from "@/utils/orpc";
import {
  addDays,
  ageFromBirthDate,
  capitalizeFirst,
  formatDateLong,
  formatTime,
  SelectSiteNotice,
  ServiceUnitSelect,
  SiteSelect,
  toDateInput,
} from "./-components/agenda-shared";
import { AvailabilitySearchDialog } from "./-components/availability-search";
import {
  DayTimeline,
  StatusLegend,
  type TimelineEntry as TimelineBlock,
} from "./-components/day-timeline";
import {
  type BoardCell,
  type BoardColumn,
  BoardStats,
  PractitionerBoard,
} from "./-components/practitioner-board";
import { RescheduleDialog } from "./-components/reschedule-dialog";
import { StartEncounterDialog } from "./-components/start-encounter-dialog";

/**
 * Los filtros viven en la URL, no en el componente.
 *
 * Desde que pulsar un hueco del tablero lleva a agendar, volver atras devolvia
 * la pantalla en blanco: la sede, el dia y la vista se perdian y habia que
 * elegirlo todo otra vez para seguir donde se estaba. Ademas hace que la
 * agenda de un dia concreto se pueda enviar por chat como un enlace.
 */
const agendaSearchSchema = z.object({
  date: z.string().optional(),
  /** Estado de cita encendido desde los indicadores, o «disponible». */
  status: z.string().optional(),
  practitionerId: z.string().optional(),
  serviceUnitId: z.string().optional(),
  siteId: z.string().optional(),
  specialtyCode: z.string().optional(),
  view: z.enum(["dia", "profesionales", "disponibilidad"]).optional(),
});

type AgendaSearch = z.infer<typeof agendaSearchSchema>;

export const Route = createFileRoute("/_authenticated/agenda/admision")({
  beforeLoad: routeAccessBeforeLoad("/agenda/admision"),
  component: AdmissionWorklistPage,
  validateSearch: agendaSearchSchema,
});

const STATUS_CONFIG: Record<
  string,
  { label: string; dot: string; chip: string; row: string }
> = {
  scheduled: {
    label: "Programada",
    dot: "bg-blue-500",
    chip: "border-blue-500/40 bg-blue-500/10 text-blue-700",
    row: "border-l-blue-500 bg-blue-500/5",
  },
  confirmed: {
    label: "Confirmada",
    dot: "bg-emerald-500",
    chip: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700",
    row: "border-l-emerald-500 bg-emerald-500/5",
  },
  arrived: {
    label: "En sala",
    dot: "bg-violet-500",
    chip: "border-violet-500/40 bg-violet-500/10 text-violet-700",
    row: "border-l-violet-500 bg-violet-500/5",
  },
  completed: {
    label: "Atendida",
    dot: "bg-teal-600",
    chip: "border-teal-600/40 bg-teal-600/10 text-teal-700",
    row: "border-l-teal-600 bg-teal-600/5",
  },
  "no-show": {
    label: "No asistió",
    dot: "bg-amber-500",
    chip: "border-amber-500/40 bg-amber-500/10 text-amber-700",
    row: "border-l-amber-500 bg-amber-500/5",
  },
  cancelled: {
    label: "Cancelada",
    dot: "bg-slate-400",
    chip: "border-slate-400/40 bg-slate-400/10 text-slate-600",
    row: "border-l-slate-400 bg-muted/40",
  },
};

/**
 * Las tres formas de mirar el mismo día.
 *
 * «Día» trabaja una cita detrás de otra, que es lo que hace admisión.
 * «Profesionales» gira la agenda para ver la sede entera de un vistazo, y
 * «Disponibilidad» es esa misma rejilla leída al revés: no quién ocupa cada
 * hora, sino dónde cabe alguien.
 */
type BoardView = "dia" | "profesionales" | "disponibilidad";

const VIEW_LABELS: Record<BoardView, string> = {
  dia: "Día",
  disponibilidad: "Disponibilidad",
  profesionales: "Profesionales",
};

/**
 * Las ocho lecturas del día.
 *
 * «Total» no filtra nada —es el día entero— y «Disponibles» no cuenta citas
 * sino cupos: es la pregunta contraria, dónde queda sitio, y por eso su número
 * viene de la parrilla y no de la lista de citas.
 */
/** Primera vez o control: lo que el mockup llama «modalidad». */
const VISIT_TYPE_LABELS: Record<string, string> = {
  "first-visit": "Primera vez",
  "follow-up": "Control",
};

const DAY_TILES: {
  icon: React.ElementType;
  key:
    | "total"
    | "scheduled"
    | "confirmed"
    | "arrived"
    | "completed"
    | "noShow"
    | "cancelled"
    | "available";
  label: string;
  status: string | null;
  tone: keyof typeof TILE_TONES;
}[] = [
  {
    icon: CalendarDays,
    key: "total",
    label: "Total",
    status: null,
    tone: "neutral",
  },
  {
    icon: Clock,
    key: "scheduled",
    label: "Por confirmar",
    status: "scheduled",
    tone: "blue",
  },
  {
    icon: BadgeCheck,
    key: "confirmed",
    label: "Confirmadas",
    status: "confirmed",
    tone: "emerald",
  },
  {
    icon: UserCheck,
    key: "arrived",
    label: "En sala",
    status: "arrived",
    tone: "violet",
  },
  {
    icon: CalendarCheck,
    key: "completed",
    label: "Atendidas",
    status: "completed",
    tone: "teal",
  },
  {
    icon: UserX,
    key: "noShow",
    label: "No asistió",
    status: "no-show",
    tone: "amber",
  },
  {
    icon: XCircle,
    key: "cancelled",
    label: "Canceladas",
    status: "cancelled",
    tone: "neutral",
  },
  {
    icon: CalendarPlus,
    key: "available",
    label: "Disponibles",
    status: "disponible",
    tone: "emerald",
  },
];

interface WorklistRow {
  appointmentId: string;
  /** Cuándo llegó al mostrador: de aquí sale el tiempo de espera. */
  arrivedAt: Date | null;
  durationMinutes: number;
  encounterId: string | null;
  modality: string | null;
  notes: string | null;
  /** La ficha calcula la edad; la base guarda la fecha. */
  patientBirthDate: Date | null;
  patientDocument: string;
  patientId: string;
  patientName: string;
  practitionerId: string | null;
  practitionerName: string | null;
  reason: string;
  scheduledAt: Date;
  serviceUnitId: string | null;
  serviceUnitName: string | null;
  siteName: string | null;
  specialtyName: string | null;
  status: string;
  visitType: string | null;
}

interface FreeSlotRow {
  /** Motivo del bloqueo: «Bloqueado» a secas no le sirve a quien mira. */
  blockReason: string | null;
  bookable: boolean;
  durationMinutes: number;
  id: string;
  practitionerId: string | null;
  practitionerName: string | null;
  serviceUnitName: string | null;
  specialtyName: string | null;
  startAt: Date;
  unavailableReason: string | null;
}

/** Consola operativa de Admisión: agenda del día con el ciclo de vida de cada cita. */
function AdmissionWorklistPage() {
  const { hasPermission } = useMyAccess();
  const canWrite = hasPermission(PERMISSIONS.PATIENTS_WRITE);
  const canOpenEncounter = hasPermission(PERMISSIONS.ENCOUNTERS_WRITE);
  const canReadEncounter = hasPermission(PERMISSIONS.ENCOUNTERS_READ);

  const navigate = useNavigate();
  const search = Route.useSearch();

  const siteId = search.siteId ?? "";
  const practitionerId = search.practitionerId ?? "";
  const specialtyCode = search.specialtyCode ?? "";
  const serviceUnitId = search.serviceUnitId ?? "";
  const view: BoardView = search.view ?? "dia";
  const date = search.date ?? toDateInput(new Date());

  /**
   * Un filtro cambia la URL, y la URL es la que manda.
   *
   * `replace` para que cambiar de sede tres veces no deje tres pasos que
   * deshacer: al volver atras se sale de la agenda, que es lo que se espera.
   */
  const patchSearch = (patch: Partial<AgendaSearch>) => {
    navigate({
      replace: true,
      search: { ...search, ...patch },
      to: "/agenda/admision",
    });
  };

  const setSiteId = (value: string) =>
    patchSearch({ siteId: value || undefined });
  const setPractitionerId = (value: string) =>
    patchSearch({ practitionerId: value || undefined });
  const setSpecialtyCode = (value: string) =>
    patchSearch({ specialtyCode: value || undefined });
  const setServiceUnitId = (value: string) =>
    patchSearch({ serviceUnitId: value || undefined });
  const setView = (value: BoardView) => patchSearch({ view: value });
  const setDate = (value: string) => patchSearch({ date: value });
  /**
   * Filtro por estado, el que enciende una tarjeta de indicadores.
   *
   * `disponible` no es un estado de cita: es la pregunta contraria —dónde
   * queda sitio—, y por eso deja fuera todas las citas y enseña solo huecos.
   */
  const statusFilter = search.status ?? null;
  const setStatusFilter = (value: string | null) =>
    patchSearch({ status: value ?? undefined });

  const [searchOpen, setSearchOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(true);

  const [cancelTarget, setCancelTarget] = useState<WorklistRow | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [noShowTarget, setNoShowTarget] = useState<WorklistRow | null>(null);
  const [rescheduleTarget, setRescheduleTarget] = useState<WorklistRow | null>(
    null
  );
  const [encounterTarget, setEncounterTarget] = useState<WorklistRow | null>(
    null
  );

  const selectedDate = useMemo(() => new Date(`${date}T12:00:00`), [date]);
  const dayStart = useMemo(() => new Date(`${date}T00:00:00`), [date]);

  const { data: specialties } = useQuery(
    orpc.scheduling.listSpecialties.queryOptions({ input: {} })
  );

  const { data, isLoading } = useQuery({
    ...orpc.scheduling.dailyWorklist.queryOptions({
      input: {
        siteId,
        date: selectedDate,
        practitionerId: practitionerId || undefined,
        specialtyCode: specialtyCode || undefined,
      },
    }),
    enabled: Boolean(siteId),
  });

  // Cupos del día: alimentan los huecos "Agendar cita" y los bloqueos.
  const { data: dayData } = useQuery({
    ...orpc.scheduling.dayAvailability.queryOptions({
      input: {
        siteId,
        date: dayStart,
        practitionerId: practitionerId || undefined,
        specialtyCode: specialtyCode || undefined,
      },
    }),
    enabled: Boolean(siteId),
  });

  /*
    La rejilla del día. Solo se pide cuando se está mirando, que no es gratis:
    cruza los cupos de todos los profesionales con las citas del día.
  */
  const { data: boardData, isLoading: boardLoading } = useQuery({
    ...orpc.scheduling.dayBoard.queryOptions({
      input: {
        date: dayStart,
        practitionerId: practitionerId || undefined,
        serviceUnitId: serviceUnitId || undefined,
        siteId,
        specialtyCode: specialtyCode || undefined,
      },
    }),
    enabled: Boolean(siteId) && view !== "dia",
  });

  /**
   * Un hueco del tablero lleva a agendar con todo precargado.
   *
   * No se abre aquí un formulario propio: el de admisión ya comprueba cruces,
   * sugiere primera vez o control y emite el comprobante. Duplicarlo sería
   * tener dos sitios donde arreglar la misma regla.
   */
  const pickSlot = (cell: BoardCell, column: BoardColumn) => {
    navigate({
      search: {
        date,
        practitionerId: column.practitionerId || undefined,
        serviceUnitId: serviceUnitId || undefined,
        siteId,
        slotId: cell.slotId ?? undefined,
        specialtyCode: column.specialtyCode ?? undefined,
      },
      to: "/agenda/agendar",
    });
  };

  /**
   * Un hueco de la agenda lleva al alta con el cupo ya elegido.
   *
   * Es el mismo destino que desde la rejilla: el formulario de admisión ya
   * comprueba cruces, sugiere primera vez o control y emite el comprobante.
   */
  const bookFreeBlock = (entry: TimelineBlock) => {
    const slotId = entry.id.startsWith("slot-")
      ? entry.id.slice("slot-".length)
      : undefined;
    navigate({
      search: {
        date,
        practitionerId: practitionerId || undefined,
        serviceUnitId: serviceUnitId || undefined,
        siteId,
        slotId,
        specialtyCode: specialtyCode || undefined,
      },
      to: "/agenda/agendar",
    });
  };

  const dayStrip = useMemo(
    () => Array.from({ length: 5 }, (_, index) => addDays(dayStart, index - 4)),
    [dayStart]
  );

  const { data: countsData } = useQuery({
    ...orpc.scheduling.appointmentCountsByDay.queryOptions({
      input: {
        siteId,
        fromDate: dayStrip[0] ?? dayStart,
        toDate: addDays(dayStrip.at(-1) ?? dayStart, 1),
        practitionerId: practitionerId || undefined,
        specialtyCode: specialtyCode || undefined,
      },
    }),
    enabled: Boolean(siteId),
  });

  const countByDate = useMemo(
    () =>
      new Map(
        (countsData?.days ?? []).map((day) => [day.date, day.appointments])
      ),
    [countsData]
  );

  const invalidate = () => {
    for (const key of [
      orpc.scheduling.dailyWorklist.key({ type: "query" }),
      orpc.scheduling.dayAvailability.key({ type: "query" }),
      orpc.scheduling.appointmentCountsByDay.key({ type: "query" }),
      orpc.scheduling.searchAvailability.key({ type: "query" }),
      orpc.scheduling.availabilityCalendar.key({ type: "query" }),
      orpc.scheduling.listSlots.key({ type: "query" }),
      orpc.appointments.list.key({ type: "query" }),
    ]) {
      queryClient.invalidateQueries({ queryKey: key });
    }
  };

  const statusMutation = useMutation({
    ...orpc.scheduling.setAppointmentStatus.mutationOptions(),
    onSuccess: (result) => {
      toast.success(
        `Cita actualizada a "${STATUS_CONFIG[result.status]?.label ?? result.status}".`
      );
      setNoShowTarget(null);
      invalidate();
    },
    onError: (error) => {
      toast.error(error.message || "No fue posible actualizar la cita.");
    },
  });

  /**
   * Cierra de una vez las citas del día que pasaron sin que el paciente
   * llegara. Hacerlo a mano se olvida, y entonces la agenda de ayer queda
   * llena de citas «programadas» que nunca ocurrieron.
   */
  const closeNoShowsMutation = useMutation({
    ...orpc.scheduling.closeNoShows.mutationOptions(),
    onError: (error: Error) => {
      toast.error(error.message || "No fue posible cerrar las inasistencias.");
    },
    onSuccess: (result) => {
      toast.success(
        result.marked === 0
          ? "No hay citas para marcar como inasistidas."
          : `${result.marked} cita${result.marked === 1 ? "" : "s"} marcada${result.marked === 1 ? "" : "s"} como inasistencia.`
      );
      queryClient.invalidateQueries({
        queryKey: orpc.scheduling.dailyWorklist.key({ type: "query" }),
      });
    },
  });

  const cancelMutation = useMutation({
    ...orpc.appointments.cancel.mutationOptions(),
    onSuccess: () => {
      toast.success("Cita cancelada y cupo liberado.");
      setCancelTarget(null);
      setCancelReason("");
      invalidate();
    },
    onError: (error) => {
      toast.error(error.message || "No fue posible cancelar la cita.");
    },
  });

  const rows = (data?.appointments ?? []) as WorklistRow[];
  const counts = data?.counts;
  const selected = rows.find((row) => row.appointmentId === selectedId) ?? null;

  /*
    La línea de tiempo del día: citas, huecos y bloqueos, cada uno con su
    duración real. Los tres tienen que estar: sin los huecos no se ve dónde
    cabe alguien, y sin los bloqueos un hueco tapado parece libre.
  */
  const timeline = useMemo<TimelineBlock[]>(() => {
    const blocks: TimelineBlock[] = [];

    const wantsFreeOnly = statusFilter === "disponible";

    if (!wantsFreeOnly) {
      for (const row of rows) {
        if (statusFilter && row.status !== statusFilter) {
          continue;
        }
        blocks.push({
          appointmentStatus: row.status,
          durationMinutes: row.durationMinutes,
          endAt: new Date(
            row.scheduledAt.getTime() + row.durationMinutes * 60_000
          ),
          id: row.appointmentId,
          kind: "appointment",
          note: row.reason,
          practitionerName: row.practitionerName,
          serviceUnitName: row.serviceUnitName,
          specialtyName: row.specialtyName,
          startAt: row.scheduledAt,
          title: row.patientName,
        });
      }
    }

    /*
      Un cupo reservado ya está representado por su cita: pintarlo otra vez
      duplicaría la franja. Los cancelados tampoco entran — el cupo volvió a
      la agenda o se retiró, y en ninguno de los dos casos hay nada que hacer
      con él en la línea de tiempo.
    */
    const openSlots = ((dayData?.slots ?? []) as FreeSlotRow[]).filter(
      (slot) => slot.unavailableReason !== "booked"
    );

    /*
      Los cupos seguidos del mismo profesional se juntan en una franja. Sin
      esto, una parrilla de 07:00 a 20:00 con citas de media hora pintaba 26
      rectángulos idénticos por profesional —150 en una sede de seis— y el
      ruido tapaba justo lo que se busca mirando huecos: dónde hay un rato
      libre y cuánto dura.
    */
    const merge = (rowsToMerge: FreeSlotRow[], kind: "block" | "free") =>
      mergeContiguous(
        rowsToMerge.map((slot) => ({
          endAt: new Date(
            slot.startAt.getTime() + slot.durationMinutes * 60_000
          ),
          groupKey: `${slot.practitionerId ?? "sin-profesional"}|${slot.blockReason ?? ""}`,
          id: slot.id,
          slot,
          startAt: slot.startAt,
        }))
      ).map((gap) => {
        const lead = gap.items[0]?.slot;
        const minutes = Math.round(
          (gap.endAt.getTime() - gap.startAt.getTime()) / 60_000
        );
        return {
          count: gap.items.length,
          durationMinutes: minutes,
          endAt: gap.endAt,
          id: `slot-${gap.leadId}`,
          kind,
          note: lead?.blockReason ?? null,
          practitionerName: lead?.practitionerName ?? null,
          serviceUnitName: lead?.serviceUnitName ?? null,
          specialtyName: lead?.specialtyName ?? null,
          startAt: gap.startAt,
          title: kind === "block" ? "Bloqueado" : "Espacio disponible",
        } satisfies TimelineBlock;
      });

    if (!statusFilter || wantsFreeOnly) {
      blocks.push(
        ...merge(
          openSlots.filter((slot) => slot.unavailableReason !== "blocked"),
          "free"
        )
      );
    }

    /* Un bloqueo no es un estado de cita: se ve salvo que se filtre por uno. */
    if (!statusFilter) {
      blocks.push(
        ...merge(
          openSlots.filter((slot) => slot.unavailableReason === "blocked"),
          "block"
        )
      );
    }

    return blocks;
  }, [rows, dayData, statusFilter]);

  /*
    Lo que hay que mirar hoy. Se calcula de lo que ya está cargado —las citas y
    los cupos del día—: no hace falta otra consulta para decir que alguien
    lleva media hora esperando.
  */
  const alerts = useMemo(
    () =>
      buildDayAlerts(
        rows.map((row) => ({
          arrivedAt: row.arrivedAt,
          practitionerName: row.practitionerName,
          specialtyName: row.specialtyName,
          status: row.status,
        })),
        ((dayData?.slots ?? []) as FreeSlotRow[]).map((slot) => ({
          blockReason: slot.blockReason,
          practitionerName: slot.practitionerName,
          serviceUnitName: slot.serviceUnitName,
          specialtyName: slot.specialtyName,
          unavailableReason: slot.unavailableReason,
        }))
      ),
    [rows, dayData]
  );

  const isToday = date === toDateInput(new Date());

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <PageHeader
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canWrite && (
              <Button
                disabled={!siteId || closeNoShowsMutation.isPending}
                onClick={() => {
                  if (
                    confirm(
                      "Se marcarán como inasistencia las citas de este día que ya pasaron y en las que el paciente nunca llegó. Las que tienen atención abierta no se tocan. ¿Continuar?"
                    )
                  ) {
                    closeNoShowsMutation.mutate({
                      date: dayStart,
                      siteId,
                    });
                  }
                }}
                size="sm"
                title="Marcar inasistencias del día"
                variant="outline"
              >
                <UserX className="mr-1.5" size={14} />
                Cerrar inasistencias
              </Button>
            )}
            <Button
              disabled={!siteId}
              onClick={() => setSearchOpen(true)}
              size="sm"
              type="button"
              variant="outline"
            >
              <Search className="mr-1.5" size={14} />
              Buscar disponibilidad
            </Button>
            <Link
              className={buttonVariants({ size: "sm", variant: "outline" })}
              to="/agenda/bloqueos"
            >
              <CalendarX2 className="mr-1.5" size={14} />
              Bloquear horario
            </Link>
            <Link
              className={buttonVariants({ size: "sm", variant: "outline" })}
              to="/agenda/lista-espera"
            >
              <ListChecks className="mr-1.5" size={14} />
              Lista de espera
            </Link>
            <Link
              className={buttonVariants({ size: "sm" })}
              to="/agenda/agendar"
            >
              <Plus className="mr-1.5" size={14} />
              Nueva cita
            </Link>
          </div>
        }
        breadcrumbs={[
          { label: "Maestro de Agenda" },
          { label: "Admisión" },
          { label: "Agenda del día" },
        ]}
        description="Consulta y gestiona las citas programadas del profesional."
        icon={ClipboardList}
        title="Agenda del día"
      />

      <div className="shrink-0 space-y-3 border-b bg-card px-4 py-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-60 space-y-1">
            <Label
              className="flex items-center gap-2"
              htmlFor="agenda-site-select"
            >
              Sede / complejo clínico
              {/*
                Toda la pantalla —profesionales, especialidades, consultorios,
                cupos y bloqueos— es de una sola sede. Sin decirlo, un número
                bajo se lee como «hoy hay poco trabajo» cuando en realidad se
                está mirando el policlínico y no el hospital.
              */}
              {siteId && (
                <span className="flex items-center gap-1 rounded-sm border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 font-medium text-[10px] text-emerald-700">
                  <span className="size-1.5 rounded-full bg-emerald-500" />
                  Sede activa
                </span>
              )}
            </Label>
            <SiteSelect onChange={setSiteId} value={siteId} />
          </div>
          <div className="w-52 space-y-1">
            <Label htmlFor="agenda-practitioner-select">Profesional</Label>
            <PractitionerSelect
              onChange={setPractitionerId}
              value={practitionerId}
            />
          </div>
          <div className="w-52 space-y-1">
            <Label htmlFor="worklist-specialty">Especialidad (opcional)</Label>
            <Select
              onValueChange={(value) => setSpecialtyCode(String(value))}
              value={specialtyCode}
            >
              <SelectTrigger id="worklist-specialty">
                <SelectValue placeholder="Todas">
                  {(value) =>
                    (specialties ?? []).find((item) => item.code === value)
                      ?.name ?? "Todas"
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {(specialties ?? []).map((item) => (
                  <SelectItem key={item.code} value={item.code}>
                    {item.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="w-52 space-y-1">
            <Label htmlFor="worklist-service-unit">Consultorio</Label>
            <ServiceUnitSelect
              onChange={setServiceUnitId}
              siteId={siteId}
              value={serviceUnitId}
            />
          </div>

          <div className="flex items-center gap-2">
            <Button
              onClick={() => setDate(toDateInput(addDays(dayStart, -1)))}
              size="icon-xs"
              type="button"
              variant="outline"
            >
              <ChevronLeft size={14} />
            </Button>
            <Input
              className="w-36"
              id="worklist-date"
              onChange={(event) => setDate(event.target.value)}
              type="date"
              value={date}
            />
            <Button
              onClick={() => setDate(toDateInput(addDays(dayStart, 1)))}
              size="icon-xs"
              type="button"
              variant="outline"
            >
              <ChevronRight size={14} />
            </Button>
            <Button
              onClick={() => setDate(toDateInput(new Date()))}
              size="sm"
              type="button"
              variant="outline"
            >
              Hoy
            </Button>
            <span className="text-muted-foreground text-xs">
              {capitalizeFirst(formatDateLong(selectedDate))}
            </span>
          </div>

          <div className="ml-auto flex items-center rounded-sm border p-0.5">
            {(["dia", "profesionales", "disponibilidad"] as const).map(
              (option) => (
                <button
                  aria-pressed={view === option}
                  className={cn(
                    "rounded-[3px] px-3 py-1 font-medium text-xs transition-colors",
                    view === option
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                  key={option}
                  onClick={() => setView(option)}
                  type="button"
                >
                  {VIEW_LABELS[option]}
                </button>
              )
            )}
          </div>
        </div>

        {siteId && view !== "dia" && boardData && (
          <BoardStats counts={boardData.counts} />
        )}

        {siteId && view === "dia" && counts && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8">
            {DAY_TILES.map((tile) => (
              <CountTile
                active={statusFilter === tile.status}
                icon={tile.icon}
                key={tile.key}
                label={tile.label}
                onToggle={() =>
                  setStatusFilter(
                    statusFilter === tile.status ? null : tile.status
                  )
                }
                tone={tile.tone}
                value={
                  tile.key === "available"
                    ? (dayData?.bookableCount ?? 0)
                    : counts[tile.key]
                }
              />
            ))}
          </div>
        )}
      </div>

      <div
        className={cn(
          "grid min-h-0 flex-1 gap-3 p-3",
          view === "profesionales"
            ? "grid-cols-1"
            : "lg:grid-cols-[minmax(0,1fr)_320px]"
        )}
      >
        <div className="flex min-h-0 flex-col gap-3">
          {!siteId && (
            <SelectSiteNotice message="Seleccione una sede para ver la agenda del día." />
          )}

          {siteId && view !== "dia" && (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-sm border bg-card">
              <div className="shrink-0 border-b px-4 py-2.5">
                <h2 className="font-semibold text-sm">
                  {view === "profesionales"
                    ? "Disponibilidad del día por profesional"
                    : "Dónde queda hueco hoy"}
                </h2>
                <p className="text-[11px] text-muted-foreground">
                  {view === "profesionales"
                    ? "Todos los profesionales de la sede, hora por hora."
                    : "Pulse un hueco libre para agendar en ese horario."}
                </p>
              </div>
              <PractitionerBoard
                board={boardData}
                canBook={canWrite}
                loading={boardLoading}
                onPickSlot={pickSlot}
                variant={
                  view === "profesionales" ? "occupancy" : "availability"
                }
              />
            </div>
          )}

          {siteId && view === "dia" && (
            <>
              <div className="flex shrink-0 items-center gap-2">
                <Button
                  onClick={() => setDate(toDateInput(addDays(dayStart, -5)))}
                  size="icon-xs"
                  type="button"
                  variant="outline"
                >
                  <ChevronLeft size={14} />
                </Button>
                <div className="grid flex-1 grid-cols-5 gap-2">
                  {dayStrip.map((day) => {
                    const key = toDateInput(day);
                    const total = countByDate.get(key) ?? 0;
                    const active = key === date;
                    return (
                      <button
                        className={cn(
                          "rounded-sm border px-2 py-1.5 text-center transition-colors",
                          active
                            ? "border-primary bg-primary/5"
                            : "border-border hover:border-primary/50"
                        )}
                        key={key}
                        onClick={() => {
                          setDate(key);
                          setSelectedId(null);
                        }}
                        type="button"
                      >
                        <span
                          className={cn(
                            "block font-medium text-xs",
                            active && "text-primary"
                          )}
                        >
                          {capitalizeFirst(
                            day.toLocaleDateString("es-PE", {
                              weekday: "short",
                              day: "numeric",
                              month: "short",
                            })
                          )}
                        </span>
                        <span className="block text-[11px] text-muted-foreground">
                          {total === 1 ? "1 cita" : `${total} citas`}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <Button
                  onClick={() => setDate(toDateInput(addDays(dayStart, 5)))}
                  size="icon-xs"
                  type="button"
                  variant="outline"
                >
                  <ChevronRight size={14} />
                </Button>
              </div>

              {alerts.length > 0 && (
                <ul className="shrink-0 space-y-1">
                  {alerts.map((alert) => (
                    <li
                      className={cn(
                        "flex items-start gap-2 rounded-sm border px-3 py-1.5 text-xs",
                        alert.level === "warning"
                          ? "border-amber-500/40 bg-amber-500/5 text-amber-800"
                          : "border-border bg-muted/40 text-muted-foreground"
                      )}
                      key={alert.id}
                    >
                      <AlertTriangle className="mt-0.5 shrink-0" size={13} />
                      {alert.message}
                    </li>
                  ))}
                </ul>
              )}

              <div className="shrink-0">
                <StatusLegend />
              </div>

              <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-sm border bg-card">
                <div className="flex shrink-0 items-center justify-between gap-3 border-b bg-muted/40 px-4 py-2">
                  <span className="font-medium text-sm">
                    {practitionerId
                      ? (rows.at(0)?.practitionerName ?? "Profesional")
                      : "Todos los profesionales"}
                  </span>
                  {statusFilter && (
                    <Button
                      className="h-6 px-2 text-[11px]"
                      onClick={() => setStatusFilter(null)}
                      size="sm"
                      variant="outline"
                    >
                      <XCircle className="mr-1" size={12} />
                      Quitar filtro
                    </Button>
                  )}
                </div>

                {isLoading && (
                  <p className="p-4 text-muted-foreground text-sm">
                    Cargando...
                  </p>
                )}

                {!isLoading && timeline.length === 0 && (
                  <EmptyDay
                    filtered={statusFilter !== null}
                    onClear={() => setStatusFilter(null)}
                  />
                )}

                {!isLoading && timeline.length > 0 && (
                  <DayTimeline
                    canBook={canWrite}
                    entries={timeline}
                    isToday={isToday}
                    onBookFree={(entry) => bookFreeBlock(entry)}
                    onSelect={(entry) => {
                      setSelectedId(entry.id);
                      setDetailsOpen(true);
                    }}
                    selectedId={selectedId}
                  />
                )}
              </div>
            </>
          )}
        </div>

        {view === "disponibilidad" && (
          <AppliedFilters
            practitionerId={practitionerId}
            serviceUnitId={serviceUnitId}
            specialtyName={
              (specialties ?? []).find((item) => item.code === specialtyCode)
                ?.name ?? null
            }
          />
        )}

        <aside
          className={cn(
            "flex min-h-0 flex-col overflow-hidden rounded-sm border bg-card",
            view !== "dia" && "hidden"
          )}
        >
          <button
            className="flex shrink-0 items-center justify-between border-b px-4 py-3 text-left"
            onClick={() => setDetailsOpen((open) => !open)}
            type="button"
          >
            <span className="font-semibold text-sm">Detalles de la cita</span>
            <ChevronUp
              className={cn(
                "text-muted-foreground transition-transform",
                !detailsOpen && "rotate-180"
              )}
              size={16}
            />
          </button>

          {detailsOpen && (
            <div className="min-h-0 flex-1 overflow-auto">
              {selected ? (
                <AppointmentDetails
                  canOpenEncounter={canOpenEncounter}
                  canReadEncounter={canReadEncounter}
                  canWrite={canWrite}
                  onArrive={() =>
                    statusMutation.mutate({
                      appointmentId: selected.appointmentId,
                      status: "arrived",
                    })
                  }
                  onCancel={() => setCancelTarget(selected)}
                  onComplete={() =>
                    statusMutation.mutate({
                      appointmentId: selected.appointmentId,
                      status: "completed",
                    })
                  }
                  onConfirm={() =>
                    statusMutation.mutate({
                      appointmentId: selected.appointmentId,
                      status: "confirmed",
                    })
                  }
                  onNoShow={() => setNoShowTarget(selected)}
                  onReschedule={() => setRescheduleTarget(selected)}
                  onStartEncounter={() => setEncounterTarget(selected)}
                  pending={statusMutation.isPending}
                  row={selected}
                />
              ) : (
                <p className="p-6 text-center text-muted-foreground text-sm">
                  Seleccione una cita del calendario para ver su detalle y
                  gestionarla.
                </p>
              )}
            </div>
          )}
        </aside>
      </div>

      <AvailabilitySearchDialog
        onOpenChange={setSearchOpen}
        onPick={(slot) => {
          setSearchOpen(false);
          navigate({
            search: {
              date: toDateInput(slot.startAt),
              practitionerId: slot.practitionerId ?? undefined,
              siteId,
              slotId: slot.id,
            },
            to: "/agenda/agendar",
          });
        }}
        open={searchOpen}
        siteId={siteId}
        siteName={rows.at(0)?.siteName ?? "esta sede"}
        startDate={date}
      />

      <ConfirmDialog
        confirmLabel="Cancelar cita"
        description="La cita quedará cancelada y el cupo volverá a estar disponible para otro paciente."
        destructive
        details={
          cancelTarget && (
            <div className="space-y-2">
              <p>
                <span className="text-muted-foreground">Paciente: </span>
                <span className="font-medium">{cancelTarget.patientName}</span>
              </p>
              <p>
                <span className="text-muted-foreground">Cita: </span>
                <span className="font-medium">
                  {formatTime(cancelTarget.scheduledAt)} · {cancelTarget.reason}
                </span>
              </p>
              <div className="space-y-1">
                <Label htmlFor="cancel-reason">Motivo de cancelación *</Label>
                <Textarea
                  id="cancel-reason"
                  onChange={(event) => setCancelReason(event.target.value)}
                  placeholder="Indique el motivo..."
                  rows={2}
                  value={cancelReason}
                />
              </div>
            </div>
          )
        }
        loading={cancelMutation.isPending}
        onConfirm={() => {
          if (cancelTarget && cancelReason.trim()) {
            cancelMutation.mutate({
              id: cancelTarget.appointmentId,
              cancelledReason: cancelReason.trim(),
            });
          } else {
            toast.error("Indique el motivo de cancelación.");
          }
        }}
        onOpenChange={(open) => {
          if (!open) {
            setCancelTarget(null);
            setCancelReason("");
          }
        }}
        open={cancelTarget !== null}
        title="¿Cancelar esta cita?"
      />

      <ConfirmDialog
        confirmLabel="Marcar no asistió"
        description="El cupo se considera consumido: no vuelve a quedar disponible."
        destructive
        details={
          noShowTarget && (
            <p>
              <span className="text-muted-foreground">Paciente: </span>
              <span className="font-medium">{noShowTarget.patientName}</span> ·{" "}
              {formatTime(noShowTarget.scheduledAt)}
            </p>
          )
        }
        loading={statusMutation.isPending}
        onConfirm={() => {
          if (noShowTarget) {
            statusMutation.mutate({
              appointmentId: noShowTarget.appointmentId,
              status: "no-show",
            });
          }
        }}
        onOpenChange={(open) => {
          if (!open) {
            setNoShowTarget(null);
          }
        }}
        open={noShowTarget !== null}
        title="¿Registrar inasistencia?"
      />

      {encounterTarget && (
        <StartEncounterDialog
          appointmentId={encounterTarget.appointmentId}
          defaultServiceUnitId={encounterTarget.serviceUnitId}
          onClose={() => setEncounterTarget(null)}
          onStarted={invalidate}
          patientName={encounterTarget.patientName}
          reason={encounterTarget.reason}
          siteId={siteId}
        />
      )}

      {rescheduleTarget && (
        <RescheduleDialog
          appointmentId={rescheduleTarget.appointmentId}
          currentPractitionerId={rescheduleTarget.practitionerId}
          currentPractitionerName={rescheduleTarget.practitionerName}
          currentScheduledAt={rescheduleTarget.scheduledAt}
          currentServiceUnitName={rescheduleTarget.serviceUnitName}
          onClose={() => setRescheduleTarget(null)}
          onRescheduled={invalidate}
          patientName={rescheduleTarget.patientName}
          siteId={siteId}
        />
      )}
    </div>
  );
}

/** Panel lateral: datos y acciones disponibles según el estado de la cita. */
function AppointmentDetails({
  row,
  canWrite,
  canOpenEncounter,
  canReadEncounter,
  pending,
  onConfirm,
  onArrive,
  onComplete,
  onNoShow,
  onReschedule,
  onCancel,
  onStartEncounter,
}: {
  canOpenEncounter: boolean;
  canReadEncounter: boolean;
  canWrite: boolean;
  onArrive: () => void;
  onCancel: () => void;
  onComplete: () => void;
  onConfirm: () => void;
  onNoShow: () => void;
  onReschedule: () => void;
  onStartEncounter: () => void;
  pending: boolean;
  row: WorklistRow;
}) {
  const status = STATUS_CONFIG[row.status];
  const closed =
    row.status === "cancelled" ||
    row.status === "completed" ||
    row.status === "no-show";

  return (
    <div className="space-y-4 p-4">
      <div className="flex items-start justify-between gap-2">
        <h3 className="font-semibold text-base leading-tight">
          {row.patientName}
        </h3>
        <span
          className={cn(
            "shrink-0 rounded-sm border px-2 py-0.5 text-xs",
            status?.chip ?? "border-border bg-muted text-muted-foreground"
          )}
        >
          {status?.label ?? row.status}
        </span>
      </div>

      <dl className="space-y-2 text-xs">
        <DetailRow label="Documento" value={row.patientDocument} />
        <DetailRow
          label="Edad"
          value={
            row.patientBirthDate
              ? `${ageFromBirthDate(row.patientBirthDate)} años`
              : "Sin fecha de nacimiento"
          }
        />
        <DetailRow label="Fecha" value={formatDateLong(row.scheduledAt)} />
        <DetailRow
          label="Hora"
          value={`${formatTime(row.scheduledAt)} – ${formatTime(
            new Date(row.scheduledAt.getTime() + row.durationMinutes * 60_000)
          )} (${row.durationMinutes} min)`}
        />
        <DetailRow
          label="Especialidad"
          value={row.specialtyName ?? "Sin especialidad"}
        />
        <DetailRow
          label="Atención"
          value={[
            row.modality === "teleconsulta" ? "Teleconsulta" : "Presencial",
            VISIT_TYPE_LABELS[row.visitType ?? ""] ?? null,
          ]
            .filter(Boolean)
            .join(" · ")}
        />
        <DetailRow
          label="Profesional"
          value={row.practitionerName ?? "Sin asignar"}
        />
        <DetailRow label="Sede" value={row.siteName ?? "—"} />
        <DetailRow
          label="Consultorio"
          value={row.serviceUnitName ?? "Sin consultorio"}
        />
        <DetailRow label="Motivo" value={row.reason} />
        {row.notes && <DetailRow label="Notas" value={row.notes} />}
      </dl>

      <div className="space-y-2 border-t pt-3">
        <p className="font-semibold text-muted-foreground text-xs uppercase tracking-wide">
          Acciones
        </p>

        <Link
          className={buttonVariants({
            variant: "outline",
            className: "w-full justify-start",
          })}
          params={{ patientId: row.patientId }}
          to="/patients/$patientId"
        >
          <Eye className="mr-2" size={14} />
          Ver ficha
        </Link>

        {row.encounterId && canReadEncounter && (
          <Link
            className={buttonVariants({
              variant: "outline",
              className: "w-full justify-start",
            })}
            params={{ encounterId: row.encounterId }}
            search={{ tab: undefined }}
            to="/encounters/$encounterId"
          >
            <Stethoscope className="mr-2" size={14} />
            Ver atención
          </Link>
        )}
        {!(row.encounterId || closed) && canOpenEncounter && (
          <Button
            className="w-full justify-start"
            onClick={onStartEncounter}
            type="button"
          >
            <Stethoscope className="mr-2" size={14} />
            Iniciar atención
          </Button>
        )}

        {row.status === "scheduled" && (
          <Button
            className="w-full justify-start"
            disabled={!canWrite || pending}
            onClick={onConfirm}
            type="button"
            variant="outline"
          >
            <BadgeCheck className="mr-2" size={14} />
            Confirmar cita
          </Button>
        )}

        {(row.status === "scheduled" || row.status === "confirmed") && (
          <Button
            className="w-full justify-start"
            disabled={!canWrite || pending}
            onClick={onArrive}
            type="button"
            variant="outline"
          >
            <LogIn className="mr-2" size={14} />
            Registrar llegada
          </Button>
        )}

        {row.status === "arrived" && (
          <Button
            className="w-full justify-start"
            disabled={!canWrite || pending}
            onClick={onComplete}
            type="button"
            variant="outline"
          >
            <CalendarCheck className="mr-2" size={14} />
            Marcar atendida
          </Button>
        )}

        {!closed && (
          <>
            <Button
              className="w-full justify-start"
              disabled={!canWrite}
              onClick={onReschedule}
              type="button"
              variant="outline"
            >
              <ArrowRightLeft className="mr-2" size={14} />
              Reprogramar
            </Button>
            {/* `arrived` solo transiciona a `completed`: el backend rechaza no-show. */}
            {(row.status === "scheduled" || row.status === "confirmed") && (
              <Button
                className="w-full justify-start"
                disabled={!canWrite}
                onClick={onNoShow}
                type="button"
                variant="outline"
              >
                <UserX className="mr-2" size={14} />
                Marcar no asistió
              </Button>
            )}
            <Button
              className="w-full justify-start text-red-600 hover:text-red-700"
              disabled={!canWrite}
              onClick={onCancel}
              type="button"
              variant="outline"
            >
              <XCircle className="mr-2" size={14} />
              Cancelar cita
            </Button>
          </>
        )}

        {closed && (
          <p className="rounded-sm border border-dashed p-3 text-center text-muted-foreground text-xs">
            La cita está {status?.label.toLowerCase()}; no admite más cambios.
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * El día sin nada que enseñar.
 *
 * Un día vacío y un día escondido por un filtro se ven igual, y el segundo
 * hace perder el tiempo buscando una agenda que sí está publicada. Por eso el
 * texto distingue los dos casos y ofrece la salida de cada uno.
 */
function EmptyDay({
  filtered,
  onClear,
}: {
  filtered: boolean;
  onClear: () => void;
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-10 text-center">
      <CalendarDays className="text-muted-foreground/50" size={32} />
      <div>
        <p className="font-medium text-sm">
          {filtered
            ? "Ningún registro coincide con el filtro"
            : "No hay agenda ni citas para este día"}
        </p>
        <p className="mt-1 text-muted-foreground text-xs">
          {filtered
            ? "Quite el filtro para ver el resto de la agenda del día."
            : "Publique una parrilla en Disponibilidad o elija otra fecha."}
        </p>
      </div>
      {filtered ? (
        <Button onClick={onClear} size="sm" variant="outline">
          Quitar filtro
        </Button>
      ) : (
        <Link
          className={buttonVariants({ size: "sm", variant: "outline" })}
          to="/agenda/disponibilidad"
        >
          Ir a Disponibilidad
        </Link>
      )}
    </div>
  );
}

/**
 * Qué se está mirando ahora mismo.
 *
 * La rejilla de disponibilidad esconde lo que los filtros dejan fuera, y sin
 * decirlo un día entero puede parecer vacío cuando en realidad hay un filtro
 * puesto de la consulta anterior.
 */
function AppliedFilters({
  practitionerId,
  serviceUnitId,
  specialtyName,
}: {
  practitionerId: string;
  serviceUnitId: string;
  specialtyName: string | null;
}) {
  const rows = [
    { label: "Especialidad", value: specialtyName ?? "Todas" },
    {
      label: "Profesional",
      value: practitionerId ? "Uno seleccionado" : "Todos",
    },
    {
      label: "Consultorio",
      value: serviceUnitId ? "Uno seleccionado" : "Todos",
    },
  ];

  return (
    <aside className="flex min-h-0 flex-col overflow-hidden rounded-sm border bg-card">
      <div className="border-b px-4 py-3">
        <h2 className="font-semibold text-sm">Filtros aplicados</h2>
      </div>
      <dl className="space-y-2 p-4">
        {rows.map((row) => (
          <div className="flex items-baseline gap-2" key={row.label}>
            <dt className="w-28 shrink-0 text-muted-foreground text-xs">
              {row.label}
            </dt>
            <dd className="min-w-0 flex-1 text-sm">{row.value}</dd>
          </div>
        ))}
      </dl>
      <p className="px-4 pb-4 text-[11px] text-muted-foreground">
        Cambie los filtros arriba para ampliar o acotar lo que se ve en la
        rejilla.
      </p>
    </aside>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right font-medium">{value}</dd>
    </div>
  );
}

const TILE_TONES: Record<string, string> = {
  neutral: "bg-muted text-foreground",
  blue: "bg-blue-500/10 text-blue-600",
  emerald: "bg-emerald-500/10 text-emerald-600",
  violet: "bg-violet-500/10 text-violet-600",
  teal: "bg-teal-600/10 text-teal-600",
  amber: "bg-amber-500/10 text-amber-600",
};

/**
 * Un indicador que además filtra.
 *
 * Los números decían cuántos había pero no llevaban a ninguna parte: para ver
 * los tres pacientes en sala había que buscarlos a ojo en la agenda entera.
 * Pulsar la tarjeta deja en la agenda exactamente lo que la tarjeta cuenta, y
 * volver a pulsarla lo deshace.
 */
function CountTile({
  active,
  label,
  value,
  icon: Icon,
  onToggle,
  tone,
}: {
  active: boolean;
  icon: React.ElementType;
  label: string;
  onToggle: () => void;
  tone: keyof typeof TILE_TONES;
  value: number;
}) {
  return (
    <button
      aria-pressed={active}
      className={cn(
        "flex items-center gap-2.5 rounded-sm border bg-card px-3 py-2 text-left transition-colors hover:border-primary/60",
        active && "border-primary bg-primary/5 ring-1 ring-primary"
      )}
      onClick={onToggle}
      type="button"
    >
      <span
        className={cn(
          "flex size-8 shrink-0 items-center justify-center rounded-sm",
          TILE_TONES[tone]
        )}
      >
        <Icon size={16} />
      </span>
      <span className="min-w-0">
        <span className="block font-semibold text-lg leading-tight">
          {value}
        </span>
        <span className="block truncate text-[11px] text-muted-foreground">
          {label}
        </span>
      </span>
    </button>
  );
}
