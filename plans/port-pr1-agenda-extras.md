# Port del PR 1 (`feat/maestro-agenda-admision`) a main — piezas seleccionadas

> **Estado:** PLAN FINAL — decisiones de alcance tomadas con el usuario (2026-08-31):
>
> 1. **UI mínima integrada**: bandeja de avisos + página de lista de espera nuevas; series/tipo de consulta/sobrecupo integrados en el wizard y drawer existentes. Sin rediseños visuales.
> 2. **Dashboard: solo endpoint** — `metrics.ts` + tests + endpoint permission-aware; sin tocar la UI del dashboard actual.
> 3. **Sobrecupo integrado con `appointments.override`** — sin permisos nuevos; política del PR (tope diario vía columna en `practitioner_schedule`, nunca duplicar paciente, no sobre bloqueo).
> 4. **Adversarial review POR LOTE** — al cerrar cada lote, 3 reviewers paralelos sobre su diff; correcciones antes del commit del lote.

## Contexto

El compañero empujó 13 commits en el PR 1 sobre la main vieja (pre-Agenda v2). El merge completo está descartado: arquitectura de agenda paralela (slots materializados), colisión de migraciones (su `0000_neat_terrax.sql` choca con el nuestro), y rompe RBAC (renombra `scheduling_supervisor`→`scheduling_admin`, elimina `appointments.override`).

La revisión con 3 reviewers (informes 2026-08-31) concluyó: **no mergear**; portear módulos puros con tests y adaptar 4 piezas acopladas, corrigiendo 4 bugs P1 del PR en el camino. Main ya cubre mejor: motor on-the-fly, `startEncounter` idempotente, `appointments.override`, `checkedInAt`, `blocks.previewImpact`, `availability.search` con `excludeAppointmentId`.

**Alcance acordado:** portear lo que sirve, ignorar el resto. Pendiente: profundidad de UI, dashboard, modelo de sobrecupo, ritmo (ver preguntas).

## Lo que se porta (por lote)

### Lote 1 — Operación diaria (backend, S)

| Pieza | Origen PR | Destino main |
| --- | --- | --- |
| `no-show.ts` (puro) | `packages/api/src/scheduling/no-show.ts` | `packages/api/src/scheduling/no-show.ts` (tal cual; estados coinciden) |
| Job `close-no-shows` | `packages/api/src/jobs/close-no-shows.ts` | idem (imports ya compatibles); script `job:close-no-shows` en `packages/api/package.json` |
| `duplicate-detection.ts` + endpoint `patients.checkDuplicates` | `packages/api/src/patients/duplicate-detection.ts` + `routers/patients.ts` | igual ruta; **fix P2**: escapar `%`/`_` en el `like` |
| `opportunity.ts` | `packages/api/src/scheduling/opportunity.ts` | igual; **fix P2**: `COUNTED_STATUSES` → vocabulario main (`checked-in`/`in-progress` en vez de `arrived`) |
| `dashboard/metrics.ts` + tests + endpoint | `packages/api/src/dashboard/` + `routers/dashboard.ts` | módulo puro tal cual (17 tests); endpoint `operationalSummary` permission-aware (bloques null sin permiso, patrón del repo); **adaptar**: ocupación derivada del motor (no `availability_slot`), llegada real con `checkedInAt` (no proxy `updatedAt`), estados y rutas de main. Sin UI nueva |

### Lote 2 — Avisos al paciente / outbox (~backend + UI bandeja)

| Pieza | Origen PR | Notas de adaptación |
| --- | --- | --- |
| Tabla `notification` | PR `clinical.ts` ~L1299-1354 | Añadir a `packages/db/src/schema/clinical.ts`; migración via `db:generate` (nunca SQL a mano). **Mejora P1**: columna `appointment_at` desnormalizada al encolar (corrige el bug de caducidad del despachador) |
| `templates.ts` + `schedule-rules.ts` + tests | `packages/api/src/notifications/` | puros, tal cual |
| `enqueue.ts` | idem | **quitar** join a `availabilitySlot`; usar `appointment_at` desnormalizado |
| `dispatch-notifications.ts` | `packages/api/src/jobs/` | usa `appointment_at`; script `job:dispatch-notifications`; sin transporte no marca `sent` (diseño honesto se conserva) |
| `routers/notifications.ts` (bandeja) | idem | **fix P1**: `requirePatientAccess` en `forPatient`; auditar `retry` |
| Hooks en `appointments` | — | recordatorio al crear; `cancelPendingNotificationsSafe` + aviso de cancelación al cancelar; aviso `rescheduled` al reprogramar (main `appointments.ts` create ~L542 / cancel L775) |
| Env | — | `NOTIFICATIONS_TRANSPORT` en `@wellfit-emr/env/server` + `.env.example` (regla del repo) |
| UI bandeja | PR `agenda/avisos.tsx` | recolocar (propuesta: `/appointments/avisos`), `ROUTE_PERMISSIONS` + sidebar + `PermissionGate` portado. Pendiente decisión UI |

