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
  dosageForm: "tablet",
  dose: "1",
  doseUnit: null,
  durationText: "7 days",
  encounterId: "encounter-id",
  frequencyText: "every 8 hours",
  genericName: "Paracetamol",
  id: "order-id",
  indications: null,
  patientId: "patient-id",
  prescriberId: "practitioner-id",
  quantityTotal: "21",
  routeCode: "oral",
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
function clinicalSelect(
  allergies: unknown[],
  activeMedications: unknown[] = []
) {
  const batches = [allergies, activeMedications];
  let call = 0;
  return mock(() => {
    const rows = batches[call] ?? [];
    call += 1;
    const where = mock(async () => rows);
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
      select: clinicalSelect([]),
      update: mock(),
    };
    const client = createMedicationOrdersClient(db);

    const result = await client.medicationOrders.create({
      concentration: "500 mg",
      dosageForm: "tablet",
      dose: "1",
      durationText: "7 days",
      encounterId: "encounter-id",
      frequencyText: "every 8 hours",
      genericName: "Paracetamol",
      patientId: "patient-id",
      prescriberId: "practitioner-id",
      quantityTotal: "21",
      routeCode: "oral",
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
        routeCode: "parenteral",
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
      routeCode: "parenteral",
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
        routeCode: "oral",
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
      routeCode: "oral",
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
      routeCode: "oral",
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
      select: clinicalSelect([penicillinAllergyRow]),
      update: mock(),
    };
    const client = createMedicationOrdersClient(db);

    await client.medicationOrders.create({
      concentration: "500 mg",
      dosageForm: "tablet",
      dose: "1",
      durationText: "7 days",
      encounterId: "encounter-id",
      frequencyText: "every 8 hours",
      genericName: "Medicamento escrito a mano",
      patientId: "patient-id",
      prescriberId: "practitioner-id",
      quantityTotal: "21",
      routeCode: "oral",
      signedAt: "2026-04-23T00:00:00.000Z",
    });

    // No se bloquea —no hay coincidencia que oponer— pero tampoco se afirma
    // que se comprobo: queda dicho que no se pudo.
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({ allergyCheckStatus: "unverifiable" })
    );
  });

  test("lists medication orders with pagination", async () => {
    const offset = mock(async () => [medicationOrderRecord]);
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

    const result = await client.medicationOrders.list({
      encounterId: "encounter-id",
      limit: 10,
      offset: 0,
    });

    expect(result).toEqual({
      items: [medicationOrderRecord],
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
