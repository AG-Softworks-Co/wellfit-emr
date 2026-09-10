import { relations, sql } from "drizzle-orm";
import {
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { user } from "./auth";

const createdAt = () =>
  integer("created_at", { mode: "timestamp_ms" })
    .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
    .notNull();

const updatedAt = () =>
  integer("updated_at", { mode: "timestamp_ms" })
    .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
    .$onUpdate(() => /* @__PURE__ */ new Date())
    .notNull();

const timestamp = (name: string) => integer(name, { mode: "timestamp_ms" });
const requiredTimestamp = (name: string) =>
  integer(name, { mode: "timestamp_ms" }).notNull();
const jsonText = <TData>(name: string) =>
  text(name, { mode: "json" }).$type<TData>();

export type JsonRecord = Record<string, unknown>;

export const organization = sqliteTable(
  "organization",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    /**
     * RUC: el identificador tributario peruano, once digitos con verificador.
     *
     * Antes se llamaba `tax_id` y guardaba semantica de NIT colombiano. El
     * nombre generico escondia de que pais era el numero, y un NIT de nueve
     * digitos pasaba sin que nadie lo notara. Se nombra lo que es.
     *
     * No hay aqui codigo de establecimiento. La organizacion es la persona
     * juridica; quien se registra ante SUSALUD como prestador es cada
     * establecimiento, y ese codigo vive en `site.ipress_code`.
     */
    ruc: text("ruc"),
    status: text("status").notNull().default("active"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [uniqueIndex("organization_ruc_idx").on(table.ruc)]
);

export const site = sqliteTable(
  "site",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id),
    siteCode: text("site_code").notNull(),
    name: text("name").notNull(),
    /**
     * Codigo RENIPRESS del establecimiento, ocho digitos.
     *
     * Es lo que identifica a esta IPRESS ante SUSALUD. Estaba declarado en
     * `config/master-data/facilities.v0.yaml` y no llegaba a la base: la
     * siembra lo leia y lo tiraba. Sin el, ninguna atencion puede decir en que
     * establecimiento se presto.
     *
     * Se admite nulo a proposito. El padron RENIPRESS no se ha podido obtener
     * (GAP-SUS-002: los tres hosts de SUSALUD agotan el tiempo de espera), asi
     * que no hay contra que validarlo. Un hueco declarado es honesto; un codigo inventado pasa
     * las validaciones y llega al regulador.
     */
    ipressCode: text("ipress_code"),
    /**
     * UBIGEO del distrito donde esta el establecimiento, seis digitos INEI.
     *
     * Se llamaba `municipality_code` y validaba contra el catalogo de
     * municipios de SISPRO. El dato ya es peruano desde que entro el padron del
     * INEI; el nombre era lo ultimo que seguia diciendo Colombia.
     */
    ubigeoCode: text("ubigeo_code"),
    address: text("address"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("site_organization_code_idx").on(
      table.organizationId,
      table.siteCode
    ),
    index("site_ipress_code_idx").on(table.ipressCode),
  ]
);

export const serviceUnit = sqliteTable(
  "service_unit",
  {
    id: text("id").primaryKey(),
    siteId: text("site_id")
      .notNull()
      .references(() => site.id),
    /**
     * Codigo UPSS de la NTS 021-MINSA (`CONSULTA_EXTERNA`, `EMERGENCIA`…).
     *
     * Se valida contra `clinical-vocabularies.v0.yaml`. Guardaba abreviaturas
     * propias —`CON-EXT`, `URG-24H`, `IMG-DX`— que no estaban en ningun
     * catalogo y que duplicaban lo que ya decia `care_setting`: la sigla `URG`
     * y el ajuste `urgent-care` eran el mismo hecho escrito dos veces, y `24H`
     * ya estaba en el nombre de la unidad.
     */
    serviceCode: text("service_code").notNull(),
    name: text("name").notNull(),
    careSetting: text("care_setting").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("service_unit_site_code_idx").on(table.siteId, table.serviceCode),
  ]
);

export const practitioner = sqliteTable(
  "practitioner",
  {
    id: text("id").primaryKey(),
    documentType: text("document_type").notNull(),
    documentNumber: text("document_number").notNull(),
    fullName: text("full_name").notNull(),
    /**
     * Profesion: `physician`, `nurse`, `psychologist`…
     *
     * Se valida contra `config/master-data/professional-types.v0.yaml`.
     *
     * Faltaba. La profesion estaba declarada en el catalogo y **no llegaba a la
     * base**: lo unico que quedaba escrito era el colegio, del que se deducia
     * hacia atras, y `practitioner_role.role_code` acababa cargando la
     * profesion, la especialidad y el rol a la vez segun quien escribiera.
     *
     * Es lo que habilita a ejercer, no lo que se hace ni donde. La especialidad
     * vive en `practitioner_role.specialty_code`; el rol, en `role_code`; el
     * servicio, en la UPSS de `service_unit`.
     */
    professionalType: text("professional_type"),
    /**
     * Colegio profesional que habilita el ejercicio (`CMP`, `CEP`, `COP`…).
     * En Peru no hay registro unico como el RETHUS colombiano: cada profesion
     * colegia por separado, asi que el emisor es parte del dato.
     *
     * Lo determina la profesion —un enfermero es CEP, no CMP— y por eso el
     * router lo comprueba contra ella en vez de creerse lo que le manden.
     */
    professionalCollege: text("professional_college"),
    /** Numero de colegiatura emitido por ese colegio. */
    professionalRegistryNumber: text("professional_registry_number"),
    active: integer("active", { mode: "boolean" }).default(true).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("practitioner_document_idx").on(
      table.documentType,
      table.documentNumber
    ),
    index("practitioner_registry_number_idx").on(
      table.professionalCollege,
      table.professionalRegistryNumber
    ),
  ]
);

/**
 * Referencia y contrarreferencia entre sedes.
 *
 * Distinta de `interconsultation`, que pide una opinion dentro de la MISMA
 * atencion: aqui el paciente se mueve de una sede a otra. La contrarreferencia
 * (`counter_referral_summary`) es lo que cierra el circuito — sin ella quien
 * refirio nunca sabe que paso con su paciente.
 */
/**
 * Ubicacion fisica: sala, consultorio o cama.
 *
 * Vocabulario FHIR `Location`. Cuelga de la unidad de servicio, que a su vez
 * cuelga de la sede, asi que una cama sabe siempre a que servicio y a que
 * establecimiento pertenece.
 */
/**
 * Clasificacion de triaje de un episodio de emergencia.
 *
 * Se guarda como evento con su hora, no como columna del episodio: un paciente
 * puede reclasificarse si se deteriora, y el historial es lo que permite
 * auditar por que espero lo que espero. El nivel vigente es el ultimo.
 */
/**
 * Dispensacion de medicamento.
 *
 * Cuelga de la orden y del **episodio**, nunca de la cita: por eso sobrevive a
 * un traslado y desaparece la devolucion administrativa del legacy. Guarda lote
 * y costo unitario porque sin ellos no hay trazabilidad ni KPI en soles.
 */
export const medicationDispense = sqliteTable(
  "medication_dispense",
  {
    id: text("id").primaryKey(),
    medicationOrderId: text("medication_order_id")
      .notNull()
      .references(() => medicationOrder.id, { onDelete: "cascade" }),
    encounterId: text("encounter_id")
      .notNull()
      .references(() => encounter.id, { onDelete: "cascade" }),
    lotNumber: text("lot_number"),
    expiresAt: timestamp("expires_at"),
    /**
     * Qué producto comercial se entregó.
     *
     * La prescripción nombra un **principio activo**; farmacia entrega un
     * producto concreto, con su marca y su presentación. Eran dos cosas
     * distintas y solo constaba la primera: se sabía que salió «paracetamol
     * 500 mg» y no cuál de los treinta del mercado. Sin esto no hay
     * trazabilidad de lote hacia el paciente, y una alerta sanitaria sobre un
     * fabricante no se puede convertir en una lista de pacientes.
     */
    productName: text("product_name"),
    /**
     * Código SISMED del producto. **Nullable, y no por comodidad.**
     *
     * El padrón oficial no está cargado (GAP-MED-001). Un `NOT NULL` aquí
     * pararía a farmacia por un hueco de catálogo que no depende de este
     * equipo — el pecado exacto del sistema al que se está sustituyendo. La
     * exigencia sube por la escalera OFF/SOFT/HARD de
     * `config/master-data/medication-product-policy.v0.yaml`.
     */
    codigoSismed: text("codigo_sismed"),
    /**
     * De dónde salió la identificación del producto.
     *
     * **Es el campo que impide que un dato local se confunda con uno oficial.**
     * Sin él, un nombre tecleado a mano y un código del padrón se leen igual.
     * Todo lo dispensado antes de que existiera este concepto queda como
     * `NO_IDENTIFICADO`: no se retro-adivina (R—07, decisión C-2).
     */
    origenDato: text("origen_dato").notNull().default("NO_IDENTIFICADO"),
    /** Por qué se despachó sin código, cuando el modo lo exige. Tipificado. */
    sismedMissingReason: text("sismed_missing_reason"),
    quantity: integer("quantity").notNull(),
    unit: text("unit").notNull(),
    /** Costo unitario en centimos: entero, sin decimales que arrastrar. */
    unitCostCents: integer("unit_cost_cents").notNull().default(0),
    /** Cuanto se ha devuelto ya, para no recalcularlo en cada lectura. */
    returnedQuantity: integer("returned_quantity").notNull().default(0),
    /** `dispensed` | `partially_returned` | `returned`. */
    status: text("status").notNull().default("dispensed"),
    dispensedBy: text("dispensed_by")
      .notNull()
      .references(() => practitioner.id),
    dispensedAt: requiredTimestamp("dispensed_at"),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("dispense_order_idx").on(table.medicationOrderId),
    index("dispense_encounter_idx").on(table.encounterId, table.dispensedAt),
    index("dispense_status_idx").on(table.status, table.dispensedAt),
    index("dispense_lot_idx").on(table.lotNumber),
    // Para contar cuanta dispensacion sigue sin identificar, que es el
    // indicador que dice cuando se puede subir un peldaño de la escalera.
    index("dispense_origen_idx").on(table.origenDato),
  ]
);

/**
 * Devolucion de medicamento dispensado.
 *
 * `reason_code` viene del catalogo `medication-return-reasons.v0.yaml`, que **no
 * contiene causal administrativa** (R—03). `destination` separa lo que vuelve a
 * stock de lo que se destruye: solo lo segundo es desperdicio, y sin esa
 * distincion el KPI del proyecto contaria como perdida un reintegro intacto.
 */
export const medicationReturn = sqliteTable(
  "medication_return",
  {
    id: text("id").primaryKey(),
    dispenseId: text("dispense_id")
      .notNull()
      .references(() => medicationDispense.id, { onDelete: "cascade" }),
    quantity: integer("quantity").notNull(),
    reasonCode: text("reason_code").notNull(),
    reasonNote: text("reason_note"),
    /** `restock` | `destroy`. */
    destination: text("destination").notNull(),
    /** Centimos destruidos. Cero cuando vuelve a stock. */
    wastedCents: integer("wasted_cents").notNull().default(0),
    returnedBy: text("returned_by")
      .notNull()
      .references(() => practitioner.id),
    returnedAt: requiredTimestamp("returned_at"),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id),
    createdAt: createdAt(),
  },
  (table) => [
    index("return_dispense_idx").on(table.dispenseId),
    // El reporte de desperdicio: por motivo y periodo.
    index("return_reason_idx").on(table.reasonCode, table.returnedAt),
    index("return_destination_idx").on(table.destination, table.returnedAt),
  ]
);

