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
import { Eye, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { DataTable } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import { PermissionGate, ReadOnlyNotice } from "@/components/permission-gate";
import { PERMISSIONS } from "@/lib/permissions";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import { orpc, queryClient } from "@/utils/orpc";

export const Route = createFileRoute(
  "/_authenticated/facilities/practitioner-roles"
)({
  beforeLoad: routeAccessBeforeLoad("/facilities/practitioner-roles"),
  component: PractitionerRolesPage,
});

const LIMIT = 50;
/*
  Aquí había una lista de nueve «roles» escrita a mano —Odontólogo, Psicólogo,
  Farmacéutico, Técnico de laboratorio, Radiólogo— que no eran roles sino
  PROFESIONES, y cuyos códigos no existen en `CLINICAL_ROLES`: elegir cualquiera
  de ellos creaba una fila que el servidor ahora rechaza.

  Los roles salen de `masterData.listClinicalRoles` y la especialidad, que es lo
  que en realidad se quería expresar la mitad de las veces, tiene su propio
  campo contra `specialties.v0.yaml`.
*/

function PractitionerRolesPage() {
  const _navigate = useNavigate();
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState("");
  const [querySearch, setQuerySearch] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [practitionerId, setPractitionerId] = useState("");
  const [practitionerSearch, setPractitionerSearch] = useState("");
  const [organizationId, setOrganizationId] = useState("");
  const [roleCode, setRoleCode] = useState("");
  const [specialtyCode, setSpecialtyCode] = useState("");
  const [siteId, setSiteId] = useState("");
  const [startAt, setStartAt] = useState("");
  const [endAt, setEndAt] = useState("");

  useEffect(() => {
    document.title = "Roles de profesionales | IBT HIS Platform";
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
    orpc.practitionerRoles.list.queryOptions({
      input: {
        limit: LIMIT,
        offset,
        sortDirection: "asc",
      },
    })
  );

  const { data: practitionersData, isLoading: practitionersLoading } = useQuery(
    orpc.facilities.listPractitioners.queryOptions({
      input: {
        limit: 50,
        offset: 0,
        search: practitionerSearch || undefined,
      },
    })
  );

  const { data: orgsData } = useQuery(
    orpc.facilities.listOrganizations.queryOptions({
      input: { limit: 100, offset: 0 },
    })
  );

  const { data: sitesData } = useQuery(
    orpc.facilities.listSites.queryOptions({
      input: { limit: 100, offset: 0 },
    })
  );

  /*
    Rol y especialidad, cada uno de su catálogo. Añadir una especialidad al YAML
    o un rol a `CLINICAL_ROLES` los pone en estos desplegables sin tocar este
    fichero: no hay una segunda lista que mantener en paralelo.
  */
  const { data: clinicalRoles } = useQuery(
    orpc.masterData.listClinicalRoles.queryOptions({ input: {} })
  );
  const { data: specialties } = useQuery(
    orpc.scheduling.listSpecialties.queryOptions({ input: {} })
  );

  const createMutation = useMutation({
    ...orpc.practitionerRoles.create.mutationOptions(),
    onSuccess: () => {
      toast.success("Rol asignado correctamente");
      resetForm();
      setShowForm(false);
      refetch();
    },
    onError: (error: Error) => {
      toast.error(`Error al asignar rol: ${error.message}`);
    },
  });

  const deleteMutation = useMutation({
    ...orpc.practitionerRoles.delete.mutationOptions(),
    onSuccess: () => {
      toast.success("Rol eliminado");
      queryClient.invalidateQueries({
        queryKey: orpc.practitionerRoles.list.key({ type: "query" }),
      });
    },
    onError: (error: Error) => {
      toast.error(`Error al eliminar rol: ${error.message}`);
    },
  });

  const updateMutation = useMutation({
    ...orpc.practitionerRoles.update.mutationOptions(),
    onSuccess: () => {
      toast.success("Rol actualizado");
      setEditingId(null);
      resetForm();
      setShowForm(false);
      queryClient.invalidateQueries({
        queryKey: orpc.practitionerRoles.list.key({ type: "query" }),
      });
    },
    onError: (error: Error) => {
      toast.error(`Error al actualizar rol: ${error.message}`);
    },
  });

  function resetForm() {
    setEditingId(null);
    setPractitionerId("");
    setPractitionerSearch("");
    setOrganizationId("");
    setRoleCode("");
    setSiteId("");
    setStartAt("");
    setEndAt("");
  }

  function startEdit(row: Role) {
    setEditingId(row.id);
    setPractitionerId(row.practitionerId);
    setOrganizationId(row.organizationId);
    setRoleCode(row.roleCode);
    setSpecialtyCode(row.specialtyCode ?? "");
    setSiteId(row.siteId ?? "");
    setStartAt(new Date(row.startAt).toISOString().slice(0, 10));
    setEndAt(row.endAt ? new Date(row.endAt).toISOString().slice(0, 10) : "");
    setShowForm(true);
  }

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!(practitionerId && organizationId && roleCode && startAt)) {
      toast.error(
        "Profesional, organización, rol y fecha de inicio son obligatorios"
      );
      return;
    }
    const payload = {
      practitionerId,
      organizationId,
      roleCode,
      specialtyCode: specialtyCode || null,
      siteId: siteId || null,
      startAt: new Date(startAt),
      endAt: endAt ? new Date(endAt) : null,
    };
    if (editingId) {
      updateMutation.mutate({ id: editingId, ...payload });
    } else {
      createMutation.mutate(payload);
    }
  };

  const practitionerMap = new Map(
    practitionersData?.practitioners.map(
      (p: { id: string; fullName: string }) => [p.id, p.fullName]
    )
  );
  const orgMap = new Map(
    orgsData?.organizations.map((o: { id: string; name: string }) => [
      o.id,
      o.name,
    ])
  );
  const siteMap = new Map(
    sitesData?.sites.map((s: { id: string; name: string }) => [s.id, s.name])
  );

  const roleLabelMap = new Map(
    (clinicalRoles?.roles ?? []).map((r) => [r.code, r.displayName])
  );
  const specialtyLabelMap = new Map(
    (specialties ?? []).map((sp) => [sp.code, sp.name])
  );

  type Role = NonNullable<typeof data>["items"][0];

  const items =
    data?.items.filter((r) => {
      if (!querySearch) {
        return true;
      }
      const q = querySearch.toLowerCase();
      const practitionerName = practitionerMap.get(r.practitionerId) ?? "";
      const orgName = orgMap.get(r.organizationId) ?? "";
      const roleLabel = roleLabelMap.get(r.roleCode) ?? r.roleCode;
      return (
        practitionerName.toLowerCase().includes(q) ||
        orgName.toLowerCase().includes(q) ||
        roleLabel.toLowerCase().includes(q) ||
        r.roleCode.toLowerCase().includes(q)
      );
    }) ?? [];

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
              <Plus size={14} />
              <span className="ml-1.5">{showForm ? "Cancelar" : "Nuevo"}</span>
            </Button>
          </PermissionGate>
        }
        description="Administre los roles asignados a profesionales de salud"
        title="Roles de profesionales"
      />

      <div className="px-6">
        <ReadOnlyNotice permission={PERMISSIONS.FACILITIES_WRITE} />
      </div>

      <div className="p-6">
        {showForm && (
          <Card className="mb-6" key={editingId || "new"}>
            <CardHeader>
              <CardTitle>
                {editingId ? "Editar rol" : "Nuevo rol de profesional"}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <form
                className="grid grid-cols-1 gap-4 sm:grid-cols-3"
                onSubmit={handleCreate}
              >
                <div className="space-y-1.5">
                  <Label htmlFor="role-practitioner">Profesional *</Label>
                  <SearchSelect
                    emptyMessage="Buscar profesional"
                    id="role-practitioner"
                    loading={practitionersLoading}
                    onChange={(v) => {
                      setPractitionerId(v);
                    }}
                    onSearchChange={setPractitionerSearch}
                    options={
                      practitionersData?.practitioners.map((p) => ({
                        value: p.id,
                        label: p.fullName,
                        description: `${p.documentType} ${p.documentNumber}`,
                      })) ?? []
                    }
                    placeholder="Seleccionar profesional..."
                    required
                    search={practitionerSearch}
                    value={practitionerId}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="role-org">Organización *</Label>
                  <Select
                    onValueChange={(v) => setOrganizationId(v as string)}
                    value={organizationId}
                  >
                    <SelectTrigger id="role-org">
                      <SelectValue placeholder="Seleccionar..." />
                    </SelectTrigger>
                    <SelectContent>
                      {orgsData?.organizations.map(
                        (org: { id: string; name: string }) => (
                          <SelectItem key={org.id} value={org.id}>
                            {org.name}
                          </SelectItem>
                        )
                      )}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="role-code">Rol *</Label>
                  <Select
                    onValueChange={(v) => setRoleCode(v as string)}
                    value={roleCode}
                  >
                    <SelectTrigger id="role-code">
                      <SelectValue placeholder="Seleccionar..." />
                    </SelectTrigger>
                    <SelectContent>
                      {(clinicalRoles?.roles ?? []).map((r) => (
                        <SelectItem key={r.code} value={r.code}>
                          {r.displayName}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="role-specialty">Especialidad</Label>
                  <Select
                    onValueChange={(v) =>
                      setSpecialtyCode(v === "__none__" ? "" : (v as string))
                    }
                    value={specialtyCode || "__none__"}
                  >
                    <SelectTrigger id="role-specialty">
                      <SelectValue placeholder="Sin especialidad" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">Sin especialidad</SelectItem>
                      {(specialties ?? []).map((sp) => (
                        <SelectItem key={sp.code} value={sp.code}>
                          {sp.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-[11px] text-muted-foreground">
                    No todo rol tiene especialidad. Enfermería asistencial y
                    farmacia ejercen sin ella.
                  </p>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="role-site">Sede</Label>
                  <Select
                    onValueChange={(v) => setSiteId(v as string)}
                    value={siteId}
                  >
                    <SelectTrigger id="role-site">
                      <SelectValue placeholder="Seleccionar..." />
                    </SelectTrigger>
                    <SelectContent>
                      {sitesData?.sites.map(
                        (site: { id: string; name: string }) => (
                          <SelectItem key={site.id} value={site.id}>
                            {site.name}
                          </SelectItem>
                        )
                      )}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="role-start">Fecha inicio *</Label>
                  <Input
                    id="role-start"
                    onChange={(e) => setStartAt(e.target.value)}
                    required
                    type="date"
                    value={startAt}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="role-end">Fecha fin</Label>
                  <Input
                    id="role-end"
                    onChange={(e) => setEndAt(e.target.value)}
                    type="date"
                    value={endAt}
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

        <div className="mb-4 flex items-center gap-2">
          <Input
            className="max-w-xs"
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por profesional, rol u organización..."
            value={search}
          />
        </div>

        <DataTable
          columns={[
            {
              header: "Rol",
              accessor: (row: Role) => (
                <span className="font-medium">
                  {roleLabelMap.get(row.roleCode) ?? row.roleCode}
                  {row.specialtyCode ? (
                    <span className="ml-2 text-muted-foreground">
                      ·{" "}
                      {specialtyLabelMap.get(row.specialtyCode) ??
                        row.specialtyCode}
                    </span>
                  ) : null}
                </span>
              ),
            },
            {
              header: "Profesional",
              accessor: (row: Role) =>
                practitionerMap.get(row.practitionerId) ??
                `${row.practitionerId.slice(0, 8)}…`,
            },
            {
              header: "Organización",
              accessor: (row: Role) =>
                orgMap.get(row.organizationId) ??
                `${row.organizationId.slice(0, 8)}…`,
            },
            {
              header: "Sede",
              accessor: (row: Role) =>
                row.siteId
                  ? (siteMap.get(row.siteId) ?? `${row.siteId.slice(0, 8)}…`)
                  : "—",
            },
            {
              header: "Inicio",
              accessor: (row: Role) =>
                new Date(row.startAt).toLocaleDateString("es-PE"),
            },
            {
              header: "Fin",
              accessor: (row: Role) =>
                row.endAt
                  ? new Date(row.endAt).toLocaleDateString("es-PE")
                  : "—",
            },
            {
              header: "Acciones",
              accessor: (row: Role) => (
                <div className="flex items-center gap-1">
                  <Link
                    aria-label="Ver profesional"
                    className="inline-flex text-muted-foreground hover:text-foreground"
                    params={{ practitionerId: row.practitionerId }}
                    to="/facilities/practitioners/$practitionerId"
                  >
                    <Eye size={14} />
                  </Link>
                  <PermissionGate permission={PERMISSIONS.FACILITIES_WRITE}>
                    <Button
                      aria-label="Editar rol"
                      onClick={() => startEdit(row)}
                      size="icon-xs"
                      variant="ghost"
                    >
                      <Pencil size={12} />
                    </Button>
                    <Button
                      aria-label="Eliminar rol"
                      disabled={deleteMutation.isPending}
                      onClick={() => {
                        if (confirm("¿Eliminar este rol permanentemente?")) {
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
          data={items}
          emptyDescription="No se encontraron roles de profesionales."
          emptyTitle="Sin roles"
          isLoading={isLoading}
          keyExtractor={(row: Role) => row.id}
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
