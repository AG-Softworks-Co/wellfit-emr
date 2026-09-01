import { Button } from "@ibt-his-platform/ui/components/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@ibt-his-platform/ui/components/dialog";
import { cn } from "@ibt-his-platform/ui/lib/utils";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, Info, Loader2, Phone, XCircle } from "lucide-react";
import { toast } from "sonner";

import { orpc, queryClient } from "@/utils/orpc";

export interface SlotRelease {
  action: "republish" | "retire";
  message: string;
  minutesUntilSlot: number;
  reason: string;
  slotId: string | null;
}

function ReleaseNotice({ release }: { release: SlotRelease }) {
  const republished = release.action === "republish";
  const Icon = republished ? CheckCircle2 : XCircle;

  return (
    <p
      className={cn(
        "flex items-start gap-2 rounded-md px-3 py-2 text-xs leading-snug",
        republished
          ? "bg-emerald-500/10 text-emerald-800 dark:text-emerald-300"
          : "bg-amber-500/10 text-amber-800 dark:text-amber-300"
      )}
    >
      <Icon aria-hidden="true" className="mt-0.5 shrink-0" size={14} />
      {release.message}
    </p>
  );
}

/**
 * Qué hacer con el cupo que acaba de quedar libre.
 *
 * Cancelar dejaba el hueco y ahí terminaba todo: si la política lo retiraba por
 * cercanía, nadie se enteraba de que había una consulta aprovechable. Este
 * diálogo aparece justo después de cancelar y dice a quién de la lista de
 * espera se le puede ofrecer, en el orden en que hay que llamar — primero la
 * prioridad clínica, después quien lleva más tiempo esperando.
 *
 * El cupo retirado sigue sin publicarse: ofrecerlo por teléfono a alguien que
 * ya dijo que puede venir es distinto de anunciarlo al público.
 */
export function SlotOfferDialog({
  onClose,
  onScheduled,
  release,
}: {
  onClose: () => void;
  onScheduled?: () => void;
  release: SlotRelease | null;
}) {
  const slotId = release?.slotId ?? null;

  const candidatesQuery = useQuery({
    ...orpc.waitlist.candidatesForSlot.queryOptions({
      input: { slotId: slotId ?? "" },
    }),
    enabled: Boolean(slotId),
  });

  const bookMutation = useMutation({
    ...orpc.waitlist.bookFromWaitlist.mutationOptions(),
    onError: (error: Error) => {
      toast.error(error.message || "No fue posible agendar al paciente.");
    },
    onSuccess: (result) => {
      toast.success(
        `Paciente agendado. Llevaba ${result.waitedDays} día${result.waitedDays === 1 ? "" : "s"} esperando.`
      );
      queryClient.invalidateQueries({
        queryKey: orpc.waitlist.list.key({ type: "query" }),
      });
      onScheduled?.();
      onClose();
    },
  });

  const candidates = candidatesQuery.data?.candidates ?? [];

  return (
    <Dialog onOpenChange={(open) => !open && onClose()} open={Boolean(release)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Cita cancelada</DialogTitle>
          <DialogDescription>
            Qué pasó con el cupo y a quién se le puede ofrecer.
          </DialogDescription>
        </DialogHeader>

        {release && <ReleaseNotice release={release} />}

        {slotId && (
          <div className="space-y-2">
            <p className="font-medium text-sm">Lista de espera</p>

            {candidatesQuery.isLoading && (
              <p className="flex items-center gap-2 text-muted-foreground text-xs">
                <Loader2 className="animate-spin" size={13} />
                Buscando a quién le sirve este cupo…
              </p>
            )}

            {!candidatesQuery.isLoading && candidates.length === 0 && (
              <p className="flex items-start gap-2 rounded-md bg-muted/60 px-3 py-2 text-muted-foreground text-xs leading-snug">
                <Info
                  aria-hidden="true"
                  className="mt-0.5 shrink-0"
                  size={13}
                />
                Nadie en la lista de espera encaja con este cupo: ni por sede,
                especialidad y modalidad, ni dentro de las fechas en que dijeron
                poder asistir.
              </p>
            )}

            {candidates.length > 0 && (
              <>
                <p className="text-[11px] text-muted-foreground">
                  En el orden en que hay que llamar.
                </p>
                <ul className="divide-y rounded-md border">
                  {candidates.map((candidate, index) => (
                    <li
                      className="flex flex-wrap items-center gap-2 px-3 py-2"
                      key={candidate.id}
                    >
                      <span className="w-5 shrink-0 font-medium text-muted-foreground text-xs tabular-nums">
                        {index + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium text-sm">
                          {candidate.patientName}
                          {candidate.priority === "priority" && (
                            <span className="ml-2 rounded-full bg-amber-500/15 px-2 py-0.5 font-medium text-[10px] text-amber-700 dark:text-amber-400">
                              Prioritaria
                            </span>
                          )}
                        </p>
                        <p className="truncate text-[11px] text-muted-foreground">
                          {candidate.reason} · esperando{" "}
                          {candidate.waitedDays === 0
                            ? "desde hoy"
                            : `${candidate.waitedDays} día${candidate.waitedDays === 1 ? "" : "s"}`}
                        </p>
                      </div>
                      <Button
                        disabled={bookMutation.isPending}
                        onClick={() =>
                          bookMutation.mutate({
                            id: candidate.id,
                            slotId,
                          })
                        }
                        size="sm"
                      >
                        <Phone className="mr-1.5" size={13} />
                        Agendar
                      </Button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}

        <DialogFooter>
          <DialogClose render={<Button variant="outline">Cerrar</Button>} />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
