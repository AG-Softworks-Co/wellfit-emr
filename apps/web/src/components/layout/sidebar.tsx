import { Skeleton } from "@ibt-his-platform/ui/components/skeleton";
import { cn } from "@ibt-his-platform/ui/lib/utils";
import { Link, useLocation } from "@tanstack/react-router";
import {
  Archive,
  ArrowLeftRight,
  BedDouble,
  BellRing,
  Bot,
  Calendar,
  CalendarCheck2,
  CalendarClock,
  CalendarPlus,
  CalendarRange,
  CalendarX2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Copy,
  CreditCard,
  Eye,
  FileOutput,
  FileText,
  FlaskConical,
  Gavel,
  Home,
  Landmark,
  Mail,
  MapPin,
  MessageSquare,
  Network,
  PackageX,
  Paperclip,
  Pill,
  ScrollText,
  Settings,
  Share2,
  ShieldCheck,
  Stethoscope,
  Unlock,
  UserCog,
  Users,
} from "lucide-react";
import { useMemo, useState } from "react";

import { useMyAccess } from "@/hooks/use-my-access";
import { canAccessRoute } from "@/lib/nav-permissions";
import { routeInWorkspace } from "@/lib/workspaces";

const NAV_SKELETON_GROUP_KEYS = ["a", "b", "c", "d"] as const;
const NAV_SKELETON_ITEM_KEYS = ["1", "2", "3"] as const;

interface NavItem {
  icon: React.ElementType;
  label: string;
  to: string;
}

const navGroups: { label: string; items: NavItem[] }[] = [
  {
    label: "Principal",
    items: [
      { icon: Home, label: "Dashboard", to: "/" },
      /*
        La jornada del clínico. Va en «Principal» y no en «Maestro de Agenda»
        porque no es una agenda que se administre: es la lista de a quién le
        toca atender hoy. El maestro de agenda mira disponibilidad; el médico
        mira pacientes.
      */
      { icon: Stethoscope, label: "Mi jornada", to: "/mi-jornada" },
      { icon: MessageSquare, label: "Asistente IA", to: "/chat" },
    ],
  },
  {
    label: "Clínico",
    items: [
      { icon: Users, label: "Pacientes", to: "/patients" },
      { icon: Calendar, label: "Citas / Agenda", to: "/appointments" },
      { icon: Stethoscope, label: "Atenciones", to: "/encounters" },
      {
        icon: ScrollText,
        label: "Documentos clínicos",
        to: "/clinical-documents",
      },
      { icon: ShieldCheck, label: "Consentimientos", to: "/consents" },
      { icon: Pill, label: "Prescripciones", to: "/medication-orders" },
      {
        icon: FlaskConical,
        label: "Órdenes y resultados",
        to: "/service-requests",
      },
      { icon: Mail, label: "Interconsultas", to: "/interconsultations" },
      {
        icon: ArrowLeftRight,
        label: "Referencias",
        to: "/referrals",
      },
      { icon: BedDouble, label: "Censo y emergencia", to: "/censo" },
      { icon: ArrowLeftRight, label: "Traspasos", to: "/traspasos" },
      { icon: PackageX, label: "Desperdicio", to: "/desperdicio" },
      {
        icon: ClipboardList,
        label: "Incapacidades",
        to: "/incapacity-certificates",
      },
    ],
  },
  {
    label: "Maestro de Agenda",
    items: [
      {
        icon: CalendarRange,
        label: "Calendario maestro",
        to: "/agenda/maestro",
      },
      {
        icon: ClipboardList,
        label: "Agenda del día",
        to: "/agenda/admision",
      },
      {
        icon: CalendarCheck2,
        label: "Agendar (admisión)",
        to: "/agenda/agendar",
      },
      {
        icon: CalendarPlus,
        label: "Disponibilidad",
        to: "/agenda/disponibilidad",
      },
      { icon: CalendarX2, label: "Bloqueos", to: "/agenda/bloqueos" },
      {
        icon: CalendarClock,
        label: "Lista de espera",
        to: "/agenda/lista-espera",
      },
      { icon: BellRing, label: "Avisos a pacientes", to: "/agenda/avisos" },
    ],
  },
  {
    label: "Documental",
    items: [
      { icon: Paperclip, label: "Anexos", to: "/attachments" },
      { icon: Eye, label: "Auditoría", to: "/audit-events" },
      { icon: Bot, label: "Gobernanza de IA", to: "/gobernanza-ia" },
      {
        icon: Unlock,
        label: "Autorizaciones de datos",
        to: "/data-disclosures",
      },
    ],
  },
  {
    label: "Regulatorio",
    items: [
      { icon: Gavel, label: "Tareas regulatorias", to: "/regulatory-tasks" },
      {
        icon: Copy,
        label: "Solicitudes del paciente",
        to: "/patient-requests",
      },
      {
        icon: Archive,
        label: "Retención documental",
        to: "/retention-records",
      },
      { icon: FileOutput, label: "RIPS", to: "/rips-exports" },
      { icon: Share2, label: "IHCE", to: "/ihce-bundles" },
      { icon: FileText, label: "Catálogos RIPS", to: "/catalogs" },
    ],
  },
  {
    label: "Configuración",
    items: [
      {
        icon: Landmark,
        label: "Institución",
        to: "/facilities/organizations",
      },
      {
        icon: CreditCard,
        label: "Pagadores",
        to: "/facilities/payers",
      },
      {
        icon: MapPin,
        label: "Sedes",
        to: "/facilities/sites",
      },
      {
        icon: Network,
        label: "Unidades de servicio",
        to: "/facilities/service-units",
      },
      {
        icon: Stethoscope,
        label: "Profesionales",
        to: "/facilities/practitioners",
      },
      {
        icon: UserCog,
        label: "Roles",
        to: "/facilities/practitioner-roles",
      },
    ],
  },
  {
    label: "Sistema",
    items: [
      { icon: Settings, label: "Administración", to: "/admin/users" },
      { icon: ShieldCheck, label: "Seguridad (2FA)", to: "/settings/security" },
    ],
  },
];

