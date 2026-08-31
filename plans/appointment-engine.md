# Appointment Engine — Plan

## Contexto

El sistema de citas actual es arcaico: una tabla plana `appointment` + router CRUD con `checkConflicts` opcional (warning, sin protección transaccional). No existen horarios de profesionales, tipos de cita, bloques/time-off, generación de slots, check-in, ni vistas de día/semana. Objetivo: motor de citas estándar de la industria (Epic Cadence / Athena simplificado).

### Decisiones tomadas (respuestas del usuario)

- **Full engine**: horarios semanales + bloques/time-off + tipos de cita + slots + reserva transaccional + check-in + reschedule + vistas Día/Semana/Mes + admin de horarios.
- **Hard-block** en conflictos: la reserva falla; override solo con permiso especial + auditoría.
- **Fuera de alcance**: citas recurrentes (series), waitlist, recordatorios SMS/email.

### Estado actual

- **Tabla** `appointment` (`packages/db/src/schema/clinical.ts:993`): patientId, practitionerId, siteId, serviceUnitId, scheduledAt, durationMinutes (default 30), status (`scheduled|confirmed|cancelled|completed|no-show`), reason, notes, encounterId, createdBy, cancelledAt/Reason.
- **Router** `packages/api/src/routers/appointments.ts`: create/get/list/update/cancel/checkConflicts. Conflictos filtrados en memoria, sin transacción (condición de carrera → doble reserva). Conflicto solo por profesional.
- **UI** `apps/web/src/routes/_authenticated/appointments/index.tsx`: calendario mensual, form manual fecha/hora, warning de conflictos ("confirmar de todos modos"), convertir cita → atención.
- **Transacciones**: patrón `context.db.transaction(async (tx) => ...)` ya usado en `clinical-documents.ts`, `retention-records.ts`, `bootstrap.ts`.

## Arquitectura propuesta

### 1. Esquema (`packages/db/src/schema/clinical.ts`) + migración

```ts
// Tipo de cita (catálogo global)
appointmentType: id, name (unique), defaultDurationMinutes (default 30),
  color (default "#3b82f6"), active (bool, default true), createdAt, updatedAt

// Plantilla semanal recurrente por profesional+sede
practitionerSchedule: id, practitionerId →practitioner, siteId →site,
  serviceUnitId (nullable), weekday (int 0–6, convención JS getDay: 0=Domingo),
  startMinute (min desde medianoche, ej. 480=08:00), endMinute (ej. 1020=17:00),
  slotMinutes (granularidad, default 30), effectiveFrom, effectiveTo (nullable),
  createdAt, updatedAt
// Varias filas por día permiten jornada partida (mañana/tarde). Sin campo lunch.

// Bloques / time-off (vacaciones, reuniones, cierres)
scheduleBlock: id, siteId →site, practitionerId (nullable →practitioner;
  null = bloquea toda la sede), startsAt, endsAt, reason, createdBy,
  createdAt, updatedAt

// appointment: cambios
+ typeId →appointmentType (nullable, compat con datos existentes)
+ checkedInAt (timestamp nullable)
status: se extiende el dominio: scheduled → confirmed → checked-in →
  in-progress → completed | no-show | cancelled (kebab-case, como "no-show" actual)
+ índices: practitioner_schedule (practitionerId, siteId, weekday),
  schedule_block (siteId, startsAt), appointment_type activo
```

Migración con `cd packages/db && bun run db:generate` + `bun run db:migrate` (nunca SQL a mano).

### 2. Motor de horarios — `packages/api/src/services/schedule-engine.ts` (nuevo)

Funciones puras (sin DB, testeables):

- `generateDaySlots({ schedules, blocks, appointments, day, durationMinutes, slotMinutes })` → lista de slots `{ startMinute, endMinute, available }`: slots = plantilla del weekday vigente − bloques solapados − citas activas (scheduled/confirmed/checked-in/in-progress) − citas en curso. Un slot es válido si `[start, start+duration]` cabe completo en una ventana y no solapa nada.
- `findOverlap(aStart, aEnd, list)` — solapamiento half-open `[start, end)`.
- `validateBookingWindow(...)` → errores accionables ("fuera del horario de X", "en bloque: vacaciones", "solapa con cita de Pérez 09:00–09:30").

