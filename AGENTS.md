# WellFit EMR — Contexto del proyecto

> **Regla para agentes:** Si realizas cualquier avance funcional, arquitectónico o de implementación en este proyecto, debes actualizar este archivo `AGENTS.md` para reflejar el nuevo estado. No dejes el documento desactualizado.
>
> **Regla para variables de entorno:** Si agregas, modificas o eliminas cualquier variable de entorno (en `apps/server/.env`, `apps/web/.env` o en `@wellfit-emr/env`), debes actualizar el archivo `.env.example` en la raíz del repo para mantenerlo sincronizado. No dejes `.env.example` desactualizado.

Historia Clínica Electrónica conforme con la normativa colombiana. Diseñada para cumplir con: Ley 23 de 1981, Resolución 1995 de 1999, Ley 2015 de 2020 (HCE interoperable), Resolución 866 de 2021, Resolución 1888 de 2025 (IHCE/RDA), Ley 1581 de 2012 (protección de datos), Decreto 780 de 2016 (habilitación), y regulación de RIPS.

## Stack

- **Monorepo**: Turborepo + Bun
- **Frontend**: React 19 + Vite + Tanstack Router (file-based) + Tailwind CSS v4
- **API**: oRPC (similar a tRPC) + Hono + Zod
- **DB**: SQLite (libsql) + Drizzle ORM
- **Auth**: Better Auth (email/password, admin plugin, twoFactor)
- **IA médica**: AI SDK v6 + proveedor server-side configurado en `packages/api/src/ai/agent.ts` + Streamdown para chat clínico con streaming, herramientas server-side y contexto de paciente construido desde la DB.
- **UI**: Componentes custom basados en `@base-ui/react` (shadcn-like), estilo cuadrado/angular (`rounded-none`/`rounded-sm`). Incluye `SearchSelect` (búsqueda con dropdown) para reemplazar inputs de ID crudos; los formularios usan catálogos SISPRO en vivo. Formularios con `@tanstack/react-form` + Zod en español.
- **Almacenamiento S3**: RustFS (vía Docker Compose) como object storage local compatible S3. Puerto API `9000`, consola web `9001`. Bucket `wellfit-emr` creado automáticamente. Variables validadas en `@wellfit-emr/env/server`: `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET`, `S3_REGION` (credenciales default `rustfsadmin`/`rustfsadmin`; `docker compose up -d` crea el bucket). `TRUST_PROXY=false` salvo detrás de reverse proxy de confianza.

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

### Backend routers (oRPC) existentes

- `patients` — CRUD + list paginado + `getClinicalRecordIndex` (índice electrónico del expediente)
- `encounters` — CRUD + list + close; `encounter_type` (`clinical` | `documentary`)
- `appointments` — CRUD + list + ciclo de vida (`confirm`/`checkIn`/`markNoShow`/`complete`) + `getAvailableSlots` + `startEncounter` (transaccional, crea `encounter` y vincula la cita, idempotente — exige `encounters.write`)
- `scheduling` — schedules/blocks/types + `availability.search`/`availability.filters` (motor de admisión PHI-free) + `blocks.previewImpact` (análisis de impacto)
- `clinicalRecords` — create/list de diagnosis, allergy, observation, procedure
- `clinicalDocuments` — create/get/list/sign/correct/void/delete con versionado inmutable, secciones y hash SHA-256
- `consents` — consent_record (create/list/revoke) + data_disclosure_authorization (create/list/revoke)
- `medicationOrders` — medication_order (create/list) + medication_administration (create/list)
- `serviceRequests` — service_request (create/list) + diagnostic_report (create/get)
- `interconsultations` — create/list/respond
- `incapacityCertificates` — create/list
- `attachments` — binary_object (create) + attachment_link (create/list)
- `auditEvents` — create/list con filtros
- `ripsExports` — create/list/get/update/delete + `generatePayload` + `validatePayload` (reglas RVG/RVC). `update` permite corregir pagador, periodo, operación y datos de factura/nota; no editable en estado `sent`.
- `ihceBundles` — create/list
- `facilities` — organizations, sites, serviceUnits, practitioners. Los listados de sedes y unidades aplican filtros de búsqueda además del alcance por organización/sede.
- `admin` — gestión de usuarios (Better Auth admin plugin), vínculos cuenta↔profesional (`getPractitionerAccess`, `linkPractitionerUser`, `unlinkPractitionerUser`), roles clínicos (`listClinicalRoles`, `assignClinicalRole`, `removeClinicalRole`), guard anti-softlock del último admin (`ensureNotLastActiveAdmin`).
- `security` — `getMyAccess` (permisos clínicos vigentes, roles, flags MFA, `practitionerId` para UI)
- `ripsReference` — catálogos SISPRO (list tables/entries, sync). `listEntries` filtra por tabla y agrupa la búsqueda por código/nombre.
- `bootstrap` — público: `status` + `createFirstAdmin` (solo cuando no existe ningún usuario; sincroniza RBAC y crea el primer admin con rol `security_admin`). Registro público de Better Auth deshabilitado (`disableSignUp: true`); `/login` consulta `bootstrap.status` para mostrar "Crear primer administrador".
- `billingItems` — items de facturación por pagador y servicio clínico (list/create/update/delete)
- `retentionRecords` — retención documental + legal hold (`placeLegalHold`/`liftLegalHold` transaccional, `listLegalHolds`/`listActiveLegalHolds`, delete bloqueado con hold activo)
- `patientDocuments` — documentos adjuntos de paciente (create/list/get/delete + `generateSummary` IA)
- `patientCopyRequests`, `patientIdentifiers`, `patientContacts`, `coverage`, `encounterParticipants`, `interconsultations` — con enforcement RBAC.