### Lote 3 — Lista de espera + ofrecer cupo liberado

| Pieza | Notas |
| --- | --- |
| Tabla `appointment_waitlist` | única tabla del schema scheduling del PR que vale; sin `offeredSlotId` (main no materializa slots) |
| `waitlist.ts` (puro) | tal cual |
| `routers/waitlist.ts` | **fix P1**: `bookFromWaitlist` pasa por el motor (misma lógica de `appointments.create`, sin TOCTOU ni bypass del hard-block); candidatos derivados del motor, no de `availability_slot` |
| Compuerta de antelación | `slot-release.ts` puro como gate (lead 120 min) para ofrecer a la lista de espera al cancelar; `resolve-slot-release.ts` **no** se porta |
| UI | página lista de espera (pendiente decisión UI) |

### Lote 4 — Series, tipo de consulta y sobrecupo

| Pieza | Notas |
| --- | --- |
| `recurrence.ts` (puro) | tal cual (anchor-clamp probado) |
| Series en reserva | `previewSeries` + reserva **secuencial reutilizando `appointments.create`** (el motor maneja hard-block/CONFLICT por ocurrencia — evita el P1 de `bookSeries` del PR). Techo: no atómico entre ocurrencias, `ponytail:` comment. Columnas `series_id`/`series_index`/`visit_type` en `appointment` (migración) |
| `visit-type.ts` (puro) | + endpoint `suggestVisitType`; main no guarda `specialtyCode` en appointment → resolver desde `appointment_type`/parrilla |
| `overbooking-policy.ts` (puro) | integrado con `appointments.override` de main (decisión pendiente: columna de tope en `practitioner_schedule`) |
| UI | series en wizard, tipo de consulta sugerido, diálogo sobrecupo (pendiente decisión UI) |

### No se porta (main ya cubre mejor / arquitectura descartada)

- Router `scheduling.ts` completo del PR (34 endpoints), tablas `availability_schedule`/`availability_slot`/`schedule_exception`, `slot-generation.ts`, `resolve-slot-release.ts`, `appointment-lifecycle.ts`, migraciones del PR, `schedule-change.ts` (solo se rescata la IDEA de preview de huérfanas — post-port), `startEncounter` del PR, `agendaBoard`, renames RBAC.

## Metodología — Adversarial review POR LOTE (formato `plans/adversarial-reviews/backend-2026-08-28.md`)

Al cerrar cada lote (antes de su commit): **3 reviewers `reviewer` en paralelo** sobre el diff del lote (lentes: **Skeptic** — seguridad/BOLA/TOCTOU/concurrencia; **Architect** — integración con el motor/convenciones del repo; **Minimalist** — sobre-ingeniería/código muerto/port innecesario). Doc por lote en `plans/adversarial-reviews/port-pr1-lote<N>-<fecha>.md` con: Intent del lote, findings dedup con sev, verdict ACCEPT/REJECT, Lead Judgment y resolución aplicada. Hallazgo P1 con consenso → corregir y re-verificar antes de commitear. Los 4 bugs P1 conocidos del PR ya vienen corregidos por diseño del port (bookSeries→create por ocurrencia, forPatient→requirePatientAccess, caducidad→appointment_at desnormalizado, bookFromWaitlist→through-engine); el review valida que no queden similares.

## Files to modify (confirmados)

- `packages/db/src/schema/clinical.ts` — tabla `notification`, tabla `appointment_waitlist`, columnas `visit_type`/`series_id`/`series_index` en `appointment` (+ posible columna de sobrecupo en `practitioner_schedule`)
- `packages/db/src/migrations/*` — generadas con `cd packages/db && bun run db:generate` (nunca a mano)
- `packages/api/src/scheduling/{no-show,opportunity,recurrence,waitlist,visit-type,overbooking-policy,slot-release}.ts` + tests
- `packages/api/src/notifications/{templates,schedule-rules,enqueue}.ts` + tests · `packages/api/src/jobs/{close-no-shows,dispatch-notifications}.ts`
- `packages/api/src/patients/duplicate-detection.ts` + test · `packages/api/src/dashboard/{metrics,metrics.test}.ts` · `packages/api/src/routers/{patients,dashboard,notifications,waitlist,appointments,scheduling}.ts`
- `packages/api/src/security/permissions.ts` (solo si sobrecupo trae permiso nuevo) + `bun run sync-rbac`
- `packages/env/src/server.ts` + `.env.example` (`NOTIFICATIONS_TRANSPORT`)
- `package.json` (raíz) — scripts `job:close-no-shows`/`job:dispatch-notifications` con patrón seed (`--env-file=../../apps/server/.env` desde `packages/api`)
- `packages/api/src/seed.ts` (demo: waitlist, notificación, serie) · `packages/api/src/routers/index.ts`
- `apps/web/src/routes/_authenticated/appointments/{avisos,waitlist}.tsx` + `-components/` (serie en wizard, sobrecupo en drawer) + `components/permission-gate.tsx` (del PR) + `nav-permissions.ts` + sidebar
- `AGENTS.md` (regla del repo, al cierre)

