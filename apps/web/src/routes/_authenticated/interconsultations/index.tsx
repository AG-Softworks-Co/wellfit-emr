import { Button } from "@ibt-his-platform/ui/components/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@ibt-his-platform/ui/components/card";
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
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  createFileRoute,
  Link,
  useNavigate,
  useSearch,
} from "@tanstack/react-router";
import {
  Eye,
  FilterX,
  Mail,
  MessageSquare,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";

import { DataTable } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import {
  orpc,
  queryClient,
  withSuppressedAccessDeniedToast,
} from "@/utils/orpc";

const searchSchema = z.object({
  encounterId: z.string().optional(),
});

export const Route = createFileRoute("/_authenticated/interconsultations/")({
  beforeLoad: routeAccessBeforeLoad("/interconsultations"),
  component: InterconsultationsListPage,
  validateSearch: searchSchema,
});

const interconsultationSchema = z.object({
  encounterId: z.string().min(1, "Requerido"),
  requestedSpecialty: z.string().min(1, "Requerido"),
  requestedBy: z.string().min(1, "Requerido"),
  reasonText: z.string().min(1, "Requerido"),
  requestedAt: z.string().min(1, "Requerido"),
});

function CreateInterconsultationForm({
  onCancel,
  defaultEncounterId,
}: {
  onCancel: () => void;
  defaultEncounterId?: string;
}) {
  const [encounterSearch, setEncounterSearch] = useState("");
  const [practitionerSearch, setPractitionerSearch] = useState("");

  const { data: encountersData, isLoading: encountersLoading } = useQuery(
    orpc.encounters.list.queryOptions({
      input: {
        limit: 20,
        offset: 0,
        search: encounterSearch || undefined,
      },
    })
  );

  const { data: defaultEncounterData } = useQuery({
    ...orpc.encounters.get.queryOptions({
      input: { id: defaultEncounterId ?? "" },
    }),
    enabled: !!defaultEncounterId,
  });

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
    ...orpc.interconsultations.create.mutationOptions(),
    onSuccess: () => {
      toast.success("Interconsulta creada");
      queryClient.invalidateQueries({
        queryKey: orpc.interconsultations.list.key({ type: "query" }),
      });
      onCancel();
    },
    onError: (error: Error) => {
      toast.error(error.message || "Error al crear interconsulta");
    },
  });

  const form = useForm({
    defaultValues: {
      encounterId: defaultEncounterId ?? "",
      requestedSpecialty: "",
      requestedBy: "",
      reasonText: "",
      requestedAt: new Date().toISOString().slice(0, 16),
    },
    onSubmit: async ({ value }) => {
      await create.mutateAsync({
        encounterId: value.encounterId,
        requestedSpecialty: value.requestedSpecialty,
        requestedBy: value.requestedBy,
        reasonText: value.reasonText,
        requestedAt: new Date(value.requestedAt),
        status: "requested",
      });
    },
    validators: {
      onSubmit: interconsultationSchema,
    },
  });

  return (
    <Card className="mx-6">
      <CardHeader>
        <CardTitle>Nueva interconsulta</CardTitle>
      </CardHeader>
      <CardContent>
        <form
          className="grid grid-cols-1 gap-3 md:grid-cols-3"
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            form.handleSubmit();
          }}
        >
          <form.Field name="encounterId">
            {(field) => (
              <div className="space-y-1">
                <Label htmlFor={field.name}>Atención *</Label>
                <SearchSelect
                  emptyMessage="Escribe para buscar atenciones"
                  loading={encountersLoading}
                  onChange={(v) => field.handleChange(v)}
                  onSearchChange={setEncounterSearch}
                  options={[
                    ...(defaultEncounterData && defaultEncounterId
                      ? [
                          {
                            value: defaultEncounterData.id,
                            label:
                              defaultEncounterData.reasonForVisit ||
                              "Sin motivo",
                            description: new Date(
                              defaultEncounterData.startedAt
                            ).toLocaleDateString("es-PE"),
                          },
                        ]
                      : []),
                    ...(encountersData?.encounters ?? [])
                      .filter((e) => e.id !== defaultEncounterId)
                      .map((e) => ({
                        value: e.id,
                        label: e.reasonForVisit || "Sin motivo",
                        description: new Date(e.startedAt).toLocaleDateString(
                          "es-PE"
                        ),
                      })),
                  ]}
                  placeholder="Buscar atención..."
                  required
                  search={encounterSearch}
                  value={field.state.value}
                />
                {field.state.meta.errors.map((error) => (
                  <p className="text-destructive text-xs" key={String(error)}>
                    {String(error)}
                  </p>
                ))}
              </div>
            )}
          </form.Field>

          <form.Field name="requestedSpecialty">
            {(field) => (
              <div className="space-y-1">
                <Label htmlFor={field.name}>Especialidad solicitada *</Label>
                <Input
                  id={field.name}
                  name={field.name}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                  placeholder="Ej: cardiología"
                  required
                  value={field.state.value}
                />
                {field.state.meta.errors.map((error) => (
                  <p className="text-destructive text-xs" key={String(error)}>
                    {String(error)}
                  </p>
                ))}
              </div>
            )}
          </form.Field>

          <form.Field name="requestedBy">
            {(field) => (
              <div className="space-y-1">
                <Label htmlFor={field.name}>Solicitado por *</Label>
                <SearchSelect
                  emptyMessage="Escribe para buscar profesionales"
                  loading={practitionersLoading}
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
                  required
                  search={practitionerSearch}
                  value={field.state.value}
                />
                {field.state.meta.errors.map((error) => (
                  <p className="text-destructive text-xs" key={String(error)}>
                    {String(error)}
                  </p>
                ))}
              </div>
            )}
          </form.Field>

          <form.Field name="reasonText">
            {(field) => (
              <div className="space-y-1 md:col-span-2">
                <Label htmlFor={field.name}>Motivo *</Label>
                <Input
                  id={field.name}
                  name={field.name}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                  required
                  value={field.state.value}
                />
                {field.state.meta.errors.map((error) => (
                  <p className="text-destructive text-xs" key={String(error)}>
                    {String(error)}
                  </p>
                ))}
              </div>
            )}
          </form.Field>

          <form.Field name="requestedAt">
            {(field) => (
              <div className="space-y-1">
                <Label htmlFor={field.name}>Fecha solicitud *</Label>
                <Input
                  id={field.name}
                  name={field.name}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                  required
                  type="datetime-local"
                  value={field.state.value}
                />
                {field.state.meta.errors.map((error) => (
                  <p className="text-destructive text-xs" key={String(error)}>
                    {String(error)}
                  </p>
                ))}
              </div>
            )}
          </form.Field>

          <div className="flex items-end gap-2 md:col-span-3">
            <Button
              onClick={onCancel}
              size="sm"
              type="button"
              variant="outline"
            >
              Cancelar
            </Button>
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
                  {isSubmitting ? "Guardando..." : "Guardar interconsulta"}
                </Button>
              )}
            </form.Subscribe>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function InterconsultationsListPage() {
  const navigate = useNavigate();
  const { encounterId: defaultEncounterId } = useSearch({
    from: "/_authenticated/interconsultations/",
  });
  const [encounterId, setEncounterId] = useState("");
  const [encounterSearch, setEncounterSearch] = useState("");
  const [queryEncounterSearch, setQueryEncounterSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [limit] = useState(25);
  const [showForm, setShowForm] = useState(!!defaultEncounterId);
  const [filterStatus, setFilterStatus] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => {
      setQueryEncounterSearch(encounterSearch);
    }, 300);
    return () => clearTimeout(timer);
  }, [encounterSearch]);

  useEffect(() => {
    document.title = "Interconsultas | IBT HIS Platform";
    return () => {
      document.title = "IBT HIS Platform";
    };
  }, []);

  const { data: encountersData, isLoading: encountersLoading } = useQuery(
    orpc.encounters.list.queryOptions({
      input: {
        limit: 20,
        offset: 0,
        search: queryEncounterSearch || undefined,
      },
    })
  );

  const { data, isLoading } = useQuery(
    withSuppressedAccessDeniedToast(
      orpc.interconsultations.list.queryOptions({
        input: {
          limit,
          offset,
          encounterId: encounterId || undefined,
          status: filterStatus || undefined,
          sortDirection: "desc",
        },
      })
    )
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

  const respondMutation = useMutation({
    ...orpc.interconsultations.respond.mutationOptions(),
    onSuccess: () => {
      toast.success("Interconsulta respondida");
      queryClient.invalidateQueries({
        queryKey: orpc.interconsultations.list.key({ type: "query" }),
      });
    },
    onError: (error: Error) => {
      toast.error(error.message || "Error al responder");
    },
  });

  const columns = [
    /* A quién, antes que qué: una lista sin paciente obliga a abrirla entera. */
    {
      accessor: (row: NonNullable<typeof data>["items"][0]) =>
        row.patientName ?? "—",
      header: "Paciente",
    },
    {
      header: "Especialidad",
      accessor: (row: NonNullable<typeof data>["items"][0]) => (
        <span className="inline-flex items-center gap-1.5">
          <Mail size={14} />
          {row.requestedSpecialty}
        </span>
      ),
    },
    {
      header: "Motivo",
      accessor: (row: NonNullable<typeof data>["items"][0]) => row.reasonText,
    },
    {
      header: "Estado",
      accessor: (row: NonNullable<typeof data>["items"][0]) => (
        <span
          className={`inline-flex border px-1.5 py-0.5 font-medium text-[10px] ${
            row.status === "requested"
              ? "border-amber-200 bg-amber-50 text-amber-700"
              : row.status === "completed"
                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                : "border-slate-200 bg-slate-50 text-slate-700"
          }`}
        >
          {row.status}
        </span>
      ),
    },
    {
      header: "Fecha solicitud",
      accessor: (row: NonNullable<typeof data>["items"][0]) =>
        new Date(row.requestedAt).toLocaleString("es-PE"),
    },
    {
      header: "Acciones",
      accessor: (row: NonNullable<typeof data>["items"][0]) => (
        <div className="flex items-center gap-1">
          <Link
            aria-label="Ver interconsulta"
            className="inline-flex text-muted-foreground hover:text-foreground"
            params={{ interconsultationId: row.id }}
            to="/interconsultations/$interconsultationId"
          >
            <Eye size={14} />
          </Link>
          {row.status === "requested" && (
            <Button
              onClick={() =>
                respondMutation.mutate({
                  id: row.id,
                  status: "completed",
                })
              }
              size="xs"
              variant="outline"
            >
              Completar
            </Button>
          )}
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
            <Trash2 size={12} />
          </Button>
        </div>
      ),
      className: "w-32",
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        actions={
          <Button onClick={() => setShowForm((s) => !s)} size="sm">
            <Plus size={14} />
            {showForm ? "Cancelar" : "Nueva interconsulta"}
          </Button>
        }
        description="Solicitudes de interconsulta y remisión entre especialidades"
        icon={MessageSquare}
        iconBgClass="bg-teal-50 text-teal-600"
        title="Interconsultas"
      />

      {showForm && (
        <CreateInterconsultationForm
          defaultEncounterId={defaultEncounterId}
          onCancel={() => setShowForm(false)}
        />
      )}

      <div className="px-6">
        <div className="mb-3 flex flex-wrap items-end gap-2">
          <div className="flex items-center gap-2">
            <Search className="text-muted-foreground" size={14} />
            <SearchSelect
              className="max-w-xs"
              clearable
              emptyMessage="Escribe para buscar atenciones"
              loading={encountersLoading}
              onChange={(v) => {
                setEncounterId(v);
                setOffset(0);
              }}
              onSearchChange={setEncounterSearch}
              options={
                encountersData?.encounters.map((e) => ({
                  value: e.id,
                  label: e.reasonForVisit || "Sin motivo",
                  description: new Date(e.startedAt).toLocaleDateString(
                    "es-PE"
                  ),
                })) ?? []
              }
              placeholder="Filtrar por atención..."
              search={encounterSearch}
              value={encounterId}
            />
          </div>
          <div className="space-y-1">
            <Label className="text-[10px]">Estado</Label>
            <Select
              onValueChange={(v) => {
                setFilterStatus(v as string);
                setOffset(0);
              }}
              value={filterStatus}
            >
              <SelectTrigger className="w-40">
                <SelectValue placeholder="Todos" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="">Todos</SelectItem>
                <SelectItem value="requested">Solicitada</SelectItem>
                <SelectItem value="completed">Completada</SelectItem>
                <SelectItem value="cancelled">Cancelada</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {(encounterId || filterStatus) && (
            <Button
              onClick={() => {
                setEncounterId("");
                setEncounterSearch("");
                setFilterStatus("");
                setOffset(0);
              }}
              size="sm"
              variant="ghost"
            >
              <FilterX size={14} />
              Limpiar filtros
            </Button>
          )}
        </div>

        <DataTable
          columns={columns}
          data={data?.items ?? []}
          emptyDescription={
            encounterId || filterStatus
              ? "Ninguna interconsulta coincide con los filtros aplicados."
              : "No se encontraron interconsultas."
          }
          emptyTitle={
            encounterId || filterStatus
              ? "Sin resultados"
              : "Sin interconsultas"
          }
          isLoading={isLoading}
          keyExtractor={(row) => row.id}
          onRowClick={(row) => {
            navigate({
              to: "/interconsultations/$interconsultationId",
              params: { interconsultationId: row.id },
            });
          }}
          pagination={
            data
              ? {
                  limit,
                  offset,
                  total: data.total,
                  onPageChange: setOffset,
                }
              : undefined
          }
        />
      </div>
    </div>
  );
}
