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
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Eye, FilterX, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { DataTable } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import { PermissionGate, ReadOnlyNotice } from "@/components/permission-gate";
import { PERMISSIONS } from "@/lib/permissions";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import { orpc, queryClient } from "@/utils/orpc";

export const Route = createFileRoute("/_authenticated/facilities/payers")({
  beforeLoad: routeAccessBeforeLoad("/facilities/payers"),
  component: PayersPage,
});

const LIMIT = 50;

function PayersPage() {
  const navigate = useNavigate();
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState("");
  const [querySearch, setQuerySearch] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [payerType, setPayerType] = useState("");
  const [eapbSearch, setEapbSearch] = useState("");

  /**
   * Solo los financiadores del sistema de salud peruano se eligen de la lista;
   * un particular o una póliza internacional llevan código interno escrito a
   * mano, y el servidor aplica exactamente el mismo criterio antes de guardar.
   *
   * La lista son **esquemas** —SIS, EsSalud, EPS— y no aseguradoras una por
   * una: el padrón de IAFAS de SUSALUD, que las enumeraría con su código, no
   * está disponible (GAP-FIN-001). Antes se cotejaba contra EAPB de SISPRO, o
   * sea contra el registro colombiano de aseguradoras.
   */
  /*
    Los tipos que se cotejan contra el catálogo de esquemas.

    Decía `payerType === "EPS" || payerType === "arl"`, y «ARL» es la figura
    COLOMBIANA de riesgos laborales —en Perú es el SCTR—. Además nunca se
    cumplía: los tipos que hay en la base son `prepaid` y `public`, que no
    estaban en la lista del formulario. Era una condición muerta con texto
    colombiano detrás.

    La divergencia entre la lista del formulario y los valores reales queda
    declarada en GAP-PAY-001; aquí solo se retira lo que decía Colombia.
  */
  const requiresFinancingScheme = payerType === "EPS" || payerType === "public";

  const eapbQuery = useQuery({
    ...orpc.payers.searchFinancing.queryOptions({
      input: { search: eapbSearch.trim() },
    }),
    enabled: requiresFinancingScheme && eapbSearch.trim().length >= 2,
    staleTime: 5 * 60 * 1000,
  });

  const eapbOptions = (eapbQuery.data?.items ?? []).map((entity) => ({
    description: entity.financier,
    label: `${entity.code} · ${entity.name}`,
    value: entity.code,
  }));

  useEffect(() => {
    document.title = "Pagadores | IBT HIS Platform";
    return () => {
      document.title = "IBT HIS Platform";
    };
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      setQuerySearch(search);
      setOffset(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const { data, isLoading } = useQuery(
    orpc.payers.list.queryOptions({
      input: {
        limit: LIMIT,
        offset,
        search: querySearch || undefined,
        status: filterStatus || undefined,
      },
    })
  );

  const createMutation = useMutation({
    ...orpc.payers.create.mutationOptions(),
    onSuccess: () => {
      toast.success("Pagador creado correctamente");
      queryClient.invalidateQueries({
        queryKey: orpc.payers.list.key({ type: "query" }),
      });
      setShowForm(false);
      setName("");
      setCode("");
      setPayerType("");
      setEapbSearch("");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Error al crear pagador");
    },
  });

  const deleteMutation = useMutation({
    ...orpc.payers.delete.mutationOptions(),
    onSuccess: () => {
      toast.success("Pagador eliminado");
      queryClient.invalidateQueries({
        queryKey: orpc.payers.list.key({ type: "query" }),
      });
    },
    onError: (error: Error) => {
      toast.error(error.message || "Error al eliminar pagador");
    },
  });

  const updateMutation = useMutation({
    ...orpc.payers.update.mutationOptions(),
    onSuccess: () => {
      toast.success("Pagador actualizado");
      setEditingId(null);
      setName("");
      setCode("");
      setPayerType("");
      setEapbSearch("");
      setShowForm(false);
      queryClient.invalidateQueries({
        queryKey: orpc.payers.list.key({ type: "query" }),
      });
    },
    onError: (error: Error) => {
      toast.error(error.message || "Error al actualizar pagador");
    },
  });

  function resetForm() {
    setEditingId(null);
    setName("");
    setCode("");
    setPayerType("");
  }

  function startEdit(row: {
    id: string;
    name: string;
    code: string;
    payerType: string;
    status: string;
  }) {
    setEditingId(row.id);
    setName(row.name);
    setCode(row.code);
    setPayerType(row.payerType);
    setShowForm(true);
  }

  function handleCreate() {
    if (!(name && code && payerType)) {
      toast.error("Complete todos los campos obligatorios");
      return;
    }
    if (editingId) {
      updateMutation.mutate({
        id: editingId,
        name,
        code,
        payerType,
        status: "active",
      });
    } else {
      createMutation.mutate({
        name,
        code,
        payerType,
        status: "active",
      });
    }
  }

  const columns = [
    {
      header: "Nombre",
      accessor: (row: { name: string; payerType: string }) => (
        <span className="font-medium">{row.name}</span>
      ),
    },
    {
      header: "Tipo",
      accessor: (row: { payerType: string }) => row.payerType,
    },
    {
      header: "Código",
      accessor: (row: { code: string }) => row.code,
    },
    {
      header: "Estado",
      accessor: (row: { status: string }) => (
        <span
          className={`inline-flex border px-1.5 py-0.5 font-medium text-[10px] ${
            row.status === "active"
              ? "border-emerald-200 bg-emerald-50 text-emerald-700"
              : "border-slate-200 bg-slate-50 text-slate-700"
          }`}
        >
          {row.status === "active" ? "Activo" : row.status}
        </span>
      ),
    },
    {
      header: "Acciones",
      accessor: (row: {
        id: string;
        name: string;
        code: string;
        payerType: string;
        status: string;
      }) => (
        <div className="flex items-center gap-1">
          <Link
            aria-label="Ver pagador"
            className="inline-flex text-muted-foreground hover:text-foreground"
            params={{ payerId: row.id }}
            to="/facilities/payers/$payerId"
          >
            <Eye size={14} />
          </Link>
          <PermissionGate permission={PERMISSIONS.FACILITIES_WRITE}>
            <Button
              aria-label="Editar pagador"
              onClick={() => startEdit(row)}
              size="icon-xs"
              variant="ghost"
            >
              <Pencil size={12} />
            </Button>
            <Button
              aria-label="Eliminar pagador"
              disabled={deleteMutation.isPending}
              onClick={() => {
                if (confirm("¿Eliminar este pagador permanentemente?")) {
                  deleteMutation.mutate({ id: row.id });
                }
              }}
              size="icon-xs"
              variant="ghost"
            >
              <Trash2 size={12} />
            </Button>
          </PermissionGate>
        </div>
      ),
      className: "w-24",
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        actions={
          <PermissionGate permission={PERMISSIONS.FACILITIES_WRITE}>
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
              <Plus size={14} />
              {showForm ? "Cancelar" : "Nuevo pagador"}
            </Button>
          </PermissionGate>
        }
        description="Administración de pagadores y aseguradoras"
        title="Pagadores"
      />

      <div className="px-6">
        <ReadOnlyNotice permission={PERMISSIONS.FACILITIES_WRITE} />
      </div>

      <div className="mx-6 flex flex-wrap items-end gap-2">
        <Input
          className="max-w-sm"
          onChange={(e) => {
            setSearch(e.target.value);
            setOffset(0);
          }}
          placeholder="Buscar pagador..."
          value={search}
        />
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
              <SelectItem value="active">Activo</SelectItem>
              <SelectItem value="inactive">Inactivo</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {(search || filterStatus) && (
          <Button
            onClick={() => {
              setSearch("");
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

      {showForm && (
        <Card className="mx-6" key={editingId || "new"} size="sm">
          <CardHeader>
            <CardTitle>
              {editingId ? "Editar pagador" : "Nuevo pagador"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form
              className="grid grid-cols-1 gap-3 sm:grid-cols-3"
              onSubmit={handleCreate}
            >
              <div className="space-y-1">
                <Label>Nombre *</Label>
                <Input
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Nombre del pagador"
                  required
                  value={name}
                />
              </div>
              <div className="space-y-1">
                <Label>Código *</Label>
                {requiresFinancingScheme ? (
                  <>
                    <SearchSelect
                      emptyMessage="Sin coincidencias en los esquemas de financiamiento"
                      loading={eapbQuery.isFetching}
                      onChange={(value) => {
                        setCode(value);
                        const match = eapbQuery.data?.items.find(
                          (entity) => entity.code === value
                        );
                        if (match && !name) {
                          setName(match.name);
                        }
                      }}
                      onSearchChange={setEapbSearch}
                      options={eapbOptions}
                      placeholder="Buscar por código o razón social"
                      required
                      search={eapbSearch}
                      value={code}
                    />
                    <p className="text-[11px] text-muted-foreground">
                      Esquemas de financiamiento del sistema de salud peruano.
                      El padrón de IAFAS de SUSALUD, que enumeraría cada
                      aseguradora con su código, no está disponible
                      (GAP-FIN-001).
                    </p>
                  </>
                ) : (
                  <Input
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="Código único"
                    required
                    value={code}
                  />
                )}
              </div>
              <div className="space-y-1">
                <Label>Tipo *</Label>
                <Select
                  onValueChange={(v) => setPayerType(v as string)}
                  value={payerType}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Seleccionar..." />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="EPS">EPS</SelectItem>
                    <SelectItem value="prepaid">Prepago</SelectItem>
                    <SelectItem value="SOAT">SOAT</SelectItem>
                    <SelectItem value="particular">Particular</SelectItem>
                    <SelectItem value="plan_complementario">
                      Plan complementario
                    </SelectItem>
                    <SelectItem value="public">Público (SIS / EsSalud)</SelectItem>
                    <SelectItem value="otro">Otro</SelectItem>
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
        <DataTable
          columns={columns}
          data={data?.items ?? []}
          emptyDescription="No hay pagadores registrados."
          emptyTitle="Sin pagadores"
          isLoading={isLoading}
          keyExtractor={(row) => row.id}
          onRowClick={(row) =>
            navigate({
              to: "/facilities/payers/$payerId",
              params: { payerId: row.id },
            })
          }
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
      </div>
    </div>
  );
}
