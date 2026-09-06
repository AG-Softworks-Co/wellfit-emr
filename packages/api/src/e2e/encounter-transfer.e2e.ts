import {
  findOpenEncounter,
  type Scenario,
  Scenario as ScenarioImpl,
  type Session,
  signIn,
} from "./client";

/**
 * Recorrido E2E de R—02: un traslado nunca cierra un episodio.
 *
 * La invariante estaba declarada «Cumple» y fijada contra SQLite en memoria,
 * pero **ningún recorrido la ejercía contra la pila real**. La diferencia no es
 * ceremonial: la prueba de integración construye su propio esquema y llama a la
 * función directamente; aquí pasa por HTTP, por la sesión, por la autorización
 * por sede y por la transacción de verdad. Una regresión en cualquiera de esas
 * capas no la habría visto nadie.
 *
 * Lo que se comprueba es lo que sostiene el caso urgencias → UCI: tras el
 * traslado el episodio sigue abierto, la línea de tiempo no tiene hueco y queda
 * exactamente un tramo sin cerrar.
 */

interface EncounterRow {
  encounterClass: string;
  endedAt: string | null;
  id: string;
  serviceUnitId: string;
  siteId: string;
  status: string;
}

interface StayPeriod {
  endedAt: string | null;
  id: string;
  reason: string | null;
  serviceUnitId: string;
  startedAt: string;
}

interface ServiceUnit {
  id: string;
  name: string;
  siteId: string;
}

async function loadPeriods(
  session: Session,
  encounterId: string
): Promise<StayPeriod[]> {
  const { periods } = await session.rpc<{ periods: StayPeriod[] }>(
    "encounterLocations/list",
    { encounterId }
  );
  return periods;
}

