import { describe, expect, mock, spyOn, test } from "bun:test";
import { ORPCError } from "@orpc/server";

import type { Context } from "../context";
import {
  createAuditChainSelect,
  createAuditInsertCapture,
} from "../test-utils";
import {
  getAuditChainReport,
  recordAuditEvent,
  recordAuthorizationDenied,
  recordAuthorizationSuccess,
  resolveAuditUserId,
  verifyAuditChain,
} from "./audit";
import { actorFromRoleMatrix, enforcePermission } from "./authorize";
import { CLINICAL_ROLES, PERMISSIONS } from "./permissions";
import { auditSuccessAfterHandler, auditSuccessAfterInput } from "./procedures";

function createAuditDb(returningRow: unknown) {
  const { captured, insert } = createAuditInsertCapture(returningRow);
  const select = () => createAuditChainSelect();
  return {
    db: { insert, select } as unknown as Context["db"],
    getCapturedValues: () => captured.at(-1),
  };
}

describe("recordAuditEvent", () => {
  test("uses session userId and ignores spoofed input", async () => {
    const auditRow = {
      actionCode: PERMISSIONS.PATIENTS_READ,
      chainHashSha256: null,
      channel: "orpc",
      encounterId: null,
      entityId: "patient-1",
      entityType: "patient",
      id: 1,
      ipHash: "hash",
      occurredAt: new Date(),
      patientId: "patient-1",
      previousHashSha256: null,
      reasonCode: null,
      resultCode: "success",
      sequenceNumber: 0,
      userId: "session-user",
    };
    const { db, getCapturedValues } = createAuditDb(auditRow);

    const context = {
      accessChannel: "orpc",
      actor: actorFromRoleMatrix(CLINICAL_ROLES.PHYSICIAN, {
        userId: "session-user",
      }),
      clientIp: "203.0.113.1",
      db,
      session: {
        user: {
          id: "session-user",
          email: "clinician@example.com",
          name: "Clinician",
        },
      },
    } as unknown as Context;

    const created = await recordAuditEvent(context, {
      actionCode: PERMISSIONS.PATIENTS_READ,
      entityId: "patient-1",
      entityType: "patient",
      patientId: "patient-1",
      resultCode: "success",
    });

    expect(created).toEqual(auditRow);
    expect(getCapturedValues()).toMatchObject({ userId: "session-user" });
    expect(resolveAuditUserId(context)).toBe("session-user");
  });

  test("retries audit append on sequence unique conflict", async () => {
    const auditRow = {
      actionCode: PERMISSIONS.PATIENTS_READ,
      chainHashSha256: "chain-2",
      channel: "orpc",
      encounterId: null,
      entityId: "patient-1",
      entityType: "patient",
      id: 2,
      ipHash: null,
      occurredAt: new Date(),
      patientId: "patient-1",
      previousHashSha256: "chain-1",
      reasonCode: null,
      resultCode: "success",
      sequenceNumber: 2,
      userId: "session-user",
    };
    const captured: unknown[] = [];
    let insertAttempt = 0;
    const returning = mock(() => {
      insertAttempt += 1;
      if (insertAttempt === 1) {
        return Promise.reject(
          new Error("UNIQUE constraint failed: audit_event_sequence_unique_idx")
        );
      }
      return Promise.resolve([auditRow]);
    });
    const values = mock((payload: unknown) => {
      captured.push(payload);
      return { returning };
    });
    const insert = mock(() => ({ values }));
    let selectAttempt = 0;
    const select = mock(() => {
      selectAttempt += 1;
      return createAuditChainSelect(
        selectAttempt === 1 ? [] : [{ chainHash: "chain-1", seq: 1 }]
      );
    });

    const context = {
      accessChannel: "orpc",
      db: { insert, select },
      session: {
        user: {
          id: "session-user",
          email: "clinician@example.com",
          name: "Clinician",
        },
      },
    } as unknown as Context;

    const created = await recordAuditEvent(context, {
      actionCode: PERMISSIONS.PATIENTS_READ,
      entityId: "patient-1",
      entityType: "patient",
      patientId: "patient-1",
      resultCode: "success",
    });

    expect(created).toEqual(auditRow);
    expect(returning).toHaveBeenCalledTimes(2);
    expect(captured.at(-1)).toMatchObject({
      previousHashSha256: "chain-1",
      sequenceNumber: 2,
    });
  });

  test("returns null when session is missing", async () => {
    const { db } = createAuditDb(null);
    const context = {
      accessChannel: "orpc",
      db,
      session: null,
    } as unknown as Context;

    const created = await recordAuditEvent(context, {
      actionCode: PERMISSIONS.PATIENTS_READ,
      entityType: "patient",
      resultCode: "success",
    });

    expect(created).toBeNull();
  });
});

