import { Badge } from "@ibt-his-platform/ui/components/badge";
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
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, BedDouble } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { orpc } from "@/utils/orpc";

const CLASS_LABELS: Record<string, string> = {
  AMB: "Ambulatorio",
  EMER: "Emergencia",
  IMP: "Hospitalización",
  OBSENC: "Observación",
};

function formatStay(minutes: number): string {
  if (minutes < 60) {
    return `${minutes} min`;
  }
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours < 24) {
    return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
  }
  const days = Math.floor(hours / 24);
  return `${days} d ${hours % 24} h`;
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
 * Recorrido del paciente dentro del episodio, y el traslado.
 *
 * Existe para dar alternativa visible al «cerrar y reagendar»: mover a un
 * paciente de urgencias a UCI es un traslado sobre el mismo episodio, no un
 * cierre. Sin esta pantalla la petición del botón de cerrar vuelve siempre,
 * porque no habría otra forma de hacerlo.
 */
export function LocationTimelineTab({
  encounterId,
  siteId,
}: {
  encounterId: string;
  siteId: string;
}) {
  const queryClient = useQueryClient();
  const [toServiceUnitId, setToServiceUnitId] = useState("");
  const [toLocationId, setToLocationId] = useState("");
  const [toClass, setToClass] = useState("");
  const [reason, setReason] = useState("");

  const { data, error, isLoading } = useQuery(
    orpc.encounterLocations.list.queryOptions({ input: { encounterId } })
  );

  const { data: units } = useQuery(
    orpc.facilities.listServiceUnits.queryOptions({
      input: { limit: 50, offset: 0, siteId },
    })
  );

  const { data: beds } = useQuery({
    ...orpc.encounterLocations.listLocations.queryOptions({
      input: {
        onlyAvailable: true,
        serviceUnitId: toServiceUnitId || undefined,
        siteId,
      },
    }),
    enabled: Boolean(toServiceUnitId),
  });

  const { data: preview } = useQuery({
    ...orpc.encounterLocations.previewTransfer.queryOptions({
      input: {
        encounterId,
        toEncounterClass: toClass ? (toClass as "AMB") : null,
        toLocationId: toLocationId || null,
        toServiceUnitId,
      },
    }),
    enabled: Boolean(toServiceUnitId),
  });

  const transfer = useMutation({
    ...orpc.encounterLocations.transfer.mutationOptions(),
    onError: (error: Error) => toast.error(error.message),
    onSuccess: () => {
      toast.success("Traslado registrado. El episodio sigue abierto.");
      queryClient.invalidateQueries();
      setToServiceUnitId("");
      setToLocationId("");
      setToClass("");
      setReason("");
    },
  });

  const periods = data?.periods ?? [];
  const canSubmit =
    Boolean(toServiceUnitId) && reason.trim().length > 0 && !preview?.error;

  return (
    <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
      <div className="space-y-3">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="font-semibold text-sm">Recorrido del episodio</h3>
          {periods.length > 0 ? (
            <span className="text-muted-foreground text-xs">
              {periods.length} tramo{periods.length === 1 ? "" : "s"}
            </span>
          ) : null}
        </div>

        {isLoading ? (
          <p className="text-muted-foreground text-sm">Cargando…</p>
        ) : null}

        {error ? (
          <div className="rounded-sm border border-amber-300 bg-amber-50/80 px-3 py-2 text-amber-950 text-sm dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
            <p className="font-medium">No se pudo leer el recorrido.</p>
            <p className="mt-1 text-xs">
              Puede que su cuenta no tenga acceso a este episodio. Un vacío aquí
              no significaría que el paciente no se ha trasladado.
            </p>
          </div>
        ) : null}
        {!(isLoading || error) && periods.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            Este episodio aún no tiene tramos registrados. El primer traslado
            abre el recorrido.
          </p>
        ) : null}

        <ol className="space-y-0">
          {periods.map((period, index) => (
            <li className="flex gap-3" key={period.id}>
              <div className="flex flex-col items-center">
                <span
                  className={`mt-1.5 size-2.5 shrink-0 rounded-full ${
                    period.endedAt === null
                      ? "bg-emerald-500"
                      : "bg-muted-foreground/40"
                  }`}
                />
                {index < periods.length - 1 ? (
                  <span className="w-px flex-1 bg-border" />
                ) : null}
              </div>
              <div className="flex-1 pb-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-sm">
                    {period.serviceUnitName ?? "Servicio"}
                  </span>
                  {period.locationCode ? (
                    <Badge className="gap-1">
                      <BedDouble size={11} />
                      {period.locationCode}
                    </Badge>
                  ) : null}
                  {period.endedAt === null ? (
                    <Badge className="border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-100">
                      Actual
                    </Badge>
                  ) : null}
                </div>
                <p className="mt-0.5 text-muted-foreground text-xs">
                  {formatMoment(period.startedAt)}
                  {period.endedAt
                    ? ` → ${formatMoment(period.endedAt)}`
                    : " → en curso"}
                  {" · "}
                  <span className="tabular-nums">
                    {formatStay(period.minutes)}
                  </span>
                </p>
                {period.reason ? (
                  <p className="mt-1 text-xs">{period.reason}</p>
                ) : null}
              </div>
            </li>
          ))}
        </ol>
      </div>

      <div className="space-y-3 rounded-sm border p-4">
        <div>
          <h3 className="font-semibold text-sm">Trasladar</h3>
          <p className="mt-0.5 text-muted-foreground text-xs">
            Cambiar de servicio, cama o nivel de atención. El episodio no se
            cierra y la medicación activa continúa.
          </p>
        </div>

        <div className="space-y-1">
          <Label htmlFor="tr-unit">Servicio destino *</Label>
          <Select
            onValueChange={(value) => {
              setToServiceUnitId(value as string);
              setToLocationId("");
            }}
            value={toServiceUnitId}
          >
            <SelectTrigger id="tr-unit">
              <SelectValue placeholder="Seleccionar servicio..." />
            </SelectTrigger>
            <SelectContent>
              {(units?.serviceUnits ?? []).map((unit) => (
                <SelectItem key={unit.id} value={unit.id}>
                  {unit.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1">
          <Label htmlFor="tr-bed">Cama o sala</Label>
          <Select
            onValueChange={(value) => setToLocationId(value as string)}
            value={toLocationId}
          >
            <SelectTrigger disabled={!toServiceUnitId} id="tr-bed">
              <SelectValue placeholder="Sin cama asignada" />
            </SelectTrigger>
            <SelectContent>
              {(beds?.locations ?? []).map((bed) => (
                <SelectItem key={bed.id} value={bed.id}>
                  {bed.code} — {bed.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {toServiceUnitId && (beds?.locations ?? []).length === 0 ? (
            <p className="text-muted-foreground text-xs">
              Este servicio no tiene camas libres registradas.
            </p>
          ) : null}
        </div>

        <div className="space-y-1">
          <Label htmlFor="tr-class">Nivel de atención</Label>
          <Select
            onValueChange={(value) => setToClass(value as string)}
            value={toClass}
          >
            <SelectTrigger id="tr-class">
              <SelectValue placeholder="Mantener el actual" />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(CLASS_LABELS).map(([code, label]) => (
                <SelectItem key={code} value={code}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1">
          <Label htmlFor="tr-reason">Motivo del traslado *</Label>
          <Input
            id="tr-reason"
            onChange={(event) => setReason(event.target.value)}
            placeholder="Indicación de hospitalización, disponibilidad de cama…"
            value={reason}
          />
        </div>

        {preview?.error ? (
          <p className="rounded-sm border border-amber-300 bg-amber-50/80 px-3 py-2 text-amber-950 text-xs dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
            {preview.error}
          </p>
        ) : null}

        {preview && !preview.error ? (
          <p className="rounded-sm bg-muted/60 px-3 py-2 text-xs">
            {preview.summary}
          </p>
        ) : null}

        <Button
          className="w-full"
          disabled={!canSubmit || transfer.isPending}
          onClick={() =>
            transfer.mutate({
              encounterId,
              reason: reason.trim(),
              toEncounterClass: toClass ? (toClass as "AMB") : null,
              toLocationId: toLocationId || null,
              toServiceUnitId,
            })
          }
          size="sm"
        >
          <ArrowRight size={14} />
          <span className="ml-2">Registrar traslado</span>
        </Button>
      </div>
    </div>
  );
}
