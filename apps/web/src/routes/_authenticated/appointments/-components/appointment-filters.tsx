import {
  SCHEDULE_MODALITY_OPTIONS,
  scheduleModalityLabel,
} from "@ibt-his-platform/api/clinical/code-labels";
import { Button } from "@ibt-his-platform/ui/components/button";
import { Input } from "@ibt-his-platform/ui/components/input";
import { Label } from "@ibt-his-platform/ui/components/label";
import { SearchSelect } from "@ibt-his-platform/ui/components/search-select";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@ibt-his-platform/ui/components/select";
import { cn } from "@ibt-his-platform/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { Search, SlidersHorizontal, X } from "lucide-react";
import { useState } from "react";

import { orpc } from "@/utils/orpc";

import { STATUS_ORDER, statusMeta } from "./agenda-model";
import {
  type AgendaPractitioner,
  ProfessionalMultiSelect,
} from "./professional-multi-select";

export interface AgendaFilters {
  modality: string;
  practitionerIds: string[];
  search: string;
  serviceUnitId: string;
  siteId: string;
  specialtyCode: string;
  status: string;
}

/** Barra de filtros combinables. Cada control escribe en la URL. */
export function AppointmentFilters({
  canManagePractitioners,
  filters,
  onChange,
  ownAgendaOnly,
  practitioners,
  practitionersLoading,
  siteChoices,
}: {
  canManagePractitioners: boolean;
  filters: AgendaFilters;
  onChange: (patch: Partial<AgendaFilters>) => void;
  /**
   * Quien solo tiene su propia agenda.
   *
   * El filtro de profesional no se le oculta por cortesía: el servidor no le
   * deja pedir otra agenda, así que ofrecérselo sería un control que solo
   * puede fallar. Y el nombre de la sede pasa a ser un rótulo, porque cambiarlo
   * no cambia de quién es la agenda.
   */
  ownAgendaOnly: boolean;
  practitioners: readonly AgendaPractitioner[];
  practitionersLoading: boolean;
  /** Sedes donde de verdad trabaja. Con una sola no hay nada que elegir. */
  siteChoices: number;
}) {
  const [siteSearch, setSiteSearch] = useState("");
  const [moreOpen, setMoreOpen] = useState(false);

  const { data: sites, isLoading: sitesLoading } = useQuery(
    orpc.facilities.listSites.queryOptions({
      input: { limit: 25, offset: 0, search: siteSearch || undefined },
    })
  );
  const { data: specialties } = useQuery(
    orpc.scheduling.listSpecialties.queryOptions({ input: {} })
  );
  const { data: serviceUnits } = useQuery({
    ...orpc.facilities.listServiceUnits.queryOptions({
      input: { limit: 50, offset: 0, siteId: filters.siteId || undefined },
    }),
    enabled: Boolean(filters.siteId),
  });

  const siteName =
    (sites?.sites ?? []).find((site) => site.id === filters.siteId)?.name ??
    null;

  return (
    <div className="space-y-2.5">
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-[repeat(5,minmax(0,1fr))_minmax(0,1.4fr)_auto]">
        {/*
          Un desplegable con una sola opción no ofrece una decisión, solo un
          clic. Cuando el profesional trabaja en una única sede, esta deja de
          ser un filtro y pasa a ser lo que siempre fue: el sitio donde está.
        */}
        {siteChoices > 1 ? (
          <div className="space-y-1">
            <Label htmlFor="agenda-site-select">Sede</Label>
            <SearchSelect
              emptyMessage="No hay sedes disponibles"
              id="agenda-site-select"
              loading={sitesLoading}
              onChange={(value) => onChange({ siteId: value })}
              onSearchChange={setSiteSearch}
              options={(sites?.sites ?? []).map((site) => ({
                value: site.id,
                label: site.name,
                description: site.siteCode,
              }))}
              placeholder="Seleccionar sede..."
              search={siteSearch}
              value={filters.siteId}
            />
          </div>
        ) : (
          <div className="space-y-1">
            <Label htmlFor="agenda-site-name">Sede</Label>
            <p
              className="flex h-9 items-center truncate rounded-sm border bg-muted/40 px-2.5 text-sm"
              id="agenda-site-name"
              title={siteName ?? undefined}
            >
              {siteName ?? "—"}
            </p>
          </div>
        )}

        {!ownAgendaOnly && (
          <div className="space-y-1">
            <Label htmlFor="agenda-practitioner-select">Profesional</Label>
            <ProfessionalMultiSelect
              canManage={canManagePractitioners}
              loading={practitionersLoading}
              onChange={(ids) => onChange({ practitionerIds: ids })}
              practitioners={practitioners}
              selected={filters.practitionerIds}
            />
          </div>
        )}

        <div className="space-y-1">
          <Label htmlFor="agenda-specialty">Especialidad</Label>
          <Select
            onValueChange={(value) =>
              onChange({ specialtyCode: String(value ?? "") })
            }
            value={filters.specialtyCode}
          >
            <SelectTrigger id="agenda-specialty">
              <SelectValue placeholder="Todas">
                {(value) =>
                  (specialties ?? []).find((item) => item.code === value)
                    ?.name ?? "Todas"
                }
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="">Todas</SelectItem>
              {(specialties ?? []).map((item) => (
                <SelectItem key={item.code} value={item.code}>
                  {item.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1">
          <Label htmlFor="agenda-modality">Modalidad</Label>
          <Select
            onValueChange={(value) =>
              onChange({ modality: String(value ?? "") })
            }
            value={filters.modality}
          >
            <SelectTrigger id="agenda-modality">
              <SelectValue placeholder="Todas">
                {(value) =>
                  scheduleModalityLabel(String(value)).label || "Todas"
                }
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="">Todas</SelectItem>
              {SCHEDULE_MODALITY_OPTIONS.map(({ label, value }) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1">
          <Label htmlFor="agenda-status">Estado</Label>
          <Select
            onValueChange={(value) => onChange({ status: String(value ?? "") })}
            value={filters.status}
          >
            <SelectTrigger id="agenda-status">
              <SelectValue placeholder="Todos">
                {(value) => (value ? statusMeta(String(value)).label : "Todos")}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="">Todos</SelectItem>
              {STATUS_ORDER.map((status) => (
                <SelectItem key={status} value={status}>
                  {statusMeta(status).label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1">
          <Label className="sr-only" htmlFor="agenda-search">
            Buscar cita
          </Label>
          <div className="relative mt-[22px]">
            <Search
              aria-hidden="true"
              className="absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground"
              size={15}
            />
            <Input
              className="pl-8"
              id="agenda-search"
              onChange={(event) => onChange({ search: event.target.value })}
              placeholder="Buscar paciente, documento o motivo"
              type="search"
              value={filters.search}
            />
          </div>
        </div>

        <div className="flex items-end">
          <Button
            aria-expanded={moreOpen}
            className="mt-[22px] w-full whitespace-nowrap"
            onClick={() => setMoreOpen((value) => !value)}
            type="button"
            variant="outline"
          >
            <SlidersHorizontal className="mr-1.5" size={14} />
            Más filtros
          </Button>
        </div>
      </div>

      {moreOpen && (
        <div className="grid gap-3 rounded-sm border bg-muted/20 p-3 md:grid-cols-3">
          <div className="space-y-1">
            <Label htmlFor="agenda-unit">Consultorio / recurso</Label>
            <Select
              onValueChange={(value) =>
                onChange({ serviceUnitId: String(value ?? "") })
              }
              value={filters.serviceUnitId}
            >
              <SelectTrigger id="agenda-unit">
                <SelectValue placeholder="Todos">
                  {(value) =>
                    (serviceUnits?.serviceUnits ?? []).find(
                      (unit) => unit.id === value
                    )?.name ?? "Todos"
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="">Todos</SelectItem>
                {(serviceUnits?.serviceUnits ?? []).map((unit) => (
                  <SelectItem key={unit.id} value={unit.id}>
                    {unit.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      )}
    </div>
  );
}

export interface FilterChip {
  key: string;
  label: string;
  onRemove: () => void;
}

/** Chips removibles de los filtros activos. */
export function ActiveFilterChips({
  chips,
  onClear,
}: {
  chips: readonly FilterChip[];
  onClear: () => void;
}) {
  if (chips.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      {chips.map((chip) => (
        <span
          className="inline-flex items-center gap-1 rounded-sm border bg-muted/50 py-0.5 pr-1 pl-2 text-xs"
          key={chip.key}
        >
          {chip.label}
          <button
            aria-label={`Quitar filtro ${chip.label}`}
            className={cn(
              "rounded-sm p-0.5 text-muted-foreground transition-colors",
              "hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            )}
            onClick={chip.onRemove}
            type="button"
          >
            <X size={12} />
          </button>
        </span>
      ))}
      <Button
        className="h-6 px-2 text-primary text-xs"
        onClick={onClear}
        size="sm"
        type="button"
        variant="ghost"
      >
        Limpiar filtros
      </Button>
    </div>
  );
}