### Endpoint IA / Chat médico

- `apps/server/src/chat.ts` expone `POST /api/chat` con autenticación Better Auth, valida mensajes `UIMessage`, usa `streamText` + `toUIMessageStreamResponse` con tools mixtas (server tools con `execute` + UI tools sin `execute`: `pick_date`, `pick_practitioner`, `pick_encounter`; el cliente usa `addToolOutput` + `sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithToolCalls`). Headers anti-buffering (`Content-Encoding: none`, `X-Accel-Buffering: no`); `idleTimeout: 120` en Bun para streams largos.
- El cliente solo envía `selectedPatientId`; el servidor construye el contexto clínico desde la DB (demografía, alergias activas, medicamentos, atenciones recientes, hasta 10 documentos adjuntos). No se confía en contexto clínico enviado por el navegador.
- Herramientas en `packages/api/src/ai/agent.ts`: búsqueda/consulta de pacientes, atenciones, diagnósticos, alergias, observaciones, medicamentos, procedimientos, atención activa, profesionales, catálogos RIPS/SISPRO, timeline clínico, revisión de seguridad clínica, documentos clínicos, órdenes de servicio/resultados, interconsultas, incapacidades, consentimientos, anexos y documentos de paciente (`list_patient_documents`, `get_patient_document_summary`, `get_patient_document_text`). Escrituras disponibles: prescripciones, diagnósticos, observaciones/signos vitales, procedimientos CUPS, órdenes de servicio, interconsultas, incapacidades y borradores de documentos clínicos (nunca firmados automáticamente).
- **RBAC en chat (Issue #2):** `POST /api/chat` exige `patients.read` + `requirePatientAccess(read)` vía `requireHonoChatAccess`. El contexto de sistema se filtra por permiso del actor. Cada herramienta pasa por `assertChatToolAuthorized` (`packages/api/src/ai/chat-tool-auth.ts`) antes de ejecutar; con `encounterId` se resuelve en DB y exige pertenecer al paciente seleccionado (anti-BOLA en capa auth). Catálogos RIPS en chat requieren `rips.read`. Herramientas envueltas con observabilidad (`started/completed/failed`); denegaciones persisten vía `recordAuditEventSafe` con `entityType: ai_chat_tool`; los resultados nunca exponen `NOT_FOUND` (devuelven `Access denied.` en denegaciones).

### Seguridad clínica — RBAC, auditoría e integridad (Issues #2 y #3, completados)

Gobernanza: `docs/governance/security-rbac-matrix.md`, `docs/governance/risk-register.md`, `docs/governance/compliance-matrix.md`, `CONTRIBUTING.md` (sección seguridad). Deny-by-default en toda la pila.

- **Matriz RBAC:** `packages/api/src/security/permissions.ts` define `PERMISSIONS`, roles `CLINICAL_ROLES` (`physician`, `nurse`, `reception`, `scheduling_supervisor`, `billing`, `auditor`, `security_admin`, `patient_portal`, `support`), `ROLE_PERMISSION_MATRIX`, `ALL_PERMISSIONS` y helpers (`roleHasPermission`, `roleHasPermissionCode`, `isClinicalRole`, `isPermission`). Permiso adicional `rips.sync` (security_admin, billing) para sincronizar catálogos SISPRO. **Agenda:** `scheduling.read` (reception, physician, nurse, scheduling_supervisor), `scheduling.manage` (scheduling_supervisor, security_admin), `appointments.override` (physician, scheduling_supervisor). `reception` (Admisión) está acotada a `patients.* + scheduling.read` (sin atenciones); `scheduling_supervisor` (Supervisor de Agenda) = `patients.* + scheduling.read + scheduling.manage + appointments.override`.
- **Sync RBAC:** `packages/api/src/security/rbac-sync.ts` + CLI `bun run sync-rbac` (también al inicio de `bun run seed`). Upsert idempotente de `permission`, `clinical_role`, `role_permission` (soporta IDs legacy por `code` sin perder grants). Tablas en `packages/db/src/schema/clinical.ts`. Better Auth admin usa permisos propios del plugin, distintos de los códigos clínicos.
- **Contexto de acceso:** `packages/api/src/security/access-context.ts` resuelve `ActorAccessContext` por request con un único reloj `at`: roles vigentes (`user_clinical_role`), permisos solo de roles activos, alcance de sedes (`site_id` null → organization-wide; sin asignaciones → `{ kind: "sites", siteIds: [] }`), `organizationId` (fail-closed si hay sedes de varias orgs), `practitionerId` (`user_practitioner_link`), impersonación, `hashedIp`, `userAgent`, `accessChannel` (`orpc`, `hono`, `ai-chat`, `upload`, `download`, `pdf-autofill`, `openapi`). `resolveClientIpFromHeaders` solo lee cabeceras cuando `trustProxy` es true; Hono sin proxy usa `resolveClientIpForHono` (IP de conexión).
- **Autorización:** `packages/api/src/security/authorize.ts` (`requirePermission`, `requireAnyPermission`, `requirePatientAccess`, `requireEncounterAccess`, `requireSiteAccess`, `requireAdminPermission`, `requirePatientListScope`, `requireEntityListScope`). Sin sesión → `UNAUTHORIZED`; sin permiso/sede fuera de alcance/PHI sin rol clínico activo → `FORBIDDEN` con mensaje genérico `Access denied.`; paciente/atención inexistente → `NOT_FOUND` (anti-enumeración). `requirePatientAccess` aplica alcance horizontal por sedes de atención/citas (`patient-horizontal-scope.ts`); org-wide solo autoriza sedes de la misma organización; `patient_portal` solo titular (pendiente endpoint). `sign` exige `patients.read` + `clinical_documents.sign` (+ `encounters.read/write` y sede en la vía encuentro).
- **Procedimientos:** `packages/api/src/security/procedures.ts` (`permissionProcedure`, `adminProcedure`, `patientScopedProcedure`, `encounterScopedProcedure`, `siteScopedProcedure`; middleware después de `.input()`). Enforcement en todos los routers PHI/admin/RIPS/IHCE/consents y en los no-P0: `patient-identifiers`, `patient-contacts`, `coverage`, `appointments`, `billing-items`, `encounter-participants`, `incapacity-certificates`, `interconsultations`, `patient-copy-requests`, `retention-records`. Listados PHI exigen `patientId`/`encounterId` (`BAD_REQUEST` si faltan); `encounters.list` exige `siteId` o `patientId`.
- **Auditoría:** `packages/api/src/security/audit.ts` — `recordAuditEvent` persiste en `audit_event` con cadena inmutable (`sequenceNumber`, `previousHashSha256`, `chainHashSha256`; reintenta en conflicto de secuencia reconstruyendo desde el tail; `verifyAuditChain`). `recordAuditEventSafe` / `recordAuthorizationDenied` / `recordAuthorizationSuccess` no bloquean el request si falla el insert. Denegaciones `FORBIDDEN` auditan con `reasonCode`; los scoped middleware auditan éxito automáticamente — **no duplicar** con `recordAuthorizationSuccess` en handlers. `audit-events.create` (legacy) no acepta `userId`/`channel`/`ipHash`/`occurredAt` del cliente.
- **Endpoints Hono PHI:** `apps/server/src/security/hono-security.ts` reutiliza el contexto y mapea `ORPCError` → HTTP. Chat exige `selectedPatientId` (400 si falta); upload `patients.write` + `requirePatientAccess(write)`; download solo `attachments.download` (autoriza por `documentId` antes de revelar existencia; 404 unificado — `patients.read` no sustituye descarga binaria); PDF autofill `patients.write` con 422 genérico.
- **MFA:** Better Auth `twoFactor()` + tabla `two_factor`. `packages/api/src/security/mfa-policy.ts`: MFA por rol = admin o `security_admin`/`auditor`/`support` activos; `PRIVILEGED_PERMISSIONS_REQUIRING_MFA` (`rips.export`, `support.impersonate`) exige 2FA para **cualquier** titular (p. ej. `billing` + `generatePayload` requiere 2FA); `ihce.export` solo para actores con MFA por rol (physician puede crear bundles sin 2FA). `requireMfaForPrivilegedAction` → `FORBIDDEN` genérico + auditoría `mfa_required`.
- **Impersonación:** `admin.impersonateUser` exige `support.impersonate` + MFA, audita inicio/fin (`packages/api/src/security/impersonation.ts`); `stopImpersonating` no exige el permiso al usuario impersonado; banner `ImpersonationBanner` en web.
- **UI:** hook `useMyAccess` (staleTime 60s, refetch al foco), guards `routeAccessBeforeLoad` (listados + detalle), sidebar/nav con skeleton mientras carga, toasts `FORBIDDEN` suprimibles (`query.meta.suppressAccessDeniedToast`), botones condicionados (paciente, RIPS con `rips.export`, admin con `support.impersonate`), enrolamiento TOTP en `/settings/security` (modal QR) y verificación en `/2fa`. **Caveat:** la UI solo oculta acciones; la autorización real vive en oRPC/Hono. Dashboard permission-aware (queries clínicas con `enabled` según `getMyAccess`).
- **Vínculos cuenta↔profesional:** UI en detalle de profesional (card "Cuenta y acceso": SearchSelect de usuarios, roles clínicos con alcance) y columna "Profesional" en `/admin/users`. `security.getMyAccess` expone `practitionerId`; la corrección de documentos usa el `practitionerId` real como `authorPractitionerId`.
- **Integridad clínica (Issue #3):** política documental (`clinical-document-policy.ts`: `draft/signed/corrected/voided/archived`); firma con no repudio (`signedIpHash`, `signedUserAgent`, `signatureHashSha256`, `signatureMetadataJson`; `verifyClinicalDocumentSignature`); correcciones inmutables (`supersedesVersionId`, versión anterior `isCurrent=false`); anulación (`voidedAt`/`voidedByUserId`/`voidReason`) vs eliminación física en transacción; índice electrónico del expediente (`clinical-record-index.ts`, 12+ fuentes, endpoint `patients.getClinicalRecordIndex`); solicitudes de copia con evidencia de entrega (`exportHashSha256`, `deliveryEvidenceJson`); retención con 9 clases (`retention.ts`) y `legal_hold`; UI con badges/acciones condicionales por estado.
- **Pendiente:** portal paciente con endpoints titular dedicados; enforcement en routers no-P0 restantes (`facilities`, `payers`, `practitioner-roles`, `rips-reference`, etc.).

### Pendiente (post-auditoría)

- **CRÍTICO**: API FHIR R4 para interoperabilidad (Res. 866 de 2021)
- **CRÍTICO**: Validación de interacciones medicamentosas (tabla local ATC o integración)
- **ALTO**: Firma digital con certificado + timestamp (el no-repudio actual es hash/IP/UA, sin certificado)
- **ALTO**: Generador de bundles FHIR-compliant para IHCE/RDA
- **MEDIO**: Estandarizar timestamps (`createdAt`/`updatedAt`) en tablas clínicas sin ellos
- **MEDIO**: Configurar modelo de IA por variable de entorno (hardcodeado)
- **BAJO**: Mejorar accesibilidad (ARIA) en `DataTable`, `Sidebar`, `Loader`

## Notas operativas persistentes

- **Migraciones:** nunca crear SQL a mano — `cd packages/db && bun run db:generate` tras cambiar `packages/db/src/schema/` y aplicar con `bun run db:migrate`. El baseline vigente es `0000_neat_terrax.sql` (regenerado desde el schema actual; reemplaza el historial incremental). Si una base local creada con `db:push` falla por el índice antiguo de `rips_export_encounter`, ejecutar `DROP INDEX IF EXISTS ree_export_encounter_unique_idx`.
- **RIPS-FEV:** el generador (`packages/api/src/services/rips-generator.ts`) no inventa datos — falla antes de persistir con `RipsGenerationError` y issues accionables (`path`/`field`/mensaje/valor) que la UI renderiza como links a la atención/pestaña/registro. Valores monetarios en centavos con `bigint`; consultas se generan desde procedimientos CUPS de consulta (87/89) sin duplicarse; profesional desde `performer_id`/`prescriber_id`/`requested_by` con fallback a participantes; `billing_item` filtrado por pagador y cobertura vigente. Operaciones explícitas (`FEV_RIPS`, `NC_PARCIAL`, `ND`, `NOTA_AJUSTE_RIPS`, `RIPS_SIN_FACTURA`, `CAPITA_PERIODO`, `CAPITA_FINAL`) con normalización `tipoNota` (`NC`/`ND`/`NA`/`RS`). Periodo de día completo UTC (`rips-period.ts`; el form usa parse con día local del navegador). `rips_export_encounter` traza cada servicio generado. Preflight (`rips-preflight-validator.ts`) valida por capas RVG01/RVG03/RVG07/RVG12/RVG13, T01-T02, RVC01-RVC07, RVC20-RVC30 contra catálogos SISPRO. `numUsers === 0` → toast de advertencia. Skill operativa: `.agents/skills/rips-generation-validation` (lineamientos MinSalud FEV-RIPS v3.2).
- **Encuentros documentales:** `encounter_type: documentary` para actualización de datos sin impacto administrativo — excluidos de RIPS (generator filtra solo `clinical`) y `billingItems`/`ihceBundles` rechazan crear contra ellos. Banner "Documental / no facturable" en el detalle.
- **PDF autofill de pacientes:** `POST /api/patients/extract-from-pdf` (unpdf + salida estructurada conservadora). El servidor siempre re-busca el municipio en el texto crudo del PDF (líneas con palabras de ubicación primero; ~1124 municipios; nombres compuestos consecutivos) con prioridad sobre lo que envía el modelo (evita confundir apellidos como "Medina" con municipios); país default Colombia (`170`). No crea el paciente automáticamente.
- **Documentos de paciente:** tabla `patient_document`; storage `packages/api/src/services/storage.ts` (`S3StorageService`, `forcePathStyle: true`, validación MIME/tamaño); upload `POST /api/patient-documents/upload` (multipart, resumen IA no bloqueante via `queueMicrotask`); download `GET /api/patient-documents/:documentId/download`. Extracción PDF con `unpdf`: `getDocumentProxy(new Uint8Array(bytes))`, normalizar MIME con parámetros, destruir `PDFDocumentProxy` tras `extractText`, persistir `pdfTotalPages`.
- **UX convenciones:** confirmaciones de eliminación en dos pasos con timeout (nunca `confirm()` bloqueante); tabs de detalle persistidos en URL con schema Zod (`?tab=`); etiquetas legibles en español via maps locales (nunca códigos crudos de tipo documento/sexo/zona); `SearchSelect` con búsqueda debounced para toda entidad de catálogo; `invalidateQueries()` en vez de `refetch()` tras mutaciones.
- **Higiene de tooling:** `biome.jsonc` excluye `.agents/`, `.pi-lens/` y `routeTree.gen.ts`; override `**/*.test.ts` para `noNamespaceImport` en spies; `suspicious/noAlert` desactivado solo en rutas frontend.

## Vistas frontend implementadas

- `/` — Dashboard (permission-aware, accesos rápidos, resumen de cumplimiento)
- `/patients` — Listado, búsqueda, registro + autofill PDF
- `/patients/$patientId` — Detalle con tabs en URL (`?tab=`): Línea de tiempo (`PatientTimeline`, 8 fuentes), Atenciones, Documentos, Administrativo; acciones consolidadas en "Crear nuevo"; banner de fallecido
- `/encounters` — Listado, filtros, nueva atención (+ modo documental `?documentary=true`)
- `/encounters/$encounterId` — Tabs con react-form+Zod persistidos en URL: diagnósticos, alergias, observaciones, procedimientos, evolución (SOAP → `clinical_document` `evolucion_medica`), facturación (oculta en documentales)
- `/clinical-documents` (+ `/$documentId`) — Badges de estado completos, acciones condicionales, secciones legibles
- `/consents` — Consentimientos y autorizaciones de divulgación
- `/medication-orders`, `/service-requests`, `/interconsultations` (+ detalle), `/incapacity-certificates` (+ detalle)
- `/attachments` (+ `/$attachmentId`) — Anexos con entidad vinculada e hipervínculos
- `/audit-events` — Bitácora de auditoría
- `/rips-exports` (+ `/$exportId`) — Generación/validación RIPS con panel de errores accionables
- `/regulatory-tasks` — Dashboard de cumplimiento con métricas y alertas SLA (permission-aware: cada sección/métrica se oculta sin el permiso de lectura correspondiente — `clinical_documents.read`, `rips.read`, `ihce.read`, `clinical_records.read` — en vez de mostrar access denied)
- `/ihce-bundles` (+ `/$bundleId`)
- `/facilities/{organizations,sites,service-units,practitioners}` (+ detalles; profesional incluye card "Cuenta y acceso")
- `/admin/users` — Gestión de usuarios (maneja 403/500 sin permisos)
- `/catalogs`, `/catalogs/$tableName` — Catálogos RIPS con sync inline
- `/data-disclosures`, `/patient-requests` (demo en memoria con `PatientRequestsContext`), `/retention-records` (selector de entidad + alcance obligatorio)
- `/appointments` — Agenda Día/Semana/Mes con filtro de sede/profesional, cupos libres en vivo, wizard de reserva de 3 pasos (paciente→disponibilidad→confirmación, walk-in y override para supervisores), drawer de detalle con ciclo de vida completo y comprobante imprimible; `/appointments/settings` — plantillas (specialty/modalidad/buffer), bloqueos con análisis de impacto y tipos de cita (rol `scheduling.manage`)
- `/settings/security`, `/2fa` — Enrolamiento y verificación TOTP
- `/login` — Login con bootstrap de primer admin y, en dev, botones de acceso rápido con las cuentas test por rol (`physician@wellfit.local`, `scheduling-supervisor@wellfit.local` etc., contraseña `Wellfit2026!`)
- `/chat` — Asistente médico (streaming, contexto de paciente, tool cards colapsables con `TOOL_META` y categorías de color, tools UI interactivas, nuevo chat estable con `prepareSendMessagesRequest` + `ref` del paciente)

### Pendiente frontend

- Portal del paciente (solicitudes de copia) — parcialmente demo en `/patient-requests`

## Seed y Test Infrastructure

### Archivos

- `packages/api/src/seed.ts` — Seed completo que usa los routers oRPC reales (no inserts directos). Doble propósito: poblar datos realistas y actuar como suite de integración.
- `packages/api/src/test-utils.ts` — `ensureSeedUserExists`, `createSeedContext`, `createTestContext`, `createAuthorizationAwareDb` (mocks Drizzle de autorización), `createAuditChainSelect`/`createAuditAwareSelect`/`createAuditAwareInsert` (tail de cadena de auditoría).

### Características del seed

- **Sincronización RIPS obligatoria**: ejecuta `ripsReference.syncAll()` antes de crear datos. **Ningún código RIPS está hardcodeado**; todo se resuelve contra la DB post-sync. El sync (`rips-sync.ts`) además de las 34 tablas del feed `GetEstado` sincroniza `TipoIdPISIS` y `ModalidadAtencion` (obligatorios para RVC01/validación pero ausentes del feed) vía URLs directas `TablasReferencia` (`SISPRO_EXTRA_TABLES`, ids 901/902).
- **Seed user con RBAC**: tras `syncRbacMatrix` el seed asigna al seed user (`seed-user-001`) los roles `security_admin` + `physician` + `billing` (en `user_clinical_role`) y `twoFactorEnabled: true` (DB y sesión sintética). Sin esto los router clients fallan `permissionProcedure` (p. ej. `rips.sync` en syncAll) y `requireMfaForPrivilegedAction` (p. ej. `ihce.export`, `rips.export`).
- **Usuarios test por rol**: `createRoleTestUsers()` crea una cuenta loginable por cada rol clínico (`physician@wellfit.local`, `nurse@`, `reception@`, `scheduling-supervisor@`, `billing@`, `auditor@`, `security-admin@`, `support@`, `patient-portal@wellfit.local`, contraseña `Wellfit2026!`) con su `user_clinical_role` org-wide y cuenta credential (`providerId: credential`). En dev, `/login` muestra botones de acceso rápido por rol (`DevQuickLogin` en `login.tsx`, solo `import.meta.env.DEV`).
- **Demo de agenda**: el seed crea 4 tipos de cita, 40 filas de horario (4 profesionales, L–V, 2 turnos, especialidad/modalidad/buffer), un bloque demo y **20 citas futuras** (próximos 5 días hábiles, una confirmada hoy) vía `appointments.create` con `override: true` (auditado) para poblar el calendario y la consola de admisión.
- 10 pacientes con narrativas realistas (diabetes, asma, prenatal, EPOC, pediatría, ortopedia, salud mental, cardiología, dermatología, gastroenterología) y cobertura completa: appointments, encounters, diagnósticos, signos vitales, procedimientos, prescripciones, administraciones, documentos, consentimientos, divulgaciones, órdenes/resultados, interconsultas, incapacidades, anexos, bundles IHCE/RDA, contactos, identificadores, coberturas y exports RIPS.
- Infraestructura base: organización, dos sedes, unidades de servicio, 20 profesionales, pagadores reales desde `CodigoEAPByNit`, vínculo seed user ↔ profesional principal.
- Entidades con router pasan por `createRouterClient(appRouter, { context })`; tablas administrativas sin router se crean por Drizzle manteniendo FKs.

### Comandos

```bash
bun run sync-rbac          # Sincronizar catálogo RBAC (permission, clinical_role, role_permission)
bun run seed               # Seed (incluye sync RBAC al inicio)
bun run seed -- --clean    # Sobrescribir datos previos
```

> El seed carga `--env-file apps/server/.env` (requiere `DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `CORS_ORIGIN`) y se ejecuta desde `packages/api` para que el `DATABASE_URL` relativo resuelva. Si falla con "Failed query", detén el servidor de dev (conflicto de escritura SQLite). Detecta datos previos por `reps_code` y sugiere `--clean`.

### Validación de repo

```bash
bun run check-types                                                        # Tipos (debe salir exit 0)
bun x ultracite check                                                      # Lint repo completo
cd packages/api && bun --env-file=../../apps/server/.env test \
  src/security/ src/routers/ src/services/ src/ai/ src/clinical-document-policy.test.ts   # Suite completa (~336 pass)
cd apps/server && bun test src/security/hono-security.test.ts              # Endpoints Hono
```

- Los tests **requieren** `--env-file` (los routers cargan `@wellfit-emr/env/server`; sin env fallan los imports).
- Router tests con procedimientos scoped deben mockear `loadPatientCareSiteLinks` (ver `patients.test.ts`) o implementar `db.selectDistinct` en el mock Drizzle (o usar `createAuthorizationAwareDb`); `admin.test.ts` debe proveer `context.db` o fijar `actor` (`adminProcedure` resuelve permisos vía `getActorAccessContext`).
- `createTestContext` acepta `actor` opcional; por defecto incluye `physicianActorForTests` (con `organizationId`).
- `patient-document-summary.test.ts` usa DB libsql en memoria; `chat-tool-auth.test.ts` restaura spies en `afterEach`.

## Ultracite Code Standards

El repo usa **Ultracite** (preset zero-config sobre Biome). Comandos: `bun x ultracite fix` / `bun x ultracite check` / `bun x ultracite doctor`. `biome.jsonc` excluye `.agents/`, `.pi-lens/` y `apps/web/src/routeTree.gen.ts`, y conserva overrides para rutas `$param.tsx` y el barrel `packages/api/src/index.ts`.

Principios clave: código accesible, performante, type-safe y explícito. `const` por defecto; `unknown` sobre `any`; early returns; `for...of` sobre `.forEach()`; template literals; optional chaining. React: componentes función, hooks al tope, dependencias correctas, `key` por ID, sin componentes anidados dentro de componentes, HTML semántico + ARIA. Errores: sin `console.log`/`debugger`/`alert` en producción; `throw new Error` con mensaje descriptivo. Seguridad: `rel="noopener"` en `target="_blank"`, validar input. Tests: assertions dentro de `it()`/`test()`, async/await, sin `.only`/`.skip`. React 19: `ref` como prop (no `forwardRef`). La mayoría de issues se auto-arreglan con `bun x ultracite fix` antes de commitear.

## Cambios recientes

### 2026-09-03 (2)

- **Rebrand visible a IBT + paleta corporativa de ibtgroup.com.** Nombre visible `WellFit EMR` → `IBT` en títulos (`document.title`, `__root`, topbar fallback), sidebar (header + footer), login (panel + móvil), `index.html`, comprobante de cita y `Asistente Médico IBT` en chat. Monograma `IBT` (caja navy + texto extrabold) reemplaza el `HeartPulse` en sidebar/topbar/login; el `HeartPulse` restante en dashboard es ícono clínico de atenciones, no logo. Paleta extraída del tema y logo SVG de ibtgroup.com: navy `#00355F` (primary/sidebar), azul brillante `#007AF3` (ring), celeste `#E6F2FE` (accent), dorado `#B36700` (chart-4) — aplicada en `packages/ui/src/styles/globals.css` (light + dark, dark usa `#5AA9FF`/`#123A5E`). Barrido `teal-*`→`blue-*`, `cyan-*`→`sky-*` en `apps/web` + `packages/ui` (variante `cyan` de `StatusBadge` en `patient-timeline.tsx` renombrada a `sky`); verdes/rojos/ámbar semánticos (éxito/error/alerta clínicos) se conservan a propósito. Alcance solo visible: scope npm `@wellfit-emr/*`, bucket S3, contenedores y emails `*@wellfit.local` de seed/login-dev no se tocan (renombrarlos rompe el entorno).

### 2026-09-03

- **Port PR1 Lotes 3–5 (waitlist, series/sobrecupo, seguridad) + adversarial review por lote.** Docs: `plans/port-pr1-lote3-4-5-plan.md` + `plans/adversarial-reviews/port-pr1-lote{3,4,5}-2026-09-0{2,2,3}.md` (3 reviewers paralelos en sesiones limpias Skeptic/Architect/Minimalist; P1 con consenso → fix pre-commit). **Lote 3** (`a70012b`): `scheduling/waitlist.ts` (orden prioridad+antigüedad, `candidatesForSlot`) + `slot-release.ts` (lead 120') puros; tabla `appointment_waitlist` sin `offeredSlotId` (migración 0004) + índice único parcial (0005); router `waitlist` (`add/list/offer/bookFromWaitlist/resolve`; book vía hard-block tx + UPDATE condicional de estado, anti-enumeración NOT_FOUND); `cancel` devuelve `releaseDecision` + candidates recortados (gate con fallback `retire`, UPDATE anti doble-cancel); UI `/appointments/waitlist` con booking inline. **Lote 4** (`4a69317`): `recurrence.ts` (5 cadencias ≤12) + `visit-type.ts` (sugerencia 12m) + `overbooking-policy.ts` puros; `appointment.seriesId/seriesIndex/visitType` + `practitioner_schedule.overbookingLimitPerDay` (0006) + `appointment.isOverbook` server-side (0007 — el conteo vía `LIKE` en notas se rechazó en review por forjable); `previewSeries` sin PHI + `bookSeries` secuencial (`ponytail:` no-atómico) + política en create Y reschedules con override (reconteo post-write en tx, denegaciones auditadas); `suggestVisitType` + `overbookingStatus`; wizard con serie/preview/tipo sugerido. **Lote 5** (`d330fa7`): 30 endpoints de `facilities/payers/practitioner-roles` cerrados (lectura unión `patients.read + admin.users.read` vía `anyPermissionProcedure`, escritura `admin.users.manage`, portal excluido; 0 permisos nuevos); paciente sin vínculos alcanzable + visible en `list` (`OR NOT EXISTS`; `siteIds: []` sigue fail-closed); `encounters.close` avanza cita a `completed` (idempotente, signal `appointmentAdvanced`); parrilla exige rol vigente; pagadores validan EAPB (`searchEapb` + `SearchSelect`); `expectedUpdatedAt` best-effort en `appointments.update` (TODO de cableado en wizard). **Nota operativa DB local:** `local.db` nació de `db:push` sin journal y estaba 4 migraciones atrás (sin `notification`); se sincronizó con `db:push --force` (backup previo en tmp) — el push reconstruyó `appointment` y hubo que restaurar sus 42 filas del backup (`is_overbook=0`); resto intacto y conteos idénticos. `db:migrate` sigue sin funcionar sobre esa base (journal vacío + tablas preexistentes); no re-seedear sin necesidad (destructivo + requiere red SISPRO).
- **Lecciones de review a no repetir:** UPDATEs condicionales con estado dentro de la tx (nada de check-fuera + update-incondicional); by-id con fallo de auth → `NOT_FOUND`; lo auxiliar en `try/catch` con señal al cliente (nunca `catch {}` mudo); sin endpoints sin consumidor UI/test; superficie preview sin PHI (solo `code` + genérico); `.max()` en strings nuevos; `TODO(lote-post):` para follow-ups declarados.

### 2026-08-31

- **Fix: selects mostraban IDs crudos en vez de etiquetas legibles.** (a) **Causa raíz en `@wellfit-emr/ui`:** `Select` ahora deriva el mapa `{ value: label }` de los `SelectItem` del árbol JSX (`collectItemLabels`, con recursión en `SelectGroup`/fragments) y lo pasa como `items` a `SelectPrimitive.Root` — Base UI monta los items de forma perezosa y sin este mapa `Select.Value` renderizaba el uuid/código. (b) **Fallbacks por valor** en `SelectValue` para valores que no están entre las opciones renderizadas (datos desde DB): formularios de paciente (`DOCUMENT_TYPE_LABELS`/`SEX_AT_BIRTH_LABELS`/`GENDER_IDENTITY_LABELS`/`ZONE_LABELS`), detalles del paciente (tipos de contacto, tipo afiliado, sistema de identificador, pagador por `name`), documentos clínicos (`getDocumentTypeLabel` + `sectionLabels` + filtros por estado/tipo), wizard de cita (sede/especialidad/modalidad) y `/appointments/settings` (sede, día de semana, especialidad, modalidad). (c) **Reprogramación de citas:** `availability.search` gana `excludeAppointmentId` (excluye la cita en edición del cálculo de ocupación — su cupo vuelve a quedar libre) propagado por `computeAvailabilityForRange` (`ne(appointment.id, …)`) y enviado por el wizard en modo reschedule; test nuevo valida que el id llega al WHERE del query. Validación: `bun run check-types` exit 0, `ultracite check` limpio, `scheduling.test.ts` 15/15.

### 2026-08-30

- **Agenda v2 — fusión del Appointment Engine con lo mejor del PR "maestro de agenda" y rol dedicado renombrado.** (a) **Rol nuevo `scheduling_supervisor` (Supervisor de Agenda):** `patients.* + scheduling.read + scheduling.manage + appointments.override` — es el superior de admisión que administra parrillas/bloqueos/tipos y puede **forzar** movimientos de citas (`override` auditable). `reception` (renombrada a **Admisión**) queda acotada a `patients.* + scheduling.read` (ya no abre atenciones ni accede al expediente clínico); `security_admin` conserva `scheduling.manage` (config de plataforma) pero pierde `appointments.override`; physician/nurse ganan `scheduling.read`. Permiso nuevo `scheduling.read` (27 permisos, 9 roles). (b) **Schema:** `practitioner_schedule` gana `specialtyCode/specialtyName`, `modality` (`presencial|telemedicina|domiciliaria`) y `bufferMinutes` (desinfección/preparación); migración `0002_brown_falcon.sql`. (c) **Motor:** `violatesBuffer` en `schedule-engine.ts` (buffer simétrico pre/post, `BUFFER` issue, candidatos en `generateDaySlots`), `collectBookingIssues`/`getAvailableSlots` propagan `bufferMinutes`. (d) **Servicio `availability.ts`:** `computeAvailabilityForRange` (disponibilidad PHI-free en el momento, filtros por profesional/especialidad/modalidad/unidad, `skipPast`, respuesta agrupada por profesional y día) + `loadAvailabilityFilters`. (e) **Router `scheduling`:** `availability.search` + `availability.filters` (SCHEDULING_READ, site-scoped) y `blocks.previewImpact` (SCHEDULING_MANAGE — cuenta citas activas solapadas sin PHI). `types.list`/`blocks.list` pasan a SCHEDULING_READ. (f) **Router `appointments`:** `confirm` (scheduled→confirmed) y `startEncounter` (transaccional, crea `encounter`, vincula `appointment.encounter_id` y marca `in-progress`; idempotente; exige `encounters.write`) — reemplaza el doble mutate del cliente. (g) **UI:** `/appointments` rediseñada — vistas Día/Semana/Mes, filtro de sede/profesional, leyenda de estados, cupos libres marcados en la vista de día (motor de disponibilidad), drawer de detalle (check-in, confirmar, no asistió, completar, reprogramar, iniciar atención, **comprobante imprimible**) y **wizard de 3 pasos** (paciente+tipo con historial → disponibilidad con filtros en cascada y opción walk-in → confirmación con override). `/appointments/settings`: especialidad/modalidad/buffer en plantillas y **análisis de impacto** de bloqueos (confirmación si afecta citas). Componente `Drawer` nuevo en `@wellfit-emr/ui`. `login.tsx` con acceso rápido `scheduling-supervisor@wellfit.local`. (h) **Seed:** usuario test `scheduling-supervisor@wellfit.local`, parrillas con especialidad/modalidad (una de telemedicina)/buffer y **20 citas futuras** de demo (5 días hábiles, una confirmada hoy) con `override: true` auditado. (i) **Tests:** `availability.search` (PHI-free), `filters`, `blocks.previewImpact`, `violatesBuffer`, `confirm`/`startEncounter` (no, en appointments.test), matriz RBAC (45+ nuevos); 405 tests totales en la suite (403+2 ajustados por la reducción de `reception`). **Nota operativa:** `bun run seed` con el servidor de API encendido puede romper el tail de auditoría por carrera de escrituras SQLite (aviso ya existente); detener `bun run dev` antes de seedear.

### 2026-08-28

- **Appointment Engine (motor de citas estándar de la industria):** reemplaza la agenda arcaica. (a) **Schema:** `appointment_type` (catálogo global con duración default y color), `practitioner_schedule` (plantilla semanal por profesional+sede, weekday 0–6 convención `getDay()`, minutos desde medianoche, vigencia `effectiveFrom/To`), `schedule_block` (bloques/time-off, null = toda la sede), `appointment.typeId/checkedInAt`; migración `0001_sticky_rawhide_kid.sql` aplicada con `db:push` (la DB local nació sin journal). (b) **Motor puro** `packages/api/src/services/schedule-engine.ts`: intervalos half-open, `generateDaySlots`, `toDayIntervals` (clamp de medianoche), `validateBookingWindow`. (c) **Router `scheduling`** (schedules/blocks/types con `scheduling.manage` + `requireSiteAccess` en todos los endpoints y auditoría en mutaciones). (d) **appointments.ts:** create/update con hard-block transaccional (`CONFLICT` con issues estructurados; re-check dentro de `context.db.transaction`), `override` + `overrideReason` exige `appointments.override` (audita `appointment.override`), check-in/no-show/complete con auditoría, `getAvailableSlots` multi-día (≤14 días, una query con `inArray` weekdays), `checkConflicts` eliminado, solapamiento de paciente SIEMPRE validado (incluso sin profesional). (e) **Permisos nuevos:** `scheduling.manage` (reception, security_admin) y `appointments.override` (physician, security_admin) — sincronizados con `bun run sync-rbac`. (f) **UI** `/appointments`: switcher Día/Semana/Mes en URL (`?view=&date=`), vista Día con columnas por profesional y slots clickeables, form con tipo de cita + horarios disponibles (`getAvailableSlots`), detalle con Check-in / No asistió / Completar / Reprogramar (confirmaciones en dos pasos); `/appointments/settings` con plantilla semanal, bloques y tipos (permiso `scheduling.manage` en `nav-permissions.ts`). (g) **Seed:** 4 tipos de cita, 40 filas de horario (4 profesionales L–V 08:00–12:00/14:00–18:00), bloque demo; `--clean` borra las tablas nuevas; citas históricas se crean con `override: true` (bypass auditable del hard-block de fechas pasadas). **Contrato TZ:** la agenda opera en hora local del servidor — desplegar con `TZ=America/Bogota` (Colombia UTC-5 sin DST); ver docstring de `dateToWallClock`. Revisado con adversarial review (3 reviewers, `plans/adversarial-reviews/backend-2026-08-28.md`): 2 hallazgos high corregidos (BOLA en scheduling update/delete/list + bypass del hard-block al cambiar `patientId`) y bug real detectado (`requireOverridePermission` no propagaba el rechazo async → 500 en vez de FORBIDDEN).

### 2026-08-27

- **Scope de usuarios test por sede + siteId en agenda:** `createRoleTestUsers(siteId)` (seed) ahora asigna el rol clínico de cada usuario test a la Sede Bogotá Norte — antes quedaban org-wide sin organización resuelta (sin vínculo a profesional ni sedes), lo que hacía `resolveOrganizationId` → null y rompía `patients.list` con 400 "Provide siteId" para TODOS los usuarios test por rol (`nurse@`, `reception@`, …). Requiere re-seed para aplicar. Calendario `/appointments`: filtro de sede obligatorio (default: primera sede) pasado a `appointments.list` (el backend exige `siteId` o `patientId` — el calendario estaba roto para todos los roles) y `siteId` preseleccionado en el form de cita, usado también como scope del buscador de pacientes.

- **Sidebar colapsada (`apps/web/src/components/layout/sidebar.tsx`):** (a) header colapsado apilado en columna (logo `size-8` + chevron, ambos `shrink-0`) — antes logo y toggle se peleaban por 32px y el HeartPulse se deformaba; (b) raíl colapsado 100% uniforme: `<nav>` y skeleton con `space-y-0.5` al colapsar (los pills de grupo se desmontan; sin espacios fantasma entre secciones) y `space-y-6` expandido; wrapper de íconos con `size-5` fijo. Verificado en navegador con sesión real.
- **Gestión cuenta ↔ profesional desde la UI:** `admin` router con `getPractitionerAccess`/`linkPractitionerUser`/`unlinkPractitionerUser` (soft-delete, nunca borra filas), `listClinicalRoles`/`assignClinicalRole`/`removeClinicalRole`; card "Cuenta y acceso" en detalle de profesional; columna "Profesional" en `/admin/users`; `security.getMyAccess` expone `practitionerId` (usado como `authorPractitionerId` en corrección de documentos). Lecturas `ADMIN_USERS_READ`, escrituras `ADMIN_USERS_MANAGE` con auditoría. Tests: `admin.test.ts` (17 tests practitioner access + bloque last admin softlock).
- **Guard anti-softlock del último admin:** `ensureNotLastActiveAdmin` rechaza degradar/eliminar/banear al último administrador activo con `BAD_REQUEST` ("No se puede quitar, degradar o banear al último administrador activo.").
