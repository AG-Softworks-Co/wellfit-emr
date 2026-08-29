# Agenda de citas — rediseño del módulo `/appointments`

| Campo | Valor |
|-------|--------|
| Rama | `feat/maestro-agenda-admision` |
| Commit base | `2f02234` — *feat(agenda): maestro de agenda y flujo de admisión end-to-end* |
| Frontend | `apps/web/src/routes/_authenticated/appointments/` |
| Backend | `packages/api/src/routers/scheduling.ts`, `packages/api/src/routers/appointments.ts` |
| Ciclo de vida | `packages/api/src/scheduling/appointment-lifecycle.ts` |
| Estado | Implementado y verificado en navegador contra datos reales |

Este documento describe **qué cambió respecto al estado anterior** y por qué. La
referencia funcional viva sigue siendo `AGENTS.md`; aquí queda el detalle del
antes/después y las decisiones de diseño.

---

## 1. Resumen ejecutivo

| Área | Antes | Ahora |
|------|-------|-------|
| `/appointments` | Calendario mensual en un solo archivo de 1392 líneas, formulario de cita embebido, 5 estados con solo color | Consola con 4 vistas (Día/Semana/Mes/Lista), 11 componentes, 6 estados con color + texto + icono |
| Filtros | Sede y profesional, en estado local | Sede, profesional (multi-select), especialidad, modalidad, estado, buscador libre y consultorio; los **estructurales en la URL**, el buscador libre fuera de ella por llevar datos del paciente |
| Detalle de cita | Navegación a otra ruta | Panel lateral sin abandonar el calendario, con acciones e historial |
| Trazabilidad | Creación y cancelación **no** quedaban en el historial de la cita | Traza completa: creación, confirmación, llegada, atención, reprogramación, cancelación y sobrecupo |
| Concurrencia | Sin control: el último en guardar pisaba al anterior | Aviso en pantalla + **bloqueo optimista** con `409 CONFLICT` |
| Sobrecupo | No existía | Implementado con permiso, advertencia de cruces y justificación auditada |
| `/agenda/bloqueos` | Formulario con 4 campos de fecha/hora | Calendario semanal/mensual con selección por arrastre e impacto en vivo |

---

## 2. Endpoints nuevos

Los tres se añadieron porque **no existía equivalente**; ninguno duplica uno ya
presente.

### `scheduling.agendaBoard`

Tablero por rango para las cuatro vistas.

```
input  { siteId, fromDate, toDate, practitionerIds?, specialtyCode?,
         modality?, status?, search?, includeSlots }
output { appointments[], freeSlots[], blocks[], counts }
```

**Por qué:** `dailyWorklist` resuelve un solo día — la vista Semana habría
necesitado 7 llamadas y la de Mes 42. `appointments.list` devuelve la fila cruda
sin nombre de paciente, profesional ni especialidad, lo que obligaría a un N+1
por tarjeta. `agendaBoard` compone todo en una consulta con `leftJoin`.

La búsqueda libre se aplica sobre el resultado ya compuesto porque cubre el
**nombre completo del paciente**, que no existe como columna (se arma con
`patientFullName`).

### `scheduling.agendaPractitioners`

Catálogo del selector múltiple.

```
input  { siteId, fromDate, toDate }
output { practitioners[]: { practitionerId, practitionerName, specialtyCode,
         specialtyName, serviceUnitNames[], modalities[], availableSlots,
         bookedSlots } }
```

**Por qué:** el selector agrupa por especialidad y muestra consultorio,
modalidad y disponibilidad. Esos datos **no viven en `practitioner_role`** (que
solo modela `roleCode`), sino en `availability_slot`. `listAvailablePractitioners`
existía pero solo cuenta cupos libres, sin consultorio ni modalidad.

### `scheduling.appointmentHistory`

```
input  { appointmentId }
output { events[]: { id, actionCode, occurredAt, actorName, resultCode } }
```

