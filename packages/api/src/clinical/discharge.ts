/**
 * Alta del episodio.
 *
 * Es lo contrario del traslado. R—02 dice que un traslado **jamas** cierra un
 * Encounter; el alta **siempre** lo hace. Que sean dos operaciones distintas,
 * con nombres distintos y validaciones distintas, es lo que impide que alguien
 * use una para hacer el trabajo de la otra — que es exactamente el workaround
 * del legacy.
 *
 * Logica pura, sin base de datos.
 */

export interface DischargeDestination {
  active: boolean;
  code: string;
  default_for_ambulatory: boolean;
  description: string;
  display_name: string;
  /** Cierra el episodio por deceso: bloquea registro clinico posterior. */
  is_death: boolean;
  requires_note: boolean;
  /** Exige que exista una referencia registrada para trazar el circuito. */
  requires_referral: boolean;
}

export interface DischargeRequest {
  destinationCode: string;
  hasOpenReferral: boolean;
  note: string | null;
  occurredAt: Date;
}

export interface DischargeContext {
  encounterEndedAt: Date | null;
  encounterStartedAt: Date;
  encounterStatus: string;
  /** Dispensaciones con unidades sin devolver ni administrar. */
  openDispenses: number;
  /**
   * Cuántos diagnósticos principales (`rank = 1`) tiene el episodio.
   *
   * Se pasa contado y no como lista porque la regla no necesita el contenido:
   * necesita saber si el episodio dice de qué se atendió a la persona.
   */
  principalDiagnoses: number;
}

export interface DischargeError {
  code:
    | "ALREADY_DISCHARGED"
    | "NO_PRINCIPAL_DIAGNOSIS"
    | "UNKNOWN_DESTINATION"
    | "NOTE_REQUIRED"
    | "REFERRAL_REQUIRED"
    | "BEFORE_ADMISSION"
    | "FUTURE_DISCHARGE";
  message: string;
}

/**
 * Valida el alta antes de escribir nada.
 *
 * No bloquea por medicamento sin devolver: eso es una advertencia, no un
 * impedimento. Bloquearlo obligaria a devolver para poder dar de alta, que es
 * justo la presion que produce devoluciones administrativas (R—03).
 */
export function validateDischarge(
  request: DischargeRequest,
  context: DischargeContext,
  destinations: DischargeDestination[]
): DischargeError | null {
  if (context.encounterEndedAt || context.encounterStatus === "finished") {
    return {
      code: "ALREADY_DISCHARGED",
      message: "Este episodio ya fue cerrado.",
    };
  }

  const destination = destinations.find(
    (candidate) =>
      candidate.code === request.destinationCode && candidate.active
  );
  /*
    Un episodio sin diagnostico principal es una atencion de la que no consta
    de que se atendio a la persona. No se puede reportar a SUSALUD, no se puede
    facturar, y sobre todo no se puede leer: quien abra esa historia dentro de
    un año vera fechas, medicamentos y una pregunta sin responder.

    Se exige al cerrar y no antes, por lo mismo que la cobertura: durante la
    atencion el diagnostico se esta construyendo, y exigirlo en la puerta
    convertiria una impresion diagnostica apresurada en un requisito de
    tramite. Al cerrar ya no queda nada por saber.
  */
  if (context.principalDiagnoses === 0) {
    return {
      code: "NO_PRINCIPAL_DIAGNOSIS",
      message:
        "El episodio no tiene diagnóstico principal. Regístrelo antes de dar el alta: sin él no consta de qué se atendió al paciente, y la atención no se puede reportar ni facturar.",
    };
  }

  if (!destination) {
    return {
      code: "UNKNOWN_DESTINATION",
      message: `Destino de egreso no reconocido: ${request.destinationCode}.`,
    };
  }

  if (destination.requires_note && !request.note?.trim()) {
    return {
      code: "NOTE_REQUIRED",
      message: `«${destination.display_name}» exige una nota que deje constancia.`,
    };
  }

  if (destination.requires_referral && !request.hasOpenReferral) {
    return {
      code: "REFERRAL_REQUIRED",
      message:
        "Registre la referencia antes de dar el alta: sin ella el circuito queda abierto y la contrarreferencia no puede volver.",
    };
  }

  if (request.occurredAt.getTime() < context.encounterStartedAt.getTime()) {
    return {
      code: "BEFORE_ADMISSION",
      message: "El alta no puede ser anterior al inicio del episodio.",
    };
  }

  if (request.occurredAt.getTime() > Date.now()) {
    return {
      code: "FUTURE_DISCHARGE",
      message: "El alta no se registra con fecha futura.",
    };
  }

  return null;
}

export interface DischargeWarning {
  code: "OPEN_DISPENSES";
  message: string;
}

/**
 * Advertencias que no bloquean.
 *
 * Se muestran antes de confirmar para que la decision sea informada, pero el
 * alta procede: convertirlas en bloqueo empujaria a inventar devoluciones.
 */
export function dischargeWarnings(
  context: DischargeContext
): DischargeWarning[] {
  if (context.openDispenses <= 0) {
    return [];
  }
  return [
    {
      code: "OPEN_DISPENSES",
      message:
        context.openDispenses === 1
          ? "Queda 1 dispensación con unidades sin devolver. Regístrela con su causa clínica si corresponde."
          : `Quedan ${context.openDispenses} dispensaciones con unidades sin devolver. Regístrelas con su causa clínica si corresponde.`,
    },
  ];
}

export interface DischargePlan {
  /** El tramo de ubicacion abierto se cierra con el alta. */
  closesLocationPeriod: boolean;
  encounterStatus: "finished";
  /** Libera la cama si el paciente ocupaba una. */
  freesBed: boolean;
  isDeath: boolean;
  summary: string;
}

export function planDischarge(
  request: DischargeRequest,
  options: { hasOpenLocation: boolean; hasBed: boolean },
  destinations: DischargeDestination[]
): DischargePlan {
  const destination = destinations.find(
    (candidate) => candidate.code === request.destinationCode
  );

  const parts = ["El episodio se cierra"];
  if (options.hasOpenLocation) {
    parts.push("se cierra el tramo de ubicación");
  }
  if (options.hasBed) {
    parts.push("se libera la cama");
  }

  return {
    closesLocationPeriod: options.hasOpenLocation,
    encounterStatus: "finished",
    freesBed: options.hasBed,
    isDeath: destination?.is_death ?? false,
    summary: `${parts.join(", ")}.`,
  };
}

/** Minutos de estancia total del episodio. */
export function stayDurationMinutes(
  startedAt: Date,
  dischargedAt: Date
): number {
  return Math.max(
    0,
    Math.round((dischargedAt.getTime() - startedAt.getTime()) / 60_000)
  );
}
