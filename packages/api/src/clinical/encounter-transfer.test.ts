import { describe, expect, test } from "bun:test";

import {
  type EncounterLocationPeriod,
  encounterClassLabel,
  isEncounterClass,
  planTransfer,
  stayMinutesByUnit,
  validateTransfer,
} from "./encounter-transfer";

const HOUR = 60 * 60 * 1000;

function periodo(
  serviceUnitId: string,
  startedAt: Date,
  locationId: string | null = null
): EncounterLocationPeriod {
  return { endedAt: null, locationId, serviceUnitId, startedAt };
}

describe("validación del traslado", () => {
  const ahora = new Date(Date.now() - HOUR);

  test("un traslado sobre un episodio abierto es válido", () => {
    expect(
      validateTransfer({
        current: periodo("urgencias", new Date(Date.now() - 3 * HOUR)),
        destinationOccupiedBy: null,
        encounterEndedAt: null,
        encounterId: "encuentro-1",
        encounterStatus: "in-progress",
        occurredAt: ahora,
        toLocationId: "cama-uci-3",
        toServiceUnitId: "uci",
      })
    ).toBeNull();
  });

  test("no se traslada un episodio cerrado, y lo explica", () => {
    const error = validateTransfer({
      current: periodo("urgencias", new Date(Date.now() - 3 * HOUR)),
      destinationOccupiedBy: null,
      encounterEndedAt: new Date(Date.now() - HOUR),
      encounterId: "encuentro-1",
      encounterStatus: "finished",
      occurredAt: ahora,
      toLocationId: null,
      toServiceUnitId: "uci",
    });
    // Un traslado no reabre: si el paciente vuelve, es otro episodio.
    expect(error?.code).toBe("ENCOUNTER_CLOSED");
    expect(error?.message).toContain("no reabre");
  });

  test("trasladar a la misma ubicación se rechaza", () => {
    const error = validateTransfer({
      current: periodo("uci", new Date(Date.now() - 2 * HOUR), "cama-3"),
      destinationOccupiedBy: null,
      encounterEndedAt: null,
      encounterId: "encuentro-1",
      encounterStatus: "in-progress",
      occurredAt: ahora,
      toLocationId: "cama-3",
      toServiceUnitId: "uci",
    });
    expect(error?.code).toBe("SAME_LOCATION");
  });

  test("cambiar de cama dentro del mismo servicio sí es un traslado", () => {
    expect(
      validateTransfer({
        current: periodo("uci", new Date(Date.now() - 2 * HOUR), "cama-3"),
        destinationOccupiedBy: null,
        encounterEndedAt: null,
        encounterId: "encuentro-1",
        encounterStatus: "in-progress",
        occurredAt: ahora,
        toLocationId: "cama-7",
        toServiceUnitId: "uci",
      })
    ).toBeNull();
  });

  test("no se registra un traslado anterior al tramo vigente", () => {
    const error = validateTransfer({
      current: periodo("urgencias", new Date(Date.now() - HOUR)),
      destinationOccupiedBy: null,
      encounterEndedAt: null,
      encounterId: "encuentro-1",
      encounterStatus: "in-progress",
      occurredAt: new Date(Date.now() - 5 * HOUR),
      toLocationId: null,
      toServiceUnitId: "uci",
    });
    // Aceptarlo dejaría dos tramos solapados y una línea de tiempo mentirosa.
    expect(error?.code).toBe("BEFORE_CURRENT_PERIOD");
  });

  test("no se registra un traslado en el futuro", () => {
    const error = validateTransfer({
      current: null,
      destinationOccupiedBy: null,
      encounterEndedAt: null,
      encounterId: "encuentro-1",
      encounterStatus: "in-progress",
      occurredAt: new Date(Date.now() + 2 * HOUR),
      toLocationId: null,
      toServiceUnitId: "uci",
    });
    expect(error?.code).toBe("FUTURE_TRANSFER");
  });

  test("una cama ocupada por otro paciente se rechaza", () => {
    /*
      R—02 no veia este caso: mira la linea de tiempo del episodio, no el
      recurso fisico. Los dos tramos pueden abrirse y cerrarse impecablemente
      mientras el censo cuenta una ocupacion que no existe — y el censo es el
      numero por el que se decide si cabe otro ingreso.
    */
    const error = validateTransfer({
      current: periodo("urgencias", new Date(Date.now() - 3 * HOUR), "cama-1"),
      destinationOccupiedBy: "otro-episodio",
      encounterEndedAt: null,
      encounterId: "encuentro-1",
      encounterStatus: "in-progress",
      occurredAt: ahora,
      toLocationId: "cama-7",
      toServiceUnitId: "uci",
    });
    expect(error?.code).toBe("BED_OCCUPIED");
    expect(error?.message).toContain("ocupada");
  });

  test("la cama que ya tiene el propio episodio no es un conflicto de ocupación", () => {
    // Reasignarle a alguien su propia cama lo resuelve `SAME_LOCATION`, que
    // explica lo que pasa; confundirlo con «ocupada por otro» daria un mensaje
    // que no significa nada para quien lo lee.
    const error = validateTransfer({
      current: periodo("uci", new Date(Date.now() - 3 * HOUR), "cama-7"),
      destinationOccupiedBy: "encuentro-1",
      encounterEndedAt: null,
      encounterId: "encuentro-1",
      encounterStatus: "in-progress",
      occurredAt: ahora,
      toLocationId: "cama-7",
      toServiceUnitId: "uci",
    });
    expect(error?.code).toBe("SAME_LOCATION");
  });

  test("un traslado sin cama no puede chocar con nadie", () => {
    expect(
      validateTransfer({
        current: periodo(
          "urgencias",
          new Date(Date.now() - 3 * HOUR),
          "cama-1"
        ),
        destinationOccupiedBy: null,
        encounterEndedAt: null,
        encounterId: "encuentro-1",
        encounterStatus: "in-progress",
        occurredAt: ahora,
        toLocationId: null,
        toServiceUnitId: "uci",
      })
    ).toBeNull();
  });

  test("el primer tramo del episodio no tiene tramo previo", () => {
    expect(
      validateTransfer({
        current: null,
        destinationOccupiedBy: null,
        encounterEndedAt: null,
        encounterId: "encuentro-1",
        encounterStatus: "in-progress",
        occurredAt: ahora,
        toLocationId: null,
        toServiceUnitId: "urgencias",
      })
    ).toBeNull();
  });
});

