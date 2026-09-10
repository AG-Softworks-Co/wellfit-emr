# Arquitectura de roles — IBT HIS Platform

Fases 1 a 6 del encargo: roles, responsabilidades, permisos, mapa de procesos,
estados y navegación. Sin código todavía, salvo lo necesario para demostrar que
el diagnóstico es cierto.

Escrito el **8 de septiembre de 2026** después de medir el sistema, no de
mirarlo.

---

## 0. El diagnóstico, medido

La sospecha era «el médico ve casi lo mismo que el administrador». Lo comprobé
cruzando `ROUTE_PERMISSIONS` (`apps/web/src/lib/nav-permissions.ts`) con las
concesiones de cada rol (`packages/api/src/security/permissions.ts`). De las 42
rutas con regla:

| Rol | Rutas visibles | |
|---|---|---|
| **Auditor** | 37 / 42 | |
| **Médico** | **35 / 42** | ← |
| **Enfermería** | 33 / 42 | |
| Facturación | 21 / 42 | |
| **Administrador de seguridad** | **19 / 42** | ← |
| Portal del paciente | 17 / 42 | |
| Admisión | 17 / 42 | |
| Maestro de agenda | 12 / 42 | |
| Soporte | 7 / 42 | |

**El médico ve casi el doble de sistema que el administrador de seguridad.** No
es una impresión: son 35 rutas contra 19.

Entre lo que hoy tiene en el menú un médico: la consola de **admisión**, la
pantalla de **agendar citas**, el **calendario maestro de todos los
profesionales**, **organizaciones**, **sedes**, **pagadores**, **unidades de
servicio**, **profesionales**, **catálogos** y **desperdicio de farmacia**.

### Y hay algo peor que el menú

El médico **no puede ver su propia agenda**, porque no tiene una.

| Profesional | Cupos publicados | Cuenta para entrar |
|---|---|---|
| Dra. Carolina Mendoza | 1.092 | `seed@` (¡el administrador!) |
| Dra. Isabel Ramírez | 1.092 | `nurse@` |
| Dra. Juliana Morales | 1.092 | — **sin cuenta** — |
| Dra. Natalia Vargas | 1.092 | — **sin cuenta** — |
| Dra. Valentina Suárez | 1.092 | — **sin cuenta** — |
| Dra. Camila Restrepo | 1.092 | — **sin cuenta** — |
| **Dr. Fernando Castillo** | **0** | **`physician@`** |

La única cuenta de médico del sistema apunta a un profesional **sin parrilla**.
Las seis agendas reales pertenecen a profesionales que **no pueden iniciar
sesión**, y la que sale en el mockup —Dra. Carolina Mendoza— es la del
administrador.

Por eso hoy la única forma de ver una jornada completa es **entrar como
administrador y filtrar**. La pantalla ofrece un filtro por profesional porque
no existe la noción de «mi agenda»; el filtro no es una función, es el síntoma.

### Y el filtro no lo impone nadie

Creé dos cuentas de médico ligadas a profesionales **con parrilla** —
`morales@ibt-his.local` (Dra. Juliana Morales, Psiquiatría) y
`vargas@ibt-his.local` (Dra. Natalia Vargas, Ginecología)— y pregunté a la API
como cada una. El resultado, el 8 de septiembre de 2026:

| Lo que pide la Dra. Morales | Lo que recibe |
|---|---|
| su propia agenda | **2 citas** |
| **la agenda de la Dra. Vargas** | **5 citas — se las da, con nombre de paciente** |
| no decir de quién | **13 citas — toda la sede** |

Tres cosas quedan probadas de una vez:

1. **«Mi agenda» funciona** en cuanto el vínculo existe: 2, 5 y 13 son números
   distintos y correctos.
2. **`practitionerId` es un filtro del cliente, no un alcance del servidor.** Un
   médico puede pedir la agenda de otro y el servidor se la entrega.
3. **El valor por defecto es «toda la sede».** Omitir el filtro no devuelve lo
   propio: devuelve todo.

El punto 2 es el que convierte esto en arquitectura y no en maquillaje: por muy
corto que sea el menú, mientras el servidor acepte «enséñame lo de otro» sin
preguntar quién eres, no hay segregación — solo una pantalla que no ofrece el
botón.

**La cuenta `physician@` sigue viendo 0 citas**, y se deja así a propósito: es
quien entrega el traspaso en el recorrido ED→planta, y además documenta el caso
«médico sin parrilla», que también tiene que verse bien.

---

## 1. El error de fondo: dos confusiones

Todo lo anterior sale de mezclar conceptos que no son el mismo.

### 1.a Permiso ≠ responsabilidad

`ROUTE_PERMISSIONS` decide el menú preguntando **«¿tiene permiso?»**. Pero tener
permiso para leer un paciente no significa que administrar la agenda de la sede
sea tu trabajo.

El caso que lo explica solo: **`/facilities/*` exige `facilities.read`**, y
`facilities.read` lo tienen siete de los nueve roles — porque hace falta para
**rellenar un desplegable de sedes**. Consecuencia: siete roles tienen en el
menú las pantallas de *administración* de organizaciones, sedes, pagadores y
profesionales.

