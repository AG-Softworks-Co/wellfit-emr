/**
 * Modelo del formulario de creación de paciente: forma, normalización y
 * validación. Vive aparte de los componentes para poder probarse y para que
 * las reglas coincidan con las del backend en un solo sitio.
 */

export interface PatientFormValues {
  address: string;
  affiliateType: string;
  birthDate: string;
  countryCode: string;
  coveragePlanCode: string;
  departmentCode: string;
  email: string;
  firstName: string;
  genderIdentity: string;
  guardianDocumentNumber: string;
  guardianDocumentType: string;
  guardianEmail: string;
  guardianName: string;
  guardianPhone: string;
  guardianRelationship: string;
  lastName1: string;
  lastName2: string;
  middleName: string;
  municipalityCode: string;
  neighborhood: string;
  payerId: string;
  phone: string;
  phoneCountry: string;
  policyNumber: string;
  preferredChannel: string;
  primaryDocumentNumber: string;
  primaryDocumentType: string;
  sexAtBirth: string;
  zoneCode: string;
}

/**
 * Pais por defecto de la institucion.
 *
 * Era Colombia (170) mientras el desplegable de departamentos ya mostraba los
 * veinticinco peruanos: el formulario nacia diciendo una cosa y ofreciendo otra.
 */
export const LOCAL_COUNTRY_CODE = "604";

export function emptyPatientForm(): PatientFormValues {
  return {
    primaryDocumentType: "CC",
    primaryDocumentNumber: "",
    firstName: "",
    middleName: "",
    lastName1: "",
    lastName2: "",
    birthDate: "",
    sexAtBirth: "",
    genderIdentity: "",
    // Peru. Era «+57» —Colombia— y no se quedaba en la vista previa: el
    // indicativo se concatena al telefono que se guarda, asi que cada paciente
    // creado sin tocar ese campo quedaba con un numero de otro pais.
    phoneCountry: "+51",
    phone: "",
    email: "",
    preferredChannel: "whatsapp",
    countryCode: LOCAL_COUNTRY_CODE,
    departmentCode: "",
    municipalityCode: "",
    zoneCode: "02",
    address: "",
    neighborhood: "",
    payerId: "",
    affiliateType: "",
    coveragePlanCode: "",
    policyNumber: "",
    guardianName: "",
    guardianRelationship: "",
    guardianDocumentType: "",
    guardianDocumentNumber: "",
    guardianPhone: "",
    guardianEmail: "",
  };
}

export const PREFERRED_CHANNELS = [
  { value: "whatsapp", label: "WhatsApp" },
  { value: "phone", label: "Llamada" },
  { value: "email", label: "Correo" },
] as const;

// ─── Normalización ──────────────────────────────────────────────────────────

