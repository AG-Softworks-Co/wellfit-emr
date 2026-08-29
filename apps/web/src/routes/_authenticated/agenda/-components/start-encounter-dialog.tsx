import { useMutation } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Button } from "@wellfit-emr/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@wellfit-emr/ui/components/dialog";
import { Label } from "@wellfit-emr/ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@wellfit-emr/ui/components/select";
import { Loader2, Stethoscope } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { orpc } from "@/utils/orpc";

import { ServiceUnitSelect } from "./agenda-shared";

/** Clases de atención habilitadas al abrir la atención desde la cita. */
const ENCOUNTER_CLASSES: Record<string, string> = {
  ambulatory: "Ambulatoria",
  emergency: "Urgencias",
  inpatient: "Hospitalización",
  virtual: "Virtual",
};

const CARE_MODALITIES: Record<string, string> = {
  intramural: "Intramural",
  extramural: "Extramural",
  telemedicina: "Telemedicina",
};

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
  const [encounterClass, setEncounterClass] = useState("ambulatory");
  const [careModality, setCareModality] = useState("intramural");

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
                onValueChange={(value) => setEncounterClass(String(value))}
                value={encounterClass}
              >
                <SelectTrigger id="encounter-class">
                  <SelectValue>
                    {(value) =>
                      ENCOUNTER_CLASSES[String(value)] ?? String(value)
                    }
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(ENCOUNTER_CLASSES).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="care-modality">Modalidad</Label>
              <Select
                onValueChange={(value) => setCareModality(String(value))}
                value={careModality}
              >
                <SelectTrigger id="care-modality">
                  <SelectValue>
                    {(value) => CARE_MODALITIES[String(value)] ?? String(value)}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(CARE_MODALITIES).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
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
                careModality,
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
