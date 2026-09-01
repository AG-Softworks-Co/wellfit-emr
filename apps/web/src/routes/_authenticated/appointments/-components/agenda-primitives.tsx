import { Button } from "@ibt-his-platform/ui/components/button";
import { Skeleton } from "@ibt-his-platform/ui/components/skeleton";
import { cn } from "@ibt-his-platform/ui/lib/utils";
import {
  AlertTriangle,
  CalendarOff,
  Lock,
  RotateCw,
  SearchX,
} from "lucide-react";

import {
  initialsOf,
  practitionerAccent,
  STATUS_ORDER,
  statusMeta,
} from "./agenda-model";

/** Chip de estado: color + texto + icono (nunca solo color). */
export function AppointmentStatusBadge({
  className,
  showIcon = true,
  size = "sm",
  status,
}: {
  className?: string;
  showIcon?: boolean;
  size?: "sm" | "xs";
  status: string;
}) {
  const meta = statusMeta(status);
  const Icon = meta.icon;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-sm border font-medium",
        size === "xs" ? "px-1 py-0 text-[10px]" : "px-1.5 py-0.5 text-[11px]",
        meta.chip,
        className
      )}
      title={meta.tooltip}
    >
      {showIcon && <Icon aria-hidden="true" size={size === "xs" ? 10 : 12} />}
      {meta.label}
    </span>
  );
}

/** Avatar/indicador del profesional (identidad por color, no por fondo). */
export function PractitionerAvatar({
  className,
  name,
  practitionerId,
  size = 24,
}: {
  className?: string;
  name: string | null;
  practitionerId: string | null;
  size?: number;
}) {
  const accent = practitionerAccent(practitionerId);
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full font-semibold",
        accent.ring,
        className
      )}
      style={{ height: size, width: size, fontSize: size * 0.4 }}
      title={name ?? undefined}
    >
      {initialsOf(name)}
    </span>
  );
}

export function CalendarLegend({ className }: { className?: string }) {
  return (
    <ul
      aria-label="Leyenda de estados de cita"
      className={cn(
        "flex flex-wrap items-center justify-center gap-x-5 gap-y-2",
        className
      )}
    >
      {STATUS_ORDER.map((status) => {
        const meta = statusMeta(status);
        const Icon = meta.icon;
        return (
          <li
            className="flex items-center gap-1.5 text-[11px] text-muted-foreground"
            key={status}
            title={meta.tooltip}
          >
            <Icon
              aria-hidden="true"
              className={cn(
                "rounded-full",
                meta.dot.replace("bg-", "text-").replace("/", "-")
              )}
              size={13}
            />
            <span className={cn("size-2 rounded-full", meta.dot)} />
            {meta.label}
          </li>
        );
      })}
    </ul>
  );
}

export function LoadingState({ rows = 6 }: { rows?: number }) {
  return (
    <div
      aria-busy="true"
      aria-live="polite"
      className="space-y-2 rounded-sm border bg-card p-4"
    >
      <span className="sr-only">Cargando la agenda…</span>
      <Skeleton className="h-8 w-full" />
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton
          className="h-12 w-full"
          key={`agenda-skeleton-${index}`}
          style={{ opacity: 1 - index * 0.1 }}
        />
      ))}
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message?: string;
  onRetry: () => void;
}) {
  return (
    <div
      className="flex flex-col items-center gap-3 rounded-sm border border-red-500/40 bg-red-500/5 px-6 py-12 text-center"
      role="alert"
    >
      <AlertTriangle className="text-red-600" size={28} />
      <div>
        <p className="font-semibold text-red-700 text-sm dark:text-red-300">
          No fue posible cargar la agenda
        </p>
        <p className="mt-1 text-muted-foreground text-xs">
          {message ?? "Ocurrió un error al consultar las citas."}
        </p>
      </div>
      <Button onClick={onRetry} size="sm" type="button" variant="outline">
        <RotateCw className="mr-1.5" size={14} />
        Reintentar
      </Button>
    </div>
  );
}

export function EmptyState({
  action,
  description,
  icon = "calendar",
  title,
}: {
  action?: React.ReactNode;
  description: string;
  icon?: "calendar" | "search" | "lock";
  title: string;
}) {
  const Icon =
    icon === "search" ? SearchX : icon === "lock" ? Lock : CalendarOff;
  return (
    <div className="flex flex-col items-center gap-3 rounded-sm border border-border border-dashed bg-muted/20 px-6 py-14 text-center">
      <Icon className="text-muted-foreground/60" size={30} />
      <div>
        <p className="font-semibold text-sm">{title}</p>
        <p className="mt-1 max-w-md text-muted-foreground text-xs">
          {description}
        </p>
      </div>
      {action}
    </div>
  );
}
