/**
 * Primera vez o control.
 *
 * La distinción no es cosmética: en Colombia la consulta de primera vez y la de
 * control se facturan con **CUPS distintos**, así que ponerla mal desvía el
 * RIPS y la factura. Hasta ahora `appointment` no la guardaba y quien
 * documentaba la atención tenía que reconstruirla de memoria.
 *
 * Ojo con dónde vive en el RIPS: el catálogo `RIPSFinalidadConsultaVersion2`
 * describe el **propósito** (diagnóstico, tratamiento, rehabilitación…), no si
 * el paciente ya había venido. La primera vez frente al control se expresa en
 * el código CUPS del procedimiento. Este campo no reemplaza ese código: le da
 * al facturador el dato que necesita para elegirlo bien.
 *
 * Módulo puro: quien consulta el historial es el router.
 */

import { z } from "zod";

export type VisitType = "first_time" | "follow_up";

export const VISIT_TYPE_LABELS: Record<VisitType, string> = {
  first_time: "Primera vez",
  follow_up: "Control",
};

/**
 * Fuente única del campo `visitType` de la cita: los routers (`appointments`,
 * `scheduling`) lo importan de aquí en vez de declarar su propio enum, y la
 * UI importa `VISIT_TYPE_LABELS` para las etiquetas.
 */
export const visitTypeSchema = z.enum(["first_time", "follow_up"]);

/**
 * Un año sin volver por esa especialidad vuelve a contar como primera vez.
 *
 * Es el criterio habitual de las EAPB: alguien que no se atiende por
 * dermatología desde hace tres años llega otra vez sin historia clínica útil, y
 * la consulta se hace entera. Doce meses es el corte más extendido; se deja
 * configurable porque no todos los contratos lo fijan igual.
 */
export const DEFAULT_FIRST_TIME_WINDOW_MONTHS = 12;

export interface PriorEncounterRef {
  /** Especialidad de la atención previa, si quedó registrada. */
  specialtyCode: string | null;
  startedAt: Date;
}

export interface VisitTypeSuggestion {
  /** Fecha de la atención previa que decidió la sugerencia. */
  lastVisitAt: Date | null;
  monthsSinceLastVisit: number | null;
  reason: string;
  visitType: VisitType;
}

function monthsBetween(from: Date, to: Date): number {
  const years = to.getFullYear() - from.getFullYear();
  const months = years * 12 + (to.getMonth() - from.getMonth());
  return to.getDate() < from.getDate() ? months - 1 : months;
}

/**
 * Sugiere el tipo de consulta a partir del historial del paciente.
 *
 * Es una **sugerencia**, no una imposición: quien agenda puede cambiarla. Hay
 * casos legítimos que el historial no ve — una remisión por un motivo nuevo
 * dentro de la misma especialidad es primera vez aunque el paciente viniera el
 * mes pasado.
 */
export function suggestVisitType(
  priorEncounters: readonly PriorEncounterRef[],
  options: {
    now: Date;
    specialtyCode: string | null;
    windowMonths?: number;
  }
): VisitTypeSuggestion {
  const windowMonths = options.windowMonths ?? DEFAULT_FIRST_TIME_WINDOW_MONTHS;

  const relevant = priorEncounters
    .filter((encounter) => {
      // Sin especialidad en la atención previa no se puede afirmar que sea la
      // misma: se ignora en vez de adivinar.
      if (!(options.specialtyCode && encounter.specialtyCode)) {
        return false;
      }
      return encounter.specialtyCode === options.specialtyCode;
    })
    .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());

  const last = relevant.at(0);

  if (!last) {
    return {
      lastVisitAt: null,
      monthsSinceLastVisit: null,
      reason:
        "El paciente no tiene atenciones previas registradas en esta especialidad.",
      visitType: "first_time",
    };
  }

  const months = monthsBetween(last.startedAt, options.now);

  if (months >= windowMonths) {
    return {
      lastVisitAt: last.startedAt,
      monthsSinceLastVisit: months,
      reason: `La última atención en esta especialidad fue hace ${months} meses, más de los ${windowMonths} que se toman como corte.`,
      visitType: "first_time",
    };
  }

  return {
    lastVisitAt: last.startedAt,
    monthsSinceLastVisit: months,
    reason:
      months === 0
        ? "El paciente ya se atendió este mes en esta especialidad."
        : `El paciente se atendió en esta especialidad hace ${months} ${months === 1 ? "mes" : "meses"}.`,
    visitType: "follow_up",
  };
}
