import { describe, expect, mock, test } from "bun:test";
import { createRouterClient } from "@orpc/server";

import type { Context } from "../context";
import {
  createAuthorizationAwareDb,
  physicianActorForTests,
} from "../test-utils";
import { appRouter } from "./index";

interface MedicationOrdersClient {
  medicationOrders: {
    create(input: unknown): Promise<unknown>;
    createAdministration(input: unknown): Promise<unknown>;
    list(input: unknown): Promise<unknown>;
    listAdministrations(input: unknown): Promise<unknown>;
  };
}

interface MockDb {
  insert: ReturnType<typeof mock>;
  select: ReturnType<typeof mock>;
  update: ReturnType<typeof mock>;
}

const ACTIVE_ALLERGY_MESSAGE = /alergia activa/i;
const INTERACTION_MESSAGE = /interacciona con la medicacion activa/i;

const session = {
  user: {
    email: "clinician@example.com",
    id: "clinician-id",
    name: "Clinician",
  },
};

const medicationOrderRecord = {
  allergyCheckDetail: null,
  allergyCheckStatus: "clear",
  allergyOverrideReason: null,
  interactionCheckDetail: null,
  interactionCheckStatus: "clear",
  interactionOverrideReason: null,
  atcCode: null,
  concentration: "500 mg",
  diagnosisId: null,
  dosageForm: "tableta",
  dose: "1",
  doseAmount: null,
  doseAmountUnit: null,
  dosesPerDay: null,
  doseUnit: null,
  durationText: "7 days",
  encounterId: "encounter-id",
  frequencyText: "every 8 hours",
  genericName: "Paracetamol",
  id: "order-id",
  indications: null,
  maxDoseCheckDetail: null,
  maxDoseCheckStatus: "unverifiable",
  maxDoseOverrideReason: null,
  patientId: "patient-id",
  prescriberId: "practitioner-id",
  quantityTotal: "21",
  routeCode: "ORAL",
  signedAt: new Date("2026-04-23T00:00:00.000Z"),
  status: "active",
  validUntil: null,
};

const administrationRecord = {
  administeredAt: new Date("2026-04-23T08:00:00.000Z"),
  administeredBy: "nurse-id",
  doseAdministered: "1 tablet",
  id: "admin-id",
  medicationOrderId: "order-id",
  reasonNotAdministered: null,
  status: "completed",
};

/**
 * El manejador consulta dos veces antes de insertar: las alergias del paciente
 * y su medicacion activa. El mock devuelve una tanda por llamada, en ese orden,
 * porque devolver siempre lo mismo haria pasar las alergias por medicamentos.
 */
/** Fecha de nacimiento que hace adulto al paciente de las pruebas. */
const MAX_DOSE_REJECTION = /dosis diaria maxima/i;

const ADULT_BIRTH_DATE = new Date("1980-01-01T00:00:00.000Z");

/**
 * El doble de `db.select` del camino de prescripcion.
 *
 * Devuelve los lotes en el orden en que el router consulta: alergias,
 * medicacion activa y paciente. El orden importa y por eso esta escrito aqui:
 * si el router cambia de orden, estas pruebas fallan en vez de comparar contra
 * las filas equivocadas en silencio.
 */
function clinicalSelect(
  allergies: unknown[],
  activeMedications: unknown[] = [],
  patientRows: unknown[] = [{ birthDate: ADULT_BIRTH_DATE }],
  /**
   * La consulta al padron ATC, que va PRIMERA.
   *
   * El router comprueba el codigo ATC contra `peru_reference_entry` antes de
   * las tres barreras, y el orden no es negociable: las tres razonan sobre el
   * principio activo, asi que un ATC inventado no las hace fallar — las hace
   * pasar en falso. Por eso aparece aqui delante.
   *
   * Solo se consulta cuando la receta trae ATC. Las pruebas que prescriben sin
   * el pasan `null` y la secuencia empieza en las alergias.
   */
  atcRows: unknown[] | null = [
    {
      code: "OK",
      enabled: true,
      extra: null,
      level: "substance",
      name: "Sustancia de prueba",
    },
  ]
) {
  const batches = atcRows
    ? [atcRows, allergies, activeMedications, patientRows]
    : [allergies, activeMedications, patientRows];
  let call = 0;
  return mock(() => {
    const rows = batches[call] ?? [];
    call += 1;
    // La consulta del paciente termina en `.limit(1)` y las otras dos se
    // esperan directamente; el mismo objeto sirve para ambas formas.
    const where = mock(() =>
      Object.assign(Promise.resolve(rows), {
        limit: async () => rows,
      })
    );
    return { from: mock(() => ({ where })) };
  });
}