> Leer el catálogo de sedes para llenar un `<select>` y abrir la pantalla de
> administración de sedes son dos cosas distintas que hoy comparten permiso.

**Esta sola distinción quita cinco rutas del menú de todos los roles clínicos**,
y es el cambio de mayor efecto por línea tocada de todo este documento.

### 1.b Filtrar ≠ estar asignado

Un filtro parte de «todo» y reduce. Una asignación parte de «lo mío». Producen
pantallas parecidas y sistemas opuestos:

- Con filtro, el estado por defecto es **ver todo**, y olvidarse de filtrar
  enseña la agenda de otro.
- Con asignación, el estado por defecto es **lo mío**, y ver lo de otro es una
  acción deliberada que puede exigir permiso y dejar acta.

Para un médico, «mi agenda» **no es el filtro `practitionerId = yo`**. Es el
alcance por defecto y el único que existe, salvo que su rol añada otro (jefatura,
cobertura de guardia). El endpoint ya acepta `practitionerId`; lo que falta es
que el **servidor lo imponga** desde el vínculo usuario↔profesional en vez de
aceptarlo del cliente.

### 1.c La consecuencia de diseño

Hacen falta **tres ejes**, no uno:

| Eje | Pregunta | Dónde vive | Quién manda |
|---|---|---|---|
| **Permiso** | ¿el servidor lo permite? | `permissions.ts` | seguridad — deny-by-default, no se toca |
| **Espacio de trabajo** | ¿es parte de mi oficio? | nuevo: `workspaces.ts` | producto — decide el menú |
| **Alcance** | ¿de quién es esto? | vínculo usuario↔profesional / sede | el servidor, no el cliente |

Hoy solo existe el primero, y hace de los tres.

**Regla que no cambia:** el espacio de trabajo **nunca** concede nada. Un menú
más corto no es seguridad; la seguridad sigue siendo el permiso en el servidor.
Si el médico escribe la URL de admisión a mano, quien debe negarle no es el menú.

---

## 2. FASE 1 — Roles

### 2.a Lo que hay

Diez roles: `physician`, `nurse`, `reception`, `scheduling_admin`, `billing`,
`auditor`, `security_admin`, `patient_portal`, `support` y —desde el 10 de
septiembre de 2026— **`pharmacy`**. Ver §12.

### 2.b Lo que falta

Tres roles del encargo siguen sin existir — y lo grave es que **el trabajo que
harían sí existe ya en la API**, sin nadie a quien asignárselo:

| Rol que falta | Ya existe en la API | Hoy lo hace |
|---|---|---|
| **Laboratorio** | `serviceRequests` + `diagnosticReport` | cualquiera con permiso clínico |
| **Imágenes** | `serviceRequests` (misma puerta) | íd. |
| **Coordinador médico** | `dashboard.operationalSummary` | nadie con ese encargo |
| ~~**Farmacia**~~ | `medicationDispenses`, ruta `/desperdicio` | **hecho.** Ver §12 |

Un router de dispensación sin rol de farmacia significaba que **la barrera de
quién dispensa no existía**: la guardaba el permiso clínico general, que tienen
médicos y enfermería. Los otros tres siguen igual, y la frase se mantiene aquí
porque describe exactamente lo que le pasa hoy al laboratorio.

### 2.c Rol que propongo añadir y no estaba en la lista

**Jefe de servicio / médico con cobertura.** No es lo mismo que el coordinador:
el coordinador mira indicadores, el jefe de servicio **necesita abrir la agenda
de otro médico** cuando cubre una guardia o una ausencia. Sin este rol, la única
salida a «hoy cubro a la Dra. Morales» es dar permiso administrativo a un
médico, que es exactamente como se llega a 35 de 42.

Es el rol que hace que el eje de **alcance** valga la pena: mismo espacio de
trabajo que el médico, distinto alcance, y **cada vez que mira lo de otro deja
acta**.

---

## 3. FASE 2 — Matriz de responsabilidades

Formato pedido: rol → responsabilidad → módulos → ve → crea → edita → cancela →
aprueba → **no debe ver**.

### Médico

- **Responsabilidad:** atender a los pacientes que tiene asignados y dejar
  constancia clínica de ello.
- **Módulos:** Mi agenda · Mis pacientes · Consulta · Historia clínica · Órdenes
  · Resultados · Recetas · Interconsultas · Mis pendientes.
- **Ve:** sus citas; los pacientes que atiende o ha atendido; la historia clínica
  completa de esos pacientes; los resultados de las órdenes que pidió.
- **Crea:** atención, evolución, diagnóstico, orden, receta, interconsulta,
  referencia, incapacidad.
- **Edita:** su atención mientras esté en borrador. Cerrada, **solo corrige con
  rastro** (R—07: no se borra).
- **Cancela:** sus propias órdenes y recetas antes de que otro servicio las tome.
- **Aprueba:** nada de otros. Firma lo suyo.
- **No debe ver:** admisión, agendar, calendario maestro, disponibilidad y
  bloqueos de otros, organizaciones, sedes, pagadores, unidades, catálogos,
  desperdicio de farmacia, exportaciones, auditoría, usuarios.

