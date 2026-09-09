import { Badge } from "@ibt-his-platform/ui/components/badge";
import { Button, buttonVariants } from "@ibt-his-platform/ui/components/button";
import { cn } from "@ibt-his-platform/ui/lib/utils";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  Clock,
  FileText,
  Stethoscope,
  UserCheck,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import { PageHeader } from "@/components/page-header";
import { useMyAccess } from "@/hooks/use-my-access";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";

import { orpc, queryClient } from "@/utils/orpc";

/**
 * Mi jornada — la pantalla del clínico.
 *
 * No es la agenda del día con menos botones. La agenda del día es de
 * **Admisión**: gestiona la oferta de toda la sede, por eso filtra por
 * profesional, especialidad y consultorio. Esta contesta otra pregunta —**«¿a
 * quién me toca atender ahora?»**— y por eso no tiene ni uno de esos filtros.
 *
 * Lo que decide qué se ve **no es un filtro sino el vínculo** usuario→
 * profesional, y lo impone el servidor (`scheduling.view_any_agenda`): esta
 * pantalla no pide una agenda ajena porque no puede, no porque no ofrezca el
 * botón.
 *
 * Tampoco hay selector de sede cuando solo hay una. Elegir entre una sola
 * opción no es elegir: es un paso de más antes de ver a tus pacientes.
 *
 * Ver `docs/arquitectura-de-roles.md`.
 */

const searchSchema = z.object({
  date: z.string().optional(),
  siteId: z.string().optional(),
});

export const Route = createFileRoute("/_authenticated/mi-jornada")({
  beforeLoad: routeAccessBeforeLoad("/mi-jornada"),
  component: MyDayPage,
  validateSearch: searchSchema,
});

interface WorklistRow {
  appointmentId: string;
  arrivedAt: Date | string | null;
  encounterId: string | null;
  modality: string | null;
  patientBirthDate: Date | string | null;
  patientDocument: string;
  patientId: string;
  patientName: string;
  reason: string;
  scheduledAt: Date | string;
  serviceUnitId: string | null;
  serviceUnitName: string | null;
  specialtyName: string | null;
  status: string;
  visitType: string | null;
}

/** Orden de atención, no orden alfabético: primero quien ya está esperando. */
const STATUS_RANK: Record<string, number> = {
  arrived: 0,
  confirmed: 1,
  scheduled: 2,
  completed: 3,
  "no-show": 4,
  cancelled: 5,
};

const STATUS_STYLE: Record<string, { className: string; label: string }> = {
  arrived: {
    className: "border-blue-500/40 bg-blue-500/10 text-blue-700",
    label: "En sala",
  },
  cancelled: {
    className: "border-border bg-muted text-muted-foreground",
    label: "Cancelada",
  },
  completed: {
    className: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700",
    label: "Atendida",
  },
  confirmed: {
    className: "border-teal-500/40 bg-teal-500/10 text-teal-700",
    label: "Confirmada",
  },
  "no-show": {
    className: "border-amber-500/40 bg-amber-500/10 text-amber-700",
    label: "No asistió",
  },
  scheduled: {
    className: "border-border bg-background text-muted-foreground",
    label: "Programada",
  },
};

