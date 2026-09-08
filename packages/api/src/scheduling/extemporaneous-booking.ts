/**
 * Citar fuera de la parrilla: cuándo se puede y qué hay que declarar.
 *
 * # El agujero que cierra
 *
 * `appointments.create` insertaba una cita sin mirar disponibilidad, sin
 * comprobar cruces y sin consumir cupo, mientras la agenda entera —cupos,
 * sobrecupo con motivo, feriados, bloqueos, lista de espera— existe justamente
 * para que dos pacientes no coincidan y para que la capacidad publicada sea
 * real. Se ejercitó con una petición real: **dos pacientes citados a las 09:00
 * con el mismo médico**, en un día sin parrilla ninguna.
 *
 * # Por qué la puerta no se cierra
 *
 * Porque el caso legítimo existe y es operación diaria de hospital: una cita
 * pactada por teléfono, otra acordada en mostrador fuera de la parrilla. Cerrar
 * la puerta obligaría a inventarse una parrilla falsa para poder registrar algo
 * que de verdad pasó — y el sistema acabaría mintiendo sobre su propia
 * capacidad.
 *
 * Así que lleva guardia y motivo tipificado, como el sobrecupo. Un registro
 * extemporáneo es un hecho legítimo que **queda declarado como tal**, no un
 * atajo silencioso: en la parrilla se ve, en los indicadores se cuenta aparte, y
 * quien mire por qué un profesional atendió a doce con hueco para diez tiene la
 * respuesta delante.
 *
 * # La distinción que lo sostiene
 *
 * El motivo legitima estar **fuera de la parrilla**. No legitima **pisar a otro
 * paciente**. Dos personas citadas a la misma hora con el mismo profesional no
 * es un caso excepcional que haya que declarar: es un error, siempre, y ningún
 * motivo lo vuelve aceptable. Por eso el cruce se comprueba antes que el motivo
 * y se rechaza aunque venga perfectamente justificado.
 *
 * Módulo puro: quien consulta la base y arma el contexto es el router.
 */

/**
 * Motivos por los que una cita se registra fuera de la parrilla.
 *
 * **Vocabulario operativo interno, no regulatorio.** No son códigos MINSA ni
 * SUSALUD y no deben confundirse con ninguno: describen cómo llegó la cita al
 * sistema, que es información de gestión de la agenda. Si algún día hay que
 * reportarlos, se mapearán a lo que exija la norma — pero no se inventan aquí
 * códigos que parezcan oficiales.
 */
export const EXTEMPORANEOUS_REASONS = [
  "TELEFONO",
  "MOSTRADOR",
  "REPROGRAMACION_MANUAL",
  "CONTINUIDAD_ASISTENCIAL",
  "MIGRACION_HISTORICA",
] as const;

export type ExtemporaneousReason = (typeof EXTEMPORANEOUS_REASONS)[number];

export const EXTEMPORANEOUS_REASON_LABELS: Record<
  ExtemporaneousReason,
  string
> = {
  CONTINUIDAD_ASISTENCIAL:
    "Continuidad asistencial (el profesional la pactó en consulta)",
  MIGRACION_HISTORICA: "Migración de una cita registrada en otro sistema",
  MOSTRADOR: "Acordada en mostrador fuera de la parrilla",
  REPROGRAMACION_MANUAL: "Reprogramación manual acordada con el paciente",
  TELEFONO: "Pactada por teléfono",
};

export function isExtemporaneousReason(
  value: string
): value is ExtemporaneousReason {
  return (EXTEMPORANEOUS_REASONS as readonly string[]).includes(value);
}

/** Cómo llegó la cita a la agenda. Se persiste. */
export type BookingOrigin = "grid" | "extemporaneous";

/** Una cita que ya ocupa al profesional o al paciente en ese rato. */
export interface BookingClash {
  appointmentId: string;
  /** Minuto de inicio, para poder decir con qué se cruza. */
  scheduledAt: Date;
  /** `practitioner` si le pisa la hora al profesional; `patient` al paciente. */
  whose: "patient" | "practitioner";
}

export interface BookingContext {
  /**
   * Citas vivas que se solapan con la franja pedida.
   *
   * Las canceladas y las no presentadas no cuentan: liberaron el rato. Filtrar
   * eso es del router, que es quien sabe leer estados.
   */
  clashes: BookingClash[];
  /** `true` si la franja cae dentro de un cupo publicado y disponible. */
  matchesPublishedSlot: boolean;
  /** Motivo declarado, si quien registra dice que va fuera de parrilla. */
  reason: string | null;
}

