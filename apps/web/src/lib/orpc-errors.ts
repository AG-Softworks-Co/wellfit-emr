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
