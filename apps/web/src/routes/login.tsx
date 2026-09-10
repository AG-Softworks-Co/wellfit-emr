import { Button } from "@ibt-his-platform/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Shield } from "lucide-react";
import { toast } from "sonner";

import FirstAdminForm from "@/components/first-admin-form";
import Loader from "@/components/loader";
import SignInForm from "@/components/sign-in-form";
import { authClient } from "@/lib/auth-client";
import { orpc } from "@/utils/orpc";

export const Route = createFileRoute("/login")({
  component: RouteComponent,
});

/** Mirrors the test users created by `packages/api/src/seed.ts` (ROLE_TEST_USERS). */
const DEV_TEST_ACCOUNTS: ReadonlyArray<{ label: string; email: string }> = [
  { label: "Administrador", email: "seed@ibt-his.local" },
  { label: "Médico", email: "physician@ibt-his.local" },
  /*
    Dos medicas con agenda propia. Las cuentas por rol prueban permisos;
    estas prueban **alcance**, que no es lo mismo: `physician@` esta ligada a
    un profesional sin parrilla, asi que entrar con ella no enseña una jornada.
    Ver docs/arquitectura-de-roles.md §0.
  */
  { label: "Dra. Morales · Psiquiatría", email: "morales@ibt-his.local" },
  { label: "Dra. Vargas · Ginecología", email: "vargas@ibt-his.local" },
  { label: "Enfermera", email: "nurse@ibt-his.local" },
  { label: "Admisión", email: "reception@ibt-his.local" },
  { label: "Maestro de Agenda", email: "scheduling@ibt-his.local" },
  /*
    Farmacia esta ligada a un quimico farmaceutico real. Es la unica cuenta que
    puede dispensar: ni la medica ni enfermeria, que es el sentido del rol.
  */
  { label: "Farmacia", email: "pharmacy@ibt-his.local" },
  { label: "Facturación", email: "billing@ibt-his.local" },
  { label: "Auditor", email: "auditor@ibt-his.local" },
  { label: "Seguridad", email: "security-admin@ibt-his.local" },
  { label: "Soporte", email: "support@ibt-his.local" },
  { label: "Portal Paciente", email: "patient-portal@ibt-his.local" },
];

function DevQuickLogin() {
  const navigate = useNavigate({ from: "/" });

  return (
    <div className="mt-6 border border-muted-foreground/40 border-dashed p-3">
      <p className="mb-2 text-muted-foreground text-xs">
        Cuentas de prueba (dev) · contraseña{" "}
        <code className="text-foreground">IbtHis2026!</code>
      </p>
      <div className="grid grid-cols-2 gap-2">
        {DEV_TEST_ACCOUNTS.map((acct) => (
          <Button
            className="justify-start"
            key={acct.email}
            onClick={async () => {
              const { error } = await authClient.signIn.email({
                email: acct.email,
                password: "IbtHis2026!",
              });
              if (error) {
                toast.error(error.message || "Error al iniciar sesión");
                return;
              }
              navigate({ to: "/" });
              toast.success(
                `Sesión iniciada como ${acct.label} (${acct.email})`
              );
            }}
            size="sm"
            title={acct.email}
            type="button"
            variant="outline"
          >
            {acct.label}
          </Button>
        ))}
      </div>
    </div>
  );
}

function RouteComponent() {
  const bootstrapQuery = useQuery(orpc.bootstrap.status.queryOptions());

  return (
    <div className="flex min-h-svh w-full">
      {/* Left column - Branding */}
      <div className="relative hidden w-1/2 flex-col justify-between bg-brand-deep p-12 text-white lg:flex">
        <div className="z-10">
          <img
            alt="IBT One Health"
            className="h-11 w-auto"
            height={59}
            src="/brands/ibt-one-health-logo-white.svg"
            width={143}
          />
          <p className="mt-3 font-medium text-blue-100/80 text-sm tracking-tight">
            IBT HIS Platform
          </p>
        </div>

        <div className="z-10 max-w-md space-y-6">
          <h2 className="font-semibold text-3xl leading-snug">
            Plataforma integral para la gestión clínica y operativa
          </h2>
          <p className="text-base text-slate-300 leading-relaxed">
            Solución diseñada para apoyar la atención, la gestión asistencial y
            la operación de instituciones de salud.
          </p>
          <div className="flex items-center gap-2 text-blue-100/70 text-sm">
            <Shield size={16} />
            <span>
              Seguridad, trazabilidad y continuidad operativa para equipos de
              salud.
            </span>
          </div>
        </div>

        <div className="z-10 text-blue-200/50 text-xs">
          © {new Date().getFullYear()} IBT HIS Platform. Todos los derechos
          reservados.
        </div>

        {/* Subtle pattern overlay */}
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.04]"
          style={{
            backgroundImage:
              "radial-gradient(circle at 1px 1px, white 1px, transparent 0)",
            backgroundSize: "24px 24px",
          }}
        />
      </div>

      {/* Right column - Form */}
      <div className="flex w-full flex-col justify-center bg-background px-6 py-12 lg:w-1/2 lg:px-16 xl:px-24">
        <div className="mx-auto w-full max-w-sm">
          {/* Mobile-only logo (color on light background) */}
          <div className="mb-8 lg:hidden">
            <img
              alt="IBT One Health"
              className="h-10 w-auto"
              height={59}
              src="/brands/ibt-one-health-logo.svg"
              width={143}
            />
            <p className="mt-2 font-medium text-muted-foreground text-sm tracking-tight">
              IBT HIS Platform
            </p>
          </div>

          {bootstrapQuery.isLoading ? (
            <Loader />
          ) : bootstrapQuery.data?.requiresBootstrap ? (
            <FirstAdminForm />
          ) : (
            <>
              <SignInForm />
              {import.meta.env.DEV ? <DevQuickLogin /> : null}
            </>
          )}

          <p className="mt-8 text-center text-muted-foreground text-xs">
            Al continuar, aceptas los términos de uso y la política de
            privacidad de la institución.
          </p>
        </div>
      </div>
    </div>
  );
}
