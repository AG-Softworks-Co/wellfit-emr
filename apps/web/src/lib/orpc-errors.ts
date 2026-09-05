const ACCESS_DENIED_MESSAGE = "access denied.";

export function isAccessDeniedError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }

  const record = error as {
    code?: string;
    message?: string;
    data?: { code?: string; message?: string };
  };

  const code = record.code ?? record.data?.code;
  if (code === "FORBIDDEN") {
    return true;
  }

  const message = (record.message ?? record.data?.message ?? "").toLowerCase();
  return (
    message === ACCESS_DENIED_MESSAGE ||
    message.includes("access denied") ||
    message.includes("not allowed")
  );
}

export const ACCESS_DENIED_TOAST =
  "Acceso denegado. No tiene permisos para realizar esta acción.";

/** Comprobación clínica que frenó una prescripción. */
export type ClinicalCheck = "allergy" | "interaction" | "maxDose";

/**
 * Devuelve qué comprobación rechazó la prescripción, o `null` si el error es
 * de otra clase.
 *
 * Se distingue del resto de errores porque no se responde igual: los demás se
 * anuncian y se van, y este abre un campo para justificar. Un aviso que
 * desaparece solo no es una barrera.
 *
 * Cuál de las tres fue viene en `data.check`, puesto por el servidor. Deducirlo
 * del texto del mensaje ataría la pantalla a la redacción: cambiar una palabra
 * del aviso rompería el formulario en silencio.
 */
export function clinicalConflictOf(error: unknown): ClinicalCheck | null {
  if (!error || typeof error !== "object") {
    return null;
  }
  const record = error as {
    code?: string;
    data?: { check?: string; code?: string };
  };
  if ((record.code ?? record.data?.code) !== "CONFLICT") {
    return null;
  }
  const check = record.data?.check;
  if (check === "allergy" || check === "interaction" || check === "maxDose") {
    return check;
  }
  return null;
}
