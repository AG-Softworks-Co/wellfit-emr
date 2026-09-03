import { Button, buttonVariants } from "@ibt-his-platform/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@ibt-his-platform/ui/components/dialog";
import { Textarea } from "@ibt-his-platform/ui/components/textarea";
import { cn } from "@ibt-his-platform/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  UserSearch,
} from "lucide-react";
import { useState } from "react";

export interface DuplicateMatch {
  ageYears: number;
  birthDate: Date;
  fullName: string;
  id: string;
  kind: "exact_document" | "possible";
  maskedPhone: string | null;
  primaryDocumentNumber: string;
  primaryDocumentType: string;
  status: string;
}

export type VerificationState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "clear" }
  | { kind: "matches"; matches: DuplicateMatch[] }
  | { kind: "error" };

/**
 * Resultado de la verificación de documento. Se anuncia con `aria-live` para
 * que un lector de pantalla informe del duplicado sin que el usuario tenga que
 * ir a buscarlo.
 */
export function DuplicateAlert({
  onDismissMatch,
  state,
}: {
  onDismissMatch: (match: DuplicateMatch) => void;
  state: VerificationState;
}) {
  if (state.kind === "idle") {
    return null;
  }

  return (
    <div aria-live="polite" className="mt-2">
      {state.kind === "checking" && (
        <p className="flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-muted-foreground text-xs">
          <Loader2 className="animate-spin" size={14} />
          Verificando documento…
        </p>
      )}

      {state.kind === "clear" && (
        <p className="flex items-center gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-emerald-800 text-xs dark:text-emerald-300">
          <CheckCircle2 className="shrink-0" size={14} />
          Documento disponible · No encontramos duplicados
        </p>
      )}

      {state.kind === "error" && (
        <p className="flex items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-amber-800 text-xs dark:text-amber-300">
          <AlertTriangle className="shrink-0" size={14} />
          No pudimos verificar el documento. Puede continuar, pero revise que el
          paciente no exista.
        </p>
      )}

      {state.kind === "matches" && (
        <ul className="space-y-2">
          {state.matches.map((match) => (
            <li key={match.id}>
              <MatchCard match={match} onDismiss={onDismissMatch} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function MatchCard({
  match,
  onDismiss,
}: {
  match: DuplicateMatch;
  onDismiss: (match: DuplicateMatch) => void;
}) {
  const exact = match.kind === "exact_document";

  return (
    <div
      className={cn(
        "rounded-md border p-3",
        exact
          ? "border-red-500/50 bg-red-500/10"
          : "border-amber-500/50 bg-amber-500/10"
      )}
    >
      <p
        className={cn(
          "flex items-center gap-1.5 font-medium text-xs",
          exact
            ? "text-red-800 dark:text-red-300"
            : "text-amber-800 dark:text-amber-300"
        )}
      >
        <UserSearch className="shrink-0" size={14} />
        {exact
          ? "Ya existe un paciente con este documento"
          : "Posible coincidencia: mismo nombre y fecha de nacimiento"}
      </p>

      <dl className="mt-2 space-y-0.5 text-xs">
        <div className="flex gap-2">
          <dt className="w-24 shrink-0 text-muted-foreground">Nombre</dt>
          <dd className="min-w-0 flex-1 font-medium">{match.fullName}</dd>
        </div>
        <div className="flex gap-2">
          <dt className="w-24 shrink-0 text-muted-foreground">Documento</dt>
          <dd className="min-w-0 flex-1">
            {match.primaryDocumentType} {match.primaryDocumentNumber}
          </dd>
        </div>
        <div className="flex gap-2">
          <dt className="w-24 shrink-0 text-muted-foreground">Nacimiento</dt>
          <dd className="min-w-0 flex-1">
            {match.birthDate.toLocaleDateString("es-PE", {
              day: "2-digit",
              month: "short",
              year: "numeric",
            })}{" "}
            · {match.ageYears} años
          </dd>
        </div>
        {match.maskedPhone && (
          <div className="flex gap-2">
            <dt className="w-24 shrink-0 text-muted-foreground">Teléfono</dt>
            <dd className="min-w-0 flex-1 tabular-nums">{match.maskedPhone}</dd>
          </div>
        )}
        <div className="flex gap-2">
          <dt className="w-24 shrink-0 text-muted-foreground">Estado</dt>
          <dd className="min-w-0 flex-1">{match.status}</dd>
        </div>
      </dl>

      <div className="mt-2.5 flex flex-wrap gap-2">
        <Link
          className={buttonVariants({ size: "sm" })}
          params={{ patientId: match.id }}
          to="/patients/$patientId"
        >
          Abrir ficha existente
          <ExternalLink className="ml-1.5" size={13} />
        </Link>
        <Button
          onClick={() => onDismiss(match)}
          size="sm"
          type="button"
          variant="outline"
        >
          No es la misma persona
        </Button>
      </div>
    </div>
  );
}

/**
 * Justificación obligatoria al descartar una coincidencia. Queda registrada
 * junto al paciente creado, para que la decisión sea auditable.
 */
export function DismissMatchDialog({
  match,
  onCancel,
  onConfirm,
}: {
  match: DuplicateMatch;
  onCancel: () => void;
  onConfirm: (justification: string) => void;
}) {
  const [justification, setJustification] = useState("");
  const [touched, setTouched] = useState(false);
  const missing = touched && justification.trim().length < 10;

  return (
    <Dialog onOpenChange={(open) => !open && onCancel()} open>
      <DialogContent className="max-w-md">
        <DialogTitle>¿No es la misma persona?</DialogTitle>
        <DialogDescription className="text-xs">
          Va a crear un segundo registro pese a la coincidencia con{" "}
          <strong>{match.fullName}</strong>. Explique por qué: la decisión queda
          registrada en la auditoría del paciente.
        </DialogDescription>

        <div className="space-y-1">
          <label
            className="font-medium text-xs"
            htmlFor="dismiss-justification"
          >
            Justificación <span className="text-red-600">*</span>
          </label>
          <Textarea
            aria-invalid={missing}
            id="dismiss-justification"
            onChange={(event) => setJustification(event.target.value)}
            placeholder="Ej. Homónimos verificados con documento físico distinto."
            rows={3}
            value={justification}
          />
          {missing && (
            <p className="text-red-600 text-xs" role="alert">
              Escriba al menos 10 caracteres.
            </p>
          )}
        </div>

        <DialogFooter>
          <Button onClick={onCancel} type="button" variant="outline">
            Cancelar
          </Button>
          <Button
            onClick={() => {
              setTouched(true);
              if (justification.trim().length >= 10) {
                onConfirm(justification.trim());
              }
            }}
            type="button"
          >
            Confirmar que es otra persona
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
