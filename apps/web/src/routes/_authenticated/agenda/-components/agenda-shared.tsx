import { SearchSelect } from "@ibt-his-platform/ui/components/search-select";
import { cn } from "@ibt-his-platform/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { orpc } from "@/utils/orpc";

export const WEEKDAY_OPTIONS = [
  { value: 1, short: "L", label: "Lunes" },
  { value: 2, short: "M", label: "Martes" },
  { value: 3, short: "X", label: "Miércoles" },
  { value: 4, short: "J", label: "Jueves" },
  { value: 5, short: "V", label: "Viernes" },
  { value: 6, short: "S", label: "Sábado" },
  { value: 0, short: "D", label: "Domingo" },
] as const;

export const MODALITY_LABELS: Record<string, string> = {
  presencial: "Presencial",
  telemedicina: "Telemedicina",
  domiciliaria: "Domiciliaria",
};

export const EXCEPTION_TYPE_LABELS: Record<string, string> = {
  holiday: "Feriado nacional",
  vacation: "Vacaciones",
  training: "Capacitación",
  maintenance: "Mantenimiento",
  sick_leave: "Incapacidad",
  other: "Otro",
};

export const SLOT_STATUS_CONFIG: Record<
  string,
  { label: string; dot: string; chip: string }
> = {
  available: {
    label: "Disponible",
    dot: "bg-emerald-500",
    chip: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  },
  booked: {
    label: "Agendado",
    dot: "bg-blue-600",
    chip: "border-blue-600/40 bg-blue-600/10 text-blue-700 dark:text-blue-300",
  },
  blocked: {
    label: "Bloqueado",
    dot: "bg-slate-400",
    chip: "border-slate-400/40 bg-slate-400/10 text-slate-600 dark:text-slate-300",
  },
  /**
   * El cupo existió pero ya no se ofrece: la cita se canceló demasiado tarde,
   * el profesional bloqueó la franja o la parrilla se archivó. No es lo mismo
   * que «bloqueado», que es una ausencia declarada del profesional.
   */
  closed: {
    label: "Retirado",
    dot: "bg-amber-500",
    chip: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  },
  cancelled: {
    label: "Cancelado",
    dot: "bg-red-500",
    chip: "border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300",
  },
};

export function statusChipClass(status: string): string {
  return (
    SLOT_STATUS_CONFIG[status]?.chip ??
    "border-border bg-muted text-muted-foreground"
  );
}

