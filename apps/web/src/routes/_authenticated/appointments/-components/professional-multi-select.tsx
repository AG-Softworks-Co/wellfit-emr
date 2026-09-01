import { Checkbox } from "@ibt-his-platform/ui/components/checkbox";
import { Input } from "@ibt-his-platform/ui/components/input";
import { cn } from "@ibt-his-platform/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { ChevronDown, Search, Settings2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { modalityLabel } from "./agenda-model";
import { PractitionerAvatar } from "./agenda-primitives";

export interface AgendaPractitioner {
  availableSlots: number;
  bookedSlots: number;
  modalities: string[];
  practitionerId: string;
  practitionerName: string | null;
  serviceUnitNames: string[];
  specialtyCode: string | null;
  specialtyName: string | null;
}

const PANEL_WIDTH = 320;
const PANEL_MARGIN = 8;

/**
 * Selector múltiple de profesionales agrupado por especialidad, con búsqueda,
 * consultorio, modalidad y disponibilidad real tomada de la parrilla.
 */
export function ProfessionalMultiSelect({
  canManage,
  loading,
  onChange,
  practitioners,
  selected,
}: {
  canManage: boolean;
  loading: boolean;
  onChange: (ids: string[]) => void;
  practitioners: readonly AgendaPractitioner[];
  selected: readonly string[];
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState({ left: 0, top: 0 });

  useEffect(() => {
    if (!open) {
      return;
    }
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      setPlacement({
        left: Math.min(
          rect.left,
          window.innerWidth - PANEL_WIDTH - PANEL_MARGIN
        ),
        top: rect.bottom + 4,
      });
    }
    const handlePointer = (event: MouseEvent) => {
      if (
        !(
          panelRef.current?.contains(event.target as Node) ||
          triggerRef.current?.contains(event.target as Node)
        )
      ) {
        setOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", handlePointer);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handlePointer);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  const grouped = useMemo(() => {
    const term = search.trim().toLowerCase();
    const filtered = practitioners.filter((item) =>
      term
        ? (item.practitionerName ?? "").toLowerCase().includes(term) ||
          (item.specialtyName ?? "").toLowerCase().includes(term) ||
          item.serviceUnitNames.some((unit) =>
            unit.toLowerCase().includes(term)
          )
        : true
    );
    const map = new Map<string, AgendaPractitioner[]>();
    for (const item of filtered) {
      const key = item.specialtyName ?? "Sin especialidad";
      map.set(key, [...(map.get(key) ?? []), item]);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [practitioners, search]);

  const allSelected = selected.length === 0;

  const toggle = (id: string) => {
    onChange(
      selected.includes(id)
        ? selected.filter((value) => value !== id)
        : [...selected, id]
    );
  };

  const label =
    selected.length === 0
      ? "Todos los profesionales"
      : selected.length === 1
        ? (practitioners.find((p) => p.practitionerId === selected[0])
            ?.practitionerName ?? "1 profesional")
        : `${selected.length} profesionales`;

  const firstSelected = selected[0]
    ? practitioners.find((p) => p.practitionerId === selected[0])
    : undefined;

  return (
    <div className="flex items-center gap-1">
      <button
        aria-expanded={open}
        aria-haspopup="listbox"
        className={cn(
          "flex h-9 w-full items-center gap-2 rounded-sm border bg-background px-2.5 text-left text-sm outline-none transition-colors",
          "focus-visible:ring-2 focus-visible:ring-ring",
          open && "ring-2 ring-primary/40"
        )}
        id="agenda-practitioner-select"
        onClick={() => setOpen((value) => !value)}
        ref={triggerRef}
        type="button"
      >
        {firstSelected && selected.length === 1 && (
          <PractitionerAvatar
            name={firstSelected.practitionerName}
            practitionerId={firstSelected.practitionerId}
            size={20}
          />
        )}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <ChevronDown
          aria-hidden="true"
          className="shrink-0 text-muted-foreground"
          size={15}
        />
      </button>

      {open &&
        createPortal(
          <div
            className="fixed z-50 overflow-hidden rounded-sm border bg-popover shadow-xl"
            ref={panelRef}
            style={{
              left: placement.left,
              top: placement.top,
              width: PANEL_WIDTH,
            }}
          >
            <div className="border-b p-2">
              <div className="relative">
                <Search
                  aria-hidden="true"
                  className="absolute top-1/2 left-2 -translate-y-1/2 text-muted-foreground"
                  size={14}
                />
                <Input
                  aria-label="Buscar profesional"
                  className="h-8 pl-7"
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Buscar profesional"
                  value={search}
                />
              </div>
            </div>

            <div
              aria-label="Profesionales"
              aria-multiselectable="true"
              className="max-h-[320px] overflow-y-auto py-1"
              role="listbox"
            >
              <label
                className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm hover:bg-muted/60"
                htmlFor="practitioner-all"
              >
                <Checkbox
                  checked={allSelected}
                  id="practitioner-all"
                  onCheckedChange={() => onChange([])}
                />
                Todos los profesionales
              </label>

              {loading && (
                <p className="px-3 py-4 text-muted-foreground text-xs">
                  Cargando profesionales…
                </p>
              )}

              {!loading && grouped.length === 0 && (
                <p className="px-3 py-4 text-muted-foreground text-xs">
                  Ningún profesional coincide con la búsqueda.
                </p>
              )}

              {grouped.map(([specialty, items]) => (
                <div key={specialty}>
                  <p className="border-b bg-muted/30 px-3 py-1 font-semibold text-[11px] text-muted-foreground">
                    {specialty}
                  </p>
                  {items.map((item) => {
                    const checked = selected.includes(item.practitionerId);
                    const available = item.availableSlots > 0;
                    return (
                      <label
                        className={cn(
                          "flex cursor-pointer items-start gap-2 px-3 py-2 hover:bg-muted/60",
                          checked && "bg-primary/5"
                        )}
                        htmlFor={`practitioner-${item.practitionerId}`}
                        key={item.practitionerId}
                      >
                        <Checkbox
                          checked={checked}
                          className="mt-1"
                          id={`practitioner-${item.practitionerId}`}
                          onCheckedChange={() => toggle(item.practitionerId)}
                        />
                        <PractitionerAvatar
                          name={item.practitionerName}
                          practitionerId={item.practitionerId}
                          size={26}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center justify-between gap-2">
                            <span className="truncate font-medium text-sm">
                              {item.practitionerName ?? "Sin nombre"}
                            </span>
                            <span
                              className={cn(
                                "shrink-0 text-[10px]",
                                available
                                  ? "text-emerald-600 dark:text-emerald-400"
                                  : "text-muted-foreground"
                              )}
                            >
                              {available
                                ? `${item.availableSlots} libres`
                                : "Sin cupos"}
                            </span>
                          </span>
                          <span className="block truncate text-[11px] text-muted-foreground">
                            {[
                              item.serviceUnitNames.join(", ") || null,
                              item.modalities
                                .map((code) => modalityLabel(code))
                                .filter(Boolean)
                                .join(" y ") || null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              ))}
            </div>

            {canManage && (
              <div className="border-t p-1">
                <Link
                  className="flex items-center gap-2 rounded-sm px-2 py-1.5 text-primary text-xs hover:bg-muted"
                  onClick={() => setOpen(false)}
                  to="/facilities/practitioners"
                >
                  <Settings2 size={13} />
                  Gestionar profesionales
                </Link>
              </div>
            )}
          </div>,
          document.body
        )}
      {selected.length > 0 && (
        <button
          aria-label="Quitar la selección de profesionales"
          className="shrink-0 rounded-sm border p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => onChange([])}
          type="button"
        >
          <X size={13} />
        </button>
      )}
    </div>
  );
}