### Enfermería

- **Responsabilidad:** preparar al paciente y ejecutar lo indicado.
- **Módulos:** Pacientes por preparar · Signos vitales · Administración de
  medicamentos · Censo de su unidad · Traspasos.
- **Crea:** signos vitales, observaciones, administración de medicamento,
  traspaso.
- **No debe ver:** agendar, calendario maestro, administración de sedes,
  catálogos, facturación. **Ni prescribir**: registrar la administración y
  ordenar el fármaco son actos distintos y hoy comparten `clinical_records.write`.

### Admisión / recepción

- **Responsabilidad:** que el paciente correcto llegue a la cita correcta.
- **Módulos:** Agenda del día de la sede · Agendar · Pacientes · Lista de espera
  · Avisos · Confirmación.
- **Cancela:** citas, con motivo.
- **No debe ver:** historia clínica, diagnósticos, evoluciones, resultados. Ve
  **que** hay una cita, no **de qué** trata.

### Maestro de agenda

- **Responsabilidad:** que haya oferta publicada y correcta.
- **Módulos:** Calendario maestro · Parrillas · Disponibilidad · Bloqueos ·
  Feriados.
- **No debe ver:** el nombre del paciente (ya se cumple: no tiene
  `patients.read`), ni nada clínico.

### Laboratorio · Imágenes *(a crear)*

- **Responsabilidad:** procesar la orden y devolver un resultado validado.
- **Ve:** la orden, el paciente **al que corresponde esa orden**, y el dato
  clínico que la justifica. **No** la historia completa.
- **Aprueba:** la validación del resultado — que es el acto que lo hace visible
  al médico.

### Farmacia *(a crear)*

- **Responsabilidad:** dispensar lo prescrito y registrar lo que salió.
- **Ve:** la receta, el paciente y sus alergias **para poder frenar**. No la
  historia completa.
- **No debe:** modificar la prescripción. Puede rechazarla con motivo, que es
  otra cosa y deja rastro.

### Caja / facturación

- **Ve:** actos clínicos facturables, no su contenido. R—06: la factura se
  **deriva** del acto; caja no lo inventa.
- **No debe ver:** diagnóstico ni evolución.

### Coordinador médico *(a crear)*

- **Ve:** producción, tiempos, ausencias, cancelaciones, ocupación —
  **agregados**.
- **No debe:** editar historia clínica. Y para abrir un caso concreto, **deja
  acta**: mirar un expediente sin atender al paciente es un acceso que hay que
  poder explicar.

### Administrador de agenda ≠ administrador del sistema

El primero administra **oferta**; el segundo, **usuarios, roles, permisos,
auditoría y parámetros**. Ninguno de los dos toca la historia clínica.

---

## 4. FASE 3 — Permisos y espacio de trabajo

### 4.a Lo que hay que partir en dos

| Permiso de hoy | Problema | Propuesta |
|---|---|---|
| `facilities.read` | sirve a la vez para llenar un desplegable y para abrir la administración de sedes | `facilities.read` (catálogo, casi todos) + **`facilities.manage`** (las pantallas de administración) |
| `clinical_records.write` | lo comparten médico y enfermería, así que enfermería podría prescribir | separar **`medication.prescribe`** (médico) de `clinical_records.write` (ambos) |
| `scheduling.read` | da el calendario maestro de **todos** | mantener para el maestro de agenda; el médico no lo necesita: su agenda sale de su vínculo |
| — | no había permiso de dispensación | **`pharmacy.dispense`** — hecho (§12) |
| — | no hay permiso de validación de resultados | **`diagnostics.validate`** |

### 4.b El espacio de trabajo, por rol

Nuevo mapa `WORKSPACES: Record<ClinicalRole, readonly Route[]>`. Decide **el
menú**, nunca el acceso.

| Rol | Su espacio de trabajo | Hoy ve | Propuesto |
|---|---|---|---|
| Médico | Mi agenda, Mis pacientes, Mis pendientes, Consulta, Órdenes, Resultados, Recetas, Interconsultas, Traspasos | 35 | **~9** |
| Enfermería | Por preparar, Signos vitales, Medicación, Censo, Traspasos | 33 | **~6** |
| Admisión | Agenda del día, Agendar, Pacientes, Lista de espera, Avisos | 17 | **~6** |
| Maestro de agenda | Maestro, Disponibilidad, Bloqueos, Feriados | 12 | **~5** |
| Laboratorio | Órdenes, Muestras, Resultados por validar | — | **~4** |
| Farmacia | Recetas pendientes, Dispensación, Desperdicio | — | **4** (hecho) |
| Caja | Por cobrar, Cobradas, Anuladas | 21 | **~5** |
| Coordinador | Operación, Producción, Agenda de profesionales | — | **~4** |
| Admin. sistema | Usuarios, Roles, Auditoría, Catálogos, Parámetros | 19 | **~8** |

### 4.c Y el portal del paciente, que hoy es engañoso

