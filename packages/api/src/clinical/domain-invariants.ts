/**
 * Invariantes de dominio: estados que el modelo no debe admitir jamás.
 *
 * No son pruebas unitarias. Una prueba unitaria dice que una función se comporta
 * con las entradas que le doy; esto dice que **la base no contiene un estado
 * imposible**, viniera de donde viniera. Cuando una falla no hay que arreglar la
 * comprobación: hay un camino de código que rompió el modelo.
 *
 * Nacieron de un incidente pequeño y revelador. Un recorrido E2E falló a mitad,
 * su limpieza no corrió, y quedaron **dos camas ocupadas por episodios que ya no
 * existían**. Se liberaron a mano y ahí podría haber terminado la historia. Pero
 * eso no es un incidente de pruebas: es un estado que el sistema permitió
 * representar. Si lo permite en una base de desarrollo, lo permite en una de
 * producción, donde nadie mira.
 *
 * Son baratas ahora y son la red que impide que el legacy vuelva por la puerta
 * de atrás mientras el sistema crece: cada regla nueva que se añade puede
 * saltarse desde un camino viejo, y esto lo encuentra.
 *
 * **Deuda declarada, no silenciosa.** Un hecho anterior a una regla es legítimo
 * —R—07 prohíbe reescribirlo— pero tiene que poder encontrarse. Por eso las
 * violaciones conocidas se registran en `compliance_exception` con su motivo y
 * la fecha en que la regla entró: lo que queda en rojo es lo que nadie ha mirado
 * todavía.
 */

/** Qué hace imposible a un estado, en palabras de quien lo va a leer. */
export interface DomainInvariant {
  /** Entidad a la que apunta cada fila incumplidora. */
  entityType: string;
  /** Identificador estable: se usa para reconocer excepciones registradas. */
  id: string;
  /**
   * SQL que devuelve **solo** las filas que incumplen, con columnas
   * `entity_id` y `detail`.
   *
   * Se escribe en SQL y no con el ORM a propósito: una invariante tiene que
   * poder ejecutarse contra cualquier base —una copia de producción, un volcado
   * de soporte— sin arrastrar la aplicación entera detrás.
   */
  sql: string;
  /** Qué se está afirmando que nunca ocurre. */
  title: string;
  /** Por qué importa. Sin esto, quien lo vea en rojo no sabe qué hacer. */
  why: string;
}

