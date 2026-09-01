# Registro de riesgos — IBT HIS Platform

Documento de gobernanza para riesgos de seguridad y cumplimiento. Actualizado con mitigaciones de **Issue #2** (RBAC clínico, MFA, auditoría, BOLA/IDOR).

| ID | Riesgo | Impacto | Prob. (antes) | Controles Issue #2 | Estado residual |
|----|--------|---------|---------------|-------------------|-----------------|
| R-SEC-001 | Acceso horizontal a expedientes (BOLA/IDOR): usuario autenticado lee/escribe paciente o atención ajena por ID | Alto | Alta | `requirePatientAccess` / `requireEncounterAccess`; listados PHI exigen `patientId` o `encounterId`; `encounters.list` exige `siteId` o `patientId`; Hono chat/upload/download con alcance paciente; download autoriza antes de 404 | **Medio** — paciente sin filtro sede/org; routers no-P0 sin scoped |
| R-SEC-002 | Escalación de privilegios por rol implícito o Better Auth admin sin matriz clínica | Alto | Media | Matriz estática deny-by-default; permisos solo de roles vigentes ∩ `permissions.ts`; `permissionProcedure` en P0; UI deny-by-default en rutas | **Bajo–Medio** — seed DB no sincronizado; asignación manual en tablas |
| R-SEC-003 | Separación insuficiente clínica vs facturación (billing ve diagnósticos) | Alto | Media | Matriz sin `clinical_records.*` / documentos para `billing`; tests integración billing vs `clinical_documents.read` | **Bajo** en P0; revisar al cablear routers no-P0 |
| R-SEC-004 | Exportación RIPS o impersonación sin segundo factor | Alto | Media | `requireMfaForPrivilegedAction` en `rips.export` y `support.impersonate`; rate limit auth; enrolamiento UI | **Bajo** para acciones cubiertas |
| R-SEC-005 | Acciones privilegiadas sin trazabilidad (quién accedió a qué PHI) | Alto | Alta | `audit_event` automático en denegaciones y éxitos PHI/privilegiados; `userId`/`ipHash`/`channel` desde servidor | **Bajo** — cobertura parcial en routers no-P0 |
| R-SEC-006 | Filtración de existencia de recursos (enumeración de IDs) | Medio | Media | `NOT_FOUND` unificado en autorización; download documento → 404 genérico | **Bajo** en rutas cableadas |
| R-SEC-007 | Suplantación de contexto clínico en chat IA | Alto | Media | `selectedPatientId` obligatorio; contexto desde DB en servidor; herramientas acotadas al paciente | **Bajo** |
| R-SEC-008 | Confianza indebida en IP del cliente (auditoría o rate limit) | Medio | Media | `TRUST_PROXY` explícito; Hono sin proxy usa IP de conexión; hash SHA-256 en `audit_event` | **Bajo** con proxy mal configurado → revisar despliegue |
| R-SEC-009 | UI como única barrera de autorización | Alto | Alta | Enforcement en oRPC/Hono; UI oculta nav/acciones (`useMyAccess`, `requireRouteAccess`) | **Bajo** si no se omiten checks en nuevos endpoints |
| R-SEC-010 | Alcance por sede incompleto en nivel paciente | Medio | Media | `enforceSiteAccess` en encuentros; `user_clinical_role.site_id` en contexto | **Medio** — `requirePatientAccess` pendiente sede/org |
| R-SEC-011 | Portal paciente con lectura amplia de registros clínicos | Alto | Media | Matriz sin `clinical_records.*` para `patient_portal` | **Alto** hasta endpoints titular dedicados |
| R-SEC-012 | Permisos desactualizados en DB vs código | Medio | Media | Fuente de verdad en `permissions.ts`; sync pendiente | **Medio** hasta seed/sync |

## Referencias

- Matriz y enforcement: [`security-rbac-matrix.md`](./security-rbac-matrix.md)
- Mapeo normativo: [`compliance-matrix.md`](./compliance-matrix.md)
- Tests: `cd packages/api && bun test src/security/`