El portal ve en el menú `/patients`, `/encounters` y `/appointments`. La API se
las niega (`assertNotPatientPortalOnly`, con 11 comprobaciones que lo prueban),
así que **no hay fuga** — pero el menú ofrece puertas que llevan a un muro. Un
menú que enseña lo que no se puede abrir enseña al usuario a ignorar los avisos
de permiso.

---

## 5. FASE 4 — Mapa de procesos

Quién hace cada paso y **qué se enciende en la pantalla de quién**. La columna
de la derecha es la que convierte esto en un sistema y no en diez tableros.

| # | Paso | Quién | Estado que deja | A quién se le enciende |
|---|---|---|---|---|
| 1 | Registrar paciente | Admisión | — | — |
| 2 | Agendar | Admisión | cita `programada` | **médico**: aparece en su agenda |
| 3 | Confirmar | Admisión / paciente | `confirmada` | médico |
| 4 | **Llegada** | Admisión | `en sala` | **médico** («ha llegado») y **enfermería** («por preparar») |
| 5 | Preparación y signos | Enfermería | `listo para atención` ← *falta* | **médico** («paciente listo») |
| 6 | **Iniciar atención** | Médico | `en atención` ← *falta* | admisión y enfermería lo ven ocupado |
| 7 | Diagnóstico, plan, evolución | Médico | atención en borrador | — |
| 8 | Ordenar examen | Médico | orden `solicitada` | **laboratorio / imágenes** («nueva orden») |
| 9 | Toma y proceso | Laboratorio | `en proceso` | médico lo ve en curso |
| 10 | **Validar resultado** | Laboratorio | `validado` | **médico** («resultado disponible») |
| 11 | Prescribir | Médico | receta `emitida` | **farmacia** («receta pendiente») |
| 12 | Dispensar | Farmacia | `dispensada` | médico y enfermería |
| 13 | **Cerrar atención** | Médico | cita `atendida` | **caja** («por cobrar») e historia clínica |
| 14 | Cobrar | Caja | `pagada` | — |
| 15 | Seguimiento | Admisión / médico | nueva cita | vuelve al paso 2 |

**El pegamento ya existe y no hay que inventarlo:** `staffAlerts` es
exactamente esta columna derecha. Se construyó para el traspaso ED→planta con
`ALERT_KINDS` extensible y la regla de que **un aviso se apaga cuando el hecho
deja de ser cierto, no cuando alguien lo lee**. Los pasos 4, 5, 8, 10, 11 y 13
son seis tipos de aviso nuevos, no seis bandejas nuevas.

---

## 6. FASE 5 — Estados

### 6.a Cita — lo que hay

```
scheduled ──→ confirmed ──→ arrived ──→ completed
    └──────────────┴──────→ no-show
                                cancelled
```

### 6.b Lo que falta, y por qué importa

**`arrived → completed` en un solo salto.** Hoy no existe «en atención». Eso
tiene tres consecuencias medibles:

1. Nadie sabe si el médico ya entró con el paciente o el paciente sigue sentado.
2. **No se puede medir el tiempo de atención** —solo el de espera, que ya se
   sella con `arrivedAt`—.
3. La pantalla del médico no puede distinguir «me toca» de «lo estoy haciendo»,
   y al recargar pierde el hilo.

Propuesta, respetando la máquina existente:

```
scheduled → confirmed → arrived → ready → in_progress → completed
                                    ▲          │
                          (enfermería)   (médico)
```

- **`ready`** («listo para atención») lo pone enfermería al cerrar signos
  vitales. Es opcional por especialidad: donde no hay preparación,
  `arrived → in_progress` sigue siendo válido, si no la consulta externa sin
  enfermería quedaría bloqueada.
- **`in_progress`** lo pone `startEncounter`, que **ya existe** y hoy deja la
  cita en `arrived`.

### 6.c Los demás ciclos

| Ciclo | Estados | Estado |
|---|---|---|
| Atención | no iniciada → en curso → borrador → finalizada | parcial: existe abierta/cerrada |
| Orden | solicitada → recibida → en proceso → completada → **validada** → cancelada | falta el ciclo |
| Resultado | pendiente → disponible → validado | falta |
| Receta | emitida → pendiente → **dispensada** → cancelada | `medicationDispenses` cubre la dispensación; falta el estado en la receta |

**Lo importante de `validada`:** es el estado que hace visible el resultado al
médico. Sin él, «disponible» significaría «existe un número en una máquina», y
un médico decidiendo sobre un resultado sin validar es un daño, no un retraso.

---

## 7. FASE 6 — Navegación del médico

Su pregunta es **«¿a qué pacientes debo atender y qué tengo que hacer con
ellos?»**. Todo lo que no la conteste, fuera.

```
MI JORNADA
  Mi agenda de hoy          ← por defecto «lo mío», sin filtro de profesional
  Mis pendientes            ← atenciones sin cerrar · resultados sin ver
MIS PACIENTES
  Mis pacientes             ← a quienes atiendo o he atendido
CLÍNICO  (se entra desde el paciente, no desde el menú)
  Consulta actual
  Historia clínica
  Órdenes y resultados
  Prescripciones
  Interconsultas y referencias
  Traspasos
```