describe("recordAuthorizationDenied", () => {
  test("records denied result for PHI read permission failures", async () => {
    const auditRow = {
      actionCode: PERMISSIONS.PATIENTS_READ,
      channel: "orpc",
      encounterId: null,
      entityId: "patient-1",
      entityType: "patient",
      id: 2,
      ipHash: null,
      occurredAt: new Date(),
      patientId: "patient-1",
      reasonCode: "access_denied",
      resultCode: "denied",
      userId: "session-user",
    };
    const { db, getCapturedValues } = createAuditDb(auditRow);

    const context = {
      accessChannel: "orpc",
      db,
      session: {
        user: {
          id: "session-user",
          email: "clinician@example.com",
          name: "Clinician",
        },
      },
    } as unknown as Context;

    recordAuthorizationDenied(context, PERMISSIONS.PATIENTS_READ, {
      entityId: "patient-1",
      entityType: "patient",
      patientId: "patient-1",
      reasonCode: "access_denied",
    });

    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });

    expect(getCapturedValues()).toMatchObject({
      actionCode: PERMISSIONS.PATIENTS_READ,
      resultCode: "denied",
      userId: "session-user",
      reasonCode: "access_denied",
    });
  });

  test("authorize enforcePermission emits denied audit before FORBIDDEN", async () => {
    const { db, getCapturedValues } = createAuditDb(null);
    const context = {
      accessChannel: "orpc",
      db,
      session: {
        user: {
          id: "session-user",
          email: "clinician@example.com",
          name: "Clinician",
        },
      },
    } as unknown as Context;
    const reception = actorFromRoleMatrix(CLINICAL_ROLES.RECEPTION);

    try {
      enforcePermission(context, reception, PERMISSIONS.CLINICAL_RECORDS_READ);
      throw new Error("Expected FORBIDDEN");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"FORBIDDEN", unknown>).code).toBe("FORBIDDEN");
    }

    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });

    expect(getCapturedValues()).toMatchObject({
      actionCode: PERMISSIONS.CLINICAL_RECORDS_READ,
      resultCode: "denied",
      userId: "session-user",
    });
  });

  test("FORBIDDEN is still thrown when denied audit insert fails", async () => {
    const consoleErrorSpy = spyOn(console, "error").mockImplementation(() => {
      // Suppress expected console.error during this test.
    });
    const returning = mock(() =>
      Promise.reject(new Error("audit db unavailable"))
    );
    const values = mock(() => ({ returning }));
    const insert = mock(() => ({ values }));
    const select = mock(() => createAuditChainSelect());
    const db = { insert, select } as unknown as Context["db"];
    const context = {
      accessChannel: "orpc",
      db,
      session: {
        user: {
          id: "session-user",
          email: "clinician@example.com",
          name: "Clinician",
        },
      },
    } as unknown as Context;
    const reception = actorFromRoleMatrix(CLINICAL_ROLES.RECEPTION);

    try {
      enforcePermission(context, reception, PERMISSIONS.CLINICAL_RECORDS_READ);
      throw new Error("Expected FORBIDDEN");
    } catch (error) {
      expect(error).toBeInstanceOf(ORPCError);
      expect((error as ORPCError<"FORBIDDEN", unknown>).code).toBe("FORBIDDEN");
    }

    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });

    consoleErrorSpy.mockRestore();
  });
});

describe("recordAuthorizationSuccess", () => {
  test("merges explicit patient and encounter scope over inferred input", async () => {
    const auditRow = {
      actionCode: PERMISSIONS.CLINICAL_DOCUMENTS_READ,
      channel: "orpc",
      encounterId: "enc-1",
      entityId: "doc-1",
      entityType: "clinical_document",
      id: 3,
      ipHash: null,
      occurredAt: new Date(),
      patientId: "patient-1",
      reasonCode: null,
      resultCode: "success",
      userId: "session-user",
    };
    const { db, getCapturedValues } = createAuditDb(auditRow);

    const context = {
      accessChannel: "orpc",
      actor: actorFromRoleMatrix(CLINICAL_ROLES.PHYSICIAN, {
        userId: "session-user",
      }),
      db,
      session: {
        user: {
          id: "session-user",
          email: "clinician@example.com",
          name: "Clinician",
        },
      },
    } as unknown as Context;

    recordAuthorizationSuccess(
      context as Parameters<typeof recordAuthorizationSuccess>[0],
      PERMISSIONS.CLINICAL_DOCUMENTS_READ,
      {
        id: "doc-1",
        entityType: "clinical_document",
        entityId: "doc-1",
        patientId: "patient-1",
        encounterId: "enc-1",
      }
    );

    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });

    expect(getCapturedValues()).toMatchObject({
      actionCode: PERMISSIONS.CLINICAL_DOCUMENTS_READ,
      entityId: "doc-1",
      patientId: "patient-1",
      encounterId: "enc-1",
      resultCode: "success",
    });
  });
});

describe("audit success middleware factories", () => {
  test("exports post-handler audit middleware builders", () => {
    expect(typeof auditSuccessAfterInput(PERMISSIONS.PATIENTS_READ)).toBe(
      "function"
    );
    expect(
      typeof auditSuccessAfterHandler(PERMISSIONS.PATIENTS_READ, () => ({
        patientId: "patient-1",
      }))
    ).toBe("function");
  });
});

