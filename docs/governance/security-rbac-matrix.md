# Matriz RBAC clínica — IBT HIS Platform (Issue #2)

| Campo | Valor |
|-------|--------|
| Fuente técnica | `packages/api/src/security/permissions.ts` |
| Autorización | `packages/api/src/security/authorize.ts` |
| Procedimientos oRPC | `packages/api/src/security/procedures.ts` |
| Endpoints Hono | `apps/server/src/security/hono-security.ts` |
| Auditoría | `packages/api/src/security/audit.ts` |
| MFA | `packages/api/src/security/mfa-policy.ts` |
| Rama | `codex/issue-2-healthcare-security` |
| Estado Issue #2 | Fases 1–10 implementadas; Fase 11 documentación |

## Resumen de enforcement

| Capa | Estado | Notas |
|------|--------|-------|
| Matriz estática + helpers | **Implementado** | `PERMISSIONS`, `ROLE_PERMISSION_MATRIX`, `ALL_PERMISSIONS` |
| Contexto de actor por request | **Implementado** | Roles vigentes, permisos ∩ roles, sedes, IP hasheada, canal |
| Librería `authorize` | **Implementado** | Deny-by-default; `NOT_FOUND` ante IDs inexistentes |
| oRPC P0 (PHI / admin / RIPS / IHCE) | **Implementado** | 13 routers con `permissionProcedure` / scoped |
| oRPC no-P0 | **Solo sesión** | `protectedProcedure` — ver lista más abajo |
| Hono PHI (chat, upload, download, PDF) | **Implementado** | Misma librería + auditoría |
| Auditoría automática | **Implementado** | Denegaciones + éxitos PHI/privilegiados |
| MFA en acciones privilegiadas | **Implementado** | RIPS export, impersonación, IHCE condicional |
| UI (nav, rutas, acciones) | **Implementado** | Ocultación; no sustituye servidor |
| Seed DB desde matriz | **Implementado** | `bun run sync-rbac`; también al inicio de `bun run seed` |
| Padrones oficiales peruanos | **Implementado** | `bun run sync-peru-catalogs` desde ficheros versionados; el router es de **solo lectura** |
| Alcance paciente por sede/org | **Implementado** | `requirePatientAccess` + `patients.list` vía `patient-horizontal-scope.ts` (encuentro/cita → sede/org); `organization-wide` queda limitado a `actor.organizationId`; `patient_portal` denegado sin titular |

### Routers oRPC con enforcement Issue #2 (P0)

`patients`, `encounters`, `clinical-records`, `clinical-documents`, `attachments`, `patient-documents`, `admin`, `audit-events`, `ihce-bundles`, `service-requests`, `medication-orders`, `medication-dispenses`, `consents`, `security` (`getMyAccess`).

### Routers oRPC aún en `protectedProcedure` (solo autenticación)

`facilities`, `payers`, `practitioner-roles`, `peru-reference`.

### Routers no-P0 con RBAC (PR #19 punto 2)

| Router | Permisos | Alcance listados |
|--------|----------|------------------|
| `patient-identifiers`, `patient-contacts`, `coverage`, `patient-copy-requests` | `patients.read` / `patients.write` | `patientId` obligatorio (middleware + schema) |
| `appointments` | `patients.read` / `patients.write` | `patientId` o `siteId` (`requireSiteOrPatientListScope`) |
| `billing-items` | `billing.read` / `billing.write` | `encounterId` obligatorio |
| `encounter-participants` | `encounters.read` / `encounters.write` | `encounterId` obligatorio |
| `incapacity-certificates` | `clinical_records.read` / `clinical_records.write` | `patientId` o `encounterId` |
| `interconsultations` | `clinical_records.read` / `clinical_records.write` | `encounterId` obligatorio |
| `retention-records` | `audit.read` / `audit.write_internal` | `entityId` + `entityType` obligatorios |

Nuevos endpoints PHI deben usar `permissionProcedure` / `patientScopedProcedure` / `encounterScopedProcedure` — ver `CONTRIBUTING.md`.

## Roles

