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
- **Auth**: Better Auth (email/password, admin plugin)
- **IA médica**: AI SDK v6 + ToolLoopAgent + proveedor server-side configurado en `packages/api/src/ai/agent.ts` + Streamdown para chat clínico con streaming, herramientas server-side y contexto de paciente construido desde la DB.
- **UI**: Componentes custom basados en `@base-ui/react` (shadcn-like), estilo cuadrado/angular (`rounded-none`). Incluye `SearchSelect` (búsqueda con dropdown) para reemplazar inputs de ID crudos y seleccionar entidades de catálogos RIPS. Los formularios de pacientes, prescripciones, atenciones y otros usan catálogos SISPRO en vivo. La revisión transversal de formularios cubre edición de pacientes, creación de atenciones, detalle de atenciones (diagnósticos CIE10/tipo diagnóstico, procedimientos CUPS/profesionales), sedes/unidades de servicio y anexos para evitar IDs/códigos manuales cuando existe fuente consultable.
- **Almacenamiento S3**: RustFS (vía Docker Compose) como object storage local compatible S3. Puerto API `9000`, consola web `9001`. Bucket `wellfit-emr` creado automáticamente. Variables de entorno validadas en `@wellfit-emr/env/server`: `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET`, `S3_REGION`.

## Infraestructura local — RustFS (S3)

El proyecto incluye `docker-compose.yml` con RustFS para almacenamiento de objetos S3 local.

### Servicios

- **`rustfs`** (`wellfit-rustfs`): image `rustfs/rustfs:latest`. Expone API S3 en `localhost:9000` y consola web en `localhost:9001`.
- **`rustfs-init`**: usa `minio/mc:latest` para crear automáticamente el bucket `wellfit-emr` cuando RustFS está listo.

### Credenciales por defecto

- Usuario: `rustfsadmin`
- Contraseña: `rustfsadmin`
- Bucket: `wellfit-emr`

### Comandos

```bash
# Levantar RustFS (la primera vez crea el bucket automáticamente)
docker compose up -d

# Ver estado
docker compose ps

# Detener
docker compose down

# Acceder a la consola web
open http://localhost:9001
```

### Variables de entorno (server)

Configuradas en `apps/server/.env` y validadas en `packages/env/src/server.ts`:

- `S3_ENDPOINT=http://localhost:9000`
- `S3_ACCESS_KEY_ID=rustfsadmin`
- `S3_SECRET_ACCESS_KEY=rustfsadmin`
- `S3_BUCKET=wellfit-emr`
- `S3_REGION=us-east-1`
- `TRUST_PROXY=false` (habilitar solo detrás de reverse proxy de confianza)

## Arquitectura de rutas (frontend)

File-based routing con Tanstack Router. Las rutas públicas están en `apps/web/src/routes/`. Las rutas protegidas viven bajo `_authenticated/` y heredan el layout con guard de autenticación (`beforeLoad` que redirige a `/login`). El `AppShell` (sidebar + main) se renderiza únicamente en el layout `_authenticated.tsx`; las rutas públicas como `/login` usan su propio layout independiente.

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

- `patients` — CRUD + list paginado
- `encounters` — CRUD + list + close
- `clinicalRecords` — create/list de diagnosis, allergy, observation, procedure
- `clinicalDocuments` — create/get/list/sign/correct con versionado inmutable, secciones y hash SHA-256
- `consents` — consent_record (create/list/revoke) + data_disclosure_authorization (create/list/revoke)
- `medicationOrders` — medication_order (create/list) + medication_administration (create/list)
- `serviceRequests` — service_request (create/list) + diagnostic_report (create/get)
- `interconsultations` — create/list/respond
- `incapacityCertificates` — create/list
- `attachments` — binary_object (create) + attachment_link (create/list)
- `auditEvents` — create/list con filtros
- `ripsExports` — create/list/get/update/delete + `generatePayload` (genera JSON RIPS desde datos clínicos) + `validatePayload` (preflight validation con reglas RVG/RVC). `update` permite corregir pagador, periodo, operación y datos de factura/nota; si cambian campos que afectan la generación, invalida payload/validación y vuelve a `draft`. No editable en estado `sent`.
- `ihceBundles` — create/list
- `facilities` — organizations, sites, serviceUnits, practitioners. Los listados de sedes y unidades de servicio aplican filtros de búsqueda además del alcance por organización/sede.
- `admin` — gestión de usuarios (Better Auth admin plugin)
- `security` — `getMyAccess` (permisos clínicos vigentes, roles, flags MFA para UI)
- `ripsReference` — catálogos SISPRO (list tables/entries, sync). `listEntries` filtra por tabla y agrupa correctamente la búsqueda por código/nombre para no mezclar resultados de otras tablas. La sincronización RIPS usa condiciones Drizzle estructuradas para búsquedas por tabla/código y conteos.

### Endpoint IA / Chat médico