`# ponytail:` validación de ventana usa hora local del servidor (Colombia UTC-5 sin DST); si se despliega multi-zona, migrar a TZ explícita por sede.

### 3. Router `appointments.ts` — extensión (no endpoints paralelos nuevos)

Reusa create/update/cancel existentes; no se duplica book/reschedule:

- `create`: ahora valida transaccionalmente — dentro de `context.db.transaction`: re-leer citas solapadas + bloques + plantilla del día; fuera de horario/bloque/solapado → `CONFLICT` con detalle (hard-block). Flag `override: boolean` + `overrideReason` exige permiso `appointments.override` (auditar con `recordAuditEventSafe`, `entityType: appointment`). Rechazar `scheduledAt` en pasado (margen 5 min). `typeId` opcional → dura por `defaultDurationMinutes` si no se pasa `durationMinutes`.
- `update`: si cambia `scheduledAt`/`durationMinutes`/`practitionerId`/`siteId` → misma validación transaccional (= reschedule). Estados `checked-in`/`in-progress` editables (p. ej. cambiar profesional); `cancelled`/`completed`/`no-show` siguen bloqueados.
- `checkIn`: `scheduled|confirmed → checked-in`, setea `checkedInAt`. Auditar.
- `markNoShow`: desde `scheduled|confirmed|checked-in` → `no-show`. Requiere `cancelledReason`-like `reason`. Auditar.
- `complete`: `checked-in|in-progress → completed` (cierra agenda manualmente si no hay encounter). Auditar.
- `getAvailableSlots`: input `{ practitionerId, siteId, fromDate, toDate (≤14 días), typeId?, durationMinutes? }` → slots agrupados por día. Lee plantilla vigente (weekday + rango effective), bloques y citas del rango en 3 queries.
- **Eliminar `checkConflicts`** (queda superseded por hard-block; su único consumidor era el form). Actualizar tests.

### 4. Router `scheduling.ts` (nuevo) — `packages/api/src/routers/scheduling.ts`

- `schedules.list` (por practitioner+site), `schedules.create/update/delete` — permiso `scheduling.manage`. Validar startMinute < endMinute, endMinute ≤ 1440.
- `blocks.list` (site + rango fechas), `blocks.create/delete` — `scheduling.manage`.
- `types.list/create/update` (soft: `active=false`) — `scheduling.manage`.
- Exportar en `packages/api/src/index.ts` junto al resto.

### 5. Permisos (`packages/api/src/security/permissions.ts` + mirror web `apps/web/src/lib/permissions.ts`)

- `SCHEDULING_MANAGE: "scheduling.manage"` — admin de horarios/bloques/tipos. Roles: `security_admin`, `reception`.
- `APPOINTMENTS_OVERRIDE: "appointments.override"` — forzar double-booking (audited). Roles: `physician`, `security_admin`.
- Reserva/lectura de citas sigue con `patients.read/write` (reception/physician/nurse ya los tienen; la ruta `/appointments` ya permite ENCOUNTERS/PATIENTS).
- Correr `bun run sync-rbac` tras generar catálogo.

### 6. UI — `apps/web/src/routes/_authenticated/appointments/`

- `index.tsx`: switcher **Día | Semana | Mes** persistido en URL (`?view=day&date=2026-01-15&site=...`).
  - **Día**: columnas por profesional (filtro por sede existente), timeline con slots; click en slot libre → form crear con hora prefijada; click en cita → detalle.
  - **Semana**: grilla de 7 días con chips detallados (hora + paciente + tipo).
  - **Mes**: calendario actual (se conserva).
  - Detalle de cita: acciones **Check-in / No asistió / Completar / Reprogramar** (reprogramar = form con slots del nuevo día, valida igual que crear) + cancelar existente. Badge de estado para los 7 estados.
  - Form de creación: elegir tipo de cita (define duración default) + profesional + fecha → `getAvailableSlots` para elegir hora (fallback manual con hard-block visible si el slot no es válido).
