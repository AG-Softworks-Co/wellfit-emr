import { Link, useLocation } from "@tanstack/react-router";
import { Skeleton } from "@wellfit-emr/ui/components/skeleton";
import { cn } from "@wellfit-emr/ui/lib/utils";
import {
  Archive,
  BellRing,
  Calendar,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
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
  Paperclip,
  Pill,
  ScrollText,
  Search,
  Settings,
  Share2,
  ShieldCheck,
  Stethoscope,
  Unlock,
  UserCog,
  UserRound,
  Users,
  X,
} from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useMemo, useState } from "react";

import { useMyAccess } from "@/hooks/use-my-access";
import { canAccessRoute } from "@/lib/nav-permissions";

const NAV_SKELETON_GROUP_KEYS = ["a", "b", "c", "d"] as const;
const NAV_SKELETON_ITEM_KEYS = ["1", "2", "3"] as const;

const SIDEBAR_COLLAPSED_KEY = "ibt-sidebar-collapsed";
const SIDEBAR_GROUPS_KEY = "ibt-sidebar-groups-collapsed";

/** Etiquetas en español de los roles clínicos (ver matriz RBAC en AGENTS.md). */
const CLINICAL_ROLE_LABELS: Record<string, string> = {
  auditor: "Auditoría",
  billing: "Facturación",
  nurse: "Enfermería",
  patient_portal: "Portal Paciente",
  physician: "Médico",
  reception: "Admisión",
  scheduling_supervisor: "Supervisor de Agenda",
  security_admin: "Seguridad",
  support: "Soporte",
};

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
      { icon: MessageSquare, label: "Asistente IA", to: "/chat" },
    ],
  },
  {
    label: "Clínico",
    items: [
      { icon: Users, label: "Pacientes", to: "/patients" },
      { icon: Calendar, label: "Agenda", to: "/appointments" },
      { icon: BellRing, label: "Avisos", to: "/appointments/avisos" },
      { icon: Clock, label: "Lista de espera", to: "/appointments/waitlist" },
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
        icon: ClipboardList,
        label: "Incapacidades",
        to: "/incapacity-certificates",
      },
    ],
  },
  {
    label: "Documental",
    items: [
      { icon: Paperclip, label: "Anexos", to: "/attachments" },
      { icon: Eye, label: "Auditoría", to: "/audit-events" },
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

function readStoredFlag(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function readStoredStringArray(key: string): string[] {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === "string")
      : [];
  } catch {
    return [];
  }
}

/**
 * Resuelve la ruta activa con el prefijo coincidente más largo, de modo que
 * rutas anidadas como /appointments/avisos no marquen como activo a su
 * padre /appointments.
 */
function findActiveTo(pathname: string): string | null {
  let best: string | null = null;
  for (const group of navGroups) {
    for (const item of group.items) {
      const matches =
        item.to === "/"
          ? pathname === "/"
          : pathname === item.to || pathname.startsWith(`${item.to}/`);
      if (matches && (best === null || item.to.length > best.length)) {
        best = item.to;
      }
    }
  }
  return best;
}

function SidebarNavLink({
  collapsed,
  isActive,
  item,
}: {
  collapsed: boolean;
  isActive: boolean;
  item: NavItem;
}) {
  return (
    <li>
      <Link
        aria-current={isActive ? "page" : undefined}
        className={cn(
          "group relative flex items-center gap-3 rounded-sm px-3 py-2 text-sm transition-all duration-150 focus-visible:outline-2 focus-visible:outline-sidebar-ring",
          collapsed && "justify-center px-2",
          isActive
            ? "bg-sidebar-primary font-medium text-sidebar-primary-foreground shadow-md"
            : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
        )}
        title={collapsed ? item.label : undefined}
        to={item.to}
      >
        <span
          className={cn(
            "flex size-5 shrink-0 items-center justify-center transition-colors",
            isActive
              ? "text-sidebar-primary-foreground"
              : "text-sidebar-foreground/45 group-hover:text-sidebar-accent-foreground"
          )}
        >
          <item.icon size={17} />
        </span>
        {!collapsed && <span className="truncate">{item.label}</span>}
      </Link>
    </li>
  );
}

function SidebarRoleFooter({
  collapsed,
  roleCodes,
}: {
  collapsed: boolean;
  roleCodes: string[];
}) {
  const roleLabels = roleCodes.map(
    (code) => CLINICAL_ROLE_LABELS[code] ?? code
  );
  const title =
    roleLabels.length > 0
      ? `Tu rol: ${roleLabels.join(", ")}`
      : "Sin rol clínico asignado";

  if (collapsed) {
    return (
      <div className="shrink-0 border-sidebar-border border-t p-3">
        <div
          className="mx-auto flex size-8 items-center justify-center rounded-sm bg-sidebar-accent text-sidebar-accent-foreground"
          title={title}
        >
          <UserRound size={15} />
        </div>
      </div>
    );
  }

  return (
    <div className="shrink-0 border-sidebar-border border-t p-3">
      <div
        className="flex items-center gap-2.5 rounded-sm border border-sidebar-border bg-card px-3 py-2.5"
        title={title}
      >
        <span className="flex size-8 shrink-0 items-center justify-center rounded-sm bg-sidebar-accent text-sidebar-accent-foreground">
          <UserRound size={15} />
        </span>
        <span className="min-w-0">
          <span className="block text-[10px] text-sidebar-foreground/50 uppercase leading-none tracking-[0.14em]">
            Tu rol
          </span>
          <span className="mt-1 block truncate font-semibold text-sidebar-foreground text-xs leading-none">
            {roleLabels.length > 0 ? roleLabels.join(", ") : "Sin rol asignado"}
          </span>
        </span>
      </div>
    </div>
  );
}

export function Sidebar() {
  const [collapsed, setCollapsed] = useState(() =>
    readStoredFlag(SIDEBAR_COLLAPSED_KEY)
  );
  const [collapsedGroups, setCollapsedGroups] = useState<string[]>(() =>
    readStoredStringArray(SIDEBAR_GROUPS_KEY)
  );
  const [query, setQuery] = useState("");
  const { pathname } = useLocation();
  const {
    clinicalRoleCodes,
    hasPermission,
    isLoading: accessLoading,
  } = useMyAccess();

  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? "1" : "0");
    } catch {
      // Almacenamiento no disponible: la preferencia solo vive en memoria.
    }
  }, [collapsed]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        SIDEBAR_GROUPS_KEY,
        JSON.stringify(collapsedGroups)
      );
    } catch {
      // Almacenamiento no disponible: la preferencia solo vive en memoria.
    }
  }, [collapsedGroups]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "b") {
        event.preventDefault();
        setCollapsed((c) => !c);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const activeTo = useMemo(() => findActiveTo(pathname), [pathname]);

  const visibleNavGroups = useMemo(
    () =>
      navGroups
        .map((group) => ({
          ...group,
          items: group.items.filter((item) =>
            canAccessRoute(item.to, hasPermission)
          ),
        }))
        .filter((group) => group.items.length > 0),
    [hasPermission]
  );

  const normalizedQuery = query.trim().toLowerCase();
  const isSearching = normalizedQuery.length > 0;
  const filteredNavGroups = useMemo(() => {
    if (!isSearching) {
      return visibleNavGroups;
    }
    return visibleNavGroups
      .map((group) => ({
        ...group,
        items: group.items.filter((item) =>
          item.label.toLowerCase().includes(normalizedQuery)
        ),
      }))
      .filter((group) => group.items.length > 0);
  }, [visibleNavGroups, isSearching, normalizedQuery]);

  const toggleGroup = (label: string) => {
    setCollapsedGroups((prev) =>
      prev.includes(label) ? prev.filter((g) => g !== label) : [...prev, label]
    );
  };

  let navContent: ReactNode;
  if (accessLoading) {
    navContent = (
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
    );
  } else if (filteredNavGroups.length === 0) {
    navContent = (
      <p className="px-4 py-6 text-center text-sidebar-foreground/50 text-xs leading-relaxed">
        {isSearching ? (
          <>
            Sin resultados para{" "}
            <span className="font-semibold">“{query.trim()}”</span>.
          </>
        ) : (
          "No tienes acceso a ninguna sección."
        )}
      </p>
    );
  } else {
    navContent = filteredNavGroups.map((group) => {
      const isGroupCollapsed =
        !isSearching && collapsedGroups.includes(group.label);
      return (
        <div key={group.label}>
          {!collapsed && (
            <button
              aria-expanded={!isGroupCollapsed}
              className="mb-1 flex w-full items-center justify-between rounded-sm px-4 py-1 text-left font-bold text-[10px] text-sidebar-foreground/50 uppercase tracking-[0.14em] transition-colors hover:text-sidebar-foreground/80 focus-visible:outline-2 focus-visible:outline-sidebar-ring"
              onClick={() => {
                if (!isSearching) {
                  toggleGroup(group.label);
                }
              }}
              tabIndex={isSearching ? -1 : 0}
              type="button"
            >
              <span>{group.label}</span>
              {isSearching ? (
                <span className="font-semibold normal-case tracking-normal">
                  {group.items.length}
                </span>
              ) : (
                <ChevronDown
                  className={cn(
                    "transition-transform duration-150",
                    isGroupCollapsed && "-rotate-90"
                  )}
                  size={12}
                />
              )}
            </button>
          )}
          {!isGroupCollapsed && (
            <ul className="space-y-0.5 px-2">
              {group.items.map((item) => (
                <SidebarNavLink
                  collapsed={collapsed}
                  isActive={activeTo === item.to}
                  item={item}
                  key={item.to}
                />
              ))}
            </ul>
          )}
        </div>
      );
    });
  }

  return (
    <aside
      aria-label="Navegación principal"
      className={cn(
        "flex flex-col border-sidebar-border border-r bg-sidebar shadow-md transition-all duration-200 ease-out",
        collapsed ? "w-16" : "w-64"
      )}
    >
      {/* Brand header */}
      <div
        className={cn(
          "flex shrink-0 items-center text-white",
          collapsed
            ? "flex-col justify-center gap-2 px-2 py-3"
            : "h-16 justify-between px-4"
        )}
        style={{
          background: "linear-gradient(135deg, #002642 0%, #00355f 70%)",
        }}
      >
        <div
          className={cn(
            "flex shrink-0 items-center",
            collapsed ? "flex-col gap-2" : "gap-2.5"
          )}
        >
          <div className="flex size-8 shrink-0 items-center justify-center rounded-sm bg-white text-[#00355f] shadow-md">
            <span className="font-extrabold text-[11px] tracking-tight">
              IBT
            </span>
          </div>
          {!collapsed && (
            <div className="flex flex-col">
              <span className="font-bold text-sm leading-none tracking-tight">
                IBT
              </span>
              <span className="mt-1 text-[9px] text-blue-200/70 uppercase leading-none tracking-[0.16em]">
                Sistema Hospitalario
              </span>
            </div>
          )}
        </div>
        <button
          aria-label={
            collapsed
              ? "Expandir barra lateral (Ctrl+B)"
              : "Colapsar barra lateral (Ctrl+B)"
          }
          className="inline-flex size-7 shrink-0 items-center justify-center rounded-sm text-blue-100/70 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-white/70 focus-visible:outline-offset-2"
          onClick={() => setCollapsed((c) => !c)}
          title="Alternar barra lateral (Ctrl+B)"
          type="button"
        >
          {collapsed ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
        </button>
      </div>

      {/* Search */}
      {!collapsed && (
        <div className="shrink-0 px-3 pt-3">
          <div className="relative">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-sidebar-foreground/40"
              size={14}
            />
            <input
              aria-label="Filtrar secciones del menú"
              className="h-9 w-full rounded-sm border border-sidebar-border bg-card pr-8 pl-8 text-sidebar-foreground text-sm placeholder:text-sidebar-foreground/40 focus-visible:outline-2 focus-visible:outline-sidebar-ring"
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Buscar sección…"
              type="search"
              value={query}
            />
            {isSearching && (
              <button
                aria-label="Limpiar búsqueda"
                className="absolute top-1/2 right-1.5 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded-sm text-sidebar-foreground/50 transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground"
                onClick={() => setQuery("")}
                type="button"
              >
                <X size={14} />
              </button>
            )}
          </div>
        </div>
      )}

      <nav
        aria-label="Secciones"
        className={cn(
          "flex-1 overflow-auto py-4",
          collapsed ? "space-y-0.5" : "space-y-5"
        )}
      >
        {navContent}
      </nav>

      <SidebarRoleFooter collapsed={collapsed} roleCodes={clinicalRoleCodes} />
    </aside>
  );
}
