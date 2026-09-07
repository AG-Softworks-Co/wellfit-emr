import { type Scenario, Scenario as ScenarioImpl, signIn } from "./client";

/**
 * Recorrido E2E de los bloqueos que se crean de a muchos.
 *
 * Los dos casos que una clínica repite todos los años y todas las semanas:
 *
 * - **Feriados nacionales**: dieciséis al año en Perú, dieciocho en Colombia,
 *   varios de ellos móviles. Se bloqueaban a mano, uno por uno, y el que se
 *   saltaba dejaba la agenda publicando cupos de un día sin nadie.
 * - **Bloqueos recurrentes**: «reunión clínica todos los viernes de 15:00 a
 *   16:00» había que crearla semana a semana.
 *
 * Lo que se defiende aquí no es que los endpoints respondan, sino que el cupo
 * quede **realmente** fuera del mostrador, que aplicar dos veces no duplique
 * nada, y que la serie entera se pueda deshacer de una vez.
 */

interface Holiday {
  alreadyBlocked: boolean;
  date: string;
  movable: boolean;
  name: string;
}

interface DaySlots {
  blocked: number;
  bookable: number;
}

interface Session {
  rpc<T>(path: string, input?: unknown): Promise<T>;
}

/** Lo que las tres partes del recorrido necesitan compartir. */
interface Stage {
  /** Series creadas aquí, para soltarlas pase lo que pase. */
  createdSeries: string[];
  reception: Session;
  scenario: Scenario;
  scheduler: Session;
  siteId: string;
}

