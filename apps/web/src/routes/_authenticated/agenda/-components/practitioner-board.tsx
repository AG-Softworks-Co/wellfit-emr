import { cn } from "@ibt-his-platform/ui/lib/utils";
import { CalendarPlus } from "lucide-react";

/**
 * El día de la sede girado: las horas en las filas y los profesionales en las
 * columnas.
 *
 * La agenda del día se leía como una lista, una cita detrás de otra. Sirve para
 * trabajar una cita, pero no para las dos preguntas que se hacen con el
 * paciente delante — «¿quién tiene hueco hoy a las once?»— ni delante del jefe
 * de servicio — «¿cómo va la sede?». Las dos se responden mirando a todos los
 * profesionales a la vez.
 *
 * La misma rejilla sirve para dos lecturas, y por eso hay una sola pieza con
 * dos variantes: **ocupación** enseña quién ocupa cada hora, y
 * **disponibilidad** enseña dónde cabe alguien. Duplicarlas habría hecho que
 * un cambio de estado se arreglara en una y se olvidara en la otra.
 */

export type BoardCellState =
  | "available"
  | "blocked"
  | "booked"
  | "cancelled"
  | "pause"
  | "off";

export interface BoardCell {
  appointmentId: string | null;
  appointmentStatus: string | null;
  label: string;
  patientId: string | null;
  patientName: string | null;
  slotId: string | null;
  state: BoardCellState;
}

export interface BoardColumn {
  availableCount: number;
  bookedCount: number;
  cells: BoardCell[];
  practitionerId: string;
  practitionerName: string;
  serviceUnitName: string | null;
  specialtyCode: string | null;
  specialtyName: string | null;
}

export interface BoardData {
  columns: BoardColumn[];
  counts: {
    available: number;
    blocked: number;
    booked: number;
    cancelled: number;
    total: number;
  };
  rows: string[];
}

/**
 * Cómo se pinta cada estado de cita dentro de una celda ocupada.
 *
 * El estado de la cita dice más que «ocupado»: quien mira el tablero a media
 * mañana necesita distinguir al paciente que ya está en la sala del que no ha
 * llegado, porque sobre el segundo aún se puede llamar por teléfono.
 */
const APPOINTMENT_TONES: Record<
  string,
  { chip: string; dot: string; label: string }
> = {
  arrived: {
    chip: "border-violet-500/40 bg-violet-500/10 text-violet-800",
    dot: "bg-violet-500",
    label: "En sala",
  },
  cancelled: {
    chip: "border-slate-300 bg-slate-100 text-slate-500 line-through",
    dot: "bg-slate-400",
    label: "Cancelada",
  },
  completed: {
    chip: "border-teal-600/40 bg-teal-600/10 text-teal-800",
    dot: "bg-teal-600",
    label: "Atendida",
  },
  confirmed: {
    chip: "border-emerald-500/40 bg-emerald-500/10 text-emerald-800",
    dot: "bg-emerald-500",
    label: "Confirmada",
  },
  "no-show": {
    chip: "border-amber-500/40 bg-amber-500/10 text-amber-800",
    dot: "bg-amber-500",
    label: "No asistió",
  },
  scheduled: {
    chip: "border-blue-500/40 bg-blue-500/10 text-blue-800",
    dot: "bg-blue-500",
    label: "En espera",
  },
};

const OCCUPIED_FALLBACK = {
  chip: "border-blue-500/40 bg-blue-500/10 text-blue-800",
  dot: "bg-blue-500",
  label: "Ocupada",
};

/** Colores de la lectura por disponibilidad: dónde cabe alguien. */
const AVAILABILITY_TONES: Record<BoardCellState, string> = {
  available: "border-emerald-500/30 bg-emerald-500/15",
  blocked: "border-slate-400/40 bg-slate-400/25",
  booked: "border-blue-500/30 bg-blue-500/20",
  cancelled: "border-slate-300 bg-slate-200/50",
  off: "border-transparent bg-transparent",
  pause: "border-amber-400/40 bg-amber-400/20",
};

const AVAILABILITY_LEGEND: { label: string; state: BoardCellState }[] = [
  { label: "Disponible", state: "available" },
  { label: "Ocupada", state: "booked" },
  { label: "Bloqueado", state: "blocked" },
  { label: "Pausa", state: "pause" },
  { label: "No disponible", state: "off" },
];

