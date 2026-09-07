import { Button } from "@ibt-his-platform/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ibt-his-platform/ui/components/dialog";
import { Input } from "@ibt-his-platform/ui/components/input";
import { Label } from "@ibt-his-platform/ui/components/label";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  CalendarClock,
  Loader2,
  ShieldCheck,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { orpc, queryClient } from "@/utils/orpc";

import { toDateInput } from "./agenda-shared";

/**
 * Cancelación segura de una parrilla.
 *
 * Eliminar está prohibido en cuanto hay una cita agendada, y archivar sin más
 * dejaba los cupos libres abiertos: Admisión seguía agendando en una agenda
 * que ya nadie iba a atender. Aquí se cierra la oferta futura, se recorta la
 * vigencia y se listan —una por una— las citas que alguien debe reprogramar.
 */
export function ParrillaDeactivateDialog({
  onOpenChange,
  open,
  practitionerName,
  scheduleId,
}: {
  onOpenChange: (open: boolean) => void;
  open: boolean;
  practitionerName: string;
  scheduleId: string;
}) {
  const [effectiveFrom, setEffectiveFrom] = useState(() =>
    toDateInput(new Date())
  );
  const [acknowledged, setAcknowledged] = useState(false);

  const preview = useQuery({
    ...orpc.scheduling.previewScheduleDeactivation.queryOptions({
      input: { effectiveFrom, id: scheduleId },
    }),
    enabled: open,
    retry: false,
  });

  const deactivate = useMutation({
    ...orpc.scheduling.deactivateSchedule.mutationOptions(),
    onError: (error: Error) => toast.error(error.message),
    onSuccess: (result) => {
      toast.success(`Parrilla desactivada · ${result.summary}`);
      queryClient.invalidateQueries();
      onOpenChange(false);
    },
  });

  const affected = preview.data?.affectedAppointments ?? [];

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent
        className="max-w-lg"
        data-testid="parrilla-deactivate-dialog"
      >
        <DialogTitle>Cancelar parrilla</DialogTitle>
        <DialogDescription>
          La parrilla de {practitionerName} dejará de ofrecer cupos desde la
          fecha que elija. Lo ya atendido se conserva tal cual.
        </DialogDescription>

        <div className="mt-4 space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="deactivate-from">
              Dejar de ofrecer cupos desde
            </Label>
            <Input
              id="deactivate-from"
              onChange={(event) => {
                setEffectiveFrom(event.target.value);
                setAcknowledged(false);
              }}
              type="date"
              value={effectiveFrom}
            />
          </div>

          <div className="rounded-sm border bg-muted/40 p-3 text-sm">
            {preview.isPending && (
              <p className="flex items-center gap-2 text-muted-foreground text-xs">
                <Loader2 className="animate-spin" size={13} /> Calculando
                impacto…
              </p>
            )}
            {preview.isError && (
              <p className="text-red-600 text-xs dark:text-red-400">
                {(preview.error as Error).message}
              </p>
            )}
            {preview.data && (
              <ul className="space-y-1 text-xs">
                <li>{preview.data.freeSlotsToClose} cupos libres se retiran</li>
                <li>
                  {preview.data.pastSlotsPreserved} cupos anteriores se
                  conservan
                </li>
                <li>{affected.length} citas ya agendadas siguen en pie</li>
              </ul>
            )}
          </div>

          {affected.length > 0 && (
            <div className="space-y-2 rounded-sm border border-amber-500/40 bg-amber-500/5 p-3">
              <p className="flex items-center gap-2 font-semibold text-amber-700 text-sm dark:text-amber-300">
                <AlertTriangle size={15} /> Citas que quedan sin parrilla
              </p>
              <ul className="max-h-48 space-y-1.5 overflow-y-auto">
                {affected.map((item) => (
                  <li
                    className="flex items-center gap-2 text-xs"
                    key={`${item.appointmentId}-${item.startAt.toISOString()}`}
                  >
                    <CalendarClock
                      className="shrink-0 text-muted-foreground"
                      size={13}
                    />
                    <span className="min-w-0 flex-1 truncate">
                      {item.patientName}
                    </span>
                    <span className="text-muted-foreground tabular-nums">
                      {item.startAt.toLocaleString("es-CO", {
                        day: "2-digit",
                        hour: "2-digit",
                        minute: "2-digit",
                        month: "short",
                      })}
                    </span>
                  </li>
                ))}
              </ul>
              <label className="flex cursor-pointer items-start gap-2 text-xs">
                <input
                  checked={acknowledged}
                  className="mt-0.5 accent-[var(--primary)]"
                  onChange={(event) => setAcknowledged(event.target.checked)}
                  type="checkbox"
                />
                <span>
                  Entiendo que estas citas seguirán agendadas y que alguien debe
                  reprogramarlas o cancelarlas.
                </span>
              </label>
            </div>
          )}

          {affected.length === 0 && preview.data && (
            <p className="flex items-center gap-2 text-emerald-700 text-xs dark:text-emerald-300">
              <ShieldCheck size={14} /> Ningún paciente queda colgando desde esa
              fecha.
            </p>
          )}
        </div>

        <div className="mt-5 grid grid-cols-2 gap-2">
          <Button
            onClick={() => onOpenChange(false)}
            type="button"
            variant="outline"
          >
            Volver
          </Button>
          <Button
            disabled={
              deactivate.isPending ||
              preview.isPending ||
              preview.isError ||
              (affected.length > 0 && !acknowledged)
            }
            onClick={() =>
              deactivate.mutate({
                acknowledgeAffectedAppointments: affected.length > 0,
                effectiveFrom,
                id: scheduleId,
              })
            }
            type="button"
            variant="destructive"
          >
            {deactivate.isPending && (
              <Loader2 className="animate-spin" size={14} />
            )}
            Cancelar parrilla
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
