import { Button } from "@ibt-his-platform/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@ibt-his-platform/ui/components/dialog";
import { Label } from "@ibt-his-platform/ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@ibt-his-platform/ui/components/select";
import { useMutation } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Loader2, Stethoscope } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import type { EncounterClass } from "@/lib/clinical-labels";
import {
  ENCOUNTER_CLASS_LABELS,
  ENCOUNTER_CLASS_OPTIONS,
} from "@/lib/clinical-labels";
import { orpc } from "@/utils/orpc";

import { ServiceUnitSelect } from "./agenda-shared";

/**
 * Abre la atención clínica desde la cita. Si la cita no trae consultorio
 * (parrillas sin área asignada), Admisión lo elige aquí: `encounter` lo exige.
 */
export function StartEncounterDialog({
  appointmentId,
  patientName,
  reason,
  siteId,
  defaultServiceUnitId,
  onClose,
  onStarted,
}: {
  appointmentId: string;
  defaultServiceUnitId: string | null;
  onClose: () => void;
  onStarted: () => void;
  patientName: string;
  reason: string;
  siteId: string;
}) {
  const navigate = useNavigate();
  const [serviceUnitId, setServiceUnitId] = useState(
    defaultServiceUnitId ?? ""
  );
  /*
    «AMB» y no «ambulatory». El valor por defecto de antes no existia en el
    vocabulario del dominio: entraba a la base porque esta pantalla llamaba a un
    procedimiento que no comprobaba nada. Ahora el punto unico de creacion lo
    valida, y un defecto invalido seria un dialogo que falla al abrirse.
  */
  const [encounterClass, setEncounterClass] = useState<EncounterClass>("AMB");

  const mutation = useMutation({
    ...orpc.scheduling.startEncounter.mutationOptions(),
    onSuccess: (result) => {
      toast.success("Atención iniciada.");
      onStarted();
      onClose();
      navigate({
        to: "/encounters/$encounterId",
        params: { encounterId: result.encounterId },
        search: { tab: undefined },
      });
    },
    onError: (error) => {
      toast.error(error.message || "No fue posible iniciar la atención.");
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
      <DialogContent className="max-w-md overflow-hidden p-0">
        <div className="flex items-start gap-3 border-emerald-500/20 border-b bg-emerald-500/5 px-5 py-4">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-sm bg-emerald-600 text-white">
            <Stethoscope size={20} />
          </div>
          <div className="min-w-0 space-y-1 pr-6 text-left">
            <DialogTitle className="text-base">Iniciar atención</DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              {patientName} · {reason}
            </DialogDescription>
          </div>
        </div>

        <div className="space-y-3 px-5 py-4">
          <div className="space-y-1">
            <Label htmlFor="agenda-unit-select">
              Consultorio / unidad de servicio{" "}
              <span className="text-red-600">*</span>
            </Label>
            <ServiceUnitSelect
              onChange={setServiceUnitId}
              placeholder="Seleccionar consultorio..."
              siteId={siteId}
              value={serviceUnitId}
            />
            {!defaultServiceUnitId && (
              <p className="text-[11px] text-muted-foreground">
                La cita no tiene consultorio asignado; seleccione dónde se
                atenderá al paciente.
              </p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label htmlFor="encounter-class">Clase de atención</Label>
              <Select
                onValueChange={(value) =>
                  setEncounterClass(value as EncounterClass)
                }
                value={encounterClass}
              >
                <SelectTrigger id="encounter-class">
                  <SelectValue>
                    {(value) => ENCOUNTER_CLASS_LABELS[value as EncounterClass]}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {/*
                    Desde el vocabulario, no desde el mapa de etiquetas. Cuando
                    se construia desde el mapa —que tenia alias— este desplegable
                    ofrecia «Ambulatoria» dos veces y una «Virtual» que el
                    servidor rechaza.
                  */}
                  {ENCOUNTER_CLASS_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>

        <DialogFooter className="border-t bg-muted/30 px-5 py-3">
          <Button onClick={onClose} type="button" variant="outline">
            Cancelar
          </Button>
          <Button
            disabled={!serviceUnitId || mutation.isPending}
            onClick={() =>
              mutation.mutate({
                appointmentId,
                serviceUnitId,
                encounterClass,
              })
            }
            type="button"
          >
            {mutation.isPending && (
              <Loader2 className="mr-2 animate-spin" size={14} />
            )}
            Iniciar atención
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
