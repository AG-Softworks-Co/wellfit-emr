import { describe, expect, test } from "bun:test";

import {
  type DischargeContext,
  type DischargeDestination,
  dischargeWarnings,
  planDischarge,
  stayDurationMinutes,
  validateDischarge,
} from "./discharge";

const HOUR = 60 * 60 * 1000;

const DESTINOS: DischargeDestination[] = [
  {
    active: true,
    code: "DOMICILIO",
    default_for_ambulatory: true,
    description: "",
    display_name: "Domicilio",
    is_death: false,
    requires_note: false,
    requires_referral: false,
  },
  {
    active: true,
    code: "REFERENCIA",
    default_for_ambulatory: false,
    description: "",
    display_name: "Referencia a otro establecimiento",
    is_death: false,
    requires_note: true,
    requires_referral: true,
  },
  {
    active: true,
    code: "FALLECIMIENTO",
    default_for_ambulatory: false,
    description: "",
    display_name: "Fallecimiento",
    is_death: true,
    requires_note: true,
    requires_referral: false,
  },
];

const contexto = (
  overrides: Partial<DischargeContext> = {}
): DischargeContext => ({
  encounterEndedAt: null,
  encounterStartedAt: new Date(Date.now() - 5 * HOUR),
  encounterStatus: "in-progress",
  openDispenses: 0,
  ...overrides,
});

describe("el alta cierra; el traslado no", () => {
  test("un alta a domicilio sobre un episodio abierto es válida", () => {
    expect(
      validateDischarge(
        {
          destinationCode: "DOMICILIO",
          hasOpenReferral: false,
          note: null,
          occurredAt: new Date(),
        },
        contexto(),
        DESTINOS
      )
    ).toBeNull();
  });

  test("no se da de alta un episodio ya cerrado", () => {
    const error = validateDischarge(
      {
        destinationCode: "DOMICILIO",
        hasOpenReferral: false,
        note: null,
        occurredAt: new Date(),
      },
      contexto({ encounterEndedAt: new Date(), encounterStatus: "finished" }),
      DESTINOS
    );
    expect(error?.code).toBe("ALREADY_DISCHARGED");
  });

  test("el plan siempre cierra el episodio", () => {
    // Es la diferencia con el traslado, que jamás lo cierra (R—02).
    const plan = planDischarge(
      {
        destinationCode: "DOMICILIO",
        hasOpenReferral: false,
        note: null,
        occurredAt: new Date(),
      },
      { hasBed: true, hasOpenLocation: true },
      DESTINOS
    );
    expect(plan.encounterStatus).toBe("finished");
    expect(plan.closesLocationPeriod).toBe(true);
    expect(plan.freesBed).toBe(true);
    expect(plan.summary).toContain("libera la cama");
  });
});

describe("exigencias por destino", () => {
  test("referir sin referencia registrada se rechaza y explica por qué", () => {
    const error = validateDischarge(
      {
        destinationCode: "REFERENCIA",
        hasOpenReferral: false,
        note: "Se deriva a cardiología",
        occurredAt: new Date(),
      },
      contexto(),
      DESTINOS
    );
    // Sin referencia el circuito queda abierto y la contrarreferencia no vuelve.
    expect(error?.code).toBe("REFERRAL_REQUIRED");
    expect(error?.message).toContain("contrarreferencia");
  });

  test("con la referencia registrada, procede", () => {
    expect(
      validateDischarge(
        {
          destinationCode: "REFERENCIA",
          hasOpenReferral: true,
          note: "Se deriva a cardiología",
          occurredAt: new Date(),
        },
        contexto(),
        DESTINOS
      )
    ).toBeNull();
  });

  test("fallecimiento exige nota", () => {
    const error = validateDischarge(
      {
        destinationCode: "FALLECIMIENTO",
        hasOpenReferral: false,
        note: "  ",
        occurredAt: new Date(),
      },
      contexto(),
      DESTINOS
    );
    expect(error?.code).toBe("NOTE_REQUIRED");
  });

  test("el plan marca el deceso para bloquear registro posterior", () => {
    const plan = planDischarge(
      {
        destinationCode: "FALLECIMIENTO",
        hasOpenReferral: false,
        note: "Paro cardiorrespiratorio a las 14:20",
        occurredAt: new Date(),
      },
      { hasBed: false, hasOpenLocation: false },
      DESTINOS
    );
    expect(plan.isDeath).toBe(true);
  });

  test("rechaza un destino que no está en el catálogo", () => {
    const error = validateDischarge(
      {
        destinationCode: "REAGENDAMIENTO",
        hasOpenReferral: false,
        note: null,
        occurredAt: new Date(),
      },
      contexto(),
      DESTINOS
    );
    expect(error?.code).toBe("UNKNOWN_DESTINATION");
  });
});

describe("coherencia temporal", () => {
  test("el alta no puede ser anterior al ingreso", () => {
    const error = validateDischarge(
      {
        destinationCode: "DOMICILIO",
        hasOpenReferral: false,
        note: null,
        occurredAt: new Date(Date.now() - 9 * HOUR),
      },
      contexto(),
      DESTINOS
    );
    expect(error?.code).toBe("BEFORE_ADMISSION");
  });

  test("el alta no se registra en el futuro", () => {
    const error = validateDischarge(
      {
        destinationCode: "DOMICILIO",
        hasOpenReferral: false,
        note: null,
        occurredAt: new Date(Date.now() + 2 * HOUR),
      },
      contexto(),
      DESTINOS
    );
    expect(error?.code).toBe("FUTURE_DISCHARGE");
  });

  test("la estancia se mide en minutos", () => {
    expect(
      stayDurationMinutes(
        new Date("2026-09-01T08:00:00"),
        new Date("2026-09-01T14:30:00")
      )
    ).toBe(390);
  });
});

describe("medicamento sin devolver advierte, no bloquea", () => {
  test("el alta procede aunque queden dispensaciones abiertas", () => {
    // Bloquear obligaría a devolver para poder dar de alta, que es la presión
    // que produce devoluciones administrativas (R—03).
    expect(
      validateDischarge(
        {
          destinationCode: "DOMICILIO",
          hasOpenReferral: false,
          note: null,
          occurredAt: new Date(),
        },
        contexto({ openDispenses: 3 }),
        DESTINOS
      )
    ).toBeNull();
  });

  test("pero lo advierte, con el número exacto", () => {
    const avisos = dischargeWarnings(contexto({ openDispenses: 3 }));
    expect(avisos[0]?.code).toBe("OPEN_DISPENSES");
    expect(avisos[0]?.message).toContain("3 dispensaciones");
  });

  test("una sola dispensación se redacta en singular", () => {
    expect(
      dischargeWarnings(contexto({ openDispenses: 1 }))[0]?.message
    ).toContain("Queda 1 dispensación");
  });

  test("sin dispensaciones abiertas no advierte nada", () => {
    expect(dischargeWarnings(contexto())).toEqual([]);
  });
});