| Código | Descripción |
|--------|-------------|
| `physician` | Médico tratante — atención clínica completa y firma |
| `nurse` | Enfermería — documentación y firma de notas de enfermería; sin facturación/RIPS |
| `reception` | Recepción — demografía, citas y apertura administrativa de atenciones |
| `billing` | Facturación — ítems de facturación y exportación RIPS; sin contenido clínico detallado |
| `auditor` | Auditoría interna — lectura amplia y bitácora; sin escritura clínica |
| `security_admin` | Administración de seguridad — usuarios IAM y auditoría operativa |
| `patient_portal` | Portal del paciente — lectura acotada; `requirePatientAccess` deniega hasta endpoints titular / vínculo user↔paciente |
| `support` | Soporte técnico — lectura de usuarios, auditoría e impersonación controlada |
| `scheduling_admin` | Maestro de Agenda — parrillas, cupos y bloqueos institucionales; sin pacientes |
| `pharmacy` | Farmacia — dispensa lo prescrito y registra devoluciones; lee la receta y las alergias **para poder frenar**, sin escritura clínica |

## Permisos (catálogo mínimo)

| Permiso | Ámbito |
|---------|--------|
| `patients.read` / `patients.write` | Pacientes |
| `encounters.read` / `encounters.write` | Atenciones |
| `clinical_records.read` / `clinical_records.write` | Diagnósticos, alergias, observaciones, procedimientos |
| `clinical_documents.read` / `clinical_documents.write` / `clinical_documents.sign` | Documentos clínicos |
| `attachments.read` / `attachments.write` / `attachments.download` | Anexos (metadatos, mutación y descarga binaria) |
| `billing.read` / `billing.write` | Ítems de facturación por atención |
| `ihce.read` / `ihce.export` | Bundles IHCE/RDA |
| `audit.read` / `audit.write_internal` | Bitácora de auditoría |
| `admin.users.read` / `admin.users.manage` | Usuarios (Better Auth admin) |
| `support.impersonate` | Impersonación de soporte |
| `facilities.read` / `facilities.write` | Maestro institucional (catálogo / administración) |
| `scheduling.read` / `scheduling.manage` / `scheduling.overbook` / `scheduling.view_any_agenda` | Agenda: leer, administrar oferta, sobrecupo y **ver la agenda de cualquiera** |
| `pharmacy.dispense` | Dispensar lo prescrito y registrar su devolución |

## Matriz roles × permisos

Leyenda: **✓** = concedido por defecto en la matriz estática (`ROLE_PERMISSION_MATRIX`).

> **Esta tabla no lleva todas las columnas ni todas las filas.** Le faltan
> `scheduling_admin` y `pharmacy`, y los permisos de sedes y agenda. Se deja
> dicho en vez de completarse a ojo: **la fuente de verdad es
> `packages/api/src/security/permissions.ts`**, y una tabla copiada a mano que
> parece completa engaña más que una que declara su recorte. Lo que sí está
> completo aquí son los criterios de diseño de abajo, que es lo que no se puede
> leer del código.

| Permiso | physician | nurse | reception | billing | auditor | security_admin | patient_portal | support |
|---------|:---------:|:-----:|:---------:|:-------:|:-------:|:--------------:|:--------------:|:-------:|
| `patients.read` | ✓ | ✓ | ✓ | ✓ | ✓ | | ✓ | |
| `patients.write` | ✓ | ✓ | ✓ | | | | | |
| `encounters.read` | ✓ | ✓ | ✓ | ✓ | ✓ | | ✓ | |
| `encounters.write` | ✓ | ✓ | ✓ | | | | | |
| `clinical_records.read` | ✓ | ✓ | | | ✓ | | | |
| `clinical_records.write` | ✓ | ✓ | | | | | | |
| `clinical_documents.read` | ✓ | ✓ | | | ✓ | | ✓ | |
| `clinical_documents.write` | ✓ | ✓ | | | | | | |
| `clinical_documents.sign` | ✓ | ✓ | | | | | | |
| `attachments.read` | ✓ | ✓ | | ✓ | ✓ | | ✓ | |
| `attachments.write` | ✓ | ✓ | | | | | | |
| `attachments.download` | ✓ | ✓ | | | ✓ | | ✓ | |
| `billing.read` | ✓ | | | ✓ | ✓ | | | |
| `billing.write` | | | | ✓ | | | | |
| `ihce.read` | ✓ | | | | ✓ | | | |
| `ihce.export` | ✓ | | | | | | | |
| `audit.read` | | | | | ✓ | ✓ | | ✓ |
| `audit.write_internal` | | | | | ✓ | ✓ | | |
| `admin.users.read` | | | | | | ✓ | | ✓ |
| `admin.users.manage` | | | | | | ✓ | | |
| `support.impersonate` | | | | | | | | ✓ |

