import {
  normalizeForComparison,
  uniqueBy,
} from "@ibt-his-platform/api/clinical/text";
import { Card, CardContent } from "@ibt-his-platform/ui/components/card";
import { Skeleton } from "@ibt-his-platform/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, CreditCard, Phone } from "lucide-react";
import { useState } from "react";

import { PersonAvatar } from "@/components/person-avatar";
import {
  allergenLabel,
  isAllergyVerifiable,
  isNonDrugAllergen,
} from "@/lib/allergen-label";
import { sexLabel } from "@/lib/clinical-labels";
import { formatAge } from "@/utils/age";
import { orpc } from "@/utils/orpc";

import { PatientEpisodesDialog } from "./patient-episodes-dialog";

function formatDate(value: Date | string): string {
  return new Date(value).toLocaleDateString("es-PE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

/**
 * Cabecera del paciente dentro de la atención.
 *
 * Reúne lo que hay que saber antes de tocar nada: quién es, qué alergias tiene
 * y con qué entidad viene. La alergia va aquí y no en su pestaña porque el
 * momento de enterarse es al abrir la atención, no cuando alguien se acuerda de
 * ir a mirar.
 *
 * Cada dato ausente se dice ausente. Un guion en «Teléfono» significa que no
 * está registrado; dejar el hueco en blanco haría pensar que no se cargó.
 */
export function EncounterPatientHeader({
  encounterId,
  patientId,
}: {
  encounterId: string;
  patientId: string;
}) {
  const [episodesOpen, setEpisodesOpen] = useState(false);

  const { data: patient, isLoading } = useQuery({
    ...orpc.patients.get.queryOptions({ input: { id: patientId } }),
    enabled: Boolean(patientId),
  });

  const { data: allergies } = useQuery({
    ...orpc.clinicalRecords.listAllergies.queryOptions({
      input: { patientId },
    }),
    enabled: Boolean(patientId),
  });

  const { data: contacts } = useQuery({
    ...orpc.patientContacts.list.queryOptions({
      input: { limit: 5, offset: 0, patientId },
    }),
    enabled: Boolean(patientId),
  });

  const { data: coverage } = useQuery({
    ...orpc.coverage.list.queryOptions({
      input: { limit: 5, offset: 0, patientId },
    }),
    enabled: Boolean(patientId),
  });

  if (isLoading) {
    return (
      <Card>
        <CardContent className="flex items-center gap-4 py-4">
          <Skeleton className="size-16 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-5 w-64" />
            <Skeleton className="h-4 w-80" />
          </div>
        </CardContent>
      </Card>
    );
  }

  if (!patient) {
    return null;
  }

  // Se pinta una insignia por alergia distinta, no por fila. La misma alergia
  // registrada dos veces son dos filas y un solo hecho clínico; dos insignias
  // idénticas no dicen nada más y quitan sitio a las que sí.
  const activeAllergies = uniqueBy(
    (allergies ?? []).filter((allergy) => allergy.status === "active"),
    (allergy) =>
      `${normalizeForComparison(allergenLabel(allergy))}|${normalizeForComparison(allergy.reactionText ?? "")}`
  );
  const phone = contacts?.items.find((contact) => contact.phone)?.phone ?? null;
  const policy = coverage?.items.at(0) ?? null;
  const fullName = [
    patient.firstName,
    patient.middleName,
    patient.lastName1,
    patient.lastName2,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <Card>
      <CardContent className="flex flex-col gap-4 py-4 lg:flex-row lg:items-start">
        <PersonAvatar
          name={`${patient.firstName} ${patient.lastName1}`}
          sexAtBirth={patient.sexAtBirth}
          size="lg"
        />

        <div className="min-w-0 flex-1 space-y-2">
          <h2 className="font-semibold text-lg">{fullName}</h2>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground text-xs">
            <span>
              {patient.primaryDocumentType} {patient.primaryDocumentNumber}
            </span>
            <span>
              {formatAge(patient.birthDate)} ({formatDate(patient.birthDate)})
            </span>
            <span>{sexLabel(patient.sexAtBirth).label}</span>
          </div>

          {activeAllergies.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              {activeAllergies.map((allergy) => (
                <span
                  className="inline-flex items-center gap-1.5 rounded-sm border border-red-300 bg-red-50 px-2 py-1 font-medium text-[11px] text-red-800 dark:border-red-900 dark:bg-red-950/60 dark:text-red-200"
                  key={allergy.id}
                >
                  <AlertTriangle size={12} />
                  Alergia conocida: {allergenLabel(allergy)}
                  {allergy.reactionText ? ` (${allergy.reactionText})` : ""}
                  {/*
                    Tres casos, no dos. Codificada: el sistema la vigila y no
                    hace falta decir nada. Sin codificar: se ve pero no se
                    coteja, y callarlo dejaria creer que la vigila. No
                    farmacologica: tampoco coteja, pero **esta bien
                    clasificada** — pedir que se recodifique un dato correcto
                    entrena a ignorar el aviso, y entonces deja de avisar el que
                    si importa.
                  */}
                  {isAllergyVerifiable(allergy.codeSystem) ? null : (
                    <span className="font-normal opacity-80">
                      {isNonDrugAllergen(allergy.codeSystem)
                        ? " · no farmacológica"
                        : " · sin codificar: no se comprueba al prescribir"}
                    </span>
                  )}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-muted-foreground text-xs">
              Sin alergias activas registradas.
            </p>
          )}
        </div>

        <div className="flex shrink-0 flex-col gap-3 border-t pt-3 text-xs lg:border-t-0 lg:border-l lg:pt-0 lg:pl-6">
          <div>
            <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <Phone size={11} />
              Teléfono
            </p>
            <p className="font-medium">{phone ?? "—"}</p>
          </div>
          <div>
            <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <CreditCard size={11} />
              Entidad
            </p>
            <p className="font-medium">
              {policy ? (policy.policyNumber ?? policy.affiliateType) : "—"}
            </p>
          </div>
          {/*
            Antes esto llevaba al modulo de Pacientes, y el camino de vuelta era
            la lista de pacientes: quien estaba atendiendo perdia el hilo de la
            atencion abierta. Lo que hace falta en ese momento es «que mas le ha
            pasado a esta persona», y cada respuesta es otra atencion.
          */}
          <button
            className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
            onClick={() => setEpisodesOpen(true)}
            type="button"
          >
            Ver otras atenciones
            <ArrowRight size={12} />
          </button>
        </div>
      </CardContent>

      <PatientEpisodesDialog
        currentEncounterId={encounterId}
        onOpenChange={setEpisodesOpen}
        open={episodesOpen}
        patientId={patientId}
      />
    </Card>
  );
}