## Reuse (de main)

- Motor: `schedule-engine.ts` (`generateDaySlots`, `violatesBuffer`) + `computeAvailabilityForRange` + `appointments.create` (hard-block tx + CONFLICT estructurado + override)
- Seguridad: `permissionProcedure`/`patientScopedProcedure`, `requirePatientAccess`, `requireSiteAccess`, `recordAuditEventSafe`
- Ciclo de vida: `MARKABLE_STATUSES`, transiciones por acción en `appointments.ts` (cancel L775, no-show L904, checked-in L862)
- UX: `SearchSelect`, `Drawer`, `PermissionGate` del PR (archivo pequeño), confirmaciones en dos pasos
- Seed: `createRouterClient` + narrativas existentes

## Steps

- [ ] 0. Materializar PR en `.review/pr1` como referencia (`git worktree add --detach .review/pr1 origin/feat/maestro-agenda-admision`); borrarlo al cierre
- [ ] **Lote 1 — Operación diaria**: portear `no-show.ts` + `close-no-shows.ts` (script `job:close-no-shows` en root package.json con patrón seed: `cd packages/api && bun --env-file=../../apps/server/.env src/jobs/close-no-shows.ts`), `duplicate-detection.ts` + `patients.checkDuplicates` (escapar `%`/`_`), `opportunity.ts` (estados main), `metrics.ts` + endpoint `dashboard.operationalSummary` (permission-aware, sin N+1, `checkedInAt` real). Tests por pieza. **Adversarial review lote 1 → correcciones → commit**
- [ ] **Lote 2 — Avisos outbox**: tabla `notification` (+`appointment_at` desnormalizado) + migración `db:generate`; `templates.ts`/`schedule-rules.ts` tal cual; `enqueue.ts` sin join a slot; `dispatch-notifications.ts` con fix de caducidad; router con `requirePatientAccess` en `forPatient` + auditar `retry`; hooks recordatorio/cancelación/reprogramación en `appointments`; `NOTIFICATIONS_TRANSPORT` en env + `.env.example`; UI bandeja `/appointments/avisos` (+`PermissionGate`, `ROUTE_PERMISSIONS`, sidebar, `routeAccessBeforeLoad`). Tests + tests de hooks. **Review lote 2 → commit**
- [ ] **Lote 3 — Lista de espera**: tabla `appointment_waitlist` (sin `offeredSlotId`); `waitlist.ts` puro tal cual; router con `bookFromWaitlist` vía lógica compartida de `appointments.create` (sin TOCTOU/bypass); compuerta `slot-release` (lead 120 min) al cancelar → ofrecer a waitlist; UI `/appointments/waitlist` con matcher manual. Tests. **Review lote 3 → commit**
- [ ] **Lote 4 — Series + tipo de consulta + sobrecupo**: columnas `visit_type`/`series_id`/`series_index` en `appointment` + `overbooking_limit_per_day` en `practitioner_schedule` (migración); `recurrence.ts`/`visit-type.ts`/`overbooking-policy.ts` puros tal cual; `previewSeries` + reserva secuencial vía `appointments.create` (techo no-atómico con `ponytail:`); `suggestVisitType`; integración del tope en la ruta de override; wizard: toggle serie con preview obligatoria + tipo de consulta sugerido; drawer: diálogo de sobrecupo (solo `appointments.override`). Tests. **Review lote 4 → commit**
- [ ] **Seed por lote**: waitlist de demo, notificación pendiente, serie de ejemplo (narrativas existentes)
- [ ] **Validación final**: `bun run check-types`, `bun x ultracite check`, suite completa con `--env-file` (~405+ tests), `bun run sync-rbac`, `bun run seed -- --clean` (detener `bun run dev` antes de seedear), regenerar `routeTree.gen.ts` (dev server)
- [ ] **Cierre**: `AGENTS.md` (nueva entrada con fecha), borrar `.review/pr1`, `git worktree prune`

## Verification

- Por lote: tests nuevos corren con `bun --env-file=../../apps/server/.env test src/…` desde `packages/api`
- Al cierre: `bun run check-types` (exit 0), `bun x ultracite check` limpio, suite completa (~405+ tests), `bun run sync-rbac` + `bun run seed -- --clean` sin errores (detener `bun run dev` antes de seedear)
- Manual: agendar serie desde el wizard (preview obligatoria), cancelar cita con waitlist activa (oferta de cupo), bandeja de avisos con recordatorio T-24h, job `close-no-shows --dry-run` marca lo esperado, checkDuplicates bloquea documento exacto

## Fuera de alcance (post-port, por si interesan después)

- Panel operativo UI del PR (solo se toma el endpoint)
- Preview de citas huérfanas al editar parrilla (idea de `schedule-change.ts` — requiere diseño sobre el motor v2)
- Proveedor real de SMS/email (interfaz `Transport` ya prevista en el diseño del outbox)
- Pantalla de series gestionadas / cancelación de serie completa (solo se crea la serie; gestión posterior como follow-up)
