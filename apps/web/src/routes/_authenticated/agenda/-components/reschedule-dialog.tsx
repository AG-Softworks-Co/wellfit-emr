import { useMutation, useQuery } from "@tanstack/react-query";
import { Button } from "@wellfit-emr/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@wellfit-emr/ui/components/dialog";
import { Input } from "@wellfit-emr/ui/components/input";
import { Label } from "@wellfit-emr/ui/components/label";
import { cn } from "@wellfit-emr/ui/lib/utils";
import { ArrowRightLeft, Loader2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { orpc } from "@/utils/orpc";

import { formatDateLong, formatTime, toDateInput } from "./agenda-shared";

/** Mueve una cita a otro cupo libre: libera el anterior y reserva el nuevo. */
export function RescheduleDialog({
  appointmentId,
  patientName,
  currentScheduledAt,
  siteId,
  onClose,
  onRescheduled,
}: {
  appointmentId: string;
  currentScheduledAt: Date;
  onClose: () => void;
  onRescheduled: () => void;
  patientName: string;
  siteId: string;
}) {
  const [date, setDate] = useState(() => toDateInput(currentScheduledAt));
  const [selectedSlotId, setSelectedSlotId] = useState("");
  const [reason, setReason] = useState("");

  const dayStart = useMemo(() => new Date(`${date}T00:00:00`), [date]);
  const dayEnd = useMemo(() => {
    const end = new Date(dayStart);
    end.setHours(23, 59, 59, 999);
    return end;
  }, [dayStart]);

  const { data, isFetching } = useQuery({
    ...orpc.scheduling.searchAvailability.queryOptions({
      input: {
        siteId,
        fromDate: dayStart,
        toDate: dayEnd,
        limit: 200,
      },
    }),
    enabled: Boolean(siteId) && !Number.isNaN(dayStart.getTime()),
  });

  const slots = data?.slots ?? [];

  const mutation = useMutation({
    ...orpc.scheduling.rescheduleAppointment.mutationOptions(),
    onSuccess: (result) => {
      toast.success(
        `Cita reprogramada para ${formatDateLong(result.scheduledAt)} ${formatTime(result.scheduledAt)}.`
      );
      onRescheduled();
      onClose();
    },
    onError: (error) => {
      toast.error(error.message || "No fue posible reprogramar la cita.");
    },
  });

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      open
    >
      <DialogContent className="max-w-xl overflow-hidden p-0">
        <div className="flex items-start gap-3 border-primary/20 border-b bg-primary/5 px-5 py-4">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-sm bg-primary text-primary-foreground">
            <ArrowRightLeft size={20} />
          </div>
          <div className="min-w-0 space-y-1 pr-6 text-left">
            <DialogTitle className="text-base">Reprogramar cita</DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              {patientName} · actualmente el{" "}
              {formatDateLong(currentScheduledAt)} a las{" "}
              {formatTime(currentScheduledAt)}.
            </DialogDescription>
          </div>
        </div>

        <div className="space-y-3 px-5 py-4">
          <div className="space-y-1">
            <Label htmlFor="reschedule-date">Nueva fecha</Label>
            <Input
              id="reschedule-date"
              onChange={(event) => {
                setDate(event.target.value);
                setSelectedSlotId("");
              }}
              type="date"
              value={date}
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="reschedule-slots">Cupos disponibles</Label>
            <div
              className="max-h-48 overflow-auto rounded-sm border p-2"
              id="reschedule-slots"
            >
              {isFetching && (
                <p className="p-2 text-muted-foreground text-xs">
                  Buscando cupos...
                </p>
              )}
              {!isFetching && slots.length === 0 && (
                <p className="p-3 text-center text-muted-foreground text-xs">
                  No hay cupos libres este día.
                </p>
              )}
              <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
                {slots.map((slot) => (
                  <button
                    className={cn(
                      "rounded-sm border px-2 py-1.5 text-center text-xs transition-colors",
                      slot.id === selectedSlotId
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border hover:border-primary"
                    )}
                    key={slot.id}
                    onClick={() => setSelectedSlotId(slot.id)}
                    type="button"
                  >
                    <span className="block font-semibold">
                      {formatTime(slot.startAt)}
                    </span>
                    <span className="block truncate text-[10px] opacity-80">
                      {slot.practitionerName ?? "Área"}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="reschedule-reason">Motivo (opcional)</Label>
            <Input
              id="reschedule-reason"
              onChange={(event) => setReason(event.target.value)}
              placeholder="Ej. Solicitud del paciente"
              value={reason}
            />
          </div>
        </div>

        <DialogFooter className="border-t bg-muted/30 px-5 py-3">
          <Button onClick={onClose} type="button" variant="outline">
            Cancelar
          </Button>
          <Button
            disabled={!selectedSlotId || mutation.isPending}
            onClick={() =>
              mutation.mutate({
                appointmentId,
                newSlotId: selectedSlotId,
                reason: reason.trim() || undefined,
              })
            }
            type="button"
          >
            {mutation.isPending && (
              <Loader2 className="mr-2 animate-spin" size={14} />
            )}
            Reprogramar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