**Por qué:** `auditEvents.list` exige el permiso `audit.read`, que el rol
`reception` (Admisión) no tiene. Este procedimiento se conforma con
`patients.read` más el alcance de paciente y sede, y devuelve **solo** los
eventos de esa cita.

### `scheduling.bookOverbooking`

```
input  { patientId, siteId, practitionerId?, serviceUnitId?, scheduledAt,
         durationMinutes, reason, notes?, overbookingReason }
output { appointmentId, conflictingAppointments, scheduledAt }
```

Agenda por encima de la capacidad de la parrilla, sin reclamar un cupo.

- Exige **`scheduling.manage`** además del alcance de paciente y sede.
- Respeta `assertNotInThePast` y `assertPatientHasNoOverlap`: **nunca** duplica
  al mismo paciente en horarios que se cruzan.
- Sí salta la capacidad del profesional, y devuelve cuántas citas suyas se
  cruzan para poder advertirlo.
- La justificación se guarda en `notes` y se audita como
  `scheduling.appointment.overbook`.

---

## 3. Correcciones de trazabilidad

Tres huecos que impedían reconstruir la vida de una cita:

| Procedimiento | Problema | Corrección |
|---|---|---|
| `bookSlot` | Auditaba con `entityId = slotId` | Emite un **segundo** evento `scheduling.appointment.book` con `entityId = appointmentId` |
| `startEncounter` | Auditaba con `entityId = encounterId` | Segundo evento con `entityId = appointmentId` |
| `appointments.cancel` | **No auditaba nada** | Registra `scheduling.appointment.cancel` |

Los eventos originales se conservan: otros consumidores pueden depender de
ellos.

---

## 4. Concurrencia: bloqueo optimista

**Problema:** dos usuarios con la misma cita abierta; el segundo en guardar
pisaba el cambio del primero sin enterarse.

**Solución en dos capas:**

1. **Aviso en pantalla.** El tablero refresca en segundo plano
   (`refetchInterval` 30 s + `refetchOnWindowFocus`). Si el `updatedAt` de la
   cita abierta cambia, aparece *«Otro usuario modificó esta cita»*.
2. **Garantía real.** `updated_at` se refresca solo en cada `UPDATE`
   (`$onUpdate` de Drizzle), así que sirve de token de versión. Estas
   mutaciones aceptan `expectedUpdatedAt` y responden **`409 CONFLICT`** si no
   coincide:
   - `scheduling.setAppointmentStatus`
   - `scheduling.rescheduleAppointment`
   - `appointments.cancel`

La capa 1 es comodidad; la capa 2 es la garantía. React Query pausa
`refetchInterval` con la pestaña oculta, así que **el aviso puede no haber
llegado** — pero el servidor rechaza igual la operación sobre datos viejos.

En el cliente, un `CONFLICT` dispara `invalidate()` para que el usuario vea el
estado real de inmediato.

Cubierto por dos tests en `packages/api/src/routers/appointments.test.ts`; uno
verifica además que **`update` nunca se llama**, es decir que la cita ajena
queda intacta.

---

## 5. Corrección del ciclo de vida

`APPOINTMENT_TRANSITIONS` define `arrived → ["completed"]`, pero el panel de
`/agenda/admision` ofrecía «Marcar no asistió» en estado `arrived`. Al pulsarlo
el backend lo rechazaba y **filtraba los códigos en inglés** al usuario:

> `No es posible pasar la cita de "arrived" a "no-show".`

Corregido en las dos puntas:

- La UI solo ofrece la acción en `scheduled` y `confirmed`, y además exige que
  la hora programada ya haya llegado.
- `appointmentStatusLabel()` traduce los estados en el mensaje de error:
  `de "en sala" a "no asistió"`.

---

## 6. Arquitectura del frontend

`index.tsx` pasó de 1392 líneas monolíticas a un orquestador con 11 componentes:

