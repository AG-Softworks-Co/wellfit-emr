# IBT HIS Platform — Contexto del proyecto

> **Regla para agentes:** Si realizas cualquier avance funcional, arquitectónico o de implementación en este proyecto, debes actualizar este archivo `AGENTS.md` para reflejar el nuevo estado. No dejes el documento desactualizado.
>
> **Regla para variables de entorno:** Si agregas, modificas o eliminas cualquier variable de entorno (en `apps/server/.env`, `apps/web/.env` o en `@ibt-his-platform/env`), debes actualizar el archivo `.env.example` en la raíz del repo para mantenerlo sincronizado. No dejes `.env.example` desactualizado.

Historia Clínica Electrónica **canonizada a normativa peruana**. Documento de identidad DNI/CE/PAS/CPP, UBIGEO, sexo M/F/I, colegiaturas de los nueve colegios profesionales, financiadores SIS/EsSalud/EPS, y feriados calculados según la Ley 31794.

> **Esta línea decía «conforme con la normativa colombiana» hasta el 8 de septiembre de 2026**, mucho después de que el sistema dejara de serlo. Era lo primero que leía cualquiera que llegara al proyecto, y contradecía todo lo que venía debajo. Si vuelve a desajustarse, corríjala aquí: una descripción vieja en la línea 7 hace más daño que cien líneas de historial obsoleto al final.
>
> **El residuo colombiano ya no existe.** El 9 de septiembre de 2026 se retiró el módulo RIPS entero —34 tablas de catálogo, ~284k filas de referencia, el generador, el validador, las exportaciones, sus pantallas y sus tres permisos— junto con SISPRO, CUM y CUPS. Lo que se escribe hoy son códigos peruanos: **CIE-10 y CPMS del MINSA, UBIGEO del INEI**, cargados de ficheros versionados con su sha256 en [`resources/peru/PROCEDENCIA.md`](resources/peru/PROCEDENCIA.md). Lo único que sobrevive son dos tablas `legacy_rips_*` con lo que se retiró del episodio, que nadie del dominio activo lee y que R—07 impide borrar.
>
> **Y lo que aún no es peruano no se inventa.** El petitorio de DIGEMID (403 y solo PDF), los padrones RENIPRESS e IAFAS de SUSALUD (**sus servidores no respondieron**) y qué reporta Perú en lugar del RIPS siguen catalogados en [`docs/regulatory/peru/legal-gaps.md`](docs/regulatory/peru/legal-gaps.md). Un código sintético pasa las validaciones y llega al regulador; un hueco declarado, no.

> **Este documento es el historial, no el mapa.** Cuenta en orden cronológico
> qué se construyó y cuándo, que sirve para entender por qué algo es como es y
> no para saber qué hace el sistema hoy. Para eso está
> [`docs/estado-del-sistema.md`](docs/estado-del-sistema.md): qué funciona, con
> qué evidencia, y qué está construido pero sin recorrer. Si va a leer uno solo,
> lea ese.

## Stack

- **Monorepo**: Turborepo + Bun
- **Frontend**: React 19 + Vite + Tanstack Router (file-based) + Tailwind CSS v4
- **API**: oRPC (similar a tRPC) + Hono + Zod
- **DB**: SQLite (libsql) + Drizzle ORM
- **Auth**: Better Auth (email/password, admin plugin, twoFactor)
- **IA médica**: AI SDK v6 + proveedor server-side configurado en `packages/api/src/ai/agent.ts` + Streamdown para chat clínico con streaming, herramientas server-side y contexto de paciente construido desde la DB.
- **UI**: Componentes custom basados en `@base-ui/react` (shadcn-like), estilo cuadrado/angular (`rounded-none`/`rounded-sm`). Incluye `SearchSelect` (búsqueda con dropdown renderizado en portal para que no lo recorte el `overflow-hidden` de `Card`; al reabrirlo con una opción elegida limpia la búsqueda para volver a listar todo el catálogo) para reemplazar inputs de ID crudos; los formularios usan catálogos SISPRO en vivo. Formularios con `@tanstack/react-form` + Zod en español.
- **Almacenamiento S3**: RustFS (vía Docker Compose) como object storage local compatible S3. Puerto API `9000`, consola web `9001`. Bucket `ibt-his-platform` creado automáticamente. Variables validadas en `@ibt-his-platform/env/server`: `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET`, `S3_REGION` (credenciales default `rustfsadmin`/`rustfsadmin`; `docker compose up -d` crea el bucket). `TRUST_PROXY=false` salvo detrás de reverse proxy de confianza.

## Arquitectura de rutas (frontend)

File-based routing con TanStack Router. Las rutas públicas están en `apps/web/src/routes/`. Las rutas protegidas viven bajo `_authenticated/` y heredan el layout con guard de autenticación (`beforeLoad` que redirige a `/login`). El `AppShell` (sidebar + main) se renderiza únicamente en el layout `_authenticated.tsx`; las rutas públicas como `/login` usan su propio layout independiente.

**Convención crítica de auth:** la protección de sesión vive **exclusivamente** en el padre `_authenticated.tsx` con `throw redirect({ to: "/login" })`. Las rutas hijas NO deben agregar `beforeLoad` de sesión redundante ni `errorComponent` con `window.location.href = "/login"` (causó redirecciones falsas ante cualquier error transitorio en 25 rutas; se eliminó).

**Autorización de rutas UI:** `requireRouteAccess` / `routeAccessBeforeLoad` (`apps/web/src/lib/require-route-access.ts`) con matriz `ROUTE_PERMISSIONS` + `canAccessRoute` (`apps/web/src/lib/nav-permissions.ts`, deny-by-default) en todas las rutas `_authenticated` → redirect a `/forbidden?from=`.

Patrón de oRPC en este proyecto:

```tsx
import { useQuery, useMutation } from "@tanstack/react-query";
import { orpc } from "@/utils/orpc";

// Query
const { data } = useQuery(orpc.patients.list.queryOptions({ input: { limit: 25, offset: 0 } }));

// Query con options adicionales
const { data } = useQuery({ ...orpc.patients.get.queryOptions({ input: { id } }), enabled: !!id });

// Mutation
const mutation = useMutation({ ...orpc.patients.create.mutationOptions(), onSuccess: () => { ... } });
```

## Estado de implementación

- **Calendario maestro como administrador de parrillas (2026-09-01):** `/agenda/maestro` se rehizo para separar tres conceptos que antes se dibujaban igual. La **jornada** es una banda continua por turno (`-components/parrilla-grid.tsx`), derivada de los cupos realmente ofertados de la parrilla activa y no de su configuración: un cambio aplicado a una sola semana, una excepción o unos cupos retirados dejan una jornada más corta, y anunciar horas que nadie puede reservar era justo la confusión a eliminar; si la semana aún no tiene cupos materializados se cae a la configuración. Las **citas** son las únicas tarjetas individuales —el nombre del profesional ya no se repite en cada media hora— y se reparten en columnas cuando se solapan. Los **bloqueos** llevan trama diagonal y motivo, las pausas entre turnos se rotulan («Almuerzo · No disponible») y un día sin jornada lo dice con acceso directo a crearla. El panel derecho alterna entre resumen de la parrilla vigente y editor en sitio (`-components/parrilla-editor.tsx`): alcance del cambio, vigencia, días, turnos, duración, descanso y modalidad, con capacidad calculada, vista previa punteada sobre la rejilla e impacto en vivo vía `previewScheduleChange`; las citas que quedarían fuera se listan y nunca se mueven ni cancelan solas. El consultorio es de solo lectura: cambiarlo movería de sala citas ya agendadas sin avisar al paciente.
- **Alcance del cambio de parrilla (2026-09-01):** `previewScheduleChange`/`applyScheduleChange` aceptan `effectiveFrom` y `effectiveUntil`. Antes cualquier ajuste reescribía toda la vigencia, así que mover el horario «de esta semana en adelante» borraba cupos ya transcurridos y declaraba huérfanas citas del pasado. La ventana acota el plan (`scopeToChangeWindow`/`isWithinChangeWindow` en `packages/api/src/scheduling/schedule-change.ts`, con test propio) y, cuando hay límite superior, el cambio se trata como ajuste de tramo: se reescriben los cupos de esa semana pero la configuración guardada de la parrilla no se toca.
- **Cancelación segura de parrillas (2026-09-01):** nuevos `previewScheduleDeactivation` y `deactivateSchedule`. `deleteSchedule` exige cero citas agendadas —que ninguna parrilla en producción cumple— y archivar dejaba sus cupos libres abiertos, así que Admisión seguía agendando en una agenda que ya nadie iba a atender. La desactivación cierra los cupos libres desde una fecha (`status = 'closed'`), recorta la vigencia al día anterior, archiva la parrilla y **nunca toca las citas ya agendadas**: las devuelve listadas y responde `CONFLICT` si no se confirma explícitamente que alguien las reprogramará. Audita `scheduling.schedule.deactivate`.

- **Guía de demo (2026-08-31):** `docs/guia-demo-reunion-alvaro-hernan.md` documenta el guion verificable para presentar Maestro de Agenda y flujo ambulatorio, cuentas por rol, evidencia local, límites honestos y propuesta de piloto.
- **Seed ambulatorio E2E (2026-08-31):** `bun run seed --clean` reconstruye también `availability_schedule`, `availability_slot` y `schedule_exception` (ya no deja parrillas sobrevivientes de ejecuciones anteriores). Publica seis agendas de especialistas en una sede del Complejo Guillermo Kaelin durante seis semanas, con turnos 07:00–12:00 y 13:00–21:00, y materializa un día operativo enlazado cita↔cupo con pacientes programados, confirmados, admitidos en sala, con atención en curso, atendidos, ausentes y cancelados. Los pacientes conservan además historias longitudinales con diagnósticos, observaciones, procedimientos, medicamentos, documentos, órdenes, resultados, consentimientos, IHCE y facturación para demostrar el circuito completo.

- **Seed local (2026-08-28):** la sincronización de catálogos SISPRO precarga los registros existentes por tabla e inserta nuevos registros en lotes de 200. Esto permite reconstruir una base SQLite vacía sin ejecutar una consulta por cada uno de los cientos de miles de códigos de referencia.
- **Maestro de Agenda (2026-08-28):** tablas `availability_schedule` (con `time_blocks_json`: uno o varios turnos por día, p. ej. mañana y tarde), `availability_slot` y `schedule_exception` en `packages/db/src/schema/scheduling.ts`. Dos roles acotados: **`scheduling_admin` ("Maestro de Agenda")** solo tiene `scheduling.read` + `scheduling.manage` — administra parrillas, cupos y bloqueos, y el calendario maestro le oculta el nombre del paciente porque no tiene `patients.read`; **`reception` ("Admisión")** tiene `patients.read`, `patients.write` y `scheduling.read` — identifica al paciente y agenda, pero no abre ni consulta atenciones. Las rutas se reparten en consecuencia: `/agenda/maestro` (+`disponibilidad` y `bloqueos`) exigen `scheduling.*`, mientras `/agenda/agendar`, `/agenda/admision` y `/agenda/confirmacion` exigen `patients.*`. `/chat`, `/consents`, `/data-disclosures` y `/patient-requests` pasaron a exigir permiso clínico-documental para que Admisión no los vea. Rutas web bajo `/agenda/`: `maestro` (calendario semana/día con popover de detalle), `disponibilidad` y `bloqueos` (solo `scheduling.manage`; rediseñada como consola visual: filtros sede/profesional/especialidad + navegación semana/mes, rejilla horaria `BlockCalendar` (`-components/block-calendar.tsx`) con franjas verdes de cupos libres —contiguos fusionados—, tarjetas azules de citas y tramas rojas de bloqueos vigentes, selección del periodo **arrastrando sobre la rejilla** (snap de 15 min, seguimiento en `window` para no perder el arrastre al salir de la columna), panel lateral con tipo, alcance (profesional o toda la sede), fecha/horas sincronizadas con el trazo, motivo, repetición semanal —crea una excepción por ocurrencia y agrega el impacto de todas con `useQueries`—, aviso de impacto con diálogo de citas afectadas y `RescheduleDialog` por cita, y la decisión explícita «reubicar antes de bloquear» (bloquea el envío) vs «cancelar y notificar»; nada se escribe hasta el `ConfirmDialog` de revisión. La tabla «Bloqueos registrados» lista estado/fecha/horario/motivo/alcance/impacto con detalle y liberación; `BlockMonthGrid` da la vista mensual de densidad y baja a la semana al hacer clic), y el flujo de Admisión en 3 pasos: `agendar/` (buscador de pacientes) → `agendar/$patientId` (ficha del paciente, filtros sede→especialidad→profesional, tira de días y calendario mensual con cupos, horarios del día, barra inferior con la selección y modal de revisión) → `confirmacion/$appointmentId` (comprobante imprimible en PDF vía `window.print()`; el cromo de la app se oculta con `data-print-hidden`). La consola `/agenda/admision` (agenda del día) filtra por sede, profesional y especialidad, muestra contadores por estado, una tira de días con el total de citas y un timeline que combina las citas con los cupos libres (`+ Agendar cita`) y los bloqueos; al seleccionar una cita, el panel lateral ofrece solo las acciones válidas para su estado (confirmar, registrar llegada, iniciar/ver atención, marcar atendida, reprogramar, inasistencia y cancelar). `appointmentCountsByDay` alimenta la tira de días. El drawer `AppointmentHistoryDrawer` muestra el historial de citas del paciente y la atención (`encounter`) asociada a cada una. Usuario de prueba `scheduling@ibt-his.local`. Las acciones destructivas (eliminar parrilla, liberar bloqueo) pasan por `ConfirmDialog` (`apps/web/src/components/confirm-dialog.tsx`), que muestra el impacto concreto antes de ejecutar.
- **Administrador demo:** el seed garantiza una credencial Better Auth para `seed@ibt-his.local` con rol administrativo y contraseña local `IbtHis2026!`; también aparece en los accesos rápidos de desarrollo del login.

### Backend routers (oRPC) existentes

- `patients` — CRUD + list paginado + `getClinicalRecordIndex` (índice electrónico del expediente)
- `encounters` — CRUD + list + close; `encounter_type` (`clinical` | `documentary`)
- `clinicalRecords` — create/list de diagnosis, allergy, observation, procedure
- `clinicalDocuments` — create/get/list/sign/correct/void/delete con versionado inmutable, secciones y hash SHA-256
- `consents` — consent_record (create/list/revoke) + data_disclosure_authorization (create/list/revoke)
- `medicationOrders` — medication_order (create/list) + medication_administration (create/list)
- `serviceRequests` — service_request (create/list) + diagnostic_report (create/get)
- `interconsultations` — create/list/respond
- `incapacityCertificates` — create/list
- `attachments` — binary_object (create) + attachment_link (create/list)
- `auditEvents` — create/list con filtros
- `ihceBundles` — create/list
- `facilities` — organizations, sites, serviceUnits, practitioners. Los listados de sedes y unidades aplican filtros de búsqueda además del alcance por organización/sede.
- `admin` — gestión de usuarios (Better Auth admin plugin), vínculos cuenta↔profesional (`getPractitionerAccess`, `linkPractitionerUser`, `unlinkPractitionerUser`), roles clínicos (`listClinicalRoles`, `assignClinicalRole`, `removeClinicalRole`), guard anti-softlock del último admin (`ensureNotLastActiveAdmin`).
- `security` — `getMyAccess` (permisos clínicos vigentes, roles, flags MFA, `practitionerId` para UI)
- `peruReference` — padrones peruanos (UBIGEO, CPMS, CIE-10, ATC/DCI, países) en **solo lectura**: `listCatalogs` y `listEntries`. No hay `create` ni `sync` expuestos, y hay una prueba que falla si alguien los añade — un padrón no se edita desde la aplicación. La carga es `bun run sync-peru-catalogs`, desde ficheros versionados con sha256, sin red.
- `scheduling` — **Maestro de Agenda** (disponibilidad médica). Parrillas: `previewSchedule` (cálculo puro, sin escribir), `createSchedule` (**exige servicio y especialidad**: una parrilla sin ellos sería invisible para el filtro de Admisión; materializa slots en lotes de 200, saltando solapes y marcando `blocked` los que caen en una excepción vigente), `listSchedules` (con conteo de slots generados/agendados), `updateSchedule`, `deleteSchedule` (bloqueado si hay slots `booked`). Slots: `listSlots` (calendario maestro; el nombre del paciente y el motivo solo se devuelven si el actor tiene `patients.read`), `searchAvailability` (cupos libres para Admisión, sin PHI), `bookSlot` (inserta la cita y **luego** reclama el cupo con `status = 'available'` en la misma transacción — reserva optimista anti doble-agendamiento), `releaseSlot`. Excepciones: `previewExceptionImpact` (citas y cupos afectados), `createException` (`CONFLICT` si hay citas programadas y no se confirma la cancelación masiva), `listExceptions`, `releaseException`. Catálogo operativo `listSpecialties`. Para Admisión: `dayAvailability` (rejilla completa del día: los cupos ocupados, bloqueados o vencidos se devuelven marcados como no reservables, sin PHI), `availabilityCalendar` (cupos libres por día), `listAvailablePractitioners` (profesionales con cupos y su conteo), `getBookingReceipt` (comprobante) y `dailyWorklist` (agenda del día con contadores por estado). Para la consola `/appointments`: **`agendaBoard`** (citas enriquecidas + cupos libres + bloqueos + contadores **por rango**, con multi-profesional y búsqueda libre; `dailyWorklist` solo resuelve un día y `appointments.list` no trae nombres, lo que obligaría a N+1), **`agendaPractitioners`** (catálogo del multi-select: especialidad, consultorio, modalidad y disponibilidad derivadas de `availability_slot`, que es donde viven esos datos — `practitioner_role` no los modela) y **`appointmentHistory`** (traza de una cita bajo `patients.read` + alcance de paciente; `auditEvents.list` exige `audit.read`, que Admisión no tiene). **`bookOverbooking`** (sobrecupo: exige `scheduling.manage` además del alcance de paciente/sede, respeta `assertNotInThePast` y `assertPatientHasNoOverlap` —nunca duplica al mismo paciente— pero sí salta la capacidad de la parrilla; devuelve cuántas citas del profesional se cruzan y audita `scheduling.appointment.overbook`). `agendaBoard` devuelve además `updatedAt` por cita para detectar ediciones concurrentes. Trazabilidad: `bookSlot` y `startEncounter` emiten un segundo evento de auditoría con `entityId = appointmentId` (el primero apunta al cupo/atención) y `appointments.cancel` — que antes no auditaba — registra `scheduling.appointment.cancel`. Ciclo de vida de la cita: `setAppointmentStatus` (`scheduled → confirmed → arrived → completed`, más `no-show` solo desde `scheduled`/`confirmed`; transiciones validadas en `APPOINTMENT_TRANSITIONS`, y el error de transición usa `appointmentStatusLabel` para no filtrar los códigos en inglés al usuario. El panel de `/agenda/admision` oculta «Marcar no asistió» en `arrived`, donde la única transición válida es `completed`), `rescheduleAppointment` (libera el cupo anterior y reclama el nuevo en una transacción; la UI exige motivo, muestra la comparativa actual↔nueva y advierte si cambia el profesional) y `startEncounter` (crea el `encounter` y llena `appointment.encounter_id`, pasando la cita a `arrived`). Reglas de negocio compartidas: `bookableRangeStart` (las búsquedas de Admisión nunca ofrecen cupos cuya hora ya pasó, aunque sigan `available` en la tabla), `assertNotInThePast` y `assertPatientHasNoOverlap` (una sola cita activa por paciente en horarios que se cruzan), aplicadas en `bookSlot` y en la reprogramación. **`appointments.cancel` libera el cupo** además de cancelar la cita. Lógica pura y testeada en `packages/api/src/scheduling/slot-generation.ts` (`buildSlotPlan` itera los bloques de jornada, rechaza solapes entre turnos y respeta las pausas intermedias).
- `bootstrap` — público: `status` + `createFirstAdmin` (solo cuando no existe ningún usuario; sincroniza RBAC y crea el primer admin con rol `security_admin`). Registro público de Better Auth deshabilitado (`disableSignUp: true`); `/login` consulta `bootstrap.status` para mostrar "Crear primer administrador".
- `billingItems` — items de facturación por pagador y servicio clínico (list/create/update/delete)
- `retentionRecords` — retención documental + legal hold (`placeLegalHold`/`liftLegalHold` transaccional, `listLegalHolds`/`listActiveLegalHolds`, delete bloqueado con hold activo)
- `patientDocuments` — documentos adjuntos de paciente (create/list/get/delete + `generateSummary` IA)
- `patientCopyRequests`, `patientIdentifiers`, `patientContacts`, `coverage`, `appointments`, `encounterParticipants`, `interconsultations` — con enforcement RBAC.
- `patients` — además de CRUD: **`checkDuplicates`** (coincidencia exacta por documento y posible por nombre + fecha de nacimiento, con teléfono enmascarado) y **`geography`** (UBIGEO peruano: 25 departamentos completos; provincias y distritos vacíos a propósito hasta que llegue el padrón INEI — **GAP-GEO-001** —, con `resolvableLevel` para que la UI diga por qué el selector está vacío en vez de parecer roto). Lógica pura y probada en `packages/api/src/patients/duplicate-detection.ts`.

