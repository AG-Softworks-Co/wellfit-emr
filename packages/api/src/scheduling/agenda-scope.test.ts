import { describe, expect, test } from "bun:test";

import {
  type AgendaActor,
  AgendaScopeError,
  resolveAgendaScope,
} from "./agenda-scope";

const MIA = "practitioner-mia";
const OTRA = "practitioner-otra";

function medica(overrides: Partial<AgendaActor> = {}): AgendaActor {
  return { canViewAnyAgenda: false, practitionerId: MIA, ...overrides };
}

function mostrador(): AgendaActor {
  return { canViewAnyAgenda: true, practitionerId: null };
}

describe("quien solo tiene agenda propia", () => {
  /** El defecto que este módulo cierra: omitir el filtro devolvía la sede entera. */
  test("no decir de quién ya no significa «toda la sede»", () => {
    expect(resolveAgendaScope(medica())).toEqual({
      kind: "own",
      practitionerId: MIA,
    });
  });

  test("pedir la suya devuelve la suya", () => {
    expect(resolveAgendaScope(medica(), MIA)).toEqual({
      kind: "own",
      practitionerId: MIA,
    });
  });

  /**
   * Se rechaza en vez de devolver vacío: una lista vacía se confunde con «ese
   * día no tenía pacientes», que también es información sobre otra persona.
   */
  test("pedir la de otra se rechaza, no se vacía", () => {
    expect(() => resolveAgendaScope(medica(), OTRA)).toThrow(AgendaScopeError);
    try {
      resolveAgendaScope(medica(), OTRA);
    } catch (error) {
      expect((error as AgendaScopeError).code).toBe("not_your_agenda");
    }
  });

  test("una cuenta sin profesional no tiene agenda propia que enseñar", () => {
    try {
      resolveAgendaScope(medica({ practitionerId: null }));
      throw new Error("debió rechazarse");
    } catch (error) {
      expect((error as AgendaScopeError).code).toBe("no_practitioner_link");
    }
  });
});

describe("quien puede ver cualquier agenda", () => {
  test("sin pedir profesional, sigue viendo la sede entera", () => {
    expect(resolveAgendaScope(mostrador())).toEqual({
      kind: "all",
      practitionerId: null,
    });
  });

  test("y puede filtrar por cualquiera", () => {
    expect(resolveAgendaScope(mostrador(), OTRA)).toEqual({
      kind: "requested",
      practitionerId: OTRA,
    });
  });

  /** Un jefe de servicio tiene ambas cosas: profesional propio y alcance amplio. */
  test("tener profesional propio no le encierra en su agenda", () => {
    const jefa: AgendaActor = {
      canViewAnyAgenda: true,
      practitionerId: MIA,
    };
    expect(resolveAgendaScope(jefa, OTRA)).toEqual({
      kind: "requested",
      practitionerId: OTRA,
    });
    expect(resolveAgendaScope(jefa)).toEqual({
      kind: "all",
      practitionerId: null,
    });
  });
});
