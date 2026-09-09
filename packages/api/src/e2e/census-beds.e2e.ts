import { type Scenario, Scenario as ScenarioImpl, signIn } from "./client";

/**
 * Recorrido E2E del censo de camas.
 *
 * El censo es el número por el que se decide si se puede ingresar a alguien. Si
 * dice que hay una cama libre y no la hay, alguien se queda en un pasillo; si
 * dice que está llena y no lo está, se deriva a un paciente que cabía. Por eso
 * lo que se comprueba no es que la pantalla pinte barras, sino que **las cuentas
 * cuadren con la realidad**: ocupadas más disponibles igual a capacidad, y la
 * cama sigue al paciente cuando se le traslada y se suelta cuando se le da de
 * alta.
 *
 * El traslado ya tiene su propio recorrido (R—02), que mira los tramos de
 * estancia. Este mira la **cama**, que es otra cosa: un tramo puede cerrarse
 * correctamente y dejar la cama marcada como ocupada, y entonces el censo miente
 * sin que ninguna invariante clínica se haya roto.
 */

interface Created {
  id: string;
}

interface CensusUnit {
  available: number;
  capacity: number;
  occupied: number;
  patients: { bedCode: string | null; encounterId: string }[];
  ratio: number;
  serviceUnitId: string;
  serviceUnitName: string;
}

interface LocationRow {
  code: string;
  id: string;
  serviceUnitId: string | null;
  status: string;
}

function unitOf(units: CensusUnit[], serviceUnitId: string) {
  return units.find((unit) => unit.serviceUnitId === serviceUnitId);
}