/** Warfarina activa: interacciona con los AINE, severidad alta. */
const activeWarfarinRow = {
  atcCode: "B01AA03",
  genericName: "Warfarina",
  id: "med-warfarina",
};

const penicillinAllergyRow = {
  codeSystem: "ATC",
  criticality: "high",
  id: "allergy-id",
  reactionText: "anafilaxia",
  status: "active",
  substanceCode: "J01C",
};

function createMockContext(db: MockDb): Context {
  const authDb = createAuthorizationAwareDb(db);
  return {
    auth: { api: {} },
    db: authDb,
    headers: new Headers(),
    session,
    actor: physicianActorForTests(session.user.id),
  } as unknown as Context;
}

function createMedicationOrdersClient(db: MockDb): MedicationOrdersClient {
  return createRouterClient(appRouter, {
    context: createMockContext(db),
  }) as unknown as MedicationOrdersClient;
}

describe("medicationOrdersRouter", () => {
  test("creates a medication order", async () => {
    const returning = mock(async () => [medicationOrderRecord]);
    const values = mock(() => ({ returning }));
    const insert = mock(() => ({ values }));
    const db = {
      insert,
      select: clinicalSelect([], [], [{ birthDate: ADULT_BIRTH_DATE }], null),
      update: mock(),
    };
    const client = createMedicationOrdersClient(db);

    const result = await client.medicationOrders.create({
      concentration: "500 mg",
      dosageForm: "tableta",
      dose: "1",
      durationText: "7 days",
      encounterId: "encounter-id",
      frequencyText: "every 8 hours",
      genericName: "Paracetamol",
      patientId: "patient-id",
      prescriberId: "practitioner-id",
      quantityTotal: "21",
      routeCode: "ORAL",
      signedAt: "2026-04-23T00:00:00.000Z",
    });

    expect(result).toEqual(medicationOrderRecord);
    expect(insert).toHaveBeenCalled();
  });

  test("rechaza prescribir contra una alergia activa sin justificacion", async () => {
    const values = mock(() => ({ returning: mock(async () => []) }));
    const insert = mock(() => ({ values }));
    const db = {
      insert,
      select: clinicalSelect([penicillinAllergyRow]),
      update: mock(),
    };
    const client = createMedicationOrdersClient(db);

    // El hallazgo de la auditoria: Penicilina G a un paciente con alergia a
    // penicilinas documentada, criticidad alta, anafilaxia.
    await expect(
      client.medicationOrders.create({
        atcCode: "J01CE01",
        concentration: "1.200.000 UI",
        dosageForm: "polvo",
        dose: "1",
        durationText: "dosis unica",
        encounterId: "encounter-id",
        frequencyText: "dosis unica",
        genericName: "Penicilina G Benzatinica",
        patientId: "patient-id",
        prescriberId: "practitioner-id",
        quantityTotal: "1",
        routeCode: "INTRAMUSCULAR",
        signedAt: "2026-04-23T00:00:00.000Z",
      })
    ).rejects.toThrow(ACTIVE_ALLERGY_MESSAGE);

    // No basta con avisar: la prescripcion no llega a escribirse. (El unico
    // INSERT que si ocurre es el del rechazo en la auditoria.)
    expect(values).not.toHaveBeenCalledWith(
      expect.objectContaining({ genericName: "Penicilina G Benzatinica" })
    );
  });

  test("deja pasar con justificacion clinica, y lo deja escrito", async () => {
    const returning = mock(async () => [
      {
        ...medicationOrderRecord,
        allergyCheckDetail:
          "J01C (J01C, criticidad alta, reaccion: anafilaxia)",
        allergyCheckStatus: "overridden",
        allergyOverrideReason:
          "Sifilis gestacional sin alternativa; alergia referida sin reaccion documentada.",
        atcCode: "J01CE01",
        genericName: "Penicilina G Benzatinica",
      },
    ]);
    const values = mock(() => ({ returning }));
    const insert = mock(() => ({ values }));
    const db = {
      insert,
      select: clinicalSelect([penicillinAllergyRow]),
      update: mock(),
    };
    const client = createMedicationOrdersClient(db);

    const result = (await client.medicationOrders.create({
      allergyOverrideReason:
        "Sifilis gestacional sin alternativa; alergia referida sin reaccion documentada.",
      atcCode: "J01CE01",
      concentration: "1.200.000 UI",
      dosageForm: "polvo",
      dose: "1",
      durationText: "dosis unica",
      encounterId: "encounter-id",
      frequencyText: "dosis unica",
      genericName: "Penicilina G Benzatinica",
      patientId: "patient-id",
      prescriberId: "practitioner-id",
      quantityTotal: "1",
      routeCode: "INTRAMUSCULAR",
      signedAt: "2026-04-23T00:00:00.000Z",
    })) as { allergyCheckStatus: string };

    expect(result.allergyCheckStatus).toBe("overridden");
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        allergyCheckStatus: "overridden",
        allergyOverrideReason:
          "Sifilis gestacional sin alternativa; alergia referida sin reaccion documentada.",
      })
    );
  });

  test("rechaza una interaccion alta sin justificacion", async () => {
    const values = mock(() => ({ returning: mock(async () => []) }));
    const insert = mock(() => ({ values }));
    const db = {
      insert,
      select: clinicalSelect([], [activeWarfarinRow]),
      update: mock(),
    };
    const client = createMedicationOrdersClient(db);

    // Ibuprofeno (M01A) sobre un paciente anticoagulado con warfarina (B01A).
    await expect(
      client.medicationOrders.create({
        atcCode: "M01AE01",
        concentration: "400 mg",
        dosageForm: "tableta",
        dose: "1",
        durationText: "5 dias",
        encounterId: "encounter-id",
        frequencyText: "cada 8 horas",
        genericName: "Ibuprofeno",
        patientId: "patient-id",
        prescriberId: "practitioner-id",
        quantityTotal: "15",
        routeCode: "ORAL",
        signedAt: "2026-04-23T00:00:00.000Z",
      })
    ).rejects.toThrow(INTERACTION_MESSAGE);

    expect(values).not.toHaveBeenCalledWith(
      expect.objectContaining({ genericName: "Ibuprofeno" })
    );
  });

  test("una interaccion alta pasa con justificacion, y queda escrita", async () => {
    const returning = mock(async () => [
      {
        ...medicationOrderRecord,
        atcCode: "M01AE01",
        genericName: "Ibuprofeno",
        interactionCheckStatus: "overridden",
      },
    ]);
    const values = mock(() => ({ returning }));
    const insert = mock(() => ({ values }));
    const db = {
      insert,
      select: clinicalSelect([], [activeWarfarinRow]),
      update: mock(),
    };
    const client = createMedicationOrdersClient(db);

    await client.medicationOrders.create({
      atcCode: "M01AE01",
      concentration: "400 mg",
      dosageForm: "tableta",
      dose: "1",
      durationText: "5 dias",
      encounterId: "encounter-id",
      frequencyText: "cada 8 horas",
      genericName: "Ibuprofeno",
      interactionOverrideReason:
        "Dolor no controlado con paracetamol; se suspende la warfarina 48 h y se controla INR.",
      patientId: "patient-id",
      prescriberId: "practitioner-id",
      quantityTotal: "15",
      routeCode: "ORAL",
      signedAt: "2026-04-23T00:00:00.000Z",
    });

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        interactionCheckStatus: "overridden",
        interactionOverrideReason:
          "Dolor no controlado con paracetamol; se suspende la warfarina 48 h y se controla INR.",
      })
    );
  });

  test("una interaccion moderada se registra pero no bloquea", async () => {
    const returning = mock(async () => [medicationOrderRecord]);
    const values = mock(() => ({ returning }));
    const insert = mock(() => ({ values }));
    const db = {
      insert,
      select: clinicalSelect(
        [],
        [{ atcCode: "C09AA02", genericName: "Enalapril", id: "med-enalapril" }]
      ),
      update: mock(),
    };
    const client = createMedicationOrdersClient(db);

    // Un AINE sobre un IECA es media consulta de primaria: bloquearlo
    // convertiria la barrera en un tramite y el tramite se despacha sin leerlo.
    await client.medicationOrders.create({
      atcCode: "M01AE01",
      concentration: "400 mg",
      dosageForm: "tableta",
      dose: "1",
      durationText: "5 dias",
      encounterId: "encounter-id",
      frequencyText: "cada 8 horas",
      genericName: "Ibuprofeno",
      patientId: "patient-id",
      prescriberId: "practitioner-id",
      quantityTotal: "15",
      routeCode: "ORAL",
      signedAt: "2026-04-23T00:00:00.000Z",
    });

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        interactionCheckStatus: "flagged",
        interactionOverrideReason: null,
      })
    );
  });

  test("una prescripcion sin ATC queda marcada como no verificada", async () => {
    const returning = mock(async () => [medicationOrderRecord]);
    const values = mock(() => ({ returning }));
    const insert = mock(() => ({ values }));
    const db = {
      insert,
      // `null`: sin ATC no hay consulta al padron, asi que la secuencia empieza
      // directamente en las alergias.
      select: clinicalSelect(
        [penicillinAllergyRow],
        [],
        [{ birthDate: ADULT_BIRTH_DATE }],
        null
      ),
      update: mock(),
    };
    const client = createMedicationOrdersClient(db);

    await client.medicationOrders.create({
      concentration: "500 mg",
      dosageForm: "tableta",
      dose: "1",
      durationText: "7 days",
      encounterId: "encounter-id",
      frequencyText: "every 8 hours",
      genericName: "Medicamento escrito a mano",
      patientId: "patient-id",
      prescriberId: "practitioner-id",
      quantityTotal: "21",
      routeCode: "ORAL",
      signedAt: "2026-04-23T00:00:00.000Z",
    });

    // No se bloquea —no hay coincidencia que oponer— pero tampoco se afirma
    // que se comprobo: queda dicho que no se pudo.
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({ allergyCheckStatus: "unverifiable" })
    );
  });

  const paracetamolBase = {
    atcCode: "N02BE01",
    concentration: "1 g",
    dosageForm: "tableta",
    dose: "1",
    doseAmountUnit: "mg",
    durationText: "3 dias",
    encounterId: "encounter-id",
    frequencyText: "cada 4 horas",
    genericName: "Paracetamol",
    patientId: "patient-id",
    prescriberId: "practitioner-id",
    quantityTotal: "18",
    routeCode: "ORAL",
    signedAt: "2026-04-23T00:00:00.000Z",
  };

  function doseDb(activeMedications: unknown[] = [], patientRows?: unknown[]) {
    const returning = mock(async () => [medicationOrderRecord]);
    const values = mock(() => ({ returning }));
    const insert = mock(() => ({ values }));
    return {
      db: {
        insert,
        select: clinicalSelect([], activeMedications, patientRows),
        update: mock(),
      },
      values,
    };
  }

  test("una pauta por encima del techo diario se rechaza", async () => {
    const { db } = doseDb();
    const client = createMedicationOrdersClient(db);

    await expect(
      client.medicationOrders.create({
        ...paracetamolBase,
        doseAmount: 1000,
        dosesPerDay: 5,
      })
    ).rejects.toThrow(MAX_DOSE_REJECTION);
  });

  test("el rechazo nombra el total, el techo y pide justificacion", async () => {
    const { db } = doseDb();
    const client = createMedicationOrdersClient(db);

    try {
      await client.medicationOrders.create({
        ...paracetamolBase,
        doseAmount: 1000,
        dosesPerDay: 5,
      });
      throw new Error("deberia haber sido rechazada");
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toContain("5000 mg");
      expect(message).toContain("4000 mg");
      expect(message).toContain("justificacion");
    }
  });

  test("con justificacion pasa y queda escrita", async () => {
    const { db, values } = doseDb();
    const client = createMedicationOrdersClient(db);

    await client.medicationOrders.create({
      ...paracetamolBase,
      doseAmount: 1000,
      dosesPerDay: 5,
      maxDoseOverrideReason:
        "Paciente con dolor postoperatorio; pauta acordada con anestesiologia.",
    });

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        maxDoseCheckStatus: "overridden",
        maxDoseOverrideReason:
          "Paciente con dolor postoperatorio; pauta acordada con anestesiologia.",
      })
    );
  });

  test("una pauta corriente pasa y consta comprobada", async () => {
    const { db, values } = doseDb();
    const client = createMedicationOrdersClient(db);

    await client.medicationOrders.create({
      ...paracetamolBase,
      doseAmount: 500,
      dosesPerDay: 3,
    });

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        maxDoseCheckDetail: null,
        maxDoseCheckStatus: "clear",
      })
    );
  });

  test("dos recetas correctas por separado se suman y bloquean", async () => {
    // El caso que de verdad mata: paracetamol de urgencias mas paracetamol de
    // planta. Ninguna de las dos se pasa; la suma si.
    const { db } = doseDb([
      {
        amount: 1000,
        atcCode: "N02BE01",
        genericName: "PARACETAMOL",
        id: "order-activo",
        perDay: 3,
        unit: "mg",
      },
    ]);
    const client = createMedicationOrdersClient(db);

    await expect(
      client.medicationOrders.create({
        ...paracetamolBase,
        doseAmount: 500,
        dosesPerDay: 3,
      })
    ).rejects.toThrow(MAX_DOSE_REJECTION);
  });

  test("sin posologia estructurada no se afirma nada", async () => {
    const { db, values } = doseDb();
    const client = createMedicationOrdersClient(db);

    await client.medicationOrders.create({ ...paracetamolBase });

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({ maxDoseCheckStatus: "unverifiable" })
    );
  });

  test("a un menor no se le aplica el techo de adulto", async () => {
    const nino = new Date();
    nino.setFullYear(nino.getFullYear() - 6);
    const { db, values } = doseDb([], [{ birthDate: nino }]);
    const client = createMedicationOrdersClient(db);

    // La misma pauta que a un adulto le bloquearia: aqui no se compara, porque
    // el techo de adulto no dice nada sobre un nino de seis anos.
    await client.medicationOrders.create({
      ...paracetamolBase,
      doseAmount: 1000,
      dosesPerDay: 5,
    });

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({ maxDoseCheckStatus: "unverifiable" })
    );
  });

  test("sin paciente en la base tampoco se afirma nada", async () => {
    const { db, values } = doseDb([], []);
    const client = createMedicationOrdersClient(db);

    await client.medicationOrders.create({
      ...paracetamolBase,
      doseAmount: 1000,
      dosesPerDay: 5,
    });

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({ maxDoseCheckStatus: "unverifiable" })
    );
  });

  test("lists medication orders with pagination", async () => {
    /*
      La consulta une con `patient` para que la fila diga a quien se receto.
      El simulacro distingue las dos consultas por su proyeccion: la de conteo
      pide `{ value }` y no une nada.
    */
    const offset = mock(async () => [
      {
        firstName: "Rosa",
        lastName1: "Quispe",
        lastName2: "Mamani",
        middleName: null,
        order: medicationOrderRecord,
      },
    ]);
    const limit = mock(() => ({ offset }));
    const orderBy = mock(() => ({ limit }));
    const where = mock(() => ({ orderBy }));
    const leftJoin = mock(() => ({ where }));
    const from = mock(() => ({ leftJoin }));

    const totalWhere = mock(async () => [{ value: 1 }]);
    const totalFrom = mock(() => ({ where: totalWhere }));

    const select = mock((projection?: Record<string, unknown>) => {
      if (projection && "value" in projection) {
        return { from: totalFrom };
      }
      return { from };
    });

    const db = {
      insert: mock(),
      select,
      update: mock(),
    };
    const client = createMedicationOrdersClient(db);

    const result = await client.medicationOrders.list({
      encounterId: "encounter-id",
      limit: 10,
      offset: 0,
    });

    expect(result).toEqual({
      items: [{ ...medicationOrderRecord, patientName: "Rosa Quispe Mamani" }],
      limit: 10,
      offset: 0,
      total: 1,
    });
  });

  test("creates a medication administration", async () => {
    const returning = mock(async () => [administrationRecord]);
    const values = mock(() => ({ returning }));
    const insert = mock(() => ({ values }));
    const db = {
      insert,
      select: mock(),
      update: mock(),
    };
    const client = createMedicationOrdersClient(db);

    const result = await client.medicationOrders.createAdministration({
      administeredAt: "2026-04-23T08:00:00.000Z",
      administeredBy: "nurse-id",
      doseAdministered: "1 tablet",
      medicationOrderId: "order-id",
      status: "completed",
    });

    expect(result).toEqual(administrationRecord);
  });

  test("lists administrations by order", async () => {
    const offset = mock(async () => [administrationRecord]);
    const limit = mock(() => ({ offset }));
    const orderBy = mock(() => ({ limit }));
    const where = mock(() => ({ orderBy }));
    const from = mock(() => ({ where }));

    const totalWhere = mock(async () => [{ value: 1 }]);
    const totalFrom = mock(() => ({ where: totalWhere }));

    const select = mock((projection?: unknown) => {
      if (projection) {
        return { from: totalFrom };
      }
      return { from };
    });

    const db = {
      insert: mock(),
      select,
      update: mock(),
    };
    const client = createMedicationOrdersClient(db);

    const result = await client.medicationOrders.listAdministrations({
      limit: 10,
      medicationOrderId: "order-id",
      offset: 0,
    });

    expect(result).toEqual({
      items: [administrationRecord],
      limit: 10,
      offset: 0,
      total: 1,
    });
  });
});
