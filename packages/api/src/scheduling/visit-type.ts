/**
 * Primera vez o control.
 *
 * La distincion no es cosmetica, y su razon de ser es clinica antes que
 * administrativa: una primera consulta y un control son actos distintos. La
 * primera abre historia, explora y define un plan; el control comprueba como
 * fue. Duran cosas distintas, ocupan cupos distintos y se codifican con CPMS
 * distintos, asi que ponerla mal descuadra a la vez la agenda y la factura.
 * Hasta ahora `appointment` no la guardaba y quien documentaba la atencion
 * tenia que reconstruirla de memoria.
 *
 * Este campo NO es el proposito de la consulta —diagnostica, terapeutica,
 * rehabilitadora—, que es otro eje y vive en otro sitio. Aqui solo se dice si
 * el paciente ya habia venido por esto. Tampoco reemplaza al codigo CPMS del
 * procedimiento: le da a quien factura el dato que necesita para elegirlo bien.
 *
 * Antes esto se justificaba con reglas de facturacion colombianas —CUPS, RIPS y
 * el criterio de las EAPB—. El eje era correcto; la razon, prestada. Se
 * reescribe la razon, no el comportamiento.
 *
 * Modulo puro: quien consulta el historial es el router.
 */

export type VisitType = "first_time" | "follow_up";

export const VISIT_TYPE_LABELS: Record<VisitType, string> = {
  first_time: "Primera vez",
  follow_up: "Control",
};

/**
 * Un año sin volver por esa especialidad vuelve a contar como primera vez.
 *
 * La razon es clinica: alguien que no se atiende por dermatologia desde hace
 * tres años llega otra vez sin historia util para ese problema, y la consulta
 * se hace entera. Doce meses es el corte mas extendido en la practica; se deja
 * configurable porque ningun instrumento normativo peruano lo fija hoy — es un
 * criterio del prestador mientras no lo haya (GAP-AGE-001).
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
