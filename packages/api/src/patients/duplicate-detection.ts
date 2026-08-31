/**
 * Detección de pacientes duplicados. Lógica pura, probada sin base de datos
 * igual que `scheduling/slot-generation.ts`.
 */

export type MatchKind = "exact_document" | "possible" | "none";

export interface CandidatePatient {
  birthDate: Date;
  firstName: string;
  id: string;
  lastName1: string;
  lastName2: string | null;
  middleName: string | null;
  primaryDocumentNumber: string;
  primaryDocumentType: string;
}

export interface DuplicateQuery {
  birthDate: Date | null;
  firstName: string;
  lastName1: string;
  primaryDocumentNumber: string;
  primaryDocumentType: string;
}

/**
 * Normaliza para comparar: sin tildes, sin dobles espacios y en minúscula.
 * No se guarda así — solo se usa para el cotejo.
 */
export function normalizeForMatch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** El documento se compara sin puntos, guiones ni espacios. */
export function normalizeDocument(value: string): string {
  return value.replace(/[\s.\-_]/g, "").toUpperCase();
}

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/**
 * Clasifica una coincidencia:
 * - `exact_document`: mismo tipo y número de documento. Bloquea la creación —
 *   la tabla tiene índice único sobre ese par.
 * - `possible`: mismo nombre y apellido con la misma fecha de nacimiento, pero
 *   documento distinto. Requiere que alguien decida.
 */
export function classifyMatch(
  query: DuplicateQuery,
  candidate: CandidatePatient
): MatchKind {
  const sameDocument =
    normalizeDocument(query.primaryDocumentNumber) ===
      normalizeDocument(candidate.primaryDocumentNumber) &&
    query.primaryDocumentType === candidate.primaryDocumentType;

  if (sameDocument) {
    return "exact_document";
  }

  const sameName =
    normalizeForMatch(query.firstName) ===
      normalizeForMatch(candidate.firstName) &&
    normalizeForMatch(query.lastName1) ===
      normalizeForMatch(candidate.lastName1);

  if (
    sameName &&
    query.birthDate &&
    sameDay(query.birthDate, candidate.birthDate)
  ) {
    return "possible";
  }

  return "none";
}

export interface DuplicateMatch {
  candidate: CandidatePatient;
  kind: Exclude<MatchKind, "none">;
}

/** Evalúa todos los candidatos y deja primero las coincidencias exactas. */
export function findDuplicates(
  query: DuplicateQuery,
  candidates: readonly CandidatePatient[]
): DuplicateMatch[] {
  return candidates
    .map((candidate) => ({ candidate, kind: classifyMatch(query, candidate) }))
    .filter((match): match is DuplicateMatch => match.kind !== "none")
    .sort((a) => (a.kind === "exact_document" ? -1 : 1));
}

/** Enmascara el teléfono: solo los últimos cuatro dígitos son visibles. */
export function maskPhone(phone: string | null): string | null {
  if (!phone) {
    return null;
  }
  const digits = phone.replace(/\D/g, "");
  if (digits.length <= 4) {
    return phone;
  }
  return `••• ••• ${digits.slice(-4)}`;
}

/** Edad cumplida a la fecha indicada. */
export function ageAt(birthDate: Date, at: Date): number {
  let age = at.getFullYear() - birthDate.getFullYear();
  const monthDiff = at.getMonth() - birthDate.getMonth();
  if (
    monthDiff < 0 ||
    (monthDiff === 0 && at.getDate() < birthDate.getDate())
  ) {
    age--;
  }
  return age;
}

/**
 * Un paciente es menor de edad si aún no cumple 18. Se usa para exigir
 * responsable, como pide la normativa colombiana para menores.
 */
export function isMinor(birthDate: Date, at: Date = new Date()): boolean {
  return ageAt(birthDate, at) < 18;
}