**«Historia clínica» no es una entrada de menú.** Se llega a ella desde un
paciente. Un menú que la ofrece suelta obliga a preguntar «¿de quién?», que es
justo lo que el médico ya sabía al hacer clic.

**Sin selector de sede ni de profesional.** Si un médico pasa consulta en dos
sedes, se resuelve por su vínculo, no con un desplegable global.

**Contadores que son acciones, no adorno:** «3 en sala» lleva a esos tres. Un
número que no se puede pulsar obliga a buscar a mano lo que el sistema ya sabe.

---

## 8. Lo que hay que construir, en orden

Ordenado por **daño evitado**, y con lo que ya existe marcado — porque la mitad
de esto es conectar, no construir.

| # | Qué | Por qué primero | Ya existe |
|---|---|---|---|
| 1 | **Cuentas de médico con agenda real** | Sin esto no se puede ni ver el problema ni probar la solución. Hoy la única cuenta de médico no tiene parrilla | vínculo `user_practitioner_link` |
| 2 | ~~**Alcance impuesto por el servidor**~~ | **Hecho el 8 de septiembre de 2026.** Ver §10 | — |
| 3 | **Partir `facilities.read` / `facilities.manage`** | Quita 5 rutas del menú de 7 roles con un cambio pequeño | — |
| 4 | ~~**`WORKSPACES` por rol**~~ | **Hecho.** Ver §11 | — |
| 5 | **Estados `in_progress` y `ready`** | Sin ellos no hay pantalla de atención ni medición | `startEncounter`, `APPOINTMENT_TRANSITIONS` |
| 6 | **Avisos entre roles** (llegada, listo, orden, resultado, receta, cierre) | Es lo que hace que sea un sistema | **`staffAlerts` entero**, extensible |
| 7 | **Roles laboratorio e imágenes** + sus permisos. ~~Farmacia~~: **hecha** (§12) | Ese trabajo no tiene dueño y lo cubre el permiso clínico general | `serviceRequests` |
| 8 | **Workspace del médico** (las 15 pantallas) | Es la consecuencia de 1–6, no el principio | mucho del backend |
| 9 | Coordinador y jefe de servicio con acceso con acta | Cierra la puerta por la que se cuela el permiso administrativo | `dashboard`, auditoría |

**Del 1 al 6 no hay pantallas nuevas**: son el andamiaje sin el cual las
pantallas volverían a ser dibujos. El punto 8 es donde entran los 15 mockups del
médico.

---

## 10. Punto 2, hecho: el alcance lo impone el servidor

### Lo que se construyó

Un permiso nuevo, **`scheduling.view_any_agenda`**, que separa dos cosas que
`scheduling.read` juntaba: un médico necesita leer agenda —la suya— y el
mostrador necesita leerla toda. Compartiendo permiso, el servidor no podía
distinguirlos. Lo tienen Admisión, Maestro de Agenda, Facturación, Auditoría y
Seguridad; **no** lo tiene el médico ni enfermería.

La regla vive en un módulo puro, `packages/api/src/scheduling/agenda-scope.ts`,
con nueve pruebas. Aplicada en los cuatro endpoints que exponen agenda con
nombre de paciente: `dailyWorklist`, `dayBoard`, `appointmentCountsByDay` y
`agendaBoard`.

Dos decisiones que conviene conocer:

- **Omitir el profesional ya no significa «toda la sede».** Era el peor valor
  por defecto posible, porque se llega a él sin querer.
- **Pedir la agenda de otro se rechaza, no se vacía.** Una lista vacía se
  confunde con «ese día no tenía pacientes», que también es información sobre
  otra persona.

### La misma medición de §0, repetida después

| Lo que pide la Dra. Morales | Antes | Ahora |
|---|---|---|
| su propia agenda | 2 citas | 2 citas |
| la agenda de la Dra. Vargas | **5 citas, con nombres** | **rechazado** |
| no decir de quién | **13 citas — toda la sede** | **2 citas — las suyas** |
| Admisión, sin decir de quién | 15 citas | 15 citas — *no cambia* |

Recorrido `Agenda · cada médico ve la suya`, 10 comprobaciones, incluidas las
tres puertas (`dailyWorklist`, `dayBoard`, `agendaBoard`) y la comprobación de
que Admisión **sigue** pudiendo filtrar por cualquiera, que es su trabajo.

### Y en pantalla

Entrando como la Dra. Morales, con el filtro diciendo todavía «Todos los
profesionales», la agenda del día muestra **3 citas, no 18**. El servidor manda
aunque la interfaz aún ofrezca el filtro.

Eso deja a la vista lo que falta: **la pantalla ahora miente un poco**. Ofrece
un selector de sede y un filtro de profesional que para ella no significan nada.
No es un defecto nuevo —es el punto 4, el espacio de trabajo— pero conviene
decirlo: el orden correcto era este, porque un menú corto sobre un servidor
permisivo no es segregación, solo una pantalla que no ofrece el botón.

