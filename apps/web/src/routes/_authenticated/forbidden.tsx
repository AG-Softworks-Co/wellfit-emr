import { buttonVariants } from "@ibt-his-platform/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@ibt-his-platform/ui/components/card";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ShieldOff } from "lucide-react";
import { useEffect } from "react";
import { z } from "zod";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";

const forbiddenSearchSchema = z.object({
  from: z.string().optional(),
});

export const Route = createFileRoute("/_authenticated/forbidden")({
  beforeLoad: routeAccessBeforeLoad("/forbidden"),
  component: ForbiddenPage,
  validateSearch: (search) =>
    forbiddenSearchSchema.parse({
      from: typeof search.from === "string" ? search.from : undefined,
    }),
});

function ForbiddenPage() {
  const { from } = Route.useSearch();

  useEffect(() => {
    document.title = "Acceso denegado | IBT HIS Platform";
    return () => {
      document.title = "IBT HIS Platform";
    };
  }, []);

  return (
    <div className="flex min-h-[60vh] items-center justify-center px-6 py-12">
      <Card className="w-full max-w-md">
        <CardHeader>
          <div className="mb-2 flex size-10 items-center justify-center rounded-sm bg-destructive/10 text-destructive">
            <ShieldOff size={20} />
          </div>
          <CardTitle>Acceso denegado</CardTitle>
          <CardDescription>
            No tiene permisos para acceder a esta sección
            {from ? ` (${from})` : ""}. Si cree que es un error, contacte al
            administrador del sistema.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Link className={buttonVariants({ className: "w-full" })} to="/">
            Volver al inicio
          </Link>
        </CardContent>
      </Card>
    </div>
  );
}
