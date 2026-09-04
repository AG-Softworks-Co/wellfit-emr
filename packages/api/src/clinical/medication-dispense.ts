/**
 * Ciclo de dispensacion y devolucion de medicamento.
 *
 * Reglas del contrato de integridad que se cumplen aqui:
 *
 * - **R—03**: la devolucion exige causa clinica tipificada. El catalogo
 *   `medication-return-reasons.v0.yaml` no contiene causal administrativa, y
 *   este modulo rechaza cualquier codigo que no este en el.
 * - La dispensacion se ancla al **episodio**, no a la cita: sobrevive al
 *   traslado. Eso ya lo garantiza el esquema; aqui se sostiene la aritmetica.
 *
 * Logica pura, sin base de datos.
 */

export const RETURN_DESTINATIONS = ["restock", "destroy"] as const;
export type ReturnDestination = (typeof RETURN_DESTINATIONS)[number];

export interface ReturnReason {
  active: boolean;
  code: string;
  default_destination: ReturnDestination;
  description: string;
  display_name: string;
  requires_note: boolean;
  /** Termina en destruccion: cuenta como desperdicio medible. */
  wasteful: boolean;
}

export interface DispenseState {
  /** Unidades entregadas. */
  dispensedQuantity: number;
  /** Unidades ya devueltas en devoluciones anteriores. */
  returnedQuantity: number;
  /** Costo unitario en centimos, para no arrastrar decimales. */
  unitCostCents: number;
}

export interface ReturnRequest {
  destination: ReturnDestination;
  note: string | null;
  quantity: number;
  reasonCode: string;
}

export interface ReturnError {
  code:
    | "UNKNOWN_REASON"
    | "ADMINISTRATIVE_REASON"
    | "NOTE_REQUIRED"
    | "QUANTITY_NOT_POSITIVE"
    | "QUANTITY_EXCEEDS_DISPENSED";
  message: string;
}

/** Unidades que todavia pueden devolverse. */
export function returnableQuantity(state: DispenseState): number {
  return Math.max(0, state.dispensedQuantity - state.returnedQuantity);
}

/**
 * Valida una devolucion contra el catalogo y contra lo realmente entregado.
 *
 * `knownReasons` llega del catalogo: pasarlo como argumento en vez de leerlo
 * aqui mantiene el modulo puro y permite probar el rechazo de una causal
 * administrativa sin tocar el YAML.
 */
export function validateReturn(
  request: ReturnRequest,
  state: DispenseState,
  knownReasons: ReturnReason[]
): ReturnError | null {
  const reason = knownReasons.find(
    (candidate) => candidate.code === request.reasonCode && candidate.active
  );

  if (!reason) {
    return {
      code: "UNKNOWN_REASON",
      message: `Motivo de devolución no reconocido: ${request.reasonCode}. Solo se admiten causas clínicas del catálogo.`,
    };
  }

  if (reason.requires_note && !request.note?.trim()) {
    return {
      code: "NOTE_REQUIRED",
      message: `«${reason.display_name}» exige una nota que explique la causa.`,
    };
  }

  if (!Number.isFinite(request.quantity) || request.quantity <= 0) {
    return {
      code: "QUANTITY_NOT_POSITIVE",
      message: "La cantidad devuelta debe ser mayor que cero.",
    };
  }

  const returnable = returnableQuantity(state);
  if (request.quantity > returnable) {
    return {
      code: "QUANTITY_EXCEEDS_DISPENSED",
      message:
        returnable === 0
          ? "Esta dispensación ya fue devuelta por completo."
          : `Solo quedan ${returnable} unidades por devolver.`,
    };
  }

  return null;
}

export interface ReturnEffect {
  /** Centimos que se destruyen: el numerador del KPI de desperdicio. */
  destination: ReturnDestination;
  reasonCode: string;
  restockedUnits: number;
  returnedUnits: number;
  wastedCents: number;
  wastedUnits: number;
}

/**
 * Efecto economico de una devolucion.
 *
 * Lo que vuelve a stock no es perdida; lo que se destruye si. Separarlos es lo
 * que permite medir «−90 % de medicamento desechado» sin contar como
 * desperdicio una devolucion que se reintegro intacta.
 */
export function returnEffect(
  request: ReturnRequest,
  state: DispenseState
): ReturnEffect {
  const destroyed = request.destination === "destroy";
  return {
    destination: request.destination,
    reasonCode: request.reasonCode,
    restockedUnits: destroyed ? 0 : request.quantity,
    returnedUnits: request.quantity,
    wastedCents: destroyed ? request.quantity * state.unitCostCents : 0,
    wastedUnits: destroyed ? request.quantity : 0,
  };
}

export type DispenseStatus = "dispensed" | "partially_returned" | "returned";

/** Estado de la dispensacion tras aplicar una devolucion. */
export function nextDispenseStatus(
  state: DispenseState,
  justReturned: number
): DispenseStatus {
  const total = state.returnedQuantity + justReturned;
  if (total <= 0) {
    return "dispensed";
  }
  return total >= state.dispensedQuantity ? "returned" : "partially_returned";
}

export interface WasteLine {
  destination: ReturnDestination;
  reasonCode: string;
  unitCostCents: number;
  units: number;
}

export interface WasteSummary {
  byReason: Array<{ cents: number; reasonCode: string; units: number }>;
  restockedUnits: number;
  totalWastedCents: number;
  totalWastedUnits: number;
}

/**
 * Resumen de desperdicio para el periodo.
 *
 * Es la linea base que el proyecto necesita medir, y la razon por la que la
 * devolucion guarda costo unitario: sin el, el KPI se expresaria en unidades y
 * el argumento economico se pierde.
 */
export function summarizeWaste(lines: WasteLine[]): WasteSummary {
  const byReason = new Map<string, { cents: number; units: number }>();
  let totalWastedCents = 0;
  let totalWastedUnits = 0;
  let restockedUnits = 0;

  for (const line of lines) {
    if (line.destination === "restock") {
      restockedUnits += line.units;
      continue;
    }
    const cents = line.units * line.unitCostCents;
    totalWastedCents += cents;
    totalWastedUnits += line.units;

    const current = byReason.get(line.reasonCode) ?? { cents: 0, units: 0 };
    byReason.set(line.reasonCode, {
      cents: current.cents + cents,
      units: current.units + line.units,
    });
  }

  return {
    byReason: [...byReason]
      .map(([reasonCode, value]) => ({ ...value, reasonCode }))
      .sort((a, b) => b.cents - a.cents),
    restockedUnits,
    totalWastedCents,
    totalWastedUnits,
  };
}

/** Soles a partir de centimos, para presentacion. */
export function centsToSoles(cents: number): string {
  return (cents / 100).toLocaleString("es-PE", {
    currency: "PEN",
    style: "currency",
  });
}
