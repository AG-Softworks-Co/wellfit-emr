import { Button } from "@ibt-his-platform/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@ibt-his-platform/ui/components/dialog";
import { Input } from "@ibt-his-platform/ui/components/input";
import { Label } from "@ibt-his-platform/ui/components/label";
import { cn } from "@ibt-his-platform/ui/lib/utils";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowRightLeft, Loader2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { orpc } from "@/utils/orpc";

import { formatDateLong, formatTime, toDateInput } from "./agenda-shared";

/** Mueve una cita a otro cupo libre: libera el anterior y reserva el nuevo. */
export function RescheduleDialog({
  appointmentId,
  patientName,
  currentScheduledAt,
  currentPractitionerId,
  currentPractitionerName,
  currentServiceUnitName,
  expectedUpdatedAt,
  siteId,
  onClose,
  onRescheduled,
}: {
  appointmentId: string;
  currentPractitionerId?: string | null;
  currentPractitionerName?: string | null;
  currentScheduledAt: Date;
  currentServiceUnitName?: string | null;
  /** Bloqueo optimista: sello `updatedAt` que el usuario tenía a la vista. */
  expectedUpdatedAt?: Date;
  onClose: () => void;
  onRescheduled: () => void;
  patientName: string;
  siteId: string;
}) {
  const [date, setDate] = useState(() => toDateInput(currentScheduledAt));
  const [selectedSlotId, setSelectedSlotId] = useState("");
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);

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
  const selectedSlot = slots.find((slot) => slot.id === selectedSlotId) ?? null;
  // La sede no cambia (la búsqueda está acotada a `siteId`); el profesional sí.
  const practitionerChanges =
    selectedSlot !== null &&
    (currentPractitionerId ?? null) !== (selectedSlot.practitionerId ?? null);
  const reasonMissing = touched && reason.trim().length === 0;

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

          {selectedSlot && (
            <div className="grid gap-2 rounded-sm border bg-muted/30 p-3 text-xs sm:grid-cols-[1fr_auto_1fr]">
              <div>
                <p className="font-semibold text-[11px] text-muted-foreground uppercase">
                  Actual
                </p>
                <p className="mt-0.5">{formatDateLong(currentScheduledAt)}</p>
                <p className="font-medium tabular-nums">
                  {formatTime(currentScheduledAt)}
                </p>
                <p className="text-muted-foreground">
                  {currentPractitionerName ?? "Sin profesional"}
                  {currentServiceUnitName ? ` · ${currentServiceUnitName}` : ""}
                </p>
              </div>
              <div className="flex items-center justify-center text-muted-foreground">
                <ArrowRightLeft size={16} />
              </div>
              <div>
                <p className="font-semibold text-[11px] text-primary uppercase">
                  Nueva
                </p>
                <p className="mt-0.5">{formatDateLong(selectedSlot.startAt)}</p>
                <p className="font-medium tabular-nums">
                  {formatTime(selectedSlot.startAt)}
                </p>
                <p className="text-muted-foreground">
                  {selectedSlot.practitionerName ?? "Sin profesional"}
                  {selectedSlot.serviceUnitName
                    ? ` · ${selectedSlot.serviceUnitName}`
                    : ""}
                </p>
              </div>
            </div>
          )}

          {practitionerChanges && (
            <p className="flex items-start gap-2 rounded-sm border border-amber-500/50 bg-amber-500/10 p-2.5 text-amber-800 text-xs dark:text-amber-300">
              <AlertTriangle className="mt-0.5 shrink-0" size={14} />
              <span>
                El profesional cambia de{" "}
                <strong>{currentPractitionerName ?? "sin asignar"}</strong> a{" "}
                <strong>
                  {selectedSlot?.practitionerName ?? "sin asignar"}
                </strong>
                . Confirme que el paciente acepta el cambio.
              </span>
            </p>
          )}

          <div className="space-y-1">
            <Label htmlFor="reschedule-reason">
              Motivo de la reprogramación{" "}
              <span className="text-red-600">*</span>
            </Label>
            <Input
              aria-invalid={reasonMissing}
              id="reschedule-reason"
              onChange={(event) => setReason(event.target.value)}
              placeholder="Ej. Solicitud del paciente"
              value={reason}
            />
            {reasonMissing && (
              <p className="text-red-600 text-xs">
                Indique el motivo: queda registrado en el historial de la cita.
              </p>
            )}
            <p className="text-[11px] text-muted-foreground">
              El paciente se notifica solo después de confirmar el cambio.
            </p>
          </div>
        </div>

        <DialogFooter className="border-t bg-muted/30 px-5 py-3">
          <Button onClick={onClose} type="button" variant="outline">
            Cancelar
          </Button>
          <Button
            disabled={!selectedSlotId || mutation.isPending}
            onClick={() => {
              setTouched(true);
              if (!reason.trim()) {
                return;
              }
              mutation.mutate({
                appointmentId,
                newSlotId: selectedSlotId,
                reason: reason.trim(),
                expectedUpdatedAt,
              });
            }}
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
