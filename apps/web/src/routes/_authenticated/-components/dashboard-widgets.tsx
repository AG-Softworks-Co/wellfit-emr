import { Button } from "@ibt-his-platform/ui/components/button";
import { Skeleton } from "@ibt-his-platform/ui/components/skeleton";
import { cn } from "@ibt-his-platform/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, ChevronRight, Info, RotateCw } from "lucide-react";

/**
 * Contenedor común de los paneles del tablero: título, tooltip de definición,
 * enlace «Ver todas» y manejo de carga / vacío / error en un solo sitio.
 */
export function DashboardWidget({
  action,
  children,
  className,
  count,
  empty,
  error,
  hint,
  loading,
  onRetry,
  title,
}: {
  action?: { label: string; to: string };
  children: React.ReactNode;
  className?: string;
  count?: React.ReactNode;
  /** Mensaje a mostrar cuando no hay datos; si es `undefined` no se evalúa. */
  empty?: { message: string; show: boolean };
  error?: Error | null;
  hint?: string;
  loading?: boolean;
  onRetry?: () => void;
  title: string;
}) {
  return (
    <section
      aria-label={title}
      className={cn(
        "flex min-w-0 flex-col rounded-xl border bg-card shadow-sm",
        className
      )}
    >
      <header className="flex items-center justify-between gap-2 border-b px-4 py-3">
        <h2 className="flex items-center gap-1.5 font-semibold text-[15px]">
          {title}
          {hint && (
            <span
              aria-label={hint}
              className="text-muted-foreground/70"
              role="note"
              title={hint}
            >
              <Info aria-hidden="true" size={13} />
            </span>
          )}
          {count}
        </h2>
        {action && (
          <Link
            className="flex shrink-0 items-center gap-0.5 rounded-sm px-1 py-0.5 font-medium text-primary text-xs hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            to={action.to}
          >
            {action.label}
            <ChevronRight size={13} />
          </Link>
        )}
      </header>

      <div className="min-w-0 flex-1 p-4">
        {loading && <WidgetSkeleton />}
        {!loading && error && <WidgetError onRetry={onRetry} title={title} />}
        {!(loading || error) && empty?.show && (
          <WidgetEmpty message={empty.message} />
        )}
        {!(loading || error || empty?.show) && children}
      </div>
    </section>
  );
}

export function WidgetSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div aria-busy="true" className="space-y-2">
      <span className="sr-only">Cargando…</span>
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton className="h-9 w-full" key={`sk-${index}`} />
      ))}
    </div>
  );
}

export function WidgetEmpty({ message }: { message: string }) {
  return (
    <p className="rounded-lg border border-dashed px-4 py-6 text-center text-muted-foreground text-xs">
      {message}
    </p>
  );
}

export function WidgetError({
  onRetry,
  title,
}: {
  onRetry?: () => void;
  title: string;
}) {
  return (
    <div
      className="flex flex-col items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/5 px-4 py-5 text-center"
      role="alert"
    >
      <AlertTriangle className="text-red-600" size={20} />
      <p className="text-xs">No pudimos cargar {title.toLowerCase()}.</p>
      {onRetry && (
        <Button onClick={onRetry} size="sm" type="button" variant="outline">
          <RotateCw className="mr-1.5" size={13} />
          Reintentar
        </Button>
      )}
    </div>
  );
}

/** Esqueleto de la primera carga del tablero completo. */
export function DashboardSkeleton() {
  return (
    <div aria-busy="true" className="space-y-4">
      <span className="sr-only">Cargando el panel operativo…</span>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
        {Array.from({ length: 6 }, (_, index) => (
          <Skeleton className="h-24 rounded-xl" key={`m-${index}`} />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Skeleton className="h-72 rounded-xl" />
        <Skeleton className="h-72 rounded-xl" />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        {Array.from({ length: 3 }, (_, index) => (
          <Skeleton className="h-56 rounded-xl" key={`p-${index}`} />
        ))}
      </div>
    </div>
  );
}
