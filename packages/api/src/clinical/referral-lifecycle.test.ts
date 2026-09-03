import { describe, expect, test } from "bun:test";

import {
  availableReferralActions,
  canTransitionReferral,
  isReferralOpen,
  isReferralPriority,
  isReferralStatus,
  referralPriorityLabel,
  referralStatusLabel,
  validateReferralRoute,
  validateReferralTransition,
} from "./referral-lifecycle";

describe("ciclo de vida de la referencia", () => {
  test("el camino feliz llega hasta la contrarreferencia", () => {
    expect(canTransitionReferral("enviada", "aceptada")).toBe(true);
    expect(canTransitionReferral("aceptada", "atendida")).toBe(true);
    expect(canTransitionReferral("atendida", "contrarreferida")).toBe(true);
  });

  test("no se puede atender lo que no se acepto", () => {
    // Saltarse la aceptacion dejaria al destino atendiendo pacientes que nunca
    // confirmo que podia recibir.
    expect(canTransitionReferral("enviada", "atendida")).toBe(false);
    expect(canTransitionReferral("enviada", "contrarreferida")).toBe(false);
  });

  test("rechazada, anulada y contrarreferida son terminales", () => {
    for (const status of ["rechazada", "anulada", "contrarreferida"] as const) {
      expect(availableReferralActions(status)).toEqual([]);
    }
  });

  test("una referencia rechazada no se reabre", () => {
    const error = validateReferralTransition({
      from: "rechazada",
      to: "aceptada",
    });
    // Reabrirla borraria quien rechazo y por que; se emite una nueva.
    expect(error?.code).toBe("TERMINAL_STATUS");
    expect(error?.message).toContain("Emita una nueva referencia");
  });

  test("repetir el estado actual se explica, no se acepta en silencio", () => {
    const error = validateReferralTransition({
      from: "aceptada",
      to: "aceptada",
    });
    expect(error?.code).toBe("SAME_STATUS");
  });

  test("una transicion imposible nombra ambos estados en español", () => {
    const error = validateReferralTransition({
      from: "aceptada",
      to: "rechazada",
    });
    expect(error?.code).toBe("INVALID_TRANSITION");
    expect(error?.message).toContain("aceptada");
    expect(error?.message).toContain("rechazada");
  });

  test("una transicion valida no devuelve error", () => {
    expect(
      validateReferralTransition({ from: "enviada", to: "aceptada" })
    ).toBeNull();
  });

  test("se puede anular mientras nadie la haya atendido", () => {
    expect(canTransitionReferral("enviada", "anulada")).toBe(true);
    expect(canTransitionReferral("aceptada", "anulada")).toBe(true);
    // Ya atendida, anular borraria que la atencion ocurrio.
    expect(canTransitionReferral("atendida", "anulada")).toBe(false);
  });
});

describe("referencia entre sedes", () => {
  test("referir a la propia sede se rechaza y se explica la alternativa", () => {
    const error = validateReferralRoute({
      destinationSiteId: "site-1",
      originSiteId: "site-1",
    });
    expect(error?.code).toBe("SAME_SITE");
    expect(error?.message).toContain("interconsulta");
  });

  test("entre sedes distintas es valida", () => {
    expect(
      validateReferralRoute({
        destinationSiteId: "site-2",
        originSiteId: "site-1",
      })
    ).toBeNull();
  });
});

describe("estados abiertos y etiquetas", () => {
  test("sigue abierta mientras alguien deba actuar", () => {
    expect(isReferralOpen("enviada")).toBe(true);
    expect(isReferralOpen("aceptada")).toBe(true);
    // Atendida sigue abierta: falta la contrarreferencia, que es lo que cierra
    // el circuito con quien refirio.
    expect(isReferralOpen("atendida")).toBe(true);
    expect(isReferralOpen("contrarreferida")).toBe(false);
    expect(isReferralOpen("rechazada")).toBe(false);
    expect(isReferralOpen("anulada")).toBe(false);
  });

  test("ningun codigo crudo llega al usuario", () => {
    expect(referralStatusLabel("contrarreferida")).toBe("Contrarreferida");
    expect(referralPriorityLabel("emergencia")).toBe("Emergencia");
  });

  test("los guardas de tipo rechazan valores ajenos", () => {
    expect(isReferralStatus("aceptada")).toBe(true);
    expect(isReferralStatus("pendiente")).toBe(false);
    expect(isReferralPriority("urgente")).toBe(true);
    expect(isReferralPriority("alta")).toBe(false);
  });
});
