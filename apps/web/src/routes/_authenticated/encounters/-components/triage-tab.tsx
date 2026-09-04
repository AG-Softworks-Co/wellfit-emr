import { Button } from "@ibt-his-platform/ui/components/button";
import { Input } from "@ibt-his-platform/ui/components/input";
import { Label } from "@ibt-his-platform/ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@ibt-his-platform/ui/components/select";
import { Textarea } from "@ibt-his-platform/ui/components/textarea";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PlayCircle, Siren } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { PractitionerSelect } from "@/components/practitioner-select";
import { TriageBadge } from "@/components/triage-badge";
import { orpc } from "@/utils/orpc";

const PRIORITIES = [
  { code: "I", hint: "Atención inmediata, no admite espera" },
  { code: "II", hint: "Objetivo 15 minutos" },
  { code: "III", hint: "Objetivo 60 minutos" },
  { code: "IV", hint: "Objetivo 180 minutos" },
] as const;

function formatMoment(value: Date | string): string {
  return new Date(value).toLocaleString("es-PE", {
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    month: "short",
  });
}

/**
 * Triaje del episodio: clasificar, reclasificar e iniciar atención.
 *
 * Reclasificar no corrige la evaluación anterior — inserta una nueva. La
 * secuencia completa se muestra porque el deterioro de un paciente (III → I)
 * es justo lo que hay que poder auditar después.
 */
