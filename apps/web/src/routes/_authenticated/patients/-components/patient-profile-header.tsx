import { Button, buttonVariants } from "@ibt-his-platform/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@ibt-his-platform/ui/components/dropdown-menu";
import { cn } from "@ibt-his-platform/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import {
  CalendarPlus,
  Check,
  CheckCircle2,
  Copy,
  MoreVertical,
  Pencil,
  Plus,
  Stethoscope,
} from "lucide-react";
import { useState } from "react";

import { sexLabel } from "@/lib/clinical-labels";

export interface ProfilePatient {
  birthDate: Date;
  deceasedAt: Date | null;
  firstName: string;
  genderIdentity: string | null;
  id: string;
  lastName1: string;
  lastName2: string | null;
  middleName: string | null;
  primaryDocumentNumber: string;
  primaryDocumentType: string;
  sexAtBirth: string;
}

export function patientFullName(patient: ProfilePatient): string {
  return [
    patient.firstName,
    patient.middleName,
    patient.lastName1,
    patient.lastName2,
  ]
    .filter(Boolean)
    .join(" ");
}

export function patientInitials(patient: ProfilePatient): string {
  return `${patient.firstName.charAt(0)}${patient.lastName1.charAt(0)}`.toUpperCase();
}

export function ageOf(birthDate: Date, at: Date = new Date()): number {
  let age = at.getFullYear() - birthDate.getFullYear();
  const monthDiff = at.getMonth() - birthDate.getMonth();
  if (
    monthDiff < 0 ||
    (monthDiff === 0 && at.getDate() < birthDate.getDate())
  ) {
    age--;
  }
  return age;
}

/**
 * Encabezado de la ficha. El identificador que se copia es el **id real** del
 * paciente: el modelo no guarda un número de historia clínica propio, así que
 * no se inventa un formato que después no cuadraría con nada.
 */
export function PatientProfileHeader({
  canOpenEncounter,
  canSchedule,
  extraActions,
  onEdit,
  patient,
}: {
  canOpenEncounter: boolean;
  canSchedule: boolean;
  extraActions?: React.ReactNode;
  onEdit?: () => void;
  patient: ProfilePatient;
}) {
  const [copied, setCopied] = useState(false);
  const deceased = patient.deceasedAt !== null;

  const copyId = async () => {
    try {
      await navigator.clipboard.writeText(patient.id);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // El portapapeles puede estar bloqueado: no se interrumpe al usuario.
    }
  };

  return (
    <header className="rounded-xl border bg-card p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-4">
          <span
            aria-hidden="true"
            className="flex size-16 shrink-0 items-center justify-center rounded-full bg-primary/10 font-semibold text-primary text-xl"
          >
            {patientInitials(patient)}
          </span>

          <div className="min-w-0">
            <h1 className="truncate font-semibold text-2xl tracking-tight">
              {patientFullName(patient)}
            </h1>

            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <span
                className={cn(
                  "inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium text-xs",
                  deceased
                    ? "bg-slate-500/15 text-slate-700 dark:text-slate-300"
                    : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
                )}
              >
                <CheckCircle2 aria-hidden="true" size={12} />
                {deceased ? "Fallecido" : "Activo"}
              </span>
            </div>

            <p className="mt-1.5 text-muted-foreground text-sm">
              {patient.primaryDocumentType} {patient.primaryDocumentNumber} ·{" "}
              {ageOf(patient.birthDate)} años ·{" "}
              {patient.genderIdentity ?? sexLabel(patient.sexAtBirth).label}
            </p>

            <div className="mt-2 inline-flex items-center gap-1.5 rounded-md border bg-muted/40 py-1 pr-1 pl-2.5">
              <span className="font-mono text-[11px] text-muted-foreground">
                ID {patient.id.slice(0, 8).toUpperCase()}
              </span>
              <Button
                aria-label="Copiar el identificador del paciente"
                onClick={copyId}
                size="icon-xs"
                title="Copiar identificador"
                type="button"
                variant="ghost"
              >
                {copied ? (
                  <Check className="text-emerald-600" size={13} />
                ) : (
                  <Copy size={13} />
                )}
              </Button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canSchedule && (
            <Link
              className={buttonVariants({ className: "min-h-11" })}
              search={{ patientId: patient.id }}
              to="/appointments"
            >
              <CalendarPlus className="mr-1.5" size={16} />
              Agendar cita
            </Link>
          )}
          {canOpenEncounter && (
            <Link
              className={buttonVariants({
                variant: "outline",
                className: "min-h-11",
              })}
              to="/encounters"
            >
              <Plus className="mr-1.5" size={16} />
              Nueva atención
            </Link>
          )}
          {(onEdit || extraActions) && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    aria-label="Más acciones sobre el paciente"
                    className="min-h-11"
                    variant="outline"
                  >
                    Más acciones
                    <MoreVertical className="ml-1.5" size={15} />
                  </Button>
                }
              />
              <DropdownMenuContent align="end">
                {onEdit && (
                  <DropdownMenuItem onClick={onEdit}>
                    <Pencil size={14} />
                    Editar datos del paciente
                  </DropdownMenuItem>
                )}
                {extraActions}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>
    </header>
  );
}

/** Acción del menú «Más acciones», reutilizable desde la ficha. */
export function ProfileMenuItem({
  children,
  onSelect,
}: {
  children: React.ReactNode;
  onSelect: () => void;
}) {
  return (
    <DropdownMenuItem onClick={onSelect}>
      <Stethoscope size={14} />
      {children}
    </DropdownMenuItem>
  );
}
