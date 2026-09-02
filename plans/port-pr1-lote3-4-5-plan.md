# Plan — Port PR1 restante: Lotes 3, 4 y 5 (waitlist, series/visit-type/sobrecupo, seguridad agenda)

> **Estado:** PLAN ACTIVO (2026-09-02). Lotes 1 y 2 ya en `main` (`f99e48e3`, `fbe5981d`).
> Referencia del PR: worktree `.review/pr1` → `origin/feat/maestro-agenda-admision` (`acf036ee`). **No mergear**; portear ideas adaptadas a Agenda v2. Borrar el worktree al cierre (`git worktree remove .review/pr1`).

## 0. Contexto y decisiones de alcance (fijadas con el usuario)

- **Arquitectura destino (Agenda v2, no negociable):** parrillas `practitioner_schedule` + bloques `schedule_block` + tipos `appointment_type`; cupos **no materializados** (motor on-the-fly `schedule-engine.ts` + `computeAvailabilityForRange`); rutas `/appointments/*`; rol `scheduling_supervisor`; `appointments.override` auditable. El PR usa modelo viejo (`availability_schedule/slot/exception`, `/agenda/*`, `scheduling_admin`) → endpoints/UI del PR se **adaptan**, la **lógica pura se porta tal cual**.
- **Decisiones heredadas de `plans/port-pr1-agenda-extras.md`:** UI mínima integrada (wizard/drawer existentes + páginas nuevas solo para bandeja —hecha— y lista de espera); dashboard solo endpoint (hecho); **sobrecupo integrado con `appointments.override`, sin permisos nuevos** (no se crea `scheduling.overbook`); `resolve-slot-release.ts`, `appointment-lifecycle.ts`, `slot-generation.ts`, `schedule-change.ts` **no se portan** (solo se rescata la idea de preview como follow-up).
- **Migraciones:** nunca SQL a mano — `cd packages/db && bun run db:generate` tras tocar `packages/db/src/schema/clinical.ts`.
- **Seguridad (patrón del repo):** `permissionProcedure`/`patientScopedProcedure` después de `.input()`; `requirePatientAccess`/`requireSiteAccess`; `recordAuditEventSafe` en mutaciones (no duplicar éxito de scoped middleware); `Access denied.` genérico; `requireMfaForPrivilegedAction` donde aplique. RBAC sync con `bun run sync-rbac` si cambian permisos (en este plan: **ningún permiso nuevo**).
- **Variables de entorno:** si se añade alguna, sincronizar `.env.example` (regla del repo).

## 1. Lote 3 — Lista de espera + compuerta de antelación al cancelar

**Origen:** `.review/pr1/packages/api/src/scheduling/waitlist.ts` (+ `waitlist.test.ts`), `.review/pr1/packages/api/src/routers/waitlist.ts`, `.review/pr1/packages/api/src/scheduling/slot-release.ts` (+ test). **No portar** `resolve-slot-release.ts` ni nada que toque `availability_slot` / `offeredSlotId`.

