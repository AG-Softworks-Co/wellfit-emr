import { describe, expect, test } from "bun:test";

import {
  appointmentNoteWarning,
  detectClinicalContent,
} from "./appointment-boundary";

describe("R—01 · lo clínico no va en la nota de la cita", () => {
  test("detecta un código CIE-10", () => {
    const señales = detectClinicalContent("Dx E11.9, traer exámenes");
    expect(señales[0]?.code).toBe("DIAGNOSIS_CODE");
    expect(señales[0]?.match).toBe("E11.9");
  });

  test("detecta signos vitales", () => {
    expect(
      detectClinicalContent("Llega con PA 150/95, se ve mal")[0]?.code
    ).toBe("VITAL_SIGNS");
    expect(detectClinicalContent("SatO2 88%")[0]?.code).toBe("VITAL_SIGNS");
  });

  test("detecta una dosis con frecuencia", () => {
    expect(
      detectClinicalContent("Se le indicó metformina 500 mg c/8h")[0]?.code
    ).toBe("MEDICATION_DOSE");
  });

  test("detecta un resultado de laboratorio", () => {
    expect(detectClinicalContent("HbA1c 8.2 del mes pasado")[0]?.code).toBe(
      "LAB_RESULT"
    );
  });

  test("una nota con varios tipos los reporta todos", () => {
    const señales = detectClinicalContent(
      "Dx J45, PA 150/95, salbutamol 2 mg cada 8 horas"
    );
    expect(señales.map((s) => s.code).sort()).toEqual([
      "DIAGNOSIS_CODE",
      "MEDICATION_DOSE",
      "VITAL_SIGNS",
    ]);
  });

  test("repetir el mismo tipo no multiplica el aviso", () => {
    // Cuatro veces «parece un diagnóstico» no añade información: es ruido.
    const señales = detectClinicalContent("Dx E11.9, J45, I10X y N18.3");
    expect(señales).toHaveLength(1);
  });
});

describe("no marca como clínico lo que es administrativo", () => {
  test("una nota de agenda corriente pasa limpia", () => {
    for (const nota of [
      "Paciente pide cita en la tarde",
      "Viene con acompañante, requiere silla de ruedas",
      "Confirmar por teléfono el día anterior",
      "Reagendada a solicitud del paciente",
      "Trae orden de su EPS",
    ]) {
      expect(detectClinicalContent(nota)).toEqual([]);
    }
  });

  test("una hora o una fecha no se confunden con presión arterial", () => {
    expect(detectClinicalContent("Cita 10/15 del consultorio 3")).toEqual([]);
  });

  test("un número de documento no se confunde con un código", () => {
    expect(detectClinicalContent("DNI 70000001, verificar SIS")).toEqual([]);
  });

  test("una cantidad sin frecuencia ni vía no es una dosis", () => {
    // «Trae 30 ml de muestra» es logística, no prescripción.
    expect(detectClinicalContent("Trae 30 ml de muestra")).toEqual([]);
  });

  test("texto vacío o ausente no genera señales", () => {
    expect(detectClinicalContent(null)).toEqual([]);
    expect(detectClinicalContent("   ")).toEqual([]);
  });
});

describe("el aviso dice dónde va el dato", () => {
  test("nombra la pestaña de destino", () => {
    // Un aviso que solo prohíbe se ignora; el que indica destino se atiende.
    const aviso = appointmentNoteWarning("Dx E11.9");
    expect(aviso?.message).toContain("Diagnósticos");
    expect(aviso?.message).toContain("E11.9");
  });

  test("explica por qué la nota no sirve como registro clínico", () => {
    const aviso = appointmentNoteWarning("PA 150/95");
    expect(aviso?.message).toContain("no se versiona");
  });

  test("una nota limpia no genera aviso", () => {
    expect(appointmentNoteWarning("Paciente confirma asistencia")).toBeNull();
  });
});
