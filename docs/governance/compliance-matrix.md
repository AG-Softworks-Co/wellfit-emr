# Matriz de cumplimiento — controles de seguridad (Issue #2)

Mapeo de requisitos regulatorios y OWASP API Security Top 10 a controles implementados en la rama `codex/issue-2-healthcare-security`. La UI y la documentación no sustituyen controles técnicos en servidor.

## Ley 1581 de 2012 (protección de datos personales)

| Requisito / principio | Control implementado | Evidencia |
|----------------------|----------------------|---------|
| Acceso limitado a datos personales/sensibles | RBAC clínico con deny-by-default; roles separados (clínico, facturación, auditoría, soporte) | `permissions.ts`, `security-rbac-matrix.md` |
| Finalidad y necesidad en acceso a historias | Listados PHI con `patientId`/`encounterId` obligatorio; chat IA solo con paciente seleccionado y contexto servidor | `authorize.ts`, `encounters.list`, `chat.ts` |
| Trazabilidad de accesos | Tabla `audit_event`; denegaciones y accesos exitosos a PHI con `userId`, `ipHash`, `channel`, `occurredAt` servidor | `audit.ts`, `audit-events` router |
| Medidas de seguridad en tratamiento | MFA en exportación RIPS e impersonación; 2FA Better Auth; rate limit auth | `mfa-policy.ts`, `packages/auth` |
| Minimización en respuestas de error | `Access denied.` genérico; `404` unificado en descarga de documentos | `authorize.ts`, `hono-security.ts` |

**Pendiente normativo:** políticas de retención/supresión automatizadas, DPO, contratos de encargo — fuera del alcance Issue #2.

## Resolución 1995 de 1999 (historia clínica)

| Requisito / principio | Control implementado | Evidencia |
|----------------------|----------------------|---------|
| Confidencialidad del contenido clínico | Permisos `clinical_records.*`, `clinical_documents.*`; `billing`/`reception` sin lectura clínica detallada | Matriz RBAC |
| Integridad y trazabilidad de actos clínicos | Auditoría en lectura/escritura/sign de documentos y registros (P0); versionado documentos (preexistente) | `audit.ts`, `clinical-documents` |
| Identificación del profesional en flujos | `practitionerId` en contexto de actor; vínculo `user_practitioner_link` | `access-context.ts` |
| Control de acceso por perfil asistencial | Roles `physician`, `nurse`, `reception` con matriz explícita | `ROLE_PERMISSION_MATRIX` |

**Pendiente:** firma digital con certificado y sellado de tiempo (backlog post-auditoría 2026-04-30).

## OWASP API Security Top 10 (2023) — controles relevantes

| Riesgo OWASP | ID | Control IBT HIS Platform (Issue #2) |
|--------------|-----|--------------------------------|
| Broken Object Level Authorization | API1 | `requirePatientAccess`, `requireEncounterAccess`, `attachment-scope.ts`, scoped procedures, Hono patient scope |
| Broken Authentication | API2 | Better Auth sesión; MFA acciones privilegiadas; `UNAUTHORIZED` sin sesión |
| Broken Object Property Level Authorization | API3 | Matriz por recurso (`.read`/`.write`/`.sign`); PHI policy exige rol clínico activo en lecturas sensibles |
| Unrestricted Resource Consumption | API4 | Parcial — `AUTH_RATE_LIMIT_*` en auth; no cubierto globalmente por Issue #2 |
| Broken Function Level Authorization | API5 | `permissionProcedure`, `adminProcedure`, permisos por endpoint P0 |
| Unrestricted Access to Sensitive Business Flows | API6 | MFA en `rips.export`, `support.impersonate`; IHCE condicional |
| Server Side Request Forgery | API7 | No aplicable directo en Issue #2 |
| Security Misconfiguration | API8 | `TRUST_PROXY` documentado; mensajes de error genéricos |
| Improper Inventory Management | API9 | Matriz y `AGENTS.md` inventario P0 vs no-P0 |
| Unsafe Consumption of APIs | API10 | Chat: no confiar en contexto cliente; PDF autofill server-side |

## Documentos relacionados

| Documento | Contenido |
|-----------|-----------|
| [`security-rbac-matrix.md`](./security-rbac-matrix.md) | Roles, permisos, Hono, auditoría, MFA |
| [`risk-register.md`](./risk-register.md) | Riesgos residuales y mitigaciones |
| [`../../AGENTS.md`](../../AGENTS.md) | Estado técnico Issue #2 y criterios de aceptación |

## Verificación

```bash
cd packages/api && bun test src/security/
```

Incluye unit tests (`authorize`, `audit`, `mfa-policy`, `procedures`, `access-context`) e integración (`authorization.integration.test.ts`). Hono: `cd apps/server && bun test src/security/hono-security.test.ts`.
