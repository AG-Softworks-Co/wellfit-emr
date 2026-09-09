# Registro de riesgos — IBT HIS Platform

Documento de gobernanza para riesgos de seguridad y cumplimiento. Actualizado con mitigaciones de **Issue #2** (RBAC clínico, MFA, auditoría, BOLA/IDOR).

| ID | Riesgo | Impacto | Prob. (antes) | Controles Issue #2 | Estado residual |
|----|--------|---------|---------------|-------------------|-----------------|
| R-SEC-001 | Acceso horizontal a expedientes (BOLA/IDOR): usuario autenticado lee/escribe paciente o atención ajena por ID | Alto | Alta | `requirePatientAccess` / `requireEncounterAccess`; listados PHI exigen `patientId` o `encounterId`; `encounters.list` exige `siteId` o `patientId`; Hono chat/upload/download con alcance paciente; download autoriza antes de 404 | **Bajo** (2026-09-08) — `requirePatientAccess` ya aplica alcance horizontal vía `loadPatientCareSiteLinks` + `patientMatchesActorHorizontalScope` (`security/patient-horizontal-scope.ts`, con pruebas propias). Queda vigilar los routers no-P0 al añadirlos |
| R-SEC-002 | Escalación de privilegios por rol implícito o Better Auth admin sin matriz clínica | Alto | Media | Matriz estática deny-by-default; permisos solo de roles vigentes ∩ `permissions.ts`; `permissionProcedure` en P0; UI deny-by-default en rutas | **Bajo** (2026-09-08) — `syncRbacMatrix` sincroniza la matriz desde `permissions.ts`; la ejecutan `bun run sync-rbac`, el arranque (`bootstrap`) y `seed.ts` |
| R-SEC-003 | Separación insuficiente clínica vs facturación (billing ve diagnósticos) | Alto | Media | Matriz sin `clinical_records.*` / documentos para `billing`; tests integración billing vs `clinical_documents.read` | **Bajo** en P0; revisar al cablear routers no-P0 |
| R-SEC-004 | Exportación RIPS o impersonación sin segundo factor | Alto | Media | `requireMfaForPrivilegedAction` en `rips.export` y `support.impersonate`; rate limit auth; enrolamiento UI | **Bajo** para acciones cubiertas |
| R-SEC-005 | Acciones privilegiadas sin trazabilidad (quién accedió a qué PHI) | Alto | Alta | `audit_event` automático en denegaciones y éxitos PHI/privilegiados; `userId`/`ipHash`/`channel` desde servidor | **Bajo** — cobertura parcial en routers no-P0 |
| R-SEC-006 | Filtración de existencia de recursos (enumeración de IDs) | Medio | Media | `NOT_FOUND` unificado en autorización; download documento → 404 genérico | **Bajo** en rutas cableadas |
| R-SEC-007 | Suplantación de contexto clínico en chat IA | Alto | Media | `selectedPatientId` obligatorio; contexto desde DB en servidor; herramientas acotadas al paciente | **Bajo** |
| R-SEC-008 | Confianza indebida en IP del cliente (auditoría o rate limit) | Medio | Media | `TRUST_PROXY` explícito; Hono sin proxy usa IP de conexión; hash SHA-256 en `audit_event` | **Bajo** con proxy mal configurado → revisar despliegue |
| R-SEC-009 | UI como única barrera de autorización | Alto | Alta | Enforcement en oRPC/Hono; UI oculta nav/acciones (`useMyAccess`, `requireRouteAccess`) | **Bajo** si no se omiten checks en nuevos endpoints |
| R-SEC-010 | Alcance por sede incompleto en nivel paciente | Medio | Media | `enforceSiteAccess` en encuentros; `user_clinical_role.site_id` en contexto | **Bajo** (2026-09-08) — cerrado junto con R-SEC-001; el alcance por sede ya baja a nivel paciente |
| R-SEC-011 | Portal paciente con lectura amplia de registros clínicos | Alto | Media — **reproducido**: la cuenta de portal listaba los diez pacientes de su sede y abría la atención completa de cualquiera | Matriz sin `clinical_records.*`; y ahora `assertNotPatientPortalOnly` en `requirePatientListScope` y `requireEncounterAccess`, no solo en `requirePatientAccess`. La causa era que el usuario de portal está ligado a una sede igual que el personal, así que el alcance por sede lo trataba como si trabajara allí | **Bajo** — cubierto por `patient-portal.e2e.ts` (11 comprobaciones) y pruebas unitarias de `actorIsPatientPortalOnly`. Sigue **abierto de producto**: no hay vínculo titular, así que el portal no muestra nada — que es la postura correcta mientras no lo haya |
| R-SEC-012 | Permisos desactualizados en DB vs código | Medio | Media | Fuente de verdad en `permissions.ts`; sync pendiente | **Bajo** (2026-09-08) — la sincronización existe y corre en arranque y siembra; el riesgo pasa a ser que alguien edite las tablas a mano |
| R-SEC-013 | Permiso concedido por la matriz pero inalcanzable en el código: el rol no puede hacer su trabajo y alguien acaba usando una cuenta con más privilegios | Medio | Media — ocurrió: `billing.write` exigía además `patients.write` y `encounters.write`, que el rol de facturación no tiene; solo la cuenta demo multirol podía facturar | Alcance de escritura de facturación corregido a acceso de **lectura** al episodio (el permiso sigue siendo `billing.write`); dos pruebas en `priority-routers-scope.test.ts` lo fijan; recorrido E2E `billing-link.e2e.ts` lo ejerce con la sesión real | **Bajo** para facturación; **abierto** como clase — no hay comprobación que recorra la matriz buscando permisos inalcanzables |

