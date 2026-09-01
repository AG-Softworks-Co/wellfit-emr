import { Button } from "@ibt-his-platform/ui/components/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@ibt-his-platform/ui/components/card";
import { Label } from "@ibt-his-platform/ui/components/label";
import { SearchSelect } from "@ibt-his-platform/ui/components/search-select";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@ibt-his-platform/ui/components/select";
import { Skeleton } from "@ibt-his-platform/ui/components/skeleton";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link2, ShieldCheck, Trash2, Unlink, UserCog } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useMyAccess } from "@/hooks/use-my-access";
import { PERMISSIONS } from "@/lib/permissions";
import { orpc, queryClient } from "@/utils/orpc";

interface LinkedUser {
  effectiveFrom: string | Date;
  email: string;
  linkType: string;
  name: string;
  userId: string;
}

interface ClinicalRoleAssignment {
  effectiveFrom: string | Date;
  effectiveTo: string | Date | null;
  id: string;
  roleCode: string;
  roleName: string;
  siteId: string | null;
  userId: string;
}

interface DirectoryUser {
  email: string;
  id: string;
  name: string;
}

function formatDate(value: string | Date | null): string {
  if (!value) {
    return "—";
  }
  return new Date(value).toLocaleDateString("es-CO", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export function PractitionerAccessCard({
  practitionerId,
}: {
  practitionerId: string;
}) {
  const { hasPermission } = useMyAccess();
  const canRead = hasPermission(PERMISSIONS.ADMIN_USERS_READ);
  const canManage = hasPermission(PERMISSIONS.ADMIN_USERS_MANAGE);

  const [userSearchInput, setUserSearchInput] = useState("");
  const [userSearch, setUserSearch] = useState("");
  const [selectedUserId, setSelectedUserId] = useState("");
  const [roleCode, setRoleCode] = useState("");
  const [roleSiteId, setRoleSiteId] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => {
      setUserSearch(userSearchInput);
    }, 300);
    return () => clearTimeout(timer);
  }, [userSearchInput]);

  const accessQuery = useQuery({
    ...orpc.admin.getPractitionerAccess.queryOptions({
      input: { practitionerId },
    }),
    enabled: canRead,
  });

  const usersQuery = useQuery({
    ...orpc.admin.listUsers.queryOptions({
      input: {
        limit: 10,
        searchValue: userSearch || undefined,
      },
    }),
    enabled: canRead && canManage,
  });

  const rolesCatalogQuery = useQuery({
    ...orpc.admin.listClinicalRoles.queryOptions(),
    enabled: canRead && canManage,
  });

  const sitesQuery = useQuery({
    ...orpc.facilities.listSites.queryOptions({
      input: { limit: 100, offset: 0 },
    }),
    enabled: canRead && canManage,
  });

  const invalidateAccess = () => {
    queryClient.invalidateQueries({
      queryKey: orpc.admin.getPractitionerAccess.key({ type: "query" }),
    });
  };

  const linkMutation = useMutation({
    ...orpc.admin.linkPractitionerUser.mutationOptions(),
    onSuccess: () => {
      toast.success("Cuenta vinculada");
      setSelectedUserId("");
      setUserSearchInput("");
      setUserSearch("");
      invalidateAccess();
    },
    onError: (error: Error) => {
      toast.error(error.message || "Error al vincular cuenta");
    },
  });

  const unlinkMutation = useMutation({
    ...orpc.admin.unlinkPractitionerUser.mutationOptions(),
    onSuccess: () => {
      toast.success("Cuenta desvinculada");
      invalidateAccess();
    },
    onError: (error: Error) => {
      toast.error(error.message || "Error al desvincular cuenta");
    },
  });

  const assignRoleMutation = useMutation({
    ...orpc.admin.assignClinicalRole.mutationOptions(),
    onSuccess: () => {
      toast.success("Rol clínico asignado");
      setRoleCode("");
      setRoleSiteId("");
      invalidateAccess();
    },
    onError: (error: Error) => {
      toast.error(error.message || "Error al asignar rol clínico");
    },
  });

  const removeRoleMutation = useMutation({
    ...orpc.admin.removeClinicalRole.mutationOptions(),
    onSuccess: () => {
      toast.success("Rol clínico retirado");
      invalidateAccess();
    },
    onError: (error: Error) => {
      toast.error(error.message || "Error al retirar rol clínico");
    },
  });

  if (!canRead) {
    return null;
  }

  const links: LinkedUser[] = accessQuery.data?.links ?? [];
  const assignments: ClinicalRoleAssignment[] =
    accessQuery.data?.clinicalRoles ?? [];
  const targetUser = links[0];

  const userOptions = ((usersQuery.data?.users as DirectoryUser[]) ?? []).map(
    (u) => ({ label: `${u.name} (${u.email})`, value: u.id })
  );

  const roleOptions = (rolesCatalogQuery.data?.roles ?? []).map((role) => ({
    label: role.name,
    value: role.code,
  }));

  const siteOptions = (sitesQuery.data?.sites ?? []).map((s) => ({
    label: s.name,
    value: s.id,
  }));

  function handleLink() {
    if (!selectedUserId) {
      toast.error("Seleccione una cuenta de usuario");
      return;
    }
    linkMutation.mutate({ practitionerId, userId: selectedUserId });
  }

  function handleAssignRole() {
    if (!targetUser) {
      toast.error("Vincule una cuenta antes de asignar roles");
      return;
    }
    if (!roleCode) {
      toast.error("Seleccione un rol clínico");
      return;
    }
    assignRoleMutation.mutate({
      roleCode,
      siteId: roleSiteId || null,
      userId: targetUser.userId,
    });
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="flex items-center gap-2">
          <UserCog size={16} />
          Cuenta y acceso
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {accessQuery.isLoading ? (
          <Skeleton className="h-16 w-full" />
        ) : (
          <>
            <div className="space-y-2">
              <p className="font-medium text-[10px] text-muted-foreground uppercase tracking-wide">
                Cuenta vinculada
              </p>
              {links.length === 0 ? (
                <p className="text-muted-foreground text-xs">
                  Este profesional no tiene cuenta de acceso. Vincule una cuenta
                  para que pueda iniciar sesión y registrar atenciones a su
                  nombre.
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {links.map((link) => (
                    <li
                      className="flex items-center justify-between rounded-sm border bg-muted/30 px-2.5 py-1.5"
                      key={link.userId}
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium text-xs">
                          {link.name}
                        </p>
                        <p className="truncate text-[11px] text-muted-foreground">
                          {link.email} · desde {formatDate(link.effectiveFrom)}
                        </p>
                      </div>
                      {canManage ? (
                        <Button
                          aria-label={`Desvincular cuenta de ${link.name}`}
                          disabled={unlinkMutation.isPending}
                          onClick={() =>
                            unlinkMutation.mutate({
                              practitionerId,
                              userId: link.userId,
                            })
                          }
                          size="icon-xs"
                          variant="ghost"
                        >
                          <Unlink size={14} />
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
              {canManage && links.length === 0 ? (
                <div className="flex items-end gap-2">
                  <div className="flex-1 space-y-1">
                    <Label
                      className="font-medium text-[10px] text-muted-foreground"
                      htmlFor="link-user-select"
                    >
                      Cuenta de usuario
                    </Label>
                    <SearchSelect
                      clearable
                      emptyMessage="Sin usuarios que coincidan"
                      id="link-user-select"
                      loading={usersQuery.isLoading}
                      onChange={setSelectedUserId}
                      onSearchChange={setUserSearchInput}
                      options={userOptions}
                      placeholder="Buscar usuario por nombre o correo..."
                      search={userSearchInput}
                      value={selectedUserId}
                    />
                  </div>
                  <Button
                    disabled={linkMutation.isPending}
                    onClick={handleLink}
                    size="sm"
                  >
                    <Link2 size={14} />
                    <span className="ml-1.5">
                      {linkMutation.isPending ? "Vinculando..." : "Vincular"}
                    </span>
                  </Button>
                </div>
              ) : null}
            </div>

            <div className="space-y-2">
              <p className="font-medium text-[10px] text-muted-foreground uppercase tracking-wide">
                Roles clínicos (permisos)
              </p>
              {assignments.length === 0 ? (
                <p className="text-muted-foreground text-xs">
                  {targetUser
                    ? "La cuenta no tiene roles clínicos activos: sin ellos no tiene permisos sobre datos clínicos."
                    : "Vincule una cuenta para gestionar sus roles clínicos."}
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {assignments.map((assignment) => (
                    <li
                      className="flex items-center justify-between rounded-sm border bg-muted/30 px-2.5 py-1.5"
                      key={assignment.id}
                    >
                      <div className="min-w-0">
                        <p className="flex items-center gap-1.5 font-medium text-xs">
                          <ShieldCheck className="text-primary" size={13} />
                          {assignment.roleName}
                        </p>
                        <p className="truncate text-[11px] text-muted-foreground">
                          {assignment.siteId
                            ? `Sede: ${
                                siteOptions.find(
                                  (s) => s.value === assignment.siteId
                                )?.label ?? assignment.siteId
                              }`
                            : "Toda la organización"}{" "}
                          · desde {formatDate(assignment.effectiveFrom)}
                        </p>
                      </div>
                      {canManage ? (
                        <Button
                          aria-label={`Retirar rol ${assignment.roleName}`}
                          disabled={removeRoleMutation.isPending}
                          onClick={() =>
                            removeRoleMutation.mutate({
                              roleCode: assignment.roleCode,
                              userId: assignment.userId,
                            })
                          }
                          size="icon-xs"
                          variant="ghost"
                        >
                          <Trash2 size={14} />
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
              {canManage && targetUser ? (
                <div className="flex items-end gap-2">
                  <div className="flex-1 space-y-1">
                    <Label
                      className="font-medium text-[10px] text-muted-foreground"
                      htmlFor="clinical-role-select"
                    >
                      Rol clínico
                    </Label>
                    <Select
                      onValueChange={(v) => setRoleCode(v as string)}
                      value={roleCode}
                    >
                      <SelectTrigger id="clinical-role-select">
                        <SelectValue placeholder="Seleccionar rol..." />
                      </SelectTrigger>
                      <SelectContent>
                        {roleOptions.map((role) => (
                          <SelectItem key={role.value} value={role.value}>
                            {role.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex-1 space-y-1">
                    <Label
                      className="font-medium text-[10px] text-muted-foreground"
                      htmlFor="clinical-role-site"
                    >
                      Alcance
                    </Label>
                    <Select
                      onValueChange={(v) => setRoleSiteId(v as string)}
                      value={roleSiteId}
                    >
                      <SelectTrigger id="clinical-role-site">
                        <SelectValue placeholder="Toda la organización" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">
                          Toda la organización
                        </SelectItem>
                        {siteOptions.map((s) => (
                          <SelectItem key={s.value} value={s.value}>
                            {s.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <Button
                    disabled={assignRoleMutation.isPending}
                    onClick={handleAssignRole}
                    size="sm"
                  >
                    {assignRoleMutation.isPending ? "Guardando..." : "Asignar"}
                  </Button>
                </div>
              ) : null}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
