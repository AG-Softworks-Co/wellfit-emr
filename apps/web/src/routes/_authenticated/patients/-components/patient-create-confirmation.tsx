import { Button } from "@ibt-his-platform/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@ibt-his-platform/ui/components/dialog";
import { AlertTriangle, Loader2, UserPlus } from "lucide-react";

import {
  ageFrom,
  fullNameOf,
  type PatientFormValues,
  parseBirthDate,
} from "./patient-form-model";

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-2 py-0.5">
      <dt className="w-32 shrink-0 text-muted-foreground text-xs">{label}</dt>
      <dd className="min-w-0 flex-1 font-medium text-xs">{value}</dd>
    </div>
  );
}

/**
 * Confirmación antes de crear. El botón se bloquea mientras la petición está
 * en vuelo, así que un doble clic no puede generar dos pacientes; el diálogo
 * tampoco se cierra hasta recibir respuesta.
 */
export function PatientCreateConfirmation({
  documentTypeLabel,
  error,
  municipalityLabel,
  onCancel,
  onConfirm,
  payerLabel,
  pending,
  values,
}: {
  documentTypeLabel: string;
  error: string | null;
  municipalityLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
  payerLabel: string | null;
  pending: boolean;
  values: PatientFormValues;
}) {
  const birthDate = parseBirthDate(values.birthDate);

  return (
    <Dialog
      onOpenChange={(open) => {
        // Mientras se crea no se puede cerrar: evita perder el resultado.
        if (!(open || pending)) {
          onCancel();
        }
      }}
      open
    >
      <DialogContent className="max-w-md overflow-hidden p-0">
        <div className="flex items-start gap-3 border-primary/20 border-b bg-primary/5 px-5 py-4">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <UserPlus size={20} />
          </div>
          <div className="min-w-0 pr-6 text-left">
            <DialogTitle className="text-base">
              ¿Crear este paciente?
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              Se generará una nueva historia clínica para este paciente.
            </DialogDescription>
          </div>
        </div>

        <dl className="px-5 py-4">
          <Row label="Nombre completo" value={fullNameOf(values)} />
          <Row
            label="Documento"
            value={`${documentTypeLabel} ${values.primaryDocumentNumber}`}
          />
          <Row
            label="Nacimiento"
            value={
              birthDate
                ? `${values.birthDate} · ${ageFrom(birthDate)} años`
                : values.birthDate
            }
          />
          <Row
            label="Teléfono"
            value={`${values.phoneCountry} ${values.phone}`}
          />
          <Row label="Municipio" value={municipalityLabel || "Sin registrar"} />
          <Row label="Aseguramiento" value={payerLabel ?? "Sin registrar"} />
        </dl>

        {error && (
          <p
            className="mx-5 mb-3 flex items-start gap-2 rounded-md border border-red-500/40 bg-red-500/10 p-2.5 text-red-800 text-xs dark:text-red-300"
            role="alert"
          >
            <AlertTriangle className="mt-0.5 shrink-0" size={14} />
            {error}
          </p>
        )}

        <DialogFooter className="border-t bg-muted/30 px-5 py-3">
          <Button
            disabled={pending}
            onClick={onCancel}
            type="button"
            variant="outline"
          >
            Volver y editar
          </Button>
          <Button disabled={pending} onClick={onConfirm} type="button">
            {pending && <Loader2 className="mr-2 animate-spin" size={14} />}
            {pending ? "Creando paciente…" : "Confirmar y crear paciente"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