export const triageAssessment = sqliteTable(
  "triage_assessment",
  {
    id: text("id").primaryKey(),
    encounterId: text("encounter_id")
      .notNull()
      .references(() => encounter.id, { onDelete: "cascade" }),
    /** `I` | `II` | `III` | `IV`. */
    priority: text("priority").notNull(),
    reasonText: text("reason_text").notNull(),
    /** Signos que sostienen la clasificacion, en texto libre. */
    vitalsNote: text("vitals_note"),
    assessedBy: text("assessed_by")
      .notNull()
      .references(() => practitioner.id),
    assessedAt: requiredTimestamp("assessed_at"),
    /** Momento en que un profesional toma al paciente. Detiene la espera. */
    startedCareAt: timestamp("started_care_at"),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id),
    createdAt: createdAt(),
  },
  (table) => [
    // La cola: clasificados de un episodio, mas reciente primero.
    index("triage_encounter_idx").on(table.encounterId, table.assessedAt),
    // Pendientes de atencion.
    index("triage_pending_idx").on(table.startedCareAt, table.priority),
  ]
);

export const location = sqliteTable(
  "location",
  {
    id: text("id").primaryKey(),
    siteId: text("site_id")
      .notNull()
      .references(() => site.id),
    serviceUnitId: text("service_unit_id").references(() => serviceUnit.id),
    /** Codigo operativo: «UCI-03», «CE-201». */
    code: text("code").notNull(),
    name: text("name").notNull(),
    /** `bed` | `room` | `ward` | `office`. */
    kind: text("kind").notNull().default("bed"),
    /** `available` | `occupied` | `maintenance` | `blocked`. */
    status: text("status").notNull().default("available"),
    active: integer("active", { mode: "boolean" }).default(true).notNull(),
    notes: text("notes"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("location_site_code_idx").on(table.siteId, table.code),
    index("location_unit_status_idx").on(table.serviceUnitId, table.status),
  ]
);

/**
 * Donde estuvo el paciente y cuando, dentro de un mismo episodio.
 *
 * Sin esta tabla un traslado sobrescribe `encounter.service_unit_id` y borra
 * que el paciente paso por urgencias. Con ella, el traslado es cerrar un tramo
 * y abrir el siguiente — nunca cerrar el episodio (R—02).
 *
 * Es tambien la materia prima de «tiempo hasta paciente en cama» y de la
 * prediccion de estancia: ambas necesitan la linea de tiempo real.
 */
/**
 * Historial de cobertura del episodio.
 *
 * La cobertura puede cambiar durante una hospitalización —se verifica el SIS a
 * los dos días, se rechaza la EPS, el paciente pasa a particular— y lo que se
 * facturó bajo cada una no se puede recalcular después. Se modela como tramos,
 * exactamente igual que la ubicación: la columna del episodio dice dónde está
 * ahora, y esta tabla dice por dónde ha pasado.
 *
 * Cambiar de cobertura **nunca cierra el episodio** ni abre otro. Es la misma
 * frontera que protege R—02 para el traslado: un cambio administrativo no
 * fragmenta la atención.
 */
/**
 * Incumplimientos conocidos de una invariante de dominio.
 *
 * Un hecho anterior a una regla es legítimo: R—07 prohíbe reescribir el pasado
 * para que encaje con una norma que no existía cuando ocurrió. Lo que **no** es
 * legítimo es que nadie pueda encontrarlo después.
 *
 * Esta tabla es la diferencia entre deuda declarada y deuda silenciosa. Lo que
 * está aquí sale del informe como conocido, con su motivo y la fecha en que la
 * regla entró; lo que no está, sale en rojo. Registrar una excepción es un acto
 * deliberado con nombre y fecha, no un `catch` que se traga el problema.
 */
export const complianceException = sqliteTable(
  "compliance_exception",
  {
    id: text("id").primaryKey(),
    /** Identificador de la invariante, tal como lo declara `DOMAIN_INVARIANTS`. */
    invariantId: text("invariant_id").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    /** `ANTERIOR_A_REGLA` u otro motivo tipificado. */
    reason: text("reason").notNull(),
    /**
     * Cuándo entró en vigor la regla que este hecho no cumple.
     *
     * Sin esta fecha no se puede distinguir «ocurrió antes» de «alguien lo
     * excusó», que es justo la distinción que hace honesta a la excepción.
     */
    ruleActivatedAt: requiredTimestamp("rule_activated_at"),
    note: text("note"),
    recordedBy: text("recorded_by").references(() => user.id),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("compliance_exception_unique_idx").on(
      table.invariantId,
      table.entityId
    ),
  ]
);

export const encounterCoveragePeriod = sqliteTable(
  "encounter_coverage_period",
  {
    id: text("id").primaryKey(),
    encounterId: text("encounter_id")
      .notNull()
      .references(() => encounter.id, { onDelete: "cascade" }),
    coverageId: text("coverage_id")
      .notNull()
      .references(() => coverage.id),
    startedAt: requiredTimestamp("started_at"),
    /** Nulo mientras es la cobertura vigente: es el tramo abierto. */
    endedAt: timestamp("ended_at"),
    /**
     * Por qué cambió. Obligatorio a partir del segundo tramo.
     *
     * Un cambio de financiador sin motivo es indistinguible de un error de
     * registro, y quien concilie la facturación un mes después no tiene forma
     * de saber cuál de los dos fue.
     */
    reason: text("reason"),
    recordedBy: text("recorded_by")
      .notNull()
      .references(() => user.id),
    createdAt: createdAt(),
  },
  (table) => [
    index("encounter_coverage_period_idx").on(
      table.encounterId,
      table.startedAt
    ),
    // El tramo abierto de un episodio se busca en cada lectura de la cobertura
    // vigente; sin este indice seria un recorrido de tabla por consulta.
    index("encounter_coverage_open_idx").on(table.encounterId, table.endedAt),
  ]
);

export const encounterLocation = sqliteTable(
  "encounter_location",
  {
    id: text("id").primaryKey(),
    encounterId: text("encounter_id")
      .notNull()
      .references(() => encounter.id, { onDelete: "cascade" }),
    serviceUnitId: text("service_unit_id")
      .notNull()
      .references(() => serviceUnit.id),
    /** Cama o sala concreta. Nulo cuando el servicio no gestiona camas. */
    locationId: text("location_id").references(() => location.id),
    startedAt: requiredTimestamp("started_at"),
    /** Nulo mientras el paciente sigue ahi: es el tramo vigente. */
    endedAt: timestamp("ended_at"),
    /** Motivo del traslado que abrio este tramo. */
    reason: text("reason"),
    recordedBy: text("recorded_by")
      .notNull()
      .references(() => user.id),
    createdAt: createdAt(),
  },
  (table) => [
    // La consulta que sostiene el timeline del episodio.
    index("encounter_location_encounter_idx").on(
      table.encounterId,
      table.startedAt
    ),
    // Censo: quien esta ahora en cada servicio.
    index("encounter_location_open_idx").on(table.serviceUnitId, table.endedAt),
    index("encounter_location_location_idx").on(table.locationId),
  ]
);

/**
 * Traspaso de responsabilidad clinica entre servicios.
 *
 * El traslado —`encounter_location`— mueve la cama; esto mueve **la
 * responsabilidad y lo que el que recibe necesita saber**. Son tablas
 * distintas a proposito: hoy el paciente llega a planta y lo que urgencias
 * sabia de el se pierde entre una nota suelta y la memoria de quien lo llevo.
 *
 * No cierra ni mueve nada. Es informacion sobre un cambio que ya ocurrio, y
 * por eso **nunca bloquea el traslado**: el paciente se mueve y el traspaso
 * queda pendiente para la unidad que recibe.
 */
export const careHandoff = sqliteTable(
  "care_handoff",
  {
    id: text("id").primaryKey(),
    encounterId: text("encounter_id")
      .notNull()
      .references(() => encounter.id, { onDelete: "cascade" }),
    fromServiceUnitId: text("from_service_unit_id")
      .notNull()
      .references(() => serviceUnit.id),
    toServiceUnitId: text("to_service_unit_id")
      .notNull()
      .references(() => serviceUnit.id),
    /** Quien entrega. Sin autor no hay responsabilidad que traspasar. */
    fromPractitionerId: text("from_practitioner_id")
      .notNull()
      .references(() => practitioner.id),
    /** Quien recibe. Nulo hasta que alguien lo acepta. */
    toPractitionerId: text("to_practitioner_id").references(
      () => practitioner.id
    ),
    /*
      Las cuatro partes de SBAR, cada una en su columna. Guardarlas juntas en
      un texto libre haria imposible saber si falta la evaluacion, que es
      justamente lo que se pierde en un traspaso apurado.
    */
    situation: text("situation").notNull(),
    background: text("background").notNull(),
    assessment: text("assessment").notNull(),
    recommendation: text("recommendation"),
    /** `pending` | `accepted` | `voided`. */
    status: text("status").notNull().default("pending"),
    deliveredAt: requiredTimestamp("delivered_at"),
    acceptedAt: timestamp("accepted_at"),
    /** Por que se anulo, cuando se anula. */
    voidedReason: text("voided_reason"),
    deliveredBy: text("delivered_by")
      .notNull()
      .references(() => user.id),
    acceptedBy: text("accepted_by").references(() => user.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("care_handoff_encounter_idx").on(
      table.encounterId,
      table.deliveredAt
    ),
    // La bandeja de la unidad que recibe: lo que tiene pendiente de aceptar.
    index("care_handoff_inbox_idx").on(
      table.toServiceUnitId,
      table.status,
      table.deliveredAt
    ),
  ]
);

export const referral = sqliteTable(
  "referral",
  {
    id: text("id").primaryKey(),
    patientId: text("patient_id")
      .notNull()
      .references(() => patient.id),
    originSiteId: text("origin_site_id")
      .notNull()
      .references(() => site.id),
    destinationSiteId: text("destination_site_id")
      .notNull()
      .references(() => site.id),
    /** Atencion de origen, si la referencia nace de una consulta. */
    originEncounterId: text("origin_encounter_id").references(
      () => encounter.id,
      { onDelete: "set null" }
    ),
    destinationServiceUnitId: text("destination_service_unit_id").references(
      () => serviceUnit.id
    ),
    requestedSpecialtyCode: text("requested_specialty_code"),
    requestedBy: text("requested_by")
      .notNull()
      .references(() => practitioner.id),
    requestedAt: requiredTimestamp("requested_at"),
    /** `emergencia` | `urgente` | `programada`. */
    priority: text("priority").notNull().default("programada"),
    reasonText: text("reason_text").notNull(),
    /** Resumen clinico que viaja con el paciente. Sin esto la sede destino
     * recibe un nombre y nada mas. */
    clinicalSummary: text("clinical_summary").notNull(),
    status: text("status").notNull().default("enviada"),
    decisionBy: text("decision_by").references(() => practitioner.id),
    decisionAt: timestamp("decision_at"),
    decisionNote: text("decision_note"),
    /** Cita creada en la sede destino, cuando se agenda desde la referencia. */
    resultingAppointmentId: text("resulting_appointment_id").references(
      () => appointment.id,
      { onDelete: "set null" }
    ),
    counterReferralSummary: text("counter_referral_summary"),
    counterReferredAt: timestamp("counter_referred_at"),
    counterReferredBy: text("counter_referred_by").references(
      () => practitioner.id
    ),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    // Bandeja de la sede destino: lo que tengo que responder.
    index("referral_destination_status_idx").on(
      table.destinationSiteId,
      table.status,
      table.requestedAt
    ),
    // Bandeja de origen: lo que envie y sigo esperando.
    index("referral_origin_status_idx").on(
      table.originSiteId,
      table.status,
      table.requestedAt
    ),
    index("referral_patient_idx").on(table.patientId, table.requestedAt),
    index("referral_encounter_idx").on(table.originEncounterId),
  ]
);

export const userPractitionerLink = sqliteTable(
  "user_practitioner_link",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    practitionerId: text("practitioner_id")
      .notNull()
      .references(() => practitioner.id),
    linkType: text("link_type").notNull().default("primary"),
    effectiveFrom: requiredTimestamp("effective_from"),
    effectiveTo: timestamp("effective_to"),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("user_practitioner_link_user_practitioner_idx").on(
      table.userId,
      table.practitionerId,
      table.linkType
    ),
    index("user_practitioner_link_user_active_idx").on(
      table.userId,
      table.effectiveTo
    ),
    index("user_practitioner_link_practitioner_active_idx").on(
      table.practitionerId,
      table.effectiveTo
    ),
  ]
);

export const practitionerRole = sqliteTable(
  "practitioner_role",
  {
    id: text("id").primaryKey(),
    practitionerId: text("practitioner_id")
      .notNull()
      .references(() => practitioner.id),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id),
    siteId: text("site_id").references(() => site.id),
    /**
     * Que FUNCION desempeña, no que profesion tiene ni en que se especializa.
     *
     * Se valida contra los roles clinicos de `permissions.ts` (`physician`,
     * `nurse`, `pharmacy`…). La siembra escribia aqui la especialidad
     * («Cardiologia») en un sitio y el servicio («Farmacia») en otro: tres
     * conceptos en una columna de texto libre, que es como se pierden los tres.
     */
    roleCode: text("role_code").notNull(),
    /**
     * Especialidad ejercida en este rol, contra `specialties.v0.yaml`.
     *
     * Vive aqui y no en `practitioner` a proposito: la misma persona puede
     * ejercer una especialidad en una organizacion y otra en otra, y es donde
     * la coloca FHIR (`PractitionerRole.specialty`) el dia que exista la capa
     * de interoperabilidad.
     *
     * Anulable porque no todo rol tiene especialidad: una enfermera asistencial
     * o un tecnico ejercen sin ella, y exigirla obligaria a inventarle una.
     */
    specialtyCode: text("specialty_code"),
    startAt: requiredTimestamp("start_at"),
    endAt: timestamp("end_at"),
  },
  (table) => [
    index("practitioner_role_lookup_idx").on(
      table.practitionerId,
      table.roleCode,
      table.endAt
    ),
    index("practitioner_role_specialty_idx").on(
      table.specialtyCode,
      table.endAt
    ),
  ]
);

