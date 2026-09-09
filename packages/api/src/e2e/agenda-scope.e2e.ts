import { type Scenario, Scenario as ScenarioImpl, signIn } from "./client";

/**
 * Recorrido E2E del alcance de agenda.
 *
 * Nace de una fuga comprobada el 8 de septiembre de 2026: `practitionerId` era
 * un **filtro que mandaba el cliente**. Una medica pidio la agenda de una
 * companera y el servidor se la dio, con nombres de paciente; y omitir el
 * filtro no devolvia lo propio, devolvia **la sede entera**.
 *
 * Lo que se defiende aqui es la diferencia entre **filtrar** y **estar
 * asignado**. Con filtro, el valor por defecto es ver todo y olvidarse enseña
 * lo ajeno. Con asignacion, el valor por defecto es lo mio y ver lo de otro es
 * un acto deliberado que exige permiso.
 *
 * No se prueba con una unidad porque lo que hay que demostrar es que **el
 * servidor** lo impone, no que una funcion pura devuelva lo correcto — eso ya
 * lo cubre `agenda-scope.test.ts`.
 */

interface Session {
  rpc<T>(path: string, input?: unknown): Promise<T>;
}

interface Worklist {
  appointments: { patientName: string; practitionerId: string | null }[];
  counts: { total: number };
}

