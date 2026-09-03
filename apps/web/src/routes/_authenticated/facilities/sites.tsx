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
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { DataTable } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import { PermissionGate, ReadOnlyNotice } from "@/components/permission-gate";
import { useMyAccess } from "@/hooks/use-my-access";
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
  const { hasPermission } = useMyAccess();
  const canSyncRips = hasPermission(PERMISSIONS.RIPS_SYNC);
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
  const [municipalityCode, setMunicipalityCode] = useState("");
  const [municipalitySearch, setMunicipalitySearch] = useState("");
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

  const { data: municipioCatalogData, isLoading: municipioCatalogLoading } =
    useQuery({
      ...orpc.ripsReference.listTables.queryOptions({
        input: {
          limit: 1,
          offset: 0,
          search: "Municipio",
          onlyActive: false,
        },
      }),
      enabled: showForm,
    });

  const municipioCatalogReady =
    municipioCatalogData?.tables.some((table) => table.name === "Municipio") ??
    false;

  const { data: municipalitiesData, isLoading: municipalitiesLoading } =
    useQuery({
      ...orpc.ripsReference.listEntries.queryOptions({
        input: {
          tableName: "Municipio",
          limit: 20,
          search: municipalitySearch || undefined,
        },
      }),
      enabled: showForm && municipioCatalogReady,
    });

  const { data: selectedMunicipality } = useQuery({
    ...orpc.ripsReference.getEntry.queryOptions({
      input: {
        tableName: "Municipio",
        code: municipalityCode,
      },
    }),
    enabled: showForm && municipioCatalogReady && Boolean(municipalityCode),
    retry: false,
  });

  const syncMunicipioMutation = useMutation({
    ...orpc.ripsReference.syncTable.mutationOptions(),
    onSuccess: (result) => {
      toast.success(
        `Catálogo Municipio sincronizado: ${result.inserted} nuevas, ${result.updated} actualizadas`
      );
      queryClient.invalidateQueries({
        queryKey: orpc.ripsReference.listTables.key(),
      });
      queryClient.invalidateQueries({
        queryKey: orpc.ripsReference.listEntries.key(),
      });
    },
    onError: (error: Error) => {
      toast.error(`No se pudo sincronizar Municipio: ${error.message}`);
    },
  });

  const organizationOptions = useMemo(() => {
    const options =
      formOrgsData?.organizations.map((org) => ({
        value: org.id,
        label: org.name,
        description: org.taxId ?? org.repsCode ?? undefined,
      })) ?? [];

    if (
      selectedOrganization &&
      !options.some((option) => option.value === selectedOrganization.id)
    ) {
      options.unshift({
        value: selectedOrganization.id,
        label: selectedOrganization.name,
        description:
          selectedOrganization.taxId ??
          selectedOrganization.repsCode ??
          undefined,
      });
    }

    return options;
  }, [formOrgsData?.organizations, selectedOrganization]);

  const municipalityOptions = useMemo(() => {
    const options =
      municipalitiesData?.entries.map((entry) => ({
        value: entry.code,
        label: entry.name,
        description: entry.code,
      })) ?? [];

    if (
      selectedMunicipality &&
      !options.some((option) => option.value === selectedMunicipality.code)
    ) {
      options.unshift({
        value: selectedMunicipality.code,
        label: selectedMunicipality.name,
        description: selectedMunicipality.code,
      });
    }

    return options;
  }, [municipalitiesData?.entries, selectedMunicipality]);

  const createMutation = useMutation({
    ...orpc.facilities.createSite.mutationOptions(),
    onSuccess: () => {
      toast.success("Sede creada correctamente");
      setName("");
      setSiteCode("");
      setOrganizationId("");
      setOrgSearch("");
      setMunicipalityCode("");
      setMunicipalitySearch("");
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
      setMunicipalityCode("");
      setMunicipalitySearch("");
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
    setMunicipalityCode("");
    setMunicipalitySearch("");
    setAddress("");
  }

  function startEdit(row: Site) {
    setEditingId(row.id);
    setName(row.name);
    setSiteCode(row.siteCode);
    setOrganizationId(row.organizationId);
    setOrgSearch("");
    setMunicipalityCode(row.municipalityCode ?? "");
    setMunicipalitySearch("");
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
        municipalityCode: municipalityCode.trim() || null,
        address: address.trim() || null,
      });
    } else {
      createMutation.mutate({
        name: name.trim(),
        siteCode: siteCode.trim(),
        organizationId,
        municipalityCode: municipalityCode.trim() || null,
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
                    placeholder="Código REPS o interno"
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
                <div className="space-y-1 sm:col-span-2">
                  <Label htmlFor="site-muni">Municipio</Label>
                  {showForm &&
                  !municipioCatalogLoading &&
                  !municipioCatalogReady ? (
                    <div className="space-y-2 rounded-sm border border-amber-200 bg-amber-50/80 px-3 py-2 text-amber-950 text-xs dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
                      <p>
                        El catálogo de municipios no está sincronizado. Los
                        formularios de sedes requieren códigos SISPRO
                        actualizados.
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        {canSyncRips ? (
                          <Button
                            disabled={syncMunicipioMutation.isPending}
                            onClick={() =>
                              syncMunicipioMutation.mutate({
                                tableName: "Municipio",
                              })
                            }
                            size="xs"
                            type="button"
                            variant="outline"
                          >
                            <RefreshCw
                              className={
                                syncMunicipioMutation.isPending
                                  ? "animate-spin"
                                  : ""
                              }
                              size={12}
                            />
                            <span className="ml-1">Sincronizar Municipio</span>
                          </Button>
                        ) : null}
                        <Link
                          className="font-medium text-amber-900 underline underline-offset-2 hover:text-amber-950 dark:text-amber-200"
                          to="/catalogs"
                        >
                          Ir a catálogos RIPS
                        </Link>
                      </div>
                    </div>
                  ) : (
                    <SearchSelect
                      clearable
                      disabled={!municipioCatalogReady}
                      emptyMessage="Escribe para buscar municipios"
                      id="site-muni"
                      loading={municipioCatalogLoading || municipalitiesLoading}
                      onChange={setMunicipalityCode}
                      onSearchChange={setMunicipalitySearch}
                      options={municipalityOptions}
                      placeholder="Buscar municipio..."
                      search={municipalitySearch}
                      value={municipalityCode}
                    />
                  )}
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
              header: "Municipio",
              accessor: (row: Site) => row.municipalityCode ?? "—",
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