export const clinicalRole = sqliteTable("clinical_role", {
  id: text("id").primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  scope: text("scope").notNull(),
});

export const permission = sqliteTable("permission", {
  id: text("id").primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
});

export const userClinicalRole = sqliteTable(
  "user_clinical_role",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    roleId: text("role_id")
      .notNull()
      .references(() => clinicalRole.id),
    siteId: text("site_id").references(() => site.id),
    effectiveFrom: requiredTimestamp("effective_from"),
    effectiveTo: timestamp("effective_to"),
  },
  (table) => [
    index("user_clinical_role_active_idx").on(table.userId, table.effectiveTo),
  ]
);

export const rolePermission = sqliteTable(
  "role_permission",
  {
    id: text("id").primaryKey(),
    roleId: text("role_id")
      .notNull()
      .references(() => clinicalRole.id),
    permissionId: text("permission_id")
      .notNull()
      .references(() => permission.id),
  },
  (table) => [
    uniqueIndex("role_permission_unique_idx").on(
      table.roleId,
      table.permissionId
    ),
  ]
);

export const patient = sqliteTable(
  "patient",
  {
    id: text("id").primaryKey(),
    primaryDocumentType: text("primary_document_type").notNull(),
    primaryDocumentNumber: text("primary_document_number").notNull(),
    firstName: text("first_name").notNull(),
    middleName: text("middle_name"),
    lastName1: text("last_name_1").notNull(),
    lastName2: text("last_name_2"),
    birthDate: integer("birth_date", { mode: "timestamp_ms" }).notNull(),
    sexAtBirth: text("sex_at_birth").notNull(),
    genderIdentity: text("gender_identity"),
    countryCode: text("country_code"),
    /**
     * UBIGEO del distrito de residencia, seis digitos INEI.
     *
     * Se llamaba `municipality_code`, que es la division colombiana. El
     * contenido lleva siendo peruano desde que entro el padron del INEI y se
     * valida contra el en `routers/patients.ts`; el nombre era lo unico que
     * seguia diciendo otra cosa.
     */
    ubigeoCode: text("ubigeo_code"),
    zoneCode: text("zone_code"),
    deceasedAt: timestamp("deceased_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("patient_primary_document_idx").on(
      table.primaryDocumentType,
      table.primaryDocumentNumber
    ),
    index("patient_birth_date_idx").on(table.birthDate),
    index("patient_ubigeo_idx").on(table.ubigeoCode),
  ]
);

export const patientIdentifier = sqliteTable(
  "patient_identifier",
  {
    id: text("id").primaryKey(),
    patientId: text("patient_id")
      .notNull()
      .references(() => patient.id, { onDelete: "cascade" }),
    identifierSystem: text("identifier_system").notNull(),
    identifierType: text("identifier_type").notNull(),
    identifierValue: text("identifier_value").notNull(),
    isCurrent: integer("is_current", { mode: "boolean" })
      .default(true)
      .notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("patient_identifier_system_value_idx").on(
      table.identifierSystem,
      table.identifierValue
    ),
  ]
);

export const patientContact = sqliteTable(
  "patient_contact",
  {
    id: text("id").primaryKey(),
    patientId: text("patient_id")
      .notNull()
      .references(() => patient.id, { onDelete: "cascade" }),
    contactType: text("contact_type").notNull(),
    fullName: text("full_name"),
    relationshipCode: text("relationship_code"),
    phone: text("phone"),
    email: text("email"),
    address: text("address"),
    isPrimary: integer("is_primary", { mode: "boolean" })
      .default(false)
      .notNull(),
  },
  (table) => [
    index("patient_contact_primary_idx").on(table.patientId, table.isPrimary),
  ]
);

