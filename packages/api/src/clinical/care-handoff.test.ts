import { describe, expect, test } from "bun:test";

import {
  assertAcceptable,
  assertDeliverable,
  HANDOFF_SECTIONS,
  HANDOFF_STALE_MINUTES,
  type HandoffContent,
  type HandoffDraft,
  missingSections,
  staleHandoffs,
} from "./care-handoff";

function content(overrides: Partial<HandoffContent> = {}): HandoffContent {
  return {
    assessment: "Consciente, orientada, TA 130/80, dolor 4/10 tras analgesia.",
    background:
      "Hipertensa en tratamiento con enalapril. Alérgica a penicilina.",
    recommendation: "Pendiente control de troponinas a las 6 horas.",
    situation: "Ingresa por dolor torácico de dos horas de evolución.",
    ...overrides,
  };
}

function draft(overrides: Partial<HandoffDraft> = {}): HandoffDraft {
  return {
    content: content(),
    fromPractitionerId: "dr-urgencias",
    fromServiceUnitId: "urgencias",
    toServiceUnitId: "medicina-interna",
    ...overrides,
  };
}

describe("las cuatro partes", () => {
  test("son SBAR, en el orden en que se cuentan", () => {
    expect(HANDOFF_SECTIONS).toEqual([
      "situation",
      "background",
      "assessment",
      "recommendation",
    ]);
  });

  test("un traspaso completo no tiene partes vacías", () => {
    expect(missingSections(content())).toEqual([]);
  });

  test("una parte vacía se señala", () => {
    expect(missingSections(content({ assessment: "" }))).toEqual([
      "assessment",
    ]);
  });

  /**
   * Un traspaso que dice «ok» en las cuatro partes es peor que no tenerlo:
   * aparenta que la información viajó cuando no lo hizo.
   */
  test("un texto demasiado corto no cuenta como contenido", () => {
    expect(missingSections(content({ situation: "dolor" }))).toEqual([
      "situation",
    ]);
  });

  test.each([
    ["Sin novedad"],
    ["sin novedades."],
    ["Nada que reportar"],
    ["No aplica"],
    ["Ninguna"],
  ])("el relleno «%s» tampoco", (filler) => {
    expect(missingSections(content({ background: filler }))).toEqual([
      "background",
    ]);
  });
});

describe("entregar", () => {
  test("un traspaso completo se entrega", () => {
    expect(() => assertDeliverable(draft())).not.toThrow();
  });

  test("sin autor no hay responsabilidad que traspasar", () => {
    expect(() =>
      assertDeliverable(draft({ fromPractitionerId: null }))
    ).toThrow("profesional que entrega");
  });

  test("del mismo servicio a sí mismo no es un traspaso", () => {
    expect(() =>
      assertDeliverable(
        draft({ fromServiceUnitId: "urgencias", toServiceUnitId: "urgencias" })
      )
    ).toThrow("mismo servicio");
  });

  test("faltando situación se rechaza, y se dice cuál falta", () => {
    expect(() =>
      assertDeliverable(draft({ content: content({ situation: "" }) }))
    ).toThrow("Situación");
  });

  test("faltando varias, se nombran todas", () => {
    try {
      assertDeliverable(
        draft({ content: content({ assessment: "", background: "" }) })
      );
      throw new Error("debería haber fallado");
    } catch (error) {
      expect((error as Error).message).toContain("Antecedentes");
      expect((error as Error).message).toContain("Evaluación");
    }
  });

  /**
   * «Nada pendiente» es una recomendación legítima: hay traspasos en los que
   * no queda nada por hacer, y exigir texto ahí solo produce relleno.
   */
  test("una recomendación vacía no bloquea el traspaso", () => {
    expect(() =>
      assertDeliverable(draft({ content: content({ recommendation: "" }) }))
    ).not.toThrow();
  });
});

describe("aceptar", () => {
  const pending = {
    acceptedBy: null,
    fromPractitionerId: "dr-urgencias",
    status: "pending",
  };

  test("otro profesional lo acepta", () => {
    expect(() => assertAcceptable(pending, "dra-planta")).not.toThrow();
  });

  /** Aceptarse a uno mismo no traspasa nada: solo registra dos pulsaciones. */
  test("quien entrega no puede aceptar su propio traspaso", () => {
    expect(() => assertAcceptable(pending, "dr-urgencias")).toThrow(
      "no puede aceptar su propio traspaso"
    );
  });

  test("aceptar dos veces se rechaza", () => {
    expect(() =>
      assertAcceptable({ ...pending, status: "accepted" }, "dra-planta")
    ).toThrow("ya fue aceptado");
  });

  test("un traspaso anulado no se acepta", () => {
    expect(() =>
      assertAcceptable({ ...pending, status: "voided" }, "dra-planta")
    ).toThrow("anulado");
  });

  test("un estado desconocido no pasa por descuido", () => {
    expect(() =>
      assertAcceptable({ ...pending, status: "lo-que-sea" }, "dra-planta")
    ).toThrow("desconocido");
  });
});

describe("traspasos que nadie lee", () => {
  const now = new Date(2026, 8, 8, 12, 0, 0).getTime();
  const minutesAgo = (minutes: number) => ({
    deliveredAt: new Date(now - minutes * 60_000),
    id: `h-${minutes}`,
  });

  test("uno recién entregado no está vencido", () => {
    expect(staleHandoffs([minutesAgo(5)], now)).toEqual([]);
  });

  test("pasada la media hora sí", () => {
    expect(
      staleHandoffs([minutesAgo(HANDOFF_STALE_MINUTES)], now)
    ).toHaveLength(1);
  });

  test("solo se devuelven los vencidos", () => {
    const stale = staleHandoffs(
      [minutesAgo(5), minutesAgo(45), minutesAgo(120)],
      now
    );
    expect(stale.map((item) => item.id)).toEqual(["h-45", "h-120"]);
  });

  test("sin pendientes no hay vencidos", () => {
    expect(staleHandoffs([], now)).toEqual([]);
  });
});
