import { describe, expect, test } from "bun:test";

import {
  ALL_PERMISSIONS,
  CLINICAL_ROLES,
  type ClinicalRole,
  type Permission,
  ROLE_PERMISSION_MATRIX,
} from "./permissions";

const ROLES = Object.values(CLINICAL_ROLES);

function rolesWithAll(required: readonly Permission[]): ClinicalRole[] {
  return ROLES.filter((role) =>
    required.every((permission) =>
      ROLE_PERMISSION_MATRIX[role].includes(permission)
    )
  );
}

/**
 * Procedimientos que exigen DOS permisos a la vez. Si los dos no coinciden en
 * ningun rol, la funcionalidad existe en el codigo pero no la puede ejecutar
 * nadie — que es justo lo que le pasaba al sobrecupo: pedia
 * `scheduling.manage` mas acceso de escritura al paciente, y esa combinacion
 * no la tenia ninguno de los nueve roles.
 *
 * La lista se mantiene a mano: al anadir un procedimiento que combine
 * permisos, se anade aqui y el test dice si queda alcanzable.
 */
const COMBINED_REQUIREMENTS: {
  procedure: string;
  required: readonly Permission[];
}[] = [
  {
    procedure: "scheduling.bookOverbooking",
    required: ["scheduling.overbook", "patients.write"],
  },
  {
    procedure: "scheduling.bookSlot",
    required: ["patients.write"],
  },
  {
    procedure: "scheduling.startEncounter",
    required: ["encounters.write"],
  },
  {
    procedure: "scheduling.createSchedule",
    required: ["scheduling.manage"],
  },
  {
    procedure: "clinicalDocuments.sign",
    required: ["clinical_documents.write", "clinical_documents.sign"],
  },
];

describe("alcanzabilidad de permisos", () => {
  test.each(COMBINED_REQUIREMENTS)("$procedure lo puede ejecutar algún rol", ({
    required,
  }) => {
    expect(rolesWithAll(required)).not.toHaveLength(0);
  });

  test("el sobrecupo lo puede hacer Admisión", () => {
    expect(rolesWithAll(["scheduling.overbook", "patients.write"])).toContain(
      CLINICAL_ROLES.RECEPTION
    );
  });

  /**
   * El Maestro de Agenda administra la estructura de la agenda, no pacientes.
   * Si algun dia recibe `patients.write`, es una decision que debe tomarse
   * a proposito y no colarse en un ajuste de la matriz.
   */
  test("el Maestro de Agenda sigue sin permisos sobre pacientes", () => {
    const perms = ROLE_PERMISSION_MATRIX[CLINICAL_ROLES.SCHEDULING_ADMIN];
    expect(perms).not.toContain("patients.read");
    expect(perms).not.toContain("patients.write");
  });

  test("todo permiso del catálogo lo tiene al menos un rol", () => {
    const huerfanos = ALL_PERMISSIONS.filter(
      (permission) => rolesWithAll([permission]).length === 0
    );
    expect(huerfanos).toEqual([]);
  });
});