## Criterios de diseño

- **Denegación por defecto:** Todo lo no concedido en matriz o en `role_permission` vigente queda denegado. Códigos desconocidos → `false` (`roleHasPermissionCode`).
- **Separación clínica vs facturación:** `reception` y `billing` no reciben `clinical_records.*` ni documentos clínicos; `billing` opera metadatos, facturación, RIPS y anexos administrativos.
- **Alcance de las escrituras de facturación:** `billingItems.create/update/delete` exigen `billing.write` **y** acceso de *lectura* al episodio (misma sede, paciente autorizado). Adjuntar una línea de factura no es escribir historia clínica, así que no reclama `encounters.write`. Exigirlo hacía `billing.write` inalcanzable —ningún rol tiene los dos— y solo la cuenta demo multirol podía facturar; ver `R-SEC-013` en el registro de riesgos.
- **Facturación y anexos:** `billing` tiene `attachments.read` sin `write` ni `download`.
- **Firma:** solo `physician` y `nurse` tienen `clinical_documents.sign`. Firmar exige `patients.read` + `clinical_documents.sign`; en encuentro además `enforceSiteAccess`.
- **PHI en lectura:** `PHI_READ_PERMISSIONS` en `authorize.ts`; `ihce.read` y `audit.read` fuera del umbral PHI estricto.
- **IHCE:** exportación en matriz para `physician`; lectura también para `auditor`.
- **Alcance por sede:** Techo en matriz; estrechamiento con `user_clinical_role.site_id` y vigencia. `encounters.list` y `requireEncounterAccess` aplican sede; paciente aún sin filtro de sede en `requirePatientAccess`.
- **Portal:** sin `clinical_records.*`; exposición titular vía endpoints dedicados — pendiente.
- **Soporte:** sin permisos clínicos por defecto.
- **Los permisos `rips.*` se retiraron** el 9 de septiembre de 2026 con el módulo que los justificaba. Con ellos se fue el único permiso que exigía segundo factor a cualquiera que lo tuviera: hoy solo lo exige `support.impersonate`. **No lo sustituye `ihce.export`** —lo tiene el médico tratante, y pedirle 2FA para entregarle a un paciente su propia historia convertiría un derecho en un trámite—; sigue siendo condicional por rol.
- **Dispensar es un acto con responsable.** `pharmacy.dispense` no lo tienen ni `physician` ni `nurse`: quien receta no despacha lo recetado. Y quien dispensa **no se elige**: sale del vínculo usuario→profesional, igual que el alcance de agenda. Una cuenta con el permiso pero sin vínculo no puede registrar una entrega, y así debe ser — una dispensación sin responsable cierto no se puede auditar.
- **Alcance de la dispensación:** `medicationDispenses.dispense` exige acceso de *lectura* al episodio, no de escritura. Entregar lo prescrito no es documentar la atención, así que no reclama `encounters.write`; exigirlo obligaría a darle a farmacia permiso para corregir el expediente de otro. Misma lógica que las escrituras de facturación, arriba.

## Rutas Hono con autorización clínica

Todas pasan por `createHonoSecurityContext` → `getActorAccessContext` y reutilizan `authorize` + auditoría. Errores: `401` sin sesión, `403` genérico `Access denied.`, `404` unificado cuando aplica anti-enumeración.

