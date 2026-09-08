import { HANDOFF_SECTION_LABELS } from "@ibt-his-platform/api/clinical/care-handoff";
import { Badge } from "@ibt-his-platform/ui/components/badge";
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
import { cn } from "@ibt-his-platform/ui/lib/utils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Ban, Check, CircleDot, Loader2, Send } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { useMyAccess } from "@/hooks/use-my-access";
import { PERMISSIONS } from "@/lib/permissions";
import { orpc } from "@/utils/orpc";

/**
 * Traspaso de responsabilidad a otro servicio.
 *
 * El traslado —la pestaña «Recorrido»— mueve la cama. Esto mueve **lo que el
 * que recibe necesita saber**, y hasta ahora se perdía entre la nota de
 * urgencias y la primera evolución de planta.
 *
 * La pantalla no bloquea nada: se puede trasladar sin haber escrito el
 * traspaso, y el traspaso queda pendiente en la bandeja del servicio que
 * recibe. Un formulario que retiene a un paciente en la puerta es peor que un
 * traspaso que llega diez minutos tarde.
 */

const SECTION_ORDER = [
  "situation",
  "background",
  "assessment",
  "recommendation",
] as const;

type Section = (typeof SECTION_ORDER)[number];

const STATUS_TONE: Record<string, { className: string; label: string }> = {
  accepted: {
    className: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700",
    label: "Aceptado",
  },
  pending: {
    className: "border-amber-500/40 bg-amber-500/10 text-amber-700",
    label: "Pendiente de aceptar",
  },
  voided: {
    className: "border-slate-300 bg-slate-100 text-slate-600",
    label: "Anulado",
  },
};

/** El mismo suelo que aplica el servidor, para avisar antes de enviar. */
const MIN_LENGTH = 10;

function formatMoment(value: Date | string): string {
  return new Date(value).toLocaleString("es-PE", {
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    month: "short",
  });
}

interface HandoffRow {
  acceptedAt: Date | string | null;
  assessment: string;
  background: string;
  deliveredAt: Date | string;
  fromPractitionerName: string | null;
  fromServiceUnitName: string | null;
  id: string;
  recommendation: string | null;
  situation: string;
  status: string;
  toPractitionerName: string | null;
  toServiceUnitName: string | null;
  voidedReason: string | null;
}

const EMPTY_DRAFT: Record<Section, string> = {
  assessment: "",
  background: "",
  recommendation: "",
  situation: "",
};

function HandoffCard({
  canManage,
  handoff,
  onAccept,
  onVoid,
  pending,
}: {
  canManage: boolean;
  handoff: HandoffRow;
  onAccept: () => void;
  onVoid: () => void;
  pending: boolean;
}) {
  const tone = STATUS_TONE[handoff.status] ?? {
    className: "border-border bg-muted text-muted-foreground",
    label: handoff.status,
  };

  return (
    <li className="rounded-sm border bg-card">
      <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
        <Badge className={cn("gap-1", tone.className)} variant="outline">
          <CircleDot size={11} />
          {tone.label}
        </Badge>
        <span className="flex items-center gap-1.5 text-sm">
          {handoff.fromServiceUnitName ?? "—"}
          <ArrowRight className="text-muted-foreground" size={13} />
          {handoff.toServiceUnitName ?? "—"}
        </span>
        <span className="ml-auto text-[11px] text-muted-foreground">
          {formatMoment(handoff.deliveredAt)}
        </span>
      </div>

      <dl className="space-y-2 px-3 py-2.5 text-sm">
        {SECTION_ORDER.map((section) => {
          const value = handoff[section];
          if (!value) {
            return null;
          }
          return (
            <div key={section}>
              <dt className="font-medium text-[11px] text-muted-foreground uppercase tracking-wide">
                {HANDOFF_SECTION_LABELS[section].label}
              </dt>
              <dd className="whitespace-pre-wrap">{value}</dd>
            </div>
          );
        })}
      </dl>

      <div className="flex flex-wrap items-center gap-2 border-t px-3 py-2 text-[11px] text-muted-foreground">
        <span>Entrega: {handoff.fromPractitionerName ?? "—"}</span>
        {handoff.acceptedAt && (
          <span>
            · Recibe: {handoff.toPractitionerName ?? "—"} el{" "}
            {formatMoment(handoff.acceptedAt)}
          </span>
        )}
        {handoff.voidedReason && <span>· Anulado: {handoff.voidedReason}</span>}

        {handoff.status === "pending" && canManage && (
          <span className="ml-auto flex gap-2">
            <Button
              disabled={pending}
              onClick={onVoid}
              size="sm"
              type="button"
              variant="outline"
            >
              <Ban className="mr-1" size={12} />
              Anular
            </Button>
            <Button
              disabled={pending}
              onClick={onAccept}
              size="sm"
              type="button"
            >
              <Check className="mr-1" size={12} />
              Aceptar traspaso
            </Button>
          </span>
        )}
      </div>
    </li>
  );
}