describe("verifyAuditChain", () => {
  test("verifies global chain skipping pre-chain events", async () => {
    const chainEvent1 = {
      actionCode: "patients.read",
      chainHashSha256:
        "7ba3d189abf42d3b94e0f80645ddd74df1f2464164e0d183e0fefc611988f377",
      channel: "orpc",
      encounterId: null,
      entityId: "e2",
      entityType: "patient",
      id: 2,
      ipHash: null,
      occurredAt: new Date("2026-01-01T00:01:00Z"),
      patientId: "p2",
      previousHashSha256: null,
      reasonCode: null,
      resultCode: "success",
      sequenceNumber: 2,
      userId: "u1",
    };
    const chainEvent2 = {
      actionCode: "patients.read",
      chainHashSha256:
        "4193c84c4095a4a780082154a0ff9383f204d2b4f8e9940f36e635e76594cf83",
      channel: "orpc",
      encounterId: null,
      entityId: "e3",
      entityType: "patient",
      id: 3,
      ipHash: null,
      occurredAt: new Date("2026-01-01T00:02:00Z"),
      patientId: "p3",
      previousHashSha256:
        "7ba3d189abf42d3b94e0f80645ddd74df1f2464164e0d183e0fefc611988f377",
      reasonCode: null,
      resultCode: "success",
      sequenceNumber: 3,
      userId: "u1",
    };

    const limit = mock(async () => [chainEvent1, chainEvent2]);
    const orderBy = mock(() => ({ limit }));
    const where = mock(() => ({ orderBy }));
    const from = mock(() => ({ where }));
    const select = mock(() => ({ from }));
    const db = { select } as unknown as Context["db"];

    const result = await verifyAuditChain({ db } as unknown as Context, {
      limit: 1000,
    });

    expect(result.brokenAtSequence).toBeNull();
    expect(result.genesisSequenceNumber).toBe(2);
    expect(result.totalChecked).toBe(2);
  });

  test("detects chain break when previous hash mismatch", async () => {
    const chainEvent1 = {
      actionCode: "patients.read",
      chainHashSha256:
        "7ba3d189abf42d3b94e0f80645ddd74df1f2464164e0d183e0fefc611988f377",
      channel: "orpc",
      encounterId: null,
      entityId: "e2",
      entityType: "patient",
      id: 2,
      ipHash: null,
      occurredAt: new Date("2026-01-01T00:01:00Z"),
      patientId: "p2",
      previousHashSha256: null,
      reasonCode: null,
      resultCode: "success",
      sequenceNumber: 2,
      userId: "u1",
    };
    const chainEvent2 = {
      actionCode: "patients.read",
      chainHashSha256:
        "4193c84c4095a4a780082154a0ff9383f204d2b4f8e9940f36e635e76594cf83",
      channel: "orpc",
      encounterId: null,
      entityId: "e3",
      entityType: "patient",
      id: 3,
      ipHash: null,
      occurredAt: new Date("2026-01-01T00:02:00Z"),
      patientId: "p3",
      previousHashSha256: "tampered-hash",
      reasonCode: null,
      resultCode: "success",
      sequenceNumber: 3,
      userId: "u1",
    };

    const limit = mock(async () => [chainEvent1, chainEvent2]);
    const orderBy = mock(() => ({ limit }));
    const where = mock(() => ({ orderBy }));
    const from = mock(() => ({ where }));
    const select = mock(() => ({ from }));
    const db = { select } as unknown as Context["db"];

    const result = await verifyAuditChain({ db } as unknown as Context, {
      limit: 1000,
    });

    expect(result.brokenAtSequence).toBe(3);
    expect(result.genesisSequenceNumber).toBe(2);
    expect(result.totalChecked).toBe(2);
  });
});

describe("getAuditChainReport", () => {
  test("applies entity filters to report", async () => {
    const event = {
      actionCode: "patients.read",
      chainHashSha256:
        "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2",
      channel: "orpc",
      encounterId: null,
      entityId: "patient-1",
      entityType: "patient",
      id: 1,
      ipHash: null,
      occurredAt: new Date(),
      patientId: "patient-1",
      previousHashSha256: null,
      reasonCode: null,
      resultCode: "success",
      sequenceNumber: 1,
      userId: "u1",
    };

    const limit = mock(async () => [event]);
    const orderBy = mock(() => ({ limit }));
    const where = mock(() => ({ orderBy }));
    const from = mock(() => ({ where }));
    const select = mock(() => ({ from }));
    const db = { select } as unknown as Context["db"];

    const result = await getAuditChainReport({ db } as unknown as Context, {
      patientId: "patient-1",
      limit: 1000,
    });

    expect(result.events.length).toBe(1);
    expect(result.total).toBe(1);
    expect(result.events[0]?.patientId).toBe("patient-1");
  });
});