| Pieza | Destino en `main` | Adaptación obligatoria |
|---|---|---|
| `scheduling/waitlist.ts` (puro: orden prioridad+antigüedad, `candidatesForSlot`, `waitedDays`, `summarizeWaitlist`) | `packages/api/src/scheduling/waitlist.ts` + test | Tal cual; quitar referencias a `availabilitySlot` si las hay |
| `scheduling/slot-release.ts` (puro: `republish`/`retire`, lead 120') | `packages/api/src/scheduling/slot-release.ts` + test | Tal cual (ya es puro; `SlotReleaseInput.practitionerAvailable/scheduleActive` los resuelve el router contra parrilla/bloques v2) |
| Tabla `appointment_waitlist` | `packages/db/src/schema/clinical.ts` + `db:generate` | **Sin `offeredSlotId`** (main no materializa slots). Campos: patient/site/practitioner?, specialty, modality, ventana earliest/latest, priority, reason, status (`waiting`/`offered`/`booked`/`cancelled`/`expired`), `resultingAppointmentId`, `requestedAt` |
| `routers/waitlist.ts` (add/list/offer/bookFromWaitlist/cancel/resolve) | `packages/api/src/routers/waitlist.ts` + registro en `routers/index.ts` + `waitlist.test.ts` | **Fix P1 heredado:** `bookFromWaitlist` reutiliza la misma lógica de `appointments.create` (hard-block tx + CONFLICT + override) — nunca insert directo; `requirePatientAccess` en lecturas por paciente; `requireSiteAccess`; candidatos derivados del motor, no de slots |
| Gate al cancelar | `routers/appointments.ts` handler `cancel` | Al cancelar: decidir `slot-release`; si `republish` y hay candidatos, responder con `releaseDecision + candidates` para que la UI ofrezca (no auto-reserva). Anular pendientes de notificaciones ya existe — no duplicar |
| UI | `apps/web/src/routes/_authenticated/appointments/waitlist.tsx` + sidebar + `ROUTE_PERMISSIONS` + `routeAccessBeforeLoad` | Página simple: alta ("Anotar en lista"), listado ordenado, acción "agendar desde lista" → abre wizard pre-rellenado; diálogo post-cancelación "cupo liberado: ofrecer a …" |
| Seed | `packages/api/src/seed.ts` | 2-3 entradas demo coherentes con citas futuras existentes |

**Tests L3:** puro waitlist + slot-release; router: scope por sede, `bookFromWaitlist` respeta hard-block (CONFLICT sin override), cancel devuelve decisión + candidatos.

## 2. Lote 4 — Series + tipo de consulta + sobrecupo con reglas

**Origen:** `.review/pr1/packages/api/src/scheduling/{recurrence,visit-type,overbooking-policy}.ts` (+ tests). **No portar** el `bookSeries` del PR (bypass del motor).

| Pieza | Destino en `main` | Adaptación obligatoria |
|---|---|---|
| `scheduling/recurrence.ts` (puro: 5 cadencias, ≤12 ocurrencias, anchor-clamp) | `packages/api/src/scheduling/recurrence.ts` + test | Tal cual |
| `scheduling/visit-type.ts` (puro: sugerencia primera-vez/control desde historial 12m) | `packages/api/src/scheduling/visit-type.ts` + test + endpoint `suggestVisitType` (donde encaje: `scheduling` o `appointments`) | Resolver especialidad desde `appointment_type`/parrilla (main no guarda `specialtyCode` en appointment) |
| `scheduling/overbooking-policy.ts` (puro: tope diario, rechazos accionables) | `packages/api/src/scheduling/overbooking-policy.ts` + test | Integrado con `appointments.override`: el tope vive en columna nueva `practitioner_schedule.overbookingLimitPerDay` (default según PR); `override` + `overrideReason` siguen siendo el mecanismo; nunca duplicar paciente; no sobre bloqueo |
| Schema | `appointment`: `seriesId`, `seriesIndex`, `visitType` (`first`/`followup`); `practitioner_schedule`: `overbookingLimitPerDay` | `db:generate`; serie = filas hermanas con `seriesId` común (gestión posterior de serie completa = follow-up, fuera de alcance) |
| Reserva de serie | `previewSeries` (dry-run por ocurrencia contra el motor) + reserva **secuencial reutilizando `appointments.create`** | Techo conocido: no atómico entre ocurrencias → `ponytail:` comment. Una ocurrencia en CONFLICT no tumba toda la serie: se reporta por ocurrencia (verde/ámbar en UI) |
| UI | Wizard: toggle serie + cadencia + **preview obligatoria**; tipo de consulta sugerido con motivo, editable; drawer: diálogo de sobrecupo (solo con `appointments.override`) mostrando tope y conteo del día | Sin rediseño visual; textos en español de mostrador |
| Seed | serie de ejemplo (p. ej. control prenatal ×3) | — |

**Tests L4:** recurrence (anclas fin de mes, techo 12), visit-type (primera vs control a 12m), overbooking (tope, bloqueo, duplicado paciente), preview serie con una ocurrencia en conflicto, `suggestVisitType`.

## 3. Lote 5 — Cierre de seguridad del ciclo de agenda (endurecimiento, sin permisos nuevos)

1. **Maestro institucional:** `routers/facilities.ts`, `payers.ts`, `practitioner-roles.ts` — cerrar procedimientos abiertos con permisos existentes (`facilities.read` existe; escritura → permiso admin existente, **no crear `facilities.write`** salvo que `sync-rbac` lo exija; alternativa: reutilizar permiso de admin vigente) + `PermissionGate` en UI. Verificar uno por uno los ~30 endpoints (origen: commit `d373cf7` del PR como guía, no como código).
2. **Alcance horizontal paciente nuevo:** paciente sin citas/atenciones debe ser alcanzable para primera cita (origen: `9139681`; tocar `security/patient-horizontal-scope.ts` solo si el test reproduce el círculo "sin vínculo no hay cita").
3. **Ciclo cita↔atención:** `encounters.close` avanza la cita vinculada a `completed` (origen: `d373cf7`); `complete`/`markNoShow` ya anulan notificaciones — no duplicar.
4. **Calidad de datos:** parrilla exige rol vigente del profesional en la sede; pagador valida contra `CodigoEAPByNit` (no texto libre).
5. **Transversales pequeños (si caben sin inflar el diff):** buscador libre de pacientes en memoria, no en URL (PHI, Ley 1581); `expectedUpdatedAt` en `appointments.update` (CONFLICT optimista). Geografía DIVIPOLA y pantalla `nuevo.tsx` quedan como follow-up explícito, no en este plan.

## 4. Metodología — Adversarial review POR LOTE (reconstruida de `plans/adversarial-reviews/`)

No existe skill `adversarial-review` instalada; se aplica el formato usado en `backend-2026-08-28.md`, `port-pr1-lote1/lote2-2026-08-31.md`:
- Al cerrar cada lote y **antes de su commit**: **3 reviewers en paralelo, cada uno en contexto limpio, solo con el diff del lote + este plan**:
  - **Skeptic** — seguridad/BOLA/TOCTOU/concurrencia/PHI-auditoría; busca cómo romperlo.
  - **Architect** — integración con Agenda v2/motor v2, convenciones del repo (procedures, auditoría, TZ `America/Bogota`, errores `ORPCError` con mensaje genérico).
  - **Minimalist** — sobre-ingeniería, código muerto, ports innecesarios, duplicación con `main`.
- Doc por lote en `plans/adversarial-reviews/port-pr1-lote<N>-<fecha>.md`: Intent, findings dedup (tabla `#|Sev|Lens|Finding|Acción`), verdict **ACCEPT / REJECT**, Lead Judgment (yo como orquestador), resolución aplicada. **P1 con consenso → corregir y re-verificar antes de commitear.**
- Implementador y reviewers nunca comparten sesión: cada run con contexto limpio; el orquestador (yo) pasa solo el diff + el plan y consolida.

## 5. Verificación por lote / final

- Por lote: `cd packages/api && bun --env-file=../../apps/server/.env test src/scheduling/<pieza>.test.ts src/routers/<pieza>.test.ts`
- Al cierre de cada lote: `bun run check-types` (exit 0) + `bun x ultracite check` en archivos del lote.
- Final: suite completa (`src/security/ src/routers/ src/services/ src/ai/`), `bun run sync-rbac` (si tocó permisos — no previsto), `bun run seed -- --clean` (con `bun run dev` detenido), `routeTree.gen.ts` regenerado (dev server), `AGENTS.md` actualizado (regla del repo), `git worktree prune`.

## 6. Orden de ejecución

**Lote 3 → review → commit → Lote 4 → review → commit → Lote 5 → review → commit → cierre** (validación final + `AGENTS.md` + borrar `.review/pr1`). Fuera de alcance: `schedule-change` completo, gestión de serie completa, proveedor SMS/email (el outbox ya prevé `Transport`), panel operativo UI, DIVIPOLA/`nuevo.tsx`.
