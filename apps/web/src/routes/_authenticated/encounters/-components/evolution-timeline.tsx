import { Badge } from "@ibt-his-platform/ui/components/badge";
import { Button } from "@ibt-his-platform/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@ibt-his-platform/ui/components/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@ibt-his-platform/ui/components/select";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  Eye,
  FileText,
  ListFilter,
  MoreVertical,
} from "lucide-react";
import { useState } from "react";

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
  nota_enfermeria: "Nota de enfermería",
  nota_evolucion: "Nota de evolución",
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

/** Constantes vitales conocidas, con su nombre corto y su unidad habitual. */
const VITAL_LABELS: Record<string, string> = {
  "8302-2": "Talla",
  "8310-5": "T",
  "8462-4": "TA diastólica",
  "8480-6": "TA",
  "8867-4": "FC",
  "9279-1": "FR",
  "2339-0": "Glucemia",
  "2708-6": "SpO₂",
  "29463-7": "Peso",
};

function formatDay(value: Date | string): string {
  return new Date(value).toLocaleDateString("es-PE", {
    day: "numeric",
    month: "numeric",
    year: "numeric",
  });
}

function formatTime(value: Date | string): string {
  return new Date(value).toLocaleTimeString("es-PE", {
    hour: "2-digit",
    minute: "2-digit",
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
    return `Hace ${minutes} min`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `Hace ${hours} h ${minutes % 60} min`;
  }
  const days = Math.floor(hours / 24);
  return days === 1 ? "Hace 1 día" : `Hace ${days} días`;
}

interface Entry {
  authorName: string | null;
  createdAt: Date;
  documentType: string;
  id: string;
  sections: { code: string; text: string }[];
  signedAt: Date | null;
  status: string;
  versionNo: number | null;
  vitals: { code: string; label: string; unit: string | null; value: string }[];
}

function EntryDetail({ entry }: { entry: Entry }) {
  return (
    <div className="space-y-2">
      {entry.sections.map((section) => (
        <div key={section.code}>
          <p className="font-medium text-[11px] text-muted-foreground uppercase tracking-wide">
            {SECTION_LABELS[section.code] ?? section.code}
          </p>
          <p className="whitespace-pre-line text-sm">{section.text}</p>
        </div>
      ))}
    </div>
  );
}

/**
 * Evolución clínica del episodio.
 *
 * Es la vista de entrada de la atención: lo primero que hay que leer al recibir
 * a un paciente es qué le pasa, en orden y con las palabras del clínico.
 *
 * Antes esto era una tabla de tipo, estado y fecha: para leer lo que se escribió
 * había que abrir la historia completa del paciente y, al volver, se salía del
 * módulo de atenciones.
 *
 * Las constantes vitales que acompañan a cada nota son las observaciones que
 * referencian **esa versión** del documento, no las que caen cerca en el
 * tiempo: adivinar por proximidad atribuiría a una nota los signos de otra.
 */
export function EvolutionTimeline({ encounterId }: { encounterId: string }) {
  const [newestFirst, setNewestFirst] = useState(true);
  const [onlySigned, setOnlySigned] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);

  const { data, error, isLoading } = useQuery(
    orpc.clinicalDocuments.timeline.queryOptions({
      input: { encounterId, limit: 50 },
    })
  );

  const all = (data?.entries ?? []) as Entry[];
  const entries = all
    .filter((entry) => (onlySigned ? entry.status === "signed" : true))
    .slice()
    .sort((a, b) => {
      const diff =
        new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      return newestFirst ? -diff : diff;
    });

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

  if (all.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        Este episodio todavía no tiene notas de evolución. Registre la primera
        con «Nueva evolución».
      </p>
    );
  }

  return (
    <div className="rounded-md border bg-card">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
        <div className="flex items-baseline gap-2">
          <h3 className="font-semibold text-base">Evolución clínica</h3>
          <Badge>
            {all.length} {all.length === 1 ? "registro" : "registros"}
          </Badge>
        </div>

        <div className="flex items-center gap-2">
          <Select
            onValueChange={(value) => setNewestFirst(value === "desc")}
            value={newestFirst ? "desc" : "asc"}
          >
            <SelectTrigger aria-label="Orden" className="w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="desc">Más recientes primero</SelectItem>
              <SelectItem value="asc">Más antiguas primero</SelectItem>
            </SelectContent>
          </Select>

          {/*
            Un botón que solo abre un panel de filtros sin filtrar nada sería
            decorado. Este alterna el único filtro que la evolución necesita de
            verdad: ver solo lo firmado.
          */}
          <Button
            aria-label="Ver solo notas firmadas"
            aria-pressed={onlySigned}
            onClick={() => setOnlySigned((value) => !value)}
            size="icon"
            variant={onlySigned ? "default" : "outline"}
          >
            <ListFilter size={15} />
          </Button>
        </div>
      </header>

      {entries.length === 0 ? (
        <p className="px-4 py-6 text-muted-foreground text-sm">
          Ninguna nota está firmada todavía. Quite el filtro para ver los
          borradores.
        </p>
      ) : null}

      <ol className="divide-y">
        {entries.map((entry, index) => {
          const isCurrent = newestFirst
            ? index === 0
            : index === entries.length - 1;
          const open = expanded === entry.id;

          return (
            <li className="flex gap-4 px-4 py-4" key={entry.id}>
              {/* Columna de fecha: la hora manda en una evolución. */}
              <div className="w-24 shrink-0 text-xs">
                <p className="font-medium">{formatDay(entry.createdAt)}</p>
                <p className="font-semibold text-sm">
                  {formatTime(entry.createdAt)}
                </p>
                <p className="mt-0.5 text-primary">
                  {relativeTime(entry.createdAt)}
                </p>
              </div>

              <div className="flex flex-col items-center pt-1">
                <span
                  className={`size-3 shrink-0 rounded-full border-2 ${
                    isCurrent
                      ? "border-primary bg-background"
                      : "border-muted-foreground/40 bg-background"
                  }`}
                />
                {index < entries.length - 1 ? (
                  <span className="mt-1 w-px flex-1 bg-border" />
                ) : null}
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-sm">
                        {DOCUMENT_TYPE_LABELS[entry.documentType] ??
                          entry.documentType}
                      </span>
                      {isCurrent ? (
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
                    <p className="mt-0.5 text-muted-foreground text-xs">
                      {entry.authorName ?? "Autor no registrado"}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      onClick={() => setExpanded(open ? null : entry.id)}
                      size="sm"
                      variant="outline"
                    >
                      <Eye size={13} />
                      <span className="ml-1.5">
                        {open ? "Ocultar" : "Ver detalle"}
                      </span>
                    </Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <Button
                            aria-label="Acciones de la nota"
                            size="icon-xs"
                            variant="ghost"
                          >
                            <MoreVertical size={15} />
                          </Button>
                        }
                      />
                      <DropdownMenuContent align="end" className="w-56">
                        <DropdownMenuItem
                          onClick={() => setExpanded(open ? null : entry.id)}
                        >
                          <FileText size={14} />
                          {open ? "Ocultar contenido" : "Ver contenido"}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>

                {entry.sections.length > 0 ? (
                  <div className="mt-2">
                    {open ? (
                      <EntryDetail entry={entry} />
                    ) : (
                      <p className="line-clamp-3 whitespace-pre-line text-sm">
                        {entry.sections.map((s) => s.text).join(" ")}
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="mt-2 text-muted-foreground text-xs">
                    Esta nota no tiene secciones registradas.
                  </p>
                )}

                {entry.vitals.length > 0 ? (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {entry.vitals.map((vital) => (
                      <span
                        className="inline-flex items-center gap-1.5 rounded-sm border bg-muted/40 px-2 py-1 text-[11px]"
                        key={`${entry.id}-${vital.code}`}
                      >
                        <Activity className="text-muted-foreground" size={11} />
                        <span className="font-medium">
                          {VITAL_LABELS[vital.code] ?? vital.label}
                        </span>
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
          );
        })}
      </ol>
    </div>
  );
}
