import { Badge } from "@ibt-his-platform/ui/components/badge";
import { Button } from "@ibt-his-platform/ui/components/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@ibt-his-platform/ui/components/card";
import { Label } from "@ibt-his-platform/ui/components/label";
import { Textarea } from "@ibt-his-platform/ui/components/textarea";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { ArrowLeftRight, Inbox, Send } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { SiteSelect } from "@/components/site-select";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import { orpc } from "@/utils/orpc";

type Direction = "incoming" | "outgoing";

const PRIORITY_TONE: Record<string, string> = {
  emergencia:
    "border-red-300 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950/50 dark:text-red-100",
  programada:
    "border-slate-300 bg-slate-50 text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100",
  urgente:
    "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-100",
};

const STATUS_TONE: Record<string, string> = {
  aceptada:
    "border-blue-300 bg-blue-50 text-blue-900 dark:border-blue-900 dark:bg-blue-950/50 dark:text-blue-100",
  anulada:
    "border-slate-300 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400",
  atendida:
    "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-100",
  contrarreferida:
    "border-emerald-400 bg-emerald-100 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-50",
  enviada:
    "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-100",
  rechazada:
    "border-red-300 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950/50 dark:text-red-100",
};

function formatDate(value: Date | string): string {
  return new Date(value).toLocaleString("es-PE", {
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    month: "short",
  });
}

export const Route = createFileRoute("/_authenticated/referrals/")({
  beforeLoad: routeAccessBeforeLoad("/referrals"),
  component: ReferralsPage,
});

