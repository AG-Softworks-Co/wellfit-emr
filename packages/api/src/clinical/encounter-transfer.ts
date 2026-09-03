/**
 * Traslado de un episodio: cambio de servicio, cama o nivel de atencion.
 *
 * Regla R—02 del contrato de integridad: **un traslado jamas cierra un
 * Encounter**. Se modela como el cierre de un tramo de ubicacion y la apertura
 * del siguiente sobre el mismo episodio. Si en algun momento este modulo
 * necesita llamar a un cierre de episodio, el modelo se rompio.
 *
 * Logica pura, sin base de datos.
 */

/** Clases de atencion, alineadas con el vocabulario FHIR de `Encounter.class`. */
export const ENCOUNTER_CLASSES = ["AMB", "EMER", "IMP", "OBSENC"] as const;
export type EncounterClass = (typeof ENCOUNTER_CLASSES)[number];

const ENCOUNTER_CLASS_LABELS: Readonly<Record<EncounterClass, string>> = {
  AMB: "Ambulatorio",
  EMER: "Emergencia",
  IMP: "Hospitalización",
  OBSENC: "Observación",
};

export function encounterClassLabel(value: string): string {
  return ENCOUNTER_CLASS_LABELS[value as EncounterClass] ?? value;
}

export function isEncounterClass(value: string): value is EncounterClass {
  return (ENCOUNTER_CLASSES as readonly string[]).includes(value);
}

export interface EncounterLocationPeriod {
  endedAt: Date | null;
  locationId: string | null;
  serviceUnitId: string;
  startedAt: Date;
}

export interface TransferInput {
  /** Tramo abierto actual, si lo hay. */
  current: EncounterLocationPeriod | null;
  encounterEndedAt: Date | null;
  encounterStatus: string;
  occurredAt: Date;
  toLocationId: string | null;
  toServiceUnitId: string;
}

export interface TransferError {
  code:
    | "ENCOUNTER_CLOSED"
    | "SAME_LOCATION"
    | "BEFORE_CURRENT_PERIOD"
    | "FUTURE_TRANSFER";
  message: string;
}

/**
 * Valida un traslado antes de escribir nada.
 *
 * No comprueba permisos ni existencia de la cama: eso es del router. Aqui vive
 * lo que hace que un traslado sea coherente en el tiempo.
 */
export function validateTransfer(input: TransferInput): TransferError | null {
  if (input.encounterEndedAt || input.encounterStatus === "finished") {
    return {
      code: "ENCOUNTER_CLOSED",
      message:
        "El episodio ya está cerrado. Un traslado no reabre un episodio: registre uno nuevo si el paciente reingresa.",
    };
  }

  if (input.occurredAt.getTime() > Date.now()) {
    return {
      code: "FUTURE_TRANSFER",
      message: "Un traslado no se registra con fecha futura.",
    };
  }

  if (input.current) {
    if (input.occurredAt.getTime() < input.current.startedAt.getTime()) {
      return {
        code: "BEFORE_CURRENT_PERIOD",
        message:
          "El traslado no puede ocurrir antes del inicio del tramo actual: la línea de tiempo del episodio quedaría desordenada.",
      };
    }

    const sameUnit = input.current.serviceUnitId === input.toServiceUnitId;
    const sameLocation =
      (input.current.locationId ?? null) === (input.toLocationId ?? null);
    if (sameUnit && sameLocation) {
      return {
        code: "SAME_LOCATION",
        message: "El paciente ya está en esa ubicación.",
      };
    }
  }

  return null;
}

export interface TransferPlan {
  /** Tramo a cerrar, con su hora de fin. Null si es el primer tramo. */
  closePeriod: { endedAt: Date } | null;
  /** Clase nueva del episodio, cuando el traslado la cambia. */
  nextEncounterClass: EncounterClass | null;
  /** Tramo a abrir. */
  openPeriod: {
    locationId: string | null;
    serviceUnitId: string;
    startedAt: Date;
  };
}

/**
 * Plan del traslado: que tramo se cierra y cual se abre.
 *
 * Devolver un plan en vez de escribir directo permite previsualizarlo en la UI
 * —igual que la agenda previsualiza un cambio de parrilla— y deja el efecto en
 * una sola transaccion del router.
 */
export function planTransfer(input: {
  current: EncounterLocationPeriod | null;
  occurredAt: Date;
  toEncounterClass?: string | null;
  toLocationId: string | null;
  toServiceUnitId: string;
}): TransferPlan {
  const nextClass =
    input.toEncounterClass && isEncounterClass(input.toEncounterClass)
      ? input.toEncounterClass
      : null;

  return {
    closePeriod: input.current ? { endedAt: input.occurredAt } : null,
    nextEncounterClass: nextClass,
    openPeriod: {
      locationId: input.toLocationId,
      serviceUnitId: input.toServiceUnitId,
      startedAt: input.occurredAt,
    },
  };
}

export interface StaySegment {
  endedAt: Date | null;
  serviceUnitId: string;
}

/**
 * Minutos de estancia por tramo, con el tramo abierto medido hasta `now`.
 *
 * Es la materia prima de «tiempo desde decisión de hospitalizar hasta paciente
 * en cama» y de la prediccion de estancia: sin historial de ubicacion ninguna
 * de las dos se puede calcular.
 */
export function stayMinutesByUnit(
  segments: StaySegment[],
  starts: Date[],
  now: Date = new Date()
): Map<string, number> {
  const totals = new Map<string, number>();

  for (const [index, segment] of segments.entries()) {
    const startedAt = starts[index];
    if (!startedAt) {
      continue;
    }
    const end = segment.endedAt ?? now;
    const minutes = Math.max(
      0,
      Math.round((end.getTime() - startedAt.getTime()) / 60_000)
    );
    totals.set(
      segment.serviceUnitId,
      (totals.get(segment.serviceUnitId) ?? 0) + minutes
    );
  }

  return totals;
}
