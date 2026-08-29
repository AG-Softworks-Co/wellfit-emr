import { Link, useLocation } from "@tanstack/react-router";
import { ShieldAlert } from "lucide-react";

import { useMyAccess } from "@/hooks/use-my-access";

export function MfaEnrollmentBanner() {
  const { requiresMfaEnrollment, isLoading } = useMyAccess();
  const { pathname } = useLocation();

  // El Panel operativo ya lo muestra como alerta compacta en su cola de
  // «Requiere atención»: el banner duplicaría el mismo aviso.
  if (isLoading || !requiresMfaEnrollment || pathname === "/") {
    return null;
  }

  return (
    <div
      className="flex flex-wrap items-center justify-between gap-3 border-amber-300 border-b bg-amber-50 px-4 py-2.5 text-amber-950"
      role="status"
    >
      <div className="flex items-center gap-2 text-sm">
        <ShieldAlert aria-hidden size={16} />
        <span>
          Su rol requiere autenticación en dos pasos (2FA). Actívela para
          exportar RIPS, impersonar usuarios y otras acciones privilegiadas.
        </span>
      </div>
      <Link
        className="inline-flex h-8 items-center justify-center rounded-sm border border-input bg-background px-3 font-medium text-sm shadow-sm transition-colors hover:bg-muted"
        to="/settings/security"
      >
        Configurar 2FA
      </Link>
    </div>
  );
}
