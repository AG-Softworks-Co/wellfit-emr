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
import {
  allergenLabel,
  isAllergyVerifiable,
  isNonDrugAllergen,
} from "@/lib/allergen-label";
import { orpc } from "@/utils/orpc";
import { AllergyRecodingPanel } from "./allergy-recoding-panel";

const ATC_GROUP_PATTERN = /^[A-V]\d{2}[A-Z]$/;

/**
 * El alergeno se codifica, no se escribe.
 *
 * Los dos campos que habia aqui —«Codigo de sustancia» y «Sistema de
 * codificacion», ambos de texto libre— dejaban registrar «Penicilina» y
 * confiar en que alguien lo comparara despues con un ATC. Nadie podia: son
 * vocabularios distintos. Ahora se elige un subgrupo ATC del catalogo, que es
 * lo unico que el sistema puede cotejar al prescribir.
 */
const allergySchema = z.object({
  substanceCode: z
    .string()
    .min(1, "Requerido")
    .regex(ATC_GROUP_PATTERN, "Elija un grupo del catalogo"),
  codeSystem: z.string().min(1, "Requerido"),
  criticality: z.string(),
  reactionText: z.string(),
  status: z.string().min(1, "Requerido"),
  recordedBy: z.string().min(1, "Requerido"),
});

