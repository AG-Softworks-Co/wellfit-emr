import { Lock } from "lucide-react";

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
  children: React.ReactNode;
  fallback?: React.ReactNode;
  permission: string;
}): React.ReactNode {
  const { hasPermission, isLoading } = useMyAccess();

  if (isLoading) {
    return null;
  }

  return hasPermission(permission) ? children : fallback;
}

/**
 * Aviso de solo lectura. Se muestra cuando el usuario puede consultar una
 * pantalla pero no modificarla, para que la ausencia de los botones se lea
 * como una decisión del sistema y no como un fallo.
 */
export function ReadOnlyNotice({
  children = "Solo lectura: tu rol puede consultar esta información, pero no modificarla.",
  permission,
}: {
  children?: React.ReactNode;
  permission: string;
}) {
  const { hasPermission, isLoading } = useMyAccess();

  if (isLoading || hasPermission(permission)) {
    return null;
  }

  return (
    <p className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-amber-800 text-sm dark:text-amber-300">
      <Lock aria-hidden="true" className="shrink-0" size={14} />
      {children}
    </p>
  );
}
