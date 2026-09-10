import { Badge } from "@ibt-his-platform/ui/components/badge";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@ibt-his-platform/ui/components/dialog";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ShieldCheck } from "lucide-react";

import { orpc } from "@/utils/orpc";

type RecordEntityType =
  | "diagnosis"
  | "observation"
  | "procedure_record"
  | "allergy_intolerance"
  | "interconsultation";

/*
  Tres claves para dos campos, igual que en `record-revision.ts` del servidor y
  por lo mismo: las revisiones anteriores a la 0033 llevan `diagnosisType` y
  `certainty` dentro de su payload, van encadenadas por hash y no se reescriben.
  Si se quitan de aqui, esas revisiones se muestran con el nombre crudo del
  campo.
*/
const FIELD_LABELS: Record<string, string> = {
  certainty: "Certeza (retirado)",
  code: "Código",
  codeSystem: "Sistema",
  criticality: "Criticidad",
  procedureCode: "Código de procedimiento",
  description: "Descripción",
  diagnosisCertainty: "Certeza diagnóstica",
  diagnosisType: "Certeza diagnóstica (nombre anterior)",
  observationType: "Tipo",
  onsetAt: "Inicio",
  performedAt: "Realizado",
  performerId: "Profesional",
  rank: "Orden",
  reactionText: "Reacción",
  responseDocumentId: "Documento de respuesta",
  status: "Estado",
  substanceCode: "Sustancia",
  valueNum: "Valor numérico",
  valueText: "Valor",
  valueUnit: "Unidad",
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

function formatValue(value: unknown): string {
  if (value === null || value === undefined || value === "") {
    return "—";
  }
  return String(value);
}

/**
 * Historial de un registro clínico.
 *
 * Muestra la secuencia de revisiones y, sobre todo, **si la cadena está
 * intacta**: un historial presentado sin esa verificación daría una sensación
 * de garantía que no está comprobada, que es peor que no mostrarlo.
 */
export function RecordHistoryDialog({
  entityId,
  entityType,
  onOpenChange,
  open,
  title,
}: {
  entityId: string | null;
  entityType: RecordEntityType;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  title: string;
}) {
  const { data, error, isLoading } = useQuery({
    ...orpc.clinicalRecords.recordHistory.queryOptions({
      input: { entityId: entityId ?? "", entityType },
    }),
    enabled: open && Boolean(entityId),
  });

  const revisions = data?.revisions ?? [];

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        <DialogTitle>{title}</DialogTitle>

        {isLoading ? (
          <p className="text-muted-foreground text-sm">Cargando historial…</p>
        ) : null}

        {error ? (
          <div className="rounded-sm border border-amber-300 bg-amber-50/80 px-3 py-2 text-amber-950 text-sm dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
            <p className="font-medium">No se pudo leer el historial.</p>
            <p className="mt-1 text-xs">
              Puede que su cuenta no tenga acceso a este registro. Un vacío aquí
              no significaría que nunca se corrigió.
            </p>
          </div>
        ) : null}

        {/*
          Sin revisiones no se afirma nada: una cadena vacía se verifica sola,
          y decir «íntegra» ahí daría por comprobado justo lo que no existe.
        */}
        {data && revisions.length > 0 ? (
          <div
            className={`flex items-start gap-2 rounded-sm border px-3 py-2 text-xs ${
              data.chainIntact
                ? "border-emerald-300 bg-emerald-50/80 text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-100"
                : "border-red-400 bg-red-50 text-red-950 dark:border-red-800 dark:bg-red-950/50 dark:text-red-50"
            }`}
          >
            {data.chainIntact ? (
              <ShieldCheck className="mt-0.5 shrink-0" size={14} />
            ) : (
              <AlertTriangle className="mt-0.5 shrink-0" size={14} />
            )}
            <div>
              <p className="font-medium">
                {data.chainIntact
                  ? "Cadena íntegra"
                  : "La cadena presenta problemas"}
              </p>
              <p className="mt-0.5">
                {data.chainIntact
                  ? "Cada revisión enlaza con la anterior y su contenido coincide con su hash."
                  : "El historial fue alterado o está incompleto. Repórtelo antes de usar este registro."}
              </p>
              {data.problems.map((problem) => (
                <p
                  className="mt-1"
                  key={`${problem.code}-${problem.revisionNo}`}
                >
                  • {problem.message}
                </p>
              ))}
            </div>
          </div>
        ) : null}

        <ol className="space-y-0">
          {revisions
            .slice()
            .reverse()
            .map((revision, index) => (
              <li className="flex gap-3" key={revision.id}>
                <div className="flex flex-col items-center">
                  <span
                    className={`mt-1.5 size-2.5 shrink-0 rounded-full ${
                      index === 0 ? "bg-emerald-500" : "bg-muted-foreground/40"
                    }`}
                  />
                  {index < revisions.length - 1 ? (
                    <span className="w-px flex-1 bg-border" />
                  ) : null}
                </div>
                <div className="flex-1 pb-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge>Revisión {revision.revisionNo}</Badge>
                    <span className="font-medium text-sm">
                      {revision.changeSummary}
                    </span>
                    {index === 0 ? (
                      <span className="text-muted-foreground text-xs">
                        vigente
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-0.5 text-muted-foreground text-xs">
                    {formatMoment(revision.occurredAt)}
                  </p>
                  {revision.changeReason ? (
                    <p className="mt-1 text-sm">«{revision.changeReason}»</p>
                  ) : null}

                  <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
                    {Object.entries(revision.payload).map(([field, value]) => (
                      <div className="contents" key={field}>
                        <dt
                          className={
                            revision.changedFields.includes(field)
                              ? "font-medium text-foreground"
                              : "text-muted-foreground"
                          }
                        >
                          {FIELD_LABELS[field] ?? field}
                        </dt>
                        <dd
                          className={
                            revision.changedFields.includes(field)
                              ? "font-medium"
                              : "text-muted-foreground"
                          }
                        >
                          {formatValue(value)}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
              </li>
            ))}
        </ol>

        {!(isLoading || error) && revisions.length === 0 ? (
          <div className="rounded-sm border border-amber-300 bg-amber-50/80 px-3 py-2 text-amber-950 text-sm dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
            <p className="font-medium">Sin historial verificable</p>
            <p className="mt-1 text-xs">
              Este registro se creó antes de activarse el versionado, así que no
              hay cadena que comprobar. Su primera corrección abrirá el
              historial a partir del valor actual.
            </p>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
