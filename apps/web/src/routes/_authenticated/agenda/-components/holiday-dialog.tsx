import { Button } from "@ibt-his-platform/ui/components/button";
import { Checkbox } from "@ibt-his-platform/ui/components/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ibt-his-platform/ui/components/dialog";
import { Label } from "@ibt-his-platform/ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@ibt-his-platform/ui/components/select";
import { cn } from "@ibt-his-platform/ui/lib/utils";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Building2, CalendarCheck, Flag, Loader2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { orpc } from "@/utils/orpc";

/**
 * Feriados nacionales de un año, para bloquearlos de una vez en las sedes que
 * haga falta.
 *
 * Son dieciséis al año en Perú y dieciocho en Colombia, y varios se mueven: los
 * de Semana Santa dependen de la Pascua y siete de los colombianos los corre la
 * ley Emiliani al lunes siguiente. Puestos a mano, sede por sede, alguien acaba
 * olvidando uno y esa sede publica cupos de un día en que no hay nadie.
 *
 * Los que ya están bloqueados vienen marcados, con la cuenta de en cuántas
 * sedes lo están: aplicar dos veces no duplica nada, y una sede dada de alta a
 * mitad de año puede tener puestos unos feriados y otros no.
 */

const COUNTRIES = [
  { code: "PE", label: "Perú" },
  { code: "CO", label: "Colombia" },
] as const;

type Country = (typeof COUNTRIES)[number]["code"];

/** Tope de sedes que el selector trae de una vez. */
const MAX_SITES = 100;

/** El año en curso y los dos siguientes: nadie publica agenda más allá. */
function selectableYears(): number[] {
  const current = new Date().getFullYear();
  return [current, current + 1, current + 2];
}

/**
 * «Jueves, 2 de abril».
 *
 * Con la clase `capitalize` de CSS salía «Jueves, 2 De Abril»: pone mayúscula
 * en cada palabra, incluida la preposición.
 */
