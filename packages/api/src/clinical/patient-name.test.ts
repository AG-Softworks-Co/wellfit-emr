import { describe, expect, test } from "bun:test";

import { patientFullName } from "./patient-name";

describe("el nombre de un paciente", () => {
  test("las cuatro partes, en orden", () => {
    expect(
      patientFullName({
        firstName: "Rosa",
        lastName1: "Quispe",
        lastName2: "Mamani",
        middleName: "María",
      })
    ).toBe("Rosa María Quispe Mamani");
  });

  /** El segundo apellido falta cuando no se registró, no cuando no existe. */
  test("sin segundo apellido no deja un espacio colgando", () => {
    expect(
      patientFullName({
        firstName: "Rosa",
        lastName1: "Quispe",
        lastName2: null,
        middleName: null,
      })
    ).toBe("Rosa Quispe");
  });

  test("una parte vacía no cuenta como parte", () => {
    expect(
      patientFullName({
        firstName: "Rosa",
        lastName1: "Quispe",
        lastName2: "",
        middleName: "",
      })
    ).toBe("Rosa Quispe");
  });
});
