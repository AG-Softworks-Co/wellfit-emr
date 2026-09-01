import type { ReactNode } from "react";

import { useMyAccess } from "@/hooks/use-my-access";

/**
 * Oculta un control cuando el usuario no tiene el permiso.
 *
 * El servidor es siempre quien decide: cada procedimiento vuelve a comprobar
 * el permiso y responde 403. Esto es la otra mitad, la de la interfaz — que
 * nadie vea un botón que va a rebotar. Mientras `useMyAccess` está cargando no
 * se muestra nada, para no enseñar y esconder el control en el primer render.
 */
export function PermissionGate({
  children,
  fallback = null,
  permission,
}: {
  children: ReactNode;
  fallback?: ReactNode;
  permission: string;
}): ReactNode {
  const { hasPermission, isLoading } = useMyAccess();

  if (isLoading) {
    return null;
  }

  return hasPermission(permission) ? children : fallback;
}
