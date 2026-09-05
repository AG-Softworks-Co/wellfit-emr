import { Button } from "@ibt-his-platform/ui/components/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@ibt-his-platform/ui/components/card";
import { Skeleton } from "@ibt-his-platform/ui/components/skeleton";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Pill, RefreshCw, Trash2 } from "lucide-react";
import { useEffect } from "react";
import { toast } from "sonner";

import { DataTable } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import { orpc, queryClient } from "@/utils/orpc";

export const Route = createFileRoute(
  "/_authenticated/medication-orders/$orderId"
)({
  beforeLoad: routeAccessBeforeLoad("/medication-orders"),
  component: MedicationOrderDetailPage,
});

function MedicationOrderDetailPage() {
  const { orderId } = Route.useParams();
  const navigate = useNavigate();

  const deleteMutation = useMutation({
    ...orpc.medicationOrders.delete.mutationOptions(),
    onSuccess: () => {
      toast.success("Prescripción eliminada");
      queryClient.invalidateQueries({
        queryKey: orpc.medicationOrders.list.key({ type: "query" }),
      });
      navigate({ to: "/medication-orders" });
    },
    onError: (error: Error) => {
      toast.error(error.message || "Error al eliminar prescripción");
    },
  });

  const {
    data: order,
    isLoading,
    isError,
  } = useQuery(
    orpc.medicationOrders.get.queryOptions({ input: { id: orderId } })
  );

  const { data: administrationsData, isLoading: administrationsLoading } =
    useQuery({
      ...orpc.medicationOrders.listAdministrations.queryOptions({
        input: { medicationOrderId: orderId, limit: 100, offset: 0 },
      }),
      enabled: !!orderId,
    });

  const { data: diagnosesData } = useQuery({
    ...orpc.clinicalRecords.listDiagnoses.queryOptions({
      input: { encounterId: order?.encounterId ?? "" },
    }),
    enabled: !!order?.encounterId,
  });

  const diagnosis = order?.diagnosisId
    ? diagnosesData?.find((d) => d.id === order.diagnosisId)
    : undefined;

  const { data: prescriberData } = useQuery({
    ...orpc.facilities.getPractitioner.queryOptions({
      input: { id: order?.prescriberId ?? "" },
    }),
    enabled: !!order?.prescriberId,
  });

  const title = isLoading
    ? "Cargando..."
    : (order?.genericName ?? "Detalle de prescripción");

  useEffect(() => {
    if (order) {
      document.title = `${title} | IBT HIS Platform`;
    }
    return () => {
      document.title = "IBT HIS Platform";
    };
  }, [order, title]);

  const infoRows = order
    ? [
        { label: "Nombre genérico", value: order.genericName },
        { label: "Concentración", value: order.concentration },
        { label: "Forma farmacéutica", value: order.dosageForm },
        { label: "Dosis", value: order.dose },
        { label: "Unidad", value: order.doseUnit ?? "—" },
        {
          label: "Dosis diaria",
          value:
            order.doseAmount !== null && order.dosesPerDay !== null
              ? `${order.doseAmount} ${order.doseAmountUnit ?? ""} × ${order.dosesPerDay}/día`
              : "Sin posología estructurada",
        },
        { label: "Vía", value: order.routeCode },
        { label: "Frecuencia", value: order.frequencyText },
        { label: "Duración", value: order.durationText },
        { label: "Cantidad total", value: order.quantityTotal },
        { label: "Indicaciones", value: order.indications ?? "—" },
        {
          label: "Estado",
          value: (
            <span
              className={
                order.status === "active"
                  ? "text-emerald-600"
                  : "text-slate-600"
              }
            >
              {order.status}
            </span>
          ),
        },
        {
          label: "Firmado",
          value: new Date(order.signedAt).toLocaleString("es-PE"),
        },
        {
          label: "Prescriptor",
          value:
            prescriberData?.fullName ?? `${order.prescriberId.slice(0, 8)}…`,
        },
        { label: "ATC", value: order.atcCode ?? "—" },
        {
          label: "Diagnóstico",
          value: diagnosis
            ? `${diagnosis.description} (${diagnosis.code})`
            : order.diagnosisId
              ? "Cargando..."
              : "—",
        },
      ]
    : [];

  const adminColumns = [
    {
      header: "Fecha",
      accessor: (row: NonNullable<typeof administrationsData>["items"][0]) =>
        new Date(row.administeredAt).toLocaleString("es-PE"),
    },
    {
      header: "Estado",
      accessor: (row: NonNullable<typeof administrationsData>["items"][0]) =>
        row.status,
    },
    {
      header: "Dosis administrada",
      accessor: (row: NonNullable<typeof administrationsData>["items"][0]) =>
        row.doseAdministered ?? "—",
    },
    {
      header: "Administrado por",
      accessor: (row: NonNullable<typeof administrationsData>["items"][0]) =>
        row.administeredBy,
    },
    {
      header: "Motivo no admin.",
      accessor: (row: NonNullable<typeof administrationsData>["items"][0]) =>
        row.reasonNotAdministered ?? "—",
    },
  ];

  return (
    <div className="space-y-4 pb-6">
      <PageHeader
        actions={
          order ? (
            <Button
              disabled={deleteMutation.isPending}
              onClick={() => {
                if (confirm("¿Eliminar esta prescripción permanentemente?")) {
                  deleteMutation.mutate({ id: orderId });
                }
              }}
              size="sm"
              variant="outline"
            >
              <Trash2 size={14} />
              <span className="ml-1.5">
                {deleteMutation.isPending ? "Eliminando..." : "Eliminar"}
              </span>
            </Button>
          ) : undefined
        }
        backTo="/medication-orders"
        description="Detalle de la orden de medicamento"
        icon={Pill}
        iconBgClass="bg-rose-100 text-rose-600"
        title={title}
      />

      {isError ? (
        <div className="mx-6 flex flex-col items-center justify-center gap-2 py-12">
          <p className="text-destructive text-sm">
            Error al cargar prescripción
          </p>
          <Button
            onClick={() =>
              queryClient.invalidateQueries({
                queryKey: orpc.medicationOrders.get.key({ type: "query" }),
              })
            }
            size="sm"
            variant="outline"
          >
            <RefreshCw size={12} />
            Reintentar
          </Button>
        </div>
      ) : isLoading ? (
        <div className="mx-6 space-y-4">
          <Skeleton className="h-48 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : order ? (
        <>
          <Card className="mx-6" size="sm">
            <CardHeader>
              <CardTitle>Información de la prescripción</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {infoRows.map((row) => (
                  <div key={row.label}>
                    <p className="text-[10px] text-muted-foreground uppercase tracking-wider">
                      {row.label}
                    </p>
                    <p className="mt-0.5 font-medium text-xs">{row.value}</p>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <ClinicalChecksCard order={order} />

          <Card className="mx-6" size="sm">
            <CardHeader>
              <CardTitle>Administraciones</CardTitle>
            </CardHeader>
            <CardContent>
              <DataTable
                columns={adminColumns}
                data={administrationsData?.items ?? []}
                emptyDescription="No hay administraciones registradas para esta prescripción."
                emptyTitle="Sin administraciones"
                isLoading={administrationsLoading}
                keyExtractor={(row) => row.id}
              />
            </CardContent>
          </Card>
        </>
      ) : (
        <EmptyState
          description="No se encontró la prescripción solicitada."
          title="Prescripción no encontrada"
        />
      )}
    </div>
  );
}

/**
 * Lo que se comprobó al firmar esta prescripción, y lo que no.
 *
 * Las tres barreras clínicas guardaban su resultado en la orden desde el
 * principio, pero **no se mostraba en ninguna pantalla**: quien leía una receta
 * antigua no tenía forma de saber si el sistema había cotejado algo o si se
 * había limitado a no poder. Ese es justo el modo de fallo que el tercer estado
 * existe para evitar —confundir el silencio con la seguridad— y dejarlo sin
 * pintar lo reintroducía por la puerta de atrás.
 *
 * Se muestra siempre, también cuando las tres salen limpias: una comprobación
 * que solo aparece cuando falla no enseña que existe.
 */
function ClinicalChecksCard({
  order,
}: {
  order: {
    allergyCheckDetail: string | null;
    allergyCheckStatus: string;
    allergyOverrideReason: string | null;
    interactionCheckDetail: string | null;
    interactionCheckStatus: string;
    interactionOverrideReason: string | null;
    maxDoseCheckDetail: string | null;
    maxDoseCheckStatus: string;
    maxDoseOverrideReason: string | null;
  };
}) {
  const checks = [
    {
      detail: order.allergyCheckDetail,
      label: "Alergias",
      reason: order.allergyOverrideReason,
      status: order.allergyCheckStatus,
    },
    {
      detail: order.interactionCheckDetail,
      label: "Interacciones",
      reason: order.interactionOverrideReason,
      status: order.interactionCheckStatus,
    },
    {
      detail: order.maxDoseCheckDetail,
      label: "Dosis diaria máxima",
      reason: order.maxDoseOverrideReason,
      status: order.maxDoseCheckStatus,
    },
  ];

  return (
    <Card className="mx-6" size="sm">
      <CardHeader>
        <CardTitle>Comprobaciones de seguridad al firmar</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {checks.map((check) => (
          <div className="flex gap-3" key={check.label}>
            <div className="w-40 shrink-0">
              <p className="font-medium text-xs">{check.label}</p>
              <CheckStatusBadge status={check.status} />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-muted-foreground text-xs">
                {check.detail ?? CLEAR_TEXT}
              </p>
              {check.reason ? (
                <p className="mt-1 text-xs">
                  <span className="text-muted-foreground">Justificación: </span>
                  {check.reason}
                </p>
              ) : null}
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

const CLEAR_TEXT = "Se comparó y no hubo coincidencia.";

const CHECK_STATUS_LABELS: Record<string, string> = {
  clear: "Comprobado",
  flagged: "Con hallazgo registrado",
  overridden: "Autorizado con justificación",
  unverifiable: "No comprobado",
};

const CHECK_STATUS_CLASSES: Record<string, string> = {
  clear:
    "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-100",
  flagged:
    "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-100",
  overridden:
    "border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-100",
  unverifiable:
    "border-slate-300 bg-slate-50 text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100",
};

/**
 * «No comprobado» no se pinta de verde ni de rojo.
 *
 * No es un aprobado ni un suspenso: es la ausencia de examen, y darle el color
 * de cualquiera de los dos sería exactamente la confusión que se quiere evitar.
 */
function CheckStatusBadge({ status }: { status: string }) {
  return (
    <span
      className={`mt-1 inline-block rounded-sm border px-1.5 py-0.5 text-[10px] ${
        CHECK_STATUS_CLASSES[status] ?? CHECK_STATUS_CLASSES.unverifiable
      }`}
    >
      {CHECK_STATUS_LABELS[status] ?? status}
    </span>
  );
}