- `apps/server/src/chat.ts` expone `POST /api/chat` con autenticación Better Auth, valida mensajes `UIMessage`, usa `createAgentUIStreamResponse` con `ToolLoopAgent`, y ejecuta el modelo server-side definido en `packages/api/src/ai/agent.ts`. El endpoint mantiene el protocolo de AI SDK UI para `DefaultChatTransport` y añade headers anti-buffering (`Content-Encoding: none`, `X-Accel-Buffering: no`) para preservar streaming. `apps/server/src/index.ts` exporta la configuración de Bun con `idleTimeout: 120` para que las respuestas largas del agente no sean cortadas por el timeout idle por defecto de 10 segundos.
- El cliente solo envía `selectedPatientId`; el servidor construye el contexto clínico desde la base de datos (datos demográficos, alergias activas, medicamentos y atenciones recientes). No se confía en contexto clínico textual enviado por el navegador.
- Las herramientas del agente viven en `packages/api/src/ai/agent.ts`: búsqueda/consulta de pacientes, atenciones, diagnósticos, alergias, observaciones, medicamentos, procedimientos, atención activa, profesionales, catálogos RIPS/SISPRO, timeline clínico, revisión de seguridad clínica, documentos clínicos, órdenes de servicio/resultados, interconsultas, incapacidades, consentimientos y anexos.
- Las herramientas quedan limitadas al paciente seleccionado cuando existe `selectedPatientId`; con `encounterId` en el input, `assertChatToolAuthorized` resuelve la atención en DB y exige que pertenezca al paciente seleccionado antes de `requireEncounterAccess` (anti-BOLA en capa auth, no solo en `execute`). **RBAC clínico en chat (Issue #2, PR #19):** `POST /api/chat` exige `patients.read` + `requirePatientAccess(read)` vía `requireHonoChatAccess`. El contexto de sistema (`buildPatientContext`) solo incluye alergias/medicamentos si el actor tiene `clinical_records.read`, atenciones si tiene `encounters.read`, y documentos adjuntos si tiene `patients.read`. Cada herramienta del agente pasa por `assertChatToolAuthorized` (`packages/api/src/ai/chat-tool-auth.ts`) antes de ejecutar: lecturas clínicas exigen `clinical_records.read` / `clinical_documents.read` / `encounters.read` según el recurso; escrituras exigen `clinical_records.write` o `clinical_documents.write` más cadena paciente/atención (`requirePatientAccess` / `requireEncounterAccess` desde `authorize.ts`). Catálogos RIPS en chat requieren `rips.read`. Roles `reception` y `billing` pueden usar el chat con alcance demográfico/atenciones/RIPS según su matriz, pero no leen ni escriben PHI clínico sin el permiso correspondiente. Las escrituras clínicas disponibles desde el chat incluyen creación de prescripciones, diagnósticos, observaciones/signos vitales, procedimientos CUPS, órdenes de servicio, interconsultas, incapacidades y borradores de documentos clínicos. Estas herramientas validan paciente/atención/profesional cuando aplica y registran eventos de auditoría en canal `ai-chat`; las denegaciones de herramienta persisten vía `recordAuditEventSafe` (o `recordAuthorizationDenied` en `FORBIDDEN` de `authorize.ts`) con `reasonCode`, `entityType: ai_chat_tool` y alcance paciente/atención. Los documentos creados por IA quedan como borradores y no se firman automáticamente. Todas las herramientas están envueltas con observabilidad server-side (`started`, `completed`, `failed`) para evitar fallas silenciosas; los resultados de herramienta nunca exponen mensajes `NOT_FOUND` (p. ej. «Patient not found.») y devuelven siempre `Access denied.` en denegaciones de autorización; los errores de stream se exponen al cliente mediante los estados de AI SDK UI.

### Backend routers PENDIENTES

_Ninguno. Todos los routers planificados están implementados._

### Seguridad clínica — Issue #2 (Fases 1–11 completadas en rama)

Trabajo de hardening RBAC y autorización granular (rama `codex/issue-2-healthcare-security`). **Gobernanza:** `docs/governance/security-rbac-matrix.md`, `docs/governance/risk-register.md`, `docs/governance/compliance-matrix.md`. **Contribución:** `CONTRIBUTING.md` (sección seguridad).

#### Criterios de aceptación Issue #2

| Criterio | Estado |
| ---------- | -------- |
| Matriz RBAC clínica deny-by-default documentada y en código | ✅ |
| Contexto de actor por request (roles vigentes, sedes, IP, canal) | ✅ |
| Librería `authorize` (paciente, encuentro, sede, PHI, mensajes genéricos) | ✅ |
| Enforcement oRPC P0 en routers PHI/admin/RIPS/IHCE/consents | ✅ |
| Listados PHI con alcance obligatorio (`patientId` / `encounterId` / `siteId`) | ✅ |
| Auditoría automática de denegaciones y accesos PHI/privilegiados | ✅ |
| Endpoints Hono PHI (chat, upload, download, PDF autofill) autorizados | ✅ |
| MFA en `rips.export`, `support.impersonate`, IHCE condicional | ✅ |
| UI: `getMyAccess`, guards de ruta, nav/acciones, enrolamiento 2FA | ✅ |
| Tests unitarios + integración en `packages/api/src/security/` | ✅ |
| Documentación de gobernanza y CONTRIBUTING (Fase 11) | ✅ |
| Validación final Fase 12 (tipos, lint seguridad, tests) | ✅ con notas |
| Seed/sync DB `permission` / `role_permission` desde matriz | ✅ `bun run sync-rbac` + seed al inicio |
| Enforcement en routers oRPC no-P0 (solo sesión hoy) | 🟡 parcial (lote PR #19 punto 2) |
| Alcance por sede/org en `requirePatientAccess` | ✅ |
| Portal paciente con endpoints titular dedicados | ⬜ pendiente |

- **Matriz RBAC (Fase 2 — hecho):** `packages/api/src/security/permissions.ts` define constantes `PERMISSIONS`, roles `CLINICAL_ROLES` (`physician`, `nurse`, `reception`, `billing`, `auditor`, `security_admin`, `patient_portal`, `support`), `ROLE_PERMISSION_MATRIX`, `ALL_PERMISSIONS` (derivada de `PERMISSIONS`, orden determinista para seed de tablas `permission` / `clinical_role` / `role_permission`), y helpers `roleHasPermission`, `roleHasPermissionCode` (códigos string; desconocidos → `false`), `getPermissionsForRole`, `isClinicalRole` e `isPermission`. Documentación legible: `docs/governance/security-rbac-matrix.md`.
- **Contexto de acceso (Fase 3 — hecho):** `packages/api/src/security/access-context.ts` resuelve `ActorAccessContext` por request con un único reloj `at` por llamada: roles clínicos vigentes (`user_clinical_role` + `effectiveFrom`/`effectiveTo`), permisos solo de roles activos (`role_permission` filtrado por `roleId` vigente ∩ catálogo `permissions.ts`), alcance de sedes (`site_id` null → `organization-wide`; sin asignaciones → `{ kind: "sites", siteIds: [] }`), `organizationId` (prioriza org del `practitioner_role` vigente; si solo hay sedes, exige una sola org — varias orgs → `null` fail-closed), `practitionerId` (`user_practitioner_link`), impersonación (`session.impersonatedBy`), `hashedIp` (SHA-256), `userAgent` y `accessChannel` (`orpc`, `hono`, `ai-chat`, `upload`, `download`, `pdf-autofill`, `openapi`). `getUserSites`: `[]` sin sesión; `null` = alcance org-wide; lista (posiblemente vacía) = sedes explícitas. `packages/api/src/context.ts` acepta `accessChannel`, `clientIp`, `userAgent`; `resolveClientIpFromHeaders` solo lee cabeceras cuando `trustProxy` es true (incluye `X-Forwarded-For`, `x-real-ip`, `cf-connecting-ip`); endpoints Hono sin proxy usan IP de conexión vía `resolveClientIpForHono`. Tests: `access-context.test.ts`.
- **Autorización (Fase 4 — hecho):** `packages/api/src/security/authorize.ts` expone `requirePermission`, `requireAnyPermission`, `requirePatientAccess`, `requireEncounterAccess`, `requireSiteAccess`, `requireAdminPermission` y helpers puros (`enforcePermission`, `enforceSiteAccess`, `PHI_READ_PERMISSIONS`). Denegación por defecto: sin sesión → `UNAUTHORIZED`; sin permiso, sede fuera de alcance o lectura PHI sin rol clínico activo → `FORBIDDEN` con mensaje genérico `Access denied.` (sin filtrar códigos de permiso); paciente/atención inexistente → `NOT_FOUND` (evita enumeración de IDs). Acciones `read`/`write` mapean a `*.read` / `*.write`. **`sign` (documentos):** tanto `requirePatientAccess` como `requireEncounterAccess` exigen `patients.read` + `clinical_documents.sign`; el encuentro además aplica `enforceSiteAccess` sobre la sede del encuentro. `requireEncounterAccess` con `read`/`write` también exige `encounters.read` / `encounters.write`. **`requirePatientAccess` (PR #19 punto 3):** tras permisos, resuelve sedes de atención del paciente vía `encounter` + `appointment` → `site.organizationId` (`patient-horizontal-scope.ts`); sede asignada debe intersectar; org-wide exige `actor.organizationId` y solo autoriza sedes de esa misma organización (no wildcard global); `patient_portal` solo titular → denegado hasta endpoints titular; `patients.list` usa `requirePatientListScope` + filtro EXISTS (sin listado global; org-wide sin `organizationId` → `BAD_REQUEST` «Provide siteId.»). Tests: `authorize.test.ts`, BOLA sede A vs B.
- **Procedimientos oRPC (Fase 5 — P0 hecho):** `packages/api/src/security/procedures.ts` define `permissionProcedure`, `adminProcedure`, `patientScopedProcedure`, `encounterScopedProcedure` y `siteScopedProcedure` (middleware encadenado **después** de `.input()`). `patientScopedProcedure` / `encounterScopedProcedure` llaman siempre `requirePatientAccess` / `requireEncounterAccess` con la acción derivada del permiso del procedimiento. **Routers P0 con enforcement:** `patients`, `encounters`, `clinical-records`, `clinical-documents`, `attachments`, `patient-documents`, `admin`, `audit-events`, `rips-exports`, `ihce-bundles`, `service-requests`, `medication-orders`, `consents`. **Routers no-P0 con enforcement (PR #19 punto 2):** `patient-identifiers`, `patient-contacts`, `coverage`, `appointments`, `billing-items`, `encounter-participants`, `incapacity-certificates`, `interconsultations`, `patient-copy-requests`, `retention-records` — ver matriz abajo; tests en `priority-routers-scope.test.ts`. **Listados PHI:** exigen `patientId` o `encounterId` (`BAD_REQUEST` si faltan); `encounters.list` exige `siteId` o `patientId` (+ `requireSiteAccess` / `requirePatientAccess`). **Adjuntos:** nuevo permiso `attachments.write` (physician/nurse); create/delete binario y links; get/list/createLink resuelven entidad vinculada vía `attachment-scope.ts` (paciente, encuentro, documento clínico, orden de servicio). **IHCE:** create/get/delete/list con `requireEncounterAccess` por `encounterId`. **`audit-events.create`:** ignora `userId` del cliente. Routers no-P0 siguen en `protectedProcedure` solo sesión. Tests: `procedures.test.ts`, `authorize.test.ts` (alcance de listas), `clinical-documents-scope.test.ts`, `attachments.test.ts`, `audit-events.test.ts`.
- **Auditoría automática (Fase 6 — hecho; PR #19 punto 5):** `packages/api/src/security/audit.ts` expone `recordAuditEvent` (persistencia en `audit_event`; `userId` siempre desde `context.session.user.id`; `ipHash` desde `context.actor.hashedIp` o hash de `context.clientIp`; `channel` desde `context.accessChannel`; `occurredAt` servidor). `recordAuditEventSafe` / `recordAuthorizationDenied` / `recordAuthorizationSuccess` no bloquean el request si falla el insert. **`authorize.ts`:** denegaciones `FORBIDDEN` registran `resultCode: denied` con `reasonCode` (`missing_permission`, `phi_policy`, `site_scope`, etc.) y alcance paciente/encuentro cuando aplica; el `FORBIDDEN` se emite aunque falle el insert de auditoría. **`procedures.ts`:** éxito automático tras handler en `patientScopedProcedure`, `encounterScopedProcedure`, `siteScopedProcedure`, `auditSuccessAfterInput` y `auditSuccessAfterHandler` (post-`.input()`). **`recordAuthorizationSuccess`** acepta alcance explícito (`patientId`, `encounterId`, `entityType`, `entityId`) además de inferencia desde input (`inferAuditScopeFromInput` incluye prefijos `ihce.*` y `billing.*`). **Evitar doble auditoría:** no combinar `auditSuccessAfterInput` con `recordAuthorizationSuccess` en el mismo procedimiento; los scoped middleware ya auditan — no repetir en handler salvo que el middleware no cubra el permiso. **Handler-scoped (punto 5):** tras `requireEncounterAccess` / list scope en handler: `clinical-documents` (`sign`, `correct`, `delete`; `get`/`list` ya existían), `rips-exports` (`get`, `list`, `create`, `update`, `delete`, `generatePayload`, `validatePayload` — sin middleware duplicado en `generatePayload`), `ihce-bundles` (`create`, `get`, `list`, `delete` con `patientId` desde encuentro), `medication-orders` (`get`, `list`, `createAdministration`, `listAdministrations`, `delete`, `deleteAdministration`), `service-requests` (`get`, `list`, `delete`, `getReport`, `listReports`, `deleteReport`), `incapacity-certificates` (`get`, `list`, `delete`; `create` solo `encounterScopedProcedure` para no duplicar con `patientScoped`), `interconsultations` (`get`, `list`, `respond`, `delete`), `billing-items` (`list`, `update`, `delete`). Permisos con auditoría de éxito automática: lecturas PHI + `billing.read`, `rips.read`, `ihce.read`, escrituras/sign clínicas + `billing.write`, `rips.export`, `ihce.export`, `support.impersonate` (no todos los `admin.users.manage`). **`audit-events.create`:** legacy `audit.write_internal` delega en `recordAuditEvent`; input solo admite `resultCode` `success` \| `denied` \| `failed` y no acepta `userId`/`channel`/`ipHash`/`occurredAt`. Preferir `recordAuditEvent` server-side. Tests: `audit.test.ts`, `authorize.test.ts`, `audit-events.test.ts`, `handler-audit-scope.test.ts`.
- **Endpoints Hono PHI (Fase 7 — hecho):** `apps/server/src/security/hono-security.ts` reutiliza `createContext`, `getActorAccessContext`, `requirePermission` / `requirePatientAccess` / `requireAnyPermission`, `recordAuthorizationSuccess` / `recordAuthorizationDenied` / `recordAuditEventSafe` y mapea `ORPCError` → HTTP (`401`/`403`/`404`/`400`). IP en Hono: `resolveClientIpForHono` — con `TRUST_PROXY` usa `X-Forwarded-For` y cabeceras de proxy; sin proxy solo dirección de conexión (`hono/bun` `getConnInfo`), sin confiar en `x-real-ip`/`cf-connecting-ip` del cliente. Canales: `ai-chat`, `upload`, `download`, `pdf-autofill`. **Chat:** `POST /api/chat` exige `selectedPatientId` en el body (`400` si falta); `requireHonoChatAccess` → `requirePatientAccess` (`read`); herramientas y contexto clínico con RBAC granular vía `chat-tool-auth.ts` + `authorize.ts`; errores de stream genéricos al cliente. **Upload:** `patients.write` + `requirePatientAccess` (`write`) por `patientId` multipart. **Download:** `attachments.download` + `requirePatientAccess(read)` por `patientId` del documento; autorización por `documentId` antes de revelar existencia; faltante y denegado → `404` unificado (`patients.read` no sustituye descarga binaria; p. ej. `billing` con `attachments.read` no descarga). **PDF autofill:** `patients.write`; `422` genérico al cliente, detalle en log servidor. Tests: `apps/server/src/security/hono-security.test.ts`.
- **MFA / 2FA (Fase 8 — hecho):** Better Auth `twoFactor()` en `packages/auth/src/index.ts` (`appName: "WellFit EMR"`, `rateLimit` vía `AUTH_RATE_LIMIT_*` en `@wellfit-emr/env/server`, `trustedOrigins` intacto). Esquema: `user.two_factor_enabled`, tabla `two_factor` (migración `0006_volatile_shard.sql`). **`packages/api/src/security/mfa-policy.ts`:** MFA por rol = Better Auth `admin` o roles clínicos activos `security_admin`, `auditor`, `support`; MFA por acción = `PRIVILEGED_PERMISSIONS_REQUIRING_MFA` (`rips.export`, `support.impersonate`) exige `twoFactorEnabled` para **cualquier** titular del permiso (p. ej. **`billing` + `generatePayload` requiere 2FA**); `ihce.export` solo exige 2FA para actores con MFA por rol — **`physician` puede crear bundles IHCE sin 2FA**. `requireMfaForPrivilegedAction(context, { permission })` → `FORBIDDEN` genérico + auditoría `reasonCode: mfa_required`. Procedimientos: `admin.impersonateUser`, `ripsExports.generatePayload`, `ihceBundles.create`. Tests: `mfa-policy.test.ts`. Matriz: `docs/governance/security-rbac-matrix.md` (sección MFA).
- **UI permisos y 2FA (Fase 9 — hecho; PR #19 punto 8):** Router `security.getMyAccess` (`packages/api/src/routers/security.ts`) devuelve `permissions`, `clinicalRoleCodes`, `twoFactorEnabled`, `requiresMfaEnrollment` desde `getActorAccessContext` + `userRequiresMfa`. Web: hook `useMyAccess` (`apps/web/src/hooks/use-my-access.ts`, `staleTime` 60s, `refetchOnWindowFocus: true`), mapa `ROUTE_PERMISSIONS` + `canAccessRoute` (`apps/web/src/lib/nav-permissions.ts`: rutas sin regla → deny-by-default con `console.warn` único en dev; herencia por segmento padre para detalle), guard `requireRouteAccess` / `routeAccessBeforeLoad` (`apps/web/src/lib/require-route-access.ts`) en **todas** las rutas `_authenticated` clínicas/admin/regulatorias (listados y detalle, incl. `appointments`, `chat`, `catalogs`, `facilities/*`, `data-disclosures`, `patient-requests`, `retention-records`, `regulatory-tasks`, dashboard `/`, `/settings/security`, `/forbidden`) → redirect a `/forbidden?from=`; sidebar/command palette ocultan nav hasta cargar acceso (skeleton); banner MFA (`MfaEnrollmentBanner`); rutas `/settings/security` (enrolamiento TOTP Better Auth) y `/2fa` (TOTP + pestaña códigos de respaldo vía `twoFactorClient`); `twoFactorClient({ onTwoFactorRedirect })` + manejo `twoFactorRedirect` en `SignInForm`; toast global `FORBIDDEN` vía `isAccessDeniedError` en `apps/web/src/utils/orpc.ts` (omitido si `query.meta.suppressAccessDeniedToast` en listados de rutas protegidos); botones condicionados en paciente (`Crear nuevo` / `Editar` / listado), RIPS (`rips.export` para generar/validar/editar/eliminar/crear) y admin (`impersonate` con `support.impersonate`). **Caveat:** la UI solo oculta acciones — la autorización real sigue en oRPC/Hono; permisos en cliente se cachean 60s y se refrescan al volver foco a la ventana. Validación repo: `bun run check-types` + `bun x ultracite check` en verde (2026-06-01). Tests: `security.test.ts`.
- **Tests de autorización (Fase 10 — hecho):** `packages/api/src/security/integration/authorization.integration.test.ts` — suite de integración (sin DB real; mocks de Drizzle) que cubre: PHI sin rol clínico (`requirePatientAccess`), reception vs `clinical_records.read`, billing `rips.read` vs `clinical_documents.read`, matriz physician/billing en mismo paciente, auditoría `denied` con `userId` de sesión, MFA en `rips.export` para billing sin `twoFactorEnabled`. Ejecutar con `cd packages/api && bun test src/security/`. `createTestContext` en `test-utils.ts` acepta `actor` opcional y por defecto incluye `physicianActorForTests`; los router tests mock deben encadenar `select` para `requirePatientAccess` cuando usan procedimientos scoped.
- **Documentación de gobernanza (Fase 11 — hecho):** Matriz RBAC ampliada (enforcement, Hono, auditoría, MFA); `docs/governance/risk-register.md` (BOLA, MFA, auditoría); `docs/governance/compliance-matrix.md` (Ley 1581, Res 1995, OWASP API); `CONTRIBUTING.md` (tests de seguridad y `permissionProcedure`).

- **Validación final (Fase 12 — 2026-06-01):** Rama `codex/issue-2-healthcare-security`. Comandos ejecutados desde la raíz del repo salvo `db:generate` en `packages/db`.

  | Comando | Resultado |
  | --------- | ----------- |
  | `cd packages/db && bun run db:generate` | **PASS** — «No schema changes, nothing to migrate» (sin migración nueva) |
  | `bun run check-types` | **PASS** (exit 0) |
  | `bun x ultracite check` | **PASS** (repo completo, 2026-06-01 tras punto 8) |
  | `cd packages/api && bun test src/security/ …` (literal del checklist) | **FAIL** sin `--env-file` — 3 errores de import en routers (`Invalid environment variables` al cargar `@wellfit-emr/env/server`); **103 pass** en `src/security/` |
  | `cd packages/api && bun --env-file=../../apps/server/.env test src/security/` | **PASS** — **115 pass**, 0 fail (10 archivos en `src/security/`) |
  | `cd packages/api && bun --env-file=../../apps/server/.env test src/security/ src/routers/` | **FAIL** — **165 pass**, **58 fail** — deuda de mocks en router tests (ver nota Fase 12); **no** indica fallo de lógica en `src/security/` |
  | `cd apps/server && bun test src/security/hono-security.test.ts` | **PASS** — **7 pass**, 0 fail |
  Ajustes en validación: Router tests que llaman `requirePatientAccess` deben mockear `loadPatientCareSiteLinks` (como `patients.test.ts`) o implementar `db.selectDistinct` en el mock Drizzle; `admin.test.ts` debe proveer `context.db` o fijar `actor` porque `adminProcedure` resuelve permisos vía `getActorAccessContext`. Formato/imports en endpoints Hono y `packages/api/src/security/*`; `afterEach(mock.restore())` en `mfa-policy.test.ts` para evitar interferencia de `spyOn` entre archivos cuando hay `.env`.

- **Pendiente (post Issue #2):** routers oRPC no-P0 restantes (`facilities`, `payers`, `practitioner-roles`, `rips-reference`, etc.), portal titular.
- **Esquema DB + sync RBAC:** tablas `clinical_role`, `permission`, `user_clinical_role`, `role_permission` en `packages/db/src/schema/clinical.ts`. Catálogo sincronizado desde `permissions.ts` vía `packages/api/src/security/rbac-sync.ts` (`bun run sync-rbac`; también al inicio de `bun run seed`). El sync es idempotente y soporta filas existentes por `code` con IDs legacy, preservando IDs reales de `clinical_role` / `permission` y normalizando IDs de `role_permission` sin perder grants en la primera corrida. Better Auth admin (`packages/api/src/routers/admin.ts`) usa permisos propios del plugin (`create`, `ban`, `impersonate`, etc.), distintos de los códigos clínicos anteriores.

### Cambios recientes (2026-08-27)

- **Gestión cuenta ↔ profesional desde la UI (vínculo + roles clínicos RBAC):** hasta ahora `user_practitioner_link` y `user_clinical_role` solo existían vía seed/DB manual y no había forma de vincular la cuenta de un profesional ni de asignarle permisos RBAC desde la app.
- **Backend — `admin` router:** nuevos procedimientos `getPractitionerAccess({ practitionerId })` (links activos + roles clínicos activos con join a `user` / `clinicalRole`), `linkPractitionerUser` (valida profesional y usuario, rechaza duplicado activo con `BAD_REQUEST`, inserta link `primary` con `effectiveFrom: now`), `unlinkPractitionerUser` (cierra vigencia `effectiveTo`, `NOT_FOUND` sin link activo — nunca borra filas, preserva trazabilidad), `listClinicalRoles` (catálogo `clinical_role` sincronizado por rbac-sync), `assignClinicalRole` (valida usuario/rol/sede y duplicado activo; `siteId: null` = alcance organización completa) y `removeClinicalRole` (cierra vigencia). Lecturas con `ADMIN_USERS_READ`, escrituras con `ADMIN_USERS_MANAGE`; escrituras registran auditoría de éxito vía `recordAuthorizationSuccess` con `entityType: user_practitioner_link` / `user_clinical_role`. `listUserPractitionerLinks({ userIds })` resuelve el profesional vinculado por usuario (para tablas administrativas). Tests en `admin.test.ts` (bloque `adminRouter practitioner access`: 17 tests incluyendo denegación FORBIDDEN sin permisos admin).
- **UI — detalle de profesional (`/facilities/practitioners/$practitionerId`):** nueva card "Cuenta y acceso" (`apps/web/src/routes/_authenticated/facilities/-components/practitioner-access-card.tsx`) con: estado del vínculo (usuario, correo, fecha) + desvincular; SearchSelect de usuarios (búsqueda debounced contra `admin.listUsers`) + vincular cuando no hay cuenta; roles clínicos activos con alcance ("Toda la organización" o sede) + asignar/quitar rol. Card oculta sin `admin.users.read`; acciones solo con `admin.users.manage`.
- **UI — `/admin/users`:** columna de solo lectura "Profesional" (nombre del profesional vinculado vía `admin.listUserPractitionerLinks`, "—" si no tiene).
- **`security.getMyAccess` ahora expone `practitionerId`:** el hook `useMyAccess` lo expone y la corrección de documentos clínicos (`/clinical-documents/$documentId`) usa el `practitionerId` real del actor como `authorPractitionerId` (antes enviaba `session.user.id`, incorrecto una vez existen links usuario↔profesional). Test actualizado en `security.test.ts`.
- **Guard anti-softlock del último admin:** `ensureNotLastActiveAdmin` en `admin.ts` rechaza con `BAD_REQUEST` degradar (`setRole` / `updateUser` con `data.role`), eliminar (`removeUser`) o banear (`banUser`) al último administrador activo (cuenta a la que quedaría el sistema sin admins con login). El guard solo aplica si el objetivo es admin; baneados activos no cuentan como admins disponibles. Mensaje: "No se puede quitar, degradar o banear al último administrador activo." Tests: bloque `adminRouter last admin softlock` en `admin.test.ts`.

### Cambios recientes (2026-06-05)

- **Catálogos RIPS — permiso `rips.sync`:** nuevo permiso en `permissions.ts` para sincronizar tablas SISPRO (`ripsReference.syncAll` / `syncTable` vía `permissionProcedure`). Roles `security_admin` y `billing` reciben `rips.read` + `rips.sync`; `auditor` conserva solo lectura. Ruta `/catalogs` accesible con `rips.read`, `rips.sync` o `billing.read`. UI de catálogos y sedes muestran acciones de sincronización solo con `rips.sync`; sedes evita `listEntries` de `Municipio` hasta que el catálogo exista y ofrece sincronización inline. Ejecutar `bun run sync-rbac` tras desplegar para materializar el permiso en DB.
- **Sedes (`/facilities/sites`) — formulario de creación/edición:** organización pasa a `SearchSelect` con búsqueda y etiqueta legible (vía `getOrganization` al editar); municipio resuelve nombre con `ripsReference.getEntry` cuando hay código guardado; validación con toast si faltan campos obligatorios; filtros en toolbar unificado y `SelectValue` de organización muestra nombre en lugar de UUID.
- **Retención documental — selector de entidad:** `/retention-records` usa `RetentionEntitySelect` (`SearchSelect` con búsqueda) en filtros y formulario en lugar de UUID manual; según `entityType` consulta pacientes, atenciones, documentos, anexos, exportaciones RIPS o bundles IHCE (con paciente/atención de contexto cuando el listado oRPC lo exige).
- **Retención documental — listado con alcance obligatorio:** `/retention-records` ya no llama `retentionRecords.list` al cargar sin filtros; la UI exige `entityType` + `entityId` (mismo contrato que `requireEntityListScope` en oRPC) y muestra estado vacío hasta que el usuario indique la entidad.
- **Modal QR en enrolamiento 2FA:** `/settings/security` muestra un modal con código QR (`react-qr-code`) al iniciar la configuración TOTP; incluye clave manual extraída del `otpauth` URI y botón «Ver código QR» para reabrirlo durante la verificación.
- **Onboarding primer administrador:** el registro público de Better Auth por email/password queda deshabilitado (`disableSignUp: true`) y se agrega router oRPC público `bootstrap` con `status` + `createFirstAdmin`. El bootstrap solo se habilita cuando no existe ningún usuario, sincroniza la matriz RBAC, crea el primer usuario con `user.role = admin`, cuenta `credential` con hash Better Auth y asigna `user_clinical_role` `security_admin` con alcance organizacional (`siteId: null`). La pantalla `/login` consulta `bootstrap.status`; si el sistema está vacío muestra “Crear primer administrador” y, después de crear, inicia sesión con esa cuenta; si ya está inicializado muestra solo inicio de sesión. Tests: `packages/api/src/routers/bootstrap.test.ts`.
- **Dashboard permission-aware:** el panel principal ya no ejecuta queries clínicas/regulatorias sin permisos. Pacientes, atenciones, RIPS y resumen de cumplimiento usan `enabled` según `getMyAccess`; el resumen global elimina `ihceBundles.list` porque ese router exige `encounterId`. Un primer administrador `security_admin` puede entrar al dashboard sin generar 403 por recursos clínicos que no tiene autorizados.
- **Cadena de auditoría — migración y concurrencia:** el baseline regenerado `0000_neat_terrax.sql` crea `audit_event.sequence_number NOT NULL`, `previous_hash_sha256`, `chain_hash_sha256` y `audit_event_sequence_unique_idx` desde el inicio. `recordAuditEvent` reintenta la inserción cuando hay conflicto único de `sequence_number`, reconstruyendo la entrada de cadena desde el nuevo tail; `recordAuditEventSafe` registra el alcance del fallo en logs para no descartar auditorías clínicas sin señal.
- **Tests/mocks de auditoría:** `test-utils.ts` centraliza `createAuditChainSelect`, `createAuditInsertCapture`, `createAuditAwareSelect` y `createAuditAwareInsert`; los router/security/AI tests usan helpers compartidos para soportar la consulta del tail de cadena y evitar falsos verdes con logs `[audit] failed to record audit event`. `patient-document-summary.test.ts` usa una DB libsql en memoria con tablas mínimas para no depender del `DATABASE_URL` local. `chat-tool-auth.test.ts` restaura spies de auditoría en `afterEach`. Validación: `cd packages/api && bun --env-file=../../apps/server/.env test src/security/ src/routers/ src/services/ src/ai/ src/clinical-document-policy.test.ts` en verde (**336 pass**, 0 fail, sin logs `[audit] failed`).
- **Cache generado:** `packages/db/.pi-lens/` queda ignorado en `.gitignore` y `packages/db/.pi-lens/cache/review-graph.json` fue restaurado para no entrar al PR.

### Cambios recientes (2026-06-04)

- **Tests RBAC routers/IA reparados:** `packages/api/src/test-utils.ts` agrega `createAuthorizationAwareDb` para mocks Drizzle de autorización (`patient`, `encounter`, `site`, `selectDistinct` de alcance horizontal y fallback de auditoría), usado en routers con enforcement RBAC para evitar mocks frágiles por forma exacta de query. `mfa-policy.ts` reutiliza `context.actor` cuando ya fue resuelto, evitando consultas DB redundantes y reduciendo interferencia de mocks en tests. Suite focal `bun --env-file=apps/server/.env test packages/api/src/security/ packages/api/src/routers/ packages/api/src/ai/` queda en verde: 257 pass, 0 fail.
- **Hardening post-review Issue #2:** `organization-wide` dejó de significar cualquier sede global: `requireSiteAccess` resuelve `site.organizationId`, `requireEncounterAccess` une contra `site`, y `enforceSiteAccess` permite org-wide solo si la sede pertenece a `actor.organizationId`; tests `authorize.test.ts` actualizados. `rbac-sync` ahora usa IDs reales de catálogos existentes por `code` y actualiza IDs legacy de `role_permission`, con test de migración en una sola corrida. Herramientas IA restantes que consultan documentos clínicos u órdenes de servicio por ID devuelven `Access denied.` en faltantes para no exponer `NOT_FOUND`; `chat-tool-auth.test.ts` ajusta mocks con `siteOrganizationId`.

### Cambios recientes (2026-06-01)

- **Issue #2 — Guards de ruta UI (PR #19, punto 8):** `routeAccessBeforeLoad` cableado en todas las rutas `_authenticated` clínicas/admin/regulatorias faltantes (listados + detalle: citas, chat, catálogos, facilities, divulgaciones, solicitudes/retención, tareas regulatorias, dashboard, seguridad, forbidden). `regulatory-tasks` deja el guard de sesión redundante y usa `requireRouteAccess` + matriz `ROUTE_PERMISSIONS`. Defensa en profundidad: URL directa sin permiso → `/forbidden`. Lint repo: `bun x ultracite check` en verde (`biome.jsonc` override `**/*.test.ts` para `noNamespaceImport` en spies); `bun run check-types` en verde.
- **Issue #2 — Impersonación soporte (PR #19, punto 7):** `admin.impersonateUser` sigue exigiendo `support.impersonate` + MFA (`requireMfaForPrivilegedAction`) y audita inicio con `support.impersonate.start` (`packages/api/src/security/impersonation.ts`). `admin.stopImpersonating` usa `protectedProcedure` + `requireActiveImpersonationSession` (sesión Better Auth con `impersonatedBy`) — **no** exige `support.impersonate` en el usuario impersonado; audita fin con `support.impersonate.end` y `reasonCode: support_user:{id}`. Web: banner `ImpersonationBanner` en `app-shell` llama `orpc.admin.stopImpersonating`. Tests: `impersonation.test.ts`, `admin.test.ts` (reception sin permiso de impersonación puede salir).
- **Issue #2 — Sync RBAC DB (PR #19, punto 6):** `packages/api/src/security/rbac-sync.ts` + CLI `bun run sync-rbac` (raíz y `packages/api`); upsert idempotente de `permission`, `clinical_role`, `role_permission` desde `PERMISSIONS` / `CLINICAL_ROLES` / `ROLE_PERMISSION_MATRIX`; `seed.ts` ejecuta sync al inicio; tests `rbac-sync.test.ts` (segunda corrida sin drift); documentado en `CONTRIBUTING.md`.
- **Issue #2 — Auditoría handler-scoped (PR #19, punto 5):** `recordAuthorizationSuccess` en routers prioritarios cuando el alcance se resuelve en handler (`sign`/`correct`/`delete` de documentos, RIPS read/export/validate, IHCE, medicamentos, órdenes, incapacidades, interconsultas, facturación). Eliminado `auditSuccessAfterInput` duplicado en `ripsExports.generatePayload` e `ihceBundles.create`; `incapacityCertificates.create` deja de encadenar `patientScoped` + `encounterScoped` (doble auditoría). Catálogo ampliado: `billing.read`/`write`, `rips.read`, `ihce.read` en auto-audit y denegaciones PHI. Tests: `handler-audit-scope.test.ts`.
- **Issue #2 — Descarga binaria Hono (PR #19, punto 4):** `requireHonoPatientDocumentDownload` exige solo `attachments.download` (sin alternativa `patients.read`); metadatos oRPC de adjuntos siguen en `attachments.read`; denegado/inexistente → `404`; test `billing` con `patients.read` + `attachments.read` no descarga.
- **Issue #2 — Alcance paciente sede/org (PR #19, punto 3):** `patient-horizontal-scope.ts`; `requirePatientAccess` aplica `site_scope` por encuentros/citas; `requirePatientListScope` + `patients.list` con `siteId` opcional y filtro por sedes del actor u organización; `patient_portal` denegado sin vínculo titular; tests BOLA en `authorize.test.ts`; `physicianActorForTests` incluye `organizationId` para listados.
- **Issue #2 — RBAC routers no-P0 (PR #19, punto 2):** Diez routers migrados de `protectedProcedure` a `permissionProcedure` / scoped middleware: demografía/admin (`patients.read`/`write` + `patientId`), citas (`patients.*` + `siteId`/`patientId` en listados y en `checkConflicts`), facturación (`billing.*` + `encounterId`), encuentro (`encounters.*`), clínico (`clinical_records.*`; `incapacityCertificates.create` valida `patientId` vs encuentro), solicitudes de copia (`patients.*` + `patientId` obligatorio en list), retención (`audit.read` / `audit.write_internal` + `entityId`+`entityType`). Helper `requireEntityListScope` en `authorize.ts`. Tests: `priority-routers-scope.test.ts`; `appointments.test.ts` e `incapacity-certificates.test.ts` con actor physician.
- **Issue #2 — RBAC chat/IA (PR #19, punto 1, P1 reviewer):** `chat-tool-auth.ts` — mensajes genéricos en denegación (incl. `NOT_FOUND`), auditoría en denegación de herramienta, binding `encounterId`→`selectedPatientId` en auth; tests ampliados (cobertura de reglas vs `createMedicalTools`/`UI_TOOLS`, BOLA, `formatAuthFailure`).
- **Issue #2 — RBAC chat/IA (PR #19, punto 1):** `chat-tool-auth.ts` + enforcement per-tool en `agent.ts`; contexto de paciente filtrado por permiso en `chat.ts`; tests `chat-tool-auth.test.ts` (reception/billing/physician).
- **Issue #2 — Validación final (Fase 12):** `db:generate` sin drift; `check-types` OK; lint seguridad OK; tests `src/security/` con `--env-file=../../apps/server/.env` 115/115; router suite combinada 165 pass / 58 fail por mocks (`selectDistinct`, `loadPatientCareSiteLinks`, `admin` sin `db`); comando literal sin env falla en routers por env — documentado en sección Fase 12.

- **Issue #2 — Documentación gobernanza (Fase 11):** `security-rbac-matrix.md` completo; nuevos `risk-register.md` y `compliance-matrix.md`; `CONTRIBUTING.md` sección seguridad; criterios de aceptación en `AGENTS.md`.
- **Issue #2 — Tests autorización (Fase 10):** `security/integration/authorization.integration.test.ts`; `test-utils` con `actor` override y physician por defecto; fix mock `select` en `patients.test.ts` para `patientScopedProcedure`.
- **Issue #2 — UI permisos y 2FA (Fase 9, revisión P1):** `useMyAccess` cache 60s + refetch al foco; `canAccessRoute` deny-by-default; guards `beforeLoad` + `/forbidden`; nav skeleton mientras carga; RIPS/pacientes/2FA backup; toasts FORBIDDEN suprimibles en listados protegidos.
- **Issue #2 — UI permisos y 2FA (Fase 9):** `security.getMyAccess`, navegación/acciones rápidas por permiso, enrolamiento en `/settings/security`, verificación en `/2fa`, toasts `FORBIDDEN`, ocultación de acciones en paciente/RIPS/admin.
- **Issue #2 — MFA / 2FA (Fase 8):** Plugin Better Auth `twoFactor` + rate limit explícito; migración `0006_volatile_shard.sql`; `mfa-policy.ts` y enforcement en impersonación/RIPS/IHCE; `twoFactorClient` en web; variables `AUTH_RATE_LIMIT_*` en `.env.example` y `env/server`.
- **Issue #2 — Revisión Fase 7 Hono:** chat exige `selectedPatientId`; download autoriza antes de 404; IP sin `TRUST_PROXY` solo por conexión; respuestas genéricas en stream/PDF autofill; tests `hono-security.test.ts`; `resolveClientIpFromHeaders` ignora cabeceras cliente si `trustProxy` es false.
- **Issue #2 — Endpoints Hono PHI (Fase 7):** `apps/server/src/security/hono-security.ts` + autorización/auditoría en `chat.ts`, `patient-documents-upload.ts`, `patient-documents-download.ts`, `patients-pdf-autofill.ts`; canal `pdf-autofill` en `access-context.ts`; `AGENTS.md` actualizado.
- **Issue #2 — Revisión Fase 6 (P0/P1):** Auditoría de éxito PHI en listados y lecturas con `require*Access` en handler (`patients.list`, `encounters.list`, `clinical-documents`, `attachments`, `patient-documents.get`); `clinical-documents.get` audita con `patientId`/`encounterId` del registro; `audit-events.create` restringe `resultCode` y omite campos de servidor del input; tests de `auditSuccessAfterInput`, alcance explícito y `FORBIDDEN` con fallo de insert; `AGENTS.md` alineado.
- **Issue #2 — Auditoría automática (Fase 6):** `security/audit.ts` + integración en `authorize.ts` (denegaciones) y `procedures.ts` (éxitos scoped / `auditSuccessAfterInput`); routers P0 mínimos cableados; `audit-events.create` legacy vía `recordAuditEvent`; tests `audit.test.ts`.
- **Issue #2 — Revisión Fase 5 P0 (blockers):** Listados PHI con alcance obligatorio; `attachments.write` + resolución de entidad vinculada; IHCE con `requireEncounterAccess`; middleware scoped siempre delega a `authorize`; `clinical-documents.create` valida `patientId` vs encuentro; `medication-orders.listAdministrations` carga orden→encuentro; tests de listas sin alcance, auditoría y anexos.
- **Issue #2 — Enforcement P0 (Fase 5):** `security/procedures.ts` + cableado en 13 routers PHI/admin; `audit-events.create` restringido a `audit.write_internal`; `AuthenticatedContext` en `protectedProcedure`; tests `procedures.test.ts`.
- **Issue #2 — Revisión Fase 4:** `requirePatientAccess(..., "sign")` alinea con encuentro (`patients.read` + `clinical_documents.sign`); mensajes `FORBIDDEN` genéricos; tests de matriz billing/reception y ruta sign; docs de sign paciente vs encuentro y enforcement solo en librería.
- **Issue #2 — Autorización (Fase 4):** `packages/api/src/security/authorize.ts` + `authorize.test.ts` (deny-by-default, PHI sin roles clínicos, alcance por sede, cadena paciente/atención).
- **Issue #2 — Revisión Fase 3 (fixes medios):** Reloj único `at` en `buildActorAccessContext`; permisos ∩ roles activos; `organizationId` fail-closed ante sedes multi-org; JSDoc `getUserSites`; `TRUST_PROXY` para `X-Forwarded-For`; tests de vigencia/IP/org.
- **Issue #2 — Contexto de acceso (Fase 3):** `access-context.ts`, extensión de `context.ts` (canal/IP/UA), tests unitarios de vigencia, sedes, permisos e impersonación.
- **Issue #2 — Matriz RBAC clínica (Fase 1–2):** Rama `codex/issue-2-healthcare-security`. Añadidos `packages/api/src/security/permissions.ts` y `docs/governance/security-rbac-matrix.md` con separación clínica/facturación/auditoría/portal.
- **Issue #2 — Revisión Fase 1–2 (fixes medios):** `ALL_PERMISSIONS` derivada de `PERMISSIONS` con guardia compile-time; `roleHasPermissionCode`; tests en `permissions.test.ts`; matriz documentada con deny-by-default, alcance `user_clinical_role.site_id`, `billing` + `attachments.read` sin download, y portal sin `clinical_records.*`.

### Cambios recientes (2026-05-28)

- **Encuentros documentales / actualización de datos de paciente**: agregado `encounter.encounter_type` (`clinical` por defecto, `documentary` para actualización documental) con migración Drizzle `0005_slim_jack_power.sql`. La UI de detalle de paciente incluye acción `Crear nuevo → Actualización documental`, que abre `/encounters?patientId=...&documentary=true` con formulario especializado, banner explicativo y valores no-RIPS internos. Estos encuentros sirven para capturar datos iniciales/actualizaciones (antecedentes, dolencias, medicamentos históricos, contexto familiar, procedimientos documentales) sin impacto administrativo.
- **Exclusión administrativa/regulatoria de encuentros documentales**: `rips-generator` filtra únicamente encuentros `clinical`, y los routers de `billingItems` e `ihceBundles` rechazan creación contra encuentros `documentary`, evitando que medicamentos/procedimientos asociados alimenten facturación, RIPS o IHCE/RDA. El detalle de encuentro muestra banner `Documental / no facturable` y oculta la pestaña de facturación para este tipo.
- **Fix UX formulario documental**: el formulario de nueva actualización documental mantiene estado reactivo propio para sede/unidad de servicio, muestra nombres legibles en los selectores en lugar de UUIDs y habilita/carga correctamente las unidades al seleccionar sede.

### Cambios recientes (2026-05-26)

- **Hardening producción de generación RIPS-FEV**:
  - **Generador sin placeholders**: `packages/api/src/services/rips-generator.ts` dejó de inventar valores de servicio, CUPS de consulta, documentos de profesional o códigos de prestador. La generación ahora falla antes de persistir cuando faltan datos obligatorios: factura/consecutivo según operación, `billing_item` del pagador seleccionado, valores monetarios decimales válidos, código de sede/prestador o profesional asociado al servicio. Los errores se devuelven como `RipsGenerationError` con lista de issues accionables.
  - **Profesional y pagador correctos**: consultas/procedimientos usan `procedure_record.performer_id`, medicamentos usan `medication_order.prescriber_id`, otros servicios usan `service_request.requested_by`, con fallback a participantes de la atención cuando existan. `billing_item` se filtra por `payerId`, y las coberturas se filtran por vigencia (`effectiveFrom <= periodTo` y `effectiveTo` nulo o posterior al inicio del periodo).
  - **Servicios y valores exactos**: las consultas se generan desde procedimientos CUPS de consulta (`87/89`) y ya no se duplican como procedimientos. Los totales se calculan en centavos con `bigint`, no con floating point. Los medicamentos separan `unitValue` y `totalValue` desde `billing_item`.
  - **Operaciones RIPS explícitas**: el router `ripsExports.create` valida `operationType` (`FEV_RIPS`, `NC_PARCIAL`, `ND`, `NOTA_AJUSTE_RIPS`, `RIPS_SIN_FACTURA`, `CAPITA_PERIODO`, `CAPITA_FINAL`) y el generador normaliza `tipoNota` (`NC`, `ND`, `NA`, `RS`) según la operación. La UI de `/rips-exports` permite capturar operación, factura, tipo/numero de nota y NIT obligado.
  - **Trazabilidad por servicio**: `rips_export_encounter` almacena un link por servicio generado (`serviceType`, `serviceConsecutive`, `userConsecutive`). El índice único en schema Drizzle es `(rips_export_id, encounter_id, service_type, service_consecutive)` y queda incluido en el baseline de migraciones actual. **No crear migraciones SQL a mano**: usar `cd packages/db && bun run db:generate` tras cambiar `packages/db/src/schema/`; aplicar con `bun run db:migrate`. Si una base local ya tenía tablas vía `db:push` y falla el índice antiguo `(rips_export_id, encounter_id)`, ejecutar solo `DROP INDEX IF EXISTS ree_export_encounter_unique_idx` antes de regenerar RIPS (o alinear con `db:migrate` / baseline).
  - **Preflight ampliado**: el validador local revisa CUPS de consulta contra `CUPSRips`, modalidad, grupo, servicio, diagnóstico CIE10, prestador mínimo y tipo de documento del profesional para consultas/procedimientos/medicamentos/otros servicios.
  - **Errores accionables en generación**: cuando `generatePayload` falla por calidad de datos, la UI muestra un panel persistente con cada issue (`path`, `field`, mensaje y valor actual) además de un toast resumido. El mensaje backend también incluye el primer problema para clientes que solo leen `error.message`.
  - **Navegación desde errores RIPS**: los `path` de errores de generación (`encounters.{id}.consultas.{id}`, `procedimientos`, `medicamentos`, `otrosServicios` y `usuarios.{id}`) se renderizan como links. Abren la atención/paciente correspondiente, seleccionan la pestaña aplicable y hacen scroll al registro específico mediante anchors estables en las tablas.
  - **Facturación por atención**: agregado router `billingItems` (`list/create/update/delete`) y pestaña `Facturación` en detalle de atención. Permite crear items de facturación por pagador y servicio clínico, autollenando tipo/código/descripción desde procedimientos, consultas, medicamentos y órdenes. Los errores RIPS de `billingItem` incluyen acceso directo a esta pestaña.
  - **Errores visibles en facturación**: el formulario de items de facturación valida localmente pagador, código, cantidad y valores monetarios antes de enviar. Si oRPC devuelve validación de entrada, la UI extrae los `issues` anidados y los muestra como lista accionable en lugar de dejar solo `Input Validation Failed`.
  - **Periodo RIPS de día completo**: `packages/api/src/services/rips-period.ts` normaliza `periodFrom` al inicio del día calendario (UTC) y `periodTo` al final (`23:59:59.999`). Se aplica al crear exportaciones, al generar el payload (y persiste el periodo corregido) y en el generador. El formulario web usa `parseRipsPeriodFromInput` / `parseRipsPeriodToInput` con día local del navegador para evitar excluir atenciones del último día del rango.
  - **Aviso cuando RIPS queda vacío**: si `generatePayload` devuelve `numUsers === 0`, la UI muestra toast de advertencia (no éxito silencioso) indicando revisar periodo, atenciones finalizadas, cobertura del pagador e items de facturación.
  - **Validación**: `bun test packages/api/src/services/rips-generator.test.ts packages/api/src/services/rips-preflight-validator.test.ts`, `bun run check-types` y `bun x ultracite check` en verde.

- **Generación y validación RIPS-FEV implementadas** (`/rips-exports` y `/rips-exports/$exportId`):
  - **Backend — Generador RIPS**: Nuevo servicio `packages/api/src/services/rips-generator.ts` que consulta tablas clínicas (`encounter`, `diagnosis`, `procedureRecord`, `medicationOrder`, `serviceRequest`, `patient`, `practitioner`, `site`, `serviceUnit`) y genera JSON RIPS jerárquico (`transaccion -> usuarios[] -> servicios.{consultas,procedimientos,urgencias,hospitalizacion,recienNacidos,medicamentos,otrosServicios}`) con consecutivos únicos, mapeo de tipos de documento/sexo a códigos SISPRO, valores monetarios como strings decimales, y agrupación por paciente. Expone `RipsTransaction`, `RipsUsuario`, `RipsServicios` y tipos específicos por servicio.
  - **Backend — Validador preflight**: Nuevo servicio `packages/api/src/services/rips-preflight-validator.ts` que implementa validación local en capas: estructura/sintaxis (RVG01), transacción (T01-T02), usuario (RVC01-RVC07: tipo documento, tipo usuario, sexo, país, municipio, zona, incapacidad), servicios (RVC20-RVC30: consultas CUPS/finalidad/causa, procedimientos CUPS/vía ingreso, medicamentos tipo/cantidad/días, otros servicios), y coherencia (RVG12 usuarios duplicados, RVG13 medicamentos duplicados). Usa catálogos SISPRO desde `ripsReferenceEntry` para validación de códigos. Retorna `PreflightValidationResult` con `rejections` y `notifications` separados. Reglas comprobadas: RVG01, RVG03, RVG07, RVG12, RVG13, RVC01-RVC07, RVC20-RVC30, T01-T02.
  - **Backend — Router `ripsExports` extendido**: `packages/api/src/routers/rips-exports.ts` ahora incluye `generatePayload` (genera JSON, persiste en `payloadJson`, inserta `ripsExportEncounter` links, actualiza `numUsers`/`totalValue`/`status: generated`) y `validatePayload` (ejecuta preflight, persiste `validationResultJson`, actualiza `status` a `ready` o `locally_invalid`). Schema actualizado con campos nuevos: `operationType`, `organizationTaxId`, `invoiceNumber`, `noteType`, `noteNumber`, `numUsers`, `totalValue`, `cuv`, `sentAt`, `muvResponseJson`.
  - **Base de datos — Tablas transaccionales RIPS**: Migration `0005_rips_transactional.sql` agrega columnas a `rips_export` y nueva tabla `rips_export_encounter` para rastrear qué encuentros fueron incluidos en cada exportación con consecutivos de usuario/servicio. Schema Drizzle actualizado en `clinical.ts` con relaciones.
  - **Frontend — Visor de RIPS estructurado**: `apps/web/src/routes/_authenticated/rips-exports/$exportId.tsx` rediseñado con: (a) tarjeta de información general que muestra estado como badge semántico, operación, NIT obligado, usuarios/valor total; (b) visor estructurado del payload RIPS que renderiza transacción, usuarios con badges de documento/sexo/tipo, y servicios agrupados por tipo (consultas, procedimientos, medicamentos, urgencias, hospitalización, recién nacidos, otros) con tarjetas compactas mostrando prestador, consecutivo, inicio, diagnóstico, valor, CUPS/tecnología; (c) panel de validación preflight con badge de aprobado/rechazado, lista de rechazos en rojo (regla, path, campo, mensaje, valor, restricción esperada) y notificaciones en ámbar; (d) toggle entre visor estructurado y JSON crudo. Acciones de generar/validar en el header del detalle.
  - **Frontend — Listado de exportaciones mejorado**: `apps/web/src/routes/_authenticated/rips-exports/index.tsx` actualizado con: (a) formulario de creación incluye campo `organizationTaxId`; (b) filtros de estado incluyen `generated`, `ready`, `locally_invalid`; (c) badges de estado semánticos para todos los estados; (d) botones de generar (Play) y validar (ShieldCheck) inline en cada fila de la tabla.
  - **Tests**: `packages/api/src/services/rips-generator.test.ts` y `rips-preflight-validator.test.ts` con `bun:test`. Validación: `bun run check-types` en verde, `bun x ultracite check` en verde, tests pasan.
  - **Benchmark**: Script `packages/api/src/benchmarks/rips-benchmark.ts` mide `rips_batch_gen_ms`. Con datos del seed (10 pacientes, 22 encuentros) genera ~10 usuarios y 1.7M COP en ~10ms.

### Cambios recientes (2026-05-26)

- **Skill para generación y validación RIPS-FEV**: Creada `.agents/skills/rips-generation-validation` como guía operativa para agentes basada en `resources/lineamientos-generacion-validacion-rips-factura-electronica-fev-doc-electronicos.pdf` (MinSalud, versión 3.2, mayo de 2025). La skill cubre flujos FEV+RIPS, NC total/parcial, ND, nota de ajuste RIPS, RIPS sin factura, cápita, validación local por capas, reglas RVG/RVC, validaciones XML `AttachedDocument`/`ApplicationResponse`, envío API Docker/cliente-servidor, certificado digital, CUV, recuperación de CUV, servicios para ERP/pagadores y contingencia. Incluye referencias separadas en `references/source-scope-and-flows.md`, `references/generation-requirements.md`, `references/validation-submission-and-cuv.md` y `references/pdf-source-extraction.md` con comandos para extraer/buscar información del PDF mediante `unpdf`.

### Cambios recientes (2026-05-22)

- **Autorrellenado de pacientes desde PDF con IA** (`/patients`): El formulario de creación de paciente ahora incluye una opción para subir un PDF y prellenar campos demográficos antes de guardar. El backend expone `POST /api/patients/extract-from-pdf`, reutiliza la extracción de texto PDF existente con `unpdf` y llama al modelo server-side con salida estructurada (`Output.object`) para extraer tipo/número de documento, nombres, apellidos, fecha de nacimiento, sexo, identidad de género, país, municipio, zona y fecha de fallecimiento cuando existan. El prompt es conservador: prioriza `null` ante datos ambiguos, distingue paciente vs. médicos/acudientes/instituciones, exige evidencia y confianza por campo, normaliza códigos del formulario y resuelve país/municipio contra catálogos RIPS/SISPRO cuando es posible. La UI muestra estado de análisis, campos aplicados, resumen y advertencias; no crea el paciente automáticamente y requiere revisión/guardado manual. Tests agregados para normalización y descarte de valores de baja confianza. Validación: `bun --env-file=apps/server/.env test packages/api/src/services/patient-pdf-autofill.test.ts`, `bun run check-types` y `bun x ultracite check` en verde.
- **Hardening del autofill IA desde PDF**: El schema de salida estructurada del extractor ahora tolera respuestas parciales del modelo (campos omitidos, `summary` nulo, `warnings` como string, confidencias como string/porcentaje y valores numéricos en campos de texto), evitando `AI_NoObjectGeneratedError` cuando la IA devuelve un JSON útil pero no exactamente igual al esquema inicial. Además, el normalizador usa `fieldEvidence` como fallback cuando `fields` viene vacío pero con alta confianza y también parsea directamente el texto extraído del PDF cuando el modelo solo devuelve país u omite campos demográficos. Extrae tipo/número de documento desde frases como `Documento: CC 1050000004`, fechas embebidas, sexo desde `Sexo: Femenino`, y descompone nombres completos como `Sofía Isabel Medina López` en nombres/apellidos. La resolución de país/municipio también usa candidatos derivados de evidencia/texto (`Dirección: Jamundí, Valle del Cauca`) y variantes sin acento para buscar en catálogos SISPRO. Se agregaron tests con fields vacíos + evidencia completa y con el caso reportado donde el modelo solo retornaba país.
- **Búsqueda de municipio desde texto crudo en autofill**: Cuando el modelo no detecta el municipio (porque no conoce el código SISPRO), el servidor ahora busca automáticamente en el texto extraído del PDF contra la tabla completa de municipios colombianos (~1124 registros). Usa coincidencia exacta de palabras: nombres de una palabra se verifican en un Set de tokens del texto; nombres compuestos (ej. "San José del Guaviare") buscan aparición consecutiva. El país se defaultea a Colombia (`170`) cuando no se detecta otro país, evitando que el formulario quede sin país/municipio en documentos colombianos donde el modelo omite estos campos.
- **Fix municipio incorrecto por confusión apellido/ciudad en autofill**: El modelo confundió "Medina" (apellido del paciente Sofía Isabel Medina López) con el municipio MEDINA (25438), ignorando que el texto decía "Dirección: Jamundí, Valle del Cauca". Se refactorizó la resolución de municipio para que el servidor siempre busque directamente en el texto crudo del PDF con prioridad sobre lo que envió el modelo. La búsqueda primero escanea líneas que contienen palabras clave de ubicación (dirección, municipio, ciudad, residencia, domicilio) y luego todo el texto; si encuentra un municipio válido, lo usa y sobreescribe cualquier código que el modelo haya enviado. Esto evita que apellidos como Medina, Cali, o Tota se confundan con municipios reales cuando la dirección real está en otra línea.
- **Higiene de tooling**: `biome.jsonc` ahora excluye cachés `.pi-lens/` generadas por herramientas de análisis para mantener `ultracite check` enfocado en código mantenido. También se ordenaron props en `packages/ui/src/components/sonner.tsx` para cumplir las reglas actuales de Ultracite.

### Cambios recientes (2026-05-21)

- **Tools de UI interactivas en el chat** (`/chat`): El agente puede pausar y mostrar selectores interactivos en lugar de pedir datos por texto.
  - **`pick_date`**: Selector de fecha nativo con valor por defecto. El agente lo usa cuando necesita una fecha específica (inicio de incapacidad, fecha de procedimiento, etc.).
  - **`pick_practitioner`**: Lista de profesionales con búsqueda en tiempo real contra `facilities.listPractitioners`. El agente lo usa cuando necesita un prescriptor o responsable.
  - **`pick_encounter`**: Lista de atenciones del paciente seleccionado. El agente lo usa cuando necesita vincular algo a una atención específica.
  - **Arquitectura**: Refactorizado `chat.ts` de `ToolLoopAgent` + `createAgentUIStreamResponse` a `streamText` + `toUIMessageStreamResponse` con tools mixtas (server tools con `execute` + UI tools sin `execute`). El cliente usa `addToolOutput` + `sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithToolCalls` para reanudar el agente automáticamente tras la selección.
  - **UI**: Cards con fondo `bg-primary/5` y borde `border-primary/30`. Estado completado muestra el valor seleccionado inline. Estado pendiente muestra spinner.
  - **Validación**: `bun run check-types` en verde, `bun x ultracite check` en verde.

### Cambios recientes (2026-05-21)

- **Overhaul del chat médico** (`/chat`): Rediseño completo de la interfaz del asistente clínico.
  - **Tool call cards colapsables**: Reemplazado el JSON crudo de tool calls por cards compactas estilo Claude/ChatGPT. Cada card muestra icono, nombre legible en español y estado animado. Al hacer clic se expande para ver los resultados. Cubre las 30+ herramientas del agente con metadatos en `TOOL_META`.
  - **Categorías de color**: Las cards usan color semántico según categoría: `read` (muted), `search` (sky), `write` (teal), `safety` (amber). Errores en rojo destructivo.
  - **GenericOutput inteligente**: Arrays se renderizan como listas compactas con label/sublabel extraídos automáticamente. Objetos como pares clave-valor con labels en español. Sin JSON crudo visible por defecto.
  - **Layout mejorado**: Área de mensajes centrada con `max-w-3xl`, avatares con `rounded-sm`, header con badge de paciente, footer con disclaimer, Enter para enviar, banner de error con botón de dismiss.
  - **EmptyState mejorado**: Icono primario grande, descripción contextual según si hay paciente seleccionado, quick actions con icono de color primario y estilo card.
  - **Validación**: `bun run check-types` en verde, `bun x ultracite check` en verde.

### Cambios recientes (2026-05-21)

- **Fix redirección errónea a `/login` en 25 rutas autenticadas**: Detectado y corregido un bug donde rutas como `/audit-events`, `/appointments`, `/medication-orders`, `/clinical-documents`, `/incapacity-certificates`, `/service-requests`, `/consents`, `/patients`, `/patients/$patientId`, `/admin/users`, `/attachments`, `/catalogs`, `/catalogs/$tableName`, `/consents/$consentId`, `/facilities/*`, `/ihce-bundles`, `/interconsultations`, `/retention-records`, `/rips-exports`, `/index` y otras redirigían a `/login` aún con sesión válida. Causa raíz: cada child route tenía un `beforeLoad: async () => { const session = await authClient.getSession(); if (!session.data) throw new Error("UNAUTHORIZED"); ... }` redundante (el padre `_authenticated.tsx` ya hace esto correctamente con `throw redirect({ to: "/login" })`) y un `errorComponent: () => { window.location.href = "/login"; return null; }` que disparaba un hard redirect ante CUALQUIER error en la ruta (no solo errores de auth: incluía errores transitorios de query, errores de validación de search params, errores de render, etc.). Se eliminó el bloque redundante de las 25 rutas afectadas. La protección de autenticación queda exclusivamente en el padre `_authenticated.tsx` que usa el `redirect()` correcto de TanStack Router. Ultracite limpió imports `authClient` no usados como efecto secundario. `bun run check-types` en verde, `bun x ultracite check` en verde.

### Cambios recientes (2026-05-21)

- **Remaster de la vista de detalle de paciente** (`/patients/$patientId`): Rediseño con jerarquía visual clara y consolidación de acciones.
  - **Header simplificado**: Las 8 acciones que existían como botones planos ("Nueva atención", "Nueva prescripción", "Nueva orden", "Nueva cita", "Nueva incapacidad", "Nuevo documento", "Nuevo consentimiento" + "Editar") fueron consolidadas en un único botón primario `Crear nuevo` con `DropdownMenu` agrupado en 3 categorías ("Atención clínica", "Órdenes y prescripciones", "Documentación") + un botón secundario `Editar`. El `PageHeader.description` ahora muestra identidad clave (`{tipo doc} {número} · {edad} · {sexo}`).
  - **Tarjeta de información personal con sub-secciones**: La rejilla plana de 11+ campos fue reorganizada en 3 sub-secciones con icono y título destacado: `Identificación` (tipo + número de documento), `Datos personales` (nombre completo, fecha de nacimiento, edad, sexo al nacer, identidad de género), `Ubicación` (país, municipio, zona). Etiquetas de tipo de documento, sexo, identidad de género y zona se traducen vía maps locales (`DOC_TYPE_LABELS`, `SEX_AT_BIRTH_LABELS`, `GENDER_IDENTITY_LABELS`, `ZONE_LABELS`) en lugar de mostrar códigos crudos.
  - **Banner para paciente fallecido**: Si `deceasedAt` está presente, se muestra un banner rojo destacado encima de la información personal con la fecha formateada en español, en lugar de aparecer como una fila más dentro de la tarjeta.
  - **Tabs para secciones grandes**: Las secciones que antes formaban una pila vertical (Contactos, Cobertura, Identificadores, Línea de tiempo, Atenciones, Documentos) se reorganizaron en 4 tabs persistidos en URL (`?tab=`): `Línea de tiempo` (default), `Atenciones`, `Documentos`, `Administrativo` (que agrupa Contactos + Cobertura + Identificadores). El tab activo se valida con un schema Zod (`patientDetailSearchSchema`) con `tab` opcional, evitando romper Links existentes hacia `/patients/$patientId` desde otras rutas.
  - **Ajuste de paddings**: Removido `mx-6` de los Cards internos (Contactos, Cobertura, Identificadores, Encounters, Documents) y de `PatientTimeline`. El padding horizontal ahora lo provee el wrapper de tabs (`<div className="px-6">`), evitando duplicación y dejando que cada componente sea reusable sin asunciones de layout.
  - **Validación**: `bun run check-types` en verde, `bun x ultracite check` en verde.

### Cambios recientes (2026-05-21)

- **Configuración de RustFS como almacenamiento S3 local**: Agregado servicio RustFS al stack de desarrollo.
  - **`docker-compose.yml`**: Nuevo archivo en raíz con servicios `rustfs` (`rustfs/rustfs:latest`, puertos `9000`/`9001`) y `rustfs-init` (`minio/mc:latest`) que crea automáticamente el bucket `wellfit-emr`.
  - **Variables de entorno**: Agregadas `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET` y `S3_REGION` a `apps/server/.env` y validadas en `packages/env/src/server.ts` vía Zod.
  - **Documentación**: Sección "Infraestructura local — RustFS (S3)" añadida a `AGENTS.md` con credenciales, comandos y detalle de variables.
- **`.env.example` y regla de sincronización**: Creado `.env.example` en raíz con todas las variables del proyecto (server + web) y valores descriptivos. Agregada regla explícita en `AGENTS.md`: toda nueva/modificada variable de entorno debe reflejarse en `.env.example`.
- **Fase 1 — Documentos adjuntos de pacientes (backend)**:
  - **Modelo de datos**: Nueva tabla `patient_document` en `packages/db/src/schema/clinical.ts` y migración `packages/db/src/migrations/0004_patient_document.sql` con campos: `patientId`, `originalFileName`, `mimeType`, `sizeBytes`, `storageKey`, `uploadedByUserId`, `status` (`pending`/`processing`/`completed`/`failed`), `summaryText`, `summaryJson`, `extractedText`, `errorMessage`, `createdAt`, `updatedAt`. Índices por paciente, estado y usuario. Relaciones agregadas a `patient` y `user`.
  - **Servicio de almacenamiento**: `packages/api/src/services/storage.ts` implementa `StorageService` con `S3StorageService` usando `@aws-sdk/client-s3`, configurado con variables de entorno existentes (`S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET`, `S3_REGION`) y `forcePathStyle: true` para compatibilidad con RustFS. Expone `upload`, `get`, `head`, `delete`, y constantes de validación de MIME/tamaño (`ALLOWED_PATIENT_DOCUMENT_MIME_TYPES`, `MAX_PATIENT_DOCUMENT_SIZE_BYTES`).
  - **Router oRPC**: `packages/api/src/routers/patient-documents.ts` con procedimientos `create`, `list`, `get`, `delete`. Validación de MIME y tamaño en creación. Eliminación intenta borrar objeto de S3 tras eliminar metadata, con manejo gracioso de errores de storage.
  - **Wiring**: Router `patientDocuments` integrado en `packages/api/src/routers/index.ts`.
  - **Tests**: `packages/api/src/routers/patient-documents.test.ts` con 6 tests (creación, rechazo MIME inválido, rechazo tamaño excesivo, listado paginado, obtención por ID, eliminación con intento de cleanup en storage). Todos pasan. Validación: `bun run check-types` en verde, `bun x ultracite check` en verde para archivos nuevos.
- **Fase 2 — Upload endpoint y AI summary backend**:
  - **Upload endpoint**: `POST /api/patient-documents/upload` en `apps/server/src/patient-documents-upload.ts`, montado en `apps/server/src/index.ts`. Autentica con Better Auth, acepta `patientId` y archivo vía multipart, valida MIME/tamaño con helpers de `storage.ts`, genera clave segura en S3 (`patient-documents/{patientId}/{uuid}/{safeName}`), sube bytes via `StorageService`, persiste metadata en `patient_document` con `status: pending`, y dispara generación de resumen de forma no bloqueante (`queueMicrotask`).
  - **Servicio de AI summary**: `packages/api/src/services/patient-document-summary.ts` implementa `generatePatientDocumentSummary`. Lee objeto de storage, extrae texto de `text/plain` y `application/pdf` (vía `unpdf`) con límites de longitud, genera resumen estructurado con `generateText` + `Output.object` usando el modelo `fireworks` (mismo estilo que el agente médico). El resumen incluye: resumen general, puntos clínicamente relevantes, fechas importantes, advertencias, limitaciones y disclaimer. Guarda estado `failed` con mensaje de limitación para formatos no soportados o extracción fallida. Persiste `summaryText`, `summaryJson`, `extractedText`, `errorMessage` y `pdfTotalPages` cuando aplica.
  - **Procedimientos oRPC**: `generateSummary` agregado a `patientDocumentsRouter`. Actualiza estado a `processing` y lanza el servicio de resumen de forma no bloqueante. Incluye hooks de test para reemplazar el servicio y evitar llamadas a IA en tests.
  - **Tests**: `packages/api/src/services/patient-document-summary.test.ts` con 2 tests (extracción de texto plano + summary mocked, y formato no soportado marcado como failed). `patient-documents.test.ts` extendido con test de `generateSummary` usando mocks de DB y servicio. Todos pasan sin requerir RustFS ni proveedor de IA real.
- **Fase 3 — Integración con chat de IA**:
  - **Contexto del paciente en chat**: `apps/server/src/chat.ts` ahora incluye hasta 10 documentos adjuntos recientes en `buildPatientContext` (nombre, tipo MIME, estado, fecha y si tiene resumen), sin incluir `extractedText` ni resumen completo.
  - **Herramientas del agente**: `packages/api/src/ai/agent.ts` agrega `list_patient_documents`, `get_patient_document_summary` y `get_patient_document_text`. Verifican alcance contra `selectedPatientId`, no acceden a S3, y truncan texto extraído a 4.000 caracteres. Las descripciones enfatizan que los resúmenes no sustituyen el criterio médico.
- **Fase 4 — UI en detalle de paciente y descarga**:
  - **Seccion Documentos adjuntos**: `apps/web/src/routes/_authenticated/patients/$patientId.tsx` incluye `PatientDocumentsSection` con tabla de documentos, formulario de subida via `fetch` multipart, badges de estado (pendiente/procesando/completado/fallido), acciones de descarga/reintentar resumen/eliminar, y panel de resumen IA cuando existe.
  - **Endpoint de descarga**: `GET /api/patient-documents/:documentId/download` en `apps/server/src/patient-documents-download.ts` autentica con Better Auth, lee metadata de DB, obtiene bytes de `StorageService` y responde con `Content-Type`, `Content-Disposition` attachment y `Content-Length`. No expone keys de S3.
- **Hardening extracción PDF en resumen de documentos**: `packages/api/src/services/patient-document-summary.ts` usa `getDocumentProxy(new Uint8Array(bytes))` para seguridad de buffer, detecta texto vacío de PDF como `failed` con mensaje claro, y persiste `pdfTotalPages` en `summaryJson` tanto para resúmenes exitosos como para fallos de extracción. Tests ampliados a 4 casos (texto plano, PDF exitoso, PDF vacío, formato no soportado) sin depender de LLM/RustFS.
- **Corrección extracción PDF con `unpdf` y resumen robusto**: `extractTextFromDocument` ahora normaliza MIME types con parámetros (por ejemplo `application/pdf; charset=binary`), destruye explícitamente el `PDFDocumentProxy` tras `extractText` para evitar fugas de memoria y mantiene mensajes de fallo diferenciados para PDFs sin texto, PDFs con error de extracción y formatos no soportados. El schema de resumen IA acepta `advertencias`/`limitaciones` como texto o lista y normaliza a texto antes de persistir, evitando `No object generated: response did not match schema` cuando el modelo devuelve arrays para documentos no clínicos. Tests ampliados con PDFs mínimos reales generados en memoria y caso de normalización de arrays para validar la integración real con `unpdf` y el output estructurado.

### Cambios recientes (2026-05-12)

- **Iteración 18 — Mejora de prominencia del item activo en sidebar**: Decimoctava ronda de refinamiento visual enfocada en usabilidad de navegación.
  - **Fondo activo**: Aumentada la opacidad del fondo de item activo de `bg-sidebar-primary/10` a `bg-sidebar-primary/15`.
  - **Barra de acento**: Aumentada el ancho de `w-0.5` a `w-1` y añadido `rounded-full` para un indicador más visible y moderno.
  - **Indicador dot**: Aumentado el tamaño de `size-1.5` a `size-2` para mejor legibilidad del estado activo.
- **Iteración 17 — Consistencia de redondeo en sidebar**: Decimoséptima ronda de refinamiento visual enfocada en la navegación.
  - **Items de navegación**: Cambiado `rounded-md` a `rounded-sm` en los links de navegación del sidebar.
  - **Pills de grupo**: Cambiado `rounded-md` a `rounded-sm` en las etiquetas de grupo (PRINCIPAL, CLÍNICO, etc.).
  - **Footer colapsado**: Añadido `rounded-full` al indicador del footer en modo colapsado.
- **Iteración 16 — Consistencia de redondeo en PageHeader**: Decimosexta ronda de refinamiento visual enfocada en micro-consistencia.
  - **PageHeader redondeo unificado**: El contenedor del icono, el botón de retroceso y el badge de atajo de teclado (`⌘K`) en `PageHeader` cambiaron de `rounded-md` a `rounded-sm`, alineándose con el lenguaje de diseño redondeado del resto de la aplicación.
- **Iteración 15 — Refinamiento de login y formularios de autenticación**: Decimoquinta ronda de refinamiento visual enfocada en la página de entrada.
  - **Icono de marca en login**: Los contenedores del icono HeartPulse en la página de login (tanto desktop `size-10` como mobile `size-9`) ahora tienen `rounded-sm` y `shadow-sm`, consistentes con el resto de la aplicación.
  - **Botones de autenticación**: Los botones de submit en `SignInForm` y `SignUpForm` ahora tienen `shadow-sm` para un efecto de elevación sutil.
- **Iteración 14 — Eliminación de badges de desarrollo**: Decimocuarta ronda de refinamiento visual enfocada en pulir la interfaz para producción.
  - **TanStack Router Devtools removido**: El badge de desarrollo de TanStack Router que aparecía en la esquina inferior izquierda de todas las páginas fue completamente eliminado del componente raíz (`__root.tsx`).
  - **React Query Devtools removido**: El botón flotante de React Query Devtools también fue eliminado.
  - **Razón**: Los badges de herramientas de desarrollo son inapropiados para una aplicación médica en producción y restan profesionalismo visual.
- **Iteración 13 — Bordes redondeados en iconos de marca del sidebar**: Decimotercera ronda de refinamiento visual enfocada en consistencia de la navegación.
  - **Icono de marca del sidebar**: Los contenedores del icono de marca (tanto expandido `size-7` como colapsado `size-8`) ahora tienen `rounded-sm` y `shadow-sm`, eliminando las esquinas anguladas que contrastaban con el resto de la interfaz redondeada.
  - **Botón de colapsar sidebar**: Añadido `rounded-sm` al botón de colapsar/expandir para consistencia visual.
- **Iteración 12 — Iconos en tarjetas de estado del sistema**: Duodécima ronda de refinamiento visual enfocada en el dashboard.
  - **Tarjetas de estado del sistema**: Cada una de las 4 tarjetas de estado (API, Base de datos, Autenticación, RIPS) ahora tiene un icono distintivo (`Server`, `Database`, `Shield`, `FileOutput`) en un contenedor coloreado (`size-6 rounded-md`) al lado de la etiqueta. Los colores son semánticos: `emerald` para API, `sky` para base de datos, `amber` para autenticación, `violet` para RIPS.
- **Iteración 11 — Iconos en encabezados de página (completo)**: Undécima ronda de refinamiento visual que aplica el patrón de icono en PageHeader a todas las vistas principales.
  - **Vistas con icono añadido**: Consentimientos (`ShieldCheck`), Prescripciones (`Pill`), Órdenes de servicio (`FlaskConical`), Interconsultas (`MessageSquare`), Tareas regulatorias (`Gavel` en `bg-amber-50`), Solicitudes del paciente (`Copy` en `bg-sky-50`).
  - **Consistencia**: Cada vista principal ahora tiene una identidad visual distintiva con un icono que coincide con el de la sidebar, creando coherencia de navegación entre sidebar y encabezado.
- **Iteración 10 — Iconos en encabezados de página**: Décima ronda de refinamiento visual enfocada en identidad visual de cada vista.
  - **PageHeader con icono**: El componente `PageHeader` ahora acepta props `icon` (componente Lucide) e `iconBgClass`. Cuando se proporciona, renderiza un círculo de fondo coloreado (`size-9 rounded-md shadow-sm`) con el icono centrado a la izquierda del título, creando una identidad visual distintiva por página.
  - **Pacientes**: Icono `Users` con fondo `bg-teal-50 text-teal-600`.
  - **Atenciones**: Icono `ClipboardList` con fondo `bg-teal-50 text-teal-600`.
  - **Documentos clínicos**: Icono `FileText` con fondo `bg-teal-50 text-teal-600`.
- **Iteración 9 — Toolbar unificado en documentos clínicos y fondo en tablas**: Novena ronda de refinamiento visual enfocada en consistencia de páginas de datos y profundidad de tablas.
  - **Toolbar unificado en documentos clínicos**: Los filtros de estado y tipo en `/clinical-documents` ahora viven dentro de una tarjeta toolbar unificada (`rounded-lg border bg-card shadow-sm px-3 py-2.5`), consistente con las páginas de pacientes y atenciones. Los selectores internos usan `bg-background` para jerarquía visual.
  - **Fondo en contenedor de tabla**: El contenedor de `DataTable` ahora tiene `bg-card`, creando una ligera elevación que separa visualmente la tabla del fondo de la página.
- **Iteración 8 — Hover accent en tabla y badges con bordes/colores mejorados**: Octava ronda de refinamiento visual enfocada en micro-interacciones de tabla y consistencia de badges.
  - **DataTable hover accent**: Las filas de tabla ahora tienen `border-l-2 border-transparent` que cambia a `hover:border-l-primary/40` (o muted para filas no clickeables) al pasar el mouse. Esto crea un indicador visual sutil de interacción, consistente con el patrón de la sidebar.
  - **Badges de estado en atenciones**: Añadidos bordes semánticos (`border-amber-300`, `border-teal-300`) y `shadow-sm` a los badges de estado, creando pills más definidos y con mejor presencia visual.
  - **Badges de documentos clínicos**: Transformados de rectángulos con borde a pills redondeados (`rounded-full`) con `shadow-sm` y padding horizontal aumentado (`px-2`), para consistencia con los badges de atenciones.
- **Iteración 7 — Bordes semánticos en stat cards, gradiente en tabla y pills en sidebar**: Séptima ronda de refinamiento visual enfocada en color semántico y jerarquía visual.
  - **Stat cards con bordes semánticos**: Cada tarjeta de estadísticas del dashboard ahora tiene un borde izquierdo (`border-l-4`) cuyo color coincide con su significado semántico: `teal` para pacientes, `sky` para atenciones del mes, `amber` para atenciones activas y `slate` para profesionales. Esto hace que el dashboard sea más escaneable visualmente.
  - **Gradiente en header de tabla**: El header de `DataTable` cambió de `bg-muted/80` plano a `bg-gradient-to-b from-muted/90 to-muted/70`, creando una transición suave que añade profundidad visual.
  - **Pills en sidebar**: Los títulos de grupo de navegación (PRINCIPAL, CLÍNICO, DOCUMENTAL, REGULATORIO) ahora tienen un fondo pill (`rounded-md bg-sidebar-accent/40 px-2 py-0.5`) en lugar de texto plano, mejorando la organización visual de la navegación.
- **Iteración 6 — Toolbars unificadas y efectos hover elevados**: Sexta ronda de refinamiento visual enfocada en la organización de controles de tabla y micro-interacciones.
  - **Toolbar unificada para pacientes**: Todos los controles de tabla (búsqueda, ordenamiento, dirección) ahora se agrupan en un único contenedor `rounded-lg border bg-card shadow-sm px-3 py-2.5`. Los controles internos usan `bg-background` para crear jerarquía visual dentro del toolbar.
  - **Toolbar unificada para atenciones**: Similar al de pacientes, los filtros de estado (segmented control), selector de sede, botón de limpiar y búsqueda ahora viven dentro de una sola tarjeta toolbar unificada. Esto elimina la dispersión visual de controles flotantes.
  - **Efectos hover en dashboard**: Las tarjetas de estadísticas ahora tienen `hover:-translate-y-px hover:shadow-md` con transición suave. Los items de "Accesos rápidos" también tienen efecto hover elevado (`hover:-translate-y-px hover:shadow-md`) para dar feedback táctil al usuario.
- **Iteración 5 — Indicadores de navegación, topbar y skeletons refinados**: Quinta ronda de refinamiento visual enfocada en detalles de navegación, elevación y estados de carga.
  - **Sidebar active indicator mejorado**: Reemplazado el indicador de estado activo cuadrado (`h-1.5 w-1.5`) por un dot redondeado (`rounded-full`). Agregada una barra de acento izquierda (`w-0.5 h-5 bg-sidebar-primary`) que aparece al lado del ícono cuando el ítem está activo, creando una señal de navegación más profesional y legible.
  - **Topbar elevado**: Agregado `shadow-sm` y `backdrop-blur-md` al topbar. El fondo cambió de `bg-card/50` a `bg-card/80` para mayor opacidad y mejor separación visual del contenido. El borde ahora usa `border-border/60`.
  - **Page header mejorado**: Agregado `shadow-sm` y `backdrop-blur-md`. El borde usa `border-border/60` y el fondo es `bg-card/90` para mayor presencia visual.
  - **Skeleton global mejorado**: Reemplazado `rounded-none` por `rounded-sm` y `bg-muted` por `bg-muted/70`, creando skeletons más suaves y consistentes con el resto de la interfaz.
- **Iteración 4 — Esquinas redondeadas en elementos interactivos globales**: Cuarta ronda de refinamiento visual que afecta a todos los botones, inputs y selects de la aplicación.
  - **Button global mejorado**: Reemplazado `rounded-none` por `rounded-sm` en el estilo base de todos los botones. Los tamaños `xs` y `sm` también usan `rounded-sm`. Los botones de icono (`icon-xs`, `icon-sm`, `icon-lg`) usan `rounded-md` para un aspecto más amigable. Esto elimina las esquinas angulares agresivas en todo el sistema.
  - **Input global mejorado**: Reemplazado `rounded-none` por `rounded-sm` en el componente `Input` de `@wellfit-emr/ui`. Todos los campos de texto ahora tienen esquinas suaves coherentes con los botones.
  - **Select global mejorado**: El trigger ahora usa `rounded-sm` en lugar de `rounded-none`. El popup/dropdown usa `rounded-md` y `shadow-lg` (mayor elevación) en lugar de `rounded-none` con `ring-1`, creando un dropdown más moderno y con mejor separación visual.
- **Iteración 3 — Sombras, profundidad y estados vacíos mejorados**: Tercera ronda de refinamiento visual enfocada en elevación, bordes redondeados y estados de carga/vacío.
  - **Componente Card global mejorado**: Reemplazado `ring-1 ring-foreground/10` por `rounded-md border border-border/60 shadow-sm` en `packages/ui/src/components/card.tsx`. Las tarjetas ahora tienen bordes redondeados sutiles, sombra suave y borde semitransparente. En dark mode la sombra se desactiva para mantener coherencia.
  - **List items del dashboard mejorados**: Los iconos de atenciones/pacientes ahora usan contenedores `size-10 rounded-md` con `shadow-sm` en lugar de `size-9` planos. Mayor presencia visual y mejor jerarquía. Padding aumentado a `p-3.5` y bordes redondeados `rounded-lg`.
  - **Empty state rediseñado**: Ahora usa borde punteado (`border-dashed border-border/80`), fondo `bg-card/30`, contenedor de icono `size-14 rounded-xl`, y padding aumentado. Se integra visualmente como una tarjeta vacía en lugar de texto flotante.
  - **Paginación de DataTable mejorada**: El contenedor de paginación ahora usa `rounded-lg border bg-card shadow-sm`. Los botones de navegación tienen hover states `hover:bg-primary/10 hover:text-primary` para feedback visual.
- **Iteración 2 — Controles de acción y filtros profesionalizados**: Segunda ronda de mejoras visuales enfocada en botones de acción, filtros y controles de tabla.
  - **Botones de acción en tablas**: Los iconos de Ver/Editar/Eliminar en `/patients` y `/encounters` ahora usan hover states de color temático: teal para "Ver", ámbar para "Editar", rojo para "Eliminar`. Esto da feedback visual inmediato sobre la acción que cada botón realiza.
  - **CTAs mejorados**: Los botones "Nuevo paciente" y "Nueva atención" ahora usan `gap-1.5 shadow-sm` para darles más presencia visual.
  - **Barras de búsqueda rediseñadas**: Los inputs de búsqueda ahora viven dentro de contenedores `rounded-md border bg-card` que agrupan el icono de lupa, el input sin bordes internos, y el botón de limpiar en una sola unidad visual.
  - **Filtros de estado tipo segmented control**: En `/encounters`, los botones de filtro (Todas, En progreso, Finalizadas, Canceladas) se agrupan en un contenedor `rounded-md border bg-card p-0.5` con estilo de control segmentado: el activo usa `bg-primary text-primary-foreground shadow-sm` y los inactivos son texto atenuado con hover.
  - **Compliance summary mejorado**: Los items del resumen regulatorio ahora usan fondos de color semitransparente (`bg-{color}-50/50`) con bordes temáticos y contenedores de icono cuadrados, creando tarjetas de alerta visualmente distinguibles.
- **Iteración 1 — Rediseño visual profesional de interfaz hospitalaria**: Actualización masiva del tema visual para que la aplicación luzca como un EMR hospitalario profesional.
  - **Paleta de colores médica**: Cambio del tema primario de gris neutro a teal/cyan médico (`oklch(0.52 0.13 180)`), con ajustes en `--sidebar`, `--accent`, `--ring`, `--chart-*` y variantes dark mode. El fondo ahora usa un blanco ligeramente cálido con tinte azulado (`oklch(0.99 0.001 240)`) para reducir fatiga visual.
  - **Sidebar rediseñado**: Nuevo header con icono `HeartPulse` en contenedor de color primario, subtítulo "Sistema Hospitalario", navegación con indicadores de estado activo (punto teal + fondo sutil), anchos ajustados (`w-60` expandido / `w-16` colapsado), padding mejorado, y footer con versión y referencia regulatoria. Los grupos de navegación usan tracking más ancho y separación visual superior.
  - **Topbar refinado**: Fondo `bg-card/50` con `backdrop-blur-sm`, separadores verticales sutiles, y el logo móvil usa `bg-primary` en lugar de `bg-slate-900`.
  - **Dashboard mejorado**: Tarjetas de estadísticas con borde izquierdo primario, iconos en contenedores de color temático (teal, sky, amber, slate), y etiquetas más pequeñas con tracking uppercase. Listados de atenciones/pacientes con iconos de color temático (teal para atenciones, sky para pacientes), bordes redondeados (`rounded-md`), y efectos hover `hover:bg-primary/5 hover:border-primary/20 hover:shadow-sm`. Accesos rápidos con iconos en contenedores `bg-primary/10 text-primary`.
  - **Tablas profesionalizadas**: Headers con texto uppercase tracking-wider, padding aumentado (`px-4 py-3`), cuerpo con divisores sutiles (`divide-y divide-border/60`), zebra striping (`bg-muted/30` en filas impares), y hover states mejorados. Bordes redondeados y sombra sutil en el contenedor de tabla.
  - **Badges de estado rediseñados**: En `/encounters` los badges ahora son pills redondeadas (`rounded-full`) con dot indicator de color y fondo semitransparente temático (teal para "Finalizada", amber para "En progreso").
  - **Login actualizado**: Panel izquierdo cambia de `bg-slate-900` a `bg-teal-900`, con textos en tonos teal más claros. Botón de registro usa el nuevo color primario teal.
  - **Empty state y page header mejorados**: Empty state usa icono en contenedor `bg-primary/10 text-primary`. Page header usa `bg-card/80 backdrop-blur-sm`, título más grande (`text-xl`), breadcrumbs con hover `text-primary`, y separadores visuales.
- **Fix estabilidad en detalle de solicitudes y consentimientos**: Corregido orden de hooks en `/patient-requests/$requestId` y `/consents/$consentId` para evitar la violación de reglas de React Hooks cuando la vista alterna entre estados de carga/error/datos. Los `useEffect` de `document.title` ahora se ejecutan de forma consistente en todos los renders y mantienen cleanup al desmontar.
- **Fix edición de solicitudes de copia** (`/patient-requests`): El formulario de edición ya no reinicia automáticamente `status` ni `deadline` al guardar. En modo edición se preservan los valores existentes de estado/fecha límite, y `patientName` conserva el valor previo si el paciente no está en el subconjunto cargado del selector.
- **Fix actualización de estado en detalle de solicitud** (`/patient-requests/$requestId`): El `Select` de estado ahora actualiza estado local y la mutación se ejecuta únicamente al presionar "Actualizar", evitando llamadas duplicadas y posibles sobrescrituras con valores stale.
- **Hardening UX de eliminación + limpieza de lint**: Reemplazadas confirmaciones bloqueantes `confirm()` por patrón de confirmación en dos pasos con timeout en `/consents/$consentId`, `/patient-requests/$requestId` y `/patient-requests`. Se refactorizó `CommandPalette` para reducir complejidad cognitiva del manejo de teclado, estabilizar dependencias de hooks y mantener navegación por atajos sin regresiones. También se corrigieron detalles de lint/format en `page-header`, `sidebar` y componentes UI relacionados.
- **Limpieza transversal de calidad (repo completo)**: Ejecutada limpieza global con Ultracite (`fix` + `check`) y ajustes manuales de accesibilidad/tipos en rutas críticas (modales de citas/medicamentos/órdenes, formularios de participantes, detail de documentos clínicos, consultas de consentimientos y tipado en router de `medication-orders`). El repo queda con `bun x ultracite check` y `tsc` en verde. Se añadió override en `biome.jsonc` para desactivar `suspicious/noAlert` en rutas frontend, manteniendo el resto de reglas activas.

### Cambios recientes (2026-05-11)

- **Fix título de pestaña en detalle de anexos** (`/attachments/$attachmentId`): Corregido `useEffect` que actualiza `document.title` a `'Anexo: {title}'` cuando los datos del attachment se cargan exitosamente, a `'Anexo no encontrado | WellFit EMR'` cuando hay error, y a `'WellFit EMR'` durante carga. Se restablece `'WellFit EMR'` al desmontar el componente. La versión anterior solo actualizaba el título en el caso de éxito, dejando el título previo en estados intermedios de carga/error. Esto satisface completamente VAL-ATTACH-018.

### Cambios recientes (2026-05-11)

- **Fix detalle de anexos** (`/attachments/$attachmentId`): Reemplazado el hack roto de `listLinks`+`find` por `orpc.attachments.getLink` y `orpc.attachments.getBinaryObject`. La página ahora muestra: título en encabezado, clasificación, entidad vinculada con hipervínculo a la ruta de detalle correspondiente (paciente, atención, profesional, organización, documento clínico), fecha de captura formateada `es-CO`, tipo MIME, tamaño legible, hash SHA-256 en fuente monoespaciada, ubicación de almacenamiento, clase de retención y referencia de clave cifrada. Estados de carga con skeletons. Error "Anexo no encontrado" para IDs inválidos sin crash. Falla en carga de metadatos binarios manejada graciosamente: tarjeta de link aún visible, campos binarios muestran indicador de error. Navegación de regreso al listado sin recarga completa. Agregado `onRowClick` en tabla de anexos para navegar al detalle. Satisface VAL-ATTACH-001 a VAL-ATTACH-018.

### Cambios recientes (2026-05-11)

- **Fix firma de documentos clínicos** (`packages/api/src/routers/clinical-documents.ts`): Corregido `signDocumentProcedure` para actualizar el `status` del documento padre de `'draft'` a `'signed'` tras firmar exitosamente la versión actual. Antes solo actualizaba `clinicalDocumentVersion.signedAt`/`signedByUserId` sin cambiar el estado del documento, lo que causaba que el contador "Firmas pendientes" del dashboard regulatorio nunca decreciera. Se agregó una única sentencia `update(clinicalDocument).set({ status: 'signed' })` después de la actualización de versión, dentro del mismo flujo protegido. Esto satisface VAL-REGTASKS-042 y VAL-REGTASKS-043: al firmar un documento borrador, el métrico de firmas pendientes se actualiza correctamente y la lista de documentos refleja el nuevo estado.

### Cambios recientes (2026-05-11)

- **Fix persistencia de solicitudes del paciente** (`/patient-requests`): Movido el estado de `useState` local del componente a un `PatientRequestsContext` (`apps/web/src/contexts/patient-requests-context.tsx`) envuelto en el layout `_authenticated.tsx`. El contexto provee estado de requests (`requests`), expand/collapse (`expandedId`), creación (`addRequest`) y transiciones de estado (`updateRequestStatus`), con hooks `useCallback` para estabilidad. La página `/patient-requests` consume el contexto mediante `usePatientRequests()`. Esto corrige VAL-PATREQ-024: las solicitudes ahora sobreviven a la navegación intra-sesión (por ejemplo, ir a `/patients` y volver) y solo se pierden al recargar la página, como estaba originalmente diseñado. Se preserva toda la funcionalidad existente: formulario de creación, validación Zod, transiciones de estado, cálculo de fecha límite, orden descendente y disclaimer de sesión.

### Cambios recientes (2026-05-11)

- **Nueva vista: Solicitudes del paciente** (`/patient-requests`): Workflow de demostración en memoria para solicitudes de copia de historia clínica. Incluye: selección de paciente mediante `SearchSelect` con búsqueda debounced contra `patients.list`; formulario con alcance (Completa/Parcial/Resumen), canal de entrega (Físico/Correo electrónico/Portal del paciente), solicitante, base legal (Ley 23 de 1981, Ley 1581 de 2012, Resolución 1995 de 1999, etc.) y notas opcionales; validación con `@tanstack/react-form` + Zod en español; fecha límite auto-calculada como fecha de creación + 5 días calendario; ciclo de estados (Recibida → En preparación → Entregada, con Vencida computada reactivamente cuando la fecha límite pasa la fecha actual); tabla/listado con columnas (Paciente, Alcance, Canal, Fecha límite, Estado, Solicitante, Base legal); orden por timestamp descendente (más reciente primero); fila expandible con detalle completo; persistencia en memoria durante la sesión con disclaimer visible en español que explica que los datos se perderán al recargar la página. Agregado item "Solicitudes del paciente" al sidebar bajo grupo Regulatorio.

### Cambios recientes (2026-05-11)

- **Actualización de navegación y dashboard**: Agregados títulos de topbar para `/regulatory-tasks` ("Tareas regulatorias") y `/patient-requests` ("Solicitudes del paciente"). Dashboard (`/`) actualizado con: (a) dos nuevos accesos rápidos — "Tareas regulatorias" y "Solicitudes del paciente" — en la sección de accesos rápidos; (b) bloque de resumen de cumplimiento regulatorio (`ComplianceSummaryBlock`) que consulta `clinicalDocuments.list`, `ripsExports.list`, `ihceBundles.list`, `interconsultations.list` y `serviceRequests.list`, mostrando conteos reales de pendientes con skeletons de carga, estado vacío y enlaces al panel regulatorio. Layout del dashboard ajustado a grid de 3 columnas en desktop (accesos rápidos, cumplimiento, estado del sistema). Los iconos de sidebar colapsado y estados activos ya funcionan para ambas rutas nuevas.
- **Nueva vista: Tareas regulatorias** (`/regulatory-tasks`): Dashboard operativo de cumplimiento con metric strips (firmas pendientes, RIPS, IHCE/RDA, interconsultas, órdenes), alertas de cumplimiento con lógica SLA, secciones con datos reales de backend, esqueletos de carga, estados vacíos y manejo de errores con reintentos. Layout responsive (1/2/3 columnas). Agregado item "Tareas regulatorias" al sidebar bajo Regulatorio. Pequeños cambios backend: filtros opcionales `status` en `clinicalDocuments.list` y `serviceRequests.list`.
- **Pre-existentes detectados**: errores de tipo en `encounters/$encounterId.tsx` y `patients/$patientId.tsx` (imports faltantes), no relacionados con este avance.

### Cambios recientes (2026-05-11)

- **Nueva vista: Solicitudes del paciente** (`/patient-requests`): Workflow de demostración en memoria para solicitudes de copia de historia clínica. Incluye: selección de paciente mediante `SearchSelect` con búsqueda debounced contra `patients.list`; formulario con alcance (Completa/Parcial/Resumen), canal de entrega (Físico/Correo electrónico/Portal del paciente), solicitante, base legal (Ley 23 de 1981, Ley 1581 de 2012, Resolución 1995 de 1999, etc.) y notas opcionales; validación con `@tanstack/react-form` + Zod en español; fecha límite auto-calculada como fecha de creación + 5 días calendario; ciclo de estados (Recibida → En preparación → Entregada, con Vencida computada reactivamente cuando la fecha límite pasa la fecha actual); tabla/listado con columnas (Paciente, Alcance, Canal, Fecha límite, Estado, Solicitante, Base legal); orden por timestamp descendente (más reciente primero); fila expandible con detalle completo; persistencia en memoria durante la sesión con disclaimer visible en español que explica que los datos se perderán al recargar la página. Agregado item "Solicitudes del paciente" al sidebar bajo grupo Regulatorio.

## Cambios recientes (2026-05-11)

- **Línea de tiempo clínica en detalle de paciente** (`/patients/$patientId`): Nuevo componente `PatientTimeline` (`apps/web/src/components/patient-timeline.tsx`) integrado debajo de la información del paciente y encima del historial de atenciones. Consulta en paralelo 8 fuentes de datos filtradas por `patientId`: `encounters.list`, `clinicalDocuments.list`, `medicationOrders.list`, `serviceRequests.list`, `interconsultations.list` (filtrado client-side por `encounterId`), `incapacityCertificates.list`, `consents.listConsents` y `consents.listDataDisclosures`. Fusiona y ordena todos los items por fecha descendente. Cada item muestra: icono distintivo de `lucide-react`, color de fondo único, etiqueta de tipo en español, badge de estado traducido, fecha formateada `es-CO`, resumen legible y enlace navegable a su ruta de detalle correspondiente. Soporta skeleton de carga con 6 filas, estado vacío con mensaje descriptivo, y tolerancia a fallos parciales con indicador discreto de error y botón de reintento. Layout denso (~60–80 px por fila), scroll interno si hay más de ~20 items. Preserva completamente el formulario de edición de paciente y la tabla de atenciones existentes.

### Cambios recientes (2026-05-11)

- **Mejoras en documentos clínicos** (`/clinical-documents` y `/clinical-documents/$documentId`):
  - **Listado**: IDs de paciente/atención ahora truncados y mostrados en texto atenuado (`text-muted-foreground`) en lugar de ocupar columnas dominantes. Etiquetas de tipo en español (`evolucion_medica` → "Evolución médica", etc.). Badges de estado en español (`Borrador` / `Firmado`) con colores amber/emerald. Agregados filtros de estado (`Todos`, `Borrador`, `Firmado`) y tipo de documento en la parte superior de la tabla; los filtros actualizan los resultados sin recarga completa y incluyen botón "Limpiar filtros". Paginación total refleja el conteo filtrado.
  - **Detalle**: La tarjeta de información del documento ahora muestra el tipo en español, estado como badge, IDs truncados y la fecha de creación. La tarjeta de cumplimiento/versión actual muestra explícitamente: estado (`Borrador`/`Firmado`), número de versión, autor (practitioner ID), hash SHA-256 en fuente monoespaciada, fecha de firma (o "Pendiente de firma"), y motivo de corrección cuando aplica.
  - **Secciones**: Los payloads JSON de secciones con claves conocidas (`reasonForVisit`, `subjective`, `objective`, `assessment`, `plan`, `diagnoses`) se renderizan como bloques legibles con etiquetas en español ("Motivo de consulta", "Diagnósticos" con lista con viñetas, etc.) en lugar de solo JSON crudo. Se conserva un botón "Ver JSON" / "Ocultar JSON" por sección para acceder al JSON formateado original. Estados de carga (skeletons) y vacío manejados correctamente. Back navigation al listado preservada. El flujo de creación y firma de documentos se mantiene intacto. Test backend agregado para verificar filtro `status` en `clinicalDocuments.list`.

## Cambios recientes (2026-05-07)

- **Refactor flujo clínico central**: Los 4 tabs de `$encounterId` (diagnósticos, alergias, observaciones, procedimientos) fueron extraídos a componentes independientes en `encounters/-components/` y migrados de `useState` a `@tanstack/react-form` + Zod, con validación declarativa y manejo de errores consistente.
- **Tab "Evolución" (SOAP)**: Nuevo tab en `$encounterId` con editor estructurado por secciones (Subjetivo/Objetivo/Análisis/Plan) que crea automáticamente un `clinical_document` de tipo `evolucion_medica` vinculado a la atención, con secciones versionadas y texto renderizado.
- **Persistencia de tabs en URL**: Los tabs de `$encounterId` ahora se persisten mediante `?tab=diagnoses` (TanStack Router `validateSearch` + `useNavigate`), evitando que se pierdan al refrescar la página.
- **Info cards enriquecidas**: Las cards de información de la atención ahora resuelven IDs de sede y unidad de servicio a nombres legibles mediante queries a `facilities.getSite` y `facilities.getServiceUnit`.
- **Migración formulario de atenciones**: `encounters/index.tsx` migrado de `useState` a `@tanstack/react-form` + Zod para la creación de atenciones, con validación en tiempo real y manejo de errores declarativo.
- **CTA "Nueva atención" en paciente**: El detalle de paciente (`$patientId`) ahora incluye un botón de acceso rápido para crear una nueva atención.

### Cambios recientes (2026-04-30)

- **DELETE endpoints**: Agregados a `patients`, `encounters`, `clinicalRecords` (diagnosis/allergy/observation/procedure), `clinicalDocuments`, `medicationOrders`, `medicationAdministrations`, `serviceRequests`, `diagnosticReports`, `interconsultations`, `incapacityCertificates`, `attachments` (binary/link), `facilities` (org/site/unit/practitioner), `ripsExports`, `ihceBundles`, `consents` (consent/dataDisclosure).
- **GET endpoints**: Agregados a `medicationOrders`, `serviceRequests`, `interconsultations`, `incapacityCertificates`, `attachments` (binary/link), `ripsExports`, `ihceBundles`, `facilities` (org/site/unit/practitioner).
- **onDelete cascade**: Agregado a FKs del schema DB para permitir eliminación en cascada de registros clínicos vinculados a pacientes/atenciones.
- **Frontend fixes**: `refetch()` reemplazado por `invalidateQueries()` en `encounters/index.tsx` y `encounters/$encounterId.tsx`. Scroll infinito buggeado corregido en chat con detección de posición del usuario. Validación de tipo objeto agregada a campos JSON libres en clinical-documents e ihce-bundles. `aria-label` agregado al input de chat.
- **Rutas de detalle**: Creadas 11 rutas de detalle: `/appointments/$appointmentId`, `/medication-orders/$orderId`, `/service-requests/$requestId`, `/interconsultations/$interconsultationId`, `/incapacity-certificates/$certificateId`, `/attachments/$attachmentId`, `/ihce-bundles/$bundleId`, `/rips-exports/$exportId`, `/facilities/sites/$siteId`, `/facilities/service-units/$unitId`, `/facilities/practitioners/$practitionerId`.
- **Vistas faltantes**: Agregado tab de "Autorizaciones de divulgación" en `/consents` con CRUD completo. Agregado indicador y modal de reportes diagnósticos en `/service-requests`.
- **Migración de formularios**: Todos los formularios de creación migrados de `useState` a `@tanstack/react-form` + Zod: `appointments`, `patients`, `encounters`, `medication-orders`, `service-requests`, `consents`, `interconsultations`, `incapacity-certificates`, `clinical-documents`, `ihce-bundles`.

### Vistas frontend implementadas

- `/` — Dashboard
- `/patients` — Listado, búsqueda, registro
- `/patients/$patientId` — Detalle, edición, historial de atenciones
- `/encounters` — Listado, filtros, nueva atención
- `/encounters/$encounterId` — Detalle con tabs: diagnósticos, alergias, observaciones, procedimientos, evolución (SOAP). Todos los tabs usan `@tanstack/react-form` + Zod. Los tabs se persisten en URL (`?tab=`). Las info cards resuelven nombres de sede/unidad en tiempo real.
- `/clinical-documents` — Listado y creación de documentos clínicos
- `/clinical-documents/$documentId` — Detalle con versión actual y secciones
- `/consents` — Consentimientos informados y autorizaciones de divulgación de datos
- `/medication-orders` — Prescripciones y administraciones
- `/service-requests` — Órdenes de servicio y resultados
- `/interconsultations` — Interconsultas y remisiones
- `/interconsultations/$interconsultationId` — Detalle de interconsulta
- `/incapacity-certificates` — Certificados de incapacidad
- `/incapacity-certificates/$certificateId` — Detalle de certificado
- `/attachments` — Anexos y enlaces documentales
- `/attachments/$attachmentId` — Detalle de anexo
- `/audit-events` — Bitácora de auditoría y acceso
- `/rips-exports` — Panel regulatorio RIPS
- `/rips-exports/$exportId` — Detalle de exportación RIPS
- `/regulatory-tasks` — Dashboard de tareas regulatorias con métricas, alertas SLA y listados operativos
- `/ihce-bundles` — Bundles IHCE/RDA para interoperabilidad
- `/ihce-bundles/$bundleId` — Detalle de bundle IHCE
- `/facilities/organizations`, `/sites`, `/service-units`, `/practitioners`
- `/facilities/sites/$siteId` — Detalle de sede
- `/facilities/service-units/$unitId` — Detalle de unidad de servicio
- `/facilities/practitioners/$practitionerId` — Detalle de profesional
- `/admin/users` — Gestión de usuarios (maneja error 403/500 sin permisos)
- `/catalogs`, `/catalogs/$tableName` — Catálogos RIPS
- `/chat` — Asistente médico con streaming, selección/búsqueda de paciente, panel de contexto clínico, acciones rápidas, render Markdown con Streamdown, visualización de tool calls y creación de prescripciones mediante herramientas server-side.
- La pantalla `/chat` incluye acción de nuevo chat en el encabezado para detener cualquier stream activo y limpiar el historial local sin cambiar el paciente seleccionado. El transporte de AI SDK se mantiene estable y usa `prepareSendMessagesRequest` con un `ref` del paciente seleccionado para enviar siempre el `selectedPatientId` vigente, evitando que el chat conserve el valor inicial `null`.

### Vistas frontend PENDIENTES

- Portal del paciente (solicitudes de copia) — parcialmente implementado como demo frontend-only en `/patient-requests`

### Backend PENDIENTE (post-auditoría 2026-04-30)

- **CRÍTICO**: API FHIR R4 para interoperabilidad (Res. 866 de 2021)
- **CRÍTICO**: Validación de interacciones medicamentosas (tabla local ATC o integración)
- **ALTO**: Middleware de auth con roles/permisos (proteger admin, verificar banned)
- **ALTO**: Firma digital en documentos clínicos (certificado + timestamp)
- **ALTO**: Generador de bundles FHIR-compliant para IHCE/RDA
- **ALTO**: Middleware de auditoría automática de lecturas de datos sensibles
- **MEDIO**: Estandarizar timestamps (`createdAt`/`updatedAt`) en tablas clínicas sin ellos
- **MEDIO**: Tablas RBAC clínico (`clinicalRole`, `permission`, `userClinicalRole`, `rolePermission`) sin routers
- **MEDIO**: Configurar modelo de IA por variable de entorno (actualmente hardcodeado)
- **BAJO**: Eliminar código muerto (`header.tsx`)
- **BAJO**: Mejorar accesibilidad (ARIA) en `DataTable`, `Sidebar`, `Loader`

## Seed y Test Infrastructure

### Archivos

- `packages/api/src/seed.ts` — Script de seed completo que usa los routers oRPC reales (no inserts directos a DB). Sirve dual propósito: poblar datos realistas y actuar como suite de integración.
- `packages/api/src/test-utils.ts` — Utilidades compartidas para tests: `ensureSeedUserExists`, `createSeedContext`, `createTestContext`.

### Características del seed

- **Sincronización RIPS obligatoria**: Antes de crear cualquier dato, ejecuta `ripsReference.syncAll()` para poblar catálogos SISPRO desde la API del estado. **Ningún código RIPS está hardcodeado**; todos se resuelven dinámicamente contra la base de datos post-sync.
- **Narrativas coherentes**: 10 pacientes con historias médicas realistas y evolutivas (diabetes, asma, prenatal, EPOC, pediatría, ortopedia, salud mental, cardiología, dermatología, gastroenterología).
- **Datos completos por paciente**: múltiples appointments, encounters, diagnósticos CIE10, observaciones (signos vitales), procedimientos CUPS, prescripciones médicas, administraciones, documentos clínicos, consentimientos, autorizaciones de divulgación, órdenes/resultados diagnósticos, interconsultas, incapacidades, anexos, bundles IHCE/RDA, contactos, identificadores y coberturas.
- **Infraestructura base**: crea organización, dos sedes, unidades de consulta externa/urgencias/imagenología/laboratorio, 20 profesionales de salud con roles/sedes y especialidades variadas, distribuye las atenciones entre profesionales, vincula el seed user con profesional principal y crea pagadores reales resueltos desde `CodigoEAPByNit`.
- **Uso de RPC real**: las entidades con router pasan por `createRouterClient(appRouter, { context })` con DB real y sesión de seed user; las tablas administrativas sin router público (contactos, cobertura, pagadores, roles/vínculos) se crean por Drizzle manteniendo FKs y códigos de catálogos sincronizados.
- **Cobertura regulatoria ampliada**: crea exports RIPS por pagador con payload/resumen de validación, bundles IHCE/RDA por atención, consentimientos y autorizaciones por paciente, documentos firmados/borradores, anexos documentales con hash SHA-256 y resultados diagnósticos coherentes con la historia clínica.

### Comandos

```bash
# Sincronizar catálogo RBAC (permission, clinical_role, role_permission)
bun run sync-rbac

# Ejecutar seed (primera vez o con DB limpia; incluye sync RBAC al inicio)
bun run seed

# Sobrescribir datos existentes del seed
bun run seed -- --clean

# Verificar tipos del seed
bun x tsc --noEmit -p packages/api/tsconfig.json
```

> **Nota:** El script `seed` carga automáticamente las variables de entorno desde `apps/server/.env` mediante `--env-file`. Asegúrate de que ese archivo exista y contenga `DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` y `CORS_ORIGIN`.

> **Importante:** El seed debe ejecutarse desde el directorio `packages/api` para que el `DATABASE_URL` relativo (`file:../../local.db`) se resuelva correctamente. El comando en `package.json` ya maneja esto con `cd packages/api`.

> **Base de datos:** Asegúrate de que el servidor no esté usando exclusivamente la base de datos SQLite cuando ejecutes el seed, ya que puede causar conflictos de escritura. Si el seed falla con "Failed query", detén el servidor (`Ctrl+C` en la terminal de `dev:server`) y vuelve a ejecutar.

> **Idempotencia:** El seed detecta automáticamente si ya existe datos de un seed anterior (por `reps_code` de la organización). Si detecta datos existentes, muestra un error amigable y sugiere usar `--clean`. El flag `--clean` elimina todos los datos previos del seed antes de poblar la base de datos nuevamente.

### Test patterns establecidos

- **Unit tests** (existentes): usan `createRouterClient` con DB mocked (sin DB real).
- **Integration/seed tests** (nuevo): usan `createRouterClient` con DB real y `createSeedContext`.
- El seed user se crea/verifica en la tabla `user` de Better Auth para satisfacer FKs y el middleware de autenticación.

---

# Ultracite Code Standards

This project uses **Ultracite**, a zero-config preset that enforces strict code quality standards through automated formatting and linting.

El `biome.jsonc` del repo excluye `.agents/` (skills locales externas al producto), cualquier `.pi-lens/` (caché generada por herramientas de análisis) y `apps/web/src/routeTree.gen.ts` (archivo generado por TanStack Router) para que `bun x ultracite check` reporte únicamente código mantenido del proyecto. También conserva overrides específicos para convenciones propias: rutas file-based dinámicas con `$param.tsx`, componentes de rutas existentes y el barrel público intencional de `packages/api/src/index.ts`.

## Quick Reference

- **Format code**: `bun x ultracite fix`
- **Check for issues**: `bun x ultracite check`
- **Diagnose setup**: `bun x ultracite doctor`

Biome (the underlying engine) provides robust linting and formatting. Most issues are automatically fixable.

---

## Core Principles

Write code that is **accessible, performant, type-safe, and maintainable**. Focus on clarity and explicit intent over brevity.

### Type Safety & Explicitness

- Use explicit types for function parameters and return values when they enhance clarity
- Prefer `unknown` over `any` when the type is genuinely unknown
- Use const assertions (`as const`) for immutable values and literal types
- Leverage TypeScript's type narrowing instead of type assertions
- Use meaningful variable names instead of magic numbers - extract constants with descriptive names

### Modern JavaScript/TypeScript

- Use arrow functions for callbacks and short functions
- Prefer `for...of` loops over `.forEach()` and indexed `for` loops
- Use optional chaining (`?.`) and nullish coalescing (`??`) for safer property access
- Prefer template literals over string concatenation
- Use destructuring for object and array assignments
- Use `const` by default, `let` only when reassignment is needed, never `var`

### Async & Promises

- Always `await` promises in async functions - don't forget to use the return value
- Use `async/await` syntax instead of promise chains for better readability
- Handle errors appropriately in async code with try-catch blocks
- Don't use async functions as Promise executors

### React & JSX

- Use function components over class components
- Call hooks at the top level only, never conditionally
- Specify all dependencies in hook dependency arrays correctly
- Use the `key` prop for elements in iterables (prefer unique IDs over array indices)
- Nest children between opening and closing tags instead of passing as props
- Don't define components inside other components
- Use semantic HTML and ARIA attributes for accessibility:
  - Provide meaningful alt text for images
  - Use proper heading hierarchy
  - Add labels for form inputs
  - Include keyboard event handlers alongside mouse events
  - Use semantic elements (`<button>`, `<nav>`, etc.) instead of divs with roles

### Error Handling & Debugging

- Remove `console.log`, `debugger`, and `alert` statements from production code
- Throw `Error` objects with descriptive messages, not strings or other values
- Use `try-catch` blocks meaningfully - don't catch errors just to rethrow them
- Prefer early returns over nested conditionals for error cases

### Code Organization

- Keep functions focused and under reasonable cognitive complexity limits
- Extract complex conditions into well-named boolean variables
- Use early returns to reduce nesting
- Prefer simple conditionals over nested ternary operators
- Group related code together and separate concerns

### Security

- Add `rel="noopener"` when using `target="_blank"` on links
- Avoid `dangerouslySetInnerHTML` unless absolutely necessary
- Don't use `eval()` or assign directly to `document.cookie`
- Validate and sanitize user input

### Performance

- Avoid spread syntax in accumulators within loops
- Use top-level regex literals instead of creating them in loops
- Prefer specific imports over namespace imports
- Avoid barrel files (index files that re-export everything)
- Use proper image components (e.g., Next.js `<Image>`) over `<img>` tags

### Framework-Specific Guidance

**Next.js:**

- Use Next.js `<Image>` component for images
- Use `next/head` or App Router metadata API for head elements
- Use Server Components for async data fetching instead of async Client Components

**React 19+:**

- Use ref as a prop instead of `React.forwardRef`

**Solid/Svelte/Vue/Qwik:**

- Use `class` and `for` attributes (not `className` or `htmlFor`)

---

## Testing

- Write assertions inside `it()` or `test()` blocks
- Avoid done callbacks in async tests - use async/await instead
- Don't use `.only` or `.skip` in committed code
- Keep test suites reasonably flat - avoid excessive `describe` nesting

## When Biome Can't Help

Biome's linter will catch most issues automatically. Focus your attention on:

1. **Business logic correctness** - Biome can't validate your algorithms
2. **Meaningful naming** - Use descriptive names for functions, variables, and types
3. **Architecture decisions** - Component structure, data flow, and API design
4. **Edge cases** - Handle boundary conditions and error states
5. **User experience** - Accessibility, performance, and usability considerations
6. **Documentation** - Add comments for complex logic, but prefer self-documenting code

---

Most formatting and common issues are automatically fixed by Biome. Run `bun x ultracite fix` before committing to ensure compliance.

---

## Issue #3 — Integridad clínica: historia, firma, versionado, retención y no repudio

Rama: `codex/issue-3-clinical-integrity` | Base: `codex/issue-2-healthcare-security`

| Phase | Estado | Descripción |
| ------- | -------- | ------------- |
| 1 | ✅ | Política documental (`clinical-document-policy.ts`) con estados `draft/signed/corrected/voided/archived` y reglas de transición |
| 2 | ✅ | Firma con no repudio: `signedIpHash`, `signedUserAgent`, `signatureHashSha256`, `signatureMetadataJson` en `clinical_document_version`; `verifyClinicalDocumentSignature` helper |
| 3 | ✅ | Correcciones inmutables: `requireCorrectable`, cadena `supersedesVersionId`, versión anterior `isCurrent=false` |
| 4 | ✅ | Anulación vs eliminación: `voidDocumentProcedure` con `voidedAt`/`voidedByUserId`/`voidReason`; `delete` en transacción con cascada de versiones y secciones |
| 5 | ✅ | Índice electrónico del expediente (`clinical-record-index.ts`) con 12+ fuentes de datos cronológicas; `inArray` filtros para evitar fugas de PHI; anexos por paciente, encuentro, documento, orden |
| 6 | ✅ | Solicitudes de copia: `patientCopyRequest` extendido con `preparedAt`, `deliveredAt`, `deliveredByUserId`, `exportHashSha256`, `exportStorageKey`, `deliveryEvidenceJson` |
| 7 | ✅ | Clases de retención y legal hold: `retention.ts` con 9 clases; `legal_hold` tabla; `placeLegalHold` crea/actualiza `retentionRecord`; `liftLegalHold` recalcula flag; `deleteRetentionRecord` bloqueado con hold activo |
| 8 | ✅ | Cadena de auditoría inmutable: `recordAuditEvent` integra `buildAuditChainEntry`; `sequenceNumber`, `previousHashSha256`, `chainHashSha256` en cada evento; `verifyAuditChain` |
| 9 | ✅ | UI: Badges de estado `corrected`/`voided`/`archived`, filtros ampliados, banner de anulación, acciones condicionales por estado |
| 10 | ✅ | Documentación: matriz de integridad en AGENTS.md, gobernanza de retención |

### Validación Issue #3

- `cd packages/db && bun run db:generate` ✅ (baseline `0000_neat_terrax.sql`; sin migración adicional pendiente)
- `DATABASE_URL=file:$TMP_DB cd packages/db && bun run db:migrate` ✅ en DB temporal limpia
- SQL directo del baseline contra SQLite + `PRAGMA integrity_check` ✅ (`ok`, 51 tablas)
- `bun run check-types` ✅
- `bun x ultracite check` ✅
- `cd packages/api && bun --env-file=../../apps/server/.env test src/security/ src/routers/ src/services/ src/ai/ src/clinical-document-policy.test.ts` ✅ 336 pass, 0 fail (42 archivos, sin logs `[audit] failed`)

### Resumen de cambios Issue #3

**Backend:**

- `packages/api/src/clinical-document-policy.ts` — Política documental con estados, transiciones y validaciones
- `packages/api/src/routers/clinical-documents.ts` — Firma con no repudio (IP, UA, hash), correcciones inmutables, anulación, eliminación física controlada, listado de versiones
- `packages/api/src/services/clinical-record-index.ts` — Índice electrónico del expediente con 12+ fuentes de datos
- `packages/api/src/services/retention.ts` — Clases de retención (9 clases) y cálculo de fechas de disposición
- `packages/api/src/routers/retention-records.ts` — Legal hold: `placeLegalHold`/`liftLegalHold` transaccional, `listLegalHolds`/`listActiveLegalHolds` con `requireEntityListScope`, `updateRetentionRecord` con `retentionClass` validado y `disposalEligibilityDate` recalculado server-side
- `packages/api/src/security/audit.ts` — Cadena de auditoría inmutable: `getLastAuditChainHash` ordena por `sequenceNumber DESC`, índice único `sequence_number` en schema
- `packages/api/src/routers/patients.ts` — Endpoint `getClinicalRecordIndex` para índice de paciente

**Base de datos:**

- Baseline regenerado `packages/db/src/migrations/0000_neat_terrax.sql` desde el schema actual; reemplaza el historial incremental previo para evitar migraciones SQLite inválidas.
- Incluye firma de versión, campos de solicitudes de copia, tabla `legal_hold`, nulabilidad de `retention_record.disposal_eligibility_date`, cadena de auditoría en `audit_event` y campos de anulación en `clinical_document`.

**Frontend:**

- `apps/web/src/routes/_authenticated/clinical-documents/index.tsx` — Badges de estado completos (draft/signed/corrected/voided/archived), filtros ampliados
- `apps/web/src/routes/_authenticated/clinical-documents/$documentId.tsx` — Badges, acciones condicionales por estado (firmar, corregir, anulación), información de versión
- `apps/web/src/routes/_authenticated/retention-records/` — Adaptación a `disposalEligibilityDate` nullable

**Tests:**

- `clinical-document-policy.test.ts` (12 tests)
- `clinical-record-index.test.ts` (10 tests)
- `retention.test.ts` (15 tests)
- `retention-records.test.ts` (5 tests: scope listado, place transaccional, lift transaccional, delete bloqueado)
- Suite ampliada de seguridad, routers, servicios e IA: 336 pass, 0 fail