| Archivo | Responsabilidad |
|---|---|
| `agenda-model.ts` | Estados (color + texto + icono + tooltip), acentos por profesional, utilidades de fecha |
| `agenda-primitives.tsx` | `AppointmentStatusBadge`, `PractitionerAvatar`, `CalendarLegend`, `LoadingState`, `EmptyState`, `ErrorState` |
| `agenda-header.tsx` | `CalendarNavigation`, `AppointmentSummary` |
| `appointment-filters.tsx` | `AppointmentFilters`, `ActiveFilterChips` |
| `professional-multi-select.tsx` | Selector múltiple agrupado por especialidad |
| `time-grid.tsx` | Rejilla horaria de Día y Semana |
| `month-list-views.tsx` | `MonthView`, `ListView` |
| `appointment-card.tsx` | Tarjeta de cita |
| `appointment-detail-drawer.tsx` | Panel lateral con acciones e historial |
| `overbooking-dialog.tsx` | Sobrecupo |

### Decisión visual: estado vs. profesional

El **fondo de la tarjeta comunica el estado**; el profesional se identifica con
una **franja lateral de 3 px y un avatar** de color estable (hash del id, no del
orden de llegada). Usar el color de fondo para el profesional habría hecho
imposible leer el estado de un vistazo.

### Estado en la URL

`?site&date&view&practitioners&specialty&modality&status&unit&selected`

Sobrevive a recargas, back/forward y cambio de vista, y hace los enlaces
compartibles. **La sede no es un filtro removible**: es el alcance obligatorio de
la consulta, así que sobrevive a «Limpiar filtros».

**El buscador libre queda fuera de la URL a propósito.** Acepta nombre y número
de documento del paciente; en la query string acabaría en el historial del
navegador y en el autocompletado de estaciones clínicas compartidas, que es
tratamiento de dato identificable fuera del expediente (Ley 1581 de 2012,
Resolución 1995 de 1999). Vive en estado del componente y se limpia con
«Limpiar filtros». Los filtros estructurales sí son compartibles porque solo
contienen identificadores opacos y códigos de catálogo.

### Otros detalles

- **Citas simultáneas:** hasta 3 carriles paralelos; el resto colapsa en
  «+N citas» desplegable.
- **Vista Día:** una columna por profesional con agenda ese día.
- **Vista Mes:** 3 citas visibles por celda + «+N más»; nunca dibuja todas.
- **Vista Lista:** carga progresiva de 25 en 25.
- **Responsive:** en móvil (<768 px) abre en vista Día para no comprimir siete
  columnas; el panel es drawer con backdrop por debajo de `lg` (1024 px).
- **Accesibilidad:** `aria-label` en cada cita y cada cupo, leyenda con icono +
  texto + color, navegación completa por teclado, indicador de hora actual
  anunciado por lector de pantalla.

---

## 7. Flujo de creación desde un cupo

Al pulsar un cupo libre, Admisión abre **precargada**:

```
/agenda/agendar?slotId&siteId&date&practitionerId&serviceUnitId&specialtyCode&modality
```

El paso 1 (buscador de pacientes) propaga esos parámetros al paso 2, que
inicializa sede, servicio, especialidad, modalidad, profesional, mes, día y cupo
seleccionado. Solo queda escribir el motivo.

---

## 8. Reprogramación

`RescheduleDialog` ahora:

- Exige **motivo** (antes era opcional); queda en el historial.
- Muestra la comparativa **ACTUAL ↔ NUEVA** con fecha, hora, profesional y
  consultorio.
- **Advierte si cambia el profesional**, pidiendo confirmar que el paciente lo
  acepta.
- Avisa de que el paciente se notifica solo después de confirmar.

---

## 9. `/agenda/bloqueos`

Rediseñada en paralelo:

- Rejilla horaria con cupos libres (verde), citas (azul) y bloqueos (trama
  roja).
- **Selección por arrastre** con snap de 15 min; el arrastre se sigue en
  `window` para no perderse al salir de la columna.
- Repetición semanal: crea una excepción por ocurrencia y agrega el impacto de
  todas con `useQueries`.
