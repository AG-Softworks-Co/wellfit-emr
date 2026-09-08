/**
 * El único sitio del sistema que crea un episodio.
 *
 * # Por qué existe
 *
 * Había dos puertas. `encounters.create` validaba el vocabulario de cada campo
 * contra su catálogo; `scheduling.startEncounter` —el que usa el diálogo
 * «Iniciar atención» de la agenda— insertaba directamente, con valores por
 * defecto (`"ambulatory"`, `"intramural"`) que **ninguno de los dos vocabularios
 * cerrados admite**.
 *
 * El síntoma que lo delató fue la modalidad partida en dos idiomas. Pero el
 * síntoma no era el problema: una puerta sin guardia produce un síntoma nuevo
 * cada vez que se añade una regla. Hoy la modalidad, mañana la cobertura, la
 * ubicación o el participante — cada regla que se escriba en la puerta buena se
 * podrá saltar por la otra, y nadie lo notará hasta que alguien cuente filas.
 *
 * Por eso esto no es un ayudante que las dos puertas *pueden* usar: es la
 * puerta. `scheduling.startEncounter` no crea episodios, **invoca**. Toda la
 * validación vive aquí y en ningún otro sitio, y
 * `encounter-creation.guard.test.ts` falla si aparece una segunda ruta de
 * inserción.
 *
 * # Qué no valida, y por qué
 *
 * No comprueba permisos ni alcance de sede. Eso es de quien recibe la petición,
 * que es el único que sabe quién la hace; meterlo aquí obligaría a inventar un
 * actor para la siembra y las pruebas. Lo que vive aquí es lo que tiene que ser
 * cierto del episodio **sea quien sea** el que lo abre.
 */

import {
  coverage,
  encounter,
  encounterCoveragePeriod,
} from "@ibt-his-platform/db/schema/clinical";
import { ORPCError } from "@orpc/server";
import { eq } from "drizzle-orm";
import {
  type CoveragePeriod,
  validateCoverageChange,
} from "../clinical/encounter-coverage";
import {
  ENCOUNTER_CLASSES,
  isEncounterClass,
} from "../clinical/encounter-transfer";
import type { Db } from "../context";
import { RIPS_TABLE_NAMES, validateRipsCode } from "./rips-validation";

/** Lo que hay que saber para abrir un episodio. */
export interface NewEncounterInput {
  admissionSource?: string | null;
  causeExternalCode?: string | null;
  condicionDestinoCode?: string | null;
  /**
   * Financiador, si ya se conoce al abrir.
   *
   * Opcional a propósito: un paciente que llega inconsciente a urgencias no
   * trae papeles, y exigirlo aquí impediría abrirle el episodio. Se exige al
   * cerrar (D-1).
   */
  coverageId?: string | null;
  encounterClass: string;
  encounterType?: "clinical" | "documentary";
  finalidadConsultaCode?: string | null;
  patientId: string;
  reasonForVisit: string;
  serviceGroupCode?: string | null;
  serviceUnitId: string;
  siteId: string;
  startedAt: Date;
  status?: string;
  vidaCode?: string | null;
}

/**
 * Comprueba que cada código dice algo que su catálogo reconoce.
 *
 * La clase es FHIR y el resto es RIPS: cada uno se comprueba contra lo suyo.
 * Validar la clase contra el catálogo RIPS —como se hacía— obligaba a escribir
 * «01» en el campo que el traslado y el censo leen como nivel de atención.
 */
export async function validateEncounterVocabularies(
  db: Parameters<typeof validateRipsCode>[0],
  input: Partial<NewEncounterInput>
): Promise<void> {
  if (input.encounterClass && !isEncounterClass(input.encounterClass)) {
    throw new ORPCError("BAD_REQUEST", {
      message: `Clase de atención no válida: use ${ENCOUNTER_CLASSES.join(", ")}.`,
    });
  }

  const ripsFields = [
    [input.serviceGroupCode, RIPS_TABLE_NAMES.grupoServicios],
    [input.admissionSource, RIPS_TABLE_NAMES.viaIngreso],
    [input.causeExternalCode, RIPS_TABLE_NAMES.causaExterna],
    [input.finalidadConsultaCode, RIPS_TABLE_NAMES.finalidadConsulta],
    [input.condicionDestinoCode, RIPS_TABLE_NAMES.condicionDestino],
  ] as const;

  for (const [value, table] of ripsFields) {
    if (value) {
      await validateRipsCode(db, table, value, { requireEnabled: true });
    }
  }
}

