import { describe, expect, test } from "bun:test";

import {
  candidatesForSlot,
  entryMatchesSlot,
  localDateKey,
  type OpenSlot,
  summarizeWaitlist,
  type WaitlistEntry,
  waitedDays,
} from "./waitlist";

const NOW = new Date("2026-09-20T10:00:00-05:00");
const SEDE = "site-a";

function daysAgo(days: number): Date {
  return new Date(NOW.getTime() - days * 86_400_000);
}

function entry(overrides: Partial<WaitlistEntry> = {}): WaitlistEntry {
  return {
    earliestDate: null,
    id: "entry-1",
    latestDate: null,
    modality: "presencial",
    patientName: "Marta Quiroga",
    practitionerId: null,
    priority: "normal",
    requestedAt: daysAgo(10),
    siteId: SEDE,
    specialtyCode: "MEDGEN",
    ...overrides,
  };
}

function slot(overrides: Partial<OpenSlot> = {}): OpenSlot {
  return {
    modality: "presencial",
    practitionerId: "practitioner-1",
    siteId: SEDE,
    specialtyCode: "MEDGEN",
    startAt: new Date("2026-09-22T09:00:00-05:00"),
    ...overrides,
  };
}

describe("entryMatchesSlot", () => {
  test("encaja cuando todo coincide", () => {
    expect(entryMatchesSlot(entry(), slot())).toBe(true);
  });

  test("no cruza sedes", () => {
    expect(entryMatchesSlot(entry({ siteId: "site-b" }), slot())).toBe(false);
  });

  /** Lo que la entrada no especifica, no restringe. */
  test("sin profesional elegido acepta cualquiera", () => {
    expect(entryMatchesSlot(entry({ practitionerId: null }), slot())).toBe(
      true
    );
  });

  test("con profesional elegido solo acepta a ese", () => {
    expect(
      entryMatchesSlot(entry({ practitionerId: "practitioner-9" }), slot())
    ).toBe(false);
    expect(
      entryMatchesSlot(entry({ practitionerId: "practitioner-1" }), slot())
    ).toBe(true);
  });

  test("respeta la especialidad", () => {
    expect(entryMatchesSlot(entry({ specialtyCode: "PEDIAT" }), slot())).toBe(
      false
    );
  });

  test("no ofrece presencial a quien pidió teleconsulta", () => {
    expect(entryMatchesSlot(entry({ modality: "telemedicina" }), slot())).toBe(
      false
    );
  });

  test("un cupo sin modalidad conocida no descarta a nadie", () => {
    expect(
      entryMatchesSlot(
        entry({ modality: "telemedicina" }),
        slot({ modality: null })
      )
    ).toBe(true);
  });

  describe("ventana de fechas del paciente", () => {
    test("rechaza un cupo anterior a cuando puede venir", () => {
      expect(
        entryMatchesSlot(entry({ earliestDate: "2026-09-25" }), slot())
      ).toBe(false);
    });

    test("rechaza un cupo posterior a su límite", () => {
      expect(
        entryMatchesSlot(entry({ latestDate: "2026-09-21" }), slot())
      ).toBe(false);
    });

    test("acepta el cupo dentro de la ventana", () => {
      expect(
        entryMatchesSlot(
          entry({ earliestDate: "2026-09-21", latestDate: "2026-09-30" }),
          slot()
        )
      ).toBe(true);
    });

    test("los extremos de la ventana están incluidos", () => {
      expect(
        entryMatchesSlot(
          entry({ earliestDate: "2026-09-22", latestDate: "2026-09-22" }),
          slot()
        )
      ).toBe(true);
    });
  });
});

describe("candidatesForSlot", () => {
  test("descarta a quien no encaja", () => {
    const matches = candidatesForSlot(
      [entry({ id: "a" }), entry({ id: "b", siteId: "site-b" })],
      slot(),
      NOW
    );

    expect(matches).toHaveLength(1);
    expect(matches[0]?.entry.id).toBe("a");
  });

  /** Quien pidió antes, entra antes: es lo que hace la lista defendible. */
  test("ordena por antigüedad de la petición", () => {
    const matches = candidatesForSlot(
      [
        entry({ id: "reciente", requestedAt: daysAgo(2) }),
        entry({ id: "antiguo", requestedAt: daysAgo(40) }),
        entry({ id: "medio", requestedAt: daysAgo(15) }),
      ],
      slot(),
      NOW
    );

    expect(matches.map((m) => m.entry.id)).toEqual([
      "antiguo",
      "medio",
      "reciente",
    ]);
  });

  test("la prioridad clínica pasa por delante de la antigüedad", () => {
    const matches = candidatesForSlot(
      [
        entry({ id: "antiguo-normal", requestedAt: daysAgo(40) }),
        entry({
          id: "nuevo-prioritario",
          priority: "priority",
          requestedAt: daysAgo(1),
        }),
      ],
      slot(),
      NOW
    );

    expect(matches[0]?.entry.id).toBe("nuevo-prioritario");
  });

  test("entre prioritarios vuelve a mandar la antigüedad", () => {
    const matches = candidatesForSlot(
      [
        entry({ id: "p-nuevo", priority: "priority", requestedAt: daysAgo(1) }),
        entry({
          id: "p-viejo",
          priority: "priority",
          requestedAt: daysAgo(20),
        }),
      ],
      slot(),
      NOW
    );

    expect(matches.map((m) => m.entry.id)).toEqual(["p-viejo", "p-nuevo"]);
  });

  test("informa los días esperados", () => {
    const matches = candidatesForSlot(
      [entry({ requestedAt: daysAgo(12) })],
      slot(),
      NOW
    );
    expect(matches[0]?.waitedDays).toBe(12);
  });

  test("sin candidatos devuelve lista vacía", () => {
    expect(candidatesForSlot([], slot(), NOW)).toEqual([]);
  });
});

describe("summarizeWaitlist", () => {
  test("una cola vacía no inventa cifras", () => {
    expect(summarizeWaitlist([], NOW)).toEqual({
      averageWaitDays: 0,
      longestWaitDays: 0,
      priority: 0,
      total: 0,
    });
  });

  test("resume total, prioritarios y espera", () => {
    const stats = summarizeWaitlist(
      [
        entry({ requestedAt: daysAgo(10) }),
        entry({ requestedAt: daysAgo(20), priority: "priority" }),
        entry({ requestedAt: daysAgo(30) }),
      ],
      NOW
    );

    expect(stats.total).toBe(3);
    expect(stats.priority).toBe(1);
    expect(stats.longestWaitDays).toBe(30);
    expect(stats.averageWaitDays).toBe(20);
  });
});

describe("utilidades", () => {
  test("waitedDays nunca es negativo", () => {
    expect(waitedDays(new Date(NOW.getTime() + 86_400_000), NOW)).toBe(0);
  });

  test("localDateKey usa la fecha local, no UTC", () => {
    expect(localDateKey(new Date("2026-09-22T09:00:00-05:00"))).toBe(
      "2026-09-22"
    );
  });
});
