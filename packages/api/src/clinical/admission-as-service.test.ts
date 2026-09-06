import { describe, expect, test } from "bun:test";

import {
  ENCOUNTER_CLASSES,
  type EncounterLocationPeriod,
  isEncounterClass,
  planTransfer,
  validateTransfer,
} from "./encounter-transfer";

/**
 * R—04 · La admisión es un servicio, no un tipo de episodio.
 *
 * Hospitalizar no crea un episodio de otra naturaleza: es mover al paciente a
 * otra unidad, con otro nivel de atención, **sobre el mismo episodio**. El
 * modelo lo sostiene porque el nivel (`encounterClass`) y el servicio
 * (`serviceUnitId`) son campos independientes.
 *
 * Hasta ahora la invariante funcionaba pero nada la fijaba: nadie impedía que
 * alguien introdujera una clase «admisión» u «hospitalización», y el día que
 * ocurriera volveríamos al modelo que se quiso dejar atrás — un episodio por
 * cada sitio donde estuvo el paciente, sin forma de reconstruir la atención.
 */

const AHORA = new Date("2026-09-05T12:00:00.000Z");

const enUrgencias: EncounterLocationPeriod = {
  endedAt: null,
  locationId: "sala-urg-01",
  serviceUnitId: "urgencias",
  startedAt: new Date("2026-09-05T08:00:00.000Z"),
};

describe("R—04 · admitir no crea un tipo de episodio nuevo", () => {
  test("las clases son niveles de atención, no destinos administrativos", () => {
    // Si apareciera aquí «ADMISION», «HOSPITALIZACION» o «ALTA», el nivel
    // habría dejado de describir cómo se atiende para describir dónde está el
    // paciente, que es lo que `serviceUnitId` ya dice.
    expect([...ENCOUNTER_CLASSES]).toEqual(["AMB", "EMER", "IMP", "OBSENC"]);
  });

  test("no admite una clase inventada para representar la admisión", () => {
    for (const inventada of [
      "ADMISION",
      "HOSPITALIZACION",
      "INGRESO",
      "ALTA",
      "TRASLADO",
    ]) {
      expect(isEncounterClass(inventada)).toBe(false);
    }
  });

  test("urgencias → hospitalización es un traslado válido sobre el mismo episodio", () => {
    expect(
      validateTransfer({
        current: enUrgencias,
        destinationOccupiedBy: null,
        encounterEndedAt: null,
        encounterId: "encuentro-1",
        encounterStatus: "in-progress",
        occurredAt: AHORA,
        toLocationId: "cama-uci-01",
        toServiceUnitId: "uci",
      })
    ).toBeNull();
  });

  test("el plan del traslado no tiene forma de cerrar el episodio", () => {
    // Más fuerte que comprobar que no lo cierra: el contrato no expone ningún
    // campo capaz de hacerlo. Para que un traslado cerrara un episodio habría
    // que cambiar el tipo, no solo la implementación.
    const plan = planTransfer({
      current: enUrgencias,
      occurredAt: AHORA,
      toEncounterClass: "IMP",
      toLocationId: "cama-uci-01",
      toServiceUnitId: "uci",
    });

    expect(Object.keys(plan).sort()).toEqual([
      "closePeriod",
      "nextEncounterClass",
      "openPeriod",
    ]);
    // Lo único que se cierra es el tramo de ubicación, nunca el episodio.
    expect(plan.closePeriod).toEqual({ endedAt: AHORA });
    expect(plan.nextEncounterClass).toBe("IMP");
    expect(plan.openPeriod.serviceUnitId).toBe("uci");
  });

  test("el nivel de atención y el servicio se mueven por separado", () => {
    // Cambiar de sala dentro de urgencias no cambia el nivel; subir a UCI sí.
    // Que sean dos campos es lo que permite ambas cosas sin inventar tipos.
    const mismoNivel = planTransfer({
      current: enUrgencias,
      occurredAt: AHORA,
      toEncounterClass: null,
      toLocationId: "sala-urg-02",
      toServiceUnitId: "urgencias",
    });

    expect(mismoNivel.nextEncounterClass).toBeNull();
    expect(mismoNivel.openPeriod.serviceUnitId).toBe("urgencias");
    expect(mismoNivel.openPeriod.locationId).toBe("sala-urg-02");
  });

  test("una clase inventada se ignora en vez de escribirse", () => {
    // El plan no propaga «ADMISION»: la clase queda como estaba. Si se colara,
    // el episodio pasaría a describir un trámite y no un nivel de atención.
    const plan = planTransfer({
      current: enUrgencias,
      occurredAt: AHORA,
      toEncounterClass: "ADMISION",
      toLocationId: "cama-uci-01",
      toServiceUnitId: "uci",
    });
    expect(plan.nextEncounterClass).toBeNull();
  });

  test("el primer tramo no cierra ninguno anterior", () => {
    // Un paciente que llega directo a hospitalización no tiene tramo previo.
    const plan = planTransfer({
      current: null,
      occurredAt: AHORA,
      toEncounterClass: "IMP",
      toLocationId: "cama-uci-01",
      toServiceUnitId: "uci",
    });
    expect(plan.closePeriod).toBeNull();
    expect(plan.openPeriod.startedAt).toEqual(AHORA);
  });
});
