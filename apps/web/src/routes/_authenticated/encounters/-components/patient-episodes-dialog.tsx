import { Badge } from "@ibt-his-platform/ui/components/badge";
import { Button } from "@ibt-his-platform/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@ibt-his-platform/ui/components/dialog";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { ClinicalCode } from "@/components/clinical-code";
import { EncounterStatusBadge } from "@/components/encounter-status-badge";
import { encounterClassLabel } from "@/lib/clinical-labels";
import { orpc } from "@/utils/orpc";

function formatMoment(value: Date | string): string {
  return new Date(value).toLocaleString("es-PE", {
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    month: "short",
    year: "numeric",
  });
}

/**
 * Los demás episodios del paciente, sin salir de Atenciones.
 *
 * El enlace «ver historia clínica completa» llevaba al módulo de Pacientes, y
 * desde allí el camino de vuelta era la lista de pacientes: quien estaba
 * atendiendo perdía el hilo de la atención que tenía abierta. La historia que
 * necesita el clínico en ese momento es «qué más le ha pasado a esta persona»,
 * y cada respuesta es otra atención — así que se resuelve aquí y cada fila lleva
 * a un episodio, no fuera del módulo.
 */
export function PatientEpisodesDialog({
  currentEncounterId,
  onOpenChange,
  open,
  patientId,
}: {
  currentEncounterId: string;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  patientId: string;
}) {
  const navigate = useNavigate();

  const { data, error, isLoading } = useQuery({
    ...orpc.encounters.list.queryOptions({
      input: { limit: 50, offset: 0, patientId, sortDirection: "desc" },
    }),
    enabled: open && Boolean(patientId),
  });

  const episodes = (data?.encounters ?? []).filter(
    (episode) => episode.id !== currentEncounterId
  );

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-h-[85vh] max-w-3xl overflow-y-auto">
        <DialogTitle>Otras atenciones de este paciente</DialogTitle>

        {isLoading ? (
          <p className="text-muted-foreground text-sm">Cargando…</p>
        ) : null}

        {error ? (
          <div className="rounded-sm border border-amber-300 bg-amber-50/80 px-3 py-2 text-amber-950 text-sm dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
            <p className="font-medium">No se pudieron leer las atenciones.</p>
            <p className="mt-1 text-xs">
              Puede que su cuenta no alcance a todas las sedes de este paciente.
              Un vacío aquí no significaría que no tenga más atenciones.
            </p>
          </div>
        ) : null}

        {!(isLoading || error) && episodes.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            Esta es la única atención registrada de este paciente.
          </p>
        ) : null}

        <ul className="divide-y">
          {episodes.map((episode) => (
            <li
              className="flex flex-wrap items-center justify-between gap-3 py-3"
              key={episode.id}
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-sm">
                    {episode.reasonForVisit}
                  </span>
                  {episode.encounterClass &&
                  episode.encounterClass !== "AMB" ? (
                    <Badge className="border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-300">
                      <ClinicalCode
                        value={encounterClassLabel(episode.encounterClass)}
                      />
                    </Badge>
                  ) : null}
                  <EncounterStatusBadge status={episode.status} />
                </div>
                <p className="mt-0.5 text-muted-foreground text-xs">
                  {formatMoment(episode.startedAt)}
                  {episode.siteName ? ` · ${episode.siteName}` : ""}
                  {episode.practitionerName
                    ? ` · ${episode.practitionerName}`
                    : ""}
                </p>
              </div>

              <Button
                onClick={() => {
                  onOpenChange(false);
                  navigate({
                    params: { encounterId: episode.id },
                    search: { tab: undefined },
                    to: "/encounters/$encounterId",
                  });
                }}
                size="sm"
                variant="outline"
              >
                Abrir
                <ArrowRight size={13} />
              </Button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