/** `YYYY-MM-DD` en hora local (los `<input type="date">` usan hora local). */
export function toDateInput(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

export function startOfWeek(date: Date): Date {
  const start = new Date(date);
  start.setHours(0, 0, 0, 0);
  // Semana de lunes a domingo.
  const offset = (start.getDay() + 6) % 7;
  start.setDate(start.getDate() - offset);
  return start;
}

export function localDateTime(dateStr: string, timeStr: string): Date {
  return new Date(`${dateStr}T${timeStr}:00`);
}

export function formatTime(date: Date): string {
  return date.toLocaleTimeString("es-PE", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function formatDateLong(date: Date): string {
  return date.toLocaleDateString("es-PE", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

/** Mayuscula inicial sin tocar el resto (los meses en es-PE van en minuscula). */
export function capitalizeFirst(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function formatDateShort(date: Date): string {
  return date.toLocaleDateString("es-PE", {
    day: "2-digit",
    month: "short",
  });
}

export function weekdaysLabel(csv: string): string {
  const active = new Set(
    csv
      .split(",")
      .map((part) => Number.parseInt(part, 10))
      .filter((value) => !Number.isNaN(value))
  );
  return WEEKDAY_OPTIONS.filter((day) => active.has(day.value))
    .map((day) => day.short)
    .join(" · ");
}

/** Selector de sede reutilizable en todas las vistas del maestro de agenda. */
export function SiteSelect({
  value,
  onChange,
  id = "agenda-site-select",
  className,
}: {
  value: string;
  onChange: (siteId: string) => void;
  id?: string;
  className?: string;
}) {
  const [search, setSearch] = useState("");
  const { data, isLoading } = useQuery(
    orpc.facilities.listSites.queryOptions({
      input: { limit: 25, offset: 0, search: search || undefined },
    })
  );

  return (
    <SearchSelect
      className={className}
      emptyMessage="No hay sedes disponibles"
      id={id}
      loading={isLoading}
      onChange={onChange}
      onSearchChange={setSearch}
      options={(data?.sites ?? []).map((site) => ({
        value: site.id,
        label: site.name,
        description: site.siteCode,
      }))}
      placeholder="Seleccionar sede..."
      search={search}
      value={value}
    />
  );
}

export function PractitionerSelect({
  value,
  onChange,
  id = "agenda-practitioner-select",
  clearable = true,
  placeholder = "Todos los profesionales",
}: {
  value: string;
  onChange: (practitionerId: string) => void;
  id?: string;
  clearable?: boolean;
  placeholder?: string;
}) {
  const [search, setSearch] = useState("");
  const { data, isLoading } = useQuery(
    orpc.facilities.listPractitioners.queryOptions({
      input: { limit: 25, offset: 0, search: search || undefined },
    })
  );

  return (
    <SearchSelect
      clearable={clearable}
      emptyMessage="No hay profesionales"
      id={id}
      loading={isLoading}
      onChange={onChange}
      onSearchChange={setSearch}
      options={(data?.practitioners ?? []).map((item) => ({
        value: item.id,
        label: item.fullName,
        description: `${item.documentType} ${item.documentNumber}`,
      }))}
      placeholder={placeholder}
      search={search}
      value={value}
    />
  );
}

export function ServiceUnitSelect({
  siteId,
  value,
  onChange,
  id = "agenda-unit-select",
  placeholder = "Consultorio / área (opcional)",
}: {
  siteId: string;
  value: string;
  onChange: (unitId: string) => void;
  id?: string;
  placeholder?: string;
}) {
  const [search, setSearch] = useState("");
  const { data, isLoading } = useQuery({
    ...orpc.facilities.listServiceUnits.queryOptions({
      input: {
        limit: 25,
        offset: 0,
        siteId: siteId || undefined,
        search: search || undefined,
      },
    }),
    enabled: Boolean(siteId),
  });

  return (
    <SearchSelect
      clearable
      disabled={!siteId}
      emptyMessage="Seleccione una sede primero"
      id={id}
      loading={isLoading}
      onChange={onChange}
      onSearchChange={setSearch}
      options={(data?.serviceUnits ?? []).map((unit) => ({
        value: unit.id,
        label: unit.name,
        description: unit.serviceCode,
      }))}
      placeholder={placeholder}
      search={search}
      value={value}
    />
  );
}

/** Aviso uniforme cuando aún no se ha elegido sede. */
export function SelectSiteNotice({ message }: { message?: string }) {
  return (
    <div className="rounded-sm border border-border border-dashed bg-muted/30 px-6 py-12 text-center text-muted-foreground text-sm">
      {message ?? "Seleccione una sede para consultar la agenda."}
    </div>
  );
}

export function SectionLabel({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <p
      className={cn(
        "font-semibold text-[11px] text-muted-foreground uppercase tracking-wider",
        className
      )}
    >
      {children}
    </p>
  );
}

/** Edad cumplida a partir de la fecha de nacimiento. */
export function ageFromBirthDate(birthDate: Date): number {
  const today = new Date();
  let age = today.getFullYear() - birthDate.getFullYear();
  const monthDiff = today.getMonth() - birthDate.getMonth();
  if (
    monthDiff < 0 ||
    (monthDiff === 0 && today.getDate() < birthDate.getDate())
  ) {
    age--;
  }
  return age;
}
