/**
 * El nombre de un paciente, compuesto de sus cuatro partes.
 *
 * Vivia dentro de `routers/scheduling.ts`, donde nadie mas podia usarlo: la
 * segunda pantalla que necesito enseñar un nombre iba a escribir su propia
 * version, y dos formas de componer un nombre acaban discrepando —una omite el
 * segundo apellido, otra deja un espacio doble cuando falta el segundo nombre—.
 *
 * En Peru el nombre lleva **dos apellidos**, y ninguno de los dos es opcional
 * por costumbre: el segundo falta cuando no se registro, no cuando no existe.
 * Por eso se filtran las partes vacias en vez de asumir un formato fijo.
 */
export interface PatientNameParts {
  firstName: string;
  lastName1: string;
  lastName2: string | null;
  middleName: string | null;
}

export function patientFullName(row: PatientNameParts): string {
  return [row.firstName, row.middleName, row.lastName1, row.lastName2]
    .filter((part) => part && part.length > 0)
    .join(" ");
}