export const payer = sqliteTable(
  "payer",
  {
    id: text("id").primaryKey(),
    payerType: text("payer_type").notNull(),
    name: text("name").notNull(),
    code: text("code").notNull(),
    status: text("status").notNull().default("active"),
  },
  (table) => [
    uniqueIndex("payer_type_code_idx").on(table.payerType, table.code),
  ]
);

export const coverage = sqliteTable(
  "coverage",
  {
    id: text("id").primaryKey(),
    patientId: text("patient_id")
      .notNull()
      .references(() => patient.id, { onDelete: "cascade" }),
    payerId: text("payer_id")
      .notNull()
      .references(() => payer.id),
    affiliateType: text("affiliate_type").notNull(),
    coveragePlanCode: text("coverage_plan_code"),
    policyNumber: text("policy_number"),
    effectiveFrom: requiredTimestamp("effective_from"),
    effectiveTo: timestamp("effective_to"),
  },
  (table) => [
    index("coverage_patient_active_idx").on(table.patientId, table.effectiveTo),
    index("coverage_plan_code_idx").on(table.coveragePlanCode),
  ]
);

export const encounter = sqliteTable(
  "encounter",
  {
    id: text("id").primaryKey(),
    patientId: text("patient_id")
      .notNull()
      .references(() => patient.id),
    siteId: text("site_id")
      .notNull()
      .references(() => site.id),
    serviceUnitId: text("service_unit_id")
      .notNull()
      .references(() => serviceUnit.id),
    encounterType: text("encounter_type", {
      enum: ["clinical", "documentary"],
    })
      .notNull()
      .default("clinical"),
    /**
     * Clase FHIR: AMB, EMER, IMP u OBSENC. Describe **como** se atiende, y es
     * el campo sobre el que se sostienen el traslado (R—02), el censo y R—04.
     */
    encounterClass: text("encounter_class").notNull(),
    /**
     * De donde viene el paciente cuando se le abre la atencion.
     *
     * Se queda —es un hecho asistencial— pero cambia de vocabulario: antes
     * `ViaIngresoUsuario` de SISPRO, ahora `admission_origins` de
     * `config/master-data/clinical-vocabularies.v0.yaml`. Los otros cuatro
     * campos que habia aqui solo servian al RIPS y se retiraron a
     * `legacy_rips_encounter_reporting`.
     */
    admissionSource: text("admission_source"),
    reasonForVisit: text("reason_for_visit").notNull(),
    startedAt: requiredTimestamp("started_at"),
    endedAt: timestamp("ended_at"),
    status: text("status").notNull(),
    /**
     * Egreso. Se guardan como columnas del episodio porque el alta ocurre una
     * sola vez y es terminal; el traslado, que puede repetirse, vive en
     * `encounter_location`. Confundirlos seria romper R—02.
     */
    dischargeDestination: text("discharge_destination"),
    dischargeNote: text("discharge_note"),
    dischargedBy: text("discharged_by"),
    vidaCode: text("vida_code"),
    /**
     * Cobertura vigente del episodio: quien lo paga.
     *
     * Antes se infería del paciente, y un paciente con dos coberturas producía
     * un episodio ambiguo: el reporte a SUSALUD, el FUA y la factura elegían
     * cada uno por su cuenta. Es el mismo acoplamiento implícito que el legacy
     * —información que cuelga del episodio colgando de otro sitio— y por eso
     * pasa a ser una referencia explícita.
     *
     * **Nullable a propósito, y no por comodidad.** Un paciente que llega
     * inconsciente a urgencias no tiene cobertura verificada; una `NOT NULL`
     * aquí impediría abrirle el episodio. Una regla de datos no puede impedir
     * atender, igual que no puede impedir despachar. La exigencia vive donde de
     * verdad importa: no se cierra un episodio sin cobertura, y sin ella no se
     * reporta.
     *
     * El histórico de cambios vive en `encounter_coverage_period`, igual que el
     * de ubicación: esta columna es el tramo vigente.
     */
    coverageId: text("coverage_id").references(() => coverage.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("encounter_coverage_idx").on(table.coverageId),
    index("encounter_patient_started_idx").on(table.patientId, table.startedAt),
    index("encounter_site_started_idx").on(table.siteId, table.startedAt),
    index("encounter_type_idx").on(table.encounterType),
  ]
);

export const encounterParticipant = sqliteTable(
  "encounter_participant",
  {
    id: text("id").primaryKey(),
    encounterId: text("encounter_id")
      .notNull()
      .references(() => encounter.id),
    practitionerId: text("practitioner_id")
      .notNull()
      .references(() => practitioner.id),
    participantRole: text("participant_role").notNull(),
    startedAt: requiredTimestamp("started_at"),
    endedAt: timestamp("ended_at"),
  },
  (table) => [
    index("encounter_participant_role_idx").on(
      table.encounterId,
      table.participantRole
    ),
  ]
);

export const clinicalDocument = sqliteTable(
  "clinical_document",
  {
    id: text("id").primaryKey(),
    patientId: text("patient_id")
      .notNull()
      .references(() => patient.id),
    encounterId: text("encounter_id")
      .notNull()
      .references(() => encounter.id),
    documentType: text("document_type").notNull(),
    status: text("status", {
      enum: ["draft", "signed", "corrected", "voided", "archived"],
    }).notNull(),
    currentVersionId: text("current_version_id"),
    voidedAt: timestamp("voided_at"),
    voidedByUserId: text("voided_by_user_id").references(() => user.id),
    voidReason: text("void_reason"),
    createdAt: createdAt(),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id),
  },
  (table) => [
    index("clinical_document_patient_type_created_idx").on(
      table.patientId,
      table.documentType,
      table.createdAt
    ),
  ]
);

export const clinicalDocumentVersion = sqliteTable(
  "clinical_document_version",
  {
    id: text("id").primaryKey(),
    documentId: text("document_id")
      .notNull()
      .references(() => clinicalDocument.id),
    versionNo: integer("version_no").notNull(),
    supersedesVersionId: text("supersedes_version_id"),
    authorPractitionerId: text("author_practitioner_id")
      .notNull()
      .references(() => practitioner.id),
    authorUserId: text("author_user_id")
      .notNull()
      .references(() => user.id),
    signedByUserId: text("signed_by_user_id").references(() => user.id),
    signedAt: timestamp("signed_at"),
    signedIpHash: text("signed_ip_hash"),
    signedUserAgent: text("signed_user_agent"),
    signatureHashSha256: text("signature_hash_sha256"),
    signatureMetadataJson: jsonText<JsonRecord>("signature_metadata_json"),
    correctionReason: text("correction_reason"),
    payloadJson: jsonText<JsonRecord>("payload_json").notNull(),
    textRendered: text("text_rendered"),
    hashSha256: text("hash_sha256").notNull(),
    isCurrent: integer("is_current", { mode: "boolean" })
      .default(false)
      .notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("clinical_document_version_unique_idx").on(
      table.documentId,
      table.versionNo
    ),
    index("clinical_document_version_current_idx").on(
      table.documentId,
      table.isCurrent
    ),
    index("clinical_document_version_hash_idx").on(table.hashSha256),
  ]
);

export const documentSection = sqliteTable(
  "document_section",
  {
    id: text("id").primaryKey(),
    documentVersionId: text("document_version_id")
      .notNull()
      .references(() => clinicalDocumentVersion.id),
    sectionCode: text("section_code").notNull(),
    sectionOrder: integer("section_order").notNull(),
    sectionPayloadJson: jsonText<JsonRecord>("section_payload_json").notNull(),
  },
  (table) => [
    uniqueIndex("document_section_version_code_idx").on(
      table.documentVersionId,
      table.sectionCode
    ),
  ]
);

export const diagnosis = sqliteTable(
  "diagnosis",
  {
    id: text("id").primaryKey(),
    encounterId: text("encounter_id")
      .notNull()
      .references(() => encounter.id, { onDelete: "cascade" }),
    documentVersionId: text("document_version_id").references(
      () => clinicalDocumentVersion.id,
      { onDelete: "cascade" }
    ),
    codeSystem: text("code_system").notNull(),
    code: text("code").notNull(),
    description: text("description").notNull(),
    /**
     * Con que grado de certeza se afirma el diagnostico: PRESUNTIVO,
     * DEFINITIVO o REPETIDO, segun `clinical-vocabularies.v0.yaml`.
     *
     * Se llamo `diagnosis_type` hasta la 0033, y al lado vivia una segunda
     * columna llamada `certainty` que no validaba nada y que la siembra
     * escribia constante a `"confirmed"`. Es decir: la columna con el nombre
     * correcto estaba muerta y la viva tenia el nombre equivocado. Se unifico
     * en una sola —esta—, que conserva el contenido validado y toma el nombre
     * que lo describe. La constante retirada vive en
     * `legacy_diagnosis_certainty`.
     *
     * No confundir con `rank`, que es otro eje: `rank = 1` es el diagnostico
     * principal del episodio. Principal y presuntivo son compatibles.
     */
    diagnosisCertainty: text("diagnosis_certainty").notNull(),
    catalogReferenceName: text("catalog_reference_name"),
    /** `1` = diagnostico principal del episodio. Eje distinto de la certeza. */
    rank: integer("rank"),
    onsetAt: timestamp("onset_at"),
  },
  (table) => [
    index("diagnosis_encounter_code_idx").on(
      table.encounterId,
      table.codeSystem,
      table.code
    ),
  ]
);

