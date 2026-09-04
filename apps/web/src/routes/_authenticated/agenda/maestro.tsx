import { Button, buttonVariants } from "@ibt-his-platform/ui/components/button";
import { Label } from "@ibt-his-platform/ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@ibt-his-platform/ui/components/select";
import { cn } from "@ibt-his-platform/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  Clock,
  MapPin,
  Stethoscope,
  User,
  X,
} from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { PageHeader } from "@/components/page-header";
import { PractitionerSelect } from "@/components/practitioner-select";
import { useMyAccess } from "@/hooks/use-my-access";
import { PERMISSIONS } from "@/lib/permissions";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import { orpc } from "@/utils/orpc";

import {
  addDays,
  formatDateShort,
  formatTime,
  MODALITY_LABELS,
  SelectSiteNotice,
  ServiceUnitSelect,
  SiteSelect,
  SLOT_STATUS_CONFIG,
  startOfWeek,
  statusChipClass,
} from "./-components/agenda-shared";

export const Route = createFileRoute("/_authenticated/agenda/maestro")({
  beforeLoad: routeAccessBeforeLoad("/agenda/maestro"),
  component: MasterAgendaPage,
});

type ViewMode = "week" | "day";

interface SlotRow {
  appointmentId: string | null;
  appointmentReason: string | null;
  endAt: Date;
  id: string;
  modality: string;
  patientId: string | null;
  patientName: string | null;
  practitionerName: string | null;
  serviceUnitName: string | null;
  specialtyName: string | null;
  startAt: Date;
  status: string;
}

const DAY_LABELS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];