| Método | Ruta | Canal `accessChannel` | Permisos / alcance |
|--------|------|----------------------|-------------------|
| `POST` | `/api/chat` | `ai-chat` | Sesión; body `selectedPatientId` obligatorio; `requirePatientAccess(read)` |
| `POST` | `/api/patient-documents/upload` | `upload` | `patients.write` + `requirePatientAccess(write)` por `patientId` (multipart) |
| `GET` | `/api/patient-documents/:documentId/download` | `download` | `attachments.download` + `requirePatientAccess(read)`; autorización por `documentId` antes de revelar existencia; denegado/inexistente → `404` (sin alternativa `patients.read`) |
| `POST` | `/api/patients/extract-from-pdf` | `pdf-autofill` | `patients.write`; error cliente genérico (`422`) |

**IP:** Con `TRUST_PROXY=false` (default), Hono usa solo dirección de conexión (`getConnInfo`); no confía en `X-Forwarded-For` del cliente. Con `TRUST_PROXY=true`, cabeceras de proxy vía `resolveClientIpFromHeaders`.

**Chat:** Errores de stream al cliente son genéricos; contexto clínico se construye en servidor desde DB, no desde el navegador.

## Comportamiento de auditoría

Implementación: `packages/api/src/security/audit.ts`, tabla `audit_event`.

| Evento | Cuándo | Campos servidor |
|--------|--------|-----------------|
| Denegación | `FORBIDDEN` en `authorize` | `resultCode: denied`, `reasonCode` (`missing_permission`, `phi_policy`, `site_scope`, `mfa_required`, …), `userId` de sesión, `ipHash`, `channel` |
| Éxito automático | Tras handler en procedimientos scoped / permisos en `AUTO_AUDIT_SUCCESS_PERMISSIONS` | `resultCode: success`; alcance desde input o explícito |
| Éxito explícito | Handlers que resuelven alcance (listados PHI, `get`, RIPS, IHCE, impersonación) | `recordAuthorizationSuccess` con `patientId` / `encounterId` cuando aplica |
| Legacy | `audit-events.create` | Delega en `recordAuditEvent`; no acepta `userId`, `channel`, `ipHash`, `occurredAt` del cliente |

**Resiliencia:** `recordAuditEventSafe`, `recordAuthorizationDenied` y `recordAuthorizationSuccess` no bloquean la respuesta si falla el insert; el `FORBIDDEN` se emite igual.

**Permisos con auditoría de éxito automática (muestra):** lecturas PHI, escrituras/sign clínicas, `ihce.export` (no todos los `admin.users.manage`). **Impersonación:** inicio/fin vía `support.impersonate.start` / `support.impersonate.end` en `impersonation.ts` (no el permiso genérico en `stop`).

**Canales registrados:** `orpc`, `hono`, `ai-chat`, `upload`, `download`, `pdf-autofill`, `openapi`.

## MFA (2FA) en acciones privilegiadas

Implementación: Better Auth `twoFactor()` + `mfa-policy.ts` (`requireMfaForPrivilegedAction`).

| Acción / permiso | ¿Exige 2FA? | Criterio |
|------------------|-------------|----------|
| `support.impersonate` (inicio, `admin.impersonateUser`) | **Sí** | Permiso + política MFA; auditoría `support.impersonate.start` |
| Salir de impersonación (`admin.stopImpersonating`) | **No** (permiso clínico) | Sesión activa con `session.impersonatedBy`; auditoría `support.impersonate.end` |
| `ihce.export` (`ihceBundles.create`) | **Condicional** | Solo si el actor es Better Auth `admin` o rol activo `security_admin`, `auditor`, `support`. **`physician` puede exportar IHCE sin 2FA** |
| Enrolamiento por rol | **UI** | Roles `security_admin`, `auditor`, `support` + `admin` BA → `requiresMfaEnrollment` vía `security.getMyAccess` |

Roles MFA por identidad: `security_admin`, `auditor`, `support`, y `admin` de Better Auth.

Denegación: `FORBIDDEN` + mensaje `Access denied.` + auditoría `reasonCode: mfa_required`.

**UI:** `/settings/security` (enrolamiento TOTP), `/2fa` (verificación y códigos de respaldo), banner `MfaEnrollmentBanner`.

## Próximo trabajo (post Issue #2)

- Completar enforcement en routers no-P0 restantes (`facilities`, `payers`, `practitioner-roles`, `peru-reference`).
- Endpoints portal paciente con filtro titular.