- `settings.tsx` (ruta hija `_authenticated/appointments/settings.tsx`): panel admin con dos secciones — "Horarios por profesional" (SearchSelect de profesional + editor semanal L–D con franjas, vigencia) y "Tipos de cita" (CRUD ligero) + bloques/time-off (rango + motivo, por sede o profesional). `beforeLoad: routeAccessBeforeLoad("/appointments/settings")` → `scheduling.manage` en `nav-permissions.ts`.
- Convenciones: `@tanstack/react-form` + Zod en español, `SearchSelect`, `invalidateQueries()`, tabs en URL, toasts, `rounded-none`.

### 7. Seed (`packages/api/src/seed.ts`)

- Seed de 4–5 `appointment_type` (Consulta nueva 30', Control 20', Procedimiento 45', Urgencia 15'…).
- Plantillas semanales L–V 08:00–12:00 y 14:00–18:00 (slot 30') para los profesionales principales, en la Sede Bogotá Norte.
- Un `schedule_block` de ejemplo (reunión) para probar la resta de disponibilidad.

## Archivos a modificar

| Archivo | Cambio |
| --- | --- |
| `packages/db/src/schema/clinical.ts` | + `appointmentType`, `practitionerSchedule`, `scheduleBlock`; `appointment.typeId`, `appointment.checkedInAt` |
| `packages/db/migrations/` | `bun run db:generate` |
| `packages/api/src/services/schedule-engine.ts` | **nuevo** — generación de slots + validación (funciones puras) |
| `packages/api/src/services/schedule-engine.test.ts` | **nuevo** — tests del motor |
| `packages/api/src/routers/appointments.ts` | create/update hard-block transaccional, `checkIn`, `markNoShow`, `complete`, `getAvailableSlots`, − `checkConflicts` |
| `packages/api/src/routers/appointments.test.ts` | adaptar + casos de conflicto/override |
| `packages/api/src/routers/scheduling.ts` | **nuevo** — schedules/blocks/types |
| `packages/api/src/routers/scheduling.test.ts` | **nuevo** |
| `packages/api/src/index.ts` | exportar `schedulingRouter` |
| `packages/api/src/security/permissions.ts` | + `SCHEDULING_MANAGE`, `APPOINTMENTS_OVERRIDE` + matriz |
| `packages/api/src/seed.ts` | tipos + horarios + bloque demo |
| `apps/web/src/lib/permissions.ts` | mirror de los 2 permisos nuevos |
| `apps/web/src/lib/nav-permissions.ts` | `/appointments/settings` |
| `apps/web/src/routes/_authenticated/appointments/index.tsx` | vistas Día/Semana, slots, check-in/reschedule |
| `apps/web/src/routes/_authenticated/appointments/settings.tsx` | **nuevo** — admin horarios/bloques/tipos |

## Reuso

- `permissionProcedure`/`siteScopedProcedure`/`patientScopedProcedure` — `packages/api/src/security/procedures.ts`
- `requirePatientAccess`/`requireSiteAccess` — `packages/api/src/security/authorize.ts`
- `recordAuditEventSafe`/`recordAuditEvent` — `packages/api/src/security/audit.ts`
- `context.db.transaction` — patrón de `clinical-documents.ts:190`
- `SearchSelect` (`@wellfit-emr/ui`), `SearchSelect` con debounce, modales y patrón de statusConfig de la página actual
- `createRouterClient` + mocks de `test-utils.ts` para tests
- Convenciones UX: tabs en URL con Zod, `invalidateQueries()`, confirmaciones en dos pasos

## Metodología de implementación — Adversarial Review

Implementación por fases con **revisión adversarial al cierre de cada fase** (skill `adversarial-review` de poteto/noodle, adaptada a subagentes nativos de pi — instrucción explícita del usuario, que prevalece sobre la restricción de CLI externa de la skill).

- **Mecanismo**: una única llamada `subagent` con `workflowScript` y `await runs.all([...])` que lanza 3 hijos en paralelo con `agent: "reviewer"` (builtin). Nada de CLIs externos ni shells.
- **Lenses** (cada reviewer ataca exclusivamente desde un lens, prompt con la definición del lens + diff/plan bajo revisión + intent declarado):
  - **Skeptic** — corrección: inputs que rompen, errores tragados, race conditions (crítico en la reserva transaccional), supuestos sin probar.
  - **Architect** — estructura: acoplamiento, violaciones de frontera, supuestos de escala/concurrencia/orden.
  - **Minimalist** — necesidad: qué se puede borrar, abstracciones de un solo uso, flexibilidad sin segundo caso real.
- **Veredicto** (formato de la skill): Intent → Verdict (PASS | CONTESTED | REJECT según severidad/consenso) → Findings ordenados por severidad con file:line → What Went Well → **Lead Judgment** propio (aceptar/rechazar cada finding con rationale; los reviewers son adversariales por diseño — se marcan falsos positivos).
- **Puertas**: si hay findings high-severity con consenso → corregir antes de avanzar de fase y re-revisar solo el delta.
- **Evidencia**: cada veredicto se guarda en `plans/adversarial-reviews/<fase>-<fecha>.md` (markdown, deliverable auditable).
- Cambio grande (200+ líneas, 5+ archivos por fase) → siempre 3 reviewers.

## Pasos

- [ ] 1. Schema: `appointmentType`, `practitionerSchedule`, `scheduleBlock` + campos en `appointment` (`typeId`, `checkedInAt`) → `bun run db:generate` + `db:migrate`
- [ ] 2. Permisos: `scheduling.manage` + `appointments.override` en `permissions.ts` (API + web), matriz de roles, mirror web
- [ ] 3. `schedule-engine.ts` puro: `generateDaySlots`, `findOverlap`, `validateBookingWindow` + tests
- [ ] 4. Router `scheduling.ts`: schedules/blocks/types CRUD con `scheduling.manage` + auditoría
- [ ] 5. `appointments.ts`: create/update hard-block transaccional (+override auditado), `checkIn`, `markNoShow`, `complete`, `getAvailableSlots`; eliminar `checkConflicts`; actualizar `appointments.test.ts` + `priority-routers-scope.test.ts`
- [ ] 6. **Gate — adversarial review fase backend** (schema + engine + routers + permisos): 3 subagentes `reviewer` paralelos (Skeptic/Architect/Minimalist) → veredicto en `plans/adversarial-reviews/`; corregir high-severity antes de continuar
- [ ] 7. Seed: tipos de cita, horarios semanales profesionales, bloque ejemplo; re-ejecutar `sync-rbac`
- [ ] 8. UI `/appointments`: switcher Día/Semana/Mes, booking por slot, acciones check-in/no-show/completar/reprogramar, badges 7 estados
- [ ] 9. UI `/appointments/settings`: editor de plantilla semanal, bloques, tipos
- [ ] 10. **Gate — adversarial review fase UI + integración**: 3 subagentes `reviewer` paralelos sobre el diff completo → veredicto; corregir high-severity
- [ ] 11. `bun run check-types` + `bun x ultracite check` + suite de tests completa

## Verificación

```bash
bun run check-types
bun x ultracite check
cd packages/api && bun --env-file=../../apps/server/.env test \
  src/security/ src/routers/ src/services/ src/ai/ src/clinical-document-policy.test.ts
cd apps/server && bun test src/security/hono-security.test.ts
```

Manual (dev server + seed):

1. Login `physician@wellfit.local` → `/appointments` → vista Día muestra columnas por profesional con slots libres.
2. Crear cita en slot libre → aparece; intentar crear en slot ocupado → error CONFLICT (bloqueado), con override (`physician`) + motivo → crea y audita en `/audit-events`.
3. Login `reception@` → intentar override → FORBIDDEN.
4. Crear bloque time-off mañana → slots de la mañana desaparecen.
5. Check-in de una cita → estado `checked-in`; convertir a atención → flujo actual intacto.
6. Reprogramar cita a otro día → valida horario; cancelar → estado cancelada.
7. `/appointments/settings` → crear tipo (45') y plantilla L–V 8–12; slots respetan duración del tipo.