#### Routers que faltaban en esta lista

Se documentan aquí porque existían en `packages/api/src/routers/` sin aparecer
en este inventario, que es la peor forma de tener algo: construido y no
encontrable. Ninguno es nuevo salvo los dos primeros.

- `careHandoffs` — traspaso de responsabilidad entre servicios en estructura **SBAR** (`prepare`, `deliver`, `accept`, `voidHandoff`, `listForEncounter`, `inbox`). Entregar **no mueve ni cierra el episodio**: el traslado físico y el traspaso de responsabilidad son hechos distintos y unirlos haría que no poder redactar el SBAR bloqueara mover a un paciente. La bandeja es **de servicio, no de persona**: recibe quien esté de turno. Ver [`docs/clinical-handoff-ed-ward.md`](docs/clinical-handoff-ed-ward.md).
- `staffAlerts` — avisos **al personal**, que no son los avisos al paciente (`notifications`, que manda SMS y correo): aquí no sale nada del sistema, el destinatario es un servicio y lo que se avisa es trabajo pendiente. `list` (por sede, opcionalmente acotada a unidades) y `acknowledge` («estoy en ello»). La regla que sostiene el resto: **un aviso no se cierra porque alguien lo lea, sino porque el hecho que lo provocó deja de ser cierto** — una bandeja que se vacía leyendo se vacía sola el primer día y no dice nada el segundo. La severidad se calcula al leer y escala un peldaño con el tiempo, sin trabajo en segundo plano. Publicar y apagar pasa por `clinical/publish-staff-alert.ts`, siempre en variante `Safe`: un aviso perdido no puede deshacer un acto clínico ya ocurrido.
- `emergency` — urgencias: `assessTriage`, `startCare`, `emergencyQueue`, `census`, `triageHistory`. **La cola no se modela sobre `appointment`**, a propósito: un paciente que llega sin cita no tiene cita, y forzarlo a la tabla de citas inventaría un contacto agendado que nunca ocurrió.
- `discharge` — `listDestinations`, `previewDischarge`, `discharge`.
- `encounterLocations` — censo y movimiento: `listEncounterLocations`, `previewTransfer`, `transferEncounter`, `listLocations`.
- `medicationDispenses` — dispensación: `productPolicy`, `listReturnReasons`, `dispense`, `returnDispense`, `listByEncounter`, `wasteReport`.
- `waitlist` — `add`, `list`, `candidatesForSlot`, `resolve`, `bookFromWaitlist`, `stats`.
- `referrals` — referencia y contrarreferencia: `createReferral`, `listReferrals`, `getReferral`, `setReferralStatus`, `counterRefer`.
- `notifications` — avisos **al paciente**: `list`, `revealRecipient`, `markHandled`, `retry`, `forPatient`. El destinatario se revela bajo permiso y deja acta. **No los envía nadie todavía** (ver «Lo que no hace»).
- `masterData` — `listDocumentTypes`, `checkDocumentNumber`, `listDemographics`, `geographyCoverage`, `listProfessionalRegistries`, `searchUbigeo`.
- `payers` — financiadores: CRUD + `searchEapb`.
- `practitionerRoles` — CRUD de roles de profesional.
- `aiGovernance` — trazabilidad de la IA clínica: `recordSuggestion`, `recordDecision`, `surfaceStats`, `listByPatient`. Una sugerencia de IA queda registrada como sugerencia y la decisión humana como decisión; no se confunden.
- `dashboard` — `operationalSummary`.

### Endpoint IA / Chat médico