export const allergyIntolerance = sqliteTable(
  "allergy_intolerance",
  {
    id: text("id").primaryKey(),
    patientId: text("patient_id")
      .notNull()
      .references(() => patient.id, { onDelete: "cascade" }),
    substanceCode: text("substance_code").notNull(),
    codeSystem: text("code_system").notNull(),
    criticality: text("criticality"),
    reactionText: text("reaction_text"),
    status: text("status").notNull(),
    recordedAt: requiredTimestamp("recorded_at"),
    recordedBy: text("recorded_by").notNull(),
  },
  (table) => [
    index("allergy_patient_status_idx").on(table.patientId, table.status),
  ]
);

export const observation = sqliteTable(
  "observation",
  {
    id: text("id").primaryKey(),
    patientId: text("patient_id")
      .notNull()
      .references(() => patient.id, { onDelete: "cascade" }),
    encounterId: text("encounter_id")
      .notNull()
      .references(() => encounter.id, { onDelete: "cascade" }),
    documentVersionId: text("document_version_id").references(
      () => clinicalDocumentVersion.id,
      { onDelete: "cascade" }
    ),
    observationType: text("observation_type").notNull(),
    codeSystem: text("code_system"),
    code: text("code"),
    valueText: text("value_text"),
    /**
     * Magnitud de la observacion. Es `real` porque la clinica tiene decimales:
     * 36.5 °C, 68.4 kg, 7.2 % de HbA1c.
     *
     * Estuvo declarada `integer` desde el esquema fundacional. Conviene ser
     * exacto sobre lo que eso rompio y lo que no: SQLite aplica *afinidad*, no
     * tipo estricto, y una columna INTEGER solo convierte el valor cuando la
     * conversion no pierde nada. Un 37.8 no cabe en un entero sin perder el .8,
     * asi que SQLite lo dejo como REAL. **No hubo truncamiento**; se comprobo
     * fila a fila antes de migrar.
     *
     * Lo que si habia era una declaracion que mentia sobre su propio contenido
     * —la columna decia entero y guardaba 37.8— y una bomba de relojeria: esa
     * clemencia es de SQLite y de nadie mas. El dia que esta tabla viaje a
     * Postgres o pase por un `CAST`, el entero declarado deja de ser una
     * etiqueta y se convierte en una regla, y ahi si se pierde el decimal.
     * Se corrige ahora, con datos que aun caben en la memoria de quien los
     * escribio, y no el dia de la migracion de motor.
     */
    valueNum: real("value_num"),
    valueUnit: text("value_unit"),
    observedAt: requiredTimestamp("observed_at"),
    status: text("status").notNull(),
  },
  (table) => [
    index("observation_encounter_type_time_idx").on(
      table.encounterId,
      table.observationType,
      table.observedAt
    ),
  ]
);

export const procedureRecord = sqliteTable(
  "procedure_record",
  {
    id: text("id").primaryKey(),
    patientId: text("patient_id")
      .notNull()
      .references(() => patient.id, { onDelete: "cascade" }),
    encounterId: text("encounter_id")
      .notNull()
      .references(() => encounter.id, { onDelete: "cascade" }),
    /**
     * Codigo CPMS del procedimiento (MINSA, RM 550-2023).
     *
     * Se llamaba `cups_code`. El contenido dejo de ser CUPS cuando entro el
     * padron peruano, pero el nombre siguio afirmando un origen colombiano
     * durante toda una version: la columna mentia sobre lo que guardaba, que es
     * la peor forma de guardar un codigo.
     *
     * Se nombra por lo que es —el codigo del procedimiento— y no por el
     * catalogo del dia. El catalogo se declara aparte, en
     * `catalog_reference_name`, que es donde puede cambiar sin arrastrar un
     * ALTER TABLE detras.
     */
    procedureCode: text("procedure_code").notNull(),
    description: text("description").notNull(),
    catalogReferenceName: text("catalog_reference_name"),
    performedAt: timestamp("performed_at"),
    performerId: text("performer_id").references(() => practitioner.id),
    status: text("status").notNull(),
  },
  (table) => [
    index("procedure_encounter_code_idx").on(
      table.encounterId,
      table.procedureCode
    ),
  ]
);

/**
 * Historial inmutable de los registros clinicos estructurados (R—07).
 *
 * Un diagnostico se corregia con UPDATE y el valor anterior desaparecia. Aqui
 * cada estado queda guardado con su motivo, su autor y un hash que enlaza con
 * la revision anterior: se puede reconstruir que decia la historia en cualquier
 * momento, y una edicion retroactiva rompe la cadena de forma detectable.
 *
 * La fila viva (`diagnosis`, `observation`, `procedure_record`) sigue siendo la
 * proyeccion actual y conserva su `id`, para no invalidar las referencias que
 * ya apuntan a ella desde prescripciones y facturacion.
 */
export const clinicalRecordRevision = sqliteTable(
  "clinical_record_revision",
  {
    id: text("id").primaryKey(),
    entityType: text("entity_type", {
      enum: [
        "diagnosis",
        "observation",
        "procedure_record",
        "allergy_intolerance",
        "interconsultation",
      ],
    }).notNull(),
    entityId: text("entity_id").notNull(),
    /**
     * Episodio al que pertenece, para leer la historia por atencion.
     *
     * Sin `references()` desde la 0034, igual que `patientId` y los dos
     * autores. Aqui el `ON DELETE cascade` que habia era peor que en
     * `auditEvent`: estas filas van encadenadas por hash, asi que un borrado en
     * cascada no solo se llevaba versiones — cortaba la cadena por el medio y
     * dejaba las posteriores sin poder verificarse nunca mas. Una historia que
     * se puede borrar hacia atras no prueba que no se haya tocado.
     */
    encounterId: text("encounter_id"),
    /** Sin `references()`: ver `encounterId`. */
    patientId: text("patient_id").notNull(),
    revisionNo: integer("revision_no").notNull(),
    /** Campos que cambiaron respecto de la revision anterior, separados por coma. */
    changedFields: text("changed_fields"),
    /** Obligatorio a partir de la segunda revision: por que se corrige. */
    changeReason: text("change_reason"),
    payloadJson: jsonText<JsonRecord>("payload_json").notNull(),
    hashSha256: text("hash_sha256").notNull(),
    previousHashSha256: text("previous_hash_sha256"),
    /** Sin `references()`: ver `encounterId`. */
    authorUserId: text("author_user_id").notNull(),
    /** Sin `references()`: ver `encounterId`. */
    authorPractitionerId: text("author_practitioner_id"),
    occurredAt: requiredTimestamp("occurred_at"),
  },
  (table) => [
    uniqueIndex("clinical_record_revision_unique_idx").on(
      table.entityType,
      table.entityId,
      table.revisionNo
    ),
    index("clinical_record_revision_entity_idx").on(
      table.entityType,
      table.entityId
    ),
    index("clinical_record_revision_encounter_idx").on(
      table.encounterId,
      table.occurredAt
    ),
  ]
);

/**
 * Gobernanza de sugerencias de IA.
 *
 * Registra la terna completa: que propuso el modelo, con que modelo y version,
 * y **que decidio la persona que lo reviso**. Sin esa ultima parte no se puede
 * distinguir un modelo util de uno que se ignora, ni saber —cuando un dato
 * erroneo llega a la historia— si lo introdujo el modelo o quien lo acepto.
 *
 * No guarda la entrada en crudo: un documento clinico copiado aqui duplicaria
 * datos personales en un almacen con otra retencion y otro control de acceso.
 * `input_digest` permite comprobar que dos ejecuciones vieron lo mismo, y
 * `input_summary_json` guarda lo estructural —archivo, paginas, tamaño— que
 * basta para investigar un caso.
 */
export const aiSuggestion = sqliteTable(
  "ai_suggestion",
  {
    id: text("id").primaryKey(),
    surface: text("surface", {
      enum: ["patient_autofill", "document_summary", "assistant_chat"],
    }).notNull(),
    modelProvider: text("model_provider").notNull(),
    modelId: text("model_id").notNull(),
    /** Version del prompt: sin ella, un cambio de prompt es invisible. */
    promptVersion: text("prompt_version").notNull(),
    patientId: text("patient_id").references(() => patient.id, {
      onDelete: "cascade",
    }),
    encounterId: text("encounter_id").references(() => encounter.id, {
      onDelete: "cascade",
    }),
    subjectType: text("subject_type"),
    subjectId: text("subject_id"),
    inputDigest: text("input_digest").notNull(),
    inputSummaryJson: jsonText<JsonRecord>("input_summary_json"),
    proposedJson: jsonText<JsonRecord>("proposed_json").notNull(),
    decision: text("decision", {
      enum: ["pending", "accepted", "edited", "rejected"],
    })
      .notNull()
      .default("pending"),
    acceptedFields: text("accepted_fields"),
    editedFields: text("edited_fields"),
    discardedFields: text("discarded_fields"),
    decidedByUserId: text("decided_by_user_id").references(() => user.id),
    decidedAt: timestamp("decided_at"),
    latencyMs: integer("latency_ms"),
    createdAt: createdAt(),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id),
  },
  (table) => [
    index("ai_suggestion_surface_created_idx").on(
      table.surface,
      table.createdAt
    ),
    index("ai_suggestion_decision_idx").on(table.surface, table.decision),
    index("ai_suggestion_patient_idx").on(table.patientId, table.createdAt),
  ]
);

