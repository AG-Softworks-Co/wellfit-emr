import { Button } from "@ibt-his-platform/ui/components/button";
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
import { AlertTriangle, LogOut } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { PractitionerSelect } from "@/components/practitioner-select";
import { orpc } from "@/utils/orpc";

function formatStay(minutes: number): string {
  if (minutes < 60) {
    return `${minutes} min`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const rest = minutes % 60;
    return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
  }
  return `${Math.floor(hours / 24)} d ${hours % 24} h`;
}

function formatMoment(value: Date | string): string {
  return new Date(value).toLocaleString("es-PE", {
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    month: "short",
  });
}

/**
 * Alta del episodio.
 *
 * Es la contraparte del traslado: el traslado nunca cierra (R—02), el alta
 * siempre. Al obligar a elegir un destino tipificado, el cierre deja de ser un
 * botón sin significado y pasa a decir a dónde fue el paciente — que es lo que
 * después alimenta el censo, la estancia y la contrarreferencia.
 */
export function DischargeTab({
  encounterId,
  endedAt,
  status,
}: {
  encounterId: string;
  endedAt: Date | string | null;
  status: string;
}) {
  const queryClient = useQueryClient();
  const [destinationCode, setDestinationCode] = useState("");
  const [note, setNote] = useState("");
  const [dischargedBy, setDischargedBy] = useState("");

  const { data: destinationsData } = useQuery(
    orpc.discharge.listDestinations.queryOptions({ input: {} })
  );

  const { data: preview } = useQuery({
    ...orpc.discharge.preview.queryOptions({
      input: { destinationCode, encounterId, note: note || null },
    }),
    enabled: Boolean(destinationCode),
  });

  const discharge = useMutation({
    ...orpc.discharge.discharge.mutationOptions(),
    onError: (mutationError: Error) => toast.error(mutationError.message),
    onSuccess: (result) => {
      toast.success(
        result.freedBed
          ? `Alta registrada. Cama liberada. Estancia: ${formatStay(result.stayMinutes)}.`
          : `Alta registrada. Estancia: ${formatStay(result.stayMinutes)}.`
      );
      queryClient.invalidateQueries();
      setDestinationCode("");
      setNote("");
    },
  });

  const destinations = destinationsData?.destinations ?? [];
  const selected = destinations.find((item) => item.code === destinationCode);
  const isClosed = status === "finished" || endedAt !== null;

  if (isClosed) {
    return (
      <div className="max-w-xl space-y-2 rounded-sm border p-4">
        <h3 className="font-semibold text-sm">Episodio cerrado</h3>
        <p className="text-muted-foreground text-sm">
          {endedAt
            ? `El alta se registró el ${formatMoment(endedAt)}.`
            : "Este episodio ya está cerrado."}
        </p>
        <p className="text-muted-foreground text-xs">
          Un episodio cerrado no se reabre. Si el paciente vuelve, se abre uno
          nuevo con su propia causa de consulta.
        </p>
      </div>
    );
  }

  const canSubmit =
    Boolean(destinationCode) &&
    Boolean(dischargedBy) &&
    (!selected?.requiresNote || note.trim().length > 0) &&
    !preview?.error;

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
      <div className="space-y-3 rounded-sm border p-4">
        <div>
          <h3 className="font-semibold text-sm">Dar de alta</h3>
          <p className="mt-0.5 text-muted-foreground text-xs">
            El alta cierra el episodio y libera la cama. Si el paciente solo
            cambia de servicio, use <strong>Recorrido</strong>: eso es un
            traslado y no debe cerrar nada.
          </p>
        </div>

        <div className="space-y-1">
          <Label htmlFor="dc-dest">Destino de egreso *</Label>
          <Select
            onValueChange={(value) => setDestinationCode(value as string)}
            value={destinationCode}
          >
            <SelectTrigger id="dc-dest">
              {/* El valor guardado es el código; el usuario debe leer el nombre. */}
              <SelectValue placeholder="Seleccionar destino...">
                {selected ? () => selected.displayName : undefined}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {destinations.map((item) => (
                <SelectItem key={item.code} value={item.code}>
                  {item.displayName}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {selected ? (
            <p className="text-muted-foreground text-xs">
              {selected.description}
            </p>
          ) : null}
        </div>

        <div className="space-y-1">
          <Label htmlFor="dc-note">
            Nota de egreso {selected?.requiresNote ? "*" : "(opcional)"}
          </Label>
          <Textarea
            id="dc-note"
            onChange={(event) => setNote(event.target.value)}
            placeholder="Condición al alta, indicaciones, control…"
            rows={4}
            value={note}
          />
        </div>

        <div className="space-y-1">
          <Label htmlFor="dc-by">Profesional que da el alta *</Label>
          <PractitionerSelect
            clearable={false}
            id="dc-by"
            onChange={setDischargedBy}
            placeholder="Seleccionar profesional..."
            value={dischargedBy}
          />
        </div>

        <Button
          className="w-full"
          disabled={!canSubmit || discharge.isPending}
          onClick={() =>
            discharge.mutate({
              destinationCode,
              dischargedBy,
              encounterId,
              note: note.trim() || null,
            })
          }
          size="sm"
        >
          <LogOut size={14} />
          <span className="ml-2">
            {discharge.isPending ? "Registrando…" : "Registrar alta"}
          </span>
        </Button>
      </div>

      <div className="space-y-3">
        {preview?.error ? (
          <div className="rounded-sm border border-amber-300 bg-amber-50/80 px-3 py-2 text-amber-950 text-sm dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
            <p className="font-medium">El alta no puede registrarse todavía.</p>
            <p className="mt-1 text-xs">{preview.error}</p>
          </div>
        ) : null}

        {preview && !preview.error ? (
          <div className="rounded-sm bg-muted/60 px-3 py-2 text-sm">
            <p className="font-medium">Al confirmar</p>
            <p className="mt-1 text-xs">{preview.summary}</p>
          </div>
        ) : null}

        {(preview?.warnings ?? []).map((warning) => (
          <div
            className="flex gap-2 rounded-sm border px-3 py-2 text-xs"
            key={warning}
          >
            <AlertTriangle className="mt-0.5 shrink-0" size={14} />
            <span>{warning}</span>
          </div>
        ))}

        {preview ? null : (
          <p className="text-muted-foreground text-sm">
            Elija un destino para ver qué cierra el alta y qué conviene revisar
            antes de confirmarla.
          </p>
        )}
      </div>
    </div>
  );
}
