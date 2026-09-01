import { Button } from "@ibt-his-platform/ui/components/button";
import { cn } from "@ibt-his-platform/ui/lib/utils";
import { ChevronLeft, ChevronRight, Printer } from "lucide-react";

import { type AgendaCounts, type AgendaView, statusMeta } from "./agenda-model";

const VIEW_LABELS: Record<AgendaView, string> = {
  day: "Día",
  week: "Semana",
  month: "Mes",
  list: "Lista",
};

/** Navegación temporal + selector de vista + acción de impresión. */
export function CalendarNavigation({
  onPrint,
  onShift,
  onToday,
  onViewChange,
  periodLabel: label,
  view,
}: {
  onPrint: () => void;
  onShift: (direction: number) => void;
  onToday: () => void;
  onViewChange: (view: AgendaView) => void;
  periodLabel: string;
  view: AgendaView;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2">
        <Button
          aria-label="Periodo anterior"
          onClick={() => onShift(-1)}
          size="icon-sm"
          type="button"
          variant="outline"
        >
          <ChevronLeft size={16} />
        </Button>
        <Button onClick={onToday} size="sm" type="button" variant="outline">
          Hoy
        </Button>
        <Button
          aria-label="Periodo siguiente"
          onClick={() => onShift(1)}
          size="icon-sm"
          type="button"
          variant="outline"
        >
          <ChevronRight size={16} />
        </Button>
        <h2
          aria-live="polite"
          className="ml-2 min-w-[190px] font-semibold text-base"
        >
          {label}
        </h2>
      </div>

      <div className="flex items-center gap-2">
        <div
          aria-label="Vista del calendario"
          className="flex overflow-hidden rounded-sm border"
          role="tablist"
        >
          {(Object.keys(VIEW_LABELS) as AgendaView[]).map((mode) => (
            <button
              aria-selected={view === mode}
              className={cn(
                "px-3.5 py-1.5 font-medium text-sm transition-colors",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                view === mode
                  ? "bg-primary text-primary-foreground"
                  : "bg-background text-muted-foreground hover:bg-muted"
              )}
              key={mode}
              onClick={() => onViewChange(mode)}
              role="tab"
              type="button"
            >
              {VIEW_LABELS[mode]}
            </button>
          ))}
        </div>
        <Button
          aria-label="Imprimir o exportar la agenda"
          onClick={onPrint}
          size="icon-sm"
          title="Imprimir o exportar"
          type="button"
          variant="outline"
        >
          <Printer size={16} />
        </Button>
      </div>
    </div>
  );
}

const SUMMARY_ITEMS: ReadonlyArray<{
  key: keyof AgendaCounts;
  status: string | null;
}> = [
  { key: "total", status: null },
  { key: "scheduled", status: "scheduled" },
  { key: "confirmed", status: "confirmed" },
  { key: "arrived", status: "arrived" },
  { key: "completed", status: "completed" },
  { key: "noShow", status: "no-show" },
  { key: "cancelled", status: "cancelled" },
];

/**
 * Indicadores compactos del periodo. Al pulsarlos aplican o retiran el filtro
 * de estado correspondiente.
 */
export function AppointmentSummary({
  activeStatus,
  counts,
  onToggleStatus,
}: {
  activeStatus: string;
  counts: AgendaCounts;
  onToggleStatus: (status: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {SUMMARY_ITEMS.map(({ key, status }) => {
        if (key === "cancelled" && counts.cancelled === 0) {
          return null;
        }
        const meta = status ? statusMeta(status) : null;
        const active = status !== null && activeStatus === status;
        const label = meta?.label ?? "Total";
        return (
          <button
            aria-pressed={status === null ? undefined : active}
            className={cn(
              "flex min-w-[92px] flex-col items-start rounded-sm border px-3 py-1.5 text-left transition-colors",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              status === null
                ? "bg-muted/40"
                : "bg-card hover:border-primary/40 hover:bg-muted/40",
              active && "border-primary bg-primary/5 ring-1 ring-primary/40"
            )}
            disabled={status === null}
            key={key}
            onClick={() => status && onToggleStatus(status)}
            title={
              status === null
                ? "Citas del periodo con los filtros aplicados"
                : `${meta?.tooltip} Pulse para filtrar.`
            }
            type="button"
          >
            <span className="font-semibold text-lg tabular-nums leading-none">
              {counts[key]}
            </span>
            <span className="mt-1 flex items-center gap-1 text-[11px] text-muted-foreground">
              {meta && (
                <span className={cn("size-1.5 rounded-full", meta.dot)} />
              )}
              {label}
            </span>
          </button>
        );
      })}
    </div>
  );
}
