import { Button } from "@ibt-his-platform/ui/components/button";
import { Label } from "@ibt-his-platform/ui/components/label";
import { SearchSelect } from "@ibt-his-platform/ui/components/search-select";
import { Textarea } from "@ibt-his-platform/ui/components/textarea";
import { useForm } from "@tanstack/react-form";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";

import { orpc } from "@/utils/orpc";

import { EvolutionTimeline } from "./evolution-timeline";

const evolutionSchema = z.object({
  authorPractitionerId: z.string().min(1, "Profesional es obligatorio"),
  subjective: z.string().min(1, "Subjetivo es obligatorio"),
  objective: z.string().min(1, "Objetivo es obligatorio"),
  assessment: z.string().min(1, "Análisis es obligatorio"),
  plan: z.string().min(1, "Plan es obligatorio"),
});

export function EvolutionTab({
  encounterId,
  patientId,
}: {
  encounterId: string;
  patientId: string;
}) {
  const queryClient = useQueryClient();
  const [showForm, setShowForm] = useState(false);
  const [practitionerSearch, setPractitionerSearch] = useState("");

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
    ...orpc.clinicalDocuments.create.mutationOptions(),
    onSuccess: () => {
      toast.success("Evolución registrada");
      setShowForm(false);
      form.reset();
      queryClient.invalidateQueries({
        queryKey: orpc.clinicalDocuments.list.key({ type: "query" }),
      });
    },
    onError: (error: Error) => {
      toast.error(`Error: ${error.message}`);
    },
  });

  const form = useForm({
    defaultValues: {
      authorPractitionerId: "",
      subjective: "",
      objective: "",
      assessment: "",
      plan: "",
    },
    onSubmit: async ({ value }) => {
      const textRendered = [
        "SUBJETIVO",
        value.subjective,
        "",
        "OBJETIVO",
        value.objective,
        "",
        "ANÁLISIS",
        value.assessment,
        "",
        "PLAN",
        value.plan,
      ].join("\n");

      await create.mutateAsync({
        patientId,
        encounterId,
        documentType: "evolucion_medica",
        authorPractitionerId: value.authorPractitionerId,
        payloadJson: {
          subjective: value.subjective,
          objective: value.objective,
          assessment: value.assessment,
          plan: value.plan,
        },
        textRendered,
        sections: [
          {
            sectionCode: "subjective",
            sectionOrder: 1,
            sectionPayloadJson: { text: value.subjective },
          },
          {
            sectionCode: "objective",
            sectionOrder: 2,
            sectionPayloadJson: { text: value.objective },
          },
          {
            sectionCode: "assessment",
            sectionOrder: 3,
            sectionPayloadJson: { text: value.assessment },
          },
          {
            sectionCode: "plan",
            sectionOrder: 4,
            sectionPayloadJson: { text: value.plan },
          },
        ],
      });
    },
    validators: {
      onSubmit: evolutionSchema,
    },
  });

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button onClick={() => setShowForm(!showForm)} size="sm">
          {showForm ? <X size={14} /> : <Plus size={14} />}
          {showForm ? "Cancelar" : "Nueva evolución"}
        </Button>
      </div>

      {showForm && (
        <form
          className="space-y-3 border p-4"
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            form.handleSubmit();
          }}
        >
          <form.Field name="authorPractitionerId">
            {(field) => (
              <div className="space-y-1">
                <Label htmlFor={field.name}>Profesional autor *</Label>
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

          <form.Field name="subjective">
            {(field) => (
              <div className="space-y-1">
                <Label htmlFor={field.name}>Subjetivo *</Label>
                <Textarea
                  id={field.name}
                  name={field.name}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                  placeholder="Motivo de consulta, síntomas, historia del paciente..."
                  rows={4}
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

          <form.Field name="objective">
            {(field) => (
              <div className="space-y-1">
                <Label htmlFor={field.name}>Objetivo *</Label>
                <Textarea
                  id={field.name}
                  name={field.name}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                  placeholder="Examen físico, signos vitales, hallazgos..."
                  rows={4}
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

          <form.Field name="assessment">
            {(field) => (
              <div className="space-y-1">
                <Label htmlFor={field.name}>Análisis *</Label>
                <Textarea
                  id={field.name}
                  name={field.name}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                  placeholder="Impresión diagnóstica, interpretación de hallazgos..."
                  rows={4}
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

          <form.Field name="plan">
            {(field) => (
              <div className="space-y-1">
                <Label htmlFor={field.name}>Plan *</Label>
                <Textarea
                  id={field.name}
                  name={field.name}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                  placeholder="Tratamiento, estudios, interconsultas, indicaciones..."
                  rows={4}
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

          <div className="flex justify-end">
            <form.Subscribe
              selector={(state) => ({
                canSubmit: state.canSubmit,
                isSubmitting: state.isSubmitting,
              })}
            >
              {({ canSubmit, isSubmitting }) => (
                <Button
                  disabled={!canSubmit || isSubmitting}
                  size="sm"
                  type="submit"
                >
                  {isSubmitting ? "Guardando..." : "Guardar evolución"}
                </Button>
              )}
            </form.Subscribe>
          </div>
        </form>
      )}

      <EvolutionTimeline encounterId={encounterId} />
    </div>
  );
}