export async function runCensusBedsScenario(): Promise<Scenario> {
  const scenario = new ScenarioImpl(
    "Censo de camas · ocupación, traslado y alta"
  );
  const physician = await signIn("physician@ibt-his.local");
  const admin = await signIn("seed@ibt-his.local");

  const { sites } = await admin.rpc<{ sites: { id: string }[] }>(
    "facilities/listSites",
    { limit: 1, offset: 0 }
  );
  const siteId = sites[0]?.id ?? "";

  const { locations } = await physician.rpc<{ locations: LocationRow[] }>(
    "encounterLocations/listLocations",
    { siteId }
  );

  /*
    Hacen falta dos camas libres en dos unidades distintas: una para ingresar y
    otra para trasladar. Buscarlas en vez de fijarlas es lo que hace que el
    recorrido funcione en cualquier base sembrada.

    **La unidad tiene que tener sitio segun el censo**, no solo la cama estar
    marcada libre. Son dos cuentas distintas: el estado vive en la cama y la
    ocupacion la calcula el censo desde los episodios de la unidad. Una unidad
    puede tener camas sin ocupar y aun asi estar al completo para el censo, y
    entonces ingresar no sube el contador — el recorrido fallaba ahi, midiendo
    una cosa y eligiendo por otra.
  */
  const censusForPick = await physician.rpc<{ units: CensusUnit[] }>(
    "emergency/census",
    { siteId }
  );
  const unitsWithRoom = new Set(
    censusForPick.units
      .filter((unit) => unit.available > 0)
      .map((unit) => unit.serviceUnitId)
  );
  const free = locations.filter(
    (row) =>
      row.status !== "occupied" &&
      row.serviceUnitId &&
      unitsWithRoom.has(row.serviceUnitId)
  );
  const originBed = free[0];
  const destinationBed = free.find(
    (row) => row.serviceUnitId !== originBed?.serviceUnitId
  );

  scenario.record(
    "hay dos camas libres en unidades con sitio en el censo",
    Boolean(originBed && destinationBed),
    originBed && destinationBed
      ? `${originBed.code} → ${destinationBed.code}`
      : "ninguna unidad con cama libre y hueco en el censo"
  );

  if (!(originBed && destinationBed)) {
    return scenario;
  }

  const originUnitId = originBed.serviceUnitId ?? "";
  const destinationUnitId = destinationBed.serviceUnitId ?? "";

  const { patients } = await admin.rpc<{ patients: { id: string }[] }>(
    "patients/list",
    { limit: 2, offset: 0 }
  );

  const createdEncounters: string[] = [];

  async function admit(patientId: string, bedId: string, unitId: string) {
    const encounter = await physician.rpc<Created>("encounters/create", {
      encounterClass: "IMP",
      patientId,
      reasonForVisit: "Ingreso hospitalario — recorrido E2E de censo",
      serviceGroupCode: "02",
      serviceUnitId: unitId,
      siteId,
      startedAt: new Date().toISOString(),
    });
    createdEncounters.push(encounter.id);

    await physician.rpc("encounterLocations/transfer", {
      encounterId: encounter.id,
      reason: "Asignación de cama al ingreso",
      toLocationId: bedId,
      toServiceUnitId: unitId,
    });
    return encounter.id;
  }

  try {
    const baseline = await physician.rpc<{ units: CensusUnit[] }>(
      "emergency/census",
      { siteId }
    );
    const originBefore = unitOf(baseline.units, originUnitId);
    const destinationBefore = unitOf(baseline.units, destinationUnitId);

    // ------------------------------------------------- 1. las cuentas cuadran
    scenario.record(
      "en cada unidad, ocupadas más disponibles es la capacidad",
      baseline.units.every(
        (unit) => unit.occupied + unit.available === unit.capacity
      ),
      baseline.units
        .map(
          (unit) =>
            `${unit.serviceUnitName}: ${unit.occupied}+${unit.available}/${unit.capacity}`
        )
        .join(" · ")
    );
    scenario.record(
      "nunca se reportan más ocupadas que camas",
      baseline.units.every((unit) => unit.occupied <= unit.capacity),
      "un censo que se pasa de su propia capacidad no es un censo"
    );

    // --------------------------------------- 2. ingresar ocupa una cama real
    const first = await admit(
      patients[0]?.id ?? "",
      originBed.id,
      originUnitId
    );

    const afterAdmit = await physician.rpc<{ units: CensusUnit[] }>(
      "emergency/census",
      { siteId }
    );
    const originAfter = unitOf(afterAdmit.units, originUnitId);

    scenario.record(
      "el ingreso suma una cama ocupada en su unidad",
      originAfter?.occupied === (originBefore?.occupied ?? 0) + 1,
      `${originBefore?.occupied} → ${originAfter?.occupied}`
    );
    scenario.record(
      "el paciente aparece en el censo con el código de su cama",
      Boolean(
        originAfter?.patients.some(
          (entry) =>
            entry.encounterId === first && entry.bedCode === originBed.code
        )
      ),
      originBed.code
    );
    scenario.record(
      "las cuentas siguen cuadrando tras el ingreso",
      originAfter !== undefined &&
        originAfter.occupied + originAfter.available === originAfter.capacity,
      `${originAfter?.occupied}+${originAfter?.available}/${originAfter?.capacity}`
    );

    // ------------------------- 3. la cama ocupada no se ofrece a otro paciente
    /*
      Es la comprobacion que de verdad protege el censo. Los tramos de estancia
      pueden cerrarse y abrirse perfectamente y aun asi dejar dos pacientes
      apuntados a la misma cama: R—02 no lo ve, porque mira la linea de tiempo
      del episodio y no el recurso fisico.
    */
    const second = await physician.rpc<Created>("encounters/create", {
      encounterClass: "IMP",
      patientId: patients[1]?.id ?? "",
      reasonForVisit: "Segundo ingreso — recorrido E2E de censo",
      serviceGroupCode: "02",
      serviceUnitId: originUnitId,
      siteId,
      startedAt: new Date().toISOString(),
    });
    createdEncounters.push(second.id);

    await scenario.expectRejected(
      "asignar una cama ya ocupada a otro paciente se rechaza",
      "CONFLICT",
      () =>
        physician.rpc("encounterLocations/transfer", {
          encounterId: second.id,
          reason: "Intento de ocupar una cama que ya tiene paciente",
          toLocationId: originBed.id,
          toServiceUnitId: originUnitId,
        })
    );

    // ---------------------------------- 4. el traslado mueve la cama con él
    await physician.rpc("encounterLocations/transfer", {
      encounterId: first,
      reason: "Traslado a otra unidad por evolución clínica",
      toLocationId: destinationBed.id,
      toServiceUnitId: destinationUnitId,
    });

    const afterTransfer = await physician.rpc<{ units: CensusUnit[] }>(
      "emergency/census",
      { siteId }
    );
    const originMoved = unitOf(afterTransfer.units, originUnitId);
    const destinationMoved = unitOf(afterTransfer.units, destinationUnitId);

    scenario.record(
      "la cama de origen se libera",
      originMoved?.occupied === originBefore?.occupied,
      `${originAfter?.occupied} → ${originMoved?.occupied}`
    );
    scenario.record(
      "la cama de destino se ocupa",
      destinationMoved?.occupied === (destinationBefore?.occupied ?? 0) + 1,
      `${destinationBefore?.occupied} → ${destinationMoved?.occupied}`
    );
    scenario.record(
      "el paciente aparece ahora con la cama de destino",
      Boolean(
        destinationMoved?.patients.some(
          (entry) =>
            entry.encounterId === first && entry.bedCode === destinationBed.code
        )
      ),
      destinationBed.code
    );

    // ------------------------------------------------ 5. el alta suelta la cama
    /*
      El alta exige financiador (D-1) y este episodio nacio sin el, como nace
      cualquier ingreso de urgencias. Se asigna aqui, que es lo que hace
      admision en la practica antes de cerrar.
    */
    const { items: payers } = await admin.rpc<{ items: { id: string }[] }>(
      "payers/list",
      { limit: 1, offset: 0 }
    );
    const coverage = await admin.rpc<Created>("coverage/create", {
      affiliateType: "titular",
      effectiveFrom: new Date(Date.now() - 365 * 86_400_000).toISOString(),
      patientId: patients[0]?.id ?? "",
      payerId: payers[0]?.id ?? "",
    });
    await physician.rpc("encounters/setCoverage", {
      coverageId: coverage.id,
      encounterId: first,
    });

    // Y diagnostico principal: D-2 no deja cerrar sin el, porque un episodio
    // sin diagnostico no dice de que se atendio a la persona.
    await physician.rpc("clinicalRecords/createDiagnosis", {
      code: "I10X",
      codeSystem: "CIE10",
      description: "Hipertensión esencial (primaria)",
      diagnosisType: "02",
      encounterId: first,
      rank: 1,
    });

    const discharged = await physician.rpc<{ freedBed: boolean }>(
      "discharge/discharge",
      {
        destinationCode: "DOMICILIO",
        encounterId: first,
        note: "Alta a domicilio tras mejoría — recorrido E2E de censo",
      }
    );
    scenario.record(
      "el alta informa de que liberó la cama",
      discharged.freedBed,
      "una cama que no se suelta al alta desaparece del inventario útil"
    );

    const afterDischarge = await physician.rpc<{ units: CensusUnit[] }>(
      "emergency/census",
      { siteId }
    );
    const destinationFreed = unitOf(afterDischarge.units, destinationUnitId);
    scenario.record(
      "el censo devuelve la cama a disponible",
      destinationFreed?.occupied === destinationBefore?.occupied,
      `${destinationMoved?.occupied} → ${destinationFreed?.occupied}`
    );
    scenario.record(
      "y las cuentas cuadran al terminar",
      afterDischarge.units.every(
        (unit) => unit.occupied + unit.available === unit.capacity
      ),
      "ocupadas + disponibles = capacidad, en todas las unidades"
    );
  } finally {
    /*
      Se retiran los episodios creados; el borrado arrastra sus tramos de
      estancia. Las camas se sueltan a mano porque su estado vive en `location`
      y no cuelga del episodio: sin esto, cada ejecucion dejaria una cama
      marcada como ocupada por un paciente que ya no existe, y el censo —que es
      justo lo que este recorrido comprueba— empezaria a mentir por culpa de la
      prueba.
    */
    for (const id of createdEncounters) {
      await physician.rpc("encounters/delete", { id }).catch(() => {
        scenario.record(`no se pudo retirar la atención ${id}`, false);
      });
    }

    const finalLocations = await physician
      .rpc<{ locations: LocationRow[] }>("encounterLocations/listLocations", {
        siteId,
      })
      .catch(() => null);
    const stillOccupied = finalLocations?.locations.filter(
      (row) =>
        (row.id === originBed.id || row.id === destinationBed.id) &&
        row.status === "occupied"
    );
    scenario.record(
      "el recorrido no deja camas ocupadas por episodios que ya no existen",
      stillOccupied?.length === 0,
      stillOccupied?.map((row) => row.code).join(", ") || "ninguna"
    );
  }

  return scenario;
}
