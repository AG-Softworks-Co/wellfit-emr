/**
 * Cobertura del episodio: quién lo paga, anclado al episodio y no al paciente.
 *
 * Antes la cobertura se infería del paciente. Un paciente con dos coberturas
 * —SIS y una EPS, que es lo normal— producía un episodio ambiguo: el reporte a
 * SUSALUD elegía una, el FUA otra y la factura una tercera, y nadie se enteraba
 * hasta la conciliación. Es el mismo acoplamiento implícito del legacy:
 * información que pertenece al episodio colgando de otro sitio.
 *
 * **Puede cambiar durante el episodio**, y eso no es una excepción rara: se
 * verifica el SIS a los dos días, la EPS rechaza la afiliación, el paciente pasa
 * a particular. Lo que se prestó bajo cada cobertura no se recalcula después,
 * así que se modela como tramos —igual que la ubicación— y no como un campo que
 * se sobreescribe.
 *
 * **Cambiar de cobertura nunca cierra el episodio.** Es la misma frontera que
 * R—02 protege para el traslado: un hecho administrativo no fragmenta la
 * atención.
 *
 * Lógica pura, sin base de datos.
 */

/** Tramo de cobertura de un episodio. */
export interface CoveragePeriod {
  coverageId: string;
  endedAt: Date | null;
  startedAt: Date;
}

/** Cobertura del paciente, tal como está registrada. */
export interface PatientCoverage {
  effectiveFrom: Date;
  effectiveTo: Date | null;
  id: string;
  patientId: string;
}

export interface CoverageChangeError {
  code:
    | "COVERAGE_NOT_FOUND"
    | "COVERAGE_OF_ANOTHER_PATIENT"
    | "COVERAGE_NOT_EFFECTIVE"
    | "SAME_COVERAGE"
    | "REASON_REQUIRED"
    | "ENCOUNTER_CLOSED";
  message: string;
}

/**
 * Mínimo del motivo al cambiar de cobertura.
 *
 * Más corto que la justificación de una barrera clínica —aquí no hay daño al
 * paciente— pero no cero: un cambio de financiador sin motivo es
 * indistinguible de un error de registro, y quien concilie la facturación un
 * mes después no tiene forma de saber cuál de los dos fue.
 */
const MIN_REASON_LENGTH = 5;

/** El tramo vigente, o `null` si el episodio nunca tuvo cobertura asignada. */
export function currentCoveragePeriod(
  periods: CoveragePeriod[]
): CoveragePeriod | null {
  return periods.find((period) => period.endedAt === null) ?? null;
}

/**
 * Valida la asignación o el cambio de cobertura de un episodio.
 *
 * `previous` es `null` la primera vez. Se distingue a propósito de un cambio:
 * asignar cobertura a un episodio que no la tenía no exige motivo —no se está
 * corrigiendo nada, se está completando— mientras que cambiarla sí.
 */
export function validateCoverageChange(input: {
  coverage: PatientCoverage | null;
  encounterEndedAt: Date | null;
  encounterPatientId: string;
  occurredAt: Date;
  previous: CoveragePeriod | null;
  reason: string | null | undefined;
}): CoverageChangeError | null {
  if (input.encounterEndedAt) {
    return {
      code: "ENCOUNTER_CLOSED",
      message:
        "El episodio ya está cerrado. La cobertura de una atención terminada se corrige con una corrección registrada, no reescribiéndola.",
    };
  }

  if (!input.coverage) {
    return {
      code: "COVERAGE_NOT_FOUND",
      message: "La cobertura indicada no existe.",
    };
  }

  /*
    Una cobertura pertenece a un paciente. Asignarle a un episodio la cobertura
    de otra persona no es un error de tecleo cualquiera: factura la atencion de
    alguien contra la poliza de un tercero.
  */
  if (input.coverage.patientId !== input.encounterPatientId) {
    return {
      code: "COVERAGE_OF_ANOTHER_PATIENT",
      message:
        "Esa cobertura es de otro paciente. Registre la cobertura de este paciente antes de asignarla al episodio.",
    };
  }

  if (!isEffectiveAt(input.coverage, input.occurredAt)) {
    return {
      code: "COVERAGE_NOT_EFFECTIVE",
      message:
        "La cobertura no está vigente en la fecha del episodio: no cubriría esta atención.",
    };
  }

  if (input.previous?.coverageId === input.coverage.id) {
    return {
      code: "SAME_COVERAGE",
      message: "El episodio ya tiene esa cobertura asignada.",
    };
  }

  // Solo se exige motivo cuando **se cambia** algo que ya estaba: completar lo
  // que faltaba no es corregir.
  if (
    input.previous &&
    (input.reason?.trim().length ?? 0) < MIN_REASON_LENGTH
  ) {
    return {
      code: "REASON_REQUIRED",
      message:
        "Indique por qué cambia el financiador del episodio. Queda en el historial junto a la cobertura anterior.",
    };
  }

  return null;
}

/** `true` si la cobertura está vigente en ese momento. */
export function isEffectiveAt(
  coverage: PatientCoverage,
  moment: Date
): boolean {
  if (moment.getTime() < coverage.effectiveFrom.getTime()) {
    return false;
  }
  return (
    coverage.effectiveTo === null ||
    moment.getTime() <= coverage.effectiveTo.getTime()
  );
}

export interface CoverageChangePlan {
  /** Tramo a cerrar, con su hora de fin. `null` si es el primero. */
  closePeriod: { endedAt: Date; periodId: string } | null;
  openPeriod: { coverageId: string; startedAt: Date };
}

/**
 * Qué escribir para asignar o cambiar la cobertura.
 *
 * Se separa de la validación por lo mismo que en el traslado: decidir qué se
 * escribe es una operación distinta de decidir si se puede, y mezclarlas hace
 * imposible probar la primera sin montar la segunda.
 */
export function planCoverageChange(input: {
  coverageId: string;
  occurredAt: Date;
  previous: (CoveragePeriod & { id: string }) | null;
}): CoverageChangePlan {
  return {
    closePeriod: input.previous
      ? { endedAt: input.occurredAt, periodId: input.previous.id }
      : null,
    openPeriod: { coverageId: input.coverageId, startedAt: input.occurredAt },
  };
}

/**
 * Si el episodio puede cerrarse en lo que a cobertura respecta.
 *
 * Aquí sí es obligatoria, y este es el sitio: al abrir un episodio de urgencias
 * la cobertura puede no conocerse todavía —un paciente inconsciente no trae
 * papeles— y exigirla ahí impediría atenderlo. Al cerrar ya se ha tenido toda la
 * atención para verificarla, y sin ella el episodio no se puede reportar ni
 * facturar: se quedaría en un limbo que nadie revisa.
 */
export function assertCoverageBeforeClosing(
  coverageId: string | null
): CoverageChangeError | null {
  if (coverageId) {
    return null;
  }
  return {
    code: "COVERAGE_NOT_FOUND",
    message:
      "El episodio no tiene financiador asignado. Regístrelo antes de dar el alta: sin él la atención no se puede reportar ni facturar.",
  };
}
