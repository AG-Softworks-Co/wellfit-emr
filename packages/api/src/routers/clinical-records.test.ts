import { describe, expect, mock, test } from "bun:test";
import { createRouterClient, ORPCError } from "@orpc/server";

import type { Context } from "../context";
import {
  createAuthorizationAwareDb,
  physicianActorForTests,
} from "../test-utils";
import { appRouter } from "./index";

const CERTEZA_INVALIDA = /Certeza diagnóstica inválida/;
const UNIDAD_EQUIVOCADA = /se mide en GRADO_CELSIUS/;
const ESCALA_SIN_UNIDAD = /es una escala y no lleva unidad/;
const PUNTAJE_FUERA_DE_ESCALA = /se puntua de 0 a 27/;
const TIPO_DESCONOCIDO = /Tipo de observacion no reconocido/;

interface ClinicalRecordsClient {
  clinicalRecords: {
    createAllergy(input: unknown): Promise<unknown>;
    createDiagnosis(input: unknown): Promise<unknown>;
    createObservation(input: unknown): Promise<unknown>;
    listDiagnoses(input: unknown): Promise<unknown>;
    listObservations(input: unknown): Promise<unknown>;
  };
}

interface MockDb {
  insert: ReturnType<typeof mock>;
  select: ReturnType<typeof mock>;
  update: ReturnType<typeof mock>;
}

interface MockWithCalls {
  mock: {
    calls: unknown[][];
  };
}

const diagnosisRecord = {
  code: "I10X",
  codeSystem: "CIE10",
  description: "Hipertension esencial",
  diagnosisCertainty: "DEFINITIVO",
  documentVersionId: null,
  encounterId: "encounter-id",
  id: "diagnosis-id",
  onsetAt: null,
  rank: 1,
  catalogReferenceName: null,
};

const observationRecord = {
  code: "8480-6",
  codeSystem: "LOINC",
  documentVersionId: null,
  encounterId: "encounter-id",
  id: "observation-id",
  observationType: "PRESION_SISTOLICA",
  observedAt: new Date("2026-04-23T15:10:00.000Z"),
  patientId: "patient-id",
  status: "final",
  valueNum: 120,
  valueText: null,
  valueUnit: "MM_HG",
};

const allergyRecord = {
  codeSystem: "SNOMED",
  criticality: "high",
  id: "allergy-id",
  patientId: "patient-id",
  reactionText: "Rash",
  recordedAt: new Date("2026-04-23T15:00:00.000Z"),
  recordedBy: "clinician-id",
  status: "active",
  substanceCode: "227493005",
};

function createMockContext(db: MockDb): Context {
  const authDb = createAuthorizationAwareDb(db);
  return {
    auth: {
      api: {},
    },
    db: authDb,
    headers: new Headers(),
    session: {
      user: {
        id: "clinician-id",
      },
    },
    actor: physicianActorForTests("clinician-id"),
  } as unknown as Context;
}

function createClinicalRecordsClient(db: MockDb): ClinicalRecordsClient {
  return createRouterClient(appRouter, {
    context: createMockContext(db),
  }) as unknown as ClinicalRecordsClient;
}

function createInsertDb(returnedRows: unknown[]) {
  const returning = mock(async () => returnedRows);
  const values = mock(() => ({ returning }));
  const insert = mock(() => ({ values }));

  return {
    db: {
      insert,
      select: mock(),
      update: mock(),
    },
    values,
  };
}