export const medicationOrder = sqliteTable(
  "medication_order",
  {
    id: text("id").primaryKey(),
    patientId: text("patient_id")
      .notNull()
      .references(() => patient.id, { onDelete: "cascade" }),
    encounterId: text("encounter_id")
      .notNull()
      .references(() => encounter.id, { onDelete: "cascade" }),
    diagnosisId: text("diagnosis_id").references(() => diagnosis.id, {
      onDelete: "cascade",
    }),
    prescriberId: text("prescriber_id")
      .notNull()
      .references(() => practitioner.id),
    genericName: text("generic_name").notNull(),
    atcCode: text("atc_code"),
    concentration: text("concentration").notNull(),
    dosageForm: text("dosage_form").notNull(),
    dose: text("dose").notNull(),
    doseUnit: text("dose_unit"),
    routeCode: text("route_code").notNull(),
    frequencyText: text("frequency_text").notNull(),
    durationText: text("duration_text").notNull(),
    quantityTotal: text("quantity_total").notNull(),
    validUntil: timestamp("valid_until"),
    indications: text("indications"),
    status: text("status").notNull(),
    signedAt: requiredTimestamp("signed_at"),
    /**
     * Resultado del cotejo contra las alergias activas del paciente:
     * `clear`, `unverifiable` u `overridden`.
     *
     * Se persiste y no se recalcula al leer porque lo que importa no es lo que
     * el cotejo diria hoy, sino lo que el sistema comprobo —o no pudo
     * comprobar— en el momento de firmar. Si se recalculara, codificar la
     * alergia manana cambiaria retroactivamente lo que consta que se verifico.
     */
    allergyCheckStatus: text("allergy_check_status").notNull().default("clear"),
    /** Alergias que coincidieron, o las que quedaron sin comprobar. */
    allergyCheckDetail: text("allergy_check_detail"),
    /** Justificacion clinica para prescribir pese al aviso. */
    allergyOverrideReason: text("allergy_override_reason"),
    /**
     * Resultado del cotejo de interacciones: `clear`, `unverifiable`,
     * `flagged` (interaccion moderada, registrada) u `overridden` (alta,
     * autorizada con justificacion).
     *
     * Se persiste por lo mismo que el de alergia: lo que consta no es lo que el
     * catalogo diria hoy, sino lo que se comprobo al firmar. El catalogo de
     * interacciones va a crecer, y ese crecimiento no debe reescribir hacia
     * atras lo que se verifico.
     */
    interactionCheckStatus: text("interaction_check_status")
      .notNull()
      .default("clear"),
    /** Interacciones encontradas, o lo que quedo sin comprobar. */
    interactionCheckDetail: text("interaction_check_detail"),
    /** Justificacion clinica para prescribir pese a una interaccion alta. */
    interactionOverrideReason: text("interaction_override_reason"),
    /**
     * Posologia estructurada: cantidad por toma, su unidad y tomas al dia.
     *
     * No sustituye a `dose`, `doseUnit` ni `frequencyText`, que siguen siendo lo
     * que lee quien administra. Existen porque una frase no se puede sumar: los
     * datos reales guardaban `dose: "1"` y `doseUnit: "tableta"` —una cuenta de
     * comprimidos, no una cantidad de farmaco—, con lo que no habia forma de
     * saber cuanto principio activo recibia el paciente al dia.
     *
     * Son opcionales a proposito. Exigirlas bloquearia la prescripcion de todo
     * lo que no se deja medir asi —una nebulizacion, una crema—, y una receta
     * que no se puede firmar se acaba firmando por otro sitio. Sin ellas el
     * cotejo devuelve `unverifiable`, que es la verdad.
     */
    doseAmount: real("dose_amount"),
    doseAmountUnit: text("dose_amount_unit"),
    dosesPerDay: integer("doses_per_day"),
    /**
     * Resultado del cotejo de dosis maxima diaria: `clear`, `unverifiable` u
     * `overridden`.
     *
     * Se persiste por lo mismo que los otros dos cotejos: lo que consta no es lo
     * que el catalogo diria hoy, sino lo que se comprobo al firmar.
     */
    maxDoseCheckStatus: text("max_dose_check_status")
      .notNull()
      .default("unverifiable"),
    /** El exceso encontrado, o el motivo por el que no se pudo comprobar. */
    maxDoseCheckDetail: text("max_dose_check_detail"),
    /** Justificacion clinica para prescribir por encima del techo diario. */
    maxDoseOverrideReason: text("max_dose_override_reason"),
  },
  (table) => [
    index("medication_order_encounter_prescriber_idx").on(
      table.encounterId,
      table.prescriberId,
      table.signedAt
    ),
  ]
);

export const medicationAdministration = sqliteTable(
  "medication_administration",
  {
    id: text("id").primaryKey(),
    medicationOrderId: text("medication_order_id")
      .notNull()
      .references(() => medicationOrder.id, { onDelete: "cascade" }),
    administeredAt: requiredTimestamp("administered_at"),
    administeredBy: text("administered_by")
      .notNull()
      .references(() => practitioner.id),
    doseAdministered: text("dose_administered"),
    status: text("status").notNull(),
    reasonNotAdministered: text("reason_not_administered"),
  },
  (table) => [
    index("med_admin_order_time_idx").on(
      table.medicationOrderId,
      table.administeredAt
    ),
  ]
);

export const serviceRequest = sqliteTable(
  "service_request",
  {
    id: text("id").primaryKey(),
    patientId: text("patient_id")
      .notNull()
      .references(() => patient.id, { onDelete: "cascade" }),
    encounterId: text("encounter_id")
      .notNull()
      .references(() => encounter.id, { onDelete: "cascade" }),
    requestType: text("request_type").notNull(),
    requestCode: text("request_code").notNull(),
    priority: text("priority").notNull(),
    requestedBy: text("requested_by")
      .notNull()
      .references(() => practitioner.id),
    requestedAt: requiredTimestamp("requested_at"),
    status: text("status").notNull(),
  },
  (table) => [
    index("service_request_encounter_type_status_idx").on(
      table.encounterId,
      table.requestType,
      table.status
    ),
  ]
);

export const diagnosticReport = sqliteTable(
  "diagnostic_report",
  {
    id: text("id").primaryKey(),
    requestId: text("request_id")
      .notNull()
      .references(() => serviceRequest.id, { onDelete: "cascade" }),
    encounterId: text("encounter_id")
      .notNull()
      .references(() => encounter.id, { onDelete: "cascade" }),
    reportType: text("report_type").notNull(),
    issuedAt: requiredTimestamp("issued_at"),
    conclusionText: text("conclusion_text"),
    performerOrgId: text("performer_org_id").references(() => organization.id),
    status: text("status").notNull(),
  },
  (table) => [
    index("diagnostic_report_request_issued_idx").on(
      table.requestId,
      table.issuedAt
    ),
  ]
);

export const interconsultation = sqliteTable(
  "interconsultation",
  {
    id: text("id").primaryKey(),
    encounterId: text("encounter_id")
      .notNull()
      .references(() => encounter.id, { onDelete: "cascade" }),
    requestedSpecialty: text("requested_specialty").notNull(),
    requestedBy: text("requested_by")
      .notNull()
      .references(() => practitioner.id),
    requestedAt: requiredTimestamp("requested_at"),
    reasonText: text("reason_text").notNull(),
    responseDocumentId: text("response_document_id").references(
      () => clinicalDocument.id
    ),
    status: text("status").notNull(),
  },
  (table) => [
    index("interconsultation_encounter_status_idx").on(
      table.encounterId,
      table.status
    ),
  ]
);

export const incapacityCertificate = sqliteTable(
  "incapacity_certificate",
  {
    id: text("id").primaryKey(),
    patientId: text("patient_id")
      .notNull()
      .references(() => patient.id, { onDelete: "cascade" }),
    encounterId: text("encounter_id")
      .notNull()
      .references(() => encounter.id, { onDelete: "cascade" }),
    issuedBy: text("issued_by")
      .notNull()
      .references(() => practitioner.id),
    issuedAt: requiredTimestamp("issued_at"),
    startDate: integer("start_date", { mode: "timestamp_ms" }).notNull(),
    endDate: integer("end_date", { mode: "timestamp_ms" }).notNull(),
    conceptText: text("concept_text").notNull(),
    destinationEntity: text("destination_entity"),
    signedAt: requiredTimestamp("signed_at"),
  },
  (table) => [
    index("incapacity_patient_issued_idx").on(table.patientId, table.issuedAt),
  ]
);

export const consentRecord = sqliteTable(
  "consent_record",
  {
    id: text("id").primaryKey(),
    patientId: text("patient_id")
      .notNull()
      .references(() => patient.id, { onDelete: "cascade" }),
    encounterId: text("encounter_id").references(() => encounter.id, {
      onDelete: "cascade",
    }),
    consentType: text("consent_type").notNull(),
    procedureCode: text("procedure_code"),
    decision: text("decision").notNull(),
    grantedByPersonName: text("granted_by_person_name").notNull(),
    representativeRelationship: text("representative_relationship"),
    signedAt: requiredTimestamp("signed_at"),
    expiresAt: timestamp("expires_at"),
    documentVersionId: text("document_version_id").references(
      () => clinicalDocumentVersion.id,
      { onDelete: "cascade" }
    ),
    revokedAt: timestamp("revoked_at"),
  },
  (table) => [
    index("consent_patient_type_signed_idx").on(
      table.patientId,
      table.consentType,
      table.signedAt
    ),
  ]
);

export const dataDisclosureAuthorization = sqliteTable(
  "data_disclosure_authorization",
  {
    id: text("id").primaryKey(),
    patientId: text("patient_id")
      .notNull()
      .references(() => patient.id, { onDelete: "cascade" }),
    thirdPartyName: text("third_party_name").notNull(),
    purposeCode: text("purpose_code").notNull(),
    scopeJson: jsonText<JsonRecord>("scope_json").notNull(),
    grantedAt: requiredTimestamp("granted_at"),
    expiresAt: timestamp("expires_at"),
    revokedAt: timestamp("revoked_at"),
    legalBasis: text("legal_basis").notNull(),
  },
  (table) => [
    index("data_disclosure_patient_expiry_idx").on(
      table.patientId,
      table.expiresAt
    ),
  ]
);

