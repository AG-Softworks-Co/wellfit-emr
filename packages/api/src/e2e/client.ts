/**
 * Arnés de recorridos E2E contra la pila local levantada.
 *
 * Las pruebas de `bun test` cubren la lógica y los manejadores, pero todas
 * sustituyen algo: la base, la sesión o el transporte. Este arnés no sustituye
 * nada — inicia sesión de verdad, habla HTTP de verdad contra `:3004` y escribe
 * en `local.db`—, que es la única forma de comprobar que una regla clínica
 * llega hasta donde se prescribe y no se queda en la capa que la declara.
 *
 * Por eso **no** vive en `bun test`: necesita la pila corriendo. Se ejecuta a
 * mano, con `bun run e2e` desde `packages/api`.
 */

const API = process.env.E2E_API_URL ?? "http://localhost:3004";

/** Contraseña de los usuarios sintéticos del seed. Solo local. */
const SEED_PASSWORD = "IbtHis2026!";

export class RpcError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "RpcError";
  }
}

export interface Session {
  rpc<T>(path: string, input?: unknown): Promise<T>;
}

/**
 * Inicia sesión como uno de los usuarios sintéticos.
 *
 * El correo se pasa entero y no solo el rol para que el recorrido diga con qué
 * permisos se está probando: una regla que solo se sostiene ante un médico no
 * es la misma que una que se sostiene ante cualquiera.
 */
export async function signIn(email: string): Promise<Session> {
  const response = await fetch(`${API}/api/auth/sign-in/email`, {
    body: JSON.stringify({ email, password: SEED_PASSWORD }),
    headers: { "Content-Type": "application/json" },
    method: "POST",
  });

  const cookie = (response.headers.getSetCookie?.() ?? []).join("; ");
  if (!(response.ok && cookie)) {
    throw new Error(
      `No se pudo iniciar sesión como ${email} (${response.status}). ¿Está la pila levantada y sembrada?`
    );
  }

  return {
    async rpc<T>(path: string, input: unknown = {}): Promise<T> {
      const result = await fetch(`${API}/rpc/${path}`, {
        body: JSON.stringify({ json: input }),
        headers: { "Content-Type": "application/json", cookie },
        method: "POST",
      });
      const body = (await result.json()) as {
        json?: { code?: string; defined?: boolean; message?: string };
      };

      /*
        oRPC devuelve 200 con un cuerpo de error en algunos casos, asi que no
        basta con mirar el estado HTTP. Pero el marcador es `defined`, no
        `code`: mirar `code` daba por fallida cualquier respuesta que tuviera un
        campo llamado asi, y un diagnostico lo tiene —es el CIE-10—. El
        recorrido moria diciendo «no pudo completarse: OK» sobre una llamada que
        habia funcionado.
      */
      const isError =
        result.status >= 400 ||
        // `typeof` antes del `in`: hay procedimientos que devuelven un booleano
        // —`patients/delete` responde `true`— y `in` sobre un primitivo lanza.
        (typeof body.json === "object" &&
          body.json !== null &&
          "defined" in body.json);

      if (isError) {
        throw new RpcError(
          body.json?.code ?? String(result.status),
          body.json?.message ?? result.statusText
        );
      }
      return body.json as T;
    },
  };
}

export interface Check {
  detail?: string;
  ok: boolean;
  title: string;
}

/** Acumula el resultado de un recorrido y decide el código de salida. */
export class Scenario {
  private readonly checks: Check[] = [];

  readonly name: string;

  constructor(name: string) {
    this.name = name;
  }

  record(title: string, ok: boolean, detail?: string): void {
    this.checks.push({ detail, ok, title });
    const mark = ok ? "  ok  " : " FALLA";
    console.log(`${mark}  ${title}`);
    if (detail) {
      console.log(`        ${detail}`);
    }
  }

  /**
   * Comprueba que la llamada se rechaza, con qué código y —cuando importa— por
   * qué motivo.
   *
   * `because` no es adorno. Sin él, una llamada mal construida se rechazaba por
   * el esquema («Input validation failed») y la comprobación pasaba en verde sin
   * haber llegado nunca a la regla que decía probar: sobrevive al día que la
   * regla desaparezca, que es lo peor que puede hacer una prueba. Pásalo siempre
   * que el rechazo tenga un motivo concreto que defender.
   */
  async expectRejected(
    title: string,
    expectedCode: string,
    call: () => Promise<unknown>,
    because?: string | RegExp
  ): Promise<void> {
    try {
      await call();
      this.record(title, false, "la llamada fue ACEPTADA");
      return;
    } catch (error) {
      if (!(error instanceof RpcError && error.code === expectedCode)) {
        this.record(
          title,
          false,
          `se esperaba ${expectedCode}, llegó ${(error as Error).message}`
        );
        return;
      }

      const matches =
        because === undefined ||
        (typeof because === "string"
          ? error.message.includes(because)
          : because.test(error.message));

      this.record(
        title,
        matches,
        matches
          ? error.message
          : `rechazada por el motivo equivocado: se esperaba «${String(because)}» y llegó «${error.message}»`
      );
    }
  }

  get failures(): number {
    return this.checks.filter((check) => !check.ok).length;
  }

  get total(): number {
    return this.checks.length;
  }
}

export interface OpenEncounter {
  id: string;
  patientId: string;
  status: string;
}

/**
 * Primera atención abierta que encuentre entre los pacientes sembrados.
 *
 * Se busca en vez de fijarse un id porque el seed genera identificadores
 * nuevos en cada ejecución: un id fijo convertiría el recorrido en algo que
 * solo funciona en la base de quien lo escribió.
 */
export async function findOpenEncounter(
  session: Session
): Promise<OpenEncounter> {
  const { patients } = await session.rpc<{ patients: { id: string }[] }>(
    "patients/list",
    { limit: 20, offset: 0 }
  );

  for (const patient of patients) {
    const { encounters } = await session.rpc<{ encounters: OpenEncounter[] }>(
      "encounters/list",
      { limit: 10, offset: 0, patientId: patient.id }
    );
    const open = encounters.find(
      (encounter) => encounter.status !== "finished"
    );
    if (open) {
      return open;
    }
  }

  throw new Error(
    "No hay ninguna atención abierta en la base local. Ejecute `bun run seed`."
  );
}
