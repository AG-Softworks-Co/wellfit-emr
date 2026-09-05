import { Badge } from "@ibt-his-platform/ui/components/badge";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  Activity,
  Eye,
  FileCheck,
  FileText,
  FlaskConical,
  Mail,
  Paperclip,
  Pill,
  Scissors,
} from "lucide-react";

import { orpc } from "@/utils/orpc";

/**
 * `tab` y `tabLabel` van juntos a proposito.
 *
 * Derivar el nombre de la pestaña añadiendo una «s» al tipo producia
 * «prescripcións», «ordens» e «incapacidads»: en español la pluralización no
 * sale de concatenar, así que el nombre se escribe tal como aparece arriba.
 */
const TYPE_META: Record<
  string,
  { icon: typeof Activity; label: string; tab?: string; tabLabel?: string }
> = {
  attachment: {
    icon: Paperclip,
    label: "Anexo",
    tab: "attachments",
    tabLabel: "Anexos",
  },
  clinical_document: {
    icon: FileText,
    label: "Documento clínico",
    tab: "clinicalDocuments",
    tabLabel: "Documentos",
  },
  consent: {
    icon: FileCheck,
    label: "Consentimiento",
    tab: "consents",
    tabLabel: "Consentimientos",
  },
  diagnosis: {
    icon: Activity,
    label: "Diagnóstico",
    tab: "diagnoses",
    tabLabel: "Diagnósticos",
  },
  ihce_bundle: { icon: FileText, label: "Bundle IHCE" },
  incapacity_certificate: {
    icon: FileText,
    label: "Incapacidad",
    tab: "incapacityCertificates",
    tabLabel: "Incapacidades",
  },
  interconsultation: {
    icon: Mail,
    label: "Interconsulta",
    tab: "interconsultations",
    tabLabel: "Interconsultas",
  },
  medication_order: {
    icon: Pill,
    label: "Prescripción",
    tab: "medicationOrders",
    tabLabel: "Medicamentos",
  },
  observation: {
    icon: Eye,
    label: "Observación",
    tab: "observations",
    tabLabel: "Observaciones",
  },
  procedure_record: {
    icon: Scissors,
    label: "Procedimiento",
    tab: "procedures",
    tabLabel: "Procedimientos",
  },
  service_request: {
    icon: FlaskConical,
    label: "Orden",
    tab: "serviceRequests",
    tabLabel: "Órdenes",
  },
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

function dayKey(value: Date | string): string {
  return new Date(value).toLocaleDateString("es-PE", {
    day: "2-digit",
    month: "long",
    weekday: "long",
    year: "numeric",
  });
}

/**
 * Cronología del episodio.
 *
 * Las demás pestañas responden «qué diagnósticos tiene» o «qué se le recetó».
 * Ninguna responde «qué pasó en esta atención, en orden», que es la pregunta de
 * quien recibe un paciente y tiene treinta segundos para entenderlo.
 *
 * Muestra explícitamente cuánta historia queda fuera: acotar en silencio haría
 * pasar una parte por el todo, y quien lea daría por inexistente lo que solo
 * está en otro episodio.
 */
export function TimelineTab({
  encounterId,
  patientId,
}: {
  encounterId: string;
  patientId: string;
}) {
  const { data, error, isLoading } = useQuery(
    orpc.encounters.timeline.queryOptions({ input: { encounterId } })
  );

  const entries = data?.entries ?? [];

  const groups: { day: string; items: typeof entries }[] = [];
  for (const entry of entries) {
    const day = dayKey(entry.chronologyDate);
    const last = groups.at(-1);
    if (last?.day === day) {
      last.items.push(entry);
    } else {
      groups.push({ day, items: [entry] });
    }
  }

  return (
    <div className="max-w-3xl space-y-4">
      {isLoading ? (
        <p className="text-muted-foreground text-sm">Cargando cronología…</p>
      ) : null}

      {error ? (
        <div className="rounded-sm border border-amber-300 bg-amber-50/80 px-3 py-2 text-amber-950 text-sm dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
          <p className="font-medium">No se pudo leer la cronología.</p>
          <p className="mt-1 text-xs">
            Puede que su cuenta no tenga acceso a este episodio. Un vacío aquí
            no significaría que no se registró nada.
          </p>
        </div>
      ) : null}

      {!(isLoading || error) && entries.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          Este episodio todavía no tiene registros. Lo que se anote en las demás
          pestañas aparecerá aquí en orden.
        </p>
      ) : null}

      {groups.map((group) => (
        <section key={group.day}>
          <h3 className="mb-2 font-semibold text-muted-foreground text-xs uppercase tracking-wide">
            {group.day}
          </h3>
          <ol className="space-y-0">
            {group.items.map((entry, index) => {
              const meta = TYPE_META[entry.entityType];
              const Icon = meta?.icon ?? FileText;
              return (
                <li
                  className="flex gap-3"
                  key={`${entry.entityType}-${entry.entityId}`}
                >
                  <div className="flex flex-col items-center">
                    <span className="mt-1 flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                      <Icon size={12} />
                    </span>
                    {index < group.items.length - 1 ? (
                      <span className="w-px flex-1 bg-border" />
                    ) : null}
                  </div>
                  <div className="flex-1 pb-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-sm">{entry.title}</span>
                      <Badge>{meta?.label ?? entry.entityType}</Badge>
                      {entry.versionNo === null ? null : (
                        <span className="text-muted-foreground text-xs">
                          v{entry.versionNo}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-muted-foreground text-xs">
                      {formatMoment(entry.chronologyDate)} · {entry.status}
                    </p>
                    {meta?.tab ? (
                      <Link
                        className="mt-1 inline-block text-primary text-xs hover:underline"
                        params={{ encounterId }}
                        search={{ tab: meta.tab }}
                        to="/encounters/$encounterId"
                      >
                        Ver en {meta.tabLabel} →
                      </Link>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      ))}

      {data && data.unlinkedCount > 0 ? (
        <div className="rounded-sm border bg-muted/40 px-3 py-2 text-xs">
          Este paciente tiene {data.unlinkedCount} registro
          {data.unlinkedCount === 1 ? "" : "s"} más en otros episodios o sin
          episodio asociado.{" "}
          <Link
            className="text-primary hover:underline"
            params={{ patientId }}
            to="/patients/$patientId"
          >
            Ver la historia completa →
          </Link>
        </div>
      ) : null}
    </div>
  );
}
