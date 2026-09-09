import { type Scenario, Scenario as ScenarioImpl, signIn } from "./client";

/**
 * Recorrido E2E del paciente recien registrado.
 *
 * Existe por un defecto que parecia de persistencia y no lo era: Admision
 * registraba un paciente, el registro **si** quedaba guardado, y desaparecia de
 * la lista al instante. La conclusion natural de quien lo usa es «no se
 * guarda», y la real era «no se ve».
 *
 * La causa: el alcance por sede de un paciente se deriva de sus citas y
 * atenciones, y un paciente recien creado no tiene ninguna. La funcion pura que
 * decide si se puede **abrir** su ficha ya contemplaba ese caso; la condicion
 * SQL que filtra la **lista** no. La misma regla escrita en dos lenguajes, y
 * solo uno de los dos la cumplia.
 *
 * Por eso este recorrido va contra la pila y no es una prueba unitaria: lo que
 * fallaba era el SQL, y el SQL solo se puede acusar ejecutandolo.
 */

interface Session {
  rpc<T>(path: string, input?: unknown): Promise<T>;
}

interface PatientRow {
  firstName: string;
  id: string;
  lastName1: string;
}

interface PatientList {
  patients: PatientRow[];
}

/** Documento nuevo en cada ejecucion: el recorrido no puede chocar consigo mismo. */
function freshDocument(): string {
  return String(81_000_000 + Math.floor(Math.random() * 8_999_999));
}

async function checkAppearsInList(
  scenario: Scenario,
  session: Session,
  label: string
): Promise<string> {
  const documentNumber = freshDocument();

  const created = await session.rpc<{ id: string }>("patients/create", {
    birthDate: "1990-06-02T00:00:00.000Z",
    countryCode: "604",
    firstName: "Registro",
    lastName1: "Reciente",
    primaryDocumentNumber: documentNumber,
    primaryDocumentType: "DNI",
    sexAtBirth: "M",
  });

  scenario.record(
    `${label}: el paciente se crea`,
    Boolean(created.id),
    documentNumber
  );

  /*
    Sin agendarle nada. Ese es justo el momento en que el defecto aparecia: el
    paciente existe y todavia no tiene ninguna cita que lo ate a una sede.
  */
  const list = await session.rpc<PatientList>("patients/list", {
    limit: 100,
    offset: 0,
  });
  const found = list.patients.some((row) => row.id === created.id);

  scenario.record(
    `${label}: y aparece en la lista sin haberle agendado nada`,
    found,
    found
      ? `${list.patients.length} pacientes listados`
      : "guardado pero invisible — el defecto que este recorrido vigila"
  );

  const fetched = await session.rpc<{ id: string }>("patients/get", {
    id: created.id,
  });
  scenario.record(
    `${label}: y su ficha se abre`,
    fetched.id === created.id,
    "listar y abrir aplican la misma regla"
  );

  return created.id;
}

export async function runPatientRegistrationScenario(): Promise<Scenario> {
  const scenario = new ScenarioImpl("Admisión · el paciente recién registrado");

  /*
    Dos actores con alcance distinto: Admision esta ligada a una sede y el
    administrador tiene alcance de organizacion. El defecto afectaba a los dos,
    porque el filtro de la lista exigia una cita en cualquiera de las dos ramas.
  */
  const reception = await signIn("reception@ibt-his.local");
  const admin = await signIn("seed@ibt-his.local");

  await checkAppearsInList(scenario, reception, "Admisión");
  await checkAppearsInList(scenario, admin, "Administración");

  /* Y lo que no debe cambiar: sin permiso no se registra a nadie. */
  const scheduler = await signIn("scheduling@ibt-his.local");
  await scenario.expectRejected(
    "el maestro de agenda no puede registrar pacientes",
    "FORBIDDEN",
    () =>
      scheduler.rpc("patients/create", {
        birthDate: "1990-06-02T00:00:00.000Z",
        countryCode: "604",
        firstName: "No",
        lastName1: "Debe",
        primaryDocumentNumber: freshDocument(),
        primaryDocumentType: "DNI",
        sexAtBirth: "M",
      })
  );

  return scenario;
}