export async function runEncounterTransferScenario(): Promise<Scenario> {
  const scenario = new ScenarioImpl("R—02 · Un traslado no cierra el episodio");
  const session = await signIn("physician@ibt-his.local");

  const open = await findOpenEncounter(session);
  const encounter = await session.rpc<EncounterRow>("encounters/get", {
    id: open.id,
  });

  const { serviceUnits } = await session.rpc<{ serviceUnits: ServiceUnit[] }>(
    "facilities/listServiceUnits",
    { limit: 50, offset: 0 }
  );

  // Un destino distinto del origen: trasladar a la misma unidad no es un
  // traslado, y la regla que se quiere probar no llegaria a evaluarse.
  const destination = serviceUnits.find(
    (unit) =>
      unit.siteId === encounter.siteId && unit.id !== encounter.serviceUnitId
  );

  if (!destination) {
    scenario.record(
      "hay una unidad de destino distinta del origen",
      false,
      "la sede del episodio no tiene una segunda unidad de servicio; ejecute `bun run seed`"
    );
    return scenario;
  }
  scenario.record(
    "hay una unidad de destino distinta del origen",
    true,
    `${encounter.serviceUnitId} → ${destination.name}`
  );

  const periodsBefore = await loadPeriods(session, open.id);
  const openBefore = periodsBefore.filter((period) => period.endedAt === null);
  scenario.record(
    "el episodio parte con como mucho un tramo abierto",
    openBefore.length <= 1,
    `${periodsBefore.length} tramo(s), ${openBefore.length} abierto(s)`
  );

  // El motivo no es decorativo: un traslado sin motivo no se puede auditar
  // despues, y la fila quedaria diciendo que el paciente cambio de sitio porque
  // si.
  await scenario.expectRejected(
    "un traslado sin motivo se rechaza",
    "BAD_REQUEST",
    () =>
      session.rpc("encounterLocations/transfer", {
        encounterId: open.id,
        reason: "",
        toServiceUnitId: destination.id,
      })
  );

  const preview = await session.rpc<{
    closesPeriod: boolean;
    error: string | null;
    summary: string;
  }>("encounterLocations/previewTransfer", {
    encounterId: open.id,
    toServiceUnitId: destination.id,
  });
  scenario.record(
    "la vista previa anuncia el traslado sin error",
    preview.error === null,
    preview.summary
  );

  const transfer = await session.rpc<{
    encounterClass: string;
    periodId: string;
    previousPeriodId: string | null;
  }>("encounterLocations/transfer", {
    encounterId: open.id,
    reason:
      "Recorrido E2E: se comprueba que el traslado no cierra el episodio.",
    toServiceUnitId: destination.id,
  });
  scenario.record(
    "el traslado se registra y abre un tramo nuevo",
    Boolean(transfer.periodId),
    `tramo ${transfer.periodId}, clase ${transfer.encounterClass}`
  );

  // El corazon de la invariante.
  const after = await session.rpc<EncounterRow>("encounters/get", {
    id: open.id,
  });
  scenario.record(
    "el episodio sigue abierto tras el traslado",
    after.status !== "finished" && after.endedAt === null,
    `estado ${after.status}, ended_at ${after.endedAt ?? "nulo"}`
  );

  const periodsAfter = await loadPeriods(session, open.id);
  const openAfter = periodsAfter.filter((period) => period.endedAt === null);
  scenario.record(
    "queda exactamente un tramo abierto",
    openAfter.length === 1,
    `${periodsAfter.length} tramo(s), ${openAfter.length} abierto(s)`
  );

  scenario.record(
    "el tramo anterior quedó cerrado, no borrado",
    periodsAfter.length > periodsBefore.length ||
      periodsAfter.some((period) => period.endedAt !== null),
    `antes ${periodsBefore.length}, después ${periodsAfter.length}`
  );

  // Sin hueco: el cierre del tramo anterior y la apertura del siguiente son el
  // mismo instante. Un hueco significaria que el paciente no estuvo en ningun
  // sitio durante ese rato, y la estancia por unidad se calcularia mal.
  const ordered = [...periodsAfter].sort(
    (left, right) =>
      new Date(left.startedAt).getTime() - new Date(right.startedAt).getTime()
  );
  const gaps = ordered.filter((period, index) => {
    const next = ordered[index + 1];
    if (!(next && period.endedAt)) {
      return false;
    }
    return (
      new Date(period.endedAt).getTime() !== new Date(next.startedAt).getTime()
    );
  });
  scenario.record(
    "la línea de tiempo no tiene hueco entre tramos",
    gaps.length === 0,
    gaps.length === 0 ? "tramos contiguos" : `${gaps.length} hueco(s)`
  );

  const transferBack = await session.rpc<{ periodId: string }>(
    "encounterLocations/transfer",
    {
      encounterId: open.id,
      reason: "Recorrido E2E: se devuelve el episodio a su unidad de origen.",
      toServiceUnitId: encounter.serviceUnitId,
    }
  );
  const restored = await loadPeriods(session, open.id);
  scenario.record(
    "dos traslados seguidos siguen dejando un solo tramo abierto",
    restored.filter((period) => period.endedAt === null).length === 1,
    `tramo actual ${transferBack.periodId}`
  );

  const stillOpen = await session.rpc<EncounterRow>("encounters/get", {
    id: open.id,
  });
  scenario.record(
    "el episodio sigue abierto tras el segundo traslado",
    stillOpen.status !== "finished" && stillOpen.endedAt === null,
    `estado ${stillOpen.status}`
  );

  /*
    Este recorrido deja dos tramos de estancia por ejecucion y no puede
    limpiarlos: un traslado ocurrio de verdad, y R—07 impide borrar registro
    clinico. Es la misma razon por la que el recorrido de facturacion no crea
    procedimientos. Se declara aqui en vez de callarlo: dos filas de historia
    real no son basura de prueba, pero quien lea el informe merece saber que la
    tabla crece.
  */
  scenario.record(
    "el residuo del recorrido es historia clínica legítima, no basura",
    restored.length === periodsBefore.length + 2,
    `${restored.length - periodsBefore.length} tramo(s) de estancia añadidos, no borrables por R—07`
  );

  return scenario;
}
