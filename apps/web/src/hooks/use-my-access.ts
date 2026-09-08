import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";

import { orpc } from "@/utils/orpc";

export function useMyAccess() {
  const query = useQuery({
    ...orpc.security.getMyAccess.queryOptions(),
    staleTime: 60 * 1000,
    refetchOnWindowFocus: true,
  });

  const permissionSet = useMemo(
    () => new Set(query.data?.permissions ?? []),
    [query.data?.permissions]
  );

  const hasPermission = useCallback(
    (code: string) => permissionSet.has(code),
    [permissionSet]
  );

  const hasAnyPermission = useCallback(
    (codes: readonly string[]) => codes.some((code) => permissionSet.has(code)),
    [permissionSet]
  );

  return {
    ...query,
    hasPermission,
    hasAnyPermission,
    permissions: query.data?.permissions ?? [],
    clinicalRoleCodes: query.data?.clinicalRoleCodes ?? [],
    practitionerId: query.data?.practitionerId ?? null,
    /** Sedes del usuario; vacío con `organizationWideSites` es «todas». */
    siteIds: query.data?.siteIds ?? [],
    organizationWideSites: query.data?.organizationWideSites ?? false,
    twoFactorEnabled: query.data?.twoFactorEnabled ?? false,
    requiresMfaEnrollment: query.data?.requiresMfaEnrollment ?? false,
  };
}
