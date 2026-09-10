import { Button } from "@ibt-his-platform/ui/components/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@ibt-his-platform/ui/components/card";
import { Input } from "@ibt-his-platform/ui/components/input";
import { Label } from "@ibt-his-platform/ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@ibt-his-platform/ui/components/select";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Archive, Eye, FilterX, Pencil, Plus, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { DataTable } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import {
  getRetentionEntityTypeLabel,
  RETENTION_ENTITY_TYPE_OPTIONS,
  RetentionEntitySelect,
} from "@/components/retention-entity-select";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import { orpc, queryClient } from "@/utils/orpc";

export const Route = createFileRoute("/_authenticated/retention-records/")({
  beforeLoad: routeAccessBeforeLoad("/retention-records"),
  component: RetentionRecordsPage,
});

const LIMIT = 50;

/*
  La lista de clases NO vive aquí, y esto es la corrección del defecto.

  Había una lista local de siete opciones —`hc_paper`, `hc_digital`, `rips`,
  `interoperabilidad`, `imagenes`, `administrativo`, `legal`— y el servidor
  acepta otras ocho. **No coincidía ni una.** Cada intento de crear un registro
  moría en el `.refine()` del router con «Invalid retention class», y como
  `retention-records` no tenía recorrido E2E, la pantalla llevaba rota sin que
  nadie lo notara.

  Una de aquellas opciones era `rips`: una clase retirada junto con el módulo
  colombiano que la pantalla seguía ofreciendo como si existiera.

  Ahora las clases se piden a `masterData.listRetentionClasses`. No es solo
  quitar el residuo: es que una pantalla no puede tener su propia idea de lo que
  el servidor acepta, porque cuando las dos ideas se separan gana el servidor y
  pierde el usuario.
*/
const LEGAL_HOLD_OPTIONS = [
  { value: "false", label: "No" },
  { value: "true", label: "Sí" },
] as const;

function useRetentionCatalog() {
  const { data } = useQuery(orpc.masterData.listRetentionClasses.queryOptions());
  return data;
}

function getLegalHoldLabel(value: string): string | undefined {
  return LEGAL_HOLD_OPTIONS.find((option) => option.value === value)?.label;
}

function getLegalHoldFilterLabel(value: string): string | undefined {
  if (value === "true") {
    return "Sí";
  }
  if (value === "false") {
    return "No";
  }
  return;
}

