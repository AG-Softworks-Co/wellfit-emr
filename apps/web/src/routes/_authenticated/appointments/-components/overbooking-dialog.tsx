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
import { SearchSelect } from "@ibt-his-platform/ui/components/search-select";
import { Textarea } from "@ibt-his-platform/ui/components/textarea";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, Loader2, UserPlus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { orpc } from "@/utils/orpc";

import { formatDateLong, formatTime } from "./agenda-model";

/**
 * Sobrecupo: agenda por encima de la capacidad configurada. Exige
 * `scheduling.manage`, muestra los conflictos reales del profesional y pide
 * una justificación que queda en las notas y en la auditoría.
 */
export function OverbookingDialog({
  onClose,
  onCreated,
  practitionerId,
  practitionerName,
  practitioners,
  scheduledAt,
  serviceUnitId,
  siteId,
}: {
  onClose: () => void;
  onCreated: () => void;
  practitionerId: string | null;
  practitionerName: string | null;
  /** Catálogo de la sede: se ofrece cuando la columna no fija profesional. */
  practitioners: ReadonlyArray<{
    practitionerId: string;
    practitionerName: string | null;
    specialtyName: string | null;
  }>;
  scheduledAt: Date;
  serviceUnitId: string | null;
  siteId: string;
}) {
  const [patientSearch, setPatientSearch] = useState("");
  const [patientId, setPatientId] = useState("");
  const [reason, setReason] = useState("");
  const [justification, setJustification] = useState("");
  const [durationMinutes, setDurationMinutes] = useState(30);
  const [touched, setTouched] = useState(false);
  // En la vista Semana la columna es el día, no el profesional: se elige aquí.
  const [chosenPractitioner, setChosenPractitioner] = useState(
    practitionerId ?? ""
  );
  const [practitionerSearch, setPractitionerSearch] = useState("");
  const effectivePractitionerId = chosenPractitioner || null;

  const { data: patients, isLoading: patientsLoading } = useQuery(
    orpc.patients.list.queryOptions({
      input: {
        limit: 20,
        offset: 0,
        search: patientSearch || undefined,
        siteId,
      },
    })
  );

  const { data: conflicts } = useQuery({
    ...orpc.appointments.checkConflicts.queryOptions({
      input: {
        practitionerId: effectivePractitionerId ?? "",
        scheduledAt,
        durationMinutes,
        siteId,
      },
    }),
    enabled: Boolean(effectivePractitionerId),
    meta: { suppressAccessDeniedToast: true },
  });

  const mutation = useMutation({
    ...orpc.scheduling.bookOverbooking.mutationOptions(),
    onSuccess: (result) => {
      toast.success(
        `Sobrecupo agendado para ${formatDateLong(result.scheduledAt)} ${formatTime(result.scheduledAt)}.`
      );
      onCreated();
      onClose();
    },
    onError: (error) =>
      toast.error(error.message || "No fue posible agendar el sobrecupo."),
  });

  const missing =
    touched &&
    !(
      patientId &&
      reason.trim() &&
      justification.trim() &&
      effectivePractitionerId
    );
  const conflictCount = conflicts?.conflicts.length ?? 0;

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      open
    >
      <DialogContent className="max-w-lg overflow-hidden p-0">
        <div className="flex items-start gap-3 border-amber-500/30 border-b bg-amber-500/10 px-5 py-4">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-sm bg-amber-500 text-white">
            <UserPlus size={20} />
          </div>
          <div className="min-w-0 space-y-1 pr-6 text-left">
            <DialogTitle className="text-base">Agendar sobrecupo</DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              {formatDateLong(scheduledAt)} · {formatTime(scheduledAt)}
              {practitionerName ? ` · ${practitionerName}` : ""}
            </DialogDescription>
          </div>
        </div>

        <div className="space-y-3 px-5 py-4">
          <p className="flex items-start gap-2 rounded-sm border border-amber-500/50 bg-amber-500/10 p-2.5 text-amber-800 text-xs dark:text-amber-300">
            <AlertTriangle className="mt-0.5 shrink-0" size={14} />
            <span>
              Esta cita se agenda <strong>por encima de la capacidad</strong> de
              la parrilla.
              {conflictCount > 0
                ? ` El profesional ya tiene ${conflictCount} cita(s) que se cruzan con este horario.`
                : " No se detectaron cruces con otras citas del profesional."}
            </span>
          </p>

          {!practitionerId && (
            <div className="space-y-1">
              <Label htmlFor="overbooking-practitioner">
                Profesional <span className="text-red-600">*</span>
              </Label>
              <SearchSelect
                emptyMessage="No hay profesionales con agenda"
                id="overbooking-practitioner"
                onChange={setChosenPractitioner}
                onSearchChange={setPractitionerSearch}
                options={practitioners
                  .filter((item) =>
                    practitionerSearch
                      ? (item.practitionerName ?? "")
                          .toLowerCase()
                          .includes(practitionerSearch.toLowerCase())
                      : true
                  )
                  .map((item) => ({
                    value: item.practitionerId,
                    label: item.practitionerName ?? "Sin nombre",
                    description: item.specialtyName ?? undefined,
                  }))}
                placeholder="Seleccionar profesional..."
                search={practitionerSearch}
                value={chosenPractitioner}
              />
            </div>
          )}

          <div className="space-y-1">
            <Label htmlFor="overbooking-patient">
              Paciente <span className="text-red-600">*</span>
            </Label>
            <SearchSelect
              emptyMessage="No hay pacientes"
              id="overbooking-patient"
              loading={patientsLoading}
              onChange={setPatientId}
              onSearchChange={setPatientSearch}
              options={(patients?.patients ?? []).map((item) => ({
                value: item.id,
                label: [item.firstName, item.lastName1]
                  .filter(Boolean)
                  .join(" "),
                description: `${item.primaryDocumentType} ${item.primaryDocumentNumber}`,
              }))}
              placeholder="Buscar paciente..."
              search={patientSearch}
              value={patientId}
            />
          </div>

          <div className="grid grid-cols-[1fr_auto] gap-3">
            <div className="space-y-1">
              <Label htmlFor="overbooking-reason">
                Motivo de la cita <span className="text-red-600">*</span>
              </Label>
              <Input
                id="overbooking-reason"
                onChange={(event) => setReason(event.target.value)}
                placeholder="Ej. Control prioritario"
                value={reason}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="overbooking-duration">Duración</Label>
              <Input
                className="w-24"
                id="overbooking-duration"
                max={480}
                min={5}
                onChange={(event) =>
                  setDurationMinutes(
                    Math.min(
                      480,
                      Math.max(5, Number.parseInt(event.target.value, 10) || 30)
                    )
                  )
                }
                step={5}
                type="number"
                value={durationMinutes}
              />
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="overbooking-justification">
              Justificación del sobrecupo{" "}
              <span className="text-red-600">*</span>
            </Label>
            <Textarea
              id="overbooking-justification"
              onChange={(event) => setJustification(event.target.value)}
              placeholder="Motivo por el que se excede la capacidad..."
              rows={2}
              value={justification}
            />
            <p className="text-[11px] text-muted-foreground">
              Queda registrada en las notas de la cita y en la auditoría.
            </p>
          </div>

          {missing && (
            <p className="text-red-600 text-xs">
              Complete profesional, paciente, motivo y justificación para
              continuar.
            </p>
          )}
        </div>

        <DialogFooter className="border-t bg-muted/30 px-5 py-3">
          <Button onClick={onClose} type="button" variant="outline">
            Cancelar
          </Button>
          <Button
            className="bg-amber-600 text-white hover:bg-amber-700"
            disabled={mutation.isPending}
            onClick={() => {
              setTouched(true);
              if (
                !(
                  patientId &&
                  reason.trim() &&
                  justification.trim() &&
                  effectivePractitionerId
                )
              ) {
                return;
              }
              mutation.mutate({
                patientId,
                siteId,
                practitionerId: effectivePractitionerId,
                serviceUnitId,
                scheduledAt,
                durationMinutes,
                reason: reason.trim(),
                overbookingReason: justification.trim(),
              });
            }}
            type="button"
          >
            {mutation.isPending && (
              <Loader2 className="mr-2 animate-spin" size={14} />
            )}
            Confirmar sobrecupo
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