function localDay(value: Date): string {
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${value.getFullYear()}-${month}-${day}`;
}

function clockOf(value: Date | string): string {
  return new Date(value).toLocaleTimeString("es-PE", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function ageOf(birthDate: Date | string | null): string {
  if (!birthDate) {
    return "";
  }
  const born = new Date(birthDate);
  const now = new Date();
  let age = now.getFullYear() - born.getFullYear();
  const monthDiff = now.getMonth() - born.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && now.getDate() < born.getDate())) {
    age -= 1;
  }
  return `${age} a`;
}

/** Cuánto lleva esperando quien ya llegó. Es el dato que ordena la sala. */
function waitedMinutes(arrivedAt: Date | string | null): number | null {
  if (!arrivedAt) {
    return null;
  }
  return Math.max(
    0,
    Math.floor((Date.now() - new Date(arrivedAt).getTime()) / 60_000)
  );
}

function StatusBadge({ status }: { status: string }) {
  const style = STATUS_STYLE[status] ?? STATUS_STYLE.scheduled;
  return (
    <Badge className={cn("rounded-sm border font-normal", style?.className)}>
      {style?.label ?? status}
    </Badge>
  );
}

function Tile({
  hint,
  icon: Icon,
  label,
  tone,
  value,
}: {
  hint?: string;
  icon: React.ElementType;
  label: string;
  tone?: "attention" | "done" | "neutral";
  value: number | string;
}) {
  return (
    <div
      className={cn(
        "rounded-sm border px-3 py-2.5",
        tone === "attention" && "border-blue-500/40 bg-blue-500/5",
        tone === "done" && "border-emerald-500/40 bg-emerald-500/5",
        (tone === "neutral" || !tone) && "border-border bg-card"
      )}
    >
      <div className="flex items-center gap-2 text-muted-foreground text-xs">
        <Icon size={14} />
        {label}
      </div>
      <p className="mt-1 font-semibold text-2xl leading-none">{value}</p>
      {hint && <p className="mt-1 text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

/**
 * A quién le toca ahora.
 *
 * Se destaca uno solo a propósito. Una lista de dieciocho pacientes no dice por
 * dónde empezar, y quien la mira entre paciente y paciente no tiene tiempo de
 * decidirlo.
 */
function NextPatientCard({
  onStart,
  row,
  starting,
}: {
  onStart: () => void;
  row: WorklistRow;
  starting: boolean;
}) {
  const waited = waitedMinutes(row.arrivedAt);
  const inCare = Boolean(row.encounterId) && row.status !== "completed";

  return (
    <div className="rounded-sm border border-blue-500/40 bg-blue-500/5 p-4">
      <div className="flex items-center gap-2">
        <Badge className="rounded-sm border border-blue-500/40 bg-blue-500/10 font-normal text-blue-700">
          {inCare ? "En atención" : "Siguiente"}
        </Badge>
        {waited !== null && (
          <span
            className={cn(
              "flex items-center gap-1 text-xs",
              waited >= 20
                ? "font-medium text-amber-700"
                : "text-muted-foreground"
            )}
          >
            <Clock size={12} />
            espera {waited} min
          </span>
        )}
      </div>

      <p className="mt-2 font-semibold text-lg leading-tight">
        {row.patientName}
      </p>
      <p className="text-muted-foreground text-sm">
        {row.patientDocument}
        {ageOf(row.patientBirthDate) && ` · ${ageOf(row.patientBirthDate)}`}
        {row.specialtyName && ` · ${row.specialtyName}`}
      </p>
      <p className="mt-2 text-sm">{row.reason}</p>
      <p className="mt-0.5 text-muted-foreground text-xs">
        {clockOf(row.scheduledAt)}
        {row.serviceUnitName && ` · ${row.serviceUnitName}`}
        {row.visitType && ` · ${row.visitType}`}
      </p>

      <div className="mt-3 flex flex-wrap gap-2">
        {row.encounterId ? (
          <Link
            className={cn(buttonVariants({ size: "sm" }))}
            params={{ encounterId: row.encounterId }}
            search={{ tab: undefined }}
            to="/encounters/$encounterId"
          >
            <Stethoscope className="mr-1.5" size={14} />
            Continuar atención
          </Link>
        ) : (
          /*
            Se abre la atención desde aquí, sin pasar por la consola de
            Admisión. Mandar al médico a la pantalla de otro oficio para hacer
            lo suyo es justo lo que este trabajo viene a deshacer.
          */
          <Button
            disabled={starting || !row.serviceUnitId}
            onClick={onStart}
            size="sm"
            type="button"
          >
            <Stethoscope className="mr-1.5" size={14} />
            {starting ? "Abriendo…" : "Iniciar atención"}
          </Button>
        )}
        <Link
          className={cn(buttonVariants({ size: "sm", variant: "outline" }))}
          params={{ patientId: row.patientId }}
          to="/patients/$patientId"
        >
          <FileText className="mr-1.5" size={14} />
          Historia clínica
        </Link>
      </div>
    </div>
  );
}

function WorklistTable({ rows }: { rows: WorklistRow[] }) {
  if (rows.length === 0) {
    return (
      <p className="px-3 py-10 text-center text-muted-foreground text-sm">
        No hay pacientes citados en su agenda para este día.
      </p>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-left text-muted-foreground text-xs">
            <th className="px-3 py-2 font-medium">Hora</th>
            <th className="px-3 py-2 font-medium">Paciente</th>
            <th className="px-3 py-2 font-medium">Motivo</th>
            <th className="px-3 py-2 font-medium">Estado</th>
            <th className="px-3 py-2 font-medium">Espera</th>
            <th className="px-3 py-2 text-right font-medium">Acción</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const waited = waitedMinutes(row.arrivedAt);
            const closed =
              row.status === "completed" ||
              row.status === "cancelled" ||
              row.status === "no-show";
            return (
              <tr
                className={cn("border-b last:border-0", closed && "opacity-60")}
                key={row.appointmentId}
              >
                <td className="whitespace-nowrap px-3 py-2 font-medium">
                  {clockOf(row.scheduledAt)}
                </td>
                <td className="px-3 py-2">
                  <Link
                    className="font-medium hover:underline"
                    params={{ patientId: row.patientId }}
                    to="/patients/$patientId"
                  >
                    {row.patientName}
                  </Link>
                  <span className="block text-muted-foreground text-xs">
                    {row.patientDocument}
                    {ageOf(row.patientBirthDate) &&
                      ` · ${ageOf(row.patientBirthDate)}`}
                  </span>
                </td>
                <td className="px-3 py-2 text-muted-foreground">
                  {row.reason}
                </td>
                <td className="px-3 py-2">
                  <StatusBadge status={row.status} />
                </td>
                <td className="px-3 py-2 text-muted-foreground text-xs">
                  {waited === null ? (
                    "—"
                  ) : (
                    <span
                      className={cn(
                        waited >= 20 && "font-medium text-amber-700"
                      )}
                    >
                      {waited} min
                    </span>
                  )}
                </td>
                <td className="px-3 py-2 text-right">
                  {row.encounterId ? (
                    <Link
                      className={cn(
                        buttonVariants({ size: "sm", variant: "outline" }),
                        "h-7"
                      )}
                      params={{ encounterId: row.encounterId }}
                      search={{ tab: undefined }}
                      to="/encounters/$encounterId"
                    >
                      Ver atención
                      <ArrowRight className="ml-1" size={12} />
                    </Link>
                  ) : (
                    <span className="text-muted-foreground text-xs">—</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function MyDayPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const goTo = useNavigate();
  const { organizationWideSites, practitionerId, siteIds } = useMyAccess();

  const date = search.date ?? localDay(new Date());

  /*
    La sede sale del usuario, no de un desplegable. Solo cuando de verdad
    trabaja en más de una hay algo que elegir: si no, el selector obliga a
    contestar una pregunta que solo tiene una respuesta.
  */
  const { data: sites } = useQuery({
    ...orpc.facilities.listSites.queryOptions({
      input: { limit: 25, offset: 0 },
    }),
    enabled: organizationWideSites || siteIds.length > 1,
  });

  const siteOptions = (sites?.sites ?? []).filter(
    (site) => organizationWideSites || siteIds.includes(site.id)
  );
  const siteId = search.siteId ?? siteIds[0] ?? siteOptions[0]?.id ?? "";
  const mustChooseSite = siteOptions.length > 1;

  const { data, isLoading } = useQuery({
    ...orpc.scheduling.dailyWorklist.queryOptions({
      input: { date, siteId },
    }),
    enabled: Boolean(siteId),
  });

  const startEncounter = useMutation({
    ...orpc.scheduling.startEncounter.mutationOptions(),
    onError: (error) => {
      toast.error(error.message || "No fue posible abrir la atención.");
    },
    onSuccess: (result) => {
      queryClient.invalidateQueries({
        queryKey: orpc.scheduling.dailyWorklist.key({ type: "query" }),
      });
      goTo({
        params: { encounterId: result.encounterId },
        search: { tab: undefined },
        to: "/encounters/$encounterId",
      });
    },
  });

  if (!practitionerId) {
    return (
      <div className="space-y-4 p-4">
        <PageHeader
          description="Los pacientes que le toca atender hoy."
          icon={Stethoscope}
          title="Mi jornada"
        />
        <div className="rounded-sm border border-amber-500/40 bg-amber-500/5 p-4 text-sm">
          <p className="flex items-center gap-2 font-medium text-amber-700">
            <AlertTriangle size={15} />
            Esta cuenta no está vinculada a ningún profesional.
          </p>
          <p className="mt-1 text-muted-foreground">
            Sin ese vínculo el sistema no sabe de quién es esta agenda, así que
            no puede mostrar ninguna. Lo resuelve Administración enlazando la
            cuenta con su ficha de profesional.
          </p>
        </div>
      </div>
    );
  }

  const rows = ((data?.appointments ?? []) as WorklistRow[])
    .slice()
    .sort((a, b) => {
      const rank = (STATUS_RANK[a.status] ?? 9) - (STATUS_RANK[b.status] ?? 9);
      if (rank !== 0) {
        return rank;
      }
      return (
        new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime()
      );
    });

  const counts = data?.counts ?? {
    arrived: 0,
    cancelled: 0,
    completed: 0,
    confirmed: 0,
    noShow: 0,
    scheduled: 0,
    total: 0,
  };
  const pending = counts.scheduled + counts.confirmed;
  const next = rows.find(
    (row) => row.status === "arrived" || row.status === "confirmed"
  );

  return (
    <div className="space-y-4 p-4">
      <PageHeader
        description="Los pacientes citados en su agenda. Solo la suya."
        icon={Stethoscope}
        title="Mi jornada"
      />

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <CalendarDays className="text-muted-foreground" size={15} />
          <input
            aria-label="Día de la jornada"
            className="h-8 rounded-sm border bg-background px-2 text-sm"
            onChange={(event) =>
              navigate({
                search: (prev) => ({ ...prev, date: event.target.value }),
              })
            }
            type="date"
            value={date}
          />
        </div>
        <Button
          className="h-8"
          onClick={() =>
            navigate({ search: (prev) => ({ ...prev, date: undefined }) })
          }
          size="sm"
          type="button"
          variant="outline"
        >
          Hoy
        </Button>

        {/*
          Solo cuando hay más de una sede de verdad. Un selector con una única
          opción no ofrece una decisión, solo un clic.
        */}
        {mustChooseSite && (
          <select
            aria-label="Sede"
            className="h-8 rounded-sm border bg-background px-2 text-sm"
            onChange={(event) =>
              navigate({
                search: (prev) => ({ ...prev, siteId: event.target.value }),
              })
            }
            value={siteId}
          >
            {siteOptions.map((site) => (
              <option key={site.id} value={site.id}>
                {site.name}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tile
          hint="en su agenda"
          icon={Users}
          label="Citados hoy"
          value={counts.total}
        />
        <Tile
          hint={counts.arrived > 0 ? "esperando ahora" : "nadie esperando"}
          icon={UserCheck}
          label="En sala"
          tone={counts.arrived > 0 ? "attention" : "neutral"}
          value={counts.arrived}
        />
        <Tile
          hint="por atender"
          icon={ClipboardList}
          label="Pendientes"
          value={pending}
        />
        <Tile
          hint={
            counts.noShow > 0 ? `${counts.noShow} no asistió` : "sin ausencias"
          }
          icon={CheckCircle2}
          label="Atendidos"
          tone={counts.completed > 0 ? "done" : "neutral"}
          value={counts.completed}
        />
      </div>

      {next && (
        <NextPatientCard
          onStart={() =>
            startEncounter.mutate({
              appointmentId: next.appointmentId,
              /* Consulta ambulatoria: la clase la exige el punto único de
                 creación y no admite valores inventados. */
              encounterClass: "AMB",
              serviceUnitId: next.serviceUnitId ?? "",
            })
          }
          row={next}
          starting={startEncounter.isPending}
        />
      )}

      <div className="rounded-sm border bg-card">
        <div className="border-b px-3 py-2">
          <h2 className="font-semibold text-sm">Pacientes del día</h2>
          <p className="text-muted-foreground text-xs">
            Ordenados por a quién le toca antes, no por hora: quien ya está en
            sala va primero.
          </p>
        </div>
        {isLoading ? (
          <p className="px-3 py-10 text-center text-muted-foreground text-sm">
            Cargando su jornada…
          </p>
        ) : (
          <WorklistTable rows={rows} />
        )}
      </div>
    </div>
  );
}
