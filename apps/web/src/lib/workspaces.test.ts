import { describe, expect, test } from "bun:test";

import {
  hasDeclaredWorkspace,
  routeInWorkspace,
  WORKSPACES,
} from "./workspaces";

describe("el médico ve su oficio y no el del administrador", () => {
  const physician = ["physician"];

  test("ve lo suyo", () => {
    expect(routeInWorkspace("/mi-jornada", physician)).toBe(true);
    /* Su agenda en calendario: la misma pantalla, acotada por el servidor. */
    expect(routeInWorkspace("/appointments", physician)).toBe(true);
    expect(routeInWorkspace("/patients", physician)).toBe(true);
    expect(routeInWorkspace("/encounters", physician)).toBe(true);
  });

  /** Lo que hoy tiene en el menú y no debería: el motivo de todo esto. */
  test("no ve admisión, ni el calendario de todos, ni la administración", () => {
    expect(routeInWorkspace("/agenda/admision", physician)).toBe(false);
    expect(routeInWorkspace("/agenda/agendar", physician)).toBe(false);
    expect(routeInWorkspace("/agenda/maestro", physician)).toBe(false);
    expect(routeInWorkspace("/facilities/sites", physician)).toBe(false);
    expect(routeInWorkspace("/facilities/organizations", physician)).toBe(
      false
    );
    expect(routeInWorkspace("/catalogs", physician)).toBe(false);
    expect(routeInWorkspace("/desperdicio", physician)).toBe(false);
  });

  test("las rutas hijas heredan de su padre", () => {
    expect(routeInWorkspace("/patients/abc-123", physician)).toBe(true);
    expect(routeInWorkspace("/encounters/abc-123", physician)).toBe(true);
  });

  /** Una ruta que empieza igual no es una ruta hija. */
  test("no basta con que el texto empiece igual", () => {
    expect(routeInWorkspace("/patients-export", physician)).toBe(false);
  });
});

describe("cada oficio contesta su propia pregunta", () => {
  test("admisión gestiona citas, no historia clínica", () => {
    expect(routeInWorkspace("/agenda/admision", ["reception"])).toBe(true);
    expect(routeInWorkspace("/encounters", ["reception"])).toBe(false);
    expect(routeInWorkspace("/clinical-documents", ["reception"])).toBe(false);
  });

  test("el maestro de agenda administra oferta, no pacientes", () => {
    expect(routeInWorkspace("/agenda/maestro", ["scheduling_admin"])).toBe(
      true
    );
    expect(routeInWorkspace("/patients", ["scheduling_admin"])).toBe(false);
  });

  test("enfermería prepara, no prescribe", () => {
    expect(routeInWorkspace("/censo", ["nurse"])).toBe(true);
    expect(routeInWorkspace("/medication-orders", ["nurse"])).toBe(false);
  });

  /**
   * El desperdicio de medicamento era del menú de enfermería porque no había
   * nadie más a quien dárselo. Ahora lo hay.
   */
  test("farmacia dispensa y mide su desperdicio; enfermería ya no", () => {
    expect(routeInWorkspace("/desperdicio", ["pharmacy"])).toBe(true);
    expect(routeInWorkspace("/desperdicio", ["nurse"])).toBe(false);
  });

  test("farmacia ve la receta y el paciente, no la historia clínica", () => {
    expect(routeInWorkspace("/medication-orders", ["pharmacy"])).toBe(true);
    expect(routeInWorkspace("/patients", ["pharmacy"])).toBe(true);
    expect(routeInWorkspace("/clinical-documents", ["pharmacy"])).toBe(false);
    expect(routeInWorkspace("/appointments", ["pharmacy"])).toBe(false);
    expect(routeInWorkspace("/agenda/admision", ["pharmacy"])).toBe(false);
  });

  /**
   * «Atenciones» contesta «qué he atendido yo». Farmacia no atiende, así que
   * esa entrada la llevaría a una lista vacía — la versión silenciosa del
   * defecto de las seis pantallas que se abrían rotas.
   */
  test("y no «Atenciones», que para farmacia se abriría vacía", () => {
    expect(routeInWorkspace("/encounters", ["pharmacy"])).toBe(false);
  });
});

describe("cuando no hay que recortar", () => {
  /**
   * Para la auditoría la amplitud **es** el oficio: recortarle el menú sería
   * quitarle la herramienta.
   */
  test("un rol sin espacio declarado lo ve todo, y manda el permiso", () => {
    expect(routeInWorkspace("/facilities/sites", ["auditor"])).toBe(true);
    expect(routeInWorkspace("/agenda/maestro", ["support"])).toBe(true);
    expect(hasDeclaredWorkspace(["auditor"])).toBe(false);
  });

  test("sin ningún rol no se recorta nada: recortar no es negar", () => {
    expect(routeInWorkspace("/agenda/maestro", [])).toBe(true);
  });

  /** Médico y jefe de servicio necesita las dos cosas, no la intersección. */
  test("con varios roles se suma", () => {
    const both = ["physician", "reception"];
    expect(routeInWorkspace("/mi-jornada", both)).toBe(true);
    expect(routeInWorkspace("/agenda/admision", both)).toBe(true);
  });

  test("basta con que un rol no declare espacio para no recortar", () => {
    expect(
      routeInWorkspace("/facilities/sites", ["physician", "auditor"])
    ).toBe(true);
  });
});

describe("cada oficio tiene un inicio, y solo uno", () => {
  /**
   * El clínico no ve «Dashboard»: `/` le redirige a su jornada, así que
   * dejarlo daría dos entradas de menú al mismo sitio.
   */
  test("el clínico entra por su jornada, no por el panel", () => {
    expect(routeInWorkspace("/", ["physician"])).toBe(false);
    expect(routeInWorkspace("/", ["nurse"])).toBe(false);
  });

  test("quien coordina sí entra por el panel", () => {
    expect(routeInWorkspace("/", ["reception"])).toBe(true);
    expect(routeInWorkspace("/", ["scheduling_admin"])).toBe(true);
    expect(routeInWorkspace("/", ["billing"])).toBe(true);
  });

  test("la seguridad de la cuenta siempre se ve", () => {
    for (const code of Object.keys(WORKSPACES)) {
      expect(routeInWorkspace("/settings/security", [code])).toBe(true);
      expect(routeInWorkspace("/forbidden", [code])).toBe(true);
    }
  });
});
