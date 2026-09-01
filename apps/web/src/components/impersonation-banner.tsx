import { Button } from "@ibt-his-platform/ui/components/button";
import { useMutation } from "@tanstack/react-query";
import { UserRoundCog } from "lucide-react";
import { toast } from "sonner";

import { authClient } from "@/lib/auth-client";
import { orpc } from "@/utils/orpc";

export function ImpersonationBanner() {
  const { data: sessionData } = authClient.useSession();
  const impersonatedBy = sessionData?.session?.impersonatedBy;

  const stopMutation = useMutation({
    ...orpc.admin.stopImpersonating.mutationOptions(),
    onSuccess: () => {
      toast.success("Sesión de soporte finalizada. Recargando...");
      window.location.assign("/admin/users");
    },
    onError: (error: Error) => {
      toast.error(error.message || "No se pudo salir de la impersonación.");
    },
  });

  if (!impersonatedBy) {
    return null;
  }

  const displayName = sessionData?.user?.name ?? sessionData?.user?.email;

  return (
    <div
      className="flex flex-wrap items-center justify-between gap-3 border-amber-300/60 border-b bg-amber-50 px-4 py-2 text-amber-950 text-sm"
      role="status"
    >
      <div className="flex min-w-0 items-center gap-2">
        <UserRoundCog aria-hidden className="size-4 shrink-0" />
        <p className="min-w-0">
          Modo soporte: viendo la aplicación como{" "}
          <span className="font-medium">{displayName}</span>
        </p>
      </div>
      <Button
        disabled={stopMutation.isPending}
        onClick={() => stopMutation.mutate(undefined)}
        size="sm"
        type="button"
        variant="outline"
      >
        {stopMutation.isPending ? "Saliendo…" : "Salir de impersonación"}
      </Button>
    </div>
  );
}