/** Texto de la celda vacía: no es lo mismo descansar que no trabajar. */
const EMPTY_LABEL: Partial<Record<BoardCellState, string>> = {
  off: "",
  pause: "Pausa",
};

function OccupancyCell({
  cell,
  onPick,
}: {
  cell: BoardCell;
  onPick: ((cell: BoardCell) => void) | null;
}) {
  if (cell.state === "off" || cell.state === "pause") {
    return (
      <span className="block px-2 py-1 text-[11px] text-muted-foreground">
        {EMPTY_LABEL[cell.state]}
      </span>
    );
  }

  if (cell.state === "blocked") {
    return (
      <span className="flex items-center gap-1.5 rounded-sm border border-slate-400/40 bg-slate-400/20 px-2 py-1 text-[11px] text-slate-600">
        <span className="size-1.5 shrink-0 rounded-full bg-slate-500" />
        Bloqueado
      </span>
    );
  }

  if (cell.state === "available") {
    return (
      <button
        className="flex w-full items-center gap-1.5 rounded-sm border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-[11px] text-emerald-800 transition-colors hover:border-emerald-600 hover:bg-emerald-500/20 disabled:cursor-default disabled:hover:border-emerald-500/30 disabled:hover:bg-emerald-500/10"
        disabled={onPick === null}
        onClick={() => onPick?.(cell)}
        type="button"
      >
        <span className="size-1.5 shrink-0 rounded-full bg-emerald-500" />
        {cell.label}
      </button>
    );
  }

  const tone =
    APPOINTMENT_TONES[cell.appointmentStatus ?? ""] ?? OCCUPIED_FALLBACK;

  return (
    <span
      className={cn(
        "flex items-center gap-1.5 rounded-sm border px-2 py-1 text-[11px]",
        tone.chip
      )}
      title={cell.patientName ?? tone.label}
    >
      <span className={cn("size-1.5 shrink-0 rounded-full", tone.dot)} />
      <span className="truncate">{cell.patientName ?? tone.label}</span>
    </span>
  );
}

function AvailabilityCell({
  cell,
  onPick,
}: {
  cell: BoardCell;
  onPick: ((cell: BoardCell) => void) | null;
}) {
  const bookable = cell.state === "available" && onPick !== null;

  if (bookable) {
    return (
      <button
        className={cn(
          "group flex h-7 w-full items-center justify-center rounded-sm border transition-colors",
          AVAILABILITY_TONES.available,
          "hover:border-emerald-600 hover:bg-emerald-500/30"
        )}
        onClick={() => onPick?.(cell)}
        title={`Agendar a las ${cell.label}`}
        type="button"
      >
        <CalendarPlus
          className="text-emerald-700 opacity-0 transition-opacity group-hover:opacity-100"
          size={13}
        />
      </button>
    );
  }

  return (
    <span
      className={cn(
        "block h-7 rounded-sm border",
        AVAILABILITY_TONES[cell.state]
      )}
      title={
        cell.state === "booked" && cell.patientName
          ? cell.patientName
          : undefined
      }
    />
  );
}

/** Cabecera de columna: la persona, su especialidad y dónde atiende. */
function ColumnHeader({ column }: { column: BoardColumn }) {
  return (
    <th className="min-w-[140px] border-b border-l px-2 py-2 text-left align-top font-medium">
      <span className="block truncate text-xs" title={column.practitionerName}>
        {column.practitionerName}
      </span>
      <span className="block truncate text-[10px] text-muted-foreground">
        {column.specialtyName ?? "Sin especialidad"}
      </span>
      <span className="block truncate text-[10px] text-muted-foreground">
        {column.serviceUnitName ?? "Sin consultorio"}
      </span>
    </th>
  );
}