export const DOMAIN_INVARIANTS: readonly DomainInvariant[] = [
  {
    entityType: "location",
    id: "bed-occupied-by-closed-encounter",
    sql: `
      SELECT l.id AS entity_id,
             l.code || ' — episodio ' || e.id AS detail
      FROM location l
      JOIN encounter_location el
        ON el.location_id = l.id AND el.ended_at IS NULL
      JOIN encounter e ON e.id = el.encounter_id
      WHERE l.status = 'occupied'
        AND (e.ended_at IS NOT NULL OR e.status = 'finished')
    `,
    title: "Cama ocupada por un episodio ya cerrado",
    why: "El censo diría que no hay sitio donde sí lo hay, y se derivaría a un paciente que cabía.",
  },
  {
    entityType: "location",
    id: "bed-occupied-without-stay",
    sql: `
      SELECT l.id AS entity_id, l.code AS detail
      FROM location l
      WHERE l.status = 'occupied'
        AND NOT EXISTS (
          SELECT 1 FROM encounter_location el
          WHERE el.location_id = l.id AND el.ended_at IS NULL
        )
    `,
    title: "Cama marcada como ocupada sin ningún paciente en ella",
    why: "Es el estado que dejó el fallo que originó estas comprobaciones: una cama que desaparece del inventario útil sin que nadie la esté usando.",
  },
  {
    entityType: "encounter",
    id: "inpatient-without-location",
    sql: `
      SELECT e.id AS entity_id,
             e.encounter_class || ' desde ' || e.started_at AS detail
      FROM encounter e
      WHERE e.ended_at IS NULL
        AND e.status <> 'finished'
        AND e.encounter_class IN ('IMP', 'OBSENC')
        AND NOT EXISTS (
          SELECT 1 FROM encounter_location el
          WHERE el.encounter_id = e.id AND el.ended_at IS NULL
        )
    `,
    title: "Paciente hospitalizado sin ubicación asignada",
    why: "Un ingreso sin ubicación es un paciente que el censo no ve y que nadie sabe dónde buscar.",
  },
  {
    entityType: "encounter",
    id: "closed-without-coverage",
    sql: `
      SELECT e.id AS entity_id, e.reason_for_visit AS detail
      FROM encounter e
      WHERE e.ended_at IS NOT NULL
        AND e.coverage_id IS NULL
    `,
    title: "Episodio cerrado sin financiador",
    why: "No se puede reportar a SUSALUD ni facturar: queda en un limbo que nadie revisa (D-1).",
  },
  {
    entityType: "encounter",
    id: "closed-without-principal-diagnosis",
    sql: `
      SELECT e.id AS entity_id, e.reason_for_visit AS detail
      FROM encounter e
      WHERE e.ended_at IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM diagnosis d
          WHERE d.encounter_id = e.id AND d.rank = 1
        )
    `,
    title: "Episodio cerrado sin diagnóstico principal",
    why: "No consta de qué se atendió a la persona. Quien abra esa historia dentro de un año verá fechas y una pregunta sin responder (D-2).",
  },
  {
    entityType: "encounter",
    id: "closed-without-end-date",
    sql: `
      SELECT e.id AS entity_id, e.status AS detail
      FROM encounter e
      WHERE e.status = 'finished'
        AND e.ended_at IS NULL
    `,
    title: "Episodio marcado como terminado sin fecha de fin",
    why: "La duración de la estancia se vuelve incalculable, y con ella todo indicador que dependa de ella.",
  },
  {
    entityType: "medication_dispense",
    id: "dispense-after-encounter-closed",
    sql: `
      SELECT md.id AS entity_id,
             'dispensado ' || md.dispensed_at || ' · episodio cerrado ' || e.ended_at AS detail
      FROM medication_dispense md
      JOIN encounter e ON e.id = md.encounter_id
      WHERE e.ended_at IS NOT NULL
        AND md.dispensed_at > e.ended_at
    `,
    title: "Dispensación posterior al cierre del episodio",
    why: "Se entregó medicación a un paciente que ya se había ido, o la fecha es falsa. Las dos cosas hay que mirarlas.",
  },
  {
    entityType: "encounter_coverage_period",
    id: "overlapping-coverage-periods",
    sql: `
      SELECT a.id AS entity_id,
             'solapa con ' || b.id || ' en el episodio ' || a.encounter_id AS detail
      FROM encounter_coverage_period a
      JOIN encounter_coverage_period b
        ON b.encounter_id = a.encounter_id
       AND b.id <> a.id
       AND b.started_at < COALESCE(a.ended_at, 9223372036854775807)
       AND COALESCE(b.ended_at, 9223372036854775807) > a.started_at
    `,
    title: "Tramos de cobertura solapados en el mismo episodio",
    why: "Lo prestado en ese intervalo tendría dos financiadores, y cada canal de reporte elegiría uno distinto.",
  },
  {
    entityType: "encounter_participant",
    id: "active-participant-on-closed-encounter",
    sql: `
      SELECT ep.id AS entity_id,
             ep.participant_role || ' en episodio ' || e.id AS detail
      FROM encounter_participant ep
      JOIN encounter e ON e.id = ep.encounter_id
      WHERE ep.ended_at IS NULL
        AND e.ended_at IS NOT NULL
    `,
    title: "Participante activo en un episodio ya cerrado",
    why: "El profesional sigue figurando como responsable de una atención terminada: la carga asistencial y la responsabilidad quedan mal atribuidas.",
  },
];

export interface InvariantViolation {
  detail: string;
  entityId: string;
}

export interface InvariantResult {
  /** Violaciones ya registradas como deuda conocida, con su motivo. */
  acknowledged: (InvariantViolation & { reason: string })[];
  invariant: DomainInvariant;
  /** Violaciones que nadie ha mirado. Estas son las que ponen rojo. */
  unacknowledged: InvariantViolation[];
}

/**
 * Separa lo que ya está declarado de lo que es nuevo.
 *
 * Lógica pura para poder probarla sin base de datos: la decisión de qué cuenta
 * como rojo es demasiado importante para que solo se ejercite con una consulta
 * delante.
 */
export function classifyViolations(
  invariant: DomainInvariant,
  violations: InvariantViolation[],
  exceptions: { entityId: string; invariantId: string; reason: string }[]
): InvariantResult {
  const known = new Map(
    exceptions
      .filter((row) => row.invariantId === invariant.id)
      .map((row) => [row.entityId, row.reason])
  );

  const acknowledged: InvariantResult["acknowledged"] = [];
  const unacknowledged: InvariantViolation[] = [];

  for (const violation of violations) {
    const reason = known.get(violation.entityId);
    if (reason === undefined) {
      unacknowledged.push(violation);
    } else {
      acknowledged.push({ ...violation, reason });
    }
  }

  return { acknowledged, invariant, unacknowledged };
}

/** `true` si hay algo que nadie ha mirado. Es lo que decide el código de salida. */
export function hasUnacknowledged(results: InvariantResult[]): boolean {
  return results.some((result) => result.unacknowledged.length > 0);
}

/** Motivo por el que un hecho anterior a una regla no la cumple. */
export const REASON_BEFORE_RULE = "ANTERIOR_A_REGLA";