### Lo que deliberadamente no se tocó

**El panel operativo (`dashboard.operationalSummary`) le sigue mostrando al
médico las 18 citas de la sede.** No se acotó, y no por olvido: ese panel **es**
una herramienta de coordinación, y acotarlo por profesional no lo arregla, lo
convierte en otra cosa. El problema no es su alcance sino que al médico se le
esté enseñando el tablero de un coordinador.

Se arregla en el punto 8 —el médico tendrá su propio panel— y **no antes**:
cerrarle el acceso hoy, sin nada que poner en su lugar, dejaría al médico
aterrizando en una pantalla rota al entrar. Un permiso denegado no es una
pantalla de inicio.

---

## 11. Punto 4, hecho: cada oficio tiene su espacio

### La capa que faltaba

`apps/web/src/lib/workspaces.ts` declara, por rol, **qué pantallas son su
oficio**. El menú pasa ahora dos filtros: `canAccessRoute` —¿lo permite el
servidor?— y `routeInWorkspace` —¿es su trabajo?—. Solo pasa lo que cumple las
dos cosas, y **la segunda nunca añade nada**.

Roles sin espacio declarado —auditoría, soporte— siguen viéndolo todo, y no por
descuido: para ellos **la amplitud es el oficio**, y recortarles el menú sería
quitarles la herramienta. Con varios roles se suma, no se corta.

| Rol | Antes | Ahora |
|---|---|---|
| Médico | 35 rutas | **13** |
| Enfermería | 33 | **8** (perdió `/desperdicio`, que es de farmacia) |
| Farmacia | — | **4** |
| Admisión | 17 | **8** |
| Maestro de agenda | 12 | **5** |

Catorce pruebas, que ahora **sí se ejecutan**: `apps/web` no tenía script de
pruebas y la raíz solo corría `packages/api`. Una prueba que nadie ejecuta es
peor que ninguna, porque además da confianza.

### «Mi jornada»

Pantalla nueva, `/mi-jornada`, y es el inicio del clínico: `/` le redirige allí.

No es la agenda del día con menos botones. **La agenda del día es de
Admisión** —gestiona la oferta de la sede, por eso filtra por profesional,
especialidad y consultorio—. Esta contesta otra pregunta, «¿a quién me toca
atender ahora?», y por eso no tiene ni uno de esos filtros:

- **Sin filtro de profesional.** Lo que decide qué se ve es el vínculo
  usuario→profesional, y lo impone el servidor (§10). La pantalla no pide una
  agenda ajena porque no puede, no porque no ofrezca el botón.
- **Sin selector de sede cuando solo hay una.** Elegir entre una única opción no
  es elegir: es un paso de más antes de ver a tus pacientes. Aparece solo si de
  verdad trabaja en más de una.
- **Una tarjeta destaca a quién le toca.** Una lista de dieciocho pacientes no
  dice por dónde empezar, y quien la mira entre paciente y paciente no tiene
  tiempo de decidirlo.
- **Ordenada por a quién le toca antes, no por hora**: quien ya está en sala va
  primero, con los minutos que lleva esperando.
- **«Iniciar atención» abre el episodio desde aquí.** Mandar al médico a la
  consola de Admisión para hacer lo suyo es justo lo que este trabajo deshace.

Comprobado en pantalla entrando como la Dra. Morales: aterriza en su jornada,
ve 2 citas —las suyas—, pulsa «Iniciar atención» y llega al workspace clínico
sin pasar por ninguna pantalla de otro oficio. Admisión conserva su panel y su
consola, y pierde la administración de sedes que nunca fue suya.

### Su agenda en calendario, y sus prescripciones

**La agenda semanal se reutiliza, no se reescribe.** `/appointments` ya tenía
día/semana/mes/lista con `TimeGrid`; lo que faltaba era que dejara de ser la
pantalla de otro:

- **El filtro de profesional desaparece** para quien solo tiene su agenda. No
  se le oculta por cortesía: el servidor no le deja pedir otra, así que
  ofrecérselo sería un control que solo puede fallar.
- **La sede pasa a ser un rótulo** cuando trabaja en una sola, y se rellena
  sola. Antes el médico abría la agenda en blanco y el primer paso del día era
  contestar una pregunta con una única respuesta posible.
- Quedan los filtros que sí son suyos: especialidad, modalidad, estado y
  búsqueda de paciente.

**Prescripciones estaba rota, y era un caso de lo mismo.** Sin paciente ni
atención, la lista contestaba «Provide patientId or encounterId» y no enseñaba
nada: quien entra por el menú no viene de ningún paciente. La barrera era
correcta en lo que evitaba —un volcado de recetas de toda la institución— y
equivocada en lo que impedía.

Ahora, sin filtro, la lista son **las que ha emitido quien pregunta**, con el
nombre del paciente en la primera columna: una lista de fármacos sin
destinatario obliga a abrir una por una para saber de quién es cada receta.
Medido: la Dra. Morales ve sus dos de Omeprazol, la Dra. Vargas sus dos de
Losartán. El dato es de cada quien.