function localDay(value: Date): string {
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${value.getFullYear()}-${month}-${day}`;
}

/** El día que la sede tenga trabajo: si no hay citas, nada de esto distingue nada. */
async function findBusyDay(
  session: Session,
  siteId: string
): Promise<{ date: string; total: number } | null> {
  for (let offset = -7; offset < 14; offset++) {
    const date = localDay(new Date(Date.now() + offset * 86_400_000));
    const worklist = await session.rpc<Worklist>("scheduling/dailyWorklist", {
      date,
      siteId,
    });
    if (worklist.counts.total > 1) {
      return { date, total: worklist.counts.total };
    }
  }
  return null;
}

export async function runAgendaScopeScenario(): Promise<Scenario> {
  const scenario = new ScenarioImpl("Agenda · cada médico ve la suya");

  const reception = await signIn("reception@ibt-his.local");
  const morales = await signIn("morales@ibt-his.local");
  const vargas = await signIn("vargas@ibt-his.local");

  const { sites } = await reception.rpc<{ sites: { id: string }[] }>(
    "facilities/listSites",
    { limit: 5, offset: 0 }
  );

  let busy: { date: string; siteId: string; total: number } | null = null;
  for (const site of sites) {
    const day = await findBusyDay(reception, site.id);
    if (day) {
      busy = { date: day.date, siteId: site.id, total: day.total };
      break;
    }
  }

  scenario.record(
    "hay un día con trabajo en la sede",
    busy !== null,
    busy ? `${busy.date}: ${busy.total} citas` : "ninguno"
  );
  if (!busy) {
    return scenario;
  }
  const { date, siteId } = busy;

  const moralesAccess = await morales.rpc<{ practitionerId: string | null }>(
    "security/getMyAccess",
    {}
  );
  const vargasAccess = await vargas.rpc<{ practitionerId: string | null }>(
    "security/getMyAccess",
    {}
  );

  scenario.record(
    "la cuenta de cada médica sabe qué profesional es",
    Boolean(moralesAccess.practitionerId) &&
      Boolean(vargasAccess.practitionerId) &&
      moralesAccess.practitionerId !== vargasAccess.practitionerId,
    "sin vínculo no hay agenda propia que enseñar"
  );

  /*
    El caso que mas se olvida: no decir de quien. Antes significaba «toda la
    sede», que es el peor valor por defecto posible — se llega a el sin querer.
  */
  const implicit = await morales.rpc<Worklist>("scheduling/dailyWorklist", {
    date,
    siteId,
  });
  const wholeSite = await reception.rpc<Worklist>("scheduling/dailyWorklist", {
    date,
    siteId,
  });

  scenario.record(
    "no decir de quién ya no devuelve la sede entera",
    implicit.counts.total < wholeSite.counts.total,
    `la médica ve ${implicit.counts.total} · la sede tiene ${wholeSite.counts.total}`
  );

  scenario.record(
    "y lo que recibe es suyo, cita por cita",
    implicit.appointments.length === 0 ||
      implicit.appointments.every(
        (row) => row.practitionerId === moralesAccess.practitionerId
      ),
    `${implicit.appointments.length} cita(s), todas del mismo profesional`
  );

  const explicit = await morales.rpc<Worklist>("scheduling/dailyWorklist", {
    date,
    practitionerId: moralesAccess.practitionerId ?? "",
    siteId,
  });
  scenario.record(
    "pedir la suya da lo mismo que no pedir nada",
    explicit.counts.total === implicit.counts.total,
    `${explicit.counts.total} = ${implicit.counts.total}`
  );

  /*
    Se rechaza en vez de devolver vacio: una lista vacia se confunde con «ese
    dia no tenia pacientes», que tambien es informacion sobre otra persona.
  */
  await scenario.expectRejected(
    "pedir la agenda de otra médica se rechaza",
    "FORBIDDEN",
    () =>
      morales.rpc("scheduling/dailyWorklist", {
        date,
        practitionerId: vargasAccess.practitionerId ?? "",
        siteId,
      }),
    "su propia agenda"
  );

  await scenario.expectRejected(
    "y tampoco por la puerta de la rejilla del día",
    "FORBIDDEN",
    () =>
      morales.rpc("scheduling/dayBoard", {
        date,
        practitionerId: vargasAccess.practitionerId ?? "",
        siteId,
      }),
    "su propia agenda"
  );

  await scenario.expectRejected(
    "ni por la del tablero, que acepta varios a la vez",
    "FORBIDDEN",
    () =>
      morales.rpc("scheduling/agendaBoard", {
        fromDate: date,
        practitionerIds: [
          moralesAccess.practitionerId ?? "",
          vargasAccess.practitionerId ?? "",
        ],
        siteId,
        toDate: date,
      }),
    "su propia agenda"
  );

  /* Y lo que no debe romperse: quien coordina sigue viendo la sede entera. */
  scenario.record(
    "Admisión sigue viendo toda la sede",
    wholeSite.counts.total > implicit.counts.total,
    `${wholeSite.counts.total} citas`
  );

  const receptionFiltered = await reception.rpc<Worklist>(
    "scheduling/dailyWorklist",
    { date, practitionerId: vargasAccess.practitionerId ?? "", siteId }
  );
  scenario.record(
    "y puede filtrar por cualquier profesional, que es su trabajo",
    receptionFiltered.appointments.every(
      (row) => row.practitionerId === vargasAccess.practitionerId
    ),
    `${receptionFiltered.counts.total} cita(s) de la Dra. Vargas`
  );

  /*
    Las prescripciones del propio prescriptor.

    La pantalla se abria rota: sin paciente ni atencion, la lista contestaba
    «Provide patientId or encounterId» y no enseñaba nada. La barrera era
    correcta en lo que evitaba —un volcado de recetas de toda la institucion— y
    equivocada en lo que impedia, porque quien entra por el menu no viene de
    ningun paciente.
  */
  const moralesRx = await morales.rpc<{
    items: { patientName: string | null; prescriberId: string }[];
    total: number;
  }>("medicationOrders/list", { limit: 50, offset: 0 });

  scenario.record(
    "sin filtro, las prescripciones son las suyas y no un error",
    moralesRx.items.every(
      (row) => row.prescriberId === moralesAccess.practitionerId
    ),
    `${moralesRx.total} receta(s), todas suyas`
  );

  scenario.record(
    "y cada una dice a qué paciente",
    moralesRx.items.every((row) => Boolean(row.patientName)),
    moralesRx.items.at(0)?.patientName ?? "sin recetas"
  );

  const vargasRx = await vargas.rpc<{ items: { prescriberId: string }[] }>(
    "medicationOrders/list",
    { limit: 50, offset: 0 }
  );
  const moralesIds = new Set(moralesRx.items.map((row) => row.prescriberId));
  scenario.record(
    "y las de otra médica son otras: el dato es de cada quien",
    vargasRx.items.every((row) => !moralesIds.has(row.prescriberId)),
    `${vargasRx.items.length} receta(s) de la Dra. Vargas`
  );

  /*
    Quien tiene permiso clinico pero **no es profesional** no tiene «lo suyo»
    que enseñar. Se usa auditoria y no Admision porque Admision ni siquiera
    llega a esta puerta: no tiene permiso clinico, y entonces la prueba
    demostraria el permiso y no el alcance.
  */
  const auditor = await signIn("auditor@ibt-his.local");
  await scenario.expectRejected(
    "una cuenta sin profesional recibe una explicación, no un código",
    "BAD_REQUEST",
    () => auditor.rpc("medicationOrders/list", { limit: 10, offset: 0 }),
    "profesional"
  );

  return scenario;
}