const MULTIPLE_SPACES = /\s{2,}/g;
/** Letras (con tildes y ñ), espacios, apóstrofos y guiones. */
const INVALID_NAME_CHARS = /[^\p{L}\s'-]/gu;
const NON_DIGITS = /\D/g;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const INVALID_DOCUMENT_CHARS = /[^\dA-Za-z-]/g;
const BIRTH_DATE_PATTERN = /^(\d{2})\/(\d{2})\/(\d{4})$/;

/**
 * Limpia el nombre sin destruir lo que escribió el usuario: quita caracteres
 * inválidos y espacios repetidos, pero **conserva mayúsculas, tildes y
 * nombres compuestos**.
 */
export function normalizeName(value: string): string {
  return value.replace(INVALID_NAME_CHARS, "").replace(MULTIPLE_SPACES, " ");
}

/** Al salir del campo se recortan además los espacios de los extremos. */
export function finalizeName(value: string): string {
  return normalizeName(value).trim();
}

export function normalizeDocumentNumber(value: string): string {
  return value.replace(INVALID_DOCUMENT_CHARS, "").toUpperCase();
}

export function digitsOnly(value: string): string {
  return value.replace(NON_DIGITS, "");
}

// ─── Fecha de nacimiento ────────────────────────────────────────────────────

/**
 * Convierte `DD/MM/AAAA` a una fecha local. Devuelve `null` si el día no
 * existe en ese mes (protege del 31 de febrero y respeta los bisiestos).
 */
export function parseBirthDate(value: string): Date | null {
  const match = BIRTH_DATE_PATTERN.exec(value.trim());
  if (!match) {
    return null;
  }
  const [, dd, mm, yyyy] = match;
  const day = Number(dd);
  const month = Number(mm);
  const year = Number(yyyy);
  if (month < 1 || month > 12 || day < 1) {
    return null;
  }
  // Se construye en hora local al mediodía: así ningún desfase de zona
  // horaria mueve el día seleccionado.
  const date = new Date(year, month - 1, day, 12, 0, 0, 0);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  return date;
}

export function formatBirthDate(date: Date): string {
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${day}/${month}/${date.getFullYear()}`;
}

/** Máscara progresiva `DD/MM/AAAA` mientras se escribe. */
export function maskBirthDateInput(value: string): string {
  const digits = digitsOnly(value).slice(0, 8);
  if (digits.length <= 2) {
    return digits;
  }
  if (digits.length <= 4) {
    return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  }
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

export function ageFrom(birthDate: Date, at: Date = new Date()): number {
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

export function isMinor(birthDate: Date, at: Date = new Date()): boolean {
  return ageFrom(birthDate, at) < 18;
}

// ─── Validación ─────────────────────────────────────────────────────────────

export type FieldErrors = Partial<Record<keyof PatientFormValues, string>>;

const MAX_ADDRESS = 120;
const MIN_PHONE_DIGITS = 7;
const MAX_PHONE_DIGITS = 15;

function validateIdentity(values: PatientFormValues, errors: FieldErrors) {
  if (!values.primaryDocumentType) {
    errors.primaryDocumentType = "Seleccione el tipo de documento.";
  }
  const document = values.primaryDocumentNumber.trim();
  if (!document) {
    errors.primaryDocumentNumber = "Indique el número de documento.";
  } else if (document.length < 3) {
    errors.primaryDocumentNumber = "El número de documento es demasiado corto.";
  }
}

function validatePersonal(
  values: PatientFormValues,
  errors: FieldErrors,
  now: Date
) {
  if (!finalizeName(values.firstName)) {
    errors.firstName = "Indique el primer nombre.";
  }
  if (!finalizeName(values.lastName1)) {
    errors.lastName1 = "Indique el primer apellido.";
  }
  if (!values.sexAtBirth) {
    errors.sexAtBirth = "Seleccione el sexo asignado al nacer.";
  }

  const birthDate = parseBirthDate(values.birthDate);
  if (!values.birthDate.trim()) {
    errors.birthDate = "Indique la fecha de nacimiento.";
  } else if (!birthDate) {
    errors.birthDate = "La fecha no existe. Use el formato DD/MM/AAAA.";
  } else if (birthDate.getTime() > now.getTime()) {
    errors.birthDate = "La fecha de nacimiento no puede ser futura.";
  }
}

function validateContact(values: PatientFormValues, errors: FieldErrors) {
  const phoneDigits = digitsOnly(values.phone);
  if (!phoneDigits) {
    errors.phone = "Indique el teléfono móvil.";
  } else if (
    phoneDigits.length < MIN_PHONE_DIGITS ||
    phoneDigits.length > MAX_PHONE_DIGITS
  ) {
    errors.phone = "El teléfono no tiene un número de dígitos válido.";
  }

  const email = values.email.trim();
  if (email && !EMAIL_PATTERN.test(email)) {
    errors.email = "El correo electrónico no tiene un formato válido.";
  }
}

function validateResidence(values: PatientFormValues, errors: FieldErrors) {
  if (!values.countryCode) {
    errors.countryCode = "Seleccione el país.";
  }
  // La division politica solo se exige para el pais de la institucion.
  //
  // El distrito no se exige todavia: el catalogo UBIGEO tiene los departamentos
  // pero no las provincias ni los distritos, a la espera del padron oficial
  // (GAP-GEO-001). Exigir un campo que no tiene ni una opcion impedia registrar
  // pacientes por completo — el formulario no dejaba pasar de ahi.
  if (values.countryCode === LOCAL_COUNTRY_CODE && !values.departmentCode) {
    errors.departmentCode = "Seleccione el departamento.";
  }
  if (!values.zoneCode) {
    errors.zoneCode = "Seleccione la zona.";
  }

  const address = values.address.trim();
  if (!address) {
    errors.address = "Indique la dirección de residencia.";
  } else if (address.length > MAX_ADDRESS) {
    errors.address = `La dirección no puede superar ${MAX_ADDRESS} caracteres.`;
  }
}

/** Para menores de edad el responsable deja de ser opcional. */
function validateGuardian(
  values: PatientFormValues,
  errors: FieldErrors,
  now: Date
) {
  const birthDate = parseBirthDate(values.birthDate);
  if (!(birthDate && isMinor(birthDate, now))) {
    return;
  }
  if (!finalizeName(values.guardianName)) {
    errors.guardianName =
      "El paciente es menor de edad: indique el responsable.";
  }
  if (!values.guardianRelationship) {
    errors.guardianRelationship = "Indique el parentesco del responsable.";
  }
  if (!digitsOnly(values.guardianPhone)) {
    errors.guardianPhone = "Indique el teléfono del responsable.";
  }
}

/**
 * Valida el formulario completo. Devuelve los errores por campo; el orden de
 * `FIELD_ORDER` decide a cuál se lleva el foco.
 */
export function validatePatientForm(
  values: PatientFormValues,
  options: { now?: Date } = {}
): FieldErrors {
  const errors: FieldErrors = {};
  const now = options.now ?? new Date();

  validateIdentity(values, errors);
  validatePersonal(values, errors, now);
  validateContact(values, errors);
  validateResidence(values, errors);
  validateGuardian(values, errors, now);

  return errors;
}

/** Orden de foco: coincide con el orden visual del formulario. */
export const FIELD_ORDER: ReadonlyArray<keyof PatientFormValues> = [
  "primaryDocumentType",
  "primaryDocumentNumber",
  "firstName",
  "middleName",
  "lastName1",
  "lastName2",
  "birthDate",
  "sexAtBirth",
  "genderIdentity",
  "phone",
  "email",
  "countryCode",
  "departmentCode",
  "municipalityCode",
  "zoneCode",
  "address",
  "guardianName",
  "guardianRelationship",
  "guardianPhone",
];

export function firstInvalidField(
  errors: FieldErrors
): keyof PatientFormValues | null {
  return FIELD_ORDER.find((field) => errors[field]) ?? null;
}

export function hasErrors(errors: FieldErrors): boolean {
  return Object.keys(errors).length > 0;
}

export function initialsOf(firstName: string, lastName1: string): string {
  const a = firstName.trim().charAt(0);
  const b = lastName1.trim().charAt(0);
  return `${a}${b}`.toUpperCase() || "—";
}

export function fullNameOf(values: PatientFormValues): string {
  return [
    finalizeName(values.firstName),
    finalizeName(values.middleName),
    finalizeName(values.lastName1),
    finalizeName(values.lastName2),
  ]
    .filter(Boolean)
    .join(" ");
}