export type BookingRefusal =
  | "PRACTITIONER_CLASH"
  | "PATIENT_CLASH"
  | "REASON_REQUIRED"
  | "REASON_NOT_RECOGNIZED"
  | "REASON_NOT_NEEDED";

export interface BookingError {
  code: BookingRefusal;
  message: string;
}

export interface BookingDecision {
  origin: BookingOrigin;
  /** Motivo tipificado; `null` cuando la cita sale de un cupo publicado. */
  reason: ExtemporaneousReason | null;
}

function clashMessage(clash: BookingClash): string {
  const at = clash.scheduledAt.toISOString().slice(11, 16);
  return clash.whose === "practitioner"
    ? `El profesional ya tiene otra cita a las ${at}. Dos pacientes a la misma hora con el mismo profesional no es un caso a justificar: es un error. Elija otra hora o abra un sobrecupo, que sí tiene tope y queda registrado.`
    : `El paciente ya tiene otra cita a las ${at} que se cruza con esta.`;
}

/**
 * Decide si la cita se puede registrar y cómo queda clasificada.
 *
 * Se comprueba en este orden a propósito: primero lo que ningún motivo puede
 * arreglar —los cruces—, y solo después la pregunta administrativa de si hace
 * falta declarar algo. Al revés, a quien intenta citar encima de otro paciente
 * se le contestaría «falta el motivo», y lo daría por un trámite.
 */
export function validateBooking(
  context: BookingContext
): BookingError | BookingDecision {
  const practitionerClash = context.clashes.find(
    (clash) => clash.whose === "practitioner"
  );
  if (practitionerClash) {
    return {
      code: "PRACTITIONER_CLASH",
      message: clashMessage(practitionerClash),
    };
  }

  const patientClash = context.clashes.find(
    (clash) => clash.whose === "patient"
  );
  if (patientClash) {
    return { code: "PATIENT_CLASH", message: clashMessage(patientClash) };
  }

  if (context.matchesPublishedSlot) {
    /*
      Un motivo sobre una cita que sí sale de la parrilla no es inofensivo:
      contaria como extemporanea en los indicadores y ensuciaria la unica
      medida que dice cuanta agenda se esta llevando por fuera.
    */
    if (context.reason) {
      return {
        code: "REASON_NOT_NEEDED",
        message:
          "Esta cita cae dentro de un cupo publicado, así que no es un registro fuera de parrilla y no lleva motivo.",
      };
    }
    return { origin: "grid", reason: null };
  }

  if (!context.reason) {
    return {
      code: "REASON_REQUIRED",
      message:
        "Esta hora no está publicada en la parrilla. Si la cita se pactó por teléfono, en mostrador o en consulta, dígalo: queda registrada como cita fuera de parrilla, que es lo que es. Si esperaba encontrar cupo, revise la agenda del profesional.",
    };
  }

  if (!isExtemporaneousReason(context.reason)) {
    return {
      code: "REASON_NOT_RECOGNIZED",
      message: `Motivo de registro fuera de parrilla no reconocido: ${context.reason}. Se admiten ${EXTEMPORANEOUS_REASONS.join(", ")}.`,
    };
  }

  return { origin: "extemporaneous", reason: context.reason };
}

/** `true` si la decisión es un rechazo. Estrecha el tipo para quien la use. */
export function isBookingError(
  result: BookingError | BookingDecision
): result is BookingError {
  return "code" in result;
}

/**
 * ¿Se solapan dos citas?
 *
 * Tocarse no es solaparse: una cita de 09:00 a 09:30 y otra que empieza a las
 * 09:30 son consecutivas, y rechazarlas dejaría media agenda sin poder llenarse.
 */
export function overlaps(
  a: { durationMinutes: number; scheduledAt: Date },
  b: { durationMinutes: number; scheduledAt: Date }
): boolean {
  const aStart = a.scheduledAt.getTime();
  const aEnd = aStart + a.durationMinutes * 60_000;
  const bStart = b.scheduledAt.getTime();
  const bEnd = bStart + b.durationMinutes * 60_000;
  return aStart < bEnd && bStart < aEnd;
}