describe("clinicalRecordsRouter", () => {
  test("creates diagnoses with generated ids", async () => {
    const ripsLimit = mock(async () => [
      { code: "01", name: "Confirmado nuevo", enabled: true, extraData: null },
    ]);
    const ripsWhere = mock(() => ({ limit: ripsLimit }));
    const ripsFrom = mock(() => ({ where: ripsWhere }));
    const { db, values } = createInsertDb([diagnosisRecord]);
    const client = createClinicalRecordsClient({
      ...db,
      select: mock(() => ({ from: ripsFrom })),
    });

    const result = await client.clinicalRecords.createDiagnosis({
      code: "I10X",
      codeSystem: "CIE10",
      description: "Hipertension esencial",
      diagnosisCertainty: "DEFINITIVO",
      encounterId: "encounter-id",
      rank: 1,
    });
    const insertedValue = (values as MockWithCalls).mock.calls.at(0)?.at(0) as
      | { id?: unknown }
      | undefined;

    expect(result).toEqual(diagnosisRecord);
    expect(insertedValue).toMatchObject({
      code: "I10X",
      codeSystem: "CIE10",
      description: "Hipertension esencial",
      diagnosisCertainty: "DEFINITIVO",
      encounterId: "encounter-id",
      rank: 1,
    });
    expect(typeof insertedValue?.id).toBe("string");
  });

  /**
   * `01` era «Impresión diagnóstica» en la Resolución 2275 de Colombia. Que ese
   * código deje de entrar es la prueba de que la certeza diagnóstica ya no se
   * valida contra la tabla RIPS: si volviera a aceptarse, el sistema estaría
   * escribiendo en la historia el vocabulario de otro país sin que nada más lo
   * delatara.
   */
  test("rechaza el código de tipo de diagnóstico colombiano", async () => {
    const client = createClinicalRecordsClient({
      insert: mock(),
      select: mock(() => ({ from: mock() })),
      update: mock(),
    });

    await expect(
      client.clinicalRecords.createDiagnosis({
        code: "I10X",
        codeSystem: "CIE10",
        description: "Hipertension esencial",
        diagnosisCertainty: "01",
        encounterId: "encounter-id",
      })
    ).rejects.toThrow(CERTEZA_INVALIDA);
  });

  test("lists observations for an encounter", async () => {
    const orderBy = mock(async () => [observationRecord]);
    const where = mock(() => ({ orderBy }));
    const from = mock(() => ({ where }));
    const select = mock(() => ({ from }));
    const client = createClinicalRecordsClient({
      insert: mock(),
      select,
      update: mock(),
    });

    const result = await client.clinicalRecords.listObservations({
      encounterId: "encounter-id",
      sortDirection: "desc",
    });

    expect(result).toEqual([observationRecord]);
    expect(where).toHaveBeenCalled();
    expect(orderBy).toHaveBeenCalled();
  });

  test("creates allergies", async () => {
    const { db, values } = createInsertDb([allergyRecord]);
    const client = createClinicalRecordsClient(db);

    const result = await client.clinicalRecords.createAllergy({
      codeSystem: "SNOMED",
      criticality: "high",
      patientId: "patient-id",
      reactionText: "Rash",
      recordedAt: "2026-04-23T15:00:00.000Z",
      recordedBy: "clinician-id",
      status: "active",
      substanceCode: "227493005",
    });
    const insertedValue = (values as MockWithCalls).mock.calls.at(0)?.at(0);

    expect(result).toEqual(allergyRecord);
    expect(insertedValue).toMatchObject({
      patientId: "patient-id",
      recordedAt: new Date("2026-04-23T15:00:00.000Z"),
      recordedBy: "clinician-id",
      status: "active",
    });
  });

  /*
    `observation.value_num` se declaro `integer` desde el esquema fundacional y
    se corrigio a `real` en la 0032. Que SQLite guardara 37.8 pese a la
    declaracion fue suerte de su afinidad de tipo, no un acierto del modelo: la
    columna decia una cosa y contenia otra.

    Estas tres pruebas fijan el contrato por el que se hizo el cambio, para que
    nadie lo revierta creyendo que una constante clinica es un entero. Una
    temperatura, un peso y una HbA1c son las tres magnitudes por las que se
    encontro el defecto.
  */
  test("conserva el decimal de una observacion clinica", async () => {
    const { db, values } = createInsertDb([
      { ...observationRecord, valueNum: 36.5, valueUnit: "°C" },
    ]);
    const client = createClinicalRecordsClient(db);

    await client.clinicalRecords.createObservation({
      encounterId: "encounter-id",
      observationType: "TEMPERATURA",
      observedAt: "2026-04-23T15:10:00.000Z",
      patientId: "patient-id",
      status: "final",
      valueNum: 36.5,
      valueUnit: "GRADO_CELSIUS",
    });
    const insertedValue = (values as MockWithCalls).mock.calls.at(0)?.at(0);

    // El .5 tiene que llegar entero hasta el insert. Si alguien vuelve a poner
    // un `Math.round` o un `parseInt` por el camino, esto lo delata.
    expect(insertedValue).toMatchObject({ valueNum: 36.5 });
  });

  test("acepta enteros sin convertirlos en decimales", async () => {
    const { db, values } = createInsertDb([observationRecord]);
    const client = createClinicalRecordsClient(db);

    await client.clinicalRecords.createObservation({
      encounterId: "encounter-id",
      observationType: "PRESION_SISTOLICA",
      observedAt: "2026-04-23T15:10:00.000Z",
      patientId: "patient-id",
      status: "final",
      valueNum: 120,
      valueUnit: "MM_HG",
    });
    const insertedValue = (values as MockWithCalls).mock.calls.at(0)?.at(0);

    expect(insertedValue).toMatchObject({ valueNum: 120 });
  });

  test("rechaza un valor numerico que no es un numero", async () => {
    const { db } = createInsertDb([observationRecord]);
    const client = createClinicalRecordsClient(db);

    await expect(
      client.clinicalRecords.createObservation({
        encounterId: "encounter-id",
        observationType: "TEMPERATURA",
        observedAt: "2026-04-23T15:10:00.000Z",
        patientId: "patient-id",
        status: "final",
        valueNum: "36.5",
        valueUnit: "GRADO_CELSIUS",
      })
    ).rejects.toThrow();
  });

  /*
    El enlace tipo -> unidad (0037).

    Estas tres pruebas defienden lo unico que las dos listas por separado no
    pueden defender. `TEMPERATURA` es un tipo valido y `KG` es una unidad
    valida: comprobarlos uno a uno da verde a «temperatura 37.8 kg». Lo que no
    puede existir es la combinacion.
  */
  test("rechaza una temperatura medida en kilos", async () => {
    const { db } = createInsertDb([observationRecord]);
    const client = createClinicalRecordsClient(db);

    await expect(
      client.clinicalRecords.createObservation({
        encounterId: "encounter-id",
        observationType: "TEMPERATURA",
        observedAt: "2026-04-23T15:10:00.000Z",
        patientId: "patient-id",
        status: "final",
        valueNum: 37.8,
        valueUnit: "KG",
      })
    ).rejects.toThrow(UNIDAD_EQUIVOCADA);
  });

  test("una escala no lleva unidad: «pts» no es una unidad", async () => {
    const { db } = createInsertDb([observationRecord]);
    const client = createClinicalRecordsClient(db);

    await expect(
      client.clinicalRecords.createObservation({
        encounterId: "encounter-id",
        observationType: "PUNTAJE_PHQ9",
        observedAt: "2026-04-23T15:10:00.000Z",
        patientId: "patient-id",
        status: "final",
        valueNum: 12,
        valueUnit: "pts",
      })
    ).rejects.toThrow(ESCALA_SIN_UNIDAD);
  });

  test("un PHQ-9 de 30 no es un valor alto, es imposible", async () => {
    const { db } = createInsertDb([observationRecord]);
    const client = createClinicalRecordsClient(db);

    // Nueve items de 0 a 3: el maximo es 27 por definicion del instrumento, no
    // por criterio clinico de nadie.
    await expect(
      client.clinicalRecords.createObservation({
        encounterId: "encounter-id",
        observationType: "PUNTAJE_PHQ9",
        observedAt: "2026-04-23T15:10:00.000Z",
        patientId: "patient-id",
        status: "final",
        valueNum: 30,
      })
    ).rejects.toThrow(PUNTAJE_FUERA_DE_ESCALA);
  });

  test("rechaza un tipo de observacion fuera del vocabulario", async () => {
    const { db } = createInsertDb([observationRecord]);
    const client = createClinicalRecordsClient(db);

    await expect(
      client.clinicalRecords.createObservation({
        encounterId: "encounter-id",
        observationType: "vital-sign",
        observedAt: "2026-04-23T15:10:00.000Z",
        patientId: "patient-id",
        status: "final",
        valueNum: 120,
        valueUnit: "MM_HG",
      })
    ).rejects.toThrow(TIPO_DESCONOCIDO);
  });

  test("returns an internal error when creation yields no row", async () => {
    const { db } = createInsertDb([]);
    const client = createClinicalRecordsClient(db);

    try {
      await client.clinicalRecords.createObservation({
        encounterId: "encounter-id",
        observationType: "PRESION_SISTOLICA",
        observedAt: "2026-04-23T15:10:00.000Z",
        patientId: "patient-id",
        status: "final",
        valueNum: 120,
      });
      throw new Error("Expected createObservation to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"INTERNAL_SERVER_ERROR", unknown>).code).toBe(
        "INTERNAL_SERVER_ERROR"
      );
    }
  });
});
