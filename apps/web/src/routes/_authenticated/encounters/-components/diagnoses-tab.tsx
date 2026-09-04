import { Button } from "@ibt-his-platform/ui/components/button";
import { Input } from "@ibt-his-platform/ui/components/input";
import { Label } from "@ibt-his-platform/ui/components/label";
import { SearchSelect } from "@ibt-his-platform/ui/components/search-select";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@ibt-his-platform/ui/components/select";
import { useForm } from "@tanstack/react-form";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { History, Pencil, Plus, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";

import { CorrectionReasonField } from "@/components/correction-reason-field";
import { DataTable } from "@/components/data-table";
import { RecordHistoryDialog } from "@/components/record-history-dialog";
import { orpc } from "@/utils/orpc";

const diagnosisSchema = z.object({
  codeSystem: z.string().min(1, "Requerido"),
  code: z.string().min(1, "Requerido"),
  description: z.string().min(1, "Requerido"),
  diagnosisType: z.string().min(1, "Requerido"),
  rank: z.string(),
  certainty: z.string(),
});

export function DiagnosesTab({ encounterId }: { encounterId: string }) {
  const queryClient = useQueryClient();
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [changeReason, setChangeReason] = useState("");
  const [historyId, setHistoryId] = useState<string | null>(null);
  const [diagnosisSearch, setDiagnosisSearch] = useState("");
  const [diagnosisTypeSearch, setDiagnosisTypeSearch] = useState("");

  const { data, isLoading } = useQuery(
    orpc.clinicalRecords.listDiagnoses.queryOptions({
      input: { encounterId },
    })
  );

  const { data: diagnosesData, isLoading: diagnosesLoading } = useQuery(
    orpc.ripsReference.listEntries.queryOptions({
      input: {
        tableName: "CIE10",
        limit: 20,
        search: diagnosisSearch || undefined,
      },
    })
  );

  const { data: diagnosisTypesData, isLoading: diagnosisTypesLoading } =
    useQuery(
      orpc.ripsReference.listEntries.queryOptions({
        input: {
          tableName: "RIPSTipoDiagnosticoPrincipalVersion2",
          limit: 20,
          search: diagnosisTypeSearch || undefined,
        },
      })
    );

  const create = useMutation({
    ...orpc.clinicalRecords.createDiagnosis.mutationOptions(),
    onSuccess: () => {
      toast.success("Diagnóstico agregado");
      setShowForm(false);
      setEditingId(null);
      form.reset();
      queryClient.invalidateQueries({
        queryKey: orpc.clinicalRecords.listDiagnoses.key({ type: "query" }),
      });
    },
    onError: (error: Error) => {
      toast.error(`Error: ${error.message}`);
    },
  });

  const update = useMutation({
    ...orpc.clinicalRecords.updateDiagnosis.mutationOptions(),
    onSuccess: () => {
      setChangeReason("");
      toast.success("Diagnóstico actualizado");
      setShowForm(false);
      setEditingId(null);
      form.reset();
      queryClient.invalidateQueries({
        queryKey: orpc.clinicalRecords.listDiagnoses.key({ type: "query" }),
      });
    },
    onError: (error: Error) => {
      toast.error(`Error: ${error.message}`);
    },
  });

  const form = useForm({
    defaultValues: {
      codeSystem: "CIE10",
      code: "",
      description: "",
      diagnosisType: "",
      rank: "",
      certainty: "",
    },
    onSubmit: async ({ value }) => {
      if (editingId) {
        await update.mutateAsync({
          changeReason,
          id: editingId,
          codeSystem: value.codeSystem,
          code: value.code,
          description: value.description,
          diagnosisType: value.diagnosisType,
          rank: value.rank ? Number(value.rank) : null,
          certainty: value.certainty || null,
          onsetAt: null,
        });
      } else {
        await create.mutateAsync({
          encounterId,
          codeSystem: value.codeSystem,
          code: value.code,
          description: value.description,
          diagnosisType: value.diagnosisType,
          rank: value.rank ? Number(value.rank) : null,
          certainty: value.certainty || null,
          documentVersionId: null,
          onsetAt: null,
        });
      }
    },
    validators: {
      onSubmit: diagnosisSchema,
    },
  });

  function startEdit(row: NonNullable<typeof data>[0]) {
    setEditingId(row.id);
    form.setFieldValue("codeSystem", row.codeSystem);
    form.setFieldValue("code", row.code);
    form.setFieldValue("description", row.description);
    form.setFieldValue("diagnosisType", row.diagnosisType);
    form.setFieldValue("rank", row.rank?.toString() ?? "");
    form.setFieldValue("certainty", row.certainty ?? "");
    setShowForm(true);
  }

  const columns = [
    {
      header: "Código",
      accessor: (row: NonNullable<typeof data>[0]) => (
        <span className="font-medium">
          {row.codeSystem} {row.code}
        </span>
      ),
    },
    {
      header: "Descripción",
      accessor: (row: NonNullable<typeof data>[0]) => row.description,
    },
    {
      header: "Tipo",
      accessor: (row: NonNullable<typeof data>[0]) => row.diagnosisType,
    },
    {
      header: "Rango",
      accessor: (row: NonNullable<typeof data>[0]) => row.rank ?? "—",
    },
    {
      header: "Certeza",
      accessor: (row: NonNullable<typeof data>[0]) => row.certainty ?? "—",
    },
    {
      header: "",
      accessor: (row: NonNullable<typeof data>[0]) => (
        <div className="flex gap-0.5">
          <Button
            aria-label="Editar diagnóstico"
            onClick={() => startEdit(row)}
            size="icon-xs"
            variant="ghost"
          >
            <Pencil size={12} />
          </Button>
          <Button
            aria-label="Ver historial"
            onClick={() => setHistoryId(row.id)}
            size="icon-xs"
            variant="ghost"
          >
            <History size={12} />
          </Button>
        </div>
      ),
      className: "w-24",
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button
          onClick={() => {
            if (showForm) {
              setEditingId(null);
              form.reset();
            }
            setShowForm(!showForm);
          }}
          size="sm"
        >
          {showForm ? <X size={14} /> : <Plus size={14} />}
          {showForm ? "Cancelar" : "Agregar diagnóstico"}
        </Button>
      </div>

      {showForm && (
        <form
          className="grid grid-cols-1 gap-3 border p-4 md:grid-cols-3"
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            form.handleSubmit();
          }}
        >
          <form.Field name="codeSystem">
            {(field) => (
              <div className="space-y-1">
                <Label htmlFor={field.name}>Sistema de codificación *</Label>
                <Select
                  onValueChange={(v) => field.handleChange(v as string)}
                  value={field.state.value}
                >
                  <SelectTrigger id={field.name}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="CIE10">CIE10</SelectItem>
                  </SelectContent>
                </Select>
                {field.state.meta.errors.map((error) => (
                  <p className="text-destructive text-xs" key={error?.message}>
                    {error?.message}
                  </p>
                ))}
              </div>
            )}
          </form.Field>

          <form.Field name="code">
            {(field) => (
              <div className="space-y-1">
                <Label htmlFor={field.name}>Diagnóstico CIE10 *</Label>
                <SearchSelect
                  emptyMessage="Escribe para buscar en CIE10"
                  id={field.name}
                  loading={diagnosesLoading}
                  name={field.name}
                  onBlur={field.handleBlur}
                  onChange={(v) => {
                    const selected = diagnosesData?.entries.find(
                      (entry) => entry.code === v
                    );
                    field.handleChange(v);
                    if (selected) {
                      form.setFieldValue("description", selected.name);
                    }
                  }}
                  onSearchChange={setDiagnosisSearch}
                  options={
                    diagnosesData?.entries.map((e) => ({
                      value: e.code,
                      label: e.name,
                      description: e.code,
                    })) ?? []
                  }
                  placeholder="Buscar diagnóstico..."
                  search={diagnosisSearch}
                  value={field.state.value}
                />
                {field.state.meta.errors.map((error) => (
                  <p className="text-destructive text-xs" key={error?.message}>
                    {error?.message}
                  </p>
                ))}
              </div>
            )}
          </form.Field>

          <form.Field name="diagnosisType">
            {(field) => (
              <div className="space-y-1">
                <Label htmlFor={field.name}>Tipo de diagnóstico *</Label>
                <SearchSelect
                  emptyMessage="Escribe para buscar tipo"
                  id={field.name}
                  loading={diagnosisTypesLoading}
                  name={field.name}
                  onBlur={field.handleBlur}
                  onChange={(v) => field.handleChange(v)}
                  onSearchChange={setDiagnosisTypeSearch}
                  options={
                    diagnosisTypesData?.entries.map((e) => ({
                      value: e.code,
                      label: e.name,
                      description: e.code,
                    })) ?? []
                  }
                  placeholder="Buscar tipo..."
                  search={diagnosisTypeSearch}
                  value={field.state.value}
                />
                {field.state.meta.errors.map((error) => (
                  <p className="text-destructive text-xs" key={error?.message}>
                    {error?.message}
                  </p>
                ))}
              </div>
            )}
          </form.Field>

          <form.Field name="description">
            {(field) => (
              <div className="space-y-1 md:col-span-2">
                <Label htmlFor={field.name}>Descripción *</Label>
                <Input
                  className="text-xs"
                  id={field.name}
                  name={field.name}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                  value={field.state.value}
                />
                {field.state.meta.errors.map((error) => (
                  <p className="text-destructive text-xs" key={error?.message}>
                    {error?.message}
                  </p>
                ))}
              </div>
            )}
          </form.Field>

          <form.Field name="rank">
            {(field) => (
              <div className="space-y-1">
                <Label htmlFor={field.name}>Rango (rank)</Label>
                <Input
                  className="text-xs"
                  id={field.name}
                  name={field.name}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                  type="number"
                  value={field.state.value}
                />
              </div>
            )}
          </form.Field>

          <form.Field name="certainty">
            {(field) => (
              <div className="space-y-1">
                <Label htmlFor={field.name}>Certeza</Label>
                <Input
                  className="text-xs"
                  id={field.name}
                  name={field.name}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                  placeholder="Ej: confirmed"
                  value={field.state.value}
                />
              </div>
            )}
          </form.Field>

          {editingId ? (
            <CorrectionReasonField
              onChange={setChangeReason}
              value={changeReason}
            />
          ) : null}

          <div className="flex items-end gap-2 md:col-span-3">
            <form.Subscribe
              selector={(state) => ({
                canSubmit: state.canSubmit,
                isSubmitting: state.isSubmitting,
              })}
            >
              {({ canSubmit, isSubmitting }) => (
                <Button
                  disabled={!canSubmit || isSubmitting || update.isPending}
                  size="sm"
                  type="submit"
                >
                  {isSubmitting || update.isPending
                    ? "Guardando..."
                    : editingId
                      ? "Actualizar diagnóstico"
                      : "Guardar diagnóstico"}
                </Button>
              )}
            </form.Subscribe>
            {editingId && (
              <Button
                onClick={() => {
                  setEditingId(null);
                  form.reset();
                  setShowForm(false);
                }}
                size="sm"
                type="button"
                variant="ghost"
              >
                Cancelar
              </Button>
            )}
          </div>
        </form>
      )}

      <DataTable
        columns={columns}
        data={data ?? []}
        emptyDescription="No hay diagnósticos registrados para esta atención."
        emptyTitle="Sin diagnósticos"
        isLoading={isLoading}
        keyExtractor={(row) => row.id}
      />

      <RecordHistoryDialog
        entityId={historyId}
        entityType="diagnosis"
        onOpenChange={(open) => {
          if (!open) {
            setHistoryId(null);
          }
        }}
        open={historyId !== null}
        title="Historial del diagnóstico"
      />
    </div>
  );
}
