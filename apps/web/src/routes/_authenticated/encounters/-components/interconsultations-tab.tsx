import { Button } from "@ibt-his-platform/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { History, Mail, MailCheck, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { DataTable } from "@/components/data-table";
import { RecordHistoryDialog } from "@/components/record-history-dialog";
import { orpc } from "@/utils/orpc";

/**
 * Estados de una interconsulta, en castellano.
 *
 * La tabla mostraba el valor crudo («requested», «completed»). Un estado que se
 * lee en inglés en una pantalla en castellano obliga a traducir mentalmente y
 * es donde primero se cuela un error de lectura.
 */
const STATUS_LABELS: Record<string, string> = {
  cancelled: "Cancelada",
  completed: "Respondida",
  in_progress: "En curso",
  requested: "Solicitada",
};

export function InterconsultationsTab({
  encounterId,
}: {
  encounterId: string;
}) {
  const queryClient = useQueryClient();
  const [historyId, setHistoryId] = useState<string | null>(null);
  const { data, isLoading } = useQuery(
    orpc.interconsultations.list.queryOptions({
      input: {
        limit: 25,
        offset: 0,
        encounterId,
        sortDirection: "desc",
      },
    })
  );

  const deleteMutation = useMutation({
    ...orpc.interconsultations.delete.mutationOptions(),
    onSuccess: () => {
      toast.success("Interconsulta eliminada");
      queryClient.invalidateQueries({
        queryKey: orpc.interconsultations.list.key({ type: "query" }),
      });
    },
    onError: (error: Error) => {
      toast.error(error.message || "Error al eliminar interconsulta");
    },
  });

  const respond = useMutation({
    ...orpc.interconsultations.respond.mutationOptions(),
    onError: (error: Error) => toast.error(error.message),
    onSuccess: () => {
      toast.success("Interconsulta marcada como respondida");
      queryClient.invalidateQueries();
    },
  });

  const columns = [
    {
      header: "Especialidad",
      accessor: (row: NonNullable<typeof data>["items"][0]) => (
        <span className="inline-flex items-center gap-1.5">
          <Mail size={14} />
          <span className="font-medium">{row.requestedSpecialty}</span>
        </span>
      ),
    },
    {
      header: "Estado",
      accessor: (row: NonNullable<typeof data>["items"][0]) => (
        <span
          className={`inline-flex border px-1.5 py-0.5 font-medium text-[10px] ${
            row.status === "completed"
              ? "border-emerald-200 bg-emerald-50 text-emerald-700"
              : row.status === "requested"
                ? "border-blue-200 bg-blue-50 text-blue-700"
                : "border-slate-200 bg-slate-50 text-slate-700"
          }`}
        >
          {STATUS_LABELS[row.status] ?? row.status}
        </span>
      ),
    },
    {
      header: "Motivo",
      accessor: (row: NonNullable<typeof data>["items"][0]) => row.reasonText,
    },
    {
      header: "Fecha solicitud",
      accessor: (row: NonNullable<typeof data>["items"][0]) =>
        new Date(row.requestedAt).toLocaleString("es-PE"),
    },
    {
      header: "",
      accessor: (row: NonNullable<typeof data>["items"][0]) => (
        <div className="flex gap-0.5">
          {row.status === "completed" ? null : (
            <Button
              aria-label="Marcar como respondida"
              disabled={respond.isPending}
              onClick={() =>
                respond.mutate({
                  id: row.id,
                  responseDocumentId: row.responseDocumentId,
                  status: "completed",
                })
              }
              size="icon-xs"
              variant="ghost"
            >
              <MailCheck size={14} />
            </Button>
          )}
          <Button
            aria-label="Ver historial"
            onClick={() => setHistoryId(row.id)}
            size="icon-xs"
            variant="ghost"
          >
            <History size={14} />
          </Button>
          <Button
            aria-label="Eliminar interconsulta"
            disabled={deleteMutation.isPending}
            onClick={() => {
              if (confirm("¿Eliminar esta interconsulta permanentemente?")) {
                deleteMutation.mutate({ id: row.id });
              }
            }}
            size="icon-xs"
            variant="ghost"
          >
            <Trash2 size={14} />
          </Button>
        </div>
      ),
      className: "w-28",
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Link search={{ encounterId }} to="/interconsultations">
          <Button size="sm">
            <Mail size={14} />
            Nueva interconsulta
          </Button>
        </Link>
      </div>
      <DataTable
        columns={columns}
        data={data?.items ?? []}
        emptyDescription="No hay interconsultas registradas para esta atención."
        emptyTitle="Sin interconsultas"
        isLoading={isLoading}
        keyExtractor={(row) => row.id}
      />

      <RecordHistoryDialog
        entityId={historyId}
        entityType="interconsultation"
        onOpenChange={(open) => {
          if (!open) {
            setHistoryId(null);
          }
        }}
        open={historyId !== null}
        title="Historial de la interconsulta"
      />
    </div>
  );
}