De paso, `patientFullName` salió de `routers/scheduling.ts`, donde estaba
encerrado, a `clinical/patient-name.ts`: la segunda pantalla que necesitaba
mostrar un nombre iba a escribir su propia versión, y dos formas de componer un
nombre acaban discrepando en el segundo apellido.

### «Lo mío»: seis pantallas que se abrían rotas

Atenciones, documentos clínicos, órdenes, interconsultas, incapacidades y
prescripciones contestaban **«Provide patientId or encounterId»** y no
enseñaban nada. Era el caso normal, no el raro: quien entra por el menú no
viene de ningún paciente.

La barrera era correcta en lo que evitaba —el expediente entero de la
institución— y equivocada en lo que impedía. La respuesta no fue aflojarla sino
darle un alcance.

#### La distinción que lo ordena todo

**«Lo mío» y «lo de mis pacientes» no son lo mismo**, y la primera versión se
equivocó de las dos:

| Dónde | La pregunta | Lo que se ve |
|---|---|---|
| **Menú → Atenciones** | ¿qué tengo yo pendiente? | **las que yo atendí** |
| **Ficha del paciente** | ¿qué le ha pasado a esta persona? | **todo su historial**, con quién lo atendió |

El menú es una bandeja de trabajo. Acotarla por *paciente* —cualquier acto de
alguien que hubiera pasado alguna vez por mi consulta— la llenaba de trabajo de
otros. Pero delante de un paciente la pregunta es otra, y contestarla a medias
sería peor que no contestarla: un médico que no ve la atención de ayer de un
colega decide con menos de lo que hay.

Cada lista se acota por su propia huella de autoría: la atención por
`encounter_participant` —una atención no es de nadie, se atiende entre varios—,
el documento por el autor de **alguna de sus versiones** —un documento
corregido por otro sigue siendo también del primero—, y las demás por su
columna directa: quién lo pidió, quién lo emitió, quién lo recetó.

Medido, con la Dra. Morales y la Dra. Vargas:

| | Morales | Vargas |
|---|---|---|
| atenciones | 7 | 3 |
| documentos clínicos | 3 | 2 |
| órdenes y resultados | 1 | 1 |
| interconsultas | 1 | **0** |
| incapacidades | 1 | **0** |
| prescripciones | 2 | 2 |

Y en la ficha, el historial completo sigue ahí: Miguel Ángel Torres muestra sus
3 atenciones aunque la Dra. Morales no las atendiera todas.

#### Un filtro que dejó de filtrar en silencio

La versión intermedia —la que acotaba por paciente— **parecía correcta y
devolvía 10 y 10**. Al recorrer `encounter` por fuera y por dentro, la
correlación se comparaba consigo misma —`encounter.patient_id =
encounter.patient_id`— y salía siempre cierta. Se vio cruzando la respuesta de
la API con la base, no leyendo el código.

La lección: este alcance vive en **SQL** y no se puede probar con una unidad.
Por eso el recorrido `Clínico · cada médico ve lo suyo` (19 comprobaciones) va
contra la pila, y una de ellas exige que una médica vea **cero** donde la otra
ve varias — si el filtro se rompiera otra vez, ese cero se convertiría en el
total.

#### Cada fila dice de quién es

En Documentos salía el identificador crudo del paciente (`f369f5de…`); en
interconsultas e incapacidades no salía nada, y había que abrirlas una por una.

#### Lo que no se aflojó

`encounters/list` sin alcance ya no se rechaza, se acota. El recorrido de
deny-by-default sigue defendiendo lo que importa, ahora de dos maneras: que a
un profesional se le conteste algo **acotado** —no la institución entera— y que
a quien no es profesional se le siga negando, porque para él no existe «lo
suyo».

### Lo que esto deja pendiente

El panel operativo sigue existiendo para quien coordina, que es de quien es. Lo
que falta del punto 8 es lo que aún no tiene el médico: **sus pendientes**
—resultados sin ver, atenciones sin cerrar— y las alertas clínicas del paciente
en la propia tarjeta. La jornada de hoy ya es suya; su bandeja de trabajo
todavía no.

---

## 12. Punto 7, primera parte: farmacia

Hecho el **9 de septiembre de 2026**. Recorrido `Farmacia · dispensar es un
acto con responsable (R—03)`, 20 comprobaciones.

### La barrera que no existía

Dispensar lo guardaba `clinical_records.write`, que tienen médico y enfermería.
Dicho sin rodeos: **quien firmaba una receta podía despacharla él mismo**, y el
sistema lo registraba sin distinguirlo de una entrega hecha por farmacia.

Ahora hay un permiso propio, **`pharmacy.dispense`**, y un rol que lo tiene. No
lo tiene nadie más — tampoco el administrador de seguridad, que administra
usuarios y no medicamentos.

Sus concesiones son deliberadamente cortas: `patients.read`, `encounters.read`,
`clinical_records.read`, `facilities.read` y `pharmacy.dispense`. Lee **para
poder frenar** —la receta y las alergias del paciente— y no escribe nada
clínico: sin `patients.write`, sin `encounters.write`, sin
`clinical_documents.read`. La historia completa no hace falta para entregar un
frasco.

