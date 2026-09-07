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
import { CalendarCheck, Flag, Loader2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { orpc } from "@/utils/orpc";

/**
 * Feriados nacionales de un año, para bloquearlos de una vez.
 *
 * Son dieciséis al año en Perú y dieciocho en Colombia, y varios se mueven: los
 * de Semana Santa dependen de la Pascua y siete de los colombianos los corre la
 * ley Emiliani al lunes siguiente. Puestos a mano, alguien acaba olvidando uno
 * y la agenda publica cupos de un día en que no hay nadie.
 *
 * Los que ya están bloqueados vienen marcados y no se pueden volver a elegir:
 * aplicar dos veces el mismo año no duplica nada.
 */

const COUNTRIES = [
  { code: "PE", label: "Perú" },
  { code: "CO", label: "Colombia" },
] as const;

type Country = (typeof COUNTRIES)[number]["code"];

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
  siteId: string;
}) {
  const [country, setCountry] = useState<Country>("PE");
  const [year, setYear] = useState(() => new Date().getFullYear());
  const [excluded, setExcluded] = useState<Set<string>>(new Set());

  const holidaysQuery = useQuery({
    ...orpc.scheduling.listHolidays.queryOptions({
      input: { country, siteId, year },
    }),
    enabled: open && Boolean(siteId),
    retry: false,
  });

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
      toast.success(
        `${result.appliedDates.length} feriado(s) bloqueado(s) — ${result.blockedSlots} cupos retirados.`
      );
      onApplied();
      onOpenChange(false);
    },
  });

  const toggle = (date: string) => {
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

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-w-xl">
        <DialogTitle className="flex items-center gap-2">
          <Flag size={16} />
          Feriados nacionales
        </DialogTitle>
        <DialogDescription>
          Bloquea el calendario oficial de una vez. Desmarque los días que su
          institución sí atiende.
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

        {holidaysQuery.isLoading && (
          <p className="py-6 text-center text-muted-foreground text-sm">
            Cargando el calendario...
          </p>
        )}

        {!holidaysQuery.isLoading && (
          <div className="max-h-[45vh] space-y-1 overflow-y-auto rounded-sm border p-2">
            {holidays.map((holiday) => {
              const disabled = holiday.alreadyBlocked;
              const checked = !(disabled || excluded.has(holiday.date));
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
                    onCheckedChange={() => toggle(holiday.date)}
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
            {selected.length} de {pending.length} por bloquear
            {holidays.length - pending.length > 0
              ? ` · ${holidays.length - pending.length} ya bloqueados`
              : ""}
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
                !canManage || selected.length === 0 || applyMutation.isPending
              }
              onClick={() =>
                applyMutation.mutate({
                  cancelAffectedAppointments: false,
                  country,
                  dates: selected.map((holiday) => holiday.date),
                  siteId,
                  year,
                })
              }
              type="button"
            >
              {applyMutation.isPending && (
                <Loader2 className="mr-1.5 animate-spin" size={14} />
              )}
              Bloquear {selected.length} día(s)
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
