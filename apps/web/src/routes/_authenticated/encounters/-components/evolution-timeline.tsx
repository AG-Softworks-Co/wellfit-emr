import { Badge } from "@ibt-his-platform/ui/components/badge";
import { useQuery } from "@tanstack/react-query";
import { Activity, FileText } from "lucide-react";

import { PersonAvatar } from "@/components/person-avatar";
import { orpc } from "@/utils/orpc";

/** Secciones SOAP, en el orden en que se leen. */
const SECTION_LABELS: Record<string, string> = {
  assessment: "Análisis",
  "assessment-plan": "Análisis y plan",
  objective: "Objetivo",
  plan: "Plan",
  subjective: "Subjetivo",
};

const DOCUMENT_TYPE_LABELS: Record<string, string> = {
  epicrisis: "Epicrisis",
  evolucion_medica: "Evolución médica",
  historia_clinica: "Historia clínica",
  nota_evolucion: "Nota de evolución",
  nota_enfermeria: "Nota de enfermería",
  registro_triage: "Registro de triaje",
  valoracion_inicial: "Valoración inicial",
};

const STATUS_LABELS: Record<string, string> = {
  archived: "Archivado",
  corrected: "Corregido",
  draft: "Borrador",
  signed: "Firmado",
  voided: "Anulado",
};

function formatMoment(value: Date | string): string {
  return new Date(value).toLocaleString("es-PE", {
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    month: "short",
    year: "numeric",
  });
}

/**
 * Cuánto hace, en palabras.
 *
 * Una hora absoluta obliga a restar mentalmente para saber si una nota es de
 * hace diez minutos o de anteayer, que es justo lo que se quiere saber al
 * recibir a un paciente.
 */
function relativeTime(value: Date | string): string {
  const minutes = Math.round((Date.now() - new Date(value).getTime()) / 60_000);
  if (minutes < 1) {
    return "hace instantes";
  }
  if (minutes < 60) {
    return `hace ${minutes} min`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `hace ${hours} h ${minutes % 60} min`;
  }
  const days = Math.floor(hours / 24);
  return days === 1 ? "hace 1 día" : `hace ${days} días`;
}

/**
 * Evolución clínica del episodio.
 *
 * Antes esto era una tabla de tipo, estado y fecha: para leer lo que el clínico
 * escribió había que abrir la historia completa del paciente y, al volver, se
 * salía del módulo de atenciones. La nota se lee aquí.
 *
 * Las constantes vitales que acompañan a cada nota son las observaciones que
 * referencian **esa versión** del documento, no las que caen cerca en el
 * tiempo: adivinar por proximidad atribuiría a una nota los signos de otra.
 */
export function EvolutionTimeline({ encounterId }: { encounterId: string }) {
  const { data, error, isLoading } = useQuery(
    orpc.clinicalDocuments.timeline.queryOptions({
      input: { encounterId, limit: 50 },
    })
  );

  const entries = data?.entries ?? [];

  if (isLoading) {
    return <p className="text-muted-foreground text-sm">Cargando evolución…</p>;
  }

  if (error) {
    return (
      <div className="rounded-sm border border-amber-300 bg-amber-50/80 px-3 py-2 text-amber-950 text-sm dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
        <p className="font-medium">No se pudo leer la evolución.</p>
        <p className="mt-1 text-xs">
          Puede que su cuenta no tenga acceso a los documentos de este episodio.
          Un vacío aquí no significaría que no se escribió nada.
        </p>
      </div>
    );
  }

  if (entries.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        Este episodio todavía no tiene notas de evolución. Registre la primera
        con «Nueva evolución».
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-baseline gap-2">
        <h3 className="font-semibold text-sm">Evolución clínica</h3>
        <Badge>
          {entries.length} {entries.length === 1 ? "registro" : "registros"}
        </Badge>
      </div>

      <ol className="space-y-0">
        {entries.map((entry, index) => (
          <li className="flex gap-3" key={entry.id}>
            <div className="flex flex-col items-center">
              <span
                className={`mt-1.5 flex size-6 shrink-0 items-center justify-center rounded-full ${
                  index === 0
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted text-muted-foreground"
                }`}
              >
                <FileText size={12} />
              </span>
              {index < entries.length - 1 ? (
                <span className="w-px flex-1 bg-border" />
              ) : null}
            </div>

            <div className="flex-1 pb-5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-sm">
                  {DOCUMENT_TYPE_LABELS[entry.documentType] ??
                    entry.documentType}
                </span>
                {index === 0 ? (
                  <Badge className="border-primary/30 bg-primary/10 text-primary">
                    Actual
                  </Badge>
                ) : null}
                <Badge
                  className={
                    entry.status === "signed"
                      ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-100"
                      : ""
                  }
                >
                  {STATUS_LABELS[entry.status] ?? entry.status}
                </Badge>
                {entry.versionNo === null ? null : (
                  <span className="text-muted-foreground text-xs">
                    v{entry.versionNo}
                  </span>
                )}
              </div>

              <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-muted-foreground text-xs">
                <span>{formatMoment(entry.createdAt)}</span>
                <span>·</span>
                <span>{relativeTime(entry.createdAt)}</span>
                {entry.authorName ? (
                  <>
                    <span>·</span>
                    <span className="inline-flex items-center gap-1.5">
                      <PersonAvatar name={entry.authorName} size="sm" />
                      {entry.authorName}
                    </span>
                  </>
                ) : null}
              </p>

              {entry.sections.length > 0 ? (
                <div className="mt-2 space-y-1.5">
                  {entry.sections.map((section) => (
                    <div key={section.code}>
                      <p className="font-medium text-[11px] text-muted-foreground uppercase tracking-wide">
                        {SECTION_LABELS[section.code] ?? section.code}
                      </p>
                      <p className="text-sm">{section.text}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="mt-2 text-muted-foreground text-xs">
                  Esta nota no tiene secciones registradas.
                </p>
              )}

              {entry.vitals.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {entry.vitals.map((vital) => (
                    <span
                      className="inline-flex items-center gap-1 rounded-sm border bg-muted/50 px-2 py-0.5 text-[11px]"
                      key={`${entry.id}-${vital.code}`}
                    >
                      <Activity className="text-muted-foreground" size={10} />
                      <span className="font-medium">{vital.label}</span>
                      <span className="tabular-nums">{vital.value}</span>
                      {vital.unit ? (
                        <span className="text-muted-foreground">
                          {vital.unit}
                        </span>
                      ) : null}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