function MasterAgendaPage() {
  const { hasPermission } = useMyAccess();
  // El Maestro de Agenda no agenda citas: ese flujo es de Admision.
  const canBook = hasPermission(PERMISSIONS.PATIENTS_WRITE);
  const [siteId, setSiteId] = useState("");
  const [practitionerId, setPractitionerId] = useState("");
  const [serviceUnitId, setServiceUnitId] = useState("");
  const [specialtyCode, setSpecialtyCode] = useState("");
  const [view, setView] = useState<ViewMode>("week");
  const [anchor, setAnchor] = useState(() => new Date());
  const [selected, setSelected] = useState<{
    slot: SlotRow;
    anchor: DOMRect;
  } | null>(null);

  const { data: specialties } = useQuery(
    orpc.scheduling.listSpecialties.queryOptions({ input: {} })
  );

  const { rangeStart, rangeEnd, days } = useMemo(() => {
    if (view === "day") {
      const start = new Date(anchor);
      start.setHours(0, 0, 0, 0);
      const end = new Date(start);
      end.setHours(23, 59, 59, 999);
      return { rangeStart: start, rangeEnd: end, days: [start] };
    }
    const start = startOfWeek(anchor);
    const weekDays = Array.from({ length: 7 }, (_, index) =>
      addDays(start, index)
    );
    const end = new Date(addDays(start, 6));
    end.setHours(23, 59, 59, 999);
    return { rangeStart: start, rangeEnd: end, days: weekDays };
  }, [anchor, view]);

  const { data, isLoading } = useQuery({
    ...orpc.scheduling.listSlots.queryOptions({
      input: {
        siteId,
        practitionerId: practitionerId || undefined,
        serviceUnitId: serviceUnitId || undefined,
        specialtyCode: specialtyCode || undefined,
        fromDate: rangeStart,
        toDate: rangeEnd,
        limit: 2000,
      },
    }),
    enabled: Boolean(siteId),
  });

  const slots = (data?.slots ?? []) as SlotRow[];

  const slotsByDay = useMemo(() => {
    const map = new Map<string, SlotRow[]>();
    for (const slot of slots) {
      const key = slot.startAt.toDateString();
      const bucket = map.get(key) ?? [];
      bucket.push(slot);
      map.set(key, bucket);
    }
    for (const bucket of map.values()) {
      bucket.sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
    }
    return map;
  }, [slots]);

  const counters = useMemo(() => {
    const totals = { available: 0, booked: 0, blocked: 0 };
    for (const slot of slots) {
      if (slot.status === "available") {
        totals.available++;
      } else if (slot.status === "booked") {
        totals.booked++;
      } else if (slot.status === "blocked") {
        totals.blocked++;
      }
    }
    return totals;
  }, [slots]);

  const shift = (direction: number) => {
    setAnchor((prev) =>
      addDays(prev, view === "day" ? direction : direction * 7)
    );
    setSelected(null);
  };

  const rangeLabel =
    view === "day"
      ? anchor.toLocaleDateString("es-PE", {
          weekday: "long",
          day: "numeric",
          month: "long",
          year: "numeric",
        })
      : `${formatDateShort(rangeStart)} – ${formatDateShort(addDays(rangeStart, 6))}, ${rangeStart.getFullYear()}`;

  return (
    <div className="flex flex-col">
      <PageHeader
        actions={
          canBook ? (
            <Link
              className={buttonVariants({ size: "sm", variant: "outline" })}
              to="/agenda/agendar"
            >
              Agendar cita
            </Link>
          ) : undefined
        }
        breadcrumbs={[{ label: "Maestro de Agenda" }, { label: "Calendario" }]}
        description="Vista consolidada de la disponibilidad por profesional, especialidad y consultorio."
        icon={CalendarRange}
        title="Calendario maestro"
      />

      <div className="space-y-4 p-6">
        <div className="grid gap-3 rounded-sm border bg-card p-4 md:grid-cols-4">
          <div className="space-y-1.5">
            <Label htmlFor="agenda-site-select">Sede</Label>
            <SiteSelect onChange={setSiteId} value={siteId} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="master-specialty">Especialidad</Label>
            <Select
              onValueChange={(value) => setSpecialtyCode(String(value))}
              value={specialtyCode}
            >
              <SelectTrigger id="master-specialty">
                <SelectValue placeholder="Todas las especialidades">
                  {(value) =>
                    (specialties ?? []).find((item) => item.code === value)
                      ?.name ?? "Todas las especialidades"
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {(specialties ?? []).map((item) => (
                  <SelectItem key={item.code} value={item.code}>
                    {item.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="agenda-practitioner-select">Profesional</Label>
            <PractitionerSelect
              onChange={setPractitionerId}
              value={practitionerId}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="agenda-unit-select">Consultorio</Label>
            <ServiceUnitSelect
              onChange={setServiceUnitId}
              siteId={siteId}
              value={serviceUnitId}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-sm border bg-card px-4 py-3">
          <div className="flex items-center gap-2">
            <Button onClick={() => shift(-1)} size="sm" variant="outline">
              <ChevronLeft size={16} />
            </Button>
            <span className="min-w-[220px] text-center font-medium text-sm capitalize">
              {rangeLabel}
            </span>
            <Button onClick={() => shift(1)} size="sm" variant="outline">
              <ChevronRight size={16} />
            </Button>
            <Button
              onClick={() => setAnchor(new Date())}
              size="sm"
              variant="outline"
            >
              Hoy
            </Button>
          </div>

          <div className="flex items-center gap-4">
            <div className="hidden items-center gap-3 text-xs sm:flex">
              <span className="flex items-center gap-1.5">
                <span className="size-2.5 rounded-full bg-emerald-500" />
                {counters.available} disponibles
              </span>
              <span className="flex items-center gap-1.5">
                <span className="size-2.5 rounded-full bg-blue-600" />
                {counters.booked} agendados
              </span>
              <span className="flex items-center gap-1.5">
                <span className="size-2.5 rounded-full bg-slate-400" />
                {counters.blocked} bloqueados
              </span>
            </div>
            <div className="flex overflow-hidden rounded-sm border">
              {(["week", "day"] as ViewMode[]).map((mode) => (
                <button
                  className={cn(
                    "px-4 py-1.5 font-medium text-sm transition-colors",
                    view === mode
                      ? "bg-primary text-primary-foreground"
                      : "bg-background text-muted-foreground hover:bg-muted"
                  )}
                  key={mode}
                  onClick={() => setView(mode)}
                  type="button"
                >
                  {mode === "week" ? "Semana" : "Día"}
                </button>
              ))}
            </div>
          </div>
        </div>

        {!siteId && <SelectSiteNotice />}

        {siteId && isLoading && (
          <p className="p-6 text-muted-foreground text-sm">
            Cargando disponibilidad...
          </p>
        )}

        {siteId && !isLoading && (
          <div className="overflow-x-auto rounded-sm border bg-card">
            <div
              className={cn(
                "grid min-w-[900px]",
                view === "day" ? "grid-cols-1" : "grid-cols-7"
              )}
            >
              {days.map((day, index) => {
                const dayItems = slotsByDay.get(day.toDateString()) ?? [];
                const isToday =
                  day.toDateString() === new Date().toDateString();
                return (
                  <div
                    className="min-h-[420px] border-r last:border-r-0"
                    key={day.toISOString()}
                  >
                    <div
                      className={cn(
                        "border-b px-3 py-2 text-center",
                        isToday ? "bg-primary/10" : "bg-muted/40"
                      )}
                    >
                      <p className="font-semibold text-[11px] text-muted-foreground uppercase">
                        {view === "day"
                          ? day.toLocaleDateString("es-PE", { weekday: "long" })
                          : DAY_LABELS[index]}
                      </p>
                      <p
                        className={cn(
                          "font-semibold text-lg",
                          isToday && "text-primary"
                        )}
                      >
                        {day.getDate()}
                      </p>
                    </div>
                    <div className="space-y-1.5 p-2">
                      {dayItems.length === 0 && (
                        <p className="py-6 text-center text-muted-foreground text-xs">
                          Sin cupos
                        </p>
                      )}
                      {dayItems.map((slot) => (
                        <button
                          className={cn(
                            "w-full rounded-sm border px-2 py-1.5 text-left text-xs transition-colors hover:brightness-95",
                            statusChipClass(slot.status)
                          )}
                          key={slot.id}
                          onClick={(event) =>
                            setSelected({
                              slot,
                              anchor:
                                event.currentTarget.getBoundingClientRect(),
                            })
                          }
                          type="button"
                        >
                          <span className="flex items-center justify-between gap-2 font-medium">
                            <span>{formatTime(slot.startAt)}</span>
                            <span className="opacity-70">
                              {Math.round(
                                (slot.endAt.getTime() -
                                  slot.startAt.getTime()) /
                                  60_000
                              )}
                              m
                            </span>
                          </span>
                          <span className="mt-0.5 block truncate opacity-90">
                            {slot.status === "booked"
                              ? (slot.patientName ?? "Cita reservada")
                              : (slot.practitionerName ?? "Cupo")}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {selected && (
          <SlotDetailPopover
            anchor={selected.anchor}
            canBook={canBook}
            onClose={() => setSelected(null)}
            slot={selected.slot}
          />
        )}
      </div>
    </div>
  );
}

const POPOVER_WIDTH = 320;
const POPOVER_MARGIN = 12;

/** Detalle flotante anclado al cupo, como la tarjeta de la agenda maestra. */
function SlotDetailPopover({
  slot,
  anchor,
  canBook,
  onClose,
}: {
  canBook: boolean;
  slot: SlotRow;
  anchor: DOMRect;
  onClose: () => void;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<{ left: number; top: number }>(
    () => ({
      left: Math.min(
        anchor.right + POPOVER_MARGIN,
        window.innerWidth - POPOVER_WIDTH - POPOVER_MARGIN
      ),
      top: Math.max(anchor.top, POPOVER_MARGIN),
    })
  );

  // Se abre a la derecha del cupo y se repliega dentro de la ventana usando la
  // altura real de la tarjeta (varía entre cupo libre y cita agendada).
  useLayoutEffect(() => {
    const height = cardRef.current?.offsetHeight ?? 0;
    setPlacement({
      left: Math.max(
        POPOVER_MARGIN,
        Math.min(
          anchor.right + POPOVER_MARGIN,
          window.innerWidth - POPOVER_WIDTH - POPOVER_MARGIN
        )
      ),
      top: Math.max(
        POPOVER_MARGIN,
        Math.min(anchor.top, window.innerHeight - height - POPOVER_MARGIN)
      ),
    });
  }, [anchor]);

  useEffect(() => {
    function handlePointerDown(event: MouseEvent) {
      if (!cardRef.current?.contains(event.target as Node)) {
        onClose();
      }
    }
    function handleKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      }
    }
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKey);
    };
  }, [onClose]);

  const durationMinutes = Math.round(
    (slot.endAt.getTime() - slot.startAt.getTime()) / 60_000
  );
  const isBooked = slot.status === "booked";
  const title = isBooked
    ? (slot.patientName ?? "Cita reservada")
    : (slot.practitionerName ?? "Cupo disponible");

  return createPortal(
    <div
      className="fixed z-50 rounded-sm border bg-card shadow-xl"
      ref={cardRef}
      style={{
        left: placement.left,
        top: placement.top,
        width: POPOVER_WIDTH,
      }}
    >
      <div className="flex items-start gap-3 border-b p-4">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-sm bg-primary/10 font-semibold text-primary text-sm">
          {initialsFor(title)}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-sm">{title}</p>
          <p className="text-muted-foreground text-xs">
            {isBooked && slot.patientId
              ? `ID: ${slot.patientId.slice(0, 8).toUpperCase()}`
              : (SLOT_STATUS_CONFIG[slot.status]?.label ?? slot.status)}
          </p>
        </div>
        <Button onClick={onClose} size="icon-xs" type="button" variant="ghost">
          <X size={14} />
        </Button>
      </div>

      <div className="space-y-2 p-4 text-sm">
        <p className="flex items-center gap-2">
          <Stethoscope className="shrink-0 text-muted-foreground" size={14} />
          <span className="truncate">
            {slot.appointmentReason ?? slot.specialtyName ?? "Consulta"}
            {slot.specialtyName && slot.appointmentReason
              ? ` · ${slot.specialtyName}`
              : ""}
          </span>
        </p>
        <p className="flex items-center gap-2">
          <Clock className="shrink-0 text-muted-foreground" size={14} />
          {formatTime(slot.startAt)} – {formatTime(slot.endAt)} (
          {durationMinutes} min)
        </p>
        <p className="flex items-center gap-2">
          <User className="shrink-0 text-muted-foreground" size={14} />
          <span className="truncate">{slot.practitionerName ?? "—"}</span>
        </p>
        <p className="flex items-center gap-2">
          <MapPin className="shrink-0 text-muted-foreground" size={14} />
          <span className="truncate">
            {slot.serviceUnitName ?? "Sin consultorio"} ·{" "}
            {MODALITY_LABELS[slot.modality] ?? slot.modality}
          </span>
        </p>
        <span
          className={cn(
            "inline-flex rounded-sm border px-2 py-0.5 text-xs",
            statusChipClass(slot.status)
          )}
        >
          {SLOT_STATUS_CONFIG[slot.status]?.label ?? slot.status}
        </span>
      </div>

      <div className="flex gap-2 border-t p-3">
        {slot.patientId ? (
          <Link
            className={buttonVariants({ size: "sm", className: "flex-1" })}
            params={{ patientId: slot.patientId }}
            to="/patients/$patientId"
          >
            Abrir historia
          </Link>
        ) : (
          canBook && (
            <Link
              className={buttonVariants({ size: "sm", className: "flex-1" })}
              to="/agenda/agendar"
            >
              Agendar en este cupo
            </Link>
          )
        )}
        {slot.appointmentId && (
          <Link
            className={buttonVariants({
              size: "sm",
              variant: "outline",
              className: "flex-1",
            })}
            params={{ appointmentId: slot.appointmentId }}
            to="/appointments/$appointmentId"
          >
            Ver cita
          </Link>
        )}
      </div>
    </div>,
    document.body
  );
}

function initialsFor(name: string): string {
  return name
    .split(" ")
    .filter((part) => part.length > 0)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}
