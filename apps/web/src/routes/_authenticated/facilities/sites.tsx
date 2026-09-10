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
import {
  Building2,
  Eye,
  FilterX,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { DataTable } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import { PermissionGate, ReadOnlyNotice } from "@/components/permission-gate";
import { PERMISSIONS } from "@/lib/permissions";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import { orpc, queryClient } from "@/utils/orpc";

export const Route = createFileRoute("/_authenticated/facilities/sites")({
  beforeLoad: routeAccessBeforeLoad("/facilities/sites"),
  component: SitesPage,
});

const LIMIT = 50;

function SitesPage() {
  const navigate = useNavigate();
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState("");
  const [querySearch, setQuerySearch] = useState("");
  const [filterOrgId, setFilterOrgId] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [siteCode, setSiteCode] = useState("");
  const [organizationId, setOrganizationId] = useState("");
  const [orgSearch, setOrgSearch] = useState("");
  const [ipressCode, setIpressCode] = useState("");
  const [ubigeoCode, setUbigeoCode] = useState("");
  const [ubigeoSearch, setUbigeoSearch] = useState("");
  const [address, setAddress] = useState("");

  useEffect(() => {
    document.title = "Sedes | IBT HIS Platform";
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

  const { data, isLoading, refetch } = useQuery(
    orpc.facilities.listSites.queryOptions({
      input: {
        limit: LIMIT,
        offset,
        search: querySearch || undefined,
        organizationId: filterOrgId || undefined,
      },
    })
  );

  const { data: orgsData } = useQuery(
    orpc.facilities.listOrganizations.queryOptions({
      input: {
        limit: 100,
        offset: 0,
      },
    })
  );

  const { data: formOrgsData, isLoading: formOrgsLoading } = useQuery({
    ...orpc.facilities.listOrganizations.queryOptions({
      input: {
        limit: 20,
        offset: 0,
        search: orgSearch || undefined,
      },
    }),
    enabled: showForm,
  });

  const { data: selectedOrganization } = useQuery({
    ...orpc.facilities.getOrganization.queryOptions({
      input: { id: organizationId },
    }),
    enabled: showForm && Boolean(organizationId),
  });

  const { data: municipalitiesData, isLoading: municipalitiesLoading } =
    useQuery({
      ...orpc.masterData.searchUbigeo.queryOptions({
        input: { limit: 20, search: ubigeoSearch },
      }),
      enabled: showForm,
    });

  const organizationOptions = useMemo(() => {
    const options =
      formOrgsData?.organizations.map((org) => ({
        value: org.id,
        label: org.name,
        description: org.ruc ?? undefined,
      })) ?? [];

    if (
      selectedOrganization &&
      !options.some((option) => option.value === selectedOrganization.id)
    ) {
      options.unshift({
        value: selectedOrganization.id,
        label: selectedOrganization.name,
        description: selectedOrganization.ruc ?? undefined,
      });
    }

    return options;
  }, [formOrgsData?.organizations, selectedOrganization]);

  const municipalityOptions = useMemo(
    () =>
      municipalitiesData?.entries.map((entry) => ({
        value: entry.code,
        label: entry.path,
        description: entry.code,
      })) ?? [],
    [municipalitiesData?.entries]
  );

  const createMutation = useMutation({
    ...orpc.facilities.createSite.mutationOptions(),
    onSuccess: () => {
      toast.success("Sede creada correctamente");
      setName("");
      setSiteCode("");
      setOrganizationId("");
      setOrgSearch("");
      setIpressCode("");
      setUbigeoCode("");
      setUbigeoSearch("");
      setAddress("");
      setShowForm(false);
      refetch();
    },
    onError: (error: Error) => {
      toast.error(`Error al crear sede: ${error.message}`);
    },
  });

  const deleteMutation = useMutation({
    ...orpc.facilities.deleteSite.mutationOptions(),
    onSuccess: () => {
      toast.success("Sede eliminada");
      queryClient.invalidateQueries({
        queryKey: orpc.facilities.listSites.key({ type: "query" }),
      });
    },
    onError: (error: Error) => {
      toast.error(`Error al eliminar sede: ${error.message}`);
    },
  });

  const updateMutation = useMutation({
    ...orpc.facilities.updateSite.mutationOptions(),
    onSuccess: () => {
      toast.success("Sede actualizada");
      setEditingId(null);
      setName("");
      setSiteCode("");
      setOrganizationId("");
      setOrgSearch("");
      setIpressCode("");
      setUbigeoCode("");
      setUbigeoSearch("");
      setAddress("");
      setShowForm(false);
      queryClient.invalidateQueries({
        queryKey: orpc.facilities.listSites.key({ type: "query" }),
      });
    },
    onError: (error: Error) => {
      toast.error(`Error al actualizar sede: ${error.message}`);
    },
  });

  function resetForm() {
    setEditingId(null);
    setName("");
    setSiteCode("");
    setOrganizationId("");
    setOrgSearch("");
    setIpressCode("");
    setUbigeoCode("");
    setUbigeoSearch("");
    setAddress("");
  }

  function startEdit(row: Site) {
    setEditingId(row.id);
    setName(row.name);
    setSiteCode(row.siteCode);
    setOrganizationId(row.organizationId);
    setOrgSearch("");
    setIpressCode(row.ipressCode ?? "");
    setUbigeoCode(row.ubigeoCode ?? "");
    setUbigeoSearch("");
    setAddress(row.address ?? "");
    setShowForm(true);
  }

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!(name.trim() && siteCode.trim() && organizationId)) {
      toast.error("Complete nombre, código de sede y organización");
      return;
    }
    if (editingId) {
      updateMutation.mutate({
        id: editingId,
        name: name.trim(),
        siteCode: siteCode.trim(),
        organizationId,
        ipressCode: ipressCode.trim() || null,
        ubigeoCode: ubigeoCode.trim() || null,
        address: address.trim() || null,
      });
    } else {
      createMutation.mutate({
        name: name.trim(),
        siteCode: siteCode.trim(),
        organizationId,
        ipressCode: ipressCode.trim() || null,
        ubigeoCode: ubigeoCode.trim() || null,
        address: address.trim() || null,
      });
    }
  };

  const orgMap = new Map(
    orgsData?.organizations.map((o: { id: string; name: string }) => [
      o.id,
      o.name,
    ])
  );
  type Site = NonNullable<typeof data>["sites"][0];

  return (
    <div className="flex flex-col">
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
              {showForm ? <X size={14} /> : <Plus size={14} />}
              <span className="ml-1.5">
                {showForm ? "Cancelar" : "Nueva sede"}
              </span>
            </Button>
          </PermissionGate>
        }
        description="Administre las sedes de atención"
        icon={Building2}
        iconBgClass="bg-sky-50 text-sky-600"
        title="Sedes"
      />

      <div className="px-6">
        <ReadOnlyNotice permission={PERMISSIONS.FACILITIES_WRITE} />
      </div>

      <div className="p-6">
        {showForm && (
          <Card className="mb-6" key={editingId || "new"} size="sm">
            <CardHeader>
              <CardTitle>{editingId ? "Editar sede" : "Nueva sede"}</CardTitle>
            </CardHeader>
            <CardContent>
              <form
                className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
                onSubmit={handleCreate}
              >
                <div className="space-y-1">
                  <Label htmlFor="site-name">Nombre *</Label>
                  <Input
                    autoFocus={!editingId}
                    id="site-name"
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Nombre de la sede"
                    required
                    value={name}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="site-code">Código de sede *</Label>
                  <Input
                    id="site-code"
                    onChange={(e) => setSiteCode(e.target.value)}
                    placeholder="Código interno de la sede"
                    required
                    value={siteCode}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="site-org">Organización *</Label>
                  <SearchSelect
                    emptyMessage="Escribe para buscar organizaciones"
                    id="site-org"
                    loading={formOrgsLoading}
                    onChange={setOrganizationId}
                    onSearchChange={setOrgSearch}
                    options={organizationOptions}
                    placeholder="Buscar organización..."
                    required
                    search={orgSearch}
                    value={organizationId}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="site-ipress">Código IPRESS (RENIPRESS)</Label>
                  <Input
                    id="site-ipress"
                    inputMode="numeric"
                    maxLength={8}
                    onChange={(e) => setIpressCode(e.target.value)}
                    placeholder="8 dígitos"
                    value={ipressCode}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Identifica el establecimiento ante SUSALUD. No se comprueba
                    contra el padrón: RENIPRESS no está disponible todavía.
                  </p>
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <Label htmlFor="site-muni">Ubicación (UBIGEO)</Label>
                  <SearchSelect
                    clearable
                    emptyMessage="Escribe para buscar la ubicación"
                    id="site-muni"
                    loading={municipalitiesLoading}
                    onChange={setUbigeoCode}
                    onSearchChange={setUbigeoSearch}
                    options={municipalityOptions}
                    placeholder="Buscar ubicación..."
                    search={ubigeoSearch}
                    value={ubigeoCode}
                  />
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <Label htmlFor="site-addr">Dirección</Label>
                  <Input
                    id="site-addr"
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Dirección física de la sede"
                    value={address}
                  />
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
                    variant="ghost"
                  >
                    Cancelar
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        )}

        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-md border bg-card px-3 py-2.5 shadow-sm">
          <div className="flex min-w-[12rem] flex-1 items-center gap-2 rounded-sm border bg-background px-2.5 py-1.5 sm:max-w-sm">
            <Search className="shrink-0 text-muted-foreground" size={14} />
            <Input
              className="h-6 border-0 bg-transparent p-0 text-xs focus-visible:ring-0"
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por nombre o código..."
              value={search}
            />
          </div>
          <Select
            onValueChange={(v) => {
              setFilterOrgId(v as string);
              setOffset(0);
            }}
            value={filterOrgId}
          >
            <SelectTrigger className="h-8 w-48 bg-background text-xs">
              <SelectValue placeholder="Todas las organizaciones">
                {filterOrgId ? orgMap.get(filterOrgId) : undefined}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="">Todas las organizaciones</SelectItem>
              {orgsData?.organizations.map(
                (org: { id: string; name: string }) => (
                  <SelectItem key={org.id} value={org.id}>
                    {org.name}
                  </SelectItem>
                )
              )}
            </SelectContent>
          </Select>
          {(search || filterOrgId) && (
            <Button
              className="h-8 gap-1 text-xs"
              onClick={() => {
                setSearch("");
                setFilterOrgId("");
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

        <DataTable
          columns={[
            {
              header: "Código",
              accessor: (row: Site) => row.siteCode,
            },
            {
              header: "Nombre",
              accessor: (row: Site) => row.name,
            },
            {
              header: "Organización",
              accessor: (row: Site) => orgMap.get(row.organizationId) ?? "—",
            },
            {
              header: "IPRESS",
              accessor: (row: Site) => row.ipressCode ?? "—",
            },
            {
              header: "Distrito",
              accessor: (row: Site) => row.ubigeoCode ?? "—",
            },
            {
              header: "Dirección",
              accessor: (row: Site) => row.address ?? "—",
            },
            {
              header: "Creado",
              accessor: (row: Site) =>
                new Date(row.createdAt).toLocaleDateString("es-PE", {
                  day: "2-digit",
                  month: "short",
                  year: "numeric",
                }),
            },
            {
              header: "Acciones",
              accessor: (row: Site) => (
                <div className="flex items-center gap-1">
                  <Link
                    aria-label="Ver sede"
                    className="inline-flex text-muted-foreground hover:text-foreground"
                    params={{ siteId: row.id }}
                    to="/facilities/sites/$siteId"
                  >
                    <Eye size={14} />
                  </Link>
                  <PermissionGate permission={PERMISSIONS.FACILITIES_WRITE}>
                    <Button
                      aria-label="Editar sede"
                      onClick={() => startEdit(row)}
                      size="icon-xs"
                      variant="ghost"
                    >
                      <Pencil size={12} />
                    </Button>
                    <Button
                      aria-label="Eliminar sede"
                      disabled={deleteMutation.isPending}
                      onClick={() => {
                        if (confirm("¿Eliminar esta sede permanentemente?")) {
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
          ]}
          data={data?.sites ?? []}
          emptyDescription="No se encontraron sedes."
          emptyTitle="Sin sedes"
          isLoading={isLoading}
          keyExtractor={(row: Site) => row.id}
          onRowClick={(row) =>
            navigate({
              to: "/facilities/sites/$siteId",
              params: { siteId: row.id },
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