function RetentionRecordsPage() {
  const navigate = useNavigate();
  const retentionCatalog = useRetentionCatalog();
  const retentionClassOptions = retentionCatalog?.classes ?? [];
  const retentionClassLabel = (value: string) =>
    retentionClassOptions.find((option) => option.code === value)?.label;
  const [offset, setOffset] = useState(0);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [entityType, setEntityType] = useState("");
  const [entityId, setEntityId] = useState("");
  const [retentionClass, setRetentionClass] = useState("");
  const [triggerDate, setTriggerDate] = useState("");
  const [legalHold, setLegalHold] = useState("false");

  const [filterEntityType, setFilterEntityType] = useState("");
  const [filterEntityId, setFilterEntityId] = useState("");
  const [filterLegalHold, setFilterLegalHold] = useState("");

  const hasListScope = Boolean(filterEntityType && filterEntityId);

  useEffect(() => {
    document.title = "Retención documental | IBT HIS Platform";
    return () => {
      document.title = "IBT HIS Platform";
    };
  }, []);

  const { data, isLoading } = useQuery({
    ...orpc.retentionRecords.list.queryOptions({
      input: {
        limit: LIMIT,
        offset,
        sortDirection: "asc",
        entityType: filterEntityType,
        entityId: filterEntityId,
        legalHoldFlag:
          filterLegalHold === "" ? undefined : filterLegalHold === "true",
      },
    }),
    enabled: hasListScope,
  });

  const createMutation = useMutation({
    ...orpc.retentionRecords.create.mutationOptions(),
    onSuccess: () => {
      toast.success("Registro de retención creado");
      queryClient.invalidateQueries({
        queryKey: orpc.retentionRecords.list.key({ type: "query" }),
      });
      setShowForm(false);
      setEntityType("");
      setEntityId("");
      setRetentionClass("");
      setTriggerDate("");
      setLegalHold("false");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Error al crear registro");
    },
  });

  const deleteMutation = useMutation({
    ...orpc.retentionRecords.delete.mutationOptions(),
    onSuccess: () => {
      toast.success("Registro eliminado");
      queryClient.invalidateQueries({
        queryKey: orpc.retentionRecords.list.key({ type: "query" }),
      });
    },
    onError: (error: Error) => {
      toast.error(error.message || "Error al eliminar registro");
    },
  });

  const updateMutation = useMutation({
    ...orpc.retentionRecords.update.mutationOptions(),
    onSuccess: () => {
      toast.success("Registro actualizado");
      setEditingId(null);
      setEntityType("");
      setEntityId("");
      setRetentionClass("");
      setTriggerDate("");
      setLegalHold("false");
      setShowForm(false);
      queryClient.invalidateQueries({
        queryKey: orpc.retentionRecords.list.key({ type: "query" }),
      });
    },
    onError: (error: Error) => {
      toast.error(error.message || "Error al actualizar registro");
    },
  });

  function resetForm() {
    setEditingId(null);
    setEntityType("");
    setEntityId("");
    setRetentionClass("");
    setTriggerDate("");
    setLegalHold("false");
  }

  function startEdit(row: NonNullable<typeof data>["items"][0]) {
    setEditingId(row.id);
    setEntityType(row.entityType);
    setEntityId(row.entityId);
    setRetentionClass(row.retentionClass);
    setTriggerDate(new Date(row.triggerDate).toISOString().slice(0, 10));
    // disposalEligibilityDate is computed server-side; show if exists
    if (row.disposalEligibilityDate) {
      // keep for display if needed
    }
    setLegalHold(row.legalHoldFlag ? "true" : "false");
    setShowForm(true);
  }

  function handleCreate() {
    if (!(entityType && entityId && retentionClass && triggerDate)) {
      toast.error("Complete todos los campos obligatorios");
      return;
    }
    if (editingId) {
      updateMutation.mutate({
        id: editingId,
        entityType,
        entityId,
        retentionClass,
        triggerDate: new Date(triggerDate),
        legalHoldFlag: legalHold === "true",
      });
    } else {
      createMutation.mutate({
        entityType,
        entityId,
        retentionClass,
        triggerDate: new Date(triggerDate),
        legalHoldFlag: legalHold === "true",
      });
    }
  }

  const columns = [
    {
      header: "Entidad",
      accessor: (row: { entityType: string; entityId: string }) => (
        <div className="space-y-0.5">
          <span className="font-medium text-xs">
            {getRetentionEntityTypeLabel(row.entityType) ?? row.entityType}
          </span>
          <p className="font-mono text-[10px] text-muted-foreground">
            {row.entityId.slice(0, 12)}…
          </p>
        </div>
      ),
    },
    {
      header: "Clase",
      accessor: (row: { retentionClass: string }) =>
        retentionClassLabel(row.retentionClass) ?? row.retentionClass,
    },
    {
      header: "Fecha disparador",
      accessor: (row: { triggerDate: Date }) =>
        new Date(row.triggerDate).toLocaleDateString("es-PE"),
    },
    {
      header: "Disposición elegible",
      accessor: (row: {
        disposalEligibilityDate: Date | null;
        legalHoldFlag: boolean;
      }) => (
        <span className="inline-flex items-center gap-1.5">
          <span>
            {row.disposalEligibilityDate
              ? new Date(row.disposalEligibilityDate).toLocaleDateString(
                  "es-PE"
                )
              : "No aplica"}
          </span>
          {row.legalHoldFlag && (
            <span className="inline-flex border border-red-200 bg-red-50 px-1.5 py-0.5 font-medium text-[10px] text-red-700">
              Legal hold
            </span>
          )}
        </span>
      ),
    },
    {
      header: "Estado",
      accessor: (row: {
        disposalEligibilityDate: Date | null;
        legalHoldFlag: boolean;
      }) => {
        const isEligible =
          !row.legalHoldFlag &&
          row.disposalEligibilityDate !== null &&
          new Date(row.disposalEligibilityDate) < new Date();
        return (
          <span
            className={`inline-flex border px-1.5 py-0.5 font-medium text-[10px] ${
              isEligible
                ? "border-amber-200 bg-amber-50 text-amber-700"
                : row.legalHoldFlag
                  ? "border-red-200 bg-red-50 text-red-700"
                  : "border-emerald-200 bg-emerald-50 text-emerald-700"
            }`}
          >
            {isEligible
              ? "Elegible disposición"
              : row.legalHoldFlag
                ? "Retención legal"
                : "Vigente"}
          </span>
        );
      },
    },
    {
      header: "Acciones",
      accessor: (row: { id: string }) => (
        <div className="flex items-center gap-1">
          <Link
            aria-label="Ver registro de retención"
            className="inline-flex text-muted-foreground hover:text-foreground"
            params={{ recordId: row.id }}
            to="/retention-records/$recordId"
          >
            <Eye size={14} />
          </Link>
          <Button
            aria-label="Editar registro de retención"
            onClick={() =>
              startEdit(row as NonNullable<typeof data>["items"][0])
            }
            size="icon-xs"
            variant="ghost"
          >
            <Pencil size={12} />
          </Button>
          <Button
            aria-label="Eliminar registro de retención"
            disabled={deleteMutation.isPending}
            onClick={() => {
              if (
                confirm("¿Eliminar este registro de retencion permanentemente?")
              ) {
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
      className: "w-24",
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        actions={
          <Button
            onClick={() => {
              if (showForm) {
                resetForm();
                setShowForm(false);
              } else {
                setShowForm(true);
              }
            }}
            size="sm"
          >
            {showForm ? <X size={14} /> : <Plus size={14} />}
            {showForm ? "Cancelar" : "Nuevo registro"}
          </Button>
        }
        description="Control de retención y disposición documental"
        icon={Archive}
        iconBgClass="bg-slate-100 text-slate-600"
        title="Retención documental"
      />

      <div className="px-6">
        <div className="flex flex-wrap items-center gap-2 rounded-md border bg-card px-3 py-2.5 shadow-sm">
          <Select
            onValueChange={(v) => {
              setFilterEntityType(v as string);
              setFilterEntityId("");
              setOffset(0);
            }}
            value={filterEntityType}
          >
            <SelectTrigger className="h-8 w-44 bg-background text-xs">
              <SelectValue placeholder="Tipo de entidad *">
                {getRetentionEntityTypeLabel(filterEntityType)}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {RETENTION_ENTITY_TYPE_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <RetentionEntitySelect
            className="h-8 w-56 bg-background text-xs"
            entityType={filterEntityType}
            onChange={(nextEntityId) => {
              setFilterEntityId(nextEntityId);
              setOffset(0);
            }}
            value={filterEntityId}
          />
          <Select
            onValueChange={(v) => {
              setFilterLegalHold(v as string);
              setOffset(0);
            }}
            value={filterLegalHold}
          >
            <SelectTrigger className="h-8 w-32 bg-background text-xs">
              <SelectValue placeholder="Legal hold">
                {getLegalHoldFilterLabel(filterLegalHold)}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="">Todos</SelectItem>
              <SelectItem value="true">Sí</SelectItem>
              <SelectItem value="false">No</SelectItem>
            </SelectContent>
          </Select>
          {(filterEntityType || filterEntityId || filterLegalHold) && (
            <Button
              className="h-8 gap-1 text-xs"
              onClick={() => {
                setFilterEntityType("");
                setFilterEntityId("");
                setFilterLegalHold("");
                setOffset(0);
              }}
              size="sm"
              variant="ghost"
            >
              <FilterX size={12} />
              Limpiar filtros
            </Button>
          )}
        </div>
      </div>

      {showForm && (
        <Card className="mx-6" key={editingId || "new"} size="sm">
          <CardHeader>
            <CardTitle>
              {editingId
                ? "Editar registro de retención"
                : "Nuevo registro de retención"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form
              className="grid grid-cols-1 gap-3 sm:grid-cols-3"
              onSubmit={handleCreate}
            >
              <div className="space-y-1">
                <Label htmlFor="rr-entity-type">Tipo de entidad *</Label>
                <Select
                  onValueChange={(v) => {
                    setEntityType(v as string);
                    setEntityId("");
                  }}
                  value={entityType}
                >
                  <SelectTrigger id="rr-entity-type">
                    <SelectValue placeholder="Seleccionar...">
                      {getRetentionEntityTypeLabel(entityType)}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {RETENTION_ENTITY_TYPE_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="rr-entity-id">Entidad *</Label>
                <RetentionEntitySelect
                  entityType={entityType}
                  id="rr-entity-id"
                  onChange={setEntityId}
                  required
                  value={entityId}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="rr-retention-class">Clase de retención *</Label>
                <Select
                  onValueChange={(v) => setRetentionClass(v as string)}
                  value={retentionClass}
                >
                  <SelectTrigger id="rr-retention-class">
                    <SelectValue placeholder="Seleccionar...">
                      {retentionClassLabel(retentionClass)}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {retentionClassOptions.map((option) => (
                      <SelectItem key={option.code} value={option.code}>
                        {option.label}
                        {option.durationYears === null
                          ? ""
                          : ` · ${option.durationYears} años`}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="rr-trigger-date">Fecha disparador *</Label>
                <Input
                  id="rr-trigger-date"
                  onChange={(e) => setTriggerDate(e.target.value)}
                  required
                  type="date"
                  value={triggerDate}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="rr-legal-hold">Legal hold</Label>
                <Select
                  onValueChange={(v) => setLegalHold(v as string)}
                  value={legalHold}
                >
                  <SelectTrigger id="rr-legal-hold">
                    <SelectValue placeholder="Seleccionar...">
                      {getLegalHoldLabel(legalHold)}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {LEGAL_HOLD_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-end gap-2 sm:col-span-3">
                <Button
                  disabled={
                    createMutation.isPending || updateMutation.isPending
                  }
                  size="sm"
                  type="submit"
                >
                  {createMutation.isPending || updateMutation.isPending
                    ? "Guardando..."
                    : editingId
                      ? "Actualizar"
                      : "Guardar"}
                </Button>
                <Button
                  onClick={() => {
                    resetForm();
                    setShowForm(false);
                  }}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  Cancelar
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      <div className="px-6">
        {hasListScope ? (
          <DataTable
            columns={columns}
            data={data?.items ?? []}
            emptyDescription="No hay registros de retención para esta entidad."
            emptyTitle="Sin registros"
            isLoading={isLoading}
            keyExtractor={(row) => row.id}
            onRowClick={(row) => {
              navigate({
                to: "/retention-records/$recordId",
                params: { recordId: row.id },
              });
            }}
            pagination={
              data
                ? {
                    limit: LIMIT,
                    offset,
                    total: data.total,
                    onPageChange: setOffset,
                  }
                : undefined
            }
          />
        ) : (
          <EmptyState
            description="Seleccione el tipo de entidad e ingrese su ID para consultar los registros de retención asociados."
            title="Indique la entidad a consultar"
          />
        )}
      </div>
    </div>
  );
}
