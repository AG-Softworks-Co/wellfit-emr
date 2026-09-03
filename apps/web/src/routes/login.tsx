import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Button } from "@wellfit-emr/ui/components/button";
import { ArrowLeftRight, LockKeyhole, ShieldCheck } from "lucide-react";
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
  { label: "Médico", email: "physician@wellfit.local" },
  { label: "Enfermera", email: "nurse@wellfit.local" },
  { label: "Recepción", email: "reception@wellfit.local" },
  { label: "Supervisor Agenda", email: "scheduling-supervisor@wellfit.local" },
  { label: "Facturación", email: "billing@wellfit.local" },
  { label: "Auditor", email: "auditor@wellfit.local" },
  { label: "Seguridad", email: "security-admin@wellfit.local" },
  { label: "Soporte", email: "support@wellfit.local" },
  { label: "Portal Paciente", email: "patient-portal@wellfit.local" },
];

function DevQuickLogin() {
  const navigate = useNavigate({ from: "/" });

  return (
    <div className="mt-6 border border-muted-foreground/40 border-dashed p-3">
      <p className="mb-2 text-muted-foreground text-xs">
        Cuentas de prueba (dev) · contraseña{" "}
        <code className="text-foreground">Wellfit2026!</code>
      </p>
      <div className="grid grid-cols-2 gap-2">
        {DEV_TEST_ACCOUNTS.map((acct) => (
          <Button
            className="justify-start"
            key={acct.email}
            onClick={async () => {
              const { error } = await authClient.signIn.email({
                email: acct.email,
                password: "Wellfit2026!",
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

const HIGHLIGHTS = [
  {
    description: "Res. 1888 de 2025, Ley 2015 de 2020 y RIPS.",
    icon: ShieldCheck,
    title: "Cumplimiento normativo",
  },
  {
    description: "Cifrado, auditoría y acceso por roles.",
    icon: LockKeyhole,
    title: "Datos protegidos",
  },
  {
    description: "IHCE/RDA y factura electrónica en salud.",
    icon: ArrowLeftRight,
    title: "Interoperable",
  },
] as const;

const COMPLIANCE_BADGES = [
  "Ley 2015 de 2020",
  "Res. 866 de 2021",
  "Res. 1888 de 2025",
] as const;

function RouteComponent() {
  const bootstrapQuery = useQuery(orpc.bootstrap.status.queryOptions());

  return (
    <div className="flex min-h-svh w-full bg-background">
      {/* Left column - Branding */}
      <div
        className="relative hidden flex-col justify-between overflow-hidden p-12 text-white lg:flex lg:w-[55%]"
        style={{
          background:
            "linear-gradient(135deg, #002642 0%, #00355f 55%, #00509e 100%)",
        }}
      >
        {/* Decorative glows */}
        <div className="pointer-events-none absolute -top-32 -right-32 size-96 rounded-full bg-[#007af3]/30 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-40 -left-24 size-[28rem] rounded-full bg-[#007af3]/20 blur-3xl" />
        {/* Grid pattern */}
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.07]"
          style={{
            backgroundImage:
              "linear-gradient(white 1px, transparent 1px), linear-gradient(90deg, white 1px, transparent 1px)",
            backgroundSize: "44px 44px",
          }}
        />
        {/* Bottom fade */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-48 bg-gradient-to-t from-black/30 to-transparent" />

        <div className="z-10 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex size-11 items-center justify-center rounded-sm bg-white px-2 text-[#00355f] shadow-lg">
              <span className="font-extrabold text-base tracking-tight">
                IBT
              </span>
            </div>
            <div className="flex flex-col">
              <span className="font-bold text-xl leading-none tracking-tight">
                IBT
              </span>
              <span className="mt-1 text-[10px] text-blue-200/70 uppercase leading-none tracking-[0.18em]">
                Historia Clínica Electrónica
              </span>
            </div>
          </div>
          <span className="rounded-full border border-white/25 bg-white/10 px-3 py-1 text-[11px] text-blue-100 backdrop-blur-sm">
            Sector salud · Colombia
          </span>
        </div>

        <div className="z-10 max-w-lg space-y-8">
          <div className="space-y-4">
            <h1 className="font-semibold text-4xl leading-tight tracking-tight xl:text-[2.75rem]">
              Gestión clínica con estándares de excelencia
            </h1>
            <p className="max-w-md text-base text-blue-100/80 leading-relaxed">
              Plataforma integral para la historia clínica electrónica, diseñada
              para instituciones que buscan eficiencia, seguridad y cumplimiento
              regulatorio.
            </p>
          </div>

          <ul className="space-y-3">
            {HIGHLIGHTS.map((item) => (
              <li
                className="flex items-center gap-4 rounded-sm border border-white/10 bg-white/[0.06] p-3.5 backdrop-blur-sm"
                key={item.title}
              >
                <span className="flex size-10 shrink-0 items-center justify-center rounded-sm bg-white/10 text-blue-100">
                  <item.icon size={19} strokeWidth={2.25} />
                </span>
                <span>
                  <span className="block font-semibold text-sm">
                    {item.title}
                  </span>
                  <span className="block text-[13px] text-blue-100/70">
                    {item.description}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>

        <div className="z-10 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap gap-2">
            {COMPLIANCE_BADGES.map((badge) => (
              <span
                className="rounded-full border border-white/20 px-2.5 py-1 text-[11px] text-blue-100/90"
                key={badge}
              >
                {badge}
              </span>
            ))}
          </div>
          <p className="text-blue-200/50 text-xs">
            © {new Date().getFullYear()} IBT. Todos los derechos reservados.
          </p>
        </div>
      </div>

      {/* Right column - Form */}
      <div className="relative flex w-full flex-col items-center justify-center overflow-hidden px-6 py-12 lg:w-[45%]">
        {/* Subtle background accents */}
        <div className="pointer-events-none absolute -top-24 right-0 size-72 rounded-full bg-[#007af3]/[0.07] blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 -left-16 size-72 rounded-full bg-[#00355f]/[0.06] blur-3xl" />

        <div className="relative w-full max-w-sm">
          {/* Mobile-only logo */}
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <div className="flex size-10 items-center justify-center rounded-sm bg-[#00355f] px-2 text-white shadow-md">
              <span className="font-extrabold text-xs tracking-tight">IBT</span>
            </div>
            <div className="flex flex-col">
              <span className="font-bold text-lg leading-none tracking-tight">
                IBT
              </span>
              <span className="mt-1 text-[10px] text-muted-foreground uppercase leading-none tracking-[0.18em]">
                Historia Clínica Electrónica
              </span>
            </div>
          </div>

          <div className="rounded-md border border-border/70 bg-card p-8 shadow-[0_24px_60px_-24px_rgba(0,53,95,0.35)]">
            <div className="mb-6 hidden lg:block">
              <h2 className="font-semibold text-xl tracking-tight">
                Bienvenido de nuevo
              </h2>
              <p className="mt-1 text-muted-foreground text-sm">
                Inicia sesión para continuar a tu turno.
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
          </div>

          <p className="mt-6 text-center text-muted-foreground text-xs leading-relaxed">
            Acceso restringido a personal autorizado.
            <br />
            Al continuar, aceptas los términos de uso y la política de
            privacidad de la institución.
          </p>
        </div>
      </div>
    </div>
  );
}