function formatHolidayDate(isoDate: string): string {
  const label = new Date(`${isoDate}T00:00:00`).toLocaleDateString("es-PE", {
    day: "numeric",
    month: "long",
    weekday: "long",
  });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

interface SiteOption {
  id: string;
  name: string;
  siteCode: string;
}

/** Las sedes a las que se va a aplicar, marcables una a una o todas. */
function SitePicker({
  onToggle,
  onToggleAll,
  selected,
  sites,
}: {
  onToggle: (siteId: string) => void;
  onToggleAll: (checked: boolean) => void;
  selected: ReadonlySet<string>;
  sites: readonly SiteOption[];
}) {
  const allSelected = sites.length > 0 && selected.size === sites.length;

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <Label className="flex items-center gap-1.5">
          <Building2 size={14} />
          Sedes
        </Label>
        <button
          className="text-primary text-xs hover:underline"
          onClick={() => onToggleAll(!allSelected)}
          type="button"
        >
          {allSelected ? "Ninguna" : "Todas"}
        </button>
      </div>
      <div className="max-h-28 space-y-0.5 overflow-y-auto rounded-sm border p-2">
        {sites.map((site) => (
          <label
            className="flex cursor-pointer items-center gap-2.5 rounded-sm px-1.5 py-1 text-sm hover:bg-muted/50"
            htmlFor={`holiday-site-${site.id}`}
            key={site.id}
          >
            <Checkbox
              checked={selected.has(site.id)}
              id={`holiday-site-${site.id}`}
              onCheckedChange={() => onToggle(site.id)}
            />
            <span className="min-w-0 flex-1 truncate">{site.name}</span>
            <span className="shrink-0 text-muted-foreground text-xs">
              {site.siteCode}
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}

export function HolidayDialog({
  canManage,
  onApplied,
  onOpenChange,
  open,
  siteId,
}: {
  canManage: boolean;
  onApplied: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  /** Sede en la que está el usuario: viene marcada de entrada. */
  siteId: string;
}) {
  const [country, setCountry] = useState<Country>("PE");
  const [year, setYear] = useState(() => new Date().getFullYear());
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [chosenSites, setChosenSites] = useState<Set<string> | null>(null);

  const sitesQuery = useQuery({
    ...orpc.facilities.listSites.queryOptions({
      input: { limit: MAX_SITES, offset: 0 },
    }),
    enabled: open,
  });

  const sites = useMemo<SiteOption[]>(
    () =>
      (sitesQuery.data?.sites ?? []).map((row) => ({
        id: row.id,
        name: row.name,
        siteCode: row.siteCode,
      })),
    [sitesQuery.data]
  );

  /* Sin elección explícita manda la sede en la que se está trabajando. */
  const selectedSites = useMemo(
    () => chosenSites ?? new Set(siteId ? [siteId] : []),
    [chosenSites, siteId]
  );
  const siteIds = useMemo(() => [...selectedSites], [selectedSites]);

  const holidaysQuery = useQuery({
    ...orpc.scheduling.listHolidays.queryOptions({
      input: { country, siteIds, year },
    }),
    enabled: open && siteIds.length > 0,
    retry: false,
    /*
      El aviso se enseña aquí, no en una notificación: elegir una sede sobre la
      que no se manda es una respuesta a lo que el usuario acaba de marcar, y
      tiene que verlo junto al selector para saber cuál desmarcar. Sin esto la
      lista se quedaba vacía sin decir por qué.
    */
    meta: { suppressAccessDeniedToast: true },
  });

  const listError = holidaysQuery.error;

  const holidays = useMemo(
    () => holidaysQuery.data?.holidays ?? [],
    [holidaysQuery.data]
  );

  const pending = holidays.filter((holiday) => !holiday.alreadyBlocked);
  const selected = pending.filter((holiday) => !excluded.has(holiday.date));

  const applyMutation = useMutation({
    ...orpc.scheduling.applyHolidays.mutationOptions(),
    onError: (error) => {
      toast.error(error.message || "No fue posible aplicar los feriados.");
    },
    onSuccess: (result) => {
      const touched = result.perSite.filter(
        (entry) => entry.appliedDates.length > 0
      );
      toast.success(
        `${result.appliedDates.length} feriado(s) en ${touched.length} sede(s) — ${result.blockedSlots} cupos retirados.`
      );
      onApplied();
      onOpenChange(false);
    },
  });

  const toggleHoliday = (date: string) => {
    setExcluded((previous) => {
      const next = new Set(previous);
      if (next.has(date)) {
        next.delete(date);
      } else {
        next.add(date);
      }
      return next;
    });
  };

  const toggleSite = (id: string) => {
    const next = new Set(selectedSites);
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    setChosenSites(next);
  };

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-w-xl">
        <DialogTitle className="flex items-center gap-2">
          <Flag size={16} />
          Feriados nacionales
        </DialogTitle>
        <DialogDescription>
          Bloquea el calendario oficial de una vez, en todas las sedes que haga
          falta. Desmarque los días que su institución sí atiende.
        </DialogDescription>

        <div className="flex gap-3">
          <div className="flex-1 space-y-1.5">
            <Label htmlFor="holiday-country">País</Label>
            <Select
              onValueChange={(value) => {
                setCountry(value as Country);
                setExcluded(new Set());
              }}
              value={country}
            >
              <SelectTrigger id="holiday-country">
                <SelectValue>
                  {(value) =>
                    COUNTRIES.find((item) => item.code === value)?.label ?? ""
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {COUNTRIES.map((item) => (
                  <SelectItem key={item.code} value={item.code}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex-1 space-y-1.5">
            <Label htmlFor="holiday-year">Año</Label>
            <Select
              onValueChange={(value) => {
                setYear(Number(value));
                setExcluded(new Set());
              }}
              value={String(year)}
            >
              <SelectTrigger id="holiday-year">
                <SelectValue>{(value) => String(value)}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {selectableYears().map((item) => (
                  <SelectItem key={item} value={String(item)}>
                    {item}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <SitePicker
          onToggle={toggleSite}
          onToggleAll={(checked) =>
            setChosenSites(
              checked ? new Set(sites.map((item) => item.id)) : new Set()
            )
          }
          selected={selectedSites}
          sites={sites}
        />

        {siteIds.length === 0 && (
          <p className="py-6 text-center text-muted-foreground text-sm">
            Elija al menos una sede.
          </p>
        )}

        {holidaysQuery.isLoading && siteIds.length > 0 && (
          <p className="py-6 text-center text-muted-foreground text-sm">
            Cargando el calendario...
          </p>
        )}

        {listError && (
          <p className="rounded-sm border border-amber-500/50 bg-amber-500/10 p-3 text-amber-700 text-sm">
            {listError.message === "Access denied."
              ? "No tiene permiso sobre alguna de las sedes elegidas. Desmarque las que no administra."
              : listError.message}
          </p>
        )}

        {!(holidaysQuery.isLoading || listError) && siteIds.length > 0 && (
          <div className="max-h-[40vh] space-y-1 overflow-y-auto rounded-sm border p-2">
            {holidays.map((holiday) => {
              const disabled = holiday.alreadyBlocked;
              const checked = !(disabled || excluded.has(holiday.date));
              const partial =
                !disabled && holiday.blockedSites > 0
                  ? `${holiday.blockedSites}/${siteIds.length} sedes`
                  : null;
              return (
                <label
                  className={cn(
                    "flex cursor-pointer items-center gap-2.5 rounded-sm px-2 py-1.5 text-sm hover:bg-muted/50",
                    disabled && "cursor-default opacity-60"
                  )}
                  htmlFor={`holiday-${holiday.date}`}
                  key={holiday.date}
                >
                  <Checkbox
                    checked={checked}
                    disabled={disabled}
                    id={`holiday-${holiday.date}`}
                    onCheckedChange={() => toggleHoliday(holiday.date)}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">{holiday.name}</span>
                    <span className="ml-2 text-muted-foreground text-xs">
                      {formatHolidayDate(holiday.date)}
                    </span>
                  </span>
                  {holiday.movable && (
                    <span className="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                      móvil
                    </span>
                  )}
                  {partial && (
                    <span className="shrink-0 text-[11px] text-amber-600">
                      ya en {partial}
                    </span>
                  )}
                  {disabled && (
                    <span className="flex shrink-0 items-center gap-1 text-[11px] text-emerald-600">
                      <CalendarCheck size={12} />
                      bloqueado
                    </span>
                  )}
                </label>
              );
            })}
          </div>
        )}

        <p className="text-muted-foreground text-xs">
          Los feriados móviles cambian de fecha cada año: los de Semana Santa
          dependen de la Pascua y, en Colombia, la ley Emiliani corre siete de
          ellos al lunes siguiente.
        </p>

        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground text-xs">
            {selected.length} de {holidays.length} feriados · {siteIds.length}{" "}
            sede(s)
          </span>
          <div className="flex gap-2">
            <Button
              onClick={() => onOpenChange(false)}
              type="button"
              variant="outline"
            >
              Cancelar
            </Button>
            <Button
              disabled={
                !canManage ||
                selected.length === 0 ||
                siteIds.length === 0 ||
                listError !== null ||
                applyMutation.isPending
              }
              onClick={() =>
                applyMutation.mutate({
                  cancelAffectedAppointments: false,
                  country,
                  dates: selected.map((holiday) => holiday.date),
                  siteIds,
                  year,
                })
              }
              type="button"
            >
              {applyMutation.isPending && (
                <Loader2 className="mr-1.5 animate-spin" size={14} />
              )}
              Bloquear en {siteIds.length} sede(s)
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