/**
 * Comprueba que una cobertura se puede colgar de este episodio.
 *
 * Se valida **antes** de escribir nada: asignar la póliza de otro paciente no
 * es un error de tecleo cualquiera, facturaría esta atención contra un tercero.
 */
export async function assertCoverageAssignable(
  db: Db,
  params: {
    coverageId: string;
    encounterEndedAt: Date | null;
    occurredAt: Date;
    patientId: string;
    previous: CoveragePeriod | null;
    reason: string | null;
  }
): Promise<void> {
  const [row] = await db
    .select({
      effectiveFrom: coverage.effectiveFrom,
      effectiveTo: coverage.effectiveTo,
      id: coverage.id,
      patientId: coverage.patientId,
    })
    .from(coverage)
    .where(eq(coverage.id, params.coverageId))
    .limit(1);

  const error = validateCoverageChange({
    coverage: row ?? null,
    encounterEndedAt: params.encounterEndedAt,
    encounterPatientId: params.patientId,
    occurredAt: params.occurredAt,
    previous: params.previous,
    reason: params.reason,
  });

  if (!error) {
    return;
  }

  // `NOT_FOUND` para lo que no existe; el resto es un conflicto con el estado
  // actual, no una peticion malformada.
  throw new ORPCError(
    error.code === "COVERAGE_NOT_FOUND" ? "NOT_FOUND" : "CONFLICT",
    { message: error.message }
  );
}

type CreatedEncounter = typeof encounter.$inferSelect;

/**
 * Quien escribe: la base, o una transaccion ya abierta.
 *
 * Se pide solo `insert` y no el tipo entero de la base porque es lo unico que
 * se usa, y porque una transaccion de Drizzle no es una base —le faltan
 * metodos— pero sabe insertar igual de bien.
 */
type EncounterWriter = Pick<Db, "insert">;

/**
 * Abre un episodio. **Es el único camino.**
 *
 * `writer` permite escribir dentro de una transacción que ya está abierta —la
 * agenda necesita que el episodio y la cita se muevan juntos o ninguno—, pero
 * las lecturas de validación van siempre por `db`: comprobar contra el catálogo
 * es una lectura de referencia, no participa del hecho que se está escribiendo.
 */
export async function createEncounterRecord(params: {
  actorId: string;
  db: Db;
  input: NewEncounterInput;
  writer?: EncounterWriter;
}): Promise<CreatedEncounter> {
  const { actorId, db, input } = params;
  const writer = params.writer ?? db;

  /*
    Un episodio documental no es una atencion: es papel que entra al expediente
    —un informe de fuera, un consentimiento escaneado— y no tiene modalidad ni
    finalidad que comprobar. Exigirle vocabulario clinico rechazaria documentos
    validos.
  */
  if ((input.encounterType ?? "clinical") === "clinical") {
    await validateEncounterVocabularies(db, input);
  }

  if (input.coverageId) {
    await assertCoverageAssignable(db, {
      coverageId: input.coverageId,
      encounterEndedAt: null,
      occurredAt: input.startedAt,
      patientId: input.patientId,
      previous: null,
      reason: null,
    });
  }

  const [created] = await writer
    .insert(encounter)
    .values({
      ...input,
      encounterType: input.encounterType ?? "clinical",
      id: crypto.randomUUID(),
      status: input.status ?? "in-progress",
    })
    .returning();

  if (!created) {
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      message: "No se pudo abrir el episodio.",
    });
  }

  /*
    El primer tramo se abre con el episodio: la columna dice la cobertura de
    ahora, la tabla dice por donde ha pasado, y las dos tienen que nacer juntas
    o la segunda empieza mintiendo.
  */
  if (input.coverageId) {
    await writer.insert(encounterCoveragePeriod).values({
      coverageId: input.coverageId,
      encounterId: created.id,
      id: crypto.randomUUID(),
      recordedBy: actorId,
      startedAt: created.startedAt,
    });
  }

  return created;
}