describe("plan del traslado", () => {
  const momento = new Date("2026-09-01T14:00:00");

  test("cierra el tramo anterior y abre el nuevo en el mismo instante", () => {
    const plan = planTransfer({
      current: periodo("urgencias", new Date("2026-09-01T09:00:00")),
      occurredAt: momento,
      toEncounterClass: "IMP",
      toLocationId: "cama-uci-3",
      toServiceUnitId: "uci",
    });

    // Sin hueco entre tramos: el paciente no deja de estar en algún sitio.
    expect(plan.closePeriod?.endedAt).toEqual(momento);
    expect(plan.openPeriod.startedAt).toEqual(momento);
    expect(plan.openPeriod.serviceUnitId).toBe("uci");
    expect(plan.openPeriod.locationId).toBe("cama-uci-3");
    expect(plan.nextEncounterClass).toBe("IMP");
  });

  test("el primer tramo no cierra nada", () => {
    const plan = planTransfer({
      current: null,
      occurredAt: momento,
      toLocationId: null,
      toServiceUnitId: "urgencias",
    });
    expect(plan.closePeriod).toBeNull();
  });

  test("un traslado sin cambio de clase no toca la clase del episodio", () => {
    const plan = planTransfer({
      current: periodo("uci", new Date("2026-09-01T09:00:00")),
      occurredAt: momento,
      toLocationId: "cama-7",
      toServiceUnitId: "uci",
    });
    expect(plan.nextEncounterClass).toBeNull();
  });

  test("una clase desconocida se ignora en vez de escribirse", () => {
    const plan = planTransfer({
      current: null,
      occurredAt: momento,
      toEncounterClass: "INVENTADA",
      toLocationId: null,
      toServiceUnitId: "uci",
    });
    expect(plan.nextEncounterClass).toBeNull();
  });
});

describe("estancia por servicio", () => {
  test("suma los minutos de cada tramo cerrado", () => {
    const inicio = new Date("2026-09-01T08:00:00");
    const totales = stayMinutesByUnit(
      [
        {
          endedAt: new Date("2026-09-01T11:00:00"),
          serviceUnitId: "urgencias",
        },
        { endedAt: new Date("2026-09-02T08:00:00"), serviceUnitId: "uci" },
      ],
      [inicio, new Date("2026-09-01T11:00:00")]
    );

    expect(totales.get("urgencias")).toBe(180);
    expect(totales.get("uci")).toBe(21 * 60);
  });

  test("el tramo abierto se mide hasta ahora", () => {
    const ahora = new Date("2026-09-01T12:00:00");
    const totales = stayMinutesByUnit(
      [{ endedAt: null, serviceUnitId: "uci" }],
      [new Date("2026-09-01T09:30:00")],
      ahora
    );
    expect(totales.get("uci")).toBe(150);
  });

  test("acumula cuando el paciente vuelve al mismo servicio", () => {
    const totales = stayMinutesByUnit(
      [
        { endedAt: new Date("2026-09-01T10:00:00"), serviceUnitId: "uci" },
        { endedAt: new Date("2026-09-01T12:00:00"), serviceUnitId: "hosp" },
        { endedAt: new Date("2026-09-01T13:00:00"), serviceUnitId: "uci" },
      ],
      [
        new Date("2026-09-01T09:00:00"),
        new Date("2026-09-01T10:00:00"),
        new Date("2026-09-01T12:00:00"),
      ]
    );
    expect(totales.get("uci")).toBe(120);
    expect(totales.get("hosp")).toBe(120);
  });
});

describe("clases de atención", () => {
  test("usa el vocabulario FHIR y lo traduce al usuario", () => {
    expect(isEncounterClass("IMP")).toBe(true);
    expect(isEncounterClass("HOSPITALIZACION")).toBe(false);
    expect(encounterClassLabel("IMP")).toBe("Hospitalización");
    expect(encounterClassLabel("EMER")).toBe("Emergencia");
  });
});