## Riesgos de seguridad clínica

Añadidos tras la auditoría del 5 de septiembre de 2026. No son riesgos de
seguridad de la información como los de arriba: son riesgos de **daño al
paciente**, y por eso el control no es un permiso sino una barrera en la
escritura.

| ID | Riesgo | Impacto | Prob. (antes) | Control | Estado residual |
|----|--------|---------|---------------|---------|-----------------|
| R-CLI-001 | Prescribir un fármaco al que el paciente tiene alergia activa documentada | Muy alto (anafilaxia) | Alta — reproducido en la auditoría: Penicilina G a un alérgico a penicilina, criticidad alta, aceptada sin aviso | R—08: cotejo por grupo ATC de 4.º nivel en el router **y** en la vía del asistente; rechazo con justificación clínica obligatoria; acta de autorización y de rechazo en la cadena de auditoría | **Bajo** para alergias codificadas; **Medio** mientras queden alergias en texto libre anterior — se declaran `unverifiable`, no se comprueban |
| R-CLI-002 | Prescribir un fármaco que interacciona gravemente con la medicación activa | Alto (hemorragia, hiperpotasemia, depresión respiratoria) | Alta | R—09: cotejo contra la medicación activa del paciente; bloqueo con justificación en severidad alta, registro en moderada | **Medio** — el mecanismo cumple, el catálogo son once parejas **sin firma clínica** (`GAP-PHARM-002`) |
| R-CLI-003 | Sobredosificación por ausencia de comprobación de dosis máxima | Alto | Media | R—10: posología estructurada (`dose_amount`, `dose_amount_unit`, `doses_per_day`) y cotejo por sustancia ATC de 5.º nivel, sumando la medicación activa del paciente; bloqueo con justificación obligatoria y acta de rechazo y de autorización. Pediátrico y unidades no convertibles se declaran no comprobables en vez de compararse contra un techo que no les corresponde | **Medio** — el mecanismo cumple, los quince techos están **sin firma clínica** (`GAP-PHARM-002`); la posología es opcional, así que una receta sin ella sigue sin comprobarse y así consta |
| R-CLI-004 | La ausencia de aviso se interpreta como seguridad cuando el sistema no comprobó nada | Alto (confianza mal puesta) | Alta — es el modo de fallo por el que un aviso poco fiable es peor que no tener aviso | Tercer resultado explícito (`unverifiable`) persistido en la orden con su motivo, mostrado en la cabecera del paciente y aplicado retroactivamente por migración a las prescripciones anteriores | **Bajo** |
| R-CLI-006 | Dos episodios asignados a la misma cama: el censo cuenta camas que no existen y se admite a un paciente que no cabe | Medio (operativo, no clínico directo) | Alta — reproducido con el recorrido de censo: la asignación se aceptaba sin aviso | `validateTransfer` rechaza `BED_OCCUPIED` consultando el **tramo de estancia abierto** de la cama de destino, no `location.status`: el estado de la cama es un espejo que se desincroniza, el tramo sin cerrar es el hecho | **Bajo** — cubierto por `census-beds.e2e.ts`, que además comprueba que ocupadas + disponibles = capacidad tras cada operación |
| R-CLI-005 | El aviso existe pero se despacha sin leerlo | Alto | Media | Panel persistente en vez de toast; el botón dice el acto («Prescribir pese a la alergia»); justificación mínima de 15 caracteres; un aviso por hecho clínico, sin líneas repetidas (`clinical/text.ts`) | **Bajo–Medio** — depende del volumen real de avisos en operación |

Evidencia: `docs/governance/invariantes-clinicas.md` (R—08, R—09),
`packages/api/src/clinical/`, recorridos E2E en `packages/api/src/e2e/`.

## Referencias

- Inventario único de lo pendiente: [`pendientes-mvp.md`](./pendientes-mvp.md)
- Matriz y enforcement: [`security-rbac-matrix.md`](./security-rbac-matrix.md)
- Mapeo normativo: [`compliance-matrix.md`](./compliance-matrix.md)
- Tests: `cd packages/api && bun test src/security/`
- Barreras clínicas: `cd packages/api && bun test src/clinical/` y `bun run e2e`
  (esta última necesita la pila levantada)
