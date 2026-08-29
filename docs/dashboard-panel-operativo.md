# Panel operativo — rediseño del Dashboard (`/`)

| Campo | Valor |
|-------|--------|
| Rama | `feat/maestro-agenda-admision` |
| Frontend | `apps/web/src/routes/_authenticated/index.tsx` + `-components/` |
| Backend | `packages/api/src/routers/dashboard.ts` |
| Cálculo puro | `packages/api/src/dashboard/metrics.ts` (+ `metrics.test.ts`) |
| Estado | Implementado y verificado en navegador contra datos reales |

---

## 1. Qué cambió

| Área | Antes | Ahora |
|------|-------|-------|
| Estructura | Un archivo de 704 líneas con listados sueltos | Orquestador + 6 módulos de componentes |
| Datos | 6 llamadas `list` sin agregación, límite 5, sin filtros | **Un endpoint agregado** por sede y fecha |
| Filtros | Ninguno | Sede y fecha en la URL, refresco sin recargar |
| Indicadores | No existían | 6 métricas con comparación, tooltip y navegación |
| Gráfico | No existía | Operación por hora / por especialidad, con hora actual |
| Alertas | Banner amarillo fijo de 2FA | Cola priorizada por severidad, con acción y descarte |
| Permisos | Listados que fallaban sin permiso | Bloques `null` que ocultan el widget |
| Estado técnico | No existía | Comprobación real; lo no comprobable dice «no disponible» |

---

## 2. Endpoint agregado

`dashboard.operationalSummary` — `{ siteId, date }` → 10 bloques.

**Por qué agregado y no una llamada por widget:** el tablero necesita citas,
cupos, bloqueos, profesionales, tareas documentales, cumplimiento y estado
técnico del mismo día. Resolverlo por widget serían ~10 peticiones por carga y
por cada cambio de filtro. `loadDayData` hace tres consultas en paralelo
(citas del día con sus `leftJoin`, cupos del día, y el conteo del mismo día de
la semana anterior para la tendencia) y el resto de bloques se derivan en
memoria.

**Permisos por bloque.** El procedimiento exige `scheduling.read` y alcance de
sede. Dentro, cada bloque comprueba su permiso y devuelve `null` si falta:

| Bloque | Permiso |
|---|---|
| `metrics`, `patientFlow`, `upcoming`, `alerts` | `patients.read` |
| `tasks` | `clinical_documents.read` |
| `compliance` | `rips.read` |
| `hourly`, `specialtyOccupancy`, `clinicalTeam`, `services` | `scheduling.read` |

La UI oculta el widget cuando el bloque es `null`, en vez de mostrar un error
de acceso. Verificado con el rol **Maestro de Agenda** (`scheduling_admin`):
solo ve ocupación, equipo y servicios; no ve métricas, flujo, tareas,
cumplimiento ni alertas.

---

## 3. Reglas de cálculo

Documentadas porque no son obvias y el brief pidió explicitar cualquier
diferencia con las reglas del backend.

- **Ocupación** = reservados / (reservados + libres). **Los bloqueados quedan
  fuera del denominador**: son capacidad retirada, no capacidad
  desaprovechada.
- **Pacientes en espera** = `status = "arrived"` **sin atención abierta**. El
  umbral de demora es de 20 min (constante `WAIT_THRESHOLD_MINUTES`; aún no hay
  parámetro institucional).
- **Tiempo de espera**: `appointment` no guarda un timestamp de llegada; el
  ciclo de vida solo cambia `status`. Mientras la cita siga en sala,
  `updated_at` —que `$onUpdate` refresca en cada `UPDATE`— es el momento en que
  se registró la llegada.
- **No asistieron** no incluye canceladas: son estados distintos.
- **Curva por hora**: cada cita se cuenta en la hora en que está *programada* y
  se clasifica por su estado *actual*. Es lo que se puede afirmar sin un
  histórico de transiciones.
