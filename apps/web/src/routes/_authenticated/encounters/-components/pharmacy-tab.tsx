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
import { Textarea } from "@ibt-his-platform/ui/components/textarea";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PackageCheck, Undo2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { PractitionerSelect } from "@/components/practitioner-select";
import { formatSolesFromCents } from "@/utils/money";
import { orpc } from "@/utils/orpc";

const STATUS_LABELS: Record<string, string> = {
  dispensed: "Dispensada",
  partially_returned: "Devolución parcial",
  returned: "Devuelta",
};

/** Reexportado: el formato de dinero vive en `utils/money`. */
const soles = formatSolesFromCents;

function formatMoment(value: Date | string): string {
  return new Date(value).toLocaleString("es-PE", {
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    month: "short",
  });
}

/**
 * Farmacia del episodio: dispensar contra la prescripción y devolver con causa.
 *
 * El formulario de devolución solo ofrece causas clínicas del catálogo — no hay
 * campo libre de motivo — porque una devolución sin causa clínica es la que
 * R—03 prohíbe, y la forma de impedirla es no ofrecerla.
 */
export function PharmacyTab({
  encounterId,
  encounterStatus,
}: {
  encounterId: string;
  encounterStatus: string;
}) {
  const queryClient = useQueryClient();
  const [orderId, setOrderId] = useState("");
  const [quantity, setQuantity] = useState("");
  const [unit, setUnit] = useState("");
  const [lotNumber, setLotNumber] = useState("");
  const [unitCost, setUnitCost] = useState("");
  const [dispensedBy, setDispensedBy] = useState("");

  const [returnFor, setReturnFor] = useState<string | null>(null);
  const [returnQuantity, setReturnQuantity] = useState("");
  const [reasonCode, setReasonCode] = useState("");
  const [returnNote, setReturnNote] = useState("");
  const [returnedBy, setReturnedBy] = useState("");

  const { data, error, isLoading } = useQuery(
    orpc.medicationDispenses.listByEncounter.queryOptions({
      input: { encounterId },
    })
  );

  const { data: orders } = useQuery(
    orpc.medicationOrders.list.queryOptions({
      input: { encounterId, limit: 50, offset: 0 },
    })
  );

  const { data: reasonsData } = useQuery(
    orpc.medicationDispenses.listReturnReasons.queryOptions({ input: {} })
  );

  function resetDispense() {
    setOrderId("");
    setQuantity("");
    setUnit("");
    setLotNumber("");
    setUnitCost("");
  }

  function resetReturn() {
    setReturnFor(null);
    setReturnQuantity("");
    setReasonCode("");
    setReturnNote("");
  }

  const dispense = useMutation({
    ...orpc.medicationDispenses.dispense.mutationOptions(),
    onError: (mutationError: Error) => toast.error(mutationError.message),
    onSuccess: () => {
      toast.success("Dispensación registrada.");
      queryClient.invalidateQueries();
      resetDispense();
    },
  });

  const returnDispense = useMutation({
    ...orpc.medicationDispenses.returnDispense.mutationOptions(),
    onError: (mutationError: Error) => toast.error(mutationError.message),
    onSuccess: (result) => {
      toast.success(
        result.wastedCents > 0
          ? `Devolución registrada. Pérdida valorizada: ${soles(result.wastedCents)}.`
          : "Devolución registrada y reintegrada a stock."
      );
      queryClient.invalidateQueries();
      resetReturn();
    },
  });

  const dispenses = data?.dispenses ?? [];
  const reasons = reasonsData?.reasons ?? [];
  const selectedReason = reasons.find((item) => item.code === reasonCode);
  const target = dispenses.find((item) => item.id === returnFor) ?? null;

  // Tras el alta ya no se dispensa, pero si se devuelve: el paciente puede
  // traer lo que no usara, y cerrarle esa puerta solo lograria que no se
  // registre.
  const isClosed = encounterStatus === "finished";
  const canDispense =
    !isClosed &&
    Boolean(orderId) &&
    Boolean(dispensedBy) &&
    Number.parseInt(quantity, 10) > 0 &&
    unit.trim().length > 0;

  const canReturn =
    Boolean(target) &&
    Boolean(reasonCode) &&
    Boolean(returnedBy) &&
    Number.parseInt(returnQuantity, 10) > 0 &&
    (!selectedReason?.requiresNote || returnNote.trim().length > 0);

  return (
    <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
      <div className="space-y-3">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="font-semibold text-sm">Dispensaciones</h3>
          {dispenses.length > 0 ? (
            <span className="text-muted-foreground text-xs">
              {dispenses.length} registro{dispenses.length === 1 ? "" : "s"}
            </span>
          ) : null}
        </div>

        {isLoading ? (
          <p className="text-muted-foreground text-sm">Cargando…</p>
        ) : null}

        {error ? (
          <div className="rounded-sm border border-amber-300 bg-amber-50/80 px-3 py-2 text-amber-950 text-sm dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
            <p className="font-medium">No se pudo leer la farmacia.</p>
            <p className="mt-1 text-xs">
              Puede que su cuenta no tenga acceso a este episodio. Un vacío aquí
              no significaría que no se ha dispensado nada.
            </p>
          </div>
        ) : null}

        {!(isLoading || error) && dispenses.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            Todavía no se ha dispensado medicamento en este episodio.
          </p>
        ) : null}

        <ul className="space-y-2">
          {dispenses.map((item) => (
            <li className="rounded-sm border p-3" key={item.id}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-sm tabular-nums">
                    {item.quantity} {item.unit}
                  </span>
                  <Badge>{STATUS_LABELS[item.status] ?? item.status}</Badge>
                  {item.lotNumber ? (
                    <span className="text-muted-foreground text-xs">
                      Lote {item.lotNumber}
                    </span>
                  ) : null}
                </div>
                {item.returnableQuantity > 0 ? (
                  <Button
                    onClick={() => {
                      setReturnFor(item.id);
                      setReturnQuantity(String(item.returnableQuantity));
                    }}
                    size="sm"
                    variant="outline"
                  >
                    <Undo2 size={13} />
                    <span className="ml-1.5">Devolver</span>
                  </Button>
                ) : null}
              </div>
              <p className="mt-1 text-muted-foreground text-xs">
                {formatMoment(item.dispensedAt)} ·{" "}
                {soles(item.unitCostCents * item.quantity)}
                {item.returnedQuantity > 0
                  ? ` · devuelto ${item.returnedQuantity} de ${item.quantity}`
                  : ""}
              </p>
            </li>
          ))}
        </ul>
      </div>

      <div className="space-y-4">
        {target ? (
          <div className="space-y-3 rounded-sm border p-4">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="font-semibold text-sm">Devolver medicamento</h3>
              <Button onClick={resetReturn} size="sm" variant="ghost">
                Cancelar
              </Button>
            </div>
            <p className="text-muted-foreground text-xs">
              Quedan {target.returnableQuantity} {target.unit} por devolver. La
              causa debe ser clínica: no existe devolución por reagendamiento ni
              por cierre administrativo.
            </p>

            <div className="space-y-1">
              <Label htmlFor="rt-qty">Cantidad *</Label>
              <Input
                id="rt-qty"
                max={target.returnableQuantity}
                min={1}
                onChange={(event) => setReturnQuantity(event.target.value)}
                type="number"
                value={returnQuantity}
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="rt-reason">Causa clínica *</Label>
              <Select
                onValueChange={(value) => setReasonCode(value as string)}
                value={reasonCode}
              >
                <SelectTrigger id="rt-reason">
                  <SelectValue placeholder="Seleccionar causa..." />
                </SelectTrigger>
                <SelectContent>
                  {reasons.map((item) => (
                    <SelectItem key={item.code} value={item.code}>
                      {item.displayName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {selectedReason ? (
                <p className="text-muted-foreground text-xs">
                  {selectedReason.description}
                  {selectedReason.wasteful
                    ? " · se contabiliza como pérdida"
                    : " · vuelve a stock"}
                </p>
              ) : null}
            </div>

            <div className="space-y-1">
              <Label htmlFor="rt-note">
                Nota {selectedReason?.requiresNote ? "*" : "(opcional)"}
              </Label>
              <Textarea
                id="rt-note"
                onChange={(event) => setReturnNote(event.target.value)}
                placeholder="Qué ocurrió y quién lo decidió…"
                rows={3}
                value={returnNote}
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="rt-by">Profesional que devuelve *</Label>
              <PractitionerSelect
                clearable={false}
                id="rt-by"
                onChange={setReturnedBy}
                placeholder="Seleccionar profesional..."
                value={returnedBy}
              />
            </div>

            <Button
              className="w-full"
              disabled={!canReturn || returnDispense.isPending}
              onClick={() =>
                returnDispense.mutate({
                  dispenseId: target.id,
                  note: returnNote.trim() || null,
                  quantity: Number.parseInt(returnQuantity, 10),
                  reasonCode,
                  returnedBy,
                })
              }
              size="sm"
            >
              <Undo2 size={14} />
              <span className="ml-2">Registrar devolución</span>
            </Button>
          </div>
        ) : null}

        <div className="space-y-3 rounded-sm border p-4">
          <div>
            <h3 className="font-semibold text-sm">Dispensar</h3>
            <p className="mt-0.5 text-muted-foreground text-xs">
              {isClosed
                ? "El episodio está cerrado: ya no se dispensa. Las devoluciones sí siguen abiertas."
                : "La dispensación se ancla a la prescripción: el episodio se toma de la orden, no se elige aparte."}
            </p>
          </div>

          <div className="space-y-1">
            <Label htmlFor="dp-order">Prescripción *</Label>
            <Select
              onValueChange={(value) => setOrderId(value as string)}
              value={orderId}
            >
              <SelectTrigger id="dp-order">
                <SelectValue placeholder="Seleccionar prescripción..." />
              </SelectTrigger>
              <SelectContent>
                {(orders?.items ?? []).map((order) => (
                  <SelectItem key={order.id} value={order.id}>
                    {order.genericName} {order.concentration} · {order.dose}{" "}
                    {order.frequencyText}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {(orders?.items ?? []).length === 0 ? (
              <p className="text-muted-foreground text-xs">
                Este episodio no tiene prescripciones. Regístrelas en la pestaña
                Medicamentos.
              </p>
            ) : null}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label htmlFor="dp-qty">Cantidad *</Label>
              <Input
                id="dp-qty"
                min={1}
                onChange={(event) => setQuantity(event.target.value)}
                type="number"
                value={quantity}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="dp-unit">Unidad *</Label>
              <Input
                id="dp-unit"
                onChange={(event) => setUnit(event.target.value)}
                placeholder="tabletas, ampollas…"
                value={unit}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label htmlFor="dp-lot">Lote</Label>
              <Input
                id="dp-lot"
                onChange={(event) => setLotNumber(event.target.value)}
                value={lotNumber}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="dp-cost">Costo unitario (S/)</Label>
              <Input
                id="dp-cost"
                min={0}
                onChange={(event) => setUnitCost(event.target.value)}
                step="0.01"
                type="number"
                value={unitCost}
              />
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="dp-by">Profesional que dispensa *</Label>
            <PractitionerSelect
              clearable={false}
              id="dp-by"
              onChange={setDispensedBy}
              placeholder="Seleccionar profesional..."
              value={dispensedBy}
            />
          </div>

          <Button
            className="w-full"
            disabled={!canDispense || dispense.isPending}
            onClick={() =>
              dispense.mutate({
                dispensedBy,
                lotNumber: lotNumber.trim() || null,
                medicationOrderId: orderId,
                quantity: Number.parseInt(quantity, 10),
                unit: unit.trim(),
                unitCostCents: Math.round(
                  (Number.parseFloat(unitCost) || 0) * 100
                ),
              })
            }
            size="sm"
          >
            <PackageCheck size={14} />
            <span className="ml-2">Registrar dispensación</span>
          </Button>
        </div>
      </div>
    </div>
  );
}