/** Fecha local «AAAA-MM-DD». */
function localDay(value: Date): string {
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${value.getFullYear()}-${month}-${day}`;
}

/** Cómo ve el mostrador un día concreto. */
async function counterView(
  session: Session,
  siteId: string,
  day: string
): Promise<DaySlots> {
  const { slots } = await session.rpc<{
    slots: { bookable: boolean; unavailableReason: string | null }[];
  }>("scheduling/dayAvailability", { date: day, siteId });

  return {
    blocked: slots.filter((slot) => slot.unavailableReason === "blocked")
      .length,
    bookable: slots.filter((slot) => slot.bookable).length,
  };
}

/**
 * Primer feriado que el mostrador todavía ofrece.
 *
 * Se busca en vez de fijar una fecha porque la parrilla sembrada solo cubre
 * unas semanas: un feriado de diciembre no tendría cupos que perder, y la
 * comprobación pasaría en verde sin haber probado nada.
 */
async function findBookableHoliday(
  session: Session,
  siteId: string,
  holidays: readonly Holiday[]
): Promise<{ date: string; name: string; view: DaySlots } | null> {
  const today = localDay(new Date());
  for (const holiday of holidays) {
    if (holiday.date <= today) {
      continue;
    }
    const view = await counterView(session, siteId, holiday.date);
    if (view.bookable > 0) {
      return { date: holiday.date, name: holiday.name, view };
    }
  }
  return null;
}

/** El calendario en sí: cuántos son, cuáles se mueven y por qué. */
async function checkCatalog(stage: Stage, year: number): Promise<void> {
  const { scenario, scheduler, siteId } = stage;

  const peru = await scheduler.rpc<{ holidays: Holiday[] }>(
    "scheduling/listHolidays",
    { country: "PE", siteId, year }
  );
  scenario.record(
    "Perú publica 16 feriados nacionales",
    peru.holidays.length === 16,
    `${peru.holidays.length} feriados en ${year}`
  );

  const colombia = await scheduler.rpc<{ holidays: Holiday[] }>(
    "scheduling/listHolidays",
    { country: "CO", siteId, year }
  );
  scenario.record(
    "Colombia publica 17 o 18, según coincidan dos en el mismo lunes",
    colombia.holidays.length >= 17 && colombia.holidays.length <= 18,
    `${colombia.holidays.length} feriados en ${year}`
  );

  /* «Todos los Santos» tambien contiene «Santo»: se nombran los dos pascuales. */
  const santos = peru.holidays.filter(
    (holiday) =>
      holiday.name === "Jueves Santo" || holiday.name === "Viernes Santo"
  );
  scenario.record(
    "los feriados pascuales se calculan y se marcan como móviles",
    santos.length === 2 && santos.every((holiday) => holiday.movable),
    santos.map((holiday) => `${holiday.name} ${holiday.date}`).join(" · ")
  );

  const reyes = colombia.holidays.find((holiday) =>
    holiday.name.includes("Reyes")
  );
  scenario.record(
    "la ley Emiliani corre Reyes al lunes",
    reyes !== undefined && new Date(`${reyes.date}T00:00:00`).getDay() === 1,
    reyes ? reyes.date : "no encontrado"
  );

  scenario.record(
    "ninguno figura bloqueado todavía",
    peru.holidays.every((holiday) => !holiday.alreadyBlocked)
  );

  await scenario.expectRejected(
    "una fecha que no es feriado se rechaza",
    "BAD_REQUEST",
    () =>
      scheduler.rpc("scheduling/applyHolidays", {
        country: "PE",
        dates: [`${year}-03-17`],
        siteId,
        year,
      }),
    "feriado nacional"
  );
}

/**
 * Un feriado con cupos de verdad: la prueba de que el bloqueo llega hasta el
 * mostrador y de que soltarlo los devuelve enteros.
 */
async function checkNearHoliday(stage: Stage, year: number): Promise<void> {
  const { createdSeries, reception, scenario, scheduler, siteId } = stage;

  const { holidays } = await scheduler.rpc<{ holidays: Holiday[] }>(
    "scheduling/listHolidays",
    { country: "PE", siteId, year }
  );
  const target = await findBookableHoliday(reception, siteId, holidays);

  if (!target) {
    scenario.record(
      "hay un feriado con cupos que perder",
      false,
      "la parrilla sembrada no alcanza a ningún feriado futuro"
    );
    return;
  }

  const applied = await scheduler.rpc<{ seriesId: string | null }>(
    "scheduling/applyHolidays",
    {
      cancelAffectedAppointments: true,
      country: "PE",
      dates: [target.date],
      siteId,
      year,
    }
  );
  const seriesId = applied.seriesId ?? "";
  if (seriesId) {
    createdSeries.push(seriesId);
  }

  const after = await counterView(reception, siteId, target.date);
  scenario.record(
    `${target.name} deja de ofrecer cupos en el mostrador`,
    after.bookable === 0 && after.blocked >= target.view.bookable,
    `${target.date}: antes ${target.view.bookable} reservables, después ${after.bookable} (${after.blocked} bloqueados)`
  );

  if (!seriesId) {
    return;
  }

  const released = await scheduler.rpc<{ releasedSlots: number }>(
    "scheduling/releaseExceptionSeries",
    { seriesId }
  );
  createdSeries.pop();

  const back = await counterView(reception, siteId, target.date);
  scenario.record(
    "y los recupera enteros al liberar el feriado",
    back.bookable === target.view.bookable,
    `${back.bookable} reservables, ${released.releasedSlots} cupos devueltos`
  );
}

/** El año entero de una vez, dos veces, y deshecho de una vez. */
async function checkWholeYear(stage: Stage, year: number): Promise<void> {
  const { createdSeries, scenario, scheduler, siteId } = stage;

  const applied = await scheduler.rpc<{
    appliedDates: string[];
    blockedSlots: number;
    seriesId: string | null;
  }>("scheduling/applyHolidays", { country: "PE", siteId, year });

  const seriesId = applied.seriesId ?? "";
  if (seriesId) {
    createdSeries.push(seriesId);
  }
  scenario.record(
    "se bloquean los 16 días de una vez",
    applied.appliedDates.length === 16,
    `${applied.appliedDates.length} días · ${applied.blockedSlots} cupos bloqueados`
  );

  const again = await scheduler.rpc<{
    appliedDates: string[];
    skippedDates: string[];
  }>("scheduling/applyHolidays", { country: "PE", siteId, year });
  scenario.record(
    "aplicar el mismo año otra vez no duplica nada",
    again.appliedDates.length === 0 && again.skippedDates.length === 16,
    `${again.skippedDates.length} omitidos por estar ya bloqueados`
  );

  const revisited = await scheduler.rpc<{ holidays: Holiday[] }>(
    "scheduling/listHolidays",
    { country: "PE", siteId, year }
  );
  scenario.record(
    "la lista los muestra como bloqueados",
    revisited.holidays.every((holiday) => holiday.alreadyBlocked)
  );

  if (seriesId) {
    const released = await scheduler.rpc<{ releasedBlocks: number }>(
      "scheduling/releaseExceptionSeries",
      { seriesId }
    );
    createdSeries.pop();
    scenario.record(
      "la serie de feriados se deshace de una vez",
      released.releasedBlocks === 16,
      `${released.releasedBlocks} bloqueos liberados`
    );
  }

  await scenario.expectRejected(
    "liberar una serie que no existe da 404",
    "NOT_FOUND",
    () =>
      scheduler.rpc("scheduling/releaseExceptionSeries", {
        seriesId: "no-existe",
      })
  );
}

interface WeeklyBase {
  cadence: "weekly";
  endTime: string;
  fromDate: string;
  siteId: string;
  startTime: string;
  untilDate: string;
  weekdays: number[];
}

/** Las tres formas de pedir una repetición imposible. */
async function checkRecurringRejections(
  stage: Stage,
  base: WeeklyBase
): Promise<void> {
  const { scenario, scheduler } = stage;

  await scenario.expectRejected(
    "una repetición sin días de la semana se rechaza",
    "BAD_REQUEST",
    () =>
      scheduler.rpc("scheduling/previewRecurringBlock", {
        ...base,
        weekdays: [],
      }),
    "al menos un dia"
  );

  await scenario.expectRejected(
    "una franja invertida se rechaza",
    "BAD_REQUEST",
    () =>
      scheduler.rpc("scheduling/previewRecurringBlock", {
        ...base,
        endTime: "14:00",
      }),
    "posterior a la inicial"
  );

  await scenario.expectRejected(
    "una repetición que no cae en ningún día se rechaza",
    "BAD_REQUEST",
    () =>
      scheduler.rpc("scheduling/previewRecurringBlock", {
        ...base,
        untilDate: base.fromDate,
        weekdays: [(new Date(`${base.fromDate}T00:00:00`).getDay() + 3) % 7],
      }),
    "no cae en ningun dia"
  );
}

/** La reunión clínica de todos los viernes, de punta a punta. */
async function checkRecurringBlock(stage: Stage): Promise<void> {
  const { createdSeries, reception, scenario, scheduler, siteId } = stage;

  const from = new Date();
  from.setDate(from.getDate() + 1);
  const until = new Date(from);
  until.setDate(until.getDate() + 27);

  const base: WeeklyBase = {
    cadence: "weekly",
    endTime: "16:00",
    fromDate: localDay(from),
    siteId,
    startTime: "15:00",
    untilDate: localDay(until),
    weekdays: [5],
  };

  const preview = await scheduler.rpc<{
    affectedAppointments: number;
    availableSlots: number;
    description: string;
    occurrences: { startAt: string }[];
  }>("scheduling/previewRecurringBlock", base);

  scenario.record(
    "la vista previa enseña las ocurrencias antes de tocar nada",
    preview.occurrences.length >= 3 && preview.occurrences.length <= 5,
    `${preview.occurrences.length} viernes · ${preview.description}`
  );

  const firstFriday = localDay(new Date(preview.occurrences[0]?.startAt ?? ""));
  const before = await counterView(reception, siteId, firstFriday);
  scenario.record(
    "y dice cuántos cupos hay dentro de la franja",
    preview.availableSlots > 0 || before.bookable === 0,
    `${preview.availableSlots} cupos libres en la franja, ${preview.affectedAppointments} citas dentro`
  );

  await checkRecurringRejections(stage, base);

  const created = await scheduler.rpc<{
    blockedSlots: number;
    createdBlocks: number;
    description: string;
    seriesId: string;
  }>("scheduling/createRecurringBlock", {
    ...base,
    cancelAffectedAppointments: true,
    exceptionType: "training",
    reason: "Reunión clínica semanal",
  });
  createdSeries.push(created.seriesId);

  scenario.record(
    "la serie se crea con una ocurrencia por semana",
    created.createdBlocks === preview.occurrences.length,
    `${created.createdBlocks} bloqueos · ${created.description}`
  );

  const after = await counterView(reception, siteId, firstFriday);
  scenario.record(
    "el primer viernes pierde los cupos de su franja",
    after.bookable < before.bookable &&
      after.blocked === before.blocked + (before.bookable - after.bookable),
    `antes ${before.bookable} reservables, después ${after.bookable} (${after.blocked - before.blocked} bloqueados ese día)`
  );

  /* Lo anunciado en la vista previa es el total de la serie, no el de un dia. */
  scenario.record(
    "y se retiran exactamente los cupos que anunció la vista previa",
    created.blockedSlots === preview.availableSlots,
    `${created.blockedSlots} bloqueados frente a ${preview.availableSlots} anunciados en ${created.createdBlocks} semanas`
  );

  const { exceptions } = await scheduler.rpc<{
    exceptions: { recurrenceLabel: string | null; seriesId: string | null }[];
  }>("scheduling/listExceptions", { limit: 200, offset: 0, siteId });

  const occurrences = exceptions.filter(
    (row) => row.seriesId === created.seriesId
  );
  scenario.record(
    "las ocurrencias se reconocen como una serie y traen su frase",
    occurrences.length === created.createdBlocks &&
      occurrences.every((row) => row.recurrenceLabel === created.description),
    `${occurrences.length} ocurrencias · «${occurrences[0]?.recurrenceLabel ?? ""}»`
  );

  const released = await scheduler.rpc<{ releasedSlots: number }>(
    "scheduling/releaseExceptionSeries",
    { seriesId: created.seriesId }
  );
  createdSeries.pop();

  const restored = await counterView(reception, siteId, firstFriday);
  scenario.record(
    "liberar la serie devuelve los cupos de todas las semanas",
    restored.bookable === before.bookable,
    `${restored.bookable} reservables, ${released.releasedSlots} cupos devueltos`
  );

  // El comité que se reúne el primer lunes: no se puede expresar con semanas.
  const quarter = new Date(from);
  quarter.setMonth(quarter.getMonth() + 3);
  const monthly = await scheduler.rpc<{
    description: string;
    occurrences: { startAt: string }[];
  }>("scheduling/previewRecurringBlock", {
    ...base,
    cadence: "monthly",
    untilDate: localDay(quarter),
    weekOfMonth: 1,
    weekdays: [1],
  });
  scenario.record(
    "el comité del primer lunes cae siempre en el primer lunes del mes",
    monthly.occurrences.length >= 2 &&
      monthly.occurrences.every((occurrence) => {
        const day = new Date(occurrence.startAt);
        return day.getDay() === 1 && day.getDate() <= 7;
      }),
    `${monthly.occurrences.length} ocurrencias · ${monthly.description}`
  );

  await scenario.expectRejected(
    "Admisión no puede crear bloqueos recurrentes",
    "FORBIDDEN",
    () =>
      reception.rpc("scheduling/createRecurringBlock", {
        ...base,
        exceptionType: "training",
        reason: "intento sin permiso",
      })
  );
}

export async function runAgendaHolidaysRecurringScenario(): Promise<Scenario> {
  const scenario = new ScenarioImpl(
    "Agenda · feriados nacionales y bloqueos recurrentes"
  );
  const scheduler = await signIn("scheduling@ibt-his.local");
  const reception = await signIn("reception@ibt-his.local");
  const admin = await signIn("seed@ibt-his.local");

  const { sites } = await admin.rpc<{ sites: { id: string }[] }>(
    "facilities/listSites",
    { limit: 1, offset: 0 }
  );
  const siteId = sites[0]?.id ?? "";
  if (!siteId) {
    throw new Error("Falta la sede. Ejecute `bun run seed`.");
  }

  const thisYear = new Date().getFullYear();
  const stage: Stage = {
    createdSeries: [],
    reception,
    scenario,
    scheduler,
    siteId,
  };

  try {
    /* El año siguiente no tiene citas sembradas: se puede aplicar entero. */
    await checkCatalog(stage, thisYear + 1);
    await checkNearHoliday(stage, thisYear);
    await checkWholeYear(stage, thisYear + 1);
    await checkRecurringBlock(stage);
  } finally {
    /* Lo que este recorrido bloqueó no puede quedarse bloqueando la agenda. */
    for (const seriesId of stage.createdSeries) {
      await scheduler
        .rpc("scheduling/releaseExceptionSeries", { seriesId })
        .catch(() => undefined);
    }
  }

  return scenario;
}