export function PractitionerBoard({
  board,
  canBook,
  loading,
  onPickSlot,
  variant,
}: {
  board: BoardData | undefined;
  /** Sin permiso para reservar, los huecos se ven pero no se pulsan. */
  canBook: boolean;
  loading: boolean;
  onPickSlot: (cell: BoardCell, column: BoardColumn) => void;
  variant: "availability" | "occupancy";
}) {
  if (loading) {
    return (
      <p className="p-8 text-center text-muted-foreground text-sm">
        Cargando la agenda de la sede...
      </p>
    );
  }

  const columns = board?.columns ?? [];
  const rows = board?.rows ?? [];

  if (columns.length === 0) {
    return (
      <p className="p-8 text-center text-muted-foreground text-sm">
        No hay agenda publicada para este día con los filtros aplicados.
      </p>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-separate border-spacing-0 text-sm">
          <thead className="sticky top-0 z-10 bg-card">
            <tr>
              <th className="sticky left-0 z-20 w-16 border-b bg-card px-2 py-2 text-left font-medium text-[11px] text-muted-foreground uppercase tracking-wide">
                Hora
              </th>
              {columns.map((column) => (
                <ColumnHeader column={column} key={column.practitionerId} />
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((time, rowIndex) => (
              <tr key={time}>
                <td className="sticky left-0 z-10 border-b bg-card px-2 py-1 align-middle font-medium text-[11px] text-muted-foreground">
                  {time}
                </td>
                {columns.map((column) => {
                  const cell = column.cells[rowIndex];
                  if (!cell) {
                    return (
                      <td
                        className="border-b border-l px-1.5 py-1"
                        key={column.practitionerId}
                      />
                    );
                  }
                  const onPick = canBook
                    ? (picked: BoardCell) => onPickSlot(picked, column)
                    : null;
                  return (
                    <td
                      className="border-b border-l px-1.5 py-1 align-middle"
                      key={column.practitionerId}
                    >
                      {variant === "occupancy" ? (
                        <OccupancyCell cell={cell} onPick={onPick} />
                      ) : (
                        <AvailabilityCell cell={cell} onPick={onPick} />
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <BoardLegend total={board?.counts.booked ?? 0} variant={variant} />
    </div>
  );
}

function BoardLegend({
  total,
  variant,
}: {
  total: number;
  variant: "availability" | "occupancy";
}) {
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t bg-card px-3 py-2 text-[11px]">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {variant === "occupancy"
          ? ["confirmed", "arrived", "scheduled", "no-show"].map((status) => (
              <span
                className="flex items-center gap-1.5 text-muted-foreground"
                key={status}
              >
                <span
                  className={cn(
                    "size-2 rounded-full",
                    APPOINTMENT_TONES[status]?.dot
                  )}
                />
                {APPOINTMENT_TONES[status]?.label}
              </span>
            ))
          : null}
        {variant === "occupancy" && (
          <>
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <span className="size-2 rounded-full bg-slate-500" />
              Bloqueado
            </span>
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <span className="size-2 rounded-full bg-emerald-500" />
              Disponible
            </span>
          </>
        )}
        {variant === "availability" &&
          AVAILABILITY_LEGEND.map((item) => (
            <span
              className="flex items-center gap-1.5 text-muted-foreground"
              key={item.state}
            >
              <span
                className={cn(
                  "size-3 rounded-sm border",
                  AVAILABILITY_TONES[item.state]
                )}
              />
              {item.label}
            </span>
          ))}
      </div>
      {variant === "occupancy" && (
        <span className="text-muted-foreground">
          Total: {total} {total === 1 ? "cita" : "citas"}
        </span>
      )}
    </div>
  );
}

/**
 * Los cuatro números que resumen el día de la sede.
 *
 * Cuentan cupos, no citas: es la lectura de capacidad — cuánto queda por
 * vender y cuánto se retiró— que no se puede sacar de la lista de citas.
 */
export function BoardStats({ counts }: { counts: BoardData["counts"] }) {
  const tiles = [
    {
      key: "available",
      label: "Cupos disponibles",
      tone: "border-emerald-500/30 bg-emerald-500/5 text-emerald-700",
      value: counts.available,
    },
    {
      key: "booked",
      label: "Ocupados",
      tone: "border-blue-500/30 bg-blue-500/5 text-blue-700",
      value: counts.booked,
    },
    {
      key: "blocked",
      label: "Bloqueados",
      tone: "border-amber-500/30 bg-amber-500/5 text-amber-700",
      value: counts.blocked,
    },
    {
      key: "cancelled",
      label: "Cancelados",
      tone: "border-red-500/30 bg-red-500/5 text-red-700",
      value: counts.cancelled,
    },
  ];

  return (
    <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
      {tiles.map((tile) => (
        <div
          className={cn("rounded-sm border px-3 py-2", tile.tone)}
          key={tile.key}
        >
          <p className="font-semibold text-xl leading-none">{tile.value}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">{tile.label}</p>
        </div>
      ))}
    </div>
  );
}