export function HandoffTab({
  encounterId,
  siteId,
}: {
  encounterId: string;
  siteId: string;
}) {
  const { hasPermission } = useMyAccess();
  /* Entregar y aceptar son escritura clínica: quien solo lee, lee. */
  const canManage = hasPermission(PERMISSIONS.CLINICAL_RECORDS_WRITE);

  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Record<Section, string>>(EMPTY_DRAFT);
  const [toServiceUnitId, setToServiceUnitId] = useState("");
  /* Anular exige motivo: un traspaso que desaparece sin explicación deja a la
     unidad que lo esperaba sin saber si llega otro. */
  const [voidTarget, setVoidTarget] = useState<HandoffRow | null>(null);
  const [voidReason, setVoidReason] = useState("");

  const { data: prepared } = useQuery({
    ...orpc.careHandoffs.prepare.queryOptions({ input: { encounterId } }),
    enabled: canManage,
    retry: false,
  });

  const { data, isLoading } = useQuery(
    orpc.careHandoffs.listForEncounter.queryOptions({ input: { encounterId } })
  );

  const { data: units } = useQuery(
    orpc.facilities.listServiceUnits.queryOptions({
      input: { limit: 50, offset: 0, siteId },
    })
  );

  const invalidate = () => {
    queryClient.invalidateQueries({
      queryKey: orpc.careHandoffs.listForEncounter.key({ type: "query" }),
    });
    queryClient.invalidateQueries({
      queryKey: orpc.careHandoffs.prepare.key({ type: "query" }),
    });
    queryClient.invalidateQueries({
      queryKey: orpc.careHandoffs.inbox.key({ type: "query" }),
    });
    /* Entregar enciende un aviso y aceptar lo apaga: la campana lo refleja ya. */
    queryClient.invalidateQueries({
      queryKey: orpc.staffAlerts.list.key({ type: "query" }),
    });
  };

  const deliverMutation = useMutation({
    ...orpc.careHandoffs.deliver.mutationOptions(),
    onError: (error) => {
      toast.error(error.message || "No fue posible entregar el traspaso.");
    },
    onSuccess: () => {
      toast.success(
        "Traspaso entregado. Queda pendiente de que lo acepte el servicio que recibe."
      );
      setDraft(EMPTY_DRAFT);
      setToServiceUnitId("");
      invalidate();
    },
  });

  const acceptMutation = useMutation({
    ...orpc.careHandoffs.accept.mutationOptions(),
    onError: (error) => {
      toast.error(error.message || "No fue posible aceptar el traspaso.");
    },
    onSuccess: () => {
      toast.success("Traspaso aceptado: la responsabilidad queda registrada.");
      invalidate();
    },
  });

  const voidMutation = useMutation({
    ...orpc.careHandoffs.voidHandoff.mutationOptions(),
    onError: (error) => {
      toast.error(error.message || "No fue posible anular el traspaso.");
    },
    onSuccess: () => {
      toast.success("Traspaso anulado.");
      setVoidTarget(null);
      setVoidReason("");
      invalidate();
    },
  });

  const handoffs = (data?.handoffs ?? []) as HandoffRow[];
  const hasPending = handoffs.some((row) => row.status === "pending");

  /*
    El aviso de lo que falta se enseña antes de enviar, con el mismo suelo que
    aplica el servidor. «Recomendación» no entra: «nada pendiente» es una
    respuesta legítima y exigir texto ahí solo produce relleno.
  */
  const missing = SECTION_ORDER.filter(
    (section) =>
      section !== "recommendation" && draft[section].trim().length < MIN_LENGTH
  );

  const canDeliver =
    canManage &&
    !hasPending &&
    toServiceUnitId.length > 0 &&
    missing.length === 0 &&
    !deliverMutation.isPending;

  const destinations = (units?.serviceUnits ?? []).filter(
    (unit) => unit.id !== prepared?.currentServiceUnitId
  );

  return (
    <div className="space-y-4">
      {canManage && (
        <section className="rounded-sm border bg-card">
          <div className="border-b px-4 py-3">
            <h3 className="font-semibold text-sm">Entregar el traspaso</h3>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Trasladar al paciente no espera a esto. El traspaso queda
              pendiente en la bandeja del servicio que recibe.
            </p>
          </div>

          <div className="space-y-3 p-4">
            <div className="flex flex-wrap items-end gap-3">
              <div className="space-y-1.5">
                <Label>Desde</Label>
                <p className="flex h-9 items-center rounded-sm border bg-muted/40 px-3 text-sm">
                  {prepared?.currentServiceUnitName ?? "Sin ubicación abierta"}
                </p>
              </div>
              <ArrowRight className="mb-2.5 text-muted-foreground" size={16} />
              <div className="min-w-[220px] flex-1 space-y-1.5">
                <Label htmlFor="handoff-destination">Hacia</Label>
                <Select
                  onValueChange={(value) => setToServiceUnitId(String(value))}
                  value={toServiceUnitId}
                >
                  <SelectTrigger id="handoff-destination">
                    {/* `Select` ya resuelve la etiqueta de la opción elegida:
                        pasarle hijos aquí impedía que la selección llegara al
                        estado, y el desplegable se cerraba sin elegir nada. */}
                    <SelectValue placeholder="Servicio que recibe" />
                  </SelectTrigger>
                  <SelectContent>
                    {destinations.map((unit) => (
                      <SelectItem key={unit.id} value={unit.id}>
                        {unit.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {SECTION_ORDER.map((section) => (
              <div className="space-y-1.5" key={section}>
                <Label htmlFor={`handoff-${section}`}>
                  {HANDOFF_SECTION_LABELS[section].label}
                  {section === "recommendation" && (
                    <span className="ml-1.5 font-normal text-[11px] text-muted-foreground">
                      (opcional)
                    </span>
                  )}
                </Label>
                <Textarea
                  id={`handoff-${section}`}
                  onChange={(event) =>
                    setDraft((previous) => ({
                      ...previous,
                      [section]: event.target.value,
                    }))
                  }
                  placeholder={HANDOFF_SECTION_LABELS[section].help}
                  rows={2}
                  value={draft[section]}
                />
              </div>
            ))}

            {hasPending && (
              <p className="rounded-sm border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-amber-800 text-xs">
                Este episodio ya tiene un traspaso pendiente de aceptar. Anúlelo
                o espere a que lo reciban.
              </p>
            )}

            {!hasPending && missing.length > 0 && (
              <p className="text-[11px] text-muted-foreground">
                Falta contenido en:{" "}
                {missing
                  .map((section) => HANDOFF_SECTION_LABELS[section].label)
                  .join(", ")}
                . Un traspaso incompleto aparenta que la información viajó
                cuando no lo hizo.
              </p>
            )}

            <Button
              disabled={!canDeliver}
              onClick={() =>
                deliverMutation.mutate({
                  assessment: draft.assessment,
                  background: draft.background,
                  encounterId,
                  fromServiceUnitId: prepared?.currentServiceUnitId ?? "",
                  recommendation: draft.recommendation || undefined,
                  situation: draft.situation,
                  toServiceUnitId,
                })
              }
              type="button"
            >
              {deliverMutation.isPending ? (
                <Loader2 className="mr-1.5 animate-spin" size={14} />
              ) : (
                <Send className="mr-1.5" size={14} />
              )}
              Entregar traspaso
            </Button>
          </div>
        </section>
      )}

      <section>
        <h3 className="mb-2 font-semibold text-sm">
          Traspasos de este episodio
          {handoffs.length > 0 ? ` (${handoffs.length})` : ""}
        </h3>

        {isLoading && (
          <p className="p-4 text-muted-foreground text-sm">Cargando...</p>
        )}

        {!isLoading && handoffs.length === 0 && (
          <p className="rounded-sm border border-dashed p-6 text-center text-muted-foreground text-sm">
            Este episodio no ha cambiado de servicio todavía.
          </p>
        )}

        <ul className="space-y-3">
          {handoffs.map((handoff) => (
            <HandoffCard
              canManage={canManage}
              handoff={handoff}
              key={handoff.id}
              onAccept={() => acceptMutation.mutate({ id: handoff.id })}
              onVoid={() => setVoidTarget(handoff)}
              pending={acceptMutation.isPending || voidMutation.isPending}
            />
          ))}
        </ul>
      </section>

      <ConfirmDialog
        confirmLabel="Anular traspaso"
        description="El traspaso deja de estar pendiente y el servicio que recibe ya no lo verá. Entregue uno nuevo si la información cambió."
        destructive
        details={
          voidTarget && (
            <div className="space-y-2">
              <p>
                <span className="text-muted-foreground">Hacia: </span>
                <span className="font-medium">
                  {voidTarget.toServiceUnitName ?? "—"}
                </span>
              </p>
              <div className="space-y-1">
                <Label htmlFor="handoff-void-reason">
                  Motivo de la anulación *
                </Label>
                <Textarea
                  id="handoff-void-reason"
                  onChange={(event) => setVoidReason(event.target.value)}
                  placeholder="Indique por qué se anula..."
                  rows={2}
                  value={voidReason}
                />
              </div>
            </div>
          )
        }
        loading={voidMutation.isPending}
        onConfirm={() => {
          if (voidTarget && voidReason.trim()) {
            voidMutation.mutate({
              id: voidTarget.id,
              reason: voidReason.trim(),
            });
          } else {
            toast.error("Indique el motivo de la anulación.");
          }
        }}
        onOpenChange={(open) => {
          if (!open) {
            setVoidTarget(null);
            setVoidReason("");
          }
        }}
        open={voidTarget !== null}
        title="¿Anular este traspaso?"
      />
    </div>
  );
}
