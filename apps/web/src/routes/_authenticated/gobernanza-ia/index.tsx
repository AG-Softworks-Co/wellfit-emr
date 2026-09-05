import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@ibt-his-platform/ui/components/card";
import { Input } from "@ibt-his-platform/ui/components/input";
import { Label } from "@ibt-his-platform/ui/components/label";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Bot } from "lucide-react";
import { useState } from "react";

import { PageHeader } from "@/components/page-header";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import { orpc } from "@/utils/orpc";

const SURFACE_LABELS: Record<string, string> = {
  assistant_chat: "Asistente clínico",
  document_summary: "Resumen de documentos",
  patient_autofill: "Prellenado de paciente desde PDF",
};

const SURFACE_HINTS: Record<string, string> = {
  assistant_chat: "Respuestas del asistente sobre datos del paciente.",
  document_summary: "Resumen automático de un documento cargado.",
  patient_autofill:
    "Campos demográficos que el modelo propone al leer un PDF y que una persona confirma antes de guardar.",
};

const DECISION_LABELS: Record<string, string> = {
  accepted: "Sin cambios",
  edited: "Con correcciones",
  pending: "Sin revisar",
  rejected: "Descartadas",
};

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function percent(rate: number | null): string {
  if (rate === null) {
    return "—";
  }
  return `${Math.round(rate * 100)}%`;
}

export const Route = createFileRoute("/_authenticated/gobernanza-ia/")({
  beforeLoad: routeAccessBeforeLoad("/gobernanza-ia"),
  component: AiGovernancePage,
});

/**
 * Gobernanza de IA.
 *
 * Responde la pregunta que importa de una función asistida: no «qué dijo el
 * modelo» sino **qué hizo la persona con lo que dijo**. Una tasa de aceptación
 * muy alta con revisión instantánea es tan preocupante como una muy baja: la
 * primera sugiere que se acepta sin mirar, la segunda que la función estorba.
 */
function AiGovernancePage() {
  const [from, setFrom] = useState(
    isoDate(new Date(Date.now() - 30 * 24 * 60 * 60 * 1000))
  );
  const [to, setTo] = useState(isoDate(new Date()));

  const { data, error, isLoading } = useQuery(
    orpc.aiGovernance.surfaceStats.queryOptions({
      input: { from: new Date(from), to: new Date(`${to}T23:59:59`) },
    })
  );

  const surfaces = data?.surfaces ?? [];
  const conNada = surfaces.every((surface) => surface.total === 0);

  return (
    <div className="space-y-4">
      <PageHeader
        description="Qué propuso cada función asistida y qué decidió quien la revisó."
        icon={Bot}
        iconBgClass="bg-violet-100 text-violet-600"
        title="Gobernanza de IA"
      />

      <div className="px-6">
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label htmlFor="gov-from">Desde</Label>
            <Input
              id="gov-from"
              onChange={(event) => setFrom(event.target.value)}
              type="date"
              value={from}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="gov-to">Hasta</Label>
            <Input
              id="gov-to"
              onChange={(event) => setTo(event.target.value)}
              type="date"
              value={to}
            />
          </div>
        </div>
      </div>

      {error ? (
        <div className="px-6">
          <div className="rounded-sm border border-amber-300 bg-amber-50/80 px-3 py-2 text-amber-950 text-sm dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
            <p className="font-medium">No se pudo leer el registro.</p>
            <p className="mt-1 text-xs">
              Esta pantalla exige permiso de auditoría. Un vacío aquí no
              significaría que no se usó la IA.
            </p>
          </div>
        </div>
      ) : null}

      {isLoading ? (
        <p className="px-6 text-muted-foreground text-sm">Cargando…</p>
      ) : null}

      {!(isLoading || error) && conNada ? (
        <div className="px-6">
          <Card>
            <CardContent className="py-8 text-center">
              <p className="font-medium text-sm">
                No hay sugerencias en este periodo.
              </p>
              <p className="mt-1 text-muted-foreground text-xs">
                Cada vez que una función asistida proponga algo, quedará
                registrado aquí junto con lo que se decidió.
              </p>
            </CardContent>
          </Card>
        </div>
      ) : null}

      <div className="grid gap-4 px-6 md:grid-cols-2 xl:grid-cols-3">
        {surfaces
          .filter((surface) => surface.total > 0)
          .map((surface) => (
            <Card key={surface.surface}>
              <CardHeader>
                <CardTitle className="text-sm">
                  {SURFACE_LABELS[surface.surface] ?? surface.surface}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-muted-foreground text-xs">
                  {SURFACE_HINTS[surface.surface] ?? ""}
                </p>

                <div className="flex items-baseline gap-2">
                  <span className="font-semibold text-2xl tabular-nums">
                    {percent(surface.acceptanceRate)}
                  </span>
                  <span className="text-muted-foreground text-xs">
                    aceptadas sin cambios
                  </span>
                </div>
                <p className="text-muted-foreground text-xs">
                  Sobre {surface.reviewed} revisadas de {surface.total}{" "}
                  propuestas.
                  {surface.byDecision.pending > 0
                    ? ` ${surface.byDecision.pending} sin revisar ${
                        surface.byDecision.pending === 1
                          ? "no entra"
                          : "no entran"
                      } en el cálculo.`
                    : ""}
                </p>

                <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                  {Object.entries(surface.byDecision).map(([key, value]) => (
                    <div className="contents" key={key}>
                      <dt className="text-muted-foreground">
                        {DECISION_LABELS[key] ?? key}
                      </dt>
                      <dd className="text-right tabular-nums">{value}</dd>
                    </div>
                  ))}
                </dl>
              </CardContent>
            </Card>
          ))}
      </div>
    </div>
  );
}