export const binaryObject = sqliteTable(
  "binary_object",
  {
    id: text("id").primaryKey(),
    storageLocator: text("storage_locator").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    hashSha256: text("hash_sha256").notNull().unique(),
    encryptedKeyRef: text("encrypted_key_ref").notNull(),
    createdAt: createdAt(),
    retentionClass: text("retention_class").notNull(),
  },
  (table) => [
    index("binary_object_retention_class_idx").on(table.retentionClass),
  ]
);

export const attachmentLink = sqliteTable(
  "attachment_link",
  {
    id: text("id").primaryKey(),
    binaryId: text("binary_id")
      .notNull()
      .references(() => binaryObject.id, { onDelete: "cascade" }),
    linkedEntityType: text("linked_entity_type").notNull(),
    linkedEntityId: text("linked_entity_id").notNull(),
    title: text("title").notNull(),
    classification: text("classification").notNull(),
    capturedAt: requiredTimestamp("captured_at"),
  },
  (table) => [
    index("attachment_link_entity_idx").on(
      table.linkedEntityType,
      table.linkedEntityId
    ),
  ]
);

export const billingItem = sqliteTable(
  "billing_item",
  {
    id: text("id").primaryKey(),
    encounterId: text("encounter_id")
      .notNull()
      .references(() => encounter.id, { onDelete: "cascade" }),
    payerId: text("payer_id")
      .notNull()
      .references(() => payer.id),
    serviceType: text("service_type").notNull(),
    serviceCode: text("service_code").notNull(),
    serviceId: text("service_id"),
    description: text("description"),
    quantity: integer("quantity").notNull().default(1),
    unitValue: text("unit_value").notNull(),
    totalValue: text("total_value").notNull(),
    createdAt: requiredTimestamp("created_at"),
  },
  (table) => [
    index("billing_item_encounter_idx").on(table.encounterId),
    index("billing_item_payer_idx").on(table.payerId),
    index("billing_item_service_idx").on(table.serviceType, table.serviceCode),
  ]
);

export const ihceBundle = sqliteTable(
  "ihce_bundle",
  {
    id: text("id").primaryKey(),
    encounterId: text("encounter_id")
      .notNull()
      .references(() => encounter.id, { onDelete: "cascade" }),
    bundleType: text("bundle_type").notNull(),
    bundleJson: jsonText<JsonRecord>("bundle_json").notNull(),
    generatedAt: requiredTimestamp("generated_at"),
    sentAt: timestamp("sent_at"),
    responseCode: text("response_code"),
    vidaCode: text("vida_code"),
    status: text("status").notNull(),
  },
  (table) => [
    index("ihce_bundle_encounter_status_idx").on(
      table.encounterId,
      table.status
    ),
  ]
);

/**
 * Rastro de acceso y de accion, encadenado por hash.
 *
 * SIN CLAVES FORANEAS, Y ES DELIBERADO (0034).
 *
 * Hasta la 0034, `patient_id` y `encounter_id` declaraban `ON DELETE cascade`.
 * Leido literalmente eso decia: «cuando se borre un paciente, destruye tambien
 * la prueba de quien accedio a el». Es lo contrario de para lo que existe un
 * registro de auditoria. Que no hubiera explotado era casualidad —la unica ruta
 * que borra pacientes es la siembra, y la siembra apaga las claves justo
 * antes—; una purga de retencion o un borrado bajo la Ley 29733 con las claves
 * encendidas se habria llevado el rastro por delante sin que nadie lo notara.
 *
 * Los identificadores se guardan como DATO, no como referencia. «El usuario U
 * consulto al paciente P el dia D» sigue siendo cierto despues de que P se
 * borre, y esa es justo la fila que hay que poder enseñar.
 *
 * Es el mismo razonamiento que `schema/legacy-rips.ts` aplica al legado: una
 * clave foranea hacia el dominio activo es una correa. Aqui la correa ademas
 * tiraba en la direccion equivocada.
 */
export const auditEvent = sqliteTable(
  "audit_event",
  {
    id: integer("id").primaryKey(),
    /** Id del paciente afectado. Sin `references()`: ver cabecera. */
    patientId: text("patient_id"),
    /** Id del episodio afectado. Sin `references()`: ver cabecera. */
    encounterId: text("encounter_id"),
    /** Id del usuario que actuo. Sin `references()`: ver cabecera. */
    userId: text("user_id").notNull(),
    actionCode: text("action_code").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    occurredAt: requiredTimestamp("occurred_at"),
    channel: text("channel").notNull(),
    ipHash: text("ip_hash"),
    resultCode: text("result_code").notNull(),
    reasonCode: text("reason_code"),
    sequenceNumber: integer("sequence_number").notNull(),
    previousHashSha256: text("previous_hash_sha256"),
    chainHashSha256: text("chain_hash_sha256"),
  },
  (table) => [
    index("audit_event_patient_time_idx").on(table.patientId, table.occurredAt),
    index("audit_event_user_time_idx").on(table.userId, table.occurredAt),
    index("audit_event_action_time_idx").on(table.actionCode, table.occurredAt),
    uniqueIndex("audit_event_sequence_unique_idx").on(table.sequenceNumber),
  ]
);

export const appointment = sqliteTable(
  "appointment",
  {
    id: text("id").primaryKey(),
    patientId: text("patient_id")
      .notNull()
      .references(() => patient.id),
    practitionerId: text("practitioner_id").references(() => practitioner.id),
    siteId: text("site_id")
      .notNull()
      .references(() => site.id),
    serviceUnitId: text("service_unit_id").references(() => serviceUnit.id),
    scheduledAt: requiredTimestamp("scheduled_at"),
    durationMinutes: integer("duration_minutes").notNull().default(30),
    status: text("status").notNull().default("scheduled"),
    reason: text("reason").notNull(),
    notes: text("notes"),
    encounterId: text("encounter_id").references(() => encounter.id, {
      onDelete: "cascade",
    }),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id),
    /**
     * «primera vez» o «control». No es cosmetica: la consulta inicial y la de
     * control son actos distintos —tiempo distinto, codigo CPMS distinto, tarifa
     * distinta— y ponerla mal desvia la facturacion y el indicador de
     * continuidad. Se sugiere a partir del historial del paciente y quien
     * agenda puede corregirla.
     */
    visitType: text("visit_type"),
    /**
     * Cómo llegó la cita a la agenda: `grid` desde un cupo publicado,
     * `extemporaneous` registrada fuera de la parrilla.
     *
     * No es una etiqueta de calidad. Registrar a posteriori una cita pactada
     * por teléfono o en mostrador es operación normal de hospital, y cerrarle
     * la puerta obligaría a inventar una parrilla falsa para poder anotar algo
     * que de verdad pasó. Lo que no puede ser es que no se distinga: sin esta
     * columna, la capacidad publicada y la agenda real divergen en silencio y
     * nadie puede medir cuánta agenda se está llevando por fuera.
     */
    bookingOrigin: text("booking_origin").notNull().default("grid"),
    /**
     * Por qué fue fuera de parrilla. Tipificado, como el sobrecupo.
     *
     * **Vocabulario operativo interno, no regulatorio**: no son códigos MINSA
     * ni SUSALUD. Una nota libre aquí haría el campo incontable, que es tanto
     * como no tenerlo.
     */
    extemporaneousReason: text("extemporaneous_reason"),
    /**
     * Citas de una misma serie (un ciclo de fisioterapia, controles mensuales)
     * comparten este identificador. Permite verlas juntas y cancelar el resto
     * cuando el paciente abandona el tratamiento.
     */
    seriesId: text("series_id"),
    /** Posicion dentro de la serie, empezando en 1. */
    seriesIndex: integer("series_index"),
    /**
     * Cuando el paciente llego al mostrador.
     *
     * Sin este sello no se puede saber cuanto lleva esperando nadie: el estado
     * decia «en sala» pero no desde cuando, y la hora de la cita no vale —un
     * paciente puede llegar media hora antes o veinte minutos tarde—. Es el
     * dato del que sale el tiempo de espera, que es de los pocos indicadores
     * que se miran a media mañana y no a fin de mes.
     */
    arrivedAt: timestamp("arrived_at"),
    cancelledAt: timestamp("cancelled_at"),
    cancelledReason: text("cancelled_reason"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("appointment_patient_scheduled_idx").on(
      table.patientId,
      table.scheduledAt
    ),
    index("appointment_practitioner_scheduled_idx").on(
      table.practitionerId,
      table.scheduledAt
    ),
    index("appointment_site_scheduled_idx").on(table.siteId, table.scheduledAt),
    index("appointment_status_scheduled_idx").on(
      table.status,
      table.scheduledAt
    ),
    index("appointment_encounter_idx").on(table.encounterId),
  ]
);