export function AllergiesTab({ patientId }: { patientId: string }) {
  const queryClient = useQueryClient();
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [changeReason, setChangeReason] = useState("");
  const [historyId, setHistoryId] = useState<string | null>(null);
  const [practitionerSearch, setPractitionerSearch] = useState("");
  const [allergenSearch, setAllergenSearch] = useState("");

  const { data, isLoading } = useQuery({
    ...orpc.clinicalRecords.listAllergies.queryOptions({
      input: { patientId },
    }),
    enabled: !!patientId,
  });

  const { data: allergenData, isLoading: allergenLoading } = useQuery(
    orpc.peruReference.listAllergenGroups.queryOptions({
      input: { limit: 25, search: allergenSearch || undefined },
    })
  );

  const { data: practitionersData, isLoading: practitionersLoading } = useQuery(
    orpc.facilities.listPractitioners.queryOptions({
      input: {
        limit: 20,
        offset: 0,
        search: practitionerSearch || undefined,
      },
    })
  );

  const create = useMutation({
    ...orpc.clinicalRecords.createAllergy.mutationOptions(),
    onSuccess: () => {
      toast.success("Alergia registrada");
      setShowForm(false);
      setEditingId(null);
      form.reset();
      queryClient.invalidateQueries({
        queryKey: orpc.clinicalRecords.listAllergies.key({ type: "query" }),
      });
    },
    onError: (error: Error) => {
      toast.error(`Error: ${error.message}`);
    },
  });

  const update = useMutation({
    ...orpc.clinicalRecords.updateAllergy.mutationOptions(),
    onSuccess: () => {
      setChangeReason("");
      toast.success("Alergia actualizada");
      setShowForm(false);
      setEditingId(null);
      form.reset();
      queryClient.invalidateQueries({
        queryKey: orpc.clinicalRecords.listAllergies.key({ type: "query" }),
      });
    },
    onError: (error: Error) => {
      toast.error(`Error: ${error.message}`);
    },
  });

  const form = useForm({
    defaultValues: {
      substanceCode: "",
      // El sistema de codificacion ya no se escribe: se deriva de que el
      // alergeno se elige del catalogo ATC. Un desplegable con un solo valor
      // posible es una pregunta cuya respuesta ya se conoce.
      codeSystem: "ATC",
      criticality: "",
      reactionText: "",
      status: "active",
      recordedBy: "",
    },
    onSubmit: async ({ value }) => {
      if (editingId) {
        await update.mutateAsync({
          changeReason,
          id: editingId,
          substanceCode: value.substanceCode,
          codeSystem: value.codeSystem,
          criticality: value.criticality || null,
          reactionText: value.reactionText || null,
          status: value.status,
        });
      } else {
        await create.mutateAsync({
          patientId,
          substanceCode: value.substanceCode,
          codeSystem: value.codeSystem,
          criticality: value.criticality || null,
          reactionText: value.reactionText || null,
          status: value.status,
          recordedBy: value.recordedBy,
          recordedAt: new Date(),
        });
      }
    },
    validators: {
      onSubmit: allergySchema,
    },
  });

  function startEdit(row: NonNullable<typeof data>[0]) {
    setEditingId(row.id);
    form.setFieldValue("substanceCode", row.substanceCode);
    form.setFieldValue("codeSystem", row.codeSystem);
    setAllergenSearch("");
    form.setFieldValue("criticality", row.criticality ?? "");
    form.setFieldValue("reactionText", row.reactionText ?? "");
    form.setFieldValue("status", row.status);
    setShowForm(true);
  }

  const columns = [
    {
      header: "Alérgeno",
      accessor: (row: NonNullable<typeof data>[0]) => allergenLabel(row),
    },
    {
      header: "Se comprueba",
      accessor: (row: NonNullable<typeof data>[0]) => {
        if (isAllergyVerifiable(row.codeSystem)) {
          return row.substanceCode;
        }
        // Un alérgeno no farmacológico tampoco coteja, pero está bien
        // clasificado: pedir que se recodifique un dato correcto entrena a
        // ignorar el aviso, y entonces deja de avisar el que sí importa.
        if (isNonDrugAllergen(row.codeSystem)) {
          return (
            <span className="text-muted-foreground">
              No aplica — no es fármaco
            </span>
          );
        }
        return (
          <span className="text-amber-700 dark:text-amber-500">
            No — recodifique
          </span>
        );
      },
    },
    {
      header: "Crítica",
      accessor: (row: NonNullable<typeof data>[0]) => row.criticality ?? "—",
    },
    {
      header: "Reacción",
      accessor: (row: NonNullable<typeof data>[0]) => row.reactionText ?? "—",
    },
    {
      header: "Estado",
      accessor: (row: NonNullable<typeof data>[0]) => row.status,
    },
    {
      header: "Registrado por",
      accessor: (row: NonNullable<typeof data>[0]) => row.recordedBy,
    },
    {
      header: "",
      accessor: (row: NonNullable<typeof data>[0]) => (
        <div className="flex gap-0.5">
          <Button
            aria-label="Editar alergia"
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
      {/*
        El panel va arriba y no al final de la tabla: una alergia que no se
        comprueba es lo primero que hay que saber al abrir esta pestaña, no una
        nota al pie. Se pinta solo cuando hay alguna.
      */}
      <AllergyRecodingPanel patientId={patientId} />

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
          {showForm ? "Cancelar" : "Agregar alergia"}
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
          <form.Field name="substanceCode">
            {(field) => (
              <div className="space-y-1 md:col-span-2">
                <Label htmlFor={field.name}>Alérgeno *</Label>
                <SearchSelect
                  emptyMessage="Escriba el fármaco al que reaccionó: «penicilina», «ibuprofeno»…"
                  loading={allergenLoading}
                  onChange={(v) => field.handleChange(v)}
                  onSearchChange={setAllergenSearch}
                  options={(allergenData?.groups ?? []).map((group) => ({
                    value: group.code,
                    label: group.label
                      ? `${group.label} · ${group.code}`
                      : group.code,
                    // Un grupo sin nombre declarado muestra las sustancias que
                    // de verdad contiene: es un dato comprobable, y quien
                    // registra puede reconocer ahí el fármaco del paciente.
                    description: group.substances.slice(0, 6).join(", "),
                  }))}
                  placeholder="Buscar por fármaco o grupo…"
                  required
                  search={allergenSearch}
                  value={field.state.value}
                />
                <p className="text-muted-foreground text-xs">
                  Se guarda el grupo ATC: es lo que se compara al prescribir.
                  Una alergia sin codificar se muestra, pero no se comprueba.
                </p>
                {field.state.meta.errors.map((error) => (
                  <p className="text-destructive text-xs" key={error?.message}>
                    {error?.message}
                  </p>
                ))}
              </div>
            )}
          </form.Field>

          <form.Field name="criticality">
            {(field) => (
              <div className="space-y-1">
                <Label htmlFor={field.name}>Criticidad</Label>
                <Select
                  onValueChange={(v) => field.handleChange(v as string)}
                  value={field.state.value}
                >
                  <SelectTrigger id={field.name}>
                    <SelectValue placeholder="Seleccione..." />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="low">Baja</SelectItem>
                    <SelectItem value="high">Alta</SelectItem>
                    <SelectItem value="unable-to-assess">
                      No evaluable
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
          </form.Field>

          <form.Field name="reactionText">
            {(field) => (
              <div className="space-y-1 md:col-span-2">
                <Label htmlFor={field.name}>Texto de reacción</Label>
                <Input
                  className="text-xs"
                  id={field.name}
                  name={field.name}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                  placeholder="Describa la reacción"
                  value={field.state.value}
                />
              </div>
            )}
          </form.Field>

          <form.Field name="status">
            {(field) => (
              <div className="space-y-1">
                <Label htmlFor={field.name}>Estado *</Label>
                <Select
                  onValueChange={(v) => field.handleChange(v as string)}
                  value={field.state.value}
                >
                  <SelectTrigger id={field.name}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="active">Activa</SelectItem>
                    <SelectItem value="inactive">Inactiva</SelectItem>
                    <SelectItem value="resolved">Resuelta</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
          </form.Field>

          <form.Field name="recordedBy">
            {(field) => (
              <div className="space-y-1 md:col-span-2">
                <Label htmlFor={field.name}>Registrado por *</Label>
                <SearchSelect
                  emptyMessage="Escribe para buscar profesionales"
                  id={field.name}
                  loading={practitionersLoading}
                  name={field.name}
                  onBlur={field.handleBlur}
                  onChange={(v) => field.handleChange(v)}
                  onSearchChange={setPractitionerSearch}
                  options={
                    practitionersData?.practitioners.map((p) => ({
                      value: p.id,
                      label: p.fullName,
                      description: p.documentNumber,
                    })) ?? []
                  }
                  placeholder="Buscar profesional..."
                  search={practitionerSearch}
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

          {editingId ? (
            <CorrectionReasonField
              onChange={setChangeReason}
              value={changeReason}
            />
          ) : null}

          <div className="flex items-end gap-2">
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
                      ? "Actualizar alergia"
                      : "Guardar alergia"}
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
        emptyDescription="No hay alergias registradas para este paciente."
        emptyTitle="Sin alergias"
        isLoading={isLoading}
        keyExtractor={(row) => row.id}
      />

      <RecordHistoryDialog
        entityId={historyId}
        entityType="allergy_intolerance"
        onOpenChange={(open) => {
          if (!open) {
            setHistoryId(null);
          }
        }}
        open={historyId !== null}
        title="Historial de la alergia"
      />
    </div>
  );
}
