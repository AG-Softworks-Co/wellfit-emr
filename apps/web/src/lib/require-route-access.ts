import { redirect } from "@tanstack/react-router";

import { canAccessRoute } from "@/lib/nav-permissions";
import { orpc, queryClient } from "@/utils/orpc";

export async function requireRouteAccess(accessPath: string): Promise<void> {
  const access = await queryClient.fetchQuery(
    orpc.security.getMyAccess.queryOptions()
  );
  const hasPermission = (code: string) => access.permissions.includes(code);

  if (!canAccessRoute(accessPath, hasPermission)) {
    throw redirect({
      to: "/forbidden",
      search: { from: accessPath },
    });
  }
}

/** TanStack Router `beforeLoad` guard for a route permission path. */
export function routeAccessBeforeLoad(accessPath: string) {
  return () => requireRouteAccess(accessPath);
}