export const retentionRecord = sqliteTable(
  "retention_record",
  {
    id: text("id").primaryKey(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    retentionClass: text("retention_class").notNull(),
    triggerDate: integer("trigger_date", { mode: "timestamp_ms" }).notNull(),
    disposalEligibilityDate: integer("disposal_eligibility_date", {
      mode: "timestamp_ms",
    }),
    legalHoldFlag: integer("legal_hold_flag", { mode: "boolean" })
      .default(false)
      .notNull(),
  },
  (table) => [
    index("retention_disposal_hold_idx").on(
      table.disposalEligibilityDate,
      table.legalHoldFlag
    ),
  ]
);

export const legalHold = sqliteTable(
  "legal_hold",
  {
    id: text("id").primaryKey(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    reason: text("reason").notNull(),
    referenceNumber: text("reference_number"),
    placedAt: integer("placed_at", { mode: "timestamp_ms" }).notNull(),
    placedByUserId: text("placed_by_user_id")
      .notNull()
      .references(() => user.id),
    liftedAt: integer("lifted_at", { mode: "timestamp_ms" }),
    liftedByUserId: text("lifted_by_user_id").references(() => user.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("legal_hold_entity_idx").on(table.entityType, table.entityId),
    index("legal_hold_active_idx").on(table.liftedAt),
  ]
);

export const patientCopyRequest = sqliteTable(
  "patient_copy_request",
  {
    id: text("id").primaryKey(),
    patientId: text("patient_id").notNull(),
    patientName: text("patient_name").notNull(),
    scope: text("scope").notNull(),
    deliveryChannel: text("delivery_channel").notNull(),
    requester: text("requester").notNull(),
    legalBasis: text("legal_basis").notNull(),
    notes: text("notes"),
    status: text("status").notNull().default("Recibida"),
    preparedAt: timestamp("prepared_at"),
    deliveredAt: timestamp("delivered_at"),
    deliveredByUserId: text("delivered_by_user_id").references(() => user.id),
    exportHashSha256: text("export_hash_sha256"),
    exportStorageKey: text("export_storage_key"),
    deliveryEvidenceJson: jsonText<JsonRecord>("delivery_evidence_json"),
    createdAt: requiredTimestamp("created_at").default(
      sql`(cast(unixepoch('subsecond') * 1000 as integer))`
    ),
    deadline: requiredTimestamp("deadline"),
  },
  (table) => [
    index("pcr_patient_idx").on(table.patientId),
    index("pcr_status_idx").on(table.status),
    index("pcr_deadline_idx").on(table.deadline),
  ]
);

export const patientDocument = sqliteTable(
  "patient_document",
  {
    id: text("id").primaryKey(),
    patientId: text("patient_id")
      .notNull()
      .references(() => patient.id, { onDelete: "cascade" }),
    originalFileName: text("original_file_name").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    storageKey: text("storage_key").notNull(),
    uploadedByUserId: text("uploaded_by_user_id").references(() => user.id),
    status: text("status").notNull().default("pending"),
    summaryText: text("summary_text"),
    summaryJson: jsonText<JsonRecord>("summary_json"),
    extractedText: text("extracted_text"),
    errorMessage: text("error_message"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("patient_document_patient_idx").on(table.patientId),
    index("patient_document_status_idx").on(table.status),
    index("patient_document_uploaded_by_idx").on(table.uploadedByUserId),
  ]
);

export const patientRelations = relations(patient, ({ many }) => ({
  identifiers: many(patientIdentifier),
  contacts: many(patientContact),
  coverages: many(coverage),
  encounters: many(encounter),
  clinicalDocuments: many(clinicalDocument),
  patientDocuments: many(patientDocument),
}));

export const practitionerRelations = relations(practitioner, ({ many }) => ({
  userLinks: many(userPractitionerLink),
  organizationRoles: many(practitionerRole),
  encounterParticipations: many(encounterParticipant),
}));

export const userPractitionerLinkRelations = relations(
  userPractitionerLink,
  ({ one }) => ({
    user: one(user, {
      fields: [userPractitionerLink.userId],
      references: [user.id],
    }),
    practitioner: one(practitioner, {
      fields: [userPractitionerLink.practitionerId],
      references: [practitioner.id],
    }),
  })
);

export const encounterRelations = relations(encounter, ({ many, one }) => ({
  patient: one(patient, {
    fields: [encounter.patientId],
    references: [patient.id],
  }),
  site: one(site, {
    fields: [encounter.siteId],
    references: [site.id],
  }),
  serviceUnit: one(serviceUnit, {
    fields: [encounter.serviceUnitId],
    references: [serviceUnit.id],
  }),
  participants: many(encounterParticipant),
  clinicalDocuments: many(clinicalDocument),
  diagnoses: many(diagnosis),
  observations: many(observation),
  medicationOrders: many(medicationOrder),
  billingItems: many(billingItem),
}));

export const clinicalDocumentRelations = relations(
  clinicalDocument,
  ({ many, one }) => ({
    patient: one(patient, {
      fields: [clinicalDocument.patientId],
      references: [patient.id],
    }),
    encounter: one(encounter, {
      fields: [clinicalDocument.encounterId],
      references: [encounter.id],
    }),
    versions: many(clinicalDocumentVersion),
  })
);

export const clinicalDocumentVersionRelations = relations(
  clinicalDocumentVersion,
  ({ many, one }) => ({
    document: one(clinicalDocument, {
      fields: [clinicalDocumentVersion.documentId],
      references: [clinicalDocument.id],
    }),
    authorPractitioner: one(practitioner, {
      fields: [clinicalDocumentVersion.authorPractitionerId],
      references: [practitioner.id],
    }),
    sections: many(documentSection),
  })
);

export const appointmentRelations = relations(appointment, ({ one }) => ({
  patient: one(patient, {
    fields: [appointment.patientId],
    references: [patient.id],
  }),
  practitioner: one(practitioner, {
    fields: [appointment.practitionerId],
    references: [practitioner.id],
  }),
  site: one(site, {
    fields: [appointment.siteId],
    references: [site.id],
  }),
  serviceUnit: one(serviceUnit, {
    fields: [appointment.serviceUnitId],
    references: [serviceUnit.id],
  }),
  encounter: one(encounter, {
    fields: [appointment.encounterId],
    references: [encounter.id],
  }),
}));

export const patientDocumentRelations = relations(
  patientDocument,
  ({ one }) => ({
    patient: one(patient, {
      fields: [patientDocument.patientId],
      references: [patient.id],
    }),
    uploadedBy: one(user, {
      fields: [patientDocument.uploadedByUserId],
      references: [user.id],
    }),
  })
);

/**
 * Bandeja de avisos al paciente (patron outbox).
 *
 * No hay proveedor de SMS ni de correo configurado, y eso NO impide que la
 * bandeja sirva: el mensaje queda redactado y con destinatario, asi que el
 * mostrador puede leerlo y llamar. Muchas IPS operan exactamente asi. Cuando se
 * conecte un proveedor, el despachador ya tiene donde engancharlo y el
 * historial de lo que se intento no se pierde.
 *
 * Guardar el texto renderizado —y no solo la plantilla— es deliberado: si
 * manana cambia la redaccion, lo que se le dijo al paciente en su momento sigue
 * siendo lo que dice esta fila.
 */
/**
 * Aviso al personal: trabajo que un servicio tiene pendiente.
 *
 * `notification` es para el paciente —recordatorios por SMS o correo, con su
 * bandeja de salida y sus reintentos—. Esto es lo contrario: nadie sale del
 * sistema y el destinatario es **un servicio**, no una persona, porque quien
 * lo atiende es quien este de turno.
 *
 * Un aviso no se cierra porque alguien lo lea, sino cuando el hecho que lo
 * provoco deja de ser cierto: el de un traspaso pendiente se apaga al
 * aceptarlo. Una bandeja que se vacia leyendo se vacia sola el primer dia y
 * deja de decir nada el segundo.
 */
export const staffAlert = sqliteTable(
  "staff_alert",
  {
    id: text("id").primaryKey(),
    siteId: text("site_id")
      .notNull()
      .references(() => site.id),
    /** A quien va. Nulo significa toda la sede. */
    serviceUnitId: text("service_unit_id").references(() => serviceUnit.id),
    /** `handoff.pending`, y los que vengan. */
    kind: text("kind").notNull(),
    severity: text("severity").notNull().default("info"),
    title: text("title").notNull(),
    body: text("body").notNull(),
    /*
      A que apunta. Se guarda la entidad y no una ruta de pantalla: las rutas
      cambian con el frontend y un aviso de hace un mes no puede quedarse
      apuntando a una direccion que ya no existe.
    */
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    /**
     * Identifica el hecho, no el aviso.
     *
     * Sin esto, reintentar la operacion que lo genera crearia dos avisos del
     * mismo paciente.
     */
    dedupeKey: text("dedupe_key").notNull(),
    /** `open` | `resolved`. */
    status: text("status").notNull().default("open"),
    /** Quien dijo «estoy en ello». No cierra el aviso. */
    acknowledgedAt: timestamp("acknowledged_at"),
    acknowledgedBy: text("acknowledged_by").references(() => user.id),
    resolvedAt: timestamp("resolved_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    // La bandeja: lo abierto de un servicio, lo mas reciente primero.
    index("staff_alert_inbox_idx").on(
      table.serviceUnitId,
      table.status,
      table.createdAt
    ),
    index("staff_alert_site_idx").on(table.siteId, table.status),
    // Un hecho, un aviso.
    uniqueIndex("staff_alert_dedupe_idx").on(table.dedupeKey),
  ]
);

export const notification = sqliteTable(
  "notification",
  {
    id: text("id").primaryKey(),
    patientId: text("patient_id")
      .notNull()
      .references(() => patient.id),
    appointmentId: text("appointment_id").references(() => appointment.id, {
      onDelete: "set null",
    }),
    siteId: text("site_id").references(() => site.id),
    kind: text("kind").notNull(),
    channel: text("channel").notNull(),
    /** Telefono o correo tal cual; se enmascara al mostrarlo. */
    recipient: text("recipient").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    status: text("status").notNull().default("pending"),
    scheduledFor: requiredTimestamp("scheduled_for"),
    sentAt: timestamp("sent_at"),
    failureReason: text("failure_reason"),
    attempts: integer("attempts").notNull().default(0),
    createdBy: text("created_by").references(() => user.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("notification_due_idx").on(table.status, table.scheduledFor),
    index("notification_patient_idx").on(table.patientId, table.status),
    index("notification_appointment_idx").on(table.appointmentId),
  ]
);

export const notificationRelations = relations(notification, ({ one }) => ({
  patient: one(patient, {
    fields: [notification.patientId],
    references: [patient.id],
  }),
  appointment: one(appointment, {
    fields: [notification.appointmentId],
    references: [appointment.id],
  }),
}));