function ReferralsPage() {
  const queryClient = useQueryClient();
  const [direction, setDirection] = useState<Direction>("incoming");
  const [siteId, setSiteId] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [summary, setSummary] = useState("");

  const { data: sites } = useQuery(
    orpc.facilities.listSites.queryOptions({ input: { limit: 50, offset: 0 } })
  );

  const activeSiteId = siteId || sites?.sites[0]?.id || "";

  const { data, error, isLoading } = useQuery({
    ...orpc.referrals.list.queryOptions({
      input: {
        direction,
        limit: 50,
        offset: 0,
        siteId: activeSiteId,
      },
    }),
    enabled: Boolean(activeSiteId),
  });

  const items = useMemo(() => data?.items ?? [], [data]);
  const selected = items.find((item) => item.id === selectedId) ?? null;

  const invalidate = () => {
    queryClient.invalidateQueries();
    setNote("");
    setSummary("");
  };

  const setStatus = useMutation({
    ...orpc.referrals.setStatus.mutationOptions(),
    onError: (error: Error) => toast.error(error.message),
    onSuccess: () => {
      toast.success("Referencia actualizada");
      invalidate();
    },
  });

  const counterRefer = useMutation({
    ...orpc.referrals.counterRefer.mutationOptions(),
    onError: (error: Error) => toast.error(error.message),
    onSuccess: () => {
      toast.success("Contrarreferencia enviada");
      invalidate();
    },
  });

  const openCount = items.filter((item) =>
    ["aceptada", "atendida", "enviada"].includes(item.status)
  ).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-semibold text-2xl tracking-tight">
            Referencia y contrarreferencia
          </h1>
          <p className="text-muted-foreground text-sm">
            Derivación de pacientes entre sedes y la respuesta clínica que
            cierra el circuito.
          </p>
        </div>
        <div className="flex items-end gap-3">
          <div className="w-[260px] space-y-1">
            <Label htmlFor="ref-site">Sede</Label>
            <SiteSelect
              id="ref-site"
              onChange={setSiteId}
              value={activeSiteId}
            />
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button
          onClick={() => {
            setDirection("incoming");
            setSelectedId(null);
          }}
          size="sm"
          variant={direction === "incoming" ? "default" : "outline"}
        >
          <Inbox size={14} />
          <span className="ml-2">Recibidas</span>
        </Button>
        <Button
          onClick={() => {
            setDirection("outgoing");
            setSelectedId(null);
          }}
          size="sm"
          variant={direction === "outgoing" ? "default" : "outline"}
        >
          <Send size={14} />
          <span className="ml-2">Enviadas</span>
        </Button>
        <span className="self-center text-muted-foreground text-xs">
          {openCount} abierta{openCount === 1 ? "" : "s"} de {items.length}
        </span>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">
              {direction === "incoming"
                ? "Pacientes derivados a esta sede"
                : "Pacientes derivados desde esta sede"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {isLoading ? (
              <p className="text-muted-foreground text-sm">Cargando…</p>
            ) : null}
            {error ? (
              <div className="rounded-sm border border-amber-300 bg-amber-50/80 px-3 py-2 text-amber-950 text-sm dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
                <p className="font-medium">
                  No tiene acceso a las referencias de esta sede.
                </p>
                <p className="mt-1 text-xs">
                  Su cuenta está adscrita a otra sede. Un vacío aquí no
                  significaría que no hay referencias, por eso lo decimos.
                </p>
              </div>
            ) : null}
            {activeSiteId ? null : (
              <p className="text-muted-foreground text-sm">
                Seleccione una sede para ver su bandeja.
              </p>
            )}
            {activeSiteId && !(isLoading || error) && items.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                {direction === "incoming"
                  ? "No hay referencias dirigidas a esta sede."
                  : "Esta sede no ha derivado pacientes."}
              </p>
            ) : null}
            {items.map((item) => (
              <button
                className={`w-full rounded-sm border px-3 py-2 text-left transition-colors hover:bg-muted/60 ${
                  selectedId === item.id ? "border-primary bg-muted/50" : ""
                }`}
                key={item.id}
                onClick={() => setSelectedId(item.id)}
                type="button"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-sm">
                    {item.patientName ?? "Paciente"}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Badge className={PRIORITY_TONE[item.priority]}>
                      {item.priority}
                    </Badge>
                    <Badge className={STATUS_TONE[item.status]}>
                      {item.statusLabel}
                    </Badge>
                  </div>
                </div>
                <p className="mt-1 line-clamp-1 text-muted-foreground text-xs">
                  {item.reasonText}
                </p>
                <p className="mt-1 text-muted-foreground text-xs">
                  {item.originSiteName} → {item.destinationSiteName} ·{" "}
                  {formatDate(item.requestedAt)}
                </p>
              </button>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Detalle</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {selected ? (
              <ReferralDetail
                busy={setStatus.isPending || counterRefer.isPending}
                direction={direction}
                note={note}
                onCounterRefer={(input) => counterRefer.mutate(input)}
                onSetStatus={(input) => setStatus.mutate(input)}
                referral={selected}
                setNote={setNote}
                setSummary={setSummary}
                summary={summary}
              />
            ) : (
              <p className="text-muted-foreground text-sm">
                Seleccione una referencia para ver el resumen clínico y las
                acciones disponibles.
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

interface ReferralItem {
  clinicalSummary: string;
  counterReferralSummary: string | null;
  destinationSiteName: string | null;
  id: string;
  originSiteName: string | null;
  patientName: string | null;
  priority: string;
  reasonText: string;
  requestedAt: Date | string;
  requestedByName: string | null;
  status: string;
  statusLabel: string;
}

interface StatusInput {
  id: string;
  note?: string | null;
  status: "aceptada" | "anulada" | "atendida" | "rechazada";
}

function ReferralDetail({
  busy,
  direction,
  note,
  onCounterRefer,
  onSetStatus,
  referral,
  setNote,
  setSummary,
  summary,
}: {
  busy: boolean;
  direction: Direction;
  note: string;
  onCounterRefer: (input: { id: string; summary: string }) => void;
  onSetStatus: (input: StatusInput) => void;
  referral: ReferralItem;
  setNote: (value: string) => void;
  setSummary: (value: string) => void;
  summary: string;
}) {
  // Solo se ofrecen las acciones que el estado admite: la máquina de estados
  // vive en el servidor y la UI no inventa botones que fallarían al pulsarlos.
  const canDecide = direction === "incoming" && referral.status === "enviada";
  const canAttend = direction === "incoming" && referral.status === "aceptada";
  const canCounter = direction === "incoming" && referral.status === "atendida";
  const canCancel =
    direction === "outgoing" &&
    ["aceptada", "enviada"].includes(referral.status);

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <p className="font-medium text-sm">{referral.patientName}</p>
        <p className="text-muted-foreground text-xs">
          {referral.originSiteName} → {referral.destinationSiteName}
        </p>
        <p className="text-muted-foreground text-xs">
          Solicitada por {referral.requestedByName ?? "—"}
        </p>
      </div>

      <div className="space-y-1">
        <Label className="text-xs">Motivo</Label>
        <p className="text-sm">{referral.reasonText}</p>
      </div>

      <div className="space-y-1">
        <Label className="text-xs">Resumen clínico</Label>
        <p className="whitespace-pre-wrap text-sm">
          {referral.clinicalSummary}
        </p>
      </div>

      {referral.counterReferralSummary ? (
        <div className="space-y-1 rounded-sm border border-emerald-200 bg-emerald-50/60 p-3 dark:border-emerald-900 dark:bg-emerald-950/30">
          <Label className="text-xs">Contrarreferencia</Label>
          <p className="whitespace-pre-wrap text-sm">
            {referral.counterReferralSummary}
          </p>
        </div>
      ) : null}

      {canDecide || canCancel ? (
        <div className="space-y-2">
          <Label className="text-xs" htmlFor="ref-note">
            Nota de la decisión
          </Label>
          <Textarea
            id="ref-note"
            onChange={(event) => setNote(event.target.value)}
            placeholder="Motivo de aceptación, rechazo o anulación"
            rows={2}
            value={note}
          />
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {canDecide ? (
          <>
            <Button
              disabled={busy}
              onClick={() =>
                onSetStatus({
                  id: referral.id,
                  note: note || null,
                  status: "aceptada",
                })
              }
              size="sm"
            >
              Aceptar
            </Button>
            <Button
              disabled={busy}
              onClick={() =>
                onSetStatus({
                  id: referral.id,
                  note: note || null,
                  status: "rechazada",
                })
              }
              size="sm"
              variant="outline"
            >
              Rechazar
            </Button>
          </>
        ) : null}

        {canAttend ? (
          <Button
            disabled={busy}
            onClick={() => onSetStatus({ id: referral.id, status: "atendida" })}
            size="sm"
          >
            Marcar atendida
          </Button>
        ) : null}

        {canCancel ? (
          <Button
            disabled={busy}
            onClick={() =>
              onSetStatus({
                id: referral.id,
                note: note || null,
                status: "anulada",
              })
            }
            size="sm"
            variant="outline"
          >
            Anular
          </Button>
        ) : null}
      </div>

      {canCounter ? (
        <div className="space-y-2 rounded-sm border p-3">
          <Label className="text-xs" htmlFor="ref-counter">
            Contrarreferencia
          </Label>
          <p className="text-muted-foreground text-xs">
            Cierra el circuito: esto es lo que lee quien derivó al paciente.
          </p>
          <Textarea
            id="ref-counter"
            onChange={(event) => setSummary(event.target.value)}
            placeholder="Hallazgos, tratamiento indicado y recomendaciones de seguimiento"
            rows={4}
            value={summary}
          />
          <Button
            disabled={busy || summary.trim().length === 0}
            onClick={() =>
              onCounterRefer({ id: referral.id, summary: summary.trim() })
            }
            size="sm"
          >
            <ArrowLeftRight size={14} />
            <span className="ml-2">Enviar contrarreferencia</span>
          </Button>
        </div>
      ) : null}
    </div>
  );
}
