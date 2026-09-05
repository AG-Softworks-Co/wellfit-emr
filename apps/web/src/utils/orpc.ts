import type { AppRouterClient } from "@ibt-his-platform/api/routers/index";
import { env } from "@ibt-his-platform/env/web";
import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { ACCESS_DENIED_TOAST, isAccessDeniedError } from "@/lib/orpc-errors";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
    },
  },
  queryCache: new QueryCache({
    onError: (error, query) => {
      // Una pantalla que ya explica el fallo en su sitio no necesita ademas un
      // aviso flotante. La lista de atenciones, por ejemplo, dice «elija una
      // sede» donde iria la tabla; el toast solo apilaba el mismo mensaje una
      // vez por consulta —cinco, contando los contadores— sobre una explicacion
      // que ya estaba a la vista.
      if (query.meta?.suppressErrorToast) {
        return;
      }
      if (isAccessDeniedError(error)) {
        if (query.meta?.suppressAccessDeniedToast) {
          return;
        }
        toast.error(ACCESS_DENIED_TOAST);
        return;
      }
      toast.error(`Error: ${error.message}`, {
        action: {
          label: "Reintentar",
          onClick: query.invalidate,
        },
      });
    },
  }),
  mutationCache: new MutationCache({
    onError: (error) => {
      if (isAccessDeniedError(error)) {
        toast.error(ACCESS_DENIED_TOAST);
      }
    },
  }),
});

export const link = new RPCLink({
  url: `${env.VITE_SERVER_URL}/rpc`,
  fetch(url, options) {
    return fetch(url, {
      ...options,
      credentials: "include",
    });
  },
});

export const client: AppRouterClient = createORPCClient(link);

export const orpc = createTanstackQueryUtils(client);

/** Avoid duplicate FORBIDDEN toasts when route guards already redirect. */
/**
 * Marca una consulta cuyo fallo se muestra dentro de la pantalla.
 *
 * Usar esto obliga a lo otro: si se silencia el aviso, la pantalla **tiene** que
 * decir lo que paso. Silenciar sin explicar deja un vacio que se lee como «no
 * hay datos», que es peor que el toast.
 */
export function withInlineErrorHandling<T>(options: T): T {
  const currentMeta =
    typeof options === "object" &&
    options !== null &&
    "meta" in options &&
    options.meta &&
    typeof options.meta === "object"
      ? (options.meta as Record<string, unknown>)
      : {};

  return {
    ...(options as object),
    meta: { ...currentMeta, suppressErrorToast: true },
  } as T;
}

export function withSuppressedAccessDeniedToast<T>(options: T): T {
  const currentMeta =
    typeof options === "object" &&
    options !== null &&
    "meta" in options &&
    options.meta &&
    typeof options.meta === "object"
      ? (options.meta as Record<string, unknown>)
      : {};

  return {
    ...(options as object),
    meta: {
      ...currentMeta,
      suppressAccessDeniedToast: true,
    },
  } as T;
}