> **Un detalle que parece un aflojamiento y no lo es.** `dispense` pedía
> `requireEncounterAccess(..., "write")`, y ahora pide `"read"`. Lo que autoriza
> la entrega es `pharmacy.dispense`; exigir además escritura de episodio
> obligaría a darle a farmacia permiso para corregir la atención de otro. El
> alcance por sede, el alcance por paciente y la puerta cerrada al portal se
> comprueban exactamente igual que antes.

### Y quién dispensa

`dispensedBy` y `returnedBy` **salieron del input**. Los ponía el cliente, así
que cualquiera podía imputar una entrega a un colega: la firma de un acto era un
desplegable. Ahora salen del vínculo usuario→profesional, como la agenda.

Una cuenta sin vínculo tiene el permiso y aun así no puede dispensar, y el
mensaje lo dice: *«una dispensación sin responsable no se puede registrar»*. La
siembra lo comprueba al sembrar, para que el fallo salga ahí y no delante de un
paciente.

### La bandeja de farmacia no es su autoría, es la cola

Aquí estuvo el hallazgo del día, y **no salió de leer código sino de entrar con
la cuenta**: con el rol ya construido y las 343 comprobaciones en verde,
farmacia aterrizaba en dos pantallas **vacías**.

La causa es exacta. El alcance «lo mío» de la tanda anterior se acota por
**huella de autoría** —lo que firmé, pedí, receté—, y farmacia no firma nada:
no receta, no atiende. Aplicarle la regla del clínico le devolvía cero.

Es el mismo defecto de las seis pantallas que se abrían rotas, en su versión
peligrosa: aquella contestaba un error visible; esta contesta una lista vacía,
que se lee como **«no hay trabajo»**.

| Dónde | La pregunta | Lo que ve el clínico | Lo que ve farmacia |
|---|---|---|---|
| **Menú → Prescripciones** | ¿qué tengo pendiente? | las que **él** recetó | **las que nadie ha despachado** |
| **Ficha / episodio** | ¿qué le pasa a esta persona? | todo el historial | la receta que va a entregar |

`pendingDispenseCondition` en `clinical/own-clinical-work.ts`: recetas sin
ninguna dispensación, en las sedes a las que alcanza el usuario. El alcance por
sede no es cosmético — sin él la cola sería la de la institución entera y un
mostrador vería el trabajo de otro.

Y **la cola se vacía sola**: despachada la receta, sale sin que nadie la marque.
Es la misma regla de `staffAlerts` —un aviso se apaga cuando el hecho deja de
ser cierto, no cuando alguien lo lee—.

> Como el resto del alcance, esto vive en **SQL** y no se puede probar con una
> unidad. Se comprobó rompiéndolo: con la condición desactivada, la receta
> recién despachada sigue en la cola y el recorrido **falla**. Lo mismo con el
> permiso: concediendo `pharmacy.dispense` al médico, la comprobación «la médica
> que prescribe no puede dispensar lo que acaba de recetar» pasa a fallar.

### «Atenciones» no está en su menú, y es a propósito

El permiso se la deja abrir, pero esa lista contesta «qué he atendido yo».
Ofrecérsela en el menú la llevaría otra vez a una pantalla vacía. Su espacio de
trabajo son cuatro entradas —Pacientes, Prescripciones, Desperdicio, y la
seguridad de su cuenta— y su inicio es el desperdicio, que es el indicador que
trabaja a diario. Enfermería, de paso, **pierde** `/desperdicio`: lo tenía
porque no había nadie más a quien dárselo.

### Lo que esto deja pendiente

**Dentro del episodio no hay espacio de trabajo.** Farmacia llega desde una
receta y ve pestañas que el servidor le niega —Documentos, Evolución— y un botón
de «Eliminar» que no puede usar. No hay fuga; hay un menú que enseña puertas
cerradas, que es el defecto ya descrito en §4.c para el portal del paciente. El
menú se acota por rol; el episodio, todavía no.

---

## 9. Lo que no cambia

- **La seguridad sigue en el servidor.** El espacio de trabajo acorta menús; no
  concede ni niega. Todo lo que hoy protege `permissionProcedure`,
  `requireSiteAccess` y `requirePatientAccess` sigue igual, y las 8
  comprobaciones de `Límites de acceso · deny-by-default` deben seguir en verde
  después de cada paso.
- **R—07 sigue prohibiendo borrar.** Un menú más corto no cambia qué se guarda.
- **Las decisiones P0 abiertas del programa** —modelo ED, Manchester,
  preingreso, SoR— no se tocan.

---

## Referencias

- Qué funciona hoy: [`estado-del-sistema.md`](estado-del-sistema.md)
- El plan general: [`plan-de-trabajo.md`](plan-de-trabajo.md)
- Reglas del dominio: [`governance/invariantes-clinicas.md`](governance/invariantes-clinicas.md)
- Matriz RBAC vigente: [`governance/security-rbac-matrix.md`](governance/security-rbac-matrix.md)