export function TriageTab({ encounterId }: { encounterId: string }) {
  const queryClient = useQueryClient();
  const [priority, setPriority] = useState("");
  const [assessedBy, setAssessedBy] = useState("");
  const [reasonText, setReasonText] = useState("");
  const [vitalsNote, setVitalsNote] = useState("");

  const { data, error, isLoading } = useQuery(
    orpc.emergency.history.queryOptions({ input: { encounterId } })
  );

  const assess = useMutation({
    ...orpc.emergency.assessTriage.mutationOptions(),
    onError: (mutationError: Error) => toast.error(mutationError.message),
    onSuccess: (result) => {
      toast.success(`Clasificado como prioridad ${result.priority}.`);
      queryClient.invalidateQueries();
      setPriority("");
      setReasonText("");
      setVitalsNote("");
    },
  });

  const startCare = useMutation({
    ...orpc.emergency.startCare.mutationOptions(),
    onError: (mutationError: Error) => toast.error(mutationError.message),
    onSuccess: () => {
      toast.success("Atención iniciada. El reloj de espera se detuvo.");
      queryClient.invalidateQueries();
    },
  });

  const assessments = data?.assessments ?? [];
  const current = assessments[0] ?? null;
  const canSubmit =
    Boolean(priority) && Boolean(assessedBy) && reasonText.trim().length > 0;

  return (
    <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
      <div className="space-y-3">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="font-semibold text-sm">Clasificaciones</h3>
          {assessments.length > 0 ? (
            <span className="text-muted-foreground text-xs">
              {assessments.length} evaluación
              {assessments.length === 1 ? "" : "es"}
            </span>
          ) : null}
        </div>

        {isLoading ? (
          <p className="text-muted-foreground text-sm">Cargando…</p>
        ) : null}

        {error ? (
          <div className="rounded-sm border border-amber-300 bg-amber-50/80 px-3 py-2 text-amber-950 text-sm dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
            <p className="font-medium">No se pudo leer el triaje.</p>
            <p className="mt-1 text-xs">
              Puede que su cuenta no tenga acceso a este episodio. Un vacío aquí
              no significaría que el paciente no fue clasificado.
            </p>
          </div>
        ) : null}

        {!(isLoading || error) && assessments.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            Este episodio aún no está clasificado. La primera evaluación lo
            coloca en la cola de emergencia.
          </p>
        ) : null}

        <ol className="space-y-0">
          {assessments.map((item, index) => (
            <li className="flex gap-3" key={item.id}>
              <div className="flex flex-col items-center">
                <span
                  className={`mt-1.5 size-2.5 shrink-0 rounded-full ${
                    index === 0 ? "bg-emerald-500" : "bg-muted-foreground/40"
                  }`}
                />
                {index < assessments.length - 1 ? (
                  <span className="w-px flex-1 bg-border" />
                ) : null}
              </div>
              <div className="flex-1 pb-4">
                <div className="flex flex-wrap items-center gap-2">
                  <TriageBadge priority={item.priority} />
                  {index === 0 ? (
                    <span className="text-muted-foreground text-xs">
                      vigente
                    </span>
                  ) : null}
                </div>
                <p className="mt-0.5 text-muted-foreground text-xs">
                  {formatMoment(item.assessedAt)}
                  {item.assessedByName ? ` · ${item.assessedByName}` : ""}
                  {item.targetMinutes === null
                    ? " · sin espera admisible"
                    : ` · objetivo ${item.targetMinutes} min`}
                </p>
                <p className="mt-1 text-sm">{item.reasonText}</p>
                {item.vitalsNote ? (
                  <p className="mt-1 text-muted-foreground text-xs">
                    {item.vitalsNote}
                  </p>
                ) : null}
                {item.startedCareAt ? (
                  <p className="mt-1 text-emerald-700 text-xs dark:text-emerald-300">
                    Atención iniciada {formatMoment(item.startedCareAt)}
                  </p>
                ) : null}
              </div>
            </li>
          ))}
        </ol>

        {current && !current.startedCareAt ? (
          <Button
            disabled={startCare.isPending}
            onClick={() => startCare.mutate({ encounterId })}
            size="sm"
            variant="outline"
          >
            <PlayCircle size={14} />
            <span className="ml-2">
              {startCare.isPending ? "Iniciando…" : "Iniciar atención"}
            </span>
          </Button>
        ) : null}
      </div>

      <div className="space-y-3 rounded-sm border p-4">
        <div>
          <h3 className="font-semibold text-sm">
            {current ? "Reclasificar" : "Clasificar"}
          </h3>
          <p className="mt-0.5 text-muted-foreground text-xs">
            {current
              ? "Una reclasificación no borra la anterior: se añade y queda la secuencia."
              : "La clasificación coloca al paciente en la cola con su objetivo de atención."}
          </p>
        </div>

        <div className="space-y-1">
          <Label htmlFor="tg-priority">Prioridad *</Label>
          <Select
            onValueChange={(value) => setPriority(value as string)}
            value={priority}
          >
            <SelectTrigger id="tg-priority">
              <SelectValue placeholder="Seleccionar prioridad..." />
            </SelectTrigger>
            <SelectContent>
              {PRIORITIES.map((level) => (
                <SelectItem key={level.code} value={level.code}>
                  {level.code} — {level.hint}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1">
          <Label htmlFor="tg-by">Profesional que clasifica *</Label>
          <PractitionerSelect
            clearable={false}
            id="tg-by"
            onChange={setAssessedBy}
            placeholder="Seleccionar profesional..."
            value={assessedBy}
          />
        </div>

        <div className="space-y-1">
          <Label htmlFor="tg-reason">Motivo de consulta *</Label>
          <Input
            id="tg-reason"
            onChange={(event) => setReasonText(event.target.value)}
            placeholder="Dolor torácico opresivo de 2 horas…"
            value={reasonText}
          />
        </div>

        <div className="space-y-1">
          <Label htmlFor="tg-vitals">Signos vitales</Label>
          <Textarea
            id="tg-vitals"
            onChange={(event) => setVitalsNote(event.target.value)}
            placeholder="PA 150/95, FC 104, SatO2 94%…"
            rows={3}
            value={vitalsNote}
          />
        </div>

        <Button
          className="w-full"
          disabled={!canSubmit || assess.isPending}
          onClick={() =>
            assess.mutate({
              assessedBy,
              encounterId,
              priority: priority as "I",
              reasonText: reasonText.trim(),
              vitalsNote: vitalsNote.trim() || null,
            })
          }
          size="sm"
        >
          <Siren size={14} />
          <span className="ml-2">
            {current ? "Registrar reclasificación" : "Registrar clasificación"}
          </span>
        </Button>
      </div>
    </div>
  );
}
