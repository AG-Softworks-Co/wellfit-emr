import { describe, expect, mock, spyOn, test } from "bun:test";
import { createRouterClient } from "@orpc/server";

import type { Context } from "../context";
import type { ActorAccessContext } from "../security/access-context";
import { actorFromRoleMatrix } from "../security/authorize";
import { CLINICAL_ROLES, PERMISSIONS } from "../security/permissions";
import * as availability from "../services/availability";
import { appRouter } from "./index";

interface DashboardClient {
  dashboard: {
    operationalSummary(input: unknown): Promise<{
      alerts: { id: string; severity: string }[] | null;
      clinicalTeam: { members: unknown[]; scheduled: number };
      compliance: unknown;
      generatedAt: Date;
      hourly: unknown[];
      metrics: {
        occupancy: {
          bookedSlots: number;
          freeSlots: number;
          pct: number;
          totalSlots: number;
        };
      } | null;
      patientFlow: unknown;
      services: { key: string; status: string }[];
      specialtyOccupancy: { specialtyName: string; pct: number }[];
      tasks: unknown;
      upcoming: { appointmentId: string; patientName: string }[] | null;
    }>;
  };
}

interface MockDb {
  select: ReturnType<typeof mock>;
}

const testOrganizationId = "test-organization-id";

const session = {
  user: {
    email: "supervisor@example.com",
    id: "staff-id",
    name: "Supervisor",
  },
};

function supervisorActorForTests() {
  return {
    ...actorFromRoleMatrix(CLINICAL_ROLES.SCHEDULING_SUPERVISOR, {
      siteId: null,
      userId: "staff-id",
    }),
    organizationId: testOrganizationId,
  };
}

function schedulingOnlyActorForTests() {
  // Defensa en profundidad: hoy ningún rol real tiene scheduling.read sin
  // patients.read, pero el endpoint debe gatear el PHI igualmente.
  const actor = supervisorActorForTests();
  return { ...actor, permissions: new Set([PERMISSIONS.SCHEDULING_READ]) };
}

function createSiteLookupSelect() {
  const limit = mock(async () => [{ organizationId: testOrganizationId }]);
  const where = mock(() => ({ limit }));
  return { from: mock(() => ({ where })) };
}

function isSiteLookupProjection(projection: unknown): boolean {
  return (
    typeof projection === "object" &&
    projection !== null &&
    "organizationId" in projection
  );
}

function createMockDb() {
  const appointmentRows = [
    {
      appointmentId: "apt-waiting",
      checkedInAt: new Date(Date.now() - 30 * 60_000),
      encounterId: null,
      firstName: "Ana",
      lastName1: "Pérez",
      lastName2: null,
      middleName: null,
      practitionerId: "prac-1",
      practitionerName: "Dra. Uno",
      scheduledAt: new Date(Date.now() + 60_000),
      serviceUnitId: "unit-1",
      serviceUnitName: "Consulta Externa",
      status: "checked-in",
    },
  ];
  const scheduleRows = [
    {
      practitionerId: "prac-1",
      specialtyCode: null,
      specialtyName: "Medicina General",
    },
  ];

  const select = mock((projection?: unknown) => {
    if (isSiteLookupProjection(projection)) {
      return createSiteLookupSelect();
    }
    if (
      typeof projection === "object" &&
      projection !== null &&
      "specialtyCode" in projection
    ) {
      const from = mock(() => ({
        where: mock(async () => scheduleRows),
      }));
      return { from };
    }
    if (
      typeof projection === "object" &&
      projection !== null &&
      "value" in projection
    ) {
      const from = mock(() => ({
        where: mock(async () => [{ value: 0 }]),
      }));
      return { from };
    }
    if (
      typeof projection === "object" &&
      projection !== null &&
      "isActive" in projection
    ) {
      // buildServices: `select(...).from(ripsReferenceTable)` sin where.
      return { from: mock(async () => []) };
    }
    if (
      typeof projection === "object" &&
      projection !== null &&
      "appointmentId" in projection
    ) {
      // Citas del día: select de filas completas con 3 leftJoin.
      const from = mock(() => {
        const where = mock(async () => appointmentRows);
        const leftJoin3 = mock(() => ({ where }));
        const leftJoin2 = mock(() => ({ leftJoin: leftJoin3 }));
        const leftJoin1 = mock(() => ({ leftJoin: leftJoin2 }));
        return { leftJoin: leftJoin1 };
      });
      return { from };
    }
    // Tablas restantes: vacías.
    return { from: mock(() => ({ where: mock(async () => []) })) };
  });

  return { select };
}

