import { Button, buttonVariants } from "@ibt-his-platform/ui/components/button";
import { Input } from "@ibt-his-platform/ui/components/input";
import { SearchSelect } from "@ibt-his-platform/ui/components/search-select";
import { cn } from "@ibt-his-platform/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  Bell,
  CalendarDays,
  CalendarPlus,
  Loader2,
  Plus,
  RotateCw,
  Search,
  Stethoscope,
  UserPlus,
} from "lucide-react";
import { useState } from "react";

import { orpc } from "@/utils/orpc";

import { formatClock, formatLongDate } from "./dashboard-model";

/** Encabezado del tablero: contexto, filtros globales y acciones. */
export function DashboardHeader({
  alertCount,
  date,
  generatedAt,
  isFetching,
  onDateChange,
  onRefresh,
  onSiteChange,
  siteId,
  stale,
  userName,
  userRole,
}: {
  alertCount: number;
  date: string;
  generatedAt: Date | null;
  isFetching: boolean;
  onDateChange: (value: string) => void;
  onRefresh: () => void;
  onSiteChange: (value: string) => void;
  siteId: string;
  /** `true` cuando la última consulta falló y se muestran datos previos. */
  stale: boolean;
  userName: string;
  userRole: string;
}) {
  const [siteSearch, setSiteSearch] = useState("");
  const { data: sites, isLoading: sitesLoading } = useQuery(
    orpc.facilities.listSites.queryOptions({
      input: { limit: 25, offset: 0, search: siteSearch || undefined },
    })
  );

  const selectedDate = new Date(`${date}T12:00:00`);

  return (
    <header className="border-border/60 border-b bg-card/90 px-6 py-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-semibold text-2xl text-foreground/90 tracking-tight">
            Panel operativo
          </h1>
          <p className="mt-0.5 text-muted-foreground text-sm">
            Resumen de la operación clínica de hoy
          </p>
          <p className="mt-2 flex flex-wrap items-center gap-2 text-muted-foreground text-xs">
            <CalendarDays aria-hidden="true" size={13} />
            <span>{formatLongDate(selectedDate)}</span>
            {generatedAt && (
              <>
                <span aria-hidden="true">·</span>
                <span>Actualizado {formatClock(generatedAt)}</span>
                <span
                  className={cn(
                    "size-2 rounded-full",
                    stale ? "bg-amber-500" : "bg-emerald-500"
                  )}
                  role="status"
                >
                  <span className="sr-only">
                    {stale
                      ? "Los datos mostrados pueden estar desactualizados"
                      : "Datos actualizados correctamente"}
                  </span>
                </span>
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="w-[230px]">
            <label className="sr-only" htmlFor="dashboard-site">
              Sede
            </label>
            <SearchSelect
              emptyMessage="No hay sedes disponibles"
              id="dashboard-site"
              loading={sitesLoading}
              onChange={onSiteChange}
              onSearchChange={setSiteSearch}
              options={(sites?.sites ?? []).map((site) => ({
                value: site.id,
                label: site.name,
                description: site.siteCode,
              }))}
              placeholder="Seleccionar sede..."
              search={siteSearch}
              value={siteId}
            />
          </div>

          <div>
            <label className="sr-only" htmlFor="dashboard-date">
              Fecha
            </label>
            <Input
              className="w-[150px]"
              id="dashboard-date"
              onChange={(event) => onDateChange(event.target.value)}
              type="date"
              value={date}
            />
          </div>

          <Button
            aria-label="Actualizar los datos del panel"
            disabled={isFetching}
            onClick={onRefresh}
            size="icon-sm"
            title="Actualizar"
            type="button"
            variant="outline"
          >
            {isFetching ? (
              <Loader2 className="animate-spin" size={15} />
            ) : (
              <RotateCw size={15} />
            )}
          </Button>

          <Button
            aria-label={`Situaciones que requieren atención: ${alertCount}`}
            className="relative"
            onClick={() =>
              document
                .getElementById("attention-queue")
                ?.scrollIntoView({ behavior: "smooth", block: "center" })
            }
            size="icon-sm"
            type="button"
            variant="outline"
          >
            <Bell size={15} />
            {alertCount > 0 && (
              <span className="absolute -top-1.5 -right-1.5 flex size-4 items-center justify-center rounded-full bg-red-500 font-semibold text-[10px] text-white">
                {alertCount > 9 ? "9+" : alertCount}
              </span>
            )}
          </Button>

          <Link className={buttonVariants({ size: "sm" })} to="/agenda/agendar">
            <Plus className="mr-1.5" size={15} />
            Nueva cita
          </Link>

          <div className="hidden pl-2 text-right leading-tight sm:block">
            <p className="font-medium text-sm">{userName}</p>
            <p className="text-[11px] text-muted-foreground">{userRole}</p>
          </div>
        </div>
      </div>
    </header>
  );
}

interface QuickAction {
  icon: typeof Plus;
  label: string;
  to: string;
}

const QUICK_ACTIONS: readonly QuickAction[] = [
  { label: "Nueva cita", icon: Plus, to: "/agenda/agendar" },
  { label: "Registrar paciente", icon: UserPlus, to: "/patients" },
  { label: "Buscar paciente", icon: Search, to: "/patients" },
  { label: "Abrir agenda", icon: CalendarPlus, to: "/appointments" },
  { label: "Nueva atención", icon: Stethoscope, to: "/encounters" },
];

/** Accesos compactos a los flujos más usados del día. */
export function QuickActions({ canWrite }: { canWrite: boolean }) {
  const actions = canWrite ? QUICK_ACTIONS : QUICK_ACTIONS.slice(2, 4);

  return (
    <nav aria-label="Acciones rápidas" className="flex flex-wrap gap-2">
      {actions.map((action) => (
        <Link
          className={cn(
            "flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl border bg-card px-4 font-medium text-sm shadow-sm transition-colors",
            "hover:border-primary/40 hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          )}
          key={action.label}
          to={action.to}
        >
          <action.icon aria-hidden="true" className="text-primary" size={16} />
          {action.label}
        </Link>
      ))}
    </nav>
  );
}