- Decisión explícita ante citas afectadas: *reubicar antes de bloquear* (bloquea
  el envío) vs. *cancelar y notificar*.
- Vista mensual de densidad con drill-down a la semana.

---

## 10. Etiquetas clínicas centralizadas

Nuevo `apps/web/src/lib/clinical-labels.ts` con `ENCOUNTER_CLASS_LABELS`,
`CARE_MODALITY_LABELS` y `SEX_AT_BIRTH_LABELS`.

Corrige códigos crudos que llegaban a la interfaz (`ambulatory`, `intramural`,
`M`) contra la convención del proyecto: *«etiquetas legibles en español vía maps
locales, nunca códigos crudos»*.

---

## 11. Verificación

Ejecutada en navegador contra la base de desarrollo, no solo compilación.

| Caso | Resultado |
|---|---|
| Ciclo completo de cita | Programada → Confirmada → En sala → atención creada → Atendida |
| Reprogramación | 08:30 → 14:00; el cupo anterior vuelve a quedar libre |
| Cambio de profesional | Advertencia mostrada tras crear una parrilla real para la Dra. Mendoza |
| Motivo obligatorio | Bloquea el envío sin motivo |
| Sobrecupo | Cita creada; `notes` con la justificación y auditoría `overbook` |
| Sobrecupo sin permiso | UI: 0 botones · API: **403 Access denied** |
| Bloqueo optimista | Sello viejo → **409** en las 3 mutaciones; sello correcto → 200 |
| Filtros e indicadores | Combinables, reflejados en la URL, indicadores interactivos |
| Paginación Lista | «Mostrando 3 de 6» → «Ver 3 más» → «Mostrando 6 de 6» |
| Responsive | 375 px vista Día sin desborde · 768 px drawer · 1137 px columna |

**Validaciones:** `biome check` limpio · `tsc --noEmit` limpio en `web` y `api` ·
**392 tests de API pasan** (390 antes + 2 nuevos de bloqueo optimista).

---

## 12. Revisión de seguridad

Ejecutada sobre el diff de la rama. Se verificó que toda consulta usa el query
builder de Drizzle (sin SQL crudo), que `like()` solo recibe literales, que
`practitionerIds` viaja por `inArray()` parametrizado, que la búsqueda se filtra
en JS y no en SQL, y que no hay `dangerouslySetInnerHTML`.

**Autorización de `bookOverbooking`:** el procedimiento exige `scheduling.manage`,
pero el handler llama `requirePatientAccess(..., "write")`, que a su vez ejecuta
`enforcePermission` con `patients.write`. Es decir, `scheduling_admin` —que por
diseño no ve datos de paciente— **no** puede crear citas: queda bloqueado.
La autorización efectiva es `scheduling.manage` ∧ `patients.write` ∧ alcance de
sede ∧ alcance horizontal de paciente, más estricta que la de `bookSlot`.

**Hallazgo corregido — PII en la URL (media).** La primera versión de este
rediseño persistía el buscador libre como `?q=`. Como acepta documento y nombre
del paciente, quedaba expuesto en el historial del navegador de estaciones
compartidas. Corregido: el término vive en estado del componente y no viaja en
la URL. Ver la sección «Estado en la URL».

---

## 13. Pendientes conocidos

- `apps/web/src/routes/_authenticated/appointments/$appointmentId.tsx` tiene un
  aviso de formato por finales de línea **CRLF preexistente**; el archivo no se
  tocó en este trabajo y se dejó fuera del diff a propósito.
- La notificación real al paciente (SMS/email/WhatsApp) al cancelar o
  reprogramar **no existe**: la interfaz lo anuncia, pero no hay canal
  conectado. Es el siguiente paso natural.
- El sobrecupo no persiste un flag propio en `appointment`; se identifica por la
  nota y el evento de auditoría. Si se necesita reporting por sobrecupo habrá
  que añadir la columna y su migración.
