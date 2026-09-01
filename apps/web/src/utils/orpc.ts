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