- **Estado del profesional**: una atención abierta manda sobre cualquier otro
  estado; el retraso se marca cuando hay pacientes en sala sobre el umbral y el
  profesional no está atendiendo.
- **Saturación de especialidad** a partir del 85 %.

---

## 4. Honestidad del estado técnico

El brief fue explícito: *«No simules que un servicio está operativo si no existe
información real»*.

| Servicio | Cómo se determina |
|---|---|
| API | Operativa — respondió a esta misma consulta |
| Base de datos | Operativa — las consultas del tablero devolvieron datos |
| RIPS (catálogos SISPRO) | `rips_reference_table.lastSyncedAt`: operativa, degradada o desconocida |
| FHIR / IHCE | **Desconocido** — no existe comprobación de salud en el repositorio |

`healthFromFailures(total, failures)` devuelve `unknown` cuando no hay
registros, en vez de asumir que todo va bien.

---

## 5. Componentes

| Archivo | Responsabilidad |
|---|---|
| `dashboard-model.ts` | Severidades, estados de servicio y equipo, series del gráfico, formatos |
| `dashboard-widgets.tsx` | `DashboardWidget`, skeleton, vacío y error |
| `dashboard-header.tsx` | Encabezado, filtros globales y `QuickActions` |
| `dashboard-metrics.tsx` | Las 6 tarjetas de indicadores |
| `operations-chart.tsx` | Gráfico por hora / especialidad |
| `dashboard-panels.tsx` | Alertas, flujo, ocupación, equipo, tareas, cumplimiento, servicios |

**Gráfico sin librería nueva.** El proyecto no incorpora librería de charts y el
brief pidió no añadir infraestructura innecesaria: está construido con
elementos posicionados y expone **la misma información en una tabla `sr-only`**
para lectores de pantalla.

---

## 6. Banner de 2FA

El banner amarillo permanente se eliminó **solo del Dashboard**: allí aparece
como alerta compacta en «Requiere atención», que es donde el brief lo pedía. En
el resto de rutas el banner sigue, porque ahí no hay cola de alertas que lo
sustituya.

---

## 7. Verificación

| Caso | Resultado |
|---|---|
| Datos reales | Los 10 bloques responden con datos de la base, sin valores escritos en componentes |
| Filtro de fecha | `?date=2026-09-02` → cabecera y métricas cambian sin recargar |
| Filtro de sede | Persiste en la URL y refresca todos los widgets |
| Actualización manual | El botón vuelve a consultar; la marca de hora se actualiza |
| Permisos | `scheduling_admin` ve 3 widgets; no ve métricas, flujo, tareas ni cumplimiento |
| Responsive | Sin desborde horizontal; métricas a 1 columna; acciones rápidas de 44 px |
| Consola | 0 recursos con error en la carga |
| Build | `vite build` correcto en 13 s |

**Tests:** 17 nuevos en `metrics.test.ts` (409 en total, antes 392).

Uno de ellos **encontró un fallo real antes de llegar a producción**:
`buildPatientFlow` contaba al mismo paciente en «en sala» y «en atención» a la
vez cuando tenía una atención abierta, inflando «llegaron». Corregido con el
helper `isWaiting`, aplicado también a las métricas y a la detección de
retrasos.

---

## 8. Pendientes conocidos

- **Filtro por especialidad** en la barra global: el endpoint no lo acepta
  todavía; hoy la especialidad solo se cruza en el gráfico y en el panel de
  ocupación.
- **Tareas operativas sin sede**: `clinical_document`, `service_request` y
  `patient_copy_request` no llevan sede propia, así que ese conteo es
  institucional y no cambia al cambiar de sede. Queda anotado en el código.
- **Responsable y fecha límite** de las tareas se devuelven como `null`: el
  modelo no guarda asignación ni SLA por tarea.
- **Sin tiempo real**: el proyecto no tiene WebSocket ni SSE, así que el
  refresco es por intervalo (60 s) más actualización manual, como pedía el
  brief de no añadir infraestructura.