export function Sidebar() {
  const [collapsed, setCollapsed] = useState(false);
  const { pathname } = useLocation();
  const {
    clinicalRoleCodes,
    hasPermission,
    isLoading: accessLoading,
  } = useMyAccess();

  /*
    Dos filtros, no uno. `canAccessRoute` dice si el servidor lo permitiría;
    `routeInWorkspace` dice si es parte de su oficio. Solo pasa lo que cumple
    las dos cosas — y el segundo **nunca** añade: un menú más corto no es
    seguridad, la seguridad sigue viviendo en el servidor.
  */
  const visibleNavGroups = useMemo(
    () =>
      navGroups
        .map((group) => ({
          ...group,
          items: group.items.filter(
            (item) =>
              canAccessRoute(item.to, hasPermission) &&
              routeInWorkspace(item.to, clinicalRoleCodes)
          ),
        }))
        .filter((group) => group.items.length > 0),
    [hasPermission, clinicalRoleCodes]
  );

  return (
    <aside
      aria-label="Navegación principal"
      className={cn(
        "flex flex-col border-sidebar-border border-r bg-sidebar shadow-md transition-all duration-200 ease-out",
        collapsed ? "w-16" : "w-60"
      )}
    >
      <div
        className={cn(
          "flex shrink-0 items-center border-sidebar-border border-b",
          collapsed
            ? "flex-col justify-center gap-1.5 px-2 py-3"
            : "h-14 justify-between px-4"
        )}
      >
        <div
          className={cn(
            "flex shrink-0 items-center",
            collapsed ? "flex-col gap-1.5" : "gap-2.5"
          )}
        >
          {collapsed ? (
            <div className="size-8 shrink-0 overflow-hidden rounded-sm bg-sidebar-primary/10">
              <img
                alt="IBT One Health"
                className="h-8 w-auto max-w-none"
                height={59}
                src="/brands/ibt-one-health-logo.svg"
                width={143}
              />
            </div>
          ) : (
            <>
              <img
                alt="IBT One Health"
                className="h-7 w-auto shrink-0"
                height={59}
                src="/brands/ibt-one-health-logo.svg"
                width={143}
              />
              <div className="flex flex-col">
                <span className="font-bold text-sidebar-foreground text-sm leading-none tracking-tight">
                  IBT HIS Platform
                </span>
                <span className="mt-0.5 text-[9px] text-sidebar-foreground/50 uppercase leading-none tracking-wider">
                  IBT One Health
                </span>
              </div>
            </>
          )}
        </div>
        <button
          aria-label={
            collapsed ? "Expandir barra lateral" : "Colapsar barra lateral"
          }
          className="inline-flex size-7 shrink-0 items-center justify-center rounded-sm text-sidebar-foreground/60 transition-colors hover:bg-primary/10 hover:text-sidebar-primary"
          onClick={() => setCollapsed((c) => !c)}
          type="button"
        >
          {collapsed ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
        </button>
      </div>

      <nav
        className={cn(
          "flex-1 overflow-auto py-5",
          collapsed ? "space-y-0.5" : "space-y-6"
        )}
      >
        {accessLoading ? (
          <div className={cn("px-2", collapsed ? "space-y-0.5" : "space-y-6")}>
            {NAV_SKELETON_GROUP_KEYS.map((groupKey) => (
              <div className="space-y-2" key={`nav-skeleton-${groupKey}`}>
                {collapsed ? null : <Skeleton className="mx-2 h-4 w-24" />}
                {NAV_SKELETON_ITEM_KEYS.map((itemKey) => (
                  <Skeleton
                    className="h-9 w-full"
                    key={`nav-item-skeleton-${groupKey}-${itemKey}`}
                  />
                ))}
              </div>
            ))}
          </div>
        ) : (
          visibleNavGroups.map((group) => (
            <div key={group.label}>
              {!collapsed && (
                <div className="mb-2 px-4">
                  <span className="inline-block rounded-sm border border-sidebar-border bg-sidebar-accent/60 px-2 py-0.5 font-bold text-[10px] text-sidebar-foreground/60 uppercase tracking-widest">
                    {group.label}
                  </span>
                </div>
              )}
              <ul className="space-y-0.5 px-2">
                {group.items.map((item) => {
                  const isActive =
                    pathname === item.to || pathname.startsWith(`${item.to}/`);
                  return (
                    <li key={item.to}>
                      <Link
                        className={cn(
                          "group relative flex items-center gap-3 rounded-sm px-3 py-2 text-sm transition-all duration-150",
                          collapsed && "justify-center px-2",
                          isActive
                            ? "bg-sidebar-primary/20 font-medium text-sidebar-primary shadow-md"
                            : "text-sidebar-foreground/70 hover:bg-primary/10 hover:text-sidebar-primary hover:shadow-sm"
                        )}
                        to={item.to}
                      >
                        {isActive && (
                          <span className="absolute top-1/2 left-0 h-5 w-1.5 -translate-y-1/2 rounded-full bg-sidebar-primary" />
                        )}
                        <div
                          className={cn(
                            "flex size-5 shrink-0 items-center justify-center transition-colors",
                            isActive
                              ? "text-sidebar-primary"
                              : "text-sidebar-foreground/50 group-hover:text-sidebar-foreground/80"
                          )}
                        >
                          <item.icon size={18} />
                        </div>
                        {!collapsed && <span>{item.label}</span>}
                        {isActive && !collapsed && (
                          <div className="ml-auto size-2.5 rounded-full bg-sidebar-primary" />
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))
        )}
      </nav>

      <div className="border-sidebar-border border-t p-4">
        {!collapsed && (
          <div className="space-y-1">
            <div className="font-medium text-[10px] text-sidebar-foreground/70">
              IBT HIS Platform
            </div>
            <div className="text-[9px] text-sidebar-foreground/40">
              v1.0 · IBT One Health
            </div>
          </div>
        )}
        {collapsed && (
          <div className="mx-auto size-2.5 rounded-full bg-sidebar-foreground/30" />
        )}
      </div>
    </aside>
  );
}
