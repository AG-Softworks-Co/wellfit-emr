import { useLocation } from "@tanstack/react-router";

import { ModeToggle } from "./mode-toggle";
import { StaffAlertBell } from "./staff-alert-bell";
import UserMenu from "./user-menu";

function getPageTitle(pathname: string): string {
  if (pathname === "/") {
    return "Panel principal";
  }

  const titles: Record<string, string> = {
    "/patients": "Pacientes",
    "/appointments": "Agenda",
    "/encounters": "Atenciones",
    "/clinical-documents": "Documentos clínicos",
    "/consents": "Consentimientos",
    "/medication-orders": "Prescripciones",
    "/service-requests": "Órdenes y resultados",
    "/interconsultations": "Interconsultas",
    "/censo": "Censo y emergencia",
    "/desperdicio": "Desperdicio de medicamento",
    "/referrals": "Referencias",
    "/incapacity-certificates": "Incapacidades",
    "/attachments": "Anexos",
    "/audit-events": "Auditoría",
    "/regulatory-tasks": "Tareas regulatorias",
    "/patient-requests": "Solicitudes del paciente",
    "/rips-exports": "RIPS",
    "/ihce-bundles": "IHCE",
    "/catalogs": "Catálogos RIPS",
    "/facilities/organizations": "Organización",
    "/facilities/sites": "Sedes",
    "/facilities/service-units": "Unidades de servicio",
    "/facilities/practitioners": "Profesionales",
    "/admin/users": "Administración",
  };

  for (const [path, title] of Object.entries(titles)) {
    if (pathname.startsWith(path)) {
      return title;
    }
  }

  return "IBT HIS Platform";
}

export function Topbar() {
  const { pathname } = useLocation();
  const title = getPageTitle(pathname);

  return (
    <header className="flex h-14 items-center justify-between border-border/60 border-b bg-card/90 px-6 shadow-sm backdrop-blur-md">
      <div className="flex items-center gap-3">
        <img
          alt="IBT One Health"
          className="h-8 w-auto lg:hidden"
          height={59}
          src="/brands/ibt-one-health-logo.svg"
          width={143}
        />
        <div className="flex items-center gap-2">
          <div className="h-4 w-px bg-border" />
          <h2 className="font-semibold text-base text-foreground/90 tracking-tight">
            {title}
          </h2>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <StaffAlertBell />
        <ModeToggle />
        <div className="h-4 w-px bg-border" />
        <UserMenu />
      </div>
    </header>
  );
}
