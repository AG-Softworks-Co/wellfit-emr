import { describe, expect, test } from "bun:test";

import { buildClinicalRecordIndex } from "./clinical-record-index";

const patientRecord = {
  birthDate: new Date("1990-01-01"),
  countryCode: "170",
  createdAt: new Date("2026-01-01"),
  deceasedAt: null,
  firstName: "Juan",
  genderIdentity: null,
  id: "patient-id",
  lastName1: "Pérez",
  lastName2: "García",
  middleName: null,
  municipalityCode: "11001",
  primaryDocumentNumber: "123456789",
  primaryDocumentType: "CC",
  sexAtBirth: "male",
  updatedAt: new Date("2026-01-01"),
  zoneCode: null,
};

describe("buildClinicalRecordIndex", () => {
  test("returns empty index for patient with no data", async () => {
    const { mock } = require("bun:test");
    const limit = mock(async () => [patientRecord]);
    const patientWhere = mock(() => ({ limit }));
    const patientFrom = mock(() => ({ where: patientWhere }));

    const emptyWhere = mock(async () => []);
    const emptyFrom = mock(() => ({ where: emptyWhere }));

    const emptyInnerJoin = mock(() => ({ where: emptyWhere }));
    const emptyFromWithJoin = mock(() => ({
      innerJoin: emptyInnerJoin,
      where: emptyWhere,
    }));

    let selectCallCount = 0;
    const select = mock((projection?: unknown) => {
      selectCallCount++;
      if (selectCallCount === 1) {
        return { from: patientFrom };
      }
      if (projection) {
        return { from: emptyFromWithJoin };
      }
      return { from: emptyFrom };
    });

    const db = {
      select,
      from: mock(),
      where: mock(),
      limit: mock(),
      innerJoin: mock(),
      insert: mock(),
      update: mock(),
      delete: mock(),
      transaction: mock(),
    };

    const result = await buildClinicalRecordIndex({
      db: db as unknown as import("../context").Db,
      patientId: "patient-id",
    });

    expect(result.patient).toEqual(patientRecord);
    expect(result.totalCount).toBe(0);
    expect(result.entries).toEqual([]);
  });
});
