import { Button, buttonVariants } from "@ibt-his-platform/ui/components/button";
import { cn } from "@ibt-his-platform/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  CalendarClock,
  ChevronRight,
  ClipboardList,
  Stethoscope,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

import { useMyAccess } from "@/hooks/use-my-access";
import { PERMISSIONS } from "@/lib/permissions";
import { orpc } from "@/utils/orpc";

import { formatDateLong, formatTime } from "./agenda-shared";

const APPOINTMENT_STATUS_LABELS: Record<string, string> = {
  scheduled: "Programada",
  confirmed: "Confirmada",
  cancelled: "Cancelada",
  completed: "Completada",
  "no-show": "No asistió",
};

const APPOINTMENT_STATUS_CLASS: Record<string, string> = {
  scheduled: "border-blue-500/40 bg-blue-500/10 text-blue-700",
  confirmed: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700",
  cancelled: "border-slate-400/40 bg-slate-400/10 text-slate-600",
  completed: "border-slate-700/40 bg-slate-700/10 text-slate-700",
  "no-show": "border-amber-500/40 bg-amber-500/10 text-amber-700",
};

/**
 * Historial de citas del paciente. Al abrir una cita muestra la atención
 * (encounter) asociada, enlazando con el resto del expediente.
 */
export function AppointmentHistoryDrawer({
  patientId,
  patientName,
  open,
  onClose,
}: {
  onClose: () => void;
  open: boolean;
  patientId: string;
  patientName: string;
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const { hasPermission } = useMyAccess();
  // Admision no tiene acceso clinico: no se consultan ni enlazan atenciones.
  const canReadEncounters = hasPermission(PERMISSIONS.ENCOUNTERS_READ);

  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      }
    }
    if (open) {
      document.addEventListener("keydown", handleKey);
    }
    return () => document.removeEventListener("keydown", handleKey);
  }, [open, onClose]);

  const { data, isLoading } = useQuery({
    ...orpc.appointments.list.queryOptions({
      input: {
        patientId,
        limit: 50,
        offset: 0,
        sortBy: "scheduledAt",
        sortDirection: "desc",
      },
    }),
    enabled: open,
  });

  const { data: encountersData } = useQuery({
    ...orpc.encounters.list.queryOptions({
      input: { patientId, limit: 100, offset: 0 },
    }),
    enabled: open && canReadEncounters,
  });

  if (!open) {
    return null;
  }

  const appointments = data?.appointments ?? [];
  const encounterById = new Map(
    (encountersData?.encounters ?? []).map((item) => [item.id, item])
  );

  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end">
      <button
        aria-label="Cerrar historial"
        className="absolute inset-0 bg-black/40"
        onClick={onClose}
        type="button"
      />
      <aside className="relative flex h-full w-full max-w-md flex-col border-l bg-card shadow-xl">
        <header className="flex items-start justify-between gap-3 border-b p-4">
          <div className="min-w-0">
            <p className="flex items-center gap-2 font-semibold text-sm">
              <CalendarClock size={16} />
              Historial de citas
            </p>
            <p className="truncate text-muted-foreground text-xs">
              {patientName}
              {data ? ` · ${data.total} cita(s)` : ""}
            </p>
          </div>
          <Button
            onClick={onClose}
            size="icon-xs"
            type="button"
            variant="ghost"
          >
            <X size={16} />
          </Button>
        </header>

        <div className="flex-1 overflow-auto">
          {isLoading && (
            <p className="p-4 text-muted-foreground text-sm">Cargando...</p>
          )}
          {!isLoading && appointments.length === 0 && (
            <p className="p-6 text-center text-muted-foreground text-sm">
              Este paciente aún no tiene citas registradas.
            </p>
          )}

          <div className="divide-y">
            {appointments.map((item) => {
              const expanded = expandedId === item.id;
              const encounter = item.encounterId
                ? encounterById.get(item.encounterId)
                : undefined;
              return (
                <div key={item.id}>
                  <button
                    className="flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-accent"
                    onClick={() => setExpandedId(expanded ? null : item.id)}
                    type="button"
                  >
                    <ChevronRight
                      className={cn(
                        "mt-0.5 shrink-0 text-muted-foreground transition-transform",
                        expanded && "rotate-90"
                      )}
                      size={14}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium text-sm">
                        {formatDateLong(item.scheduledAt)}
                      </span>
                      <span className="block text-muted-foreground text-xs">
                        {formatTime(item.scheduledAt)} · {item.durationMinutes}{" "}
                        min · {item.reason}
                      </span>
                    </span>
                    <span
                      className={cn(
                        "shrink-0 rounded-sm border px-1.5 py-0.5 text-[10px]",
                        APPOINTMENT_STATUS_CLASS[item.status] ??
                          "border-border bg-muted text-muted-foreground"
                      )}
                    >
                      {APPOINTMENT_STATUS_LABELS[item.status] ?? item.status}
                    </span>
                  </button>

                  {expanded && (
                    <div className="space-y-2 border-t bg-muted/30 px-4 py-3 text-xs">
                      {item.notes && (
                        <p>
                          <span className="text-muted-foreground">Notas: </span>
                          {item.notes}
                        </p>
                      )}
                      {item.cancelledReason && (
                        <p className="text-red-700">
                          <span className="text-muted-foreground">
                            Motivo de cancelación:{" "}
                          </span>
                          {item.cancelledReason}
                        </p>
                      )}

                      {encounter ? (
                        <div className="space-y-1.5 rounded-sm border bg-card p-2.5">
                          <p className="flex items-center gap-1.5 font-medium">
                            <Stethoscope size={12} />
                            Atención asociada
                          </p>
                          <p>
                            <span className="text-muted-foreground">
                              Motivo:{" "}
                            </span>
                            {encounter.reasonForVisit}
                          </p>
                          <p>
                            <span className="text-muted-foreground">
                              Estado:{" "}
                            </span>
                            {encounter.status}
                          </p>
                          <p>
                            <span className="text-muted-foreground">
                              Inicio:{" "}
                            </span>
                            {formatDateLong(encounter.startedAt)}{" "}
                            {formatTime(encounter.startedAt)}
                          </p>
                          <Link
                            className={buttonVariants({
                              size: "sm",
                              variant: "outline",
                              className: "mt-1 w-full",
                            })}
                            params={{ encounterId: encounter.id }}
                            search={{ tab: undefined }}
                            to="/encounters/$encounterId"
                          >
                            <ClipboardList className="mr-1.5" size={13} />
                            Abrir atención
                          </Link>
                        </div>
                      ) : (
                        canReadEncounters && (
                          <p className="text-muted-foreground">
                            Sin atención clínica registrada para esta cita.
                          </p>
                        )
                      )}

                      <Link
                        className={buttonVariants({
                          size: "sm",
                          variant: "ghost",
                          className: "w-full",
                        })}
                        params={{ appointmentId: item.id }}
                        to="/appointments/$appointmentId"
                      >
                        Ver detalle de la cita
                      </Link>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </aside>
    </div>,
    document.body
  );
}