function createDashboardClient(
  db: MockDb,
  actor: ActorAccessContext
): DashboardClient {
  return createRouterClient(appRouter, {
    context: {
      auth: { api: {} },
      db,
      headers: new Headers(),
      session,
      actor,
    } as unknown as Context,
  }) as unknown as DashboardClient;
}

/** Cuatro cupos de 30' a partir de la próxima hora: 2 libres, 2 ocupados. */
function stubAvailability() {
  const base = new Date();
  base.setMinutes(0, 0, 0);
  base.setHours(base.getHours() + 1);
  const dayStart = new Date(base);
  dayStart.setHours(0, 0, 0, 0);
  const slots = [
    {
      available: true,
      practitionerId: "prac-1",
      startMinute: base.getHours() * 60,
    },
    {
      available: true,
      practitionerId: "prac-1",
      practitionerName: "Dra. Uno",
      specialtyName: "Medicina General",
      startMinute: (base.getHours() + 1) * 60,
    },
    {
      available: false,
      practitionerId: "prac-1",
      practitionerName: "Dra. Uno",
      specialtyName: "Medicina General",
      startMinute: (base.getHours() + 2) * 60,
    },
    {
      available: false,
      practitionerId: "prac-1",
      practitionerName: "Dra. Uno",
      specialtyName: "Medicina General",
      startMinute: (base.getHours() + 3) * 60,
    },
  ];
  return spyOn(availability, "computeAvailabilityForRange").mockResolvedValue({
    days: [
      {
        date: `${base.getFullYear()}-${String(base.getMonth() + 1).padStart(2, "0")}-${String(base.getDate()).padStart(2, "0")}`,
        slots: slots.map((slot) => ({
          available: slot.available,
          endMinute: slot.startMinute + 30,
          modality: "presencial",
          practitionerId: slot.practitionerId,
          practitionerName: slot.practitionerName ?? "Dra. Uno",
          serviceUnitId: null,
          specialtyName: slot.specialtyName ?? null,
          startMinute: slot.startMinute,
        })),
        weekday: base.getDay(),
      },
    ],
    durationMinutes: 30,
  });
}

describe("dashboardRouter", () => {
  test("operationalSummary deriva la ocupación del motor y gatea el PHI", async () => {
    const spy = stubAvailability();
    const db = createMockDb();
    const client = createRouterClient(appRouter, {
      context: {
        auth: { api: {} },
        db,
        headers: new Headers(),
        session,
        actor: supervisorActorForTests(),
      } as unknown as Context,
    }) as unknown as DashboardClient;

    try {
      const result = await client.dashboard.operationalSummary({
        date: new Date(),
        siteId: "site-id",
      });

      expect(result.generatedAt).toBeInstanceOf(Date);
      // Ocupación en unidades coherentes: booked y available del motor.
      expect(result.metrics?.occupancy).toEqual({
        bookedSlots: 2,
        freeSlots: 2,
        pct: 50,
        totalSlots: 4,
      });
      expect(result.specialtyOccupancy[0]?.specialtyName).toBe(
        "Medicina General"
      );
      // El paciente en sala hace 30' no supera el umbral, pero flujo sí.
      expect(result.patientFlow).toEqual({
        arrived: 1,
        completed: 0,
        inAttention: 0,
        inRoom: 1,
        scheduled: 1,
      });
      expect(result.upcoming?.[0]?.patientName).toBe("Ana Pérez");
      // Supervisor no tiene permisos documentales/RIPS: bloques en null.
      expect(result.tasks).toBeNull();
      expect(result.compliance).toBeNull();
      expect(result.services.map((service) => service.key)).toEqual([
        "api",
        "database",
        "rips",
        "fhir",
      ]);
    } finally {
      spy.mockRestore();
    }
  });

  test("oculta los bloques PHI sin patients.read", async () => {
    const spy = stubAvailability();
    const db = createMockDb();
    const client = createDashboardClient(db, schedulingOnlyActorForTests());

    try {
      const result = await client.dashboard.operationalSummary({
        date: new Date(),
        siteId: "site-id",
      });

      expect(result.metrics).toBeNull();
      expect(result.patientFlow).toBeNull();
      expect(result.upcoming).toBeNull();
      // Agregados sin PHI siguen disponibles.
      expect(result.hourly).toHaveLength(1);
      expect(result.clinicalTeam.scheduled).toBe(1);
    } finally {
      spy.mockRestore();
    }
  });
});