- `apps/server/src/chat.ts` expone `POST /api/chat` con autenticación Better Auth, valida mensajes `UIMessage`, usa `streamText` + `toUIMessageStreamResponse` con tools mixtas (server tools con `execute` + UI tools sin `execute`: `pick_date`, `pick_practitioner`, `pick_encounter`; el cliente usa `addToolOutput` + `sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithToolCalls`). Headers anti-buffering (`Content-Encoding: none`, `X-Accel-Buffering: no`); `idleTimeout: 120` en Bun para streams largos.
- El cliente solo envía `selectedPatientId`; el servidor construye el contexto clínico desde la DB (demografía, alergias activas, medicamentos, atenciones recientes, hasta 10 documentos adjuntos). No se confía en contexto clínico enviado por el navegador.
- Herramientas en `packages/api/src/ai/agent.ts`: búsqueda/consulta de pacientes, atenciones, diagnósticos, alergias, observaciones, medicamentos, procedimientos, atención activa, profesionales, padrones peruanos, timeline clínico, revisión de seguridad clínica, documentos clínicos, órdenes de servicio/resultados, interconsultas, incapacidades, consentimientos, anexos y documentos de paciente (`list_patient_documents`, `get_patient_document_summary`, `get_patient_document_text`). Escrituras disponibles: prescripciones, diagnósticos, observaciones/signos vitales, procedimientos, órdenes de servicio, interconsultas, incapacidades y borradores de documentos clínicos (nunca firmados automáticamente). Los procedimientos se codifican en **CPMS**.
- **RBAC en chat (Issue #2):** `POST /api/chat` exige `patients.read` + `requirePatientAccess(read)` vía `requireHonoChatAccess`. El contexto de sistema se filtra por permiso del actor. Cada herramienta pasa por `assertChatToolAuthorized` (`packages/api/src/ai/chat-tool-auth.ts`) antes de ejecutar; con `encounterId` se resuelve en DB y exige pertenecer al paciente seleccionado (anti-BOLA en capa auth). Los padrones peruanos en chat son de solo lectura. Herramientas envueltas con observabilidad (`started/completed/failed`); denegaciones persisten vía `recordAuditEventSafe` con `entityType: ai_chat_tool`; los resultados nunca exponen `NOT_FOUND` (devuelven `Access denied.` en denegaciones).

### Seguridad clínica — RBAC, auditoría e integridad (Issues #2 y #3, completados)

Gobernanza: `docs/governance/security-rbac-matrix.md`, `docs/governance/risk-register.md`, `docs/governance/compliance-matrix.md`, `CONTRIBUTING.md` (sección seguridad). Deny-by-default en toda la pila.

**Qué falta**: `docs/governance/pendientes-mvp.md` es el inventario único de lo pendiente. Separa lo que se desbloquea con una fuente oficial o una firma (padrón INEI, códigos MINSA/SUSALUD, aval farmacéutico del catálogo de interacciones) de lo que se desbloquea escribiendo código. Antes de dar por hecho que algo falta —o que ya está— consúltalo ahí en vez de deducirlo.

- **Matriz RBAC:** `packages/api/src/security/permissions.ts` define `PERMISSIONS`, roles `CLINICAL_ROLES` (`physician`, `nurse`, `reception`, `billing`, `auditor`, `security_admin`, `patient_portal`, `support`), `ROLE_PERMISSION_MATRIX`, `ALL_PERMISSIONS` y helpers (`roleHasPermission`, `roleHasPermissionCode`, `isClinicalRole`, `isPermission`). Los permisos `rips.read`, `rips.sync` y `rips.export` se retiraron con el módulo: quedan **28**. Con ellos se fue el único permiso que exigía 2FA a cualquiera que lo tuviera.
- **Sync RBAC:** `packages/api/src/security/rbac-sync.ts` + CLI `bun run sync-rbac` (también al inicio de `bun run seed`). Upsert idempotente de `permission`, `clinical_role`, `role_permission` (soporta IDs legacy por `code` sin perder grants). Tablas en `packages/db/src/schema/clinical.ts`. Better Auth admin usa permisos propios del plugin, distintos de los códigos clínicos.
- **Contexto de acceso:** `packages/api/src/security/access-context.ts` resuelve `ActorAccessContext` por request con un único reloj `at`: roles vigentes (`user_clinical_role`), permisos solo de roles activos, alcance de sedes (`site_id` null → organization-wide; sin asignaciones → `{ kind: "sites", siteIds: [] }`), `organizationId` (fail-closed si hay sedes de varias orgs), `practitionerId` (`user_practitioner_link`), impersonación, `hashedIp`, `userAgent`, `accessChannel` (`orpc`, `hono`, `ai-chat`, `upload`, `download`, `pdf-autofill`, `openapi`). `resolveClientIpFromHeaders` solo lee cabeceras cuando `trustProxy` es true; Hono sin proxy usa `resolveClientIpForHono` (IP de conexión).
- **Autorización:** `packages/api/src/security/authorize.ts` (`requirePermission`, `requireAnyPermission`, `requirePatientAccess`, `requireEncounterAccess`, `requireSiteAccess`, `requireAdminPermission`, `requirePatientListScope`, `requireEntityListScope`). Sin sesión → `UNAUTHORIZED`; sin permiso/sede fuera de alcance/PHI sin rol clínico activo → `FORBIDDEN` con mensaje genérico `Access denied.`; paciente/atención inexistente → `NOT_FOUND` (anti-enumeración). `requirePatientAccess` aplica alcance horizontal por sedes de atención/citas (`patient-horizontal-scope.ts`); org-wide solo autoriza sedes de la misma organización; `patient_portal` solo titular (pendiente endpoint). `sign` exige `patients.read` + `clinical_documents.sign` (+ `encounters.read/write` y sede en la vía encuentro).
- **Procedimientos:** `packages/api/src/security/procedures.ts` (`permissionProcedure`, `adminProcedure`, `patientScopedProcedure`, `encounterScopedProcedure`, `siteScopedProcedure`; middleware después de `.input()`). Enforcement en todos los routers PHI/admin/IHCE/consents y en los no-P0: `patient-identifiers`, `patient-contacts`, `coverage`, `appointments`, `billing-items`, `encounter-participants`, `incapacity-certificates`, `interconsultations`, `patient-copy-requests`, `retention-records`. Listados PHI exigen `patientId`/`encounterId` (`BAD_REQUEST` si faltan); `encounters.list` exige `siteId` o `patientId`.
- **Auditoría:** `packages/api/src/security/audit.ts` — `recordAuditEvent` persiste en `audit_event` con cadena inmutable (`sequenceNumber`, `previousHashSha256`, `chainHashSha256`; reintenta en conflicto de secuencia reconstruyendo desde el tail; `verifyAuditChain`). `recordAuditEventSafe` / `recordAuthorizationDenied` / `recordAuthorizationSuccess` no bloquean el request si falla el insert. Denegaciones `FORBIDDEN` auditan con `reasonCode`; los scoped middleware auditan éxito automáticamente — **no duplicar** con `recordAuthorizationSuccess` en handlers. `audit-events.create` (legacy) no acepta `userId`/`channel`/`ipHash`/`occurredAt` del cliente.
- **Endpoints Hono PHI:** `apps/server/src/security/hono-security.ts` reutiliza el contexto y mapea `ORPCError` → HTTP. Chat exige `selectedPatientId` (400 si falta); upload `patients.write` + `requirePatientAccess(write)`; download solo `attachments.download` (autoriza por `documentId` antes de revelar existencia; 404 unificado — `patients.read` no sustituye descarga binaria); PDF autofill `patients.write` con 422 genérico.
- **MFA:** Better Auth `twoFactor()` + tabla `two_factor`. `packages/api/src/security/mfa-policy.ts`: MFA por rol = admin o `security_admin`/`auditor`/`support` activos; `PRIVILEGED_PERMISSIONS_REQUIRING_MFA` contiene hoy **solo** `support.impersonate` y exige 2FA para cualquier titular; `rips.export` estaba ahí y se fue con el módulo, **no se sustituye por otro permiso a la ligera**; `ihce.export` solo para actores con MFA por rol (physician puede crear bundles sin 2FA). `requireMfaForPrivilegedAction` → `FORBIDDEN` genérico + auditoría `mfa_required`.
- **Impersonación:** `admin.impersonateUser` exige `support.impersonate` + MFA, audita inicio/fin (`packages/api/src/security/impersonation.ts`); `stopImpersonating` no exige el permiso al usuario impersonado; banner `ImpersonationBanner` en web.
- **UI:** hook `useMyAccess` (staleTime 60s, refetch al foco), guards `routeAccessBeforeLoad` (listados + detalle), sidebar/nav con skeleton mientras carga, toasts `FORBIDDEN` suprimibles (`query.meta.suppressAccessDeniedToast`), botones condicionados (paciente, admin con `support.impersonate`), enrolamiento TOTP en `/settings/security` (modal QR) y verificación en `/2fa`. **Caveat:** la UI solo oculta acciones; la autorización real vive en oRPC/Hono. Dashboard permission-aware (queries clínicas con `enabled` según `getMyAccess`).
- **Vínculos cuenta↔profesional:** UI en detalle de profesional (card "Cuenta y acceso": SearchSelect de usuarios, roles clínicos con alcance) y columna "Profesional" en `/admin/users`. `security.getMyAccess` expone `practitionerId`; la corrección de documentos usa el `practitionerId` real como `authorPractitionerId`.
- **Integridad clínica (Issue #3):** política documental (`clinical-document-policy.ts`: `draft/signed/corrected/voided/archived`); firma con no repudio (`signedIpHash`, `signedUserAgent`, `signatureHashSha256`, `signatureMetadataJson`; `verifyClinicalDocumentSignature`); correcciones inmutables (`supersedesVersionId`, versión anterior `isCurrent=false`); anulación (`voidedAt`/`voidedByUserId`/`voidReason`) vs eliminación física en transacción; índice electrónico del expediente (`clinical-record-index.ts`, 12+ fuentes, endpoint `patients.getClinicalRecordIndex`); solicitudes de copia con evidencia de entrega (`exportHashSha256`, `deliveryEvidenceJson`); retención con 9 clases (`retention.ts`) y `legal_hold`; UI con badges/acciones condicionales por estado.
- **Pendiente:** portal paciente con endpoints titular dedicados; enforcement en routers no-P0 restantes (`facilities`, `payers`, `practitioner-roles`, etc.).

### Pendiente (post-auditoría)

- **CRÍTICO**: API FHIR R4 para interoperabilidad (Res. 866 de 2021)
- ~~**CRÍTICO**: Validación de interacciones medicamentosas~~ — **hecho (2026-09-05)**, mecanismo completo sobre grupo ATC de cuarto nivel. Queda que **farmacia firme el catálogo**: once parejas propuestas con `reviewedBy: null` no son una base de conocimiento.
- **ALTO**: Dosis máxima. **Bloqueada por el modelo, no por falta de trabajo**: `frequency_text` es texto libre (`"30 min antes del desayuno"` no contiene ninguna toma) y `dose`/`dose_unit` cuentan formas farmacéuticas, no masa. La concentración en mg sí está. Falta **un campo estructurado: tomas por día**, y es una decisión sobre qué se le exige escribir a quien prescribe.
- **ALTO**: Firma digital con certificado + timestamp (el no-repudio actual es hash/IP/UA, sin certificado)
- **ALTO**: Generador de bundles FHIR-compliant para IHCE/RDA
- **MEDIO**: Estandarizar timestamps (`createdAt`/`updatedAt`) en tablas clínicas sin ellos
- **MEDIO**: Configurar modelo de IA por variable de entorno (hardcodeado)
- **BAJO**: Mejorar accesibilidad (ARIA) en `DataTable`, `Sidebar`, `Loader`

## Notas operativas persistentes

- **Migraciones:** por norma no se escribe SQL a mano — `cd packages/db && bun run db:generate` tras cambiar `packages/db/src/schema/` y aplicar con `bun run db:migrate`. **La excepción son las retiradas** (`0028_peru_canon`, `0029_peru_canon_identificadores`): un `DROP COLUMN` generado hace desaparecer el dato, y R—07 exige copiarlo antes a su tabla de legado. Esas dos van escritas a mano, con su snapshot derivado del anterior, y lo dicen en su cabecera. El baseline vigente es `0000_neat_terrax.sql` (regenerado desde el schema actual; reemplaza el historial incremental). 
- **Encuentros documentales:** `encounter_type: documentary` para actualización de datos sin impacto administrativo — `billingItems`/`ihceBundles` rechazan crear contra ellos. Banner "Documental / no facturable" en el detalle.
- **PDF autofill de pacientes:** `POST /api/patients/extract-from-pdf` (unpdf + salida estructurada conservadora). El servidor siempre re-busca el municipio en el texto crudo del PDF (líneas con palabras de ubicación primero; ~1124 municipios; nombres compuestos consecutivos) con prioridad sobre lo que envía el modelo (evita confundir apellidos como "Medina" con municipios); país default Colombia (`170`). No crea el paciente automáticamente.
- **Documentos de paciente:** tabla `patient_document`; storage `packages/api/src/services/storage.ts` (`S3StorageService`, `forcePathStyle: true`, validación MIME/tamaño); upload `POST /api/patient-documents/upload` (multipart, resumen IA no bloqueante via `queueMicrotask`); download `GET /api/patient-documents/:documentId/download`. Extracción PDF con `unpdf`: `getDocumentProxy(new Uint8Array(bytes))`, normalizar MIME con parámetros, destruir `PDFDocumentProxy` tras `extractText`, persistir `pdfTotalPages`.
- **UX convenciones:** confirmaciones de eliminación en dos pasos con timeout (nunca `confirm()` bloqueante); tabs de detalle persistidos en URL con schema Zod (`?tab=`); etiquetas legibles en español via maps locales (nunca códigos crudos de tipo documento/sexo/zona); `SearchSelect` con búsqueda debounced para toda entidad de catálogo; `invalidateQueries()` en vez de `refetch()` tras mutaciones.
- **Higiene de tooling:** `biome.jsonc` excluye `.agents/`, `.pi-lens/` y `routeTree.gen.ts`; override `**/*.test.ts` para `noNamespaceImport` en spies; `suspicious/noAlert` desactivado solo en rutas frontend.

## Vistas frontend implementadas

- `/` — **Panel operativo** (rediseño): centro de control del día con filtros de sede y fecha en la URL, acciones rápidas, 6 indicadores con tendencia y navegación a detalle, gráfico «Operación de hoy» (por hora / por especialidad, línea de hora actual, tabla `sr-only` equivalente), cola de alertas priorizada, flujo de pacientes con próximas citas, ocupación por especialidad, equipo clínico, tareas operativas, cumplimiento y estado de servicios. Un solo endpoint agregado `dashboard.operationalSummary` en vez de una petición por widget; cada bloque llega `null` si falta el permiso y la UI oculta el widget. El cálculo puro vive en `packages/api/src/dashboard/metrics.ts` con 17 tests. **El estado de FHIR se informa como «no disponible»** porque no existe comprobación de salud en el repositorio: no se simula. El banner amarillo de 2FA desaparece aquí y pasa a ser una alerta compacta (sigue en el resto de rutas). Detalle en `docs/dashboard-panel-operativo.md`.
- `/patients` — Listado, búsqueda y acceso a la ficha. Sin papelera por fila (borrar no es acción de listado); «Nuevo paciente» lleva a la pantalla dedicada.
- `/patients/nuevo` — **Crear paciente en una sola pantalla**: tres secciones visibles + tres acordeones y vista previa en vivo, sin stepper ni borrador. Verificación de duplicados con debounce que **bloquea el envío** ante coincidencia exacta de documento y exige justificación (≥10 caracteres) para descartarla; selector de fecha con salto por décadas (construido al mediodía local para que la zona horaria no mueva el día); geografía dependiente país→departamento→municipio; responsable obligatorio si el paciente es menor. Confirmación previa y protección contra doble envío. El modelo `patient` no tiene teléfono, correo, dirección ni canal: se guardan en `patient_contact`; el responsable, igual. **No hay número de historia clínica ni «identidad verificada» en el esquema**, así que la ficha muestra el id real en vez de inventarlos. Detalle en `docs/pacientes-creacion-ficha.md`.
- `/patients/$patientId` — Detalle con tabs en URL (`?tab=`): Línea de tiempo (`PatientTimeline`, 8 fuentes), Atenciones, Documentos, Administrativo; acciones consolidadas en "Crear nuevo"; banner de fallecido
- `/appointments` — **Agenda de citas** (rediseño): vistas Día/Semana/Mes/Lista; barra de filtros combinables (sede, profesional multi-select, especialidad, modalidad, estado, buscador libre y «Más filtros» con consultorio) con **los filtros estructurales en la URL** (`?site&date&view&practitioners&specialty&modality&status&unit&selected`). El **buscador libre queda deliberadamente fuera de la URL**, en estado del componente: acepta nombre y documento del paciente, y en la barra de direcciones quedaría en el historial de estaciones clínicas compartidas (Ley 1581 de 2012), chips removibles («Limpiar filtros» conserva la sede: es el alcance obligatorio de la consulta) e indicadores por estado **interactivos** que aplican/retiran el filtro. Rejilla horaria con cupos libres «Agendar», bloqueos tramados, línea de hora actual y carriles paralelos para citas simultáneas con «+N citas». Panel lateral con paciente, datos de la cita, acciones derivadas del estado + permisos (las destructivas dentro de «Más acciones», con `ConfirmDialog` y motivo obligatorio al cancelar) e historial real leído de auditoría. Identidad visual: **el fondo de la tarjeta comunica el estado y el profesional se identifica con franja lateral + avatar de color estable** (hash del id). Componentes en `appointments/-components/`: `agenda-model.ts`, `agenda-primitives.tsx`, `agenda-header.tsx`, `appointment-filters.tsx`, `professional-multi-select.tsx`, `time-grid.tsx`, `month-list-views.tsx`, `appointment-card.tsx`, `appointment-detail-drawer.tsx`. En móvil (<768 px) abre en vista Día para no comprimir siete columnas y el panel se muestra como **drawer con backdrop por debajo de `lg`**. Extras: crear cita desde un cupo **precarga** sede/servicio/especialidad/modalidad/profesional/fecha/cupo en el flujo de Admisión (`?slotId&siteId&date&practitionerId&serviceUnitId&specialtyCode&modality`, propagados por el paso 1); la vista Lista pagina de 25 en 25 con «Ver N más»; el tablero refresca en segundo plano (`refetchInterval` 30 s + `refetchOnWindowFocus`) y avisa «Otro usuario modificó esta cita» comparando el `updatedAt` que el usuario vio contra el recién traído. Esa alerta es solo la primera línea: la garantía real es el **bloqueo optimista** del backend —`setAppointmentStatus`, `rescheduleAppointment` y `appointments.cancel` aceptan `expectedUpdatedAt` y responden `CONFLICT` si el sello no coincide, de modo que una acción sobre datos viejos nunca pisa el cambio ajeno aunque el refresco en segundo plano no haya corrido (react-query pausa `refetchInterval` con la pestaña oculta); y **sobrecupo** (`OverbookingDialog`): la capa de media hora bajo cupos/citas/bloqueos solo se activa con `scheduling.manage`, muestra los cruces reales vía `appointments.checkConflicts`, exige profesional, paciente, motivo y justificación, y esta queda en las notas y en la auditoría.
- `/encounters` — Listado, filtros, nueva atención (+ modo documental `?documentary=true`). **La sede se recuerda entre visitas** (`localStorage`, clave `ibt.encounters.lastSiteId`): a quien no alcanza toda la organización el servidor le exige acotar por sede, y sin esto la pantalla abría vacía en cada turno. Se verifica contra las sedes que el servidor ofrece y se olvida si dejó de estar al alcance. «Limpiar filtros» **conserva la sede** —es el alcance obligatorio de la consulta, no un filtro— igual que en la agenda, y por eso la sede no cuenta para mostrar el botón. Bajo el rango de fechas se escribe en letra lo que se está aplicando («Desde el 4 de marzo de 2026»): el formato de un `<input type="date">` lo decide el idioma del navegador, no la aplicación, y un `03/04` ambiguo en una fecha clínica es un error esperando ocurrir.
- `/encounters/$encounterId` — Tabs con react-form+Zod persistidos en URL: diagnósticos, alergias, observaciones, procedimientos, evolución (SOAP → `clinical_document` `evolucion_medica`), facturación (oculta en documentales). Las **21 pestañas se agrupan en dos filas** —Clínico 9 / Medicación 3 / Órdenes y resultados 3 / Documentos 4 / Administrativo 2—; el grupo activo **se deriva de la pestaña de la URL**, no es estado propio, así que un enlace compartido llega al mismo sitio y las dos filas no pueden contradecirse. **La evolución clínica es la pestaña primera y por defecto**: al recibir a un paciente lo primero que hace falta leer es qué le pasa, en orden y con las palabras del clínico; Cronología queda detrás porque responde otra pregunta —qué registros existen— y no sustituye a la lectura de la nota. `EvolutionTimeline` (`clinicalDocuments.timeline`) muestra columna de fecha con antigüedad relativa, badge «Actual», estado, versión, autor, texto plegado con «Ver detalle» por secciones SOAP, orden configurable y filtro de solo firmadas; las constantes vitales que acompañan a cada nota son las observaciones que referencian **esa versión** del documento, no las cercanas en el tiempo. El enlace que llevaba a `/patients/$patientId` se sustituyó por **«Ver otras atenciones»** (`PatientEpisodesDialog`): salir al módulo de Pacientes rompía el hilo de la atención abierta porque la vuelta era la lista de pacientes, y cada fila del diálogo abre otro episodio sin salir de Atenciones.
- `/clinical-documents` (+ `/$documentId`) — Badges de estado completos, acciones condicionales, secciones legibles
- `/consents` — Consentimientos y autorizaciones de divulgación
- `/medication-orders`, `/service-requests`, `/interconsultations` (+ detalle), `/incapacity-certificates` (+ detalle)
- `/attachments` (+ `/$attachmentId`) — Anexos con entidad vinculada e hipervínculos
- `/audit-events` — Bitácora de auditoría
- `/regulatory-tasks` — Dashboard de cumplimiento con métricas y alertas SLA (permission-aware: cada sección/métrica se oculta sin el permiso de lectura correspondiente — `clinical_documents.read`, `ihce.read`, `clinical_records.read` — en vez de mostrar access denied)
- `/ihce-bundles` (+ `/$bundleId`)
- `/facilities/{organizations,sites,service-units,practitioners}` (+ detalles; profesional incluye card "Cuenta y acceso")
- `/admin/users` — Gestión de usuarios (maneja 403/500 sin permisos)
- `/catalogs`, `/catalogs/$catalogCode` — Padrones peruanos, **solo lectura**: no hay sync desde la aplicación
- `/data-disclosures`, `/patient-requests` (demo en memoria con `PatientRequestsContext`), `/retention-records` (selector de entidad + alcance obligatorio)
- `/settings/security`, `/2fa` — Enrolamiento y verificación TOTP
- `/login` — Login con bootstrap de primer admin y, en dev, botones de acceso rápido con las cuentas test por rol (`physician@ibt-his.local` etc., contraseña `IbtHis2026!`)
- `/chat` — Asistente médico (streaming, contexto de paciente, tool cards colapsables con `TOOL_META` y categorías de color, tools UI interactivas, nuevo chat estable con `prepareSendMessagesRequest` + `ref` del paciente)

### Pendiente frontend

- Portal del paciente (solicitudes de copia) — parcialmente demo en `/patient-requests`

## Seed y Test Infrastructure

### Archivos

- `packages/api/src/seed.ts` — Seed completo que usa los routers oRPC reales (no inserts directos). Doble propósito: poblar datos realistas y actuar como suite de integración.
- `packages/api/src/test-utils.ts` — `ensureSeedUserExists`, `createSeedContext`, `createTestContext`, `createAuthorizationAwareDb` (mocks Drizzle de autorización), `createAuditChainSelect`/`createAuditAwareSelect`/`createAuditAwareInsert` (tail de cadena de auditoría).

### Características del seed

- **Seed user con RBAC**: tras `syncRbacMatrix` el seed asigna al seed user (`seed-user-001`) los roles `security_admin` + `physician` + `billing` (en `user_clinical_role`) y `twoFactorEnabled: true` (DB y sesión sintética). Sin esto los router clients fallan `permissionProcedure` y `requireMfaForPrivilegedAction` (p. ej. `ihce.export`).
- **Usuarios test por rol**: `createRoleTestUsers()` crea una cuenta loginable por cada rol clínico (`physician@ibt-his.local`, `nurse@`, `reception@`, `billing@`, `auditor@`, `security-admin@`, `support@`, `patient-portal@ibt-his.local`, contraseña `IbtHis2026!`) con su `user_clinical_role` org-wide y cuenta credential (`providerId: credential`). En dev, `/login` muestra botones de acceso rápido por rol (`DevQuickLogin` en `login.tsx`, solo `import.meta.env.DEV`).
- 10 pacientes con narrativas realistas (diabetes, asma, prenatal, EPOC, pediatría, ortopedia, salud mental, cardiología, dermatología, gastroenterología) y cobertura completa: appointments, encounters, diagnósticos, signos vitales, procedimientos, prescripciones, administraciones, documentos, consentimientos, divulgaciones, órdenes/resultados, interconsultas, incapacidades, anexos, paquetes IHCE, contactos, identificadores y coberturas.
- Infraestructura base: organización, dos sedes, unidades de servicio, 20 profesionales, pagadores reales desde `CodigoEAPByNit`, vínculo seed user ↔ profesional principal.
- Entidades con router pasan por `createRouterClient(appRouter, { context })`; tablas administrativas sin router se crean por Drizzle manteniendo FKs.

### Comandos

```bash
bun run sync-rbac          # Sincronizar catálogo RBAC (permission, clinical_role, role_permission)
bun run seed               # Seed (incluye sync RBAC al inicio)
bun run seed -- --clean    # Sobrescribir datos previos
```

> El seed carga `--env-file apps/server/.env` (requiere `DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `CORS_ORIGIN`) y se ejecuta desde `packages/api` para que el `DATABASE_URL` relativo resuelva. Si falla con "Failed query", detén el servidor de dev (conflicto de escritura SQLite). Detecta datos previos por el nombre de la organización demo y sugiere `--clean`.

### Validación de repo

```bash
bun run check-types                                                        # Tipos (debe salir exit 0)
bun x ultracite check                                                      # Lint repo completo
cd packages/api && bun --env-file=../../apps/server/.env test \
  src/security/ src/routers/ src/services/ src/ai/ src/clinical-document-policy.test.ts   # Suite completa (~336 pass)
cd apps/server && bun test src/security/hono-security.test.ts              # Endpoints Hono
```

- Los tests **requieren** `--env-file` (los routers cargan `@ibt-his-platform/env/server`; sin env fallan los imports).
- Router tests con procedimientos scoped deben mockear `loadPatientCareSiteLinks` (ver `patients.test.ts`) o implementar `db.selectDistinct` en el mock Drizzle (o usar `createAuthorizationAwareDb`); `admin.test.ts` debe proveer `context.db` o fijar `actor` (`adminProcedure` resuelve permisos vía `getActorAccessContext`).
- `createTestContext` acepta `actor` opcional; por defecto incluye `physicianActorForTests` (con `organizationId`).
- `patient-document-summary.test.ts` usa DB libsql en memoria; `chat-tool-auth.test.ts` restaura spies en `afterEach`.

## Ultracite Code Standards

El repo usa **Ultracite** (preset zero-config sobre Biome). Comandos: `bun x ultracite fix` / `bun x ultracite check` / `bun x ultracite doctor`. `biome.jsonc` excluye `.agents/`, `.pi-lens/` y `apps/web/src/routeTree.gen.ts`, y conserva overrides para rutas `$param.tsx` y el barrel `packages/api/src/index.ts`.

Principios clave: código accesible, performante, type-safe y explícito. `const` por defecto; `unknown` sobre `any`; early returns; `for...of` sobre `.forEach()`; template literals; optional chaining. React: componentes función, hooks al tope, dependencias correctas, `key` por ID, sin componentes anidados dentro de componentes, HTML semántico + ARIA. Errores: sin `console.log`/`debugger`/`alert` en producción; `throw new Error` con mensaje descriptivo. Seguridad: `rel="noopener"` en `target="_blank"`, validar input. Tests: assertions dentro de `it()`/`test()`, async/await, sin `.only`/`.skip`. React 19: `ref` como prop (no `forwardRef`). La mayoría de issues se auto-arreglan con `bun x ultracite fix` antes de commitear.

## Alcance por profesional — las tres capas (2026-09-09)

**Léase antes de tocar cualquier listado clínico o el menú.** Es la
arquitectura que rige quién ve qué, y confundir sus capas es lo que produjo los
defectos que se describen abajo.

| Capa | Pregunta | Dónde vive | Quién manda |
|---|---|---|---|
| **Permiso** | ¿el servidor lo permite? | `security/permissions.ts` | seguridad — deny-by-default, **no se toca** |
| **Espacio de trabajo** | ¿es parte de mi oficio? | `apps/web/src/lib/workspaces.ts` | producto — decide **el menú** |
| **Alcance** | ¿de quién es esto? | vínculo usuario→profesional | **el servidor**, nunca el cliente |

**Regla que no se negocia:** el espacio de trabajo **nunca concede nada**. Un
menú más corto no es seguridad. Si alguien teclea la URL a mano, quien debe
negarle es el servidor. Por eso el alcance se arregló **antes** que el menú.

### El alcance de agenda

Permiso **`scheduling.view_any_agenda`**, que separa lo que `scheduling.read`
juntaba: un médico necesita leer agenda —la suya— y el mostrador necesita
leerla toda. Lo tienen Admisión, Maestro de Agenda, Facturación, Auditoría y
Seguridad; **no** el médico ni enfermería.

Regla pura en `scheduling/agenda-scope.ts`, aplicada en `dailyWorklist`,
`dayBoard`, `appointmentCountsByDay` y `agendaBoard`. Dos decisiones:

- **Omitir el profesional ya no significa «toda la sede»** — era el peor valor
  por defecto, se llegaba a él sin querer.
- **Pedir la agenda de otro se rechaza, no se vacía**: una lista vacía se
  confunde con «ese día no tenía pacientes», que también es información sobre
  otra persona.

### El alcance clínico: «lo mío», no «lo de mis pacientes»

`clinical/own-clinical-work.ts`. **Es la distinción más fácil de equivocar y ya
se equivocó una vez:**

| Dónde | La pregunta | Lo que se ve |
|---|---|---|
| **Menú → Atenciones** | ¿qué tengo yo pendiente? | **las que yo atendí** |
| **Ficha del paciente** | ¿qué le ha pasado a esta persona? | **todo su historial**, con quién lo atendió |

El menú es una bandeja de trabajo; acotarla por *paciente* la llena de trabajo
de otros. Delante de un paciente la pregunta es otra, y contestarla a medias
sería peor que no contestarla.

Cada lista se acota por su propia huella de autoría: la atención por
`encounter_participant` —una atención no es de nadie, se atiende entre varios—,
el documento por el autor de **alguna de sus versiones**, y las demás por su
columna directa (`requested_by`, `issued_by`, `prescriber_id`).

Aplicado en `encounters`, `clinicalDocuments`, `serviceRequests`,
`interconsultations`, `incapacityCertificates` y `medicationOrders`.

> **Aviso para quien toque esto:** el alcance vive en **SQL** y **no se puede
> probar con una prueba unitaria**. Una versión anterior parecía correcta y
> devolvía lo mismo a las dos médicas: al recorrer `encounter` por fuera y por
> dentro, la correlación se comparaba consigo misma y salía siempre cierta. El
> filtro había dejado de filtrar **en silencio**. Se vio cruzando la respuesta
> de la API con la base. Si añade una lista, añada su comprobación al recorrido
> `Clínico · cada médico ve lo suyo`.

### El espacio de trabajo del médico

`/mi-jornada` es su inicio (`/` le redirige allí si solo es clínico). **No es
la agenda del día con menos botones**: la agenda del día es de Admisión —
gestiona la oferta de la sede— y esta contesta «¿a quién me toca atender
ahora?». Sin filtro de profesional, sin selector de sede cuando solo hay una, y
«Iniciar atención» abre el episodio sin pasar por la consola de otro oficio.

Su agenda en calendario reutiliza `/appointments`, acotada por el servidor y
con los filtros que no son suyos ocultos.

Menú por rol: médico **13** rutas (eran 35), enfermería 9, Admisión 8, Maestro
de Agenda 5. Auditoría y soporte lo siguen viendo todo, y no por descuido: para
ellos **la amplitud es el oficio**.

### El rol de farmacia (2026-09-09)

**`pharmacy.dispense`** y el rol `pharmacy`. Dispensar lo guardaba
`clinical_records.write` —que tienen médico y enfermería—, así que **quien
recetaba podía despachar lo recetado**. No lo tiene nadie más.

Dos cosas que conviene saber antes de tocar `medicationDispenses`:

- **`dispensedBy` y `returnedBy` ya no se aceptan del cliente.** Salen del
  vínculo usuario→profesional, como la agenda. Un identificador que decide quién
  eres convierte la firma de un acto en un campo de formulario.
- **`dispense` pide `requireEncounterAccess(..., "read")`, no `"write"`.** No es
  un aflojamiento: lo que autoriza la entrega es `pharmacy.dispense`, y exigir
  escritura de episodio obligaría a darle a farmacia permiso para corregir la
  atención de otro. El alcance por sede y por paciente se comprueba igual.

**Y el alcance de farmacia no es su autoría, es la cola.** «Lo mío» se acota por
huella de autoría, y farmacia no firma nada: con la regla del clínico, sus dos
pantallas se abrían **vacías** con todas las cifras en verde. Sin filtrar,
Prescripciones le contesta lo que nadie ha despachado en sus sedes
(`pendingDispenseCondition`), y una receta sale de la cola sola al entregarse.

> **Lección, y vale para los roles que faltan:** un rol nuevo no está probado
> hasta que se abre la aplicación con su cuenta. Una lista vacía no da error —
> parece que no hay trabajo.

Cuenta: `pharmacy@ibt-his.local`, ligada a un químico farmacéutico sembrado
**aparte** de `practitionerData`: esa lista rota como participante de las
atenciones y titular de parrillas, y farmacia no atiende consulta.

### Cuentas de médico con agenda propia

`morales@ibt-his.local` (Psiquiatría) y `vargas@ibt-his.local` (Ginecología).
Existen porque las cuentas por rol prueban **permisos** y estas prueban
**alcance**, que no es lo mismo: `physician@` está ligada a un profesional sin
parrilla, así que entrar con ella no enseña ninguna jornada.

La siembra liga **por nombre y no por índice** —un índice equivocado apunta en
silencio a un profesional sin parrilla, que es como nació el defecto— y
**revienta** si el profesional no tiene cupos publicados.

---

## Cambios recientes

### 2026-09-09 — Cuatro conceptos que compartían una columna

Profesión, especialidad, rol y UPSS eran, en la práctica, lo mismo: cadenas de
texto libre en cualquier campo que quedara a mano.

- **`SPECIALTIES` era un array de dieciocho entradas dentro de un módulo de
  agenda.** Sin fuente, sin versión, sin estado de revisión, y mezclando tres
  ejes: especialidades reales, **profesiones** (`ENFERM`, `PSICOL`, `NUTRIC`,
  `FISIOT`, `ODONTO`) y una **UPSS** (`URGENC` —que además es el término
  colombiano; en Perú es *emergencia*—). Ahora es
  `config/master-data/specialties.v0.yaml`, 21 entradas, cada una declarando a
  qué profesión pertenece (`GAP-ESP-001`).
- **`practitioner_role.role_code` guardaba «Cardiología» para unos y «Farmacia»
  para otros.** Una especialidad y un servicio, ninguno de los dos un rol. Con
  tres conceptos en una columna no se puede consultar ninguno. Ahora `role_code`
  es el rol de acceso de `CLINICAL_ROLES` y la especialidad vive en
  `practitioner_role.specialty_code`, que es donde la pone FHIR.
- **La profesión no llegaba a la base.** Estaba en `professional-types.v0.yaml`
  y lo único escrito era el colegio, del que había que deducirla hacia atrás —y
  la siembra escribía `CMP` a los veinte, incluidas la enfermera, la psicóloga y
  la nutricionista, que no se colegian ahí—. Nace
  `practitioner.professional_type`, y el router **rechaza el par incoherente**:
  una enfermera con CMP no pasa.
- **Tres vocabularios se publicaban y no se hacían cumplir.** `service_units`,
  `pharmaceutical_forms` y `dose_units` tenían `list*()` y les faltaba el
  `isKnown*()`: la pantalla ofrecía los códigos correctos y la API aceptaba
  cualquier cadena. Por eso `service_code` guardó `CON-EXT` toda la vida del
  proyecto, y por eso convivían «Tableta», «tableta» y «tablet».
- **La forma y la unidad ahora se guardan canónicas, no solo se validan.** Si se
  acepta «tableta» y se guarda «tableta», la base sigue teniendo tantas
  variantes como manos escribiendo. Se compara sin tildes ni mayúsculas —
  «cápsula» y «capsula» son la misma palabra— y se escribe el código. Lo que
  **no** se hace es adivinar: `CON-EXT` no se parece a `CONSULTA_EXTERNA`.
- **La barrera nueva encontró dos huecos al sembrar:** `inhalación` (el
  vocabulario lo llama `PUFF`) y `vial`, que faltaba y se añadió.

Migración `0030_ejes_profesional_y_upss`, escrita a mano: traduce los códigos y
reparte lo que `role_code` guardaba a la columna que le toca. Las UPSS
`CON-EXT`/`URG-24H`/`IMG-DX`/`LAB-CLI` pasan a las canónicas —no se pierde nada:
`URG` duplicaba `care_setting` y el «24H» ya estaba en el nombre—.

**La UI ya consumía catálogos por API y eso se conserva**; lo que cambió es de
dónde saca el servidor la lista. Se retiraron las tres listas que sí estaban
escritas a mano en React: cinco unidades de dosis en el formulario de receta
(el vocabulario declara diez, y las otras cinco no se podían elegir), los tipos
de documento del profesional (ofrecía `PEP`, colombiano, que el servidor
rechaza) y nueve «roles» que eran profesiones y cuyos códigos no existen.

Recorrido `terminology-axes.e2e.ts`, **27 comprobaciones**: valores válidos que
persisten y se releen, valores inválidos que el servidor rechaza nombrando el
catálogo, y que la DB no queda con el valor rechazado. Su limpieza va en
`finally` — con ella al final del cuerpo, un fallo a mitad dejaba una unidad de
más y desviaba el recorrido de pantalla siguiente.

### 2026-09-09 — El contenido ya era peruano; las etiquetas todavía no

La tanda anterior se llevó el módulo RIPS y sus padrones. Quedaron vivas cinco
columnas cuyo **nombre** seguía siendo colombiano aunque el dato ya no lo fuera,
que es el peor de los dos estados: cuando el valor es correcto, nadie vuelve a
mirar la etiqueta.

- **`organization.reps_code` se retira, no se renombra.** El REPS registra a la
  persona jurídica; RENIPRESS registra al establecimiento. No es la misma
  columna en otro idioma: es otro sitio del modelo. El código peruano nace en
  **`site.ipress_code`**, que no existía — estaba declarado en
  `facilities.v0.yaml` desde el principio y la siembra lo tiraba, así que
  ninguna atención podía identificar su establecimiento ante SUSALUD.
- **`tax_id` → `ruc`, vaciando lo que guardaba.** Era un NIT de nueve dígitos.
  Renombrar la columna y dejar el valor es la misma mentira al revés: etiqueta
  peruana sobre un número que no lo es. Se retira a
  `legacy_colombian_organization_identifiers` y la columna queda vacía.
- **`municipality_code` → `ubigeo_code`** en sede y paciente, y la **sede pasa a
  validarse** contra el padrón del INEI, cosa que hasta hoy solo hacía el
  paciente. Un UBIGEO inventado entraba por el maestro sin que nadie mirara.
- **`procedure_record.cups_code` → `procedure_code`.** Guardaba CPMS desde la
  0028. Se nombra por lo que es —el código del procedimiento— y no por el
  catálogo del día, que se declara aparte en `catalog_reference_name`.
- **La tarjeta «RIPS» del panel de dirección enlazaba a una ruta borrada** y se
  alimentaba de `const ripsTotal = 0` escrito a mano. Un indicador que no mide
  nada y lleva a un 404 en la pantalla que mira quien dirige.
- **«Bundles FHIR/RDA» no son FHIR.** `bundle_json` guarda JSON propio. La
  pantalla ahora lo dice. No hay capa de interoperabilidad, y anunciar una que
  no existe es una afirmación falsa en un producto sanitario.
- **El formulario de paciente ofrecía PEP, PPT y NIT.** Tres tipos de documento
  colombianos en una lista escrita a mano que el servidor rechazaba: opciones
  que no se podían guardar. Las dos pantallas leen ya el catálogo canónico, como
  hacía `nuevo.tsx`.
- **`visit-type.ts` se justificaba con CUPS, RIPS y «el criterio de las EAPB».**
  El eje es clínico y no cambia; la razón era prestada. Reescrita, y la ventana
  de doce meses declarada como criterio del prestador (`GAP-AGE-001`).
- **Los plazos de retención siguen siendo colombianos, y ahora lo dicen**
  (`GAP-RET-001`). Cambiarlos de memoria sería inventarse un plazo legal, que es
  peor que arrastrar uno declarado.

Migración `0029_peru_canon_identificadores`, escrita a mano como la 0028 y por
la misma razón: lo único que pierde una columna copia antes a su tabla de
legado. Verificada aplicándola sobre una copia de `local.db` — el REPS y el NIT
quedan en el legado, y los 37 procedimientos y 10 pacientes conservan su código.

Cuatro pruebas nuevas en `facilities.test.ts` cierran la puerta: un NIT de nueve
dígitos por RUC, un RUC con prefijo inexistente, el UBIGEO `05001` —que es
MEDELLÍN en la DIVIPOLA— y un código IPRESS que no tiene ocho dígitos. Se
comprobó que **fallan** al quitar las validaciones; una prueba que pasa siempre
no prueba nada.

### 2026-09-09 — La terminología es peruana, y lo colombiano se retiró entero

- **Total: 1.288 pruebas, 369 comprobaciones E2E en 25 recorridos, 10 por pantalla, 9 invariantes.** Diez roles, **28 permisos** (eran 31: se fueron `rips.read`, `rips.sync` y `rips.export`). Migraciones `0027`, `0028`, `0029` y `0030`. Procedencia de cada padrón en [`resources/peru/PROCEDENCIA.md`](resources/peru/PROCEDENCIA.md).
- **Cinco padrones oficiales, cargados y verificables.** UBIGEO del INEI (25 departamentos · 196 provincias · **1.891 distritos**, ODbL), **CPMS** del MINSA (RM 550-2023, **11.945 procedimientos**), **CIE-10** del MINSA (12.639 subcategorías), países ISO 3166 y 2.105 principios activos ATC/DCI. **31.467 entradas**, con el fichero original y su sha256 en `resources/peru/origen/`.
- **`GAP-GEO-001` cerrado.** El selector de distrito estaba vacío a propósito porque no había padrón; ahora la residencia del paciente baja hasta el distrito y `isKnownUbigeo` comprueba los tres niveles. Los nombres van **tal cual los publica el INEI** —mayúsculas, sin tildes— y la tilde es una capa de presentación declarada aparte, solo para los 25 departamentos: corregir la ortografía del dato oficial es empezar a editarlo.
- **Sin descarga en caliente.** `rips-sync.ts` bajaba 34 catálogos de SISPRO al sembrar. Los ficheros están ahora versionados, por dos razones que no son comodidad: una siembra no puede depender de que un portal del Estado esté en pie —mientras se hacía esto, el de SUSALUD no lo estaba— y un padrón tiene que poder auditarse contra su original.
- **Lo que se retiró del episodio, se retiró con rastro.** `service_group_code`, `cause_external_code`, `finalidad_consulta_code` y `condicion_destino_code` solo alimentaban el fichero RIPS: se copiaron a `legacy_rips_encounter_reporting` antes de borrar las columnas, igual que se hizo con `care_modality` en ADR-0001. **`admission_source` no**: de dónde viene el paciente es un hecho asistencial, y se queda con vocabulario propio.
- **Los vocabularios pequeños tenían dueño equivocado.** El tipo de diagnóstico se validaba contra `RIPSTipoDiagnosticoPrincipalVersion2`, que es la Resolución 2275 de **Colombia**: un HIS peruano escribía en la historia el código de otro país. Ahora salen de `config/master-data/clinical-vocabularies.v0.yaml`, declarados como **vocabulario operativo interno, no regulatorio**, con códigos en palabras y no en números — un `01` se lee como código MINSA, un `PRESUNTIVO` no.
- **El catálogo de medicamentos se redujo a lo que sostenía las barreras.** De 165.949 presentaciones del CUM colombiano —con su registro INVIMA— a **2.105 sustancias ATC/DCI**. Es más correcto además para Perú, donde se prescribe por DCI: el formulario ya no rellena concentración ni vía desde una presentación comercial, porque esas son de la presentación y no del principio activo. Declarado **provisional**: la clasificación es de la OMS, pero qué sustancias trae la lista todavía no es el petitorio de DIGEMID.
- **El padrón no se edita desde la aplicación**, y hay una prueba que falla el día que alguien añada un `create`. Un padrón al que se le pueden añadir filas deja de ser un padrón.
- **Comprobado rompiéndolo.** Quitada la validación de procedimientos, el recorrido `Padrones peruanos` deja de rechazar el CUPS colombiano y lo **acepta**: 9/10. La primera versión de ese ataque dio un falso verde porque el servidor no había recargado el router — la trampa que §8 ya advertía, ahora comprobada.
- **Dos recorridos ajenos estaban mal escritos y se arreglaron.** El de admisión cogía el primer cupo libre de dentro de una hora y luego exigía que cancelar lo devolviera a la agenda, cuando la política **retira** a propósito un cupo demasiado próximo: fallaba o no según la hora del día. Y buscaba su cupo dentro de una página de 2.000 sobre 6.899. Ninguno de los dos era un defecto del sistema.

### 2026-09-09 — Dispensar vuelve a ser un acto con responsable

- **Total: 1.250 pruebas, 343 comprobaciones E2E en 24 recorridos, 10 por pantalla, 9 invariantes con 0 incumplimientos.** Diez roles clínicos y 31 permisos. Sin migración: el rol y el permiso se sincronizan con `bun run sync-rbac`, que corre dentro de la siembra.
- **Quien recetaba podía despachar lo recetado.** `medicationDispenses` lo protegía `clinical_records.write`, que tienen médico y enfermería. Ahora existe **`pharmacy.dispense`** y el rol **`pharmacy`** que lo tiene, con `patients.read`, `encounters.read`, `clinical_records.read` y `facilities.read` — lee **para poder frenar**, no para documentar.
- **Y la entrega quedaba a nombre de quien dijera el formulario.** `dispensedBy` y `returnedBy` salían del input; ahora del vínculo usuario→profesional. Es el mismo defecto que se corrigió en la agenda: un identificador que decide quién eres no puede venir del cliente. Una cuenta sin vínculo no puede dispensar, y el mensaje explica por qué.
- **El hallazgo salió de entrar con la cuenta, no de leer el código.** Con el rol construido y las 343 comprobaciones en verde, farmacia aterrizaba en dos pantallas **vacías**: el alcance «lo mío» se acota por autoría y farmacia no firma nada. Es el defecto de las seis pantallas rotas en su versión silenciosa — una lista vacía no da error, parece que no hay trabajo.
- **Su bandeja es la cola.** `pendingDispenseCondition`: recetas sin ninguna dispensación, en las sedes que alcanza. Se vacía sola al entregar, que es la misma regla de `staffAlerts` —un aviso se apaga cuando el hecho deja de ser cierto, no cuando alguien lo lee—.
- **Comprobado rompiéndolo, las dos veces.** Concediendo `pharmacy.dispense` al médico, falla «la médica que prescribe no puede dispensar»; desactivando la condición de la cola, falla «una vez despachada sale de la cola». Un recorrido que pasa siempre no prueba nada.
- **Enfermería pierde `/desperdicio`**: lo tenía porque no había nadie más a quien dárselo. Los huecos de farmacia **siguen abiertos** y no los cierra esto: `GAP-MED-001` (padrón DIGEMID/SISMED), `GAP-PHARM-001` (corpus de farmacia ambulatoria) y `GAP-PHARM-002` (firma de los catálogos de interacciones y dosis). Lo que se cierra es quién responde por una entrega, que no estaba en el registro de brechas porque no era normativo sino nuestro.
- **Lo que deja pendiente:** dentro del episodio no hay espacio de trabajo por rol, así que farmacia ve pestañas que el servidor le niega. El menú se acota; el episodio, todavía no.

### 2026-09-08 — Qué producto se entregó, y una escalera que nunca para a farmacia

- **Punto 3 del plan peruano (C-1 y C-2).** Total: **1.221 pruebas, 296 comprobaciones E2E, 10 por pantalla**, 9 invariantes con 0 incumplimientos. Migración `0026_strong_union_jack`. Política en [`config/master-data/medication-product-policy.v0.yaml`](config/master-data/medication-product-policy.v0.yaml).
- **La prescripción nombra un principio activo; farmacia entrega un producto.** Eran dos cosas distintas y solo constaba la primera: se sabía que salió «paracetamol 500 mg» y no cuál de los treinta del mercado. Sin eso no hay trazabilidad de lote hacia el paciente, y una alerta sanitaria sobre un fabricante no se puede convertir en una lista de pacientes. `medication_dispense` gana `product_name`, `codigo_sismed`, `origen_dato` y `sismed_missing_reason`.
- **`codigoSismed` es nullable, y no por comodidad.** El padrón oficial no está cargado y no depende de este equipo (GAP-MED-001). Un `NOT NULL` pararía a farmacia por un hueco de catálogo — el pecado exacto del sistema al que se sustituye.
- **La escalera OFF → SOFT → HARD, y ninguna posición detiene a farmacia.** `OFF` no pregunta; `SOFT` acepta el vacío y lo deja escrito; `HARD` exige un **motivo tipificado** para despachar sin código. `HARD` no es un muro: es una pregunta que siempre se puede contestar eligiendo de una lista, no consiguiendo el código. **Verificado subiendo el modo a HARD y ejercitando las dos mitades**: sin motivo rechaza con un mensaje que dice cómo seguir; con motivo despacha y registra el hueco.
- **`origenDato` es el campo que impide confundir un dato local con uno oficial.** Sin él, un nombre tecleado a mano y un código de padrón se leen igual. Su vocabulario es deliberadamente de palabras (`CAPTURA_MANUAL`, `CATALOGO_LOCAL`) y no numérico: un `01` aquí se podría confundir con un código DIGEMID o SISMED, que es justo la confusión a impedir. Y **no se ofrecen los orígenes oficiales** mientras su padrón no esté cargado — ofrecerlos invitaría a marcar como venido de SISMED algo tecleado a mano.
- **El histórico se declara, no se retro-adivina (C-2, R—07).** Las 24 dispensaciones previas quedan como `NO_IDENTIFICADO` por el `DEFAULT` de la migración. Se podrían inferir por principio activo y fecha, y sería mentira con apariencia de dato: un producto inferido pasa las validaciones y llega al regulador como si alguien lo hubiera visto.
- **La política se pregunta, no se hardcodea.** `medicationDispenses/productPolicy` devuelve el modo, **el porqué del modo** y los orígenes seleccionables. Quien vea que no se le pide el código merece saber si es que no hace falta o que el padrón no está cargado — sin eso, el hueco se lee como descuido.
- **Una incoherencia de formulario no para una dispensación.** Un motivo de ausencia junto a un código presente se descarta y queda dicho en la nota, en vez de rechazarse: el producto se identificó, y detener la entrega por una contradicción que no afecta al hecho sería la regla equivocada.

### 2026-09-08 — La siembra limpia encontró lo que las puertas verdes no

- **Total: 1.209 pruebas, 291 comprobaciones E2E, 10 por pantalla, 9 invariantes con 0 incumplimientos.** Integrados los PR 15 (regresión de desactivación de parrilla) y 19 (gobernanza del repo); del PR 16 se rescató solo el trozo que aquí faltaba. Los otros siete PRs abiertos ya estaban contenidos en esta rama.
- **`bun run seed --clean` fallaba, y las puertas estaban verdes.** Es el hallazgo que importa del día: las pruebas, el E2E y las invariantes corrían sobre una base **ya sembrada**, así que ninguna ejercitaba el camino que crea los datos desde cero. La guardia de reserva (H-A) llevaba horas en verde sin que nadie hubiera comprobado si el seed podía cruzarla.
- **Dos defectos debajo, y el segundo llevaba ahí desde siempre:**
  - Las citas históricas del seed se crean a horas que no salen de ninguna parrilla. Ahora se declaran `MIGRACION_HISTORICA`, que es lo que son.
  - **El seed citaba a dos pacientes con el mismo profesional al mismo minuto.** La hora era idéntica para todos —solo cambiaba el mes— y la rotación de profesionales hacía coincidir a dos. Es exactamente el estado que la guardia existe para impedir, produciéndose en la siembra de demostración. Cada paciente se separa ahora 45 minutos: no 30, porque las citas duran 30 y dejar el margen justo invita a que el próximo cambio lo rompa sin enterarse.
- **Regla que sale de esto, y que amplía R-OP-4:** una siembra limpia es parte de las puertas, no un paso previo. Verde sobre una base existente solo dice que el sistema no se rompe con datos que ya están; no dice nada sobre el camino que los crea. **`bun run seed --clean` va antes que el E2E, siempre.**
- **Del PR 16 se rescató la reconciliación del correo de la cuenta de siembra.** La cuenta se identifica por id fijo, así que una base sembrada antes del cambio de dominio `wellfit → ibt-his` conservaba el correo viejo: el que anuncian los documentos y el acceso rápido del login no existía, y no había error visible hasta el intento de sesión. En una máquina que no sea la de desarrollo, eso es una demostración que no arranca.

### 2026-09-08 — La cita se podía crear rodeando la agenda entera, y el episodio cerrarse sin nada

- **`appointments.create` dejaba citar a dos pacientes a las 09:00 con el mismo médico.** Comprobado con una petición real antes de tocar nada: sin cupo, sin comprobar cruce, sin consumir parrilla, en un día sin parrilla ninguna. Total: **1.193 pruebas y 291 comprobaciones E2E**, 9 invariantes con 0 incumplimientos. Migración `0025_handy_black_panther`. Auditorías en [`docs/governance/auditoria-puertas-de-escritura.md`](docs/governance/auditoria-puertas-de-escritura.md) y [`auditoria-rutas-de-usuario.md`](docs/governance/auditoria-rutas-de-usuario.md).
- **La puerta no se cierra: lleva guardia y motivo tipificado**, como el sobrecupo. Registrar a posteriori una cita pactada por teléfono o en mostrador es operación diaria de hospital, y cerrarla obligaría a inventar una parrilla falsa para poder anotar algo que de verdad pasó. `appointment.booking_origin` distingue `grid` de `extemporaneous`, con motivo de un vocabulario **operativo interno, no regulatorio** — no son códigos MINSA ni SUSALUD.
- **La distinción que lo sostiene: el motivo legitima estar fuera de la parrilla, no pisar a otro paciente.** Dos personas a la misma hora con el mismo profesional no es un caso a justificar, es un error, y ningún motivo lo vuelve aceptable. Por eso el cruce se comprueba **antes** que el motivo: al revés, a quien intenta citar encima de otro se le contestaría «falta el motivo» y lo daría por un trámite.
- **`services/encounter-closing.ts`, el único punto de cierre.** Simétrico a la creación: exige financiador (D-1) y diagnóstico principal (D-2), y cierra las participaciones abiertas con la fecha del propio episodio. `encounters.close` no exigía nada de eso. **Las invariantes vigilaban esto por detrás, pero una red atrapa después y una guardia impide antes** — cuando la red saltaba, el episodio ya estaba cerrado y el paciente en su casa.
- **La guardia de ruta única cubre ahora abrir, cerrar y citar**, y las cinco sondas se comprobaron rompiéndolas a propósito. **Una de ellas era decoración:** la que verificaba que el router llamaba a `validateBooking` seguía verde con la llamada renombrada, porque buscaba el nombre y la línea del `import` ya lo contiene. Se descubrió probándola, y no había otra forma.
- **La regla nueva paró dos recorridos que citaban a horas arbitrarias.** La respuesta correcta era que lo declararan —*son* registros fuera de parrilla— no aflojar la regla ni fabricarles una parrilla.
- **Cinco reglas operativas escritas** en [`docs/governance/invariantes-de-dominio.md`](docs/governance/invariantes-de-dominio.md): una red no sustituye a una guardia; una puerta sin guardia produce un síntoma por cada regla; una prueba que no se ha visto fallar es decoración; **el seed obedece los mismos invariantes que producción**; y toda ruta de creación que un usuario recorre por pantalla necesita un E2E que pase por la pantalla.
- **Deuda con disparador, no con fecha (D-OP-1):** las barreras clínicas se orquestan por duplicado en el agente de IA y en el router. Hoy ninguna prescripción se las salta. Se unifica **antes de añadir la siguiente barrera**, no en una fecha — añadirla antes la dejaría aplicada en una puerta y ausente en la otra. Duplicada envejece peor que ausente, porque parece resuelta.
- **Y un hallazgo que corrige el ADR-0001: la agenda ya tiene modalidad, con telesalud dentro.** `availability_schedule.modality` usa `presencial | telemedicina | domiciliaria`, y hay 1.092 cupos de telemedicina sembrados. Cuando la telesalud tenga que llegar al episodio, el vocabulario **no hay que inventarlo ni preguntarlo**: ya existe, es neutro y no viene de la 2275/2023. La pregunta al cliente cambia de forma.
- **No hay ninguna comprobación E2E que pase por la pantalla**, y por eso «Nueva atención» pudo estar rota sin que nadie lo notara: el recorrido creaba episodios llamando a la API con los valores correctos, así que **el hueco quedó tapado justo por lo que parecía cubrirlo**. Revisados todos los formularios alimentados por catálogo, era un caso único y no una plaga.

### 2026-09-08 — Había dos puertas para crear un episodio y solo una tenía guardia

- **`services/encounter-creation.ts` es el único punto de creación de episodios.** Total: **1.175 pruebas y 287 comprobaciones E2E**, 9 invariantes en verde con **0 incumplimientos** (la siembra ya no nace rota). Migración `0024_romantic_lethal_legion`. Decisión en [`docs/governance/adr-0001-modalidad-de-atencion.md`](docs/governance/adr-0001-modalidad-de-atencion.md), auditoría en [`docs/regulatory/peru/auditoria-captura-campos-seccion-5.md`](docs/regulatory/peru/auditoria-captura-campos-seccion-5.md).
- **El síntoma era la modalidad partida en dos idiomas** —26 episodios con `01`, 3 con `intramural`—. **La causa era que `scheduling.startEncounter` insertaba directo**, con valores por defecto (`"ambulatory"`, `"intramural"`) que ningún vocabulario del sistema admite, mientras `encounters.create` validaba contra los catálogos. Una puerta sin guardia no produce un problema: produce uno nuevo por cada regla que se añada — hoy la modalidad, mañana la cobertura o la ubicación.
- **`startEncounter` ya no crea: invoca.** Toda la validación vive en un sitio, y `encounter-creation.guard.test.ts` recorre el fuente y **falla si aparece una segunda ruta de inserción**. Se comprobó que falla de verdad metiendo una a propósito. Es una invariante que no se puede escribir en SQL: una base sana hoy no dice nada de una puerta que nadie ha cruzado todavía.
- **`care_modality` y `modalidad_atencion_code` retiradas al legado** (`legacy_rips_encounter_modality`, con los 29 episodios copiados antes de soltar las columnas). Se validaban contra la **misma** tabla RIPS desde la misma función: eran el mismo hecho escrito dos veces. Y el eje que expresaban —presencial/extramural/telesalud— es **ortogonal** a ambulatoria/urgencias/hospitalización: una teleconsulta es las dos cosas. `encounterClass` queda como fuente única de lo que pide §5.
- **Re-vocabularizar la columna habría sido conservar el envase colombiano para meter dentro un concepto peruano distinto**, que es como nacen los residuos que luego no hay quien identifique. Si el cliente confirma que hace telesalud, nace como campo propio y ortogonal — el ADR deja escritas sus condiciones para que nadie reintroduzca la columna dentro de seis meses.
- **El generador RIPS falla ruidosamente** (`RipsGeneratorRetiredError`) en vez de emitir el campo vacío. Un generador de legado que produce ficheros incompletos en silencio es peor que uno que se niega a arrancar: el segundo se descubre el primer día, el primero el día de la auditoría. El cuerpo se conserva sin invocar — el mapeo campo a campo es documentación del formato, y G-02 pide coexistencia, no amnesia.
- **Regla nueva: un mapa de etiquetas se deriva de un vocabulario cerrado, nunca es un superconjunto escrito a mano.** `ENCOUNTER_CLASS_LABELS` tenía ocho entradas para un vocabulario de cuatro, y los desplegables se construían **desde el mapa**: ofrecían «Ambulatoria» dos veces y una «Virtual» que el servidor rechaza. Peor, un valor inválido guardado se pintaba con etiqueta bonita, indistinguible de uno correcto. Ahora el mapa vive en el dominio junto a la lista de la que se deriva, lo garantiza el compilador, y **lo no reconocido se pinta crudo y marcado** (`ClinicalCode`). Un dato inválido que se pinta como válido es peor que un dato inválido visible.
- **Tres defectos más, encontrados al recorrerlo:**
  - **«Nueva atención» no podía crear ninguna atención.** El desplegable «Clase de atención» estaba conectado al catálogo RIPS `GrupoServicios` (01–05: Consulta externa, Internación, Quirúrgico…) y el servidor valida ese campo contra `AMB/EMER/IMP/OBSENC`. Cada envío se rechazaba. Nadie lo vio porque el seed y la agenda crean episodios por otros caminos.
  - **`generateRipsPayload` lanzaba de forma síncrona** pese a declarar `Promise`: el error llegaba a los llamadores **antes de que existiera la promesa**, saltándose todo `.catch()`. Lo encontraron sus propias pruebas.
  - **El seed producía tres estados imposibles en cada siembra limpia** —24 episodios cerrados sin financiador, 2 sin diagnóstico principal, 24 participaciones abiertas en episodios cerrados—. El saneador los arreglaba después; ahora no hay nada que sanear porque no se crean. `encounters.close` es una **tercera puerta**, esta vez de cierre, y no pasa por el alta: queda reportado, no arreglado.

### 2026-09-08 — El financiador, el diagnóstico principal, y nueve estados que la base no debe admitir

- **`bun run invariants` y `bun run sanitize`** (en `packages/api`). Total: **1.165 pruebas y 286 comprobaciones E2E**. Migraciones `0022_faithful_sharon_carter` (cobertura del episodio) y `0023_true_lethal_legion` (`compliance_exception`). Documentado en [`docs/governance/invariantes-de-dominio.md`](docs/governance/invariantes-de-dominio.md).
- **D-1 · el financiador cuelga del episodio, no del paciente.** Un paciente cambia de aseguradora y sus episodios pasados no cambian de pagador: leer la cobertura del paciente al reportar reescribe la historia cada vez que alguien cambia de trabajo. `encounter.coverage_id` más `encounter_coverage_period` para el historial — un ingreso largo puede cambiar de financiador a mitad, y lo prestado antes lo sigue debiendo el primero.
- **Nullable a propósito, y no por comodidad.** Un paciente inconsciente en urgencias no tiene cobertura verificada; un `NOT NULL` ahí impediría abrirle el episodio. **Una regla de datos no puede impedir atender**, igual que no puede impedir despachar. La exigencia vive donde importa: no se cierra sin financiador. Y el motivo se pide al *cambiar*, no al asignar — completar no es corregir.
- **D-2 · no se cierra un episodio sin diagnóstico principal** (`rank = 1`). Se comprueba **antes** que el destino de egreso: con las dos cosas mal, se avisa primero de la clínica y no de la de trámite. Solo a cierre futuro; los 2 episodios ya cerrados quedan declarados como `ANTERIOR_A_REGLA` con la fecha de activación — R—07 prohíbe reescribir el pasado, pero **deuda declarada no puede ser deuda silenciosa**.
- **Nueve invariantes de dominio, en SQL y no en el ORM**, para correrlas contra cualquier base —una copia de producción, un volcado de soporte— sin levantar la aplicación. No son pruebas unitarias: una prueba dice que una función se comporta con las entradas que le doy; esto dice que la base **no contiene un estado imposible**. El proceso sale con código distinto de cero si hay algo sin declarar, así que sirve de puerta en CI y no solo de informe.
- **Nacieron de un incidente que parecía menor:** un recorrido E2E falló a mitad, su limpieza no corrió, y quedaron dos camas ocupadas por episodios que ya no existían. Se liberaron a mano y ahí podría haber terminado — pero es un estado que el sistema *permitió representar*, y si lo permite en desarrollo lo permite en producción, donde nadie mira.
- **Dos defectos reales, encontrados por ellas el primer día:** el alta **no cerraba las participaciones** —24 profesionales figuraban como responsables de atenciones terminadas, con la carga asistencial mal atribuida para siempre—, y el seed fechaba las dispensaciones en «ahora» sin mirar la ventana del episodio, produciendo 4 posteriores al cierre que el router ya prohibía.
- **Al sanear no se inventa nada.** Se cierra una participación con la fecha de su propio episodio porque eso es un hecho; no se rellena un diagnóstico principal porque eso sería escribir contenido clínico que nadie escribió; y a un paciente sin ninguna cobertura registrada **no se le inventa un financiador**.

### 2026-09-08 — Portal del paciente y RIPS: dos puertas, una abierta de más

- **Defecto real: la cuenta de portal veía la historia clínica de la sede entera.** Listaba los diez pacientes con nombre, documento y fecha de nacimiento, y abría la atención completa de cualquiera de ellos. Encontrado escribiendo el recorrido, no leyendo el código.
- **La causa: el usuario de portal está ligado a una sede, igual que el personal**, porque la tabla de roles es la misma. Cualquier alcance por sede lo trataba como si trabajara allí. `patientMatchesActorHorizontalScope` ya devolvía `false` para el portal — pero era **la única** ruta que lo consultaba; `requirePatientListScope` y `requireEncounterAccess` iban por el alcance de sede y le respondían con datos.
- **La regla vive ahora en un sitio y se aplica en los tres** (`assertNotPatientPortalOnly`), y deja acta como cualquier otra denegación: un intento registrado, no solo rechazado.
- **Lo que falta para que el portal sirva no es aflojar el alcance, es el vínculo titular**: nada dice todavía que esta cuenta *es* este paciente. Mientras no exista, no alcanzar a nadie es la única postura defendible — y el recorrido la ejercita, así que se pondrá rojo el día en que alguien la afloje porque «el portal no muestra nada». `R-SEC-011` baja a **Bajo** en mecanismo y sigue abierto de producto.
- **RIPS: el recorrido dice en voz alta que la pila no es peruana.** Comprueba que `CatalogoCUMs` sigue trayendo sus 165.949 entradas desde `fevrips.sispro.gov.co`, para que nadie despliegue esto creyendo que el padrón peruano ya está dentro. No es un hallazgo nuevo: está declarado en `GAP-REP-001`. Es una comprobación **contra el olvido**.
- **Lo que sí defiende de RIPS es el mecanismo, no la conformidad**: no se valida lo que no se ha generado, generar exige segundo factor, crear una exportación no es un permiso clínico —quien la genera manda datos de pacientes fuera de la institución— y leer un catálogo de códigos **no** es exportarlo, porque si lo fuera la barrera se volvería un estorbo diario y alguien acabaría repartiendo el permiso.
- **1.132 pruebas y 280 comprobaciones E2E en veintiún recorridos.**

### 2026-09-08 — Avisos al personal: la campana que se apaga sola

- **La bandeja de traspasos existía y nadie sabía que tenía algo dentro.** Quien recibe no vive con la pantalla de «Traspasos recibidos» abierta, así que un traspaso entregado era un texto correcto, completo y **que nadie iba a leer**. Ese era el agujero: no en el traspaso, sino entre entregarlo y que alguien se entere.
- **No se reutilizó la tabla de avisos que ya había, y con razón.** `notification` es **para el paciente**: recordatorios que salen por SMS o correo, con bandeja de salida y reintentos. Esto es lo contrario — nadie sale del sistema, el destinatario es **un servicio** y lo que se avisa es trabajo pendiente. Meter las dos cosas en una tabla habría obligado a que cada consulta preguntara cuál de las dos era.
- **El principio que sostiene todo lo demás: un aviso no se cierra porque alguien lo lea, sino porque el hecho que lo provocó dejó de ser cierto.** El aviso de un traspaso pendiente se apaga cuando alguien **acepta el traspaso**, no cuando pulsa «visto». Una bandeja que se vacía leyendo se vacía sola el primer día y deja de decir nada el segundo. Marcar como visto existe y es otra cosa: sirve para que el equipo sepa que alguien está en ello, y el aviso sigue abierto.
- **`clinical/staff-alerts.ts` es módulo puro y reutilizable desde el primer día.** El traspaso es su primer usuario, no el único: cada tipo de aviso declara su severidad inicial y a los cuántos minutos escala, para que dos sitios distintos no describan el mismo hecho de dos maneras. `publish-staff-alert.ts` es el publicador que conecta el hecho clínico con el aviso.
- **La campana vive en la barra superior**, así que acompaña al usuario por todo el sistema en vez de esperarlo en una pantalla. «Abrir» lleva directo a la bandeja del servicio correcto, no a una lista genérica donde haya que buscar.
- **Defecto encontrado al construirla: `getMyAccess` no devolvía la sede del usuario.** La campana no puede preguntar «¿qué hay para mí?» sin saber dónde está. Se añadió al contexto de acceso, que es donde vive el resto del alcance, y sirve para más pantallas que esta.
- **Defecto encontrado al cerrar el ciclo en pantalla: la campana no se apagaba al aceptar.** La bandeja se vaciaba y el contador seguía marcando uno, porque aceptar el traspaso no invalidaba la consulta de avisos. Es exactamente el fallo que convierte un aviso en ruido: si el contador miente una vez, se deja de mirar. Corregido y comprobado en la pantalla — se apaga al instante.
- **1.132 pruebas y 280 comprobaciones E2E en veintiún recorridos**, corridas varias veces. El residuo de una vuelta está **medido y declarado** en `MONOREPO_LOCAL_BOOT.md`: +9 citas (ocho canceladas, una completada), −1 cupo libre, +4 tramos de estancia, +1 traspaso y +1 aviso resuelto. Todo lo demás vuelve a su cuenta.
- **Corregida una afirmación del propio documento de arranque**: decía que los cupos volvían siempre a su cuenta inicial y ya no era cierto. El recorrido de la consola **completa** una cita para probar que el sello de llegada sobrevive a la atención, y una visita completada consume su cupo — como en la vida real. Se declara como lo que es en vez de cancelar una visita que sí ocurrió.

### 2026-09-08 — La pantalla del traspaso

- **Dos sitios, dos momentos.** La pestaña «Traspaso» de la atención —al lado de «Recorrido», que es el traslado, para que la diferencia se vea sin explicarla— y **«Traspasos recibidos»**, la bandeja del servicio.
- **La bandeja es de servicio y no de persona.** El paciente llega a planta y lo recibe quien esté de turno, no quien alguien eligiera media hora antes. Cada tarjeta trae el SBAR completo, así que quien recibe no tiene que abrir nada para saber qué llega, y se marca en ámbar pasados los treinta minutos.
- **Defecto encontrado al construirla: el desplegable de destino no seleccionaba nada.** El `Select` del proyecto ya resuelve la etiqueta de la opción elegida —se arregló una vez para las 48 pantallas— y pasarle hijos al `SelectValue`, como hacía el código antiguo que copié, impedía que la selección llegara al estado.
- **Anular exige motivo en un diálogo, no en un `prompt`:** un traspaso que desaparece sin explicación deja a la unidad que lo esperaba sin saber si llega otro.
- Ciclo comprobado en pantalla con dos sesiones: el médico entrega, llega a la bandeja de Urgencias, enfermería lo acepta, sale de pendientes y queda «Aceptado» en el historial del episodio.

### 2026-09-08 — El traspaso de responsabilidad ED → planta

- **`care-handoff.e2e.ts`, 16 comprobaciones** con tres sesiones. Total en su momento: **1.114 pruebas y 253 comprobaciones E2E**; ver la entrada de avisos al personal para el recuento vigente. Documentado en [`docs/clinical-handoff-ed-ward.md`](docs/clinical-handoff-ed-ward.md).
- **El traslado mueve la cama; el traspaso mueve la responsabilidad.** Eso se perdía entre la nota de urgencias y la primera evolución de planta. Son tablas distintas a propósito: `care_handoff` no abre tramo de ubicación, no cambia la clase del episodio y no lo cierra — el recorrido comprueba que tras entregar uno el episodio sigue en la misma unidad y sigue abierto, que es la misma frontera que protege R—02.
- **Nunca bloquea el traslado.** Un paciente crítico no espera a que alguien termine de escribir: el movimiento ocurre y el traspaso queda pendiente en la bandeja de quien recibe. Un requisito documental que retiene a un paciente en la puerta es peor que un traspaso que llega diez minutos tarde.
- **SBAR, y cada parte en su columna.** No se inventó estructura: es como se traspasa en la práctica y lo que la OMS recomienda. Juntas en un texto libre sería imposible saber si falta la evaluación, que es justo lo que se pierde en un traspaso apurado. El relleno —«sin novedad», «no aplica»— se rechaza: un traspaso que dice «ok» en las cuatro partes aparenta que la información viajó cuando no lo hizo.
- **Quien entrega no puede aceptar su propio traspaso**, aceptar dos veces se rechaza y un traspaso aceptado no se anula: ya cambió de manos y quien lo recibió actuó sobre él.
- **Defecto encontrado: ningún médico del seed era nadie.** `user_practitioner_link` existe desde el principio y solo lo usaba el administrador, así que un usuario podía tener rol de médico y no poder firmar como profesional. Médico y enfermería quedan vinculados a profesionales distintos, que es lo que permite recorrer el circuito.
- **Defecto encontrado: el seed cerraba el episodio nada más crearlo** y luego escribía dentro diagnósticos, procedimientos y medicación. Aguantó hasta que se prohibió administrar después del alta; entonces el seed dejó de correr entero y la base quedaba con un paciente y ningún cupo. Ahora se cierra al final, que es cuando termina de verdad.
- **Y un tercero de rebote:** los episodios en curso nacían sin ningún acto clínico —un hospital que no existe— y el recorrido de facturación tomaba el primer episodio abierto, así que fallaba por suerte y no por un defecto. Ahora el seed deja actos pendientes de facturar y el recorrido busca uno que sirva.

### 2026-09-08 — La agenda del día deja de ser una lista

- **`agenda-day-console.e2e.ts`, 12 comprobaciones.** Total: **1.090 pruebas y 237 comprobaciones E2E en dieciocho recorridos**. Documentado en [`docs/agenda-del-dia-rediseno.md`](docs/agenda-del-dia-rediseno.md).
- **Un minuto son siempre los mismos píxeles.** La lista daba el mismo alto a una consulta de veinte minutos y a una junta de dos horas, y los huecos entre ellas no se veían. Las citas simultáneas se reparten en carriles con el denominador **del grupo y no del par**: si A se cruza con B y B con C, los tres comparten franja aunque A y C no se toquen.
- **Los cupos seguidos se juntan en franjas.** Una parrilla de 07:00 a 20:00 con citas de media hora son 26 cupos por profesional —150 rectángulos idénticos en una sede de seis—: justo el ruido que impide ver dónde hay un rato libre. Ahora se lee «07:00–12:00 · 10 cupos» y al reservar se vuelve al cupo concreto.
- **Descansar no es no trabajar.** Una hora sin cupo dentro de la jornada es una *pausa*, sobre la que alguien puede abrir un sobrecupo; fuera, *no disponible*. Pintarlas igual obligaba a preguntárselo a un tercero.
- **Los indicadores filtran.** Decían cuántos había pero no llevaban a ninguna parte: para ver los tres en sala había que buscarlos a ojo. Son ocho, incluidos cupos disponibles —que no es un estado de cita sino la pregunta contraria—, y el filtro va en la URL.
- **Faltaba un dato para medir la espera.** El estado decía «en sala» pero no desde cuándo, y la hora de la cita no vale: un paciente llega media hora antes o veinte minutos tarde. `appointment.arrived_at` lo sella al registrar llegada, y **atender no lo borra** — si se borrara, el tiempo de espera solo existiría mientras el paciente espera.
- **Un bloqueo dice por qué lo está.** «Bloqueado» a secas no distingue un almuerzo, que una urgencia puede interrumpir, de una capacitación institucional.
- **Buscar disponibilidad sin fecha fija**, que es la pregunta que entra por teléfono. Se busca en un periodo porque decir «hoy no hay» sin ofrecer el próximo hueco obliga a repetir la consulta día por día.
- **Alertas operativas, nunca más de cuatro:** una lista larga de avisos se vuelve adorno y entonces el aviso que importa tampoco se lee. Las ausencias se agrupan por profesional — veinte avisos idénticos no dicen nada que no diga uno.
- **Lo que no se inventó:** el mockup pide número de historia clínica y la tabla `patient` no lo guarda. El detalle enseña documento y edad, que sí existen.

### 2026-09-06 — La agenda del día, girada: horas en las filas, profesionales en las columnas

- **`agenda-day-board.e2e.ts`, 15 comprobaciones.** Total: **1.052 pruebas y 222 comprobaciones E2E en diecisiete recorridos**. Documentado en [`docs/agenda-del-dia-tablero.md`](docs/agenda-del-dia-tablero.md).
- **La lista no responde las dos preguntas que se hacen a diario:** «¿quién tiene hueco hoy a las once?», con el paciente delante, y «¿cómo va la sede?». Las dos se contestan mirando a todos los profesionales a la vez. `Agenda del día` gana un conmutador de tres posiciones —Día, Profesionales, Disponibilidad— y filtros por sede, especialidad, profesional y **consultorio**.
- **`scheduling.dayBoard` sirve la rejilla desde el servidor**, no pivotando en el navegador: el nombre del paciente no vive en el cupo, hay que cruzar dos tablas, y **quien no tiene `patients.read` recibe la misma rejilla sin nombres**. El Maestro de Agenda ve la capacidad de la sede y los cupos ocupados, pero no quién los ocupa.
- **Defecto encontrado por el propio recorrido E2E: había un estado de cupo que se pintaba libre.** `toCellState` tenía un `default` optimista y la tabla tiene más estados que los cuatro previstos —`closed`, entre otros—. El mostrador ofrecía el cupo y el servidor lo rechazaba con «el cupo ya no está disponible» delante del paciente. Ahora solo `available` se ofrece; lo desconocido se pinta bloqueado.
- **Descansar no es lo mismo que no trabajar.** Una hora sin cupo dentro de la jornada es una *pausa* —sobre la que alguien puede abrir un sobrecupo— y fuera de ella es *no disponible*. Pintarlas igual obliga a preguntárselo a un tercero.
- **Los filtros pasaron a la URL.** Desde que pulsar un hueco lleva a agendar, volver atrás devolvía la pantalla en blanco. Además hace que la agenda de un día concreto se pueda pasar por chat como un enlace.
- **Pulsar un hueco no abre un formulario propio:** lleva al alta de admisión que ya comprueba cruces, sugiere primera vez o control y emite comprobante. Dos formularios serían dos sitios donde arreglar la misma regla.
- **Dos comprobaciones mías pasaban sin probar nada** y se rehicieron: la de privacidad corría sobre un día sin citas —«no se ve ningún nombre» era cierto por vacío— y la de cancelación daba por supuesto que el cupo siempre vuelve, cuando solo vuelve si queda antelación suficiente.

### 2026-09-06 — Feriados nacionales y bloqueos recurrentes, en todas las sedes

- **`agenda-holidays-recurring.e2e.ts`, 31 comprobaciones.** Total: **1.027 pruebas y 206 comprobaciones E2E en dieciséis recorridos**. Documentado en [`docs/agenda-feriados-y-bloqueos-recurrentes.md`](docs/agenda-feriados-y-bloqueos-recurrentes.md).
- **El calendario se calcula, no se tabula.** `scheduling/holidays.ts` saca la Pascua del algoritmo gregoriano anónimo —de ella cuelgan dos feriados peruanos y cinco colombianos— y está comprobada contra las fechas publicadas de cinco años. **Perú devuelve 12 antes de 2024 y 16 desde la Ley 31794**, sin inventar hacia atrás los cuatro que esa ley añadió.
- **Colombia tiene 17, no 18, los años en que la Pascua cae tarde** (2025, 2030, 2038): el Sagrado Corazón coincide con el San Pedro corrido al lunes por la ley Emiliani. Dejarlos separados habría creado dos bloqueos sobre las mismas horas, y **el segundo no habría encontrado ningún cupo libre que bloquear**: quedaría registrado como si hubiera hecho algo.
- **Los bloqueos recurrentes existían en la pantalla, no en el servidor.** El «Repetir bloqueo» llamaba a `createException` una vez por semana desde el navegador: si la tercera fallaba quedaban dos bloqueos sueltos y ninguna forma de saber que eran la misma cosa. Ahora la serie se escribe entera bajo una transacción con un `seriesId` compartido, y las ocurrencias son excepciones normales — la parrilla, el calendario y el mostrador siguen leyendo lo mismo.
- **Cadencia mensual por ordinal.** «El primer lunes de cada mes» no se puede expresar con semanas. El ordinal cuenta **apariciones del día**, no semanas del calendario: el primer lunes de un mes que empieza en jueves sigue siendo el primer lunes.
- **El alcance pasó de una sede a una lista, y `siteScopedProcedure` dejó de servir.** Solo sabe mirar una sede: mantenerlo habría permitido **colar una sede ajena entre las propias** y bloquear la agenda de otro. Las dos operaciones recorren la lista con `requireSiteAccess`, y liberar una serie comprueba todas las sedes que toca, no la primera. El recorrido lo defiende con un 403.
- **Una sede a medias no cuenta como puesta.** Una dada de alta a mitad de año puede tener los feriados de diciembre y ninguno de los de marzo; la lista dice en cuántas sedes está cada uno.
- **Migración `0018_schedule_exception_series`** (`series_id`, `recurrence_label`). La base local tenía el historial desfasado y `db:migrate` no llegaba a la última: se aplicó su DDL y se rebaselinó con `db:baseline --apply`.
- **Dos defectos míos, encontrados probando:** «durante 4 meses» daba **cinco** bloqueos —sumaba 31 días por mes en vez de contar meses del calendario—, y al marcar «Todas» las sedes con un usuario de una sola sede la lista **se quedaba vacía sin decir por qué** (403 silencioso). Ahora el aviso sale junto al selector.

### 2026-09-06 — El editor de parrilla vuelve a la línea de esquema actual

- **Estaba construido, pero en ramas anteriores a la canonización peruana.** `facilities.listPractitioners` pedía `rethus_number` y la base tiene `professional_college`: el calendario maestro respondía 500. Revisadas las 56 tablas, era el único desajuste, pero tumbaba la pantalla entera. Se trajo adelante con un merge. Auditoría en [`docs/maestro-parrilla-qa.md`](docs/maestro-parrilla-qa.md).
- **Cuatro defectos silenciosos, todos devolvían 200:** una ventana de aplicación invertida no seleccionaba nada y la pantalla decía que no había nada que hacer; una cita más larga que el turno **vaciaba la parrilla** y retiraba 1.090 cupos; el tope de 5.000 cupos **impedía el calendario anual** (L-V con citas de 20 min son 5.520); y se podían crear **dos parrillas idénticas del mismo profesional a la misma hora** — dos pacientes citados a las 09:00 con el mismo médico.
- **`scheduling/schedule-overlap.ts`** mide el cruce en tres dimensiones a la vez —fechas, día de la semana y franja— para no estorbar lo legítimo: martes y jueves conviven, mañana y tarde conviven, y dos turnos que se tocan a las 12:00 también.

### 2026-09-05 — Las diez invariantes se ejercen contra la pila real

- **175 comprobaciones en quince recorridos.** Con `appointment-boundary` (R—01) y
  `admission-and-practitioner` (R—04 y R—05), **ninguna invariante del modelo
  queda sin recorrido E2E**. Las que faltaban estaban cubiertas solo por pruebas
  que sustituyen la base o el contexto, que es exactamente lo que dejó pasar el
  fallo de R—06.
- **R—01 se prueba como lo que es: parcial.** El aviso mide, no impide, y el
  recorrido lo comprueba en los dos sentidos — que los cuatro patrones saltan y
  dicen en qué pestaña va el dato, y que cuatro notas administrativas legítimas
  **no** saltan. Un detector que marca de más se aprende a ignorar igual que uno
  que no marca nada. También fija la decisión de especificidad: un analito fuera
  de la lista declarada (`hemoglobina` a secas) no salta a propósito, y quien
  amplíe la cobertura sabrá que está cambiando esa decisión.
- **R—04 en una frase comprobable:** se ingresa el episodio a otra unidad con
  clase `IMP` y **el identificador no cambia**. Cambia el nivel de atención y el
  sitio, no la historia. `ADMISION`, `HOSPITALIZACION` e `INGRESO` se rechazan
  como clase por la API, no solo por el tipo.
- **R—05 contra su propio defecto:** se reserva un cupo con profesional, se
  reagenda a un **cupo de servicio** —`practitionerId` nulo— y se comprueba que
  la cita conserva su profesional en vez de quedarse en `NULL`. Era silencioso y
  rompía los reportes aguas abajo. Se comprueba además que cancelar devuelve el
  cupo a la agenda: si no, cada ejecución consumiría agenda real.
- **Un fallo mío, no del producto:** la nota de laboratorio del recorrido decía
  «hemoglobina 9.2», que el patrón no cubre —solo «hemoglobina glicosilada»—. El
  recorrido marcó FALLA, se revisó el patrón antes de tocar nada y se corrigió el
  dato de prueba, no el detector.
- **Residuo remedido:** cuatro tramos de estancia, dos citas canceladas y las
  actas. Las tres cosas son registro que el modelo prohíbe borrar —`appointments`
  tampoco expone `delete`—, y las tres se declaran como comprobación dentro del
  recorrido en vez de callarse. Todo lo demás vuelve a su cuenta inicial.

### 2026-09-05 — El E2E cubre las invariantes, y encuentra que R—06 no se podía cumplir

- **De 49 a 85 comprobaciones**, de 4 recorridos a 8. Los nuevos son
  `encounter-transfer` (R—02), `medication-dispense` (R—03), `billing-link`
  (R—06) y `access-boundaries` (límites de acceso). `cd packages/api && bun run e2e`.
- **Por qué estas tres.** R—02, R—03 y R—06 estaban declaradas «Cumple» en
  gobernanza y **ningún recorrido las ejercía contra la pila real**: sus pruebas
  construyen su propio esquema o el contexto a mano. Esa diferencia no es
  ceremonial, y R—06 lo demuestra.
- **El hallazgo: `billing.write` era un permiso inalcanzable.**
  `billingItems.create` exigía acceso de **escritura** al episodio, que reclama
  `patients.write` y `encounters.write`. El rol de facturación no tiene ninguno
  de los dos; el rol que sí los tiene no tiene `billing.write`. **Ningún rol real
  podía facturar.** La única cuenta que lo lograba era la demo multirol del seed,
  y como las filas de facturación del seed se escriben directas a la base, nadie
  lo había notado. Un permiso que la matriz concede y el código hace inalcanzable
  no es una restricción: es una incoherencia.
- **El arreglo, acotado.** Adjuntar una línea de factura no es escribir historia
  clínica: el alcance se comprueba ahora por **lectura** —misma sede, mismo
  paciente autorizado— y el permiso sigue siendo `billing.write`. Verificado en
  vivo: facturación crea, médico y admisión siguen recibiendo `FORBIDDEN`, y un
  episodio fuera de alcance sigue respondiendo `NOT_FOUND`. `billing-items.ts` era
  el **único** sitio del repo donde `encounterScopedProcedure` se usaba con un
  permiso ajeno a la familia clínica; los demás emparejan permiso clínico con
  acceso clínico y son coherentes.
- **Dos pruebas lo fijan**, y se comprobó que fallan al revertir el arreglo: una
  dice que facturación llega al manejador, la otra que quien no tiene
  `billing.write` sigue sin pasar.
- **`expectRejected` ahora acepta el motivo esperado.** Sin él, una llamada mal
  construida se rechazaba por el esquema («Input validation failed») y la
  comprobación pasaba en verde sin haber llegado nunca a la regla que decía
  probar. Pasó dos veces mientras se escribían estos recorridos; las dos están
  corregidas y el arnés ya no lo permite.
- **Residuo medido, no supuesto.** Una ejecución completa deja la base idéntica
  salvo dos filas de estancia —un traslado ocurrió de verdad y R—07 impide
  borrarlo— y las actas de auditoría, que son append-only por diseño. Pacientes,
  atenciones, órdenes, dispensaciones, devoluciones, líneas de factura,
  diagnósticos, procedimientos y citas vuelven a su cuenta inicial. Dos vueltas
  seguidas dan 85/85.
- **Lo que sigue sin recorrido propio:** R—01, R—04 y R—05.


### 2026-09-05 — Comprobaciones clínicas al prescribir: alergia e interacción

- **El hallazgo que las motiva.** El sistema aceptaba prescribir Penicilina G a un paciente con alergia a penicilina documentada, criticidad alta y reacción «anafilaxia», **sin un solo aviso**. La alergia se mostraba en la cabecera del paciente; mostrar no es comprobar.
- **Vocabulario: subgrupo ATC de cuarto nivel** (`J01C`), no de quinto. No es comodidad: el propio `CatalogoCUMs` codifica «Penicilina G Benzatínica 1.200.000 U.I.» como `J01CE01` en una entrada y `J01CE08` en otra. Al quinto nivel una alergia no habría avisado ante la mitad de las presentaciones del mismo fármaco. Cobertura medida: **156.552 de 165.873 entradas (94,4 %)** traen ATC válido, en **234 subgrupos**. Se descartó DCI como puente: sus 9.610 entradas no traen ATC.
- **El alérgeno se codifica, no se escribe.** Los dos campos de texto libre («Código de sustancia», «Sistema de codificación») son ahora un buscador que indexa cada grupo por las sustancias que contiene: se escribe «penicilina» y se guarda `J01C`. El catálogo de alérgenos **se deriva del de medicamentos** (`atc-allergen-groups.ts`), no se declara a mano; 34 grupos llevan nombre curado y el resto muestra sus sustancias reales en vez de un nombre inventado.
- **Tres resultados, no dos.** Es el principio que sostiene las dos comprobaciones: si la prescripción no trae ATC o la alergia es texto libre anterior, el sistema **no ha comprobado nada**, y eso no es «no hay alergia». Se persiste como `unverifiable` con el motivo, la cabecera lo dice, y las migraciones `0015`/`0016` marcaron así las prescripciones anteriores — dejarlas en `clear` habría afirmado una comprobación que nunca ocurrió.
- **Conducta: bloqueo con justificación clínica obligatoria**, validada **antes** del INSERT. Quedan en la cadena de auditoría quién autorizó, cuándo, qué medicamento, contra qué alergia/interacción y con qué justificación (`medication_order.allergy_conflict.overridden`); el intento rechazado también deja acta (`…denied`). Mínimo 15 caracteres, frente a los 5 de una corrección de registro: «ok» no sostiene una prescripción contra una anafilaxia.
- **Interacciones: solo bloquea la severidad alta.** Una moderada se registra en la orden y deja pasar. Un AINE sobre un IECA es media consulta de primaria; bloquearlo convertiría la barrera en un trámite diario, y un trámite diario se despacha sin leerlo. Se coteja contra la medicación activa **del paciente**, no del episodio.
- **La cobertura del catálogo se declara aparte de las parejas** (`COVERED_GROUPS`). Un catálogo pequeño que solo responda «hay» o «no hay» miente en el segundo caso. Ampliarlo exige ampliar **las dos** listas; hay una prueba que lo fija, y otra que falla el día que alguien dé las parejas por buenas sin firmarlas.
- **La vía del asistente también queda cerrada.** `agent.ts` escribe con `db.insert` directo, sin pasar por el router: sin comprobación ahí, la barrera existiría en la pantalla y no en la mitad del sistema que escribe sola. Ahí **no hay excepción posible** — la justificación la firma quien prescribe, así que el asistente solo puede negarse.
- **Cuatro defectos de presentación encontrados ejecutando, no leyendo:** el aviso atribuía a cada medicamento activo el grupo ATC del fármaco *prescrito*; repetía la misma línea una vez por fila («Gentamicina» ×9); trataba `Ibuprofeno` e `IBUPROFENO` como dos fármacos; y `String(error)` imprimía «[object Object]» en 15 campos del formulario de prescripción, dejando el botón sin responder y sin decir por qué. Todos corregidos con prueba propia.
- **`clinical/text.ts`** es ahora el único sitio que decide cuándo dos cosas son la misma: `normalizeForComparison` y `uniqueBy`. Sustituye dos normalizadores y cuatro bucles de deduplicación que ya habían divergido. Úsalo para cualquier aviso nuevo.
- **Recorridos E2E** en `packages/api/src/e2e/` (`cd packages/api && bun run e2e`): inician sesión de verdad, hablan HTTP contra `:3004` y escriben en `local.db` — no sustituyen nada, que es lo que `bun test` no puede hacer. **49 comprobaciones**, salida distinta de cero si algo falla, **idempotentes de verdad**: cada recorrido retira las órdenes y el paciente que creó, comprobado corriéndolo tres veces seguidas sin residuo. Necesitan la pila levantada, por eso no están en `bun test`.
- **932 pruebas en verde**, migraciones `0015_naive_doctor_faustus`, `0016_free_tyrannus` y `0017_fantastic_avengers`. Detalle en `docs/governance/invariantes-clinicas.md` (R—08, R—09, R—10) y `MONOREPO_LOCAL_BOOT.md` §7.

### 2026-09-05 — Sobrecupo, series y lista de espera, y la agenda que nadie podía bloquear

- **Defecto encontrado leyendo el router y confirmado con una sonda: `createException` era inalcanzable para todo el mundo.** Exigía `scheduling.manage` en la puerta y `scheduling.overbook` en el alcance por sede —`siteScopedProcedure` no solo comprueba la sede, también exige el permiso que se le pasa— y **ningún rol tiene los dos**: el Maestro de Agenda tiene `manage`, Admisión tiene `overbook`. La pantalla `/agenda/bloqueos` existía y respondía «Acceso denegado» a todos, incluida la cuenta de administrador. No se podía registrar un feriado, unas vacaciones ni una baja. Corregido: el alcance usa `SCHEDULING_MANAGE`, igual que las otras seis procedimientos de administración de agenda.
- **Sobrecupo** (`agenda-advanced.e2e.ts`): lo concede Admisión —quien tiene delante al paciente— y no el Maestro de Agenda, que administra la parrilla sin ver pacientes. El recorrido lo mete **sobre una hora ya ocupada por la serie**, no sobre un hueco libre: sobre un hueco no sería un sobrecupo sino una reserva normal por otra puerta, y la comprobación contaría cero cruces sin probar nada. Se verifica que cuenta los cruces (1) y que **ni con sobrecupo se cita dos veces al mismo paciente a la misma hora** — eso no es una agenda llena, es un error de registro.
- **Series**: previsualizar no toca la agenda (si la tocara, mirar sería decidir), las fechas sin cupo se informan en vez de inventarse, y el `seriesId` viaja **en la cita** y no solo en la respuesta — sin eso no se podrían ver ni cancelar juntas, que es para lo que existe la serie.
- **Lista de espera**: inscribir dos veces a la misma persona por lo mismo se rechaza; una lista con duplicados deja de servir para lo único que sirve, decidir a quién llamar.
- **Dos verdes falsos míos, corregidos:** «resolver sin motivo se rechaza» pasaba con «Input validation failed» —el esquema, no la regla— y habría sobrevivido al día en que se borrara; se sustituyó por comprobar el comportamiento. Y el bloqueo se probaba a 45 días, donde la parrilla sembrada ya no llega: cero cupos afectados, cero bloqueados, y «dejan de ofrecerse» pasando sobre una lista vacía. Ahora se busca un día que **tenga** cupos.
- **El recorrido levanta el bloqueo que crea.** No es cosmética: bloquear un día retira 168 cupos, y dejarlo puesto haría que cada ejecución se comiera un día más de agenda hasta que los otros recorridos no encontraran cupo. Un recorrido que degrada la base en la que corre acaba probando otra cosa.
- **959 pruebas y 175 comprobaciones E2E en quince recorridos**, con los cupos volviendo exactamente a 6.902 libres, 9 reservados y 1 cancelado tras cada vuelta, y cero excepciones activas.

### 2026-09-05 — Agenda y censo bajo prueba, y dos pacientes en la misma cama

- **Agenda** (`agenda-slots.e2e.ts`): un cupo reservado deja de ofrecerse **y** el servidor rechaza la segunda reserva. Lo segundo importa tanto como lo primero: la pantalla deja de ofrecerlo, pero la pantalla no es la barrera — dos pestañas abiertas o una integración llegan igual. Se comprueba el **bloqueo optimista** (un sello viejo se rechaza; es la garantía real detrás del aviso «otro usuario modificó esta cita», que solo llega si el refresco en segundo plano corrió, y con la pestaña oculta no corre) y que **cancelar republica el cupo**: sin eso cada cancelación consumiría agenda real.
- **La agenda tiene separación de funciones y el recorrido la prueba.** `SCHEDULING_ADMIN` administra horarios pero lleva `patient.search` en DENY: **no puede citar a un paciente**, eso es de admisión. Lo descubrí porque el recorrido falló con «Access denied» usando la cuenta equivocada; no es una laguna, así que el recorrido pasó a comprobarlo como lo que es.
- **Censo de camas** (`census-beds.e2e.ts`): ocupadas + disponibles = capacidad en todas las unidades, la cama sigue al paciente al trasladarlo y se suelta al alta. El censo es el número por el que se decide si cabe otro ingreso: si dice que hay cama y no la hay, alguien se queda en un pasillo.
- **Defecto real encontrado ejecutando: dos episodios podían ocupar la misma cama.** `validateTransfer` no lo veía y no podía verlo — es lógica pura sin base de datos, y R—02 mira la línea de tiempo del episodio, no el recurso físico. Los dos tramos se abrían y cerraban impecablemente mientras el censo contaba una ocupación que no existía. Corregido con `BED_OCCUPIED`: el router averigua el ocupante y la decisión se queda en la lógica pura, con su prueba.
- **Se consulta el tramo de estancia abierto, no `location.status`.** El estado de la cama es un espejo que se desincroniza —de hecho se desincronizaba: tras el traslado, la cama figuraba `available` mientras el censo seguía contando al segundo paciente— y un tramo sin cerrar es el hecho. Preguntar al espejo habría dejado pasar justo el caso que esto viene a impedir.
- **959 pruebas y 154 comprobaciones E2E en catorce recorridos**, repetibles: atenciones, camas ocupadas y cupos libres vuelven a su cuenta, con **cero camas huérfanas** — ninguna marcada como ocupada por un episodio que ya no existe.

### 2026-09-05 — Recodificar las alergias que no se comprueban, y urgencias bajo prueba

- **El hueco que R—08 dejó abierto a propósito.** Aquella barrera hizo lo honesto —decir «no comprobado» cuando la alergia no es cotejable— pero **decirlo no lo corrige**: la alergia sigue en la cabecera con criticidad alta y sigue sin frenar una receta. La tabla ya ponía «No — recodifique», que es peor que nada: dice qué hacer y no ofrece hacerlo.
- **`clinical/allergy-coding.ts`** clasifica cada alergia en `checkable` / `non-drug` / `uncoded` / `inactive` y **propone** grupos ATC por parecido de texto contra el catálogo de alérgenos. Propone, **no decide**: recodificar es un acto clínico y pasa por `updateAllergy`, que exige motivo y deja revisión encadenada (R—07). Un alérgeno mal codificado es peor que uno sin codificar — el segundo se declara no comprobado, el primero bloquea el fármaco que no es y deja pasar el que sí.
- **La raíz sin vocal final, porque el catálogo no es coherente.** De las 950 presentaciones de ciprofloxacino, las 859 del grupo sistémico `J01M` dicen «CIPROFLOXACINA» y solo las 62 del colirio `S01A` dicen «CIPROFLOXACINO». Sin cruzar esa vocal, quien escribía «ciprofloxacino» recibía como propuesta **las gotas oftálmicas y no el sistémico**: un grupo real, plausible y equivocado, que es la peor forma de fallar codificando un alérgeno. A igualdad de coincidencia manda el tamaño del grupo, por lo mismo.
- **Un texto corto no propone nada.** Por debajo de cuatro caracteres coincide con media farmacopea, y una sugerencia que acierta poco se acepta a ciegas igual que una que acierta mucho — con la diferencia de que esa escribe un alérgeno falso.
- **«No es un fármaco» es una respuesta, no una excusa.** Lo pidió el dato real: la base traía «Broncoespasmo ante exposición a ácaros del polvo» guardado con un CIE-10. Para un ácaro **no hay grupo ATC correcto**; forzar uno inventaría una alergia medicamentosa que nadie ha diagnosticado. Se reclasifica como `NO-FARMACOLOGICO` y deja de contarse como pendiente sin desaparecer de la historia.
- **El aviso dejó de mentir.** Con eso, `isAllergyVerifiable` decía «No — recodifique» de un alérgeno **ya bien clasificado**. Pedir que se corrija un dato correcto entrena a ignorar el aviso, y entonces deja de avisar el que sí importa. Ahora son tres estados en la tabla y en la cabecera, no dos (`isNonDrugAllergen`).
- **Urgencias, por fin bajo prueba.** Era el módulo con más pantalla y menos red debajo, y la cola decide **a quién se ve primero** — la decisión con más consecuencia por minuto del sistema. `emergency-triage.e2e.ts` clasifica al menos grave **primero** a propósito: si el grave llegara antes, una cola ordenada solo por hora de llegada también lo pondría delante y la prueba pasaría sin probar nada.
- **Una expectativa mía estaba mal y la corregí contra el diseño, no al revés.** Di por hecho que empezar la atención saca al paciente de la cola. No: el tablero lo mantiene —sigue en el servicio y ocupa recurso— y lo que hace es dejar de contarlo como espera. Confundir «sigue en urgencias» con «sigue esperando» es lo que haría mentir al indicador de fuera de objetivo.
- **956 pruebas y 128 comprobaciones E2E en doce recorridos**, corridas varias veces sin que cambien los recuentos de triajes, atenciones ni alergias activas. Recorrido también en pantalla: el panel de recodificación con sus propuestas y su motivo, y la cabecera pasando de «sin codificar» a nombrar el grupo.

### 2026-09-05 — R—10: dosis diaria máxima, y el recorrido clínico automatizado

- **R—10 cierra el último riesgo clínico alto sin control.** `R-CLI-003` decía «ninguno, no es implementable con el modelo actual», y era verdad: la receta guardaba `dose: "1"` y `doseUnit: "tableta"` —una cuenta de comprimidos— con la que no se puede saber cuánto principio activo recibe el paciente al día.
- **Posología estructurada, opcional a propósito.** Tres columnas nuevas en `medication_order`: `dose_amount`, `dose_amount_unit`, `doses_per_day`. **No sustituyen** a `dose`/`doseUnit`/`frequencyText`, que siguen siendo lo que lee quien administra; existen solo para poder **sumar**. Son opcionales porque exigirlas bloquearía lo que no se deja medir así —una nebulización, una crema— y una receta que no se puede firmar se acaba firmando por otro sitio. Sin ellas, `unverifiable`.
- **ATC de quinto nivel, al revés que en R—08.** La alergia se hereda por familia (`J01C`); la dosis no: dentro de ese mismo grupo la amoxicilina se mide en gramos y la bencilpenicilina en millones de UI. Un techo de familia sería absurdo para una y peligroso para la otra. Ver `max-dose-catalog.ts`.
- **Se suma la medicación activa de la misma sustancia.** El caso que mata no suele ser una receta excesiva sino **dos correctas**: paracetamol de urgencias más paracetamol de planta. Ninguna receta leída por separado lo detecta. Como en R—09, se mira la medicación del paciente, no la del episodio.
- **Cuatro motivos de «no se comprobó», y el cuarto importa: la edad.** Los techos son de adulto. Aplicarle a un niño de doce kilos el techo de paracetamol de un adulto convertiría una sobredosis real en un `clear`. Por eso `patientAgeYears` es obligatorio en la firma de `checkMaxDose` y admite `null`: un parámetro opcional se olvida de pasar.
- **Se dejan fuera los fármacos sin techo fijo** —warfarina (la fija el INR), morfina en dolor oncológico (se titula sin techo), corticoides sistémicos (dependen de la indicación)—. Prescribirlos devuelve «no se comprobó», que es la verdad, y no un número que nadie sostiene.
- **`enforceBarrier`** unifica la ceremonia de las tres barreras en el router: escrita tres veces, la tercera copia ya se desviaba en detalles que importan. Y las tres actas de autorización se recorren juntas.
- **Las comprobaciones ya se ven.** Guardaban su resultado en la orden desde R—08, pero **ninguna pantalla lo mostraba**: quien leía una receta antigua no podía saber si se había cotejado algo. La ficha de la prescripción trae ahora «Comprobaciones de seguridad al firmar» con los tres estados; «No comprobado» no se pinta ni de verde ni de rojo, porque no es un aprobado ni un suspenso.
- **Recorrido clínico completo automatizado** (`clinical-journey.e2e.ts`): crear paciente → agendar → confirmar → llegada → atención → diagnóstico → prescribir → corregir con motivo → alta → auditoría, empujando cada regla para ver si está. Lo que antes era un recorrido a mano de un día ahora se pone rojo si alguien lo rompe. **49 comprobaciones E2E** en total, repetibles: cada recorrido retira lo que creó, y los tres anteriores no lo hacían —acumulaban 87 órdenes que envenenaban las ejecuciones siguientes—.
- **Dos defectos encontrados por el recorrido, no leyendo código:** `patients/create` devolvía **error interno** ante un documento ya registrado en vez de decir que esa persona ya existe (la pantalla comprueba duplicados, pero la pantalla no es la barrera: el mismo endpoint lo llaman la importación y el asistente); y `patients/delete` **destruía la historia clínica en silencio** o reventaba con una clave ajena. Ahora se niega a borrar a quien tiene atenciones, documentos, prescripciones o referencias —R—07 llevado hasta el final— y sí retira lo administrativo (citas y avisos), que por R—01 no es registro clínico.
- **Un defecto del propio arnés E2E:** trataba como error cualquier respuesta con un campo `code`, y un diagnóstico tiene uno —es el CIE-10—. El recorrido moría diciendo «no pudo completarse: OK» sobre una llamada que había funcionado. El marcador correcto es `defined`.


### 2026-09-01 — Ciclo de medicamento: dispensación y devolución tipificada

- **Cierra el hueco más caro de la auditoría.** El modelo tenía prescripción y administración, pero **no existía la dispensación**, así que tampoco la devolución, ni el lote, ni motivo tipificado. El KPI principal del proyecto —«−90 % de medicamento desechado»— no tenía de dónde salir.
- **`medication_dispense` cuelga de la orden y del episodio**, nunca de la cita: por eso sobrevive al traslado y desaparece la devolución administrativa del legacy. El episodio se toma de la orden, **no del input**, para que nadie pueda anclar una dispensación a un episodio distinto del que la prescribió.
- **R—03 vive en el dato, no en la política.** `config/master-data/medication-return-reasons.v0.yaml` declara ocho causas, **todas clínicas**. Y el esquema Zod **rechaza el catálogo entero** si alguien añade una causal con «reagendamiento», «cambio de cita», «cierre de episodio» o «administrativ» en el código o el nombre — probado en ambos campos.
- **Devolver no es desperdiciar.** `destination` separa lo que vuelve a stock de lo que se destruye, y solo lo segundo cuenta como pérdida. Contar un reintegro intacto inflaría el KPI y ocultaría el problema real. El destino por defecto lo fija el catálogo: destruir o reintegrar no es preferencia de quien registra.
- **Costos en céntimos** (`unit_cost_cents`, entero) para no arrastrar decimales; se presentan en soles. Sin el costo unitario el KPI se expresaría en unidades y el argumento económico se perdería.
- **Pantalla `/desperdicio`**: desechado en soles, reintegrado en unidades, desglose por causa ordenado por costo, y un contador de «por causa administrativa» fijo en **0** con la explicación de por qué — el catálogo no admite esa causal.
- Lógica pura con 16 tests, incluido el que fija la regla: una devolución por `REAGENDAMIENTO` se rechaza con el mensaje que dice que solo se admiten causas clínicas.
- Verificado sembrando el ciclo: **S/ 158,00 desechados, 12 unidades reintegradas, 0 por causa administrativa.**

### 2026-09-01 — Censo hospitalario y triaje de emergencia

- **Consola operativa `/censo`**: ocupación por servicio y cola de emergencia en una pantalla. Se apoya en el historial de ubicación —los tramos abiertos dicen quién está ingresado y en qué cama—, así que existe gracias a la migración `0008` y no habría sido posible antes.
- **Triaje peruano de cuatro prioridades** (`clinical/triage.ts`, 14 tests): I Emergencia, II Urgencia mayor, III Urgencia menor, IV No urgente. **La prioridad I no declara tiempo objetivo**: no admite espera, y poner un número ahí sugeriría que esa espera es aceptable.
- **La cola ordena por prioridad y luego por llegada.** Ordenar solo por hora hace esperar a un infarto detrás de un resfriado; ordenar solo por prioridad deja a los IV sin atender para siempre. Una prioridad corrupta va al final, nunca al principio.
- **`breached` es lo que hace útil la pantalla**: dice a quién ver **ya**, no quién lleva más tiempo. Verificado en vivo: un IV con 1 h 37 min de espera está **dentro** de objetivo mientras un II con 36 min **no**.
- **La reclasificación no corrige, inserta.** `triage_assessment` es un evento con hora; un paciente que se deteriora pasó de III a I y esa secuencia es justo lo que hay que poder auditar. La vigente es la última.
- **Componentes reutilizados y promovidos:** `SiteSelect` (ya compartido) y el nuevo `components/triage-badge.tsx` — el color de una prioridad debe significar lo mismo en toda la aplicación, y eso solo se garantiza si sale de un único sitio.
- `occupancy` devuelve 0 % sin camas declaradas en vez de dividir entre cero: un servicio sin camas no está «lleno», y la UI no muestra «NaN %».
- El seed crea **un episodio de emergencia por caso**: reutilizar el mismo dejaba una cola con el mismo paciente cuatro veces, que en una demo parece un error.

### 2026-09-01 — Historial de ubicación del episodio y traslado

- **Cierra el hallazgo bloqueante de la auditoría de modelo.** Hasta ahora un traslado sobrescribía `encounter.service_unit_id`: funcionaba, pero **borraba que el paciente pasó por urgencias**. Sin ese rastro, «tiempo hasta paciente en cama» y la predicción de estancia no se pueden calcular.
- **Dos tablas nuevas** (migración `0008`, puramente aditiva): `location` —cama, sala, consultorio, con código único por sede y estado— y `encounter_location`, el tramo de estancia con `started_at`/`ended_at`. El tramo vigente es el que tiene `ended_at` nulo.
- **El traslado es una operación de primera clase.** `encounterLocations.transfer` cierra el tramo, abre el siguiente, mueve servicio y clase, y libera u ocupa la cama — todo en **una transacción**. **Nunca toca `encounter.ended_at` ni `encounter.status`**: ahí es donde la regla R—02 se cumple o se rompe.
- **Lógica pura y probada** (`clinical/encounter-transfer.ts`, 15 tests): rechaza trasladar un episodio cerrado —un traslado no reabre, si el paciente vuelve es otro episodio—, a la misma ubicación, con fecha anterior al tramo vigente o futura. Cambiar de cama dentro del mismo servicio **sí** es un traslado. `stayMinutesByUnit` acumula estancia por servicio, incluso si el paciente vuelve al mismo.
- **Prueba de integración que fija R—02** (`encounter-transfer.integration.test.ts`, 5 tests contra SQLite en memoria): tras el traslado el episodio sigue `in-progress` con `ended_at` nulo, el recorrido queda sin huecos, las camas cambian de estado y **dos traslados seguidos dejan un solo tramo abierto** — un paciente no puede estar en dos sitios a la vez. Sin esta prueba, un refactor podía reintroducir el cierre y todo seguiría en verde.
- **Pestaña «Recorrido»** en el detalle de la atención: línea de tiempo con minutos por tramo, cama y motivo, más el formulario de traslado con previsualización. Existe para dar **alternativa visible al «cerrar y reagendar»** que la gestión del cambio va a pedir: sin esta pantalla la petición vuelve siempre, porque no habría otra forma de mover al paciente.
- El seed crea cinco camas y un recorrido real urgencias → UCI sobre un episodio **abierto**.

### 2026-09-01 — Referencia y contrarreferencia entre sedes

- **Módulo nuevo.** Hasta ahora las derivaciones vivían **dentro** de una atención (`interconsultation`): no había forma de mover un paciente de una sede a otra, que es justo lo que IBT necesita al operar dos clínicas con un mismo sistema. Tabla `referral`, migración `0007`.
- **La contrarreferencia es lo que cierra el circuito.** Sin ella quien derivó nunca sabe qué pasó con su paciente, así que el ciclo llega hasta `contrarreferida` y exige resumen: una contrarreferencia vacía no informa a nadie, solo cambia un estado.
- **Máquina de estados pura y probada** (`clinical/referral-lifecycle.ts`, 13 tests): `enviada → aceptada → atendida → contrarreferida`, con `rechazada`, `anulada` y `contrarreferida` terminales. No se puede atender lo que no se aceptó —el destino confirmaría pacientes que nunca dijo poder recibir— ni reabrir una rechazada, que borraría quién rechazó y por qué. `anulada` solo desde `enviada`/`aceptada`: anular algo ya atendido borraría que la atención ocurrió.
- **Quién decide qué:** aceptar, rechazar, atender y contrarreferir exigen acceso a la sede **destino**; anular, a la de **origen**. Referir a la propia sede se rechaza y se explica la alternativa (interconsulta). Cada transición audita `clinical.referral.*` (PER-AUD-001).
- **UI como bandeja operativa**, no listado: pestañas Recibidas/Enviadas, contador de abiertas, y el panel ofrece **solo las acciones válidas para el estado** — la máquina vive en el servidor y la UI no pinta botones que fallarían al pulsarlos.
- **`SiteSelect` promovido a `components/site-select.tsx`.** Vivía en `agenda/-components`; se movió al necesitarlo referencias, en vez de duplicarlo o hacer que un módulo clínico dependa de la agenda. Los cuatro consumidores de agenda siguen importándolo desde donde estaba, vía reexport.
- **Un vacío nunca miente:** si la consulta devuelve 403 la pantalla dice que no hay acceso a esa sede, y si no hay sede elegida lo dice también. Antes ambos casos mostraban «no hay referencias», que es distinto de no poder verlas.

### 2026-09-01 — La UI deja de consultar catálogos colombianos

- **Selector geográfico → UBIGEO.** `facilities/sites`, `patients/index` y el detalle de paciente seguían consultando la tabla `Municipio` de SISPRO. Ahora usan `masterData.searchUbigeo`, que **sirve el nivel más fino ingerido**: departamentos hoy, distritos en cuanto entre GAP-GEO-001, sin volver a tocar la UI.
- **Compuerta de sincronización eliminada en `sites.tsx`.** Había un aviso de «catálogo de municipios no sincronizado» con botón para sincronizar `Municipio` desde SISPRO. UBIGEO **viaja con el código**: no hay nada que sincronizar ni de qué avisar. Se retiraron la consulta del catálogo, el flag de disponibilidad, la consulta puntual del municipio seleccionado y la mutación de sincronización.
- **«Tipo de afiliado» → «Financiamiento».** El formulario de creación consultaba `RIPSTipoUsuarioVersion2` (contributivo/subsidiado). Ahora lee `financing_schemes`: SIS, EsSalud, EPS, Sanidad, privado, particular.
- **CI en PRs apilados.** El workflow disparaba con `pull_request: branches: [main]`, así que un PR que apuntara a otra rama de trabajo **entraba sin ninguna verificación** — y los checks obligatorios de `main` solo protegen el último salto de la pila. Quitado el filtro de rama.
- Seguían consultando catálogos colombianos a la espera de decisión de producto (issue #23): `CUPSRips`, `CatalogoCUMs` y las tablas propias de RIPS. **Resuelto el 2026-09-09**: CPMS, ATC/DCI y el módulo retirado entero.

### 2026-09-01 — Profesionales, colegiatura y pagadores peruanos

- **RETHUS eliminado.** `rethus_number` era el Registro Único Nacional del Talento Humano en Salud, **colombiano**. En Perú el ejercicio se habilita por colegiatura en el colegio de cada profesión, así que el modelo pasa de un campo a dos: **`professional_college`** (qué colegio) y **`professional_registry_number`** (qué número). Un campo único no puede representarlo sin perder el emisor. Migraciones `0005` (añadir + respaldo) y `0006` (eliminar), en dos pasos a propósito: es la secuencia correcta sobre una base con datos. El respaldo mueve el número heredado y marca su emisor como `RETHUS_LEGACY`, que `isKnownProfessionalRegistry` acepta para no perder profesionales cargados antes de la canonización.
- **`config/master-data/professional-registries.v0.yaml`** con los nueve colegios (CMP, CEP, Colegio de Obstetras, COP, CQFP, CTMP, CNP, CPsP, CTSP). Ninguna colegiatura se verifica automáticamente (`verification: NOT_AUTOMATED`) y eso queda declarado — **GAP-PRO-001**. El RNE de especialistas es un registro distinto de la colegiatura y no se modela aún.
- **Tres tipos profesionales que faltaban:** **obstetra** (profesión colegiada independiente que conduce control prenatal y planificación familiar — sin ella no se agenda una parte grande de la consulta externa peruana), **cirujano dentista** y **tecnólogo médico**. Cada tipo declara ahora su colegio.
- **Cuidado con la sigla COP:** la usan el Colegio Odontológico y el Colegio de Obstetras. El código interno los separa (`COP` y `COP_OBSTETRAS`) para que una migración no los mezcle; de cara al usuario ambos muestran «COP».
- **Pagadores desde el catálogo peruano.** El seed los tomaba de `CodigoEAPByNit`, el catálogo colombiano de EAPB por NIT: sembraba EPS que no operan en Perú. Ahora salen de `financing_schemes` (SIS, EsSalud, EPS, Sanidad, privado).
- **Deriva de migración corregida en `0004`.** Su snapshot declaraba `service_unit_id` y `specialty_code` como `NOT NULL` en `availability_schedule` y `availability_slot`, pero su propio SQL las crea nulables y así están en el esquema y en la base. El metadato mentía, de modo que **cada `db:generate` posterior emitía una reconstrucción espuria de las dos tablas del núcleo de agenda**. Corregido el snapshot; la migración `0005` quedó en cuatro sentencias.

### 2026-09-01 — Demografía, geografía y financiamiento peruanos

- **`config/master-data/ubigeo.v0.yaml`** reemplaza la geografía colombiana (DIVIPOLA del DANE y la tabla `Municipio` de SISPRO, con 1.124 municipios que no existen en Perú). El UBIGEO tiene **tres niveles y seis dígitos** (`DD` departamento / `DDPP` provincia / `DDPPDD` distrito), frente a los dos de Colombia: no es un renombrado, es otra jerarquía. Los 25 departamentos están completos; **provincias y distritos van vacíos a propósito** porque se ingieren del padrón INEI y no se transcriben de memoria (**GAP-GEO-001**). `patients.geography` sirve UBIGEO y expone `resolvableLevel` para que la UI pueda decir por qué el selector de distrito está vacío en vez de parecer roto.
- **`config/master-data/patient-demographics.v0.yaml`** reemplaza `Sexo`, `ZonaVersion2` y `RIPSTipoUsuarioVersion2`. El financiamiento pasa a **SIS, EsSalud, EPS, Sanidad, seguro privado y pago particular**; el régimen colombiano (contributivo/subsidiado) no se traduce porque son sistemas distintos. Por defecto **Particular**, que no presume una cobertura que nadie verificó. La zona incluye **urbano marginal**, de uso corriente en atención primaria peruana.
- **Trampa semántica corregida en el seed:** en el catálogo colombiano `M` es *Mujer*; en el peruano `M` es *Masculino*. La misma letra significa lo contrario, así que un mapeo directo habría **cambiado de sexo a cada paciente**. El seed se remapeó en dos pasos (`M`→`F`, `H`→`M`) y se verificó por nombre.
- **`packages/api/src/patients/colombia-departments.ts` eliminado.** Al quitar la geografía colombiana quedó huérfano, junto con `titleCase` y el import de `ripsReferenceEntry` en el router de pacientes.
- **Escrituras de auditoría serializadas** (`packages/api/src/security/audit.ts`). `sequenceNumber` se calculaba leyendo el máximo y sumando uno, así que dos escrituras concurrentes colisionaban contra el índice único; los tres reintentos se agotaban bajo ráfaga y **tumbaban el seed entero**. Serializar es la garantía, no el reintento — y el orden es la semántica de una cadena encadenada por hash. Los reintentos se conservan por si una segunda instancia escribe en la misma base.
- **RIPS/SISPRO/FEV sigue intacto y ahora está declarado como normativa colombiana** (**GAP-REP-001**). Son 34 tablas, ~284k filas de referencia, 45 archivos, un generador de 1.264 líneas y un validador de 880. Inventar un equivalente peruano emitiría archivos que ninguna autoridad acepta. **Ya no hay nada de la ruta de admisión que dependa de él.**

### 2026-09-01 — Identidad peruana canónica (PER-ID-001)

- **`config/master-data/document-types.v0.yaml`** es la SSOT de tipos de documento: DNI, Carné de Extranjería, Pasaporte, Carné de Permiso Temporal de Permanencia, Certificado de Nacido Vivo y «Sin documento de identidad». Cargado y validado con **Zod** por `packages/api/src/master-data/document-types.ts`, con tipos derivados de `z.infer` — mismo contrato que `facilities` y `role-profile`. Invariantes: códigos únicos, exactamente un `default_for_new_patient`, y `country` obligatoriamente `PE`.
- **Reemplaza a `TipoIdPISIS` de SISPRO Colombia** como fuente de identidad. Ese catálogo ofrecía «cédula de ciudadanía» y «tarjeta de identidad» y **no contemplaba DNI**: no había forma de registrar correctamente a un paciente peruano. La pila RIPS/SISPRO permanece intacta para facturación mientras siga en alcance.
- **La validación vive en el servidor.** `patients.create` y `patients.update` rechazan tipo desconocido y número mal formado (`assertValidPatientDocument`); antes validaban contra la tabla colombiana. El DNI exige ocho dígitos; a pasaporte y carné de extranjería **no se les inventa formato**, porque depende del país emisor. Router `masterData` (`listDocumentTypes`, `checkDocumentNumber`) para que la UI lea del catálogo en vez de hardcodear opciones.
- **Ningún código oficial de MINSA se inventa.** `minsa_code` es nulo en todas las entradas con `code_status: PROVISIONAL_REVIEW`; el binding queda abierto como **GAP-ID-001** en `docs/regulatory/peru/legal-gaps.md`, junto a GAP-ID-002 (plazo de regularización de indocumentados) y GAP-ID-003 (vigencia de la denominación CPP/PTP). `p0-p1-constraints.md` deja de decir `UNKNOWN` para PER-ID-001 y registra la pasada de alineación: nombres implementados y aplicados, códigos pendientes.
- **Localización:** `America/Bogota` → `America/Lima` en los avisos al paciente (mismo desfase hoy, pero era la zona equivocada y se desalinea sola si cambian las reglas) y `es-CO` → `es-PE` en las 171 ocurrencias de formato de fecha y hora.

### 2026-09-01 — Catalogo canonico de sedes

- **Catálogo canónico de sedes (master data):** `config/master-data/facilities.v0.yaml` es la SSOT de nombres/códigos de establecimiento (HGK, PKL, HBT), cargada por `packages/api/src/master-data/facilities.ts`. Reemplaza los nombres heredados de Bogotá (`WF-BOG-*`, "Sede Bogotá Norte/Sur") por los oficiales del Complejo Guillermo Kaelin. **No crea modelo paralelo**: el seed escribe sobre las tablas `organization`/`site` existentes y los dropdowns de la UI siguen leyendo filas `site` persistidas. Barton (`HBT`, IPRESS `00018319`) queda catalogado pero **no se siembra** (`seed_default: false`) hasta que producto confirme el `site_code`, hoy `PROVISIONAL_REVIEW`. El YAML es input externo: se valida con **Zod** en el borde (`facilitiesCatalogSchema`, tipos derivados con `z.infer`) igual que `@ibt-his-platform/env` — un catálogo malformado revienta al cargar en vez de sembrar una sede a medias, e `facility_id`/`site_code` duplicados se rechazan como invariante. El seed resuelve las sedes por `facility_id` explícito (`requireSeedFacility("HGK"/"PKL")`), nunca por orden del YAML. `ipress_code` **sí se persiste** desde la migración `0029` (columna `site.ipress_code`, validada solo en forma: RENIPRESS no está disponible, `GAP-SUS-002`); `aliases` y `complex_id` se catalogan pero no se persisten. El distrito sale del padrón UBIGEO del INEI y se valida contra él (`site.ubigeo_code`). Documentado en `docs/master-data/FACILITY_SITE_CANON.md`.

### 2026-09-01 — Catálogo canónico de roles y perfiles

- **Tres ejes separados a propósito:** `AUTH_ROLE != UX_PROFILE != PROFESSIONAL_TYPE`. Los YAML viven en `config/master-data/` (`auth-roles`, `ux-profiles`, `professional-types`, `demo-users`, `role-capabilities`, `role-gaps`) y los carga `packages/api/src/master-data/role-profile.ts`. **No reescribe AuthZ**: `packages/api/src/security/permissions.ts` sigue siendo la fuente de verdad del RBAC en runtime; el catalogo solo nombra y documenta. Define **Ejecutivo de Citas** (`EXECUTIVO_CITAS`, UX `ADMISSION`) con matriz de capacidades P0/P1 y bind provisional a `reception`, y hace converger Medico/Enfermera/Psicologa al perfil UX `CLINICAL` sin colapsar sus fronteras de autorizacion.
- **Validacion en el borde:** cada YAML se valida con **Zod** al cargar y los tipos se derivan con `z.infer`, igual que `@ibt-his-platform/env`. `platform_role_code` se valida contra `isClinicalRole`, asi que un codigo que no exista en `permissions.ts` revienta al cargar en vez de propagarse. La **integridad referencial entre archivos** (roles -> perfiles UX -> tipos profesionales -> usuarios demo -> reglas de capacidad) se comprueba en `loadRoleProfileCatalog()` y **lanza**; `validateRoleProfileCatalog()` queda como reporte para tests y diagnostico, no como unica defensa.
- **Seed:** `createRoleTestUsers` toma el nombre visible del usuario de prueba desde `demo-users.v0.yaml` via `getDemoUserByPlatformRoleCode`, con fallback al literal previo. Documentado en `docs/master-data/ROLE_PROFILE_CANON.md`.

### 2026-08-27

- **Scope de usuarios test por sede + siteId en agenda:** `createRoleTestUsers(siteId)` (seed) ahora asigna el rol clínico de cada usuario test a la sede seed primaria (**Hospital Guillermo Kaelin de la Fuente** / `HGK`) — antes quedaban org-wide sin organización resuelta (sin vínculo a profesional ni sedes), lo que hacía `resolveOrganizationId` → null y rompía `patients.list` con 400 "Provide siteId" para TODOS los usuarios test por rol (`nurse@`, `reception@`, …). Requiere re-seed para aplicar. Calendario `/appointments`: filtro de sede obligatorio (default: primera sede) pasado a `appointments.list` (el backend exige `siteId` o `patientId` — el calendario estaba roto para todos los roles) y `siteId` preseleccionado en el form de cita, usado también como scope del buscador de pacientes.

- **Sidebar colapsada (`apps/web/src/components/layout/sidebar.tsx`):** (a) header colapsado apilado en columna (logo `size-8` + chevron, ambos `shrink-0`) — antes logo y toggle se peleaban por 32px y el HeartPulse se deformaba; (b) raíl colapsado 100% uniforme: `<nav>` y skeleton con `space-y-0.5` al colapsar (los pills de grupo se desmontan; sin espacios fantasma entre secciones) y `space-y-6` expandido; wrapper de íconos con `size-5` fijo. Verificado en navegador con sesión real.
- **Gestión cuenta ↔ profesional desde la UI:** `admin` router con `getPractitionerAccess`/`linkPractitionerUser`/`unlinkPractitionerUser` (soft-delete, nunca borra filas), `listClinicalRoles`/`assignClinicalRole`/`removeClinicalRole`; card "Cuenta y acceso" en detalle de profesional; columna "Profesional" en `/admin/users`; `security.getMyAccess` expone `practitionerId` (usado como `authorPractitionerId` en corrección de documentos). Lecturas `ADMIN_USERS_READ`, escrituras `ADMIN_USERS_MANAGE` con auditoría. Tests: `admin.test.ts` (17 tests practitioner access + bloque last admin softlock).
- **Guard anti-softlock del último admin:** `ensureNotLastActiveAdmin` rechaza degradar/eliminar/banear al último administrador activo con `BAD_REQUEST` ("No se puede quitar, degradar o banear al último administrador activo.").
