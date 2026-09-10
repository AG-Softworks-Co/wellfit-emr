# Estado del sistema — IBT HIS Platform

Medido el **9 de septiembre de 2026** ejecutando el sistema, no leyendo el
código.

Este documento existe porque no había ninguno que contestara «¿qué hace esto
hoy?». `AGENTS.md` lo cuenta en orden cronológico —qué se construyó y cuándo—,
que es un buen historial y un mal mapa: quien llega nuevo tiene que leer 585
líneas de entradas fechadas para saber si el sistema da altas hospitalarias.
Aquí está el estado; allí, cómo se llegó a él.

**Regla de este documento:** solo entra lo que está verificado por una prueba
que se puede volver a ejecutar. Lo que existe en el código pero nadie ha
recorrido va a la sección 5, marcado como tal. Un documento de estado que
mezcla ambas cosas no sirve para decidir nada.

---

## 1. Qué es

Historia clínica electrónica y sistema de información hospitalaria **canonizado
a normativa peruana**, sobre un monorepo Turborepo + Bun: React 19 en el
frontend, oRPC + Hono en la API, SQLite/libSQL con Drizzle, Better Auth con
diez roles clínicos y 28 permisos deny-by-default.

**Los códigos que se pueden escribir son peruanos.** Diagnósticos con la CIE-10
del MINSA, procedimientos con el CPMS (RM 550-2023), geografía con el UBIGEO del
INEI. No queda ninguna tabla de SISPRO ni ningún camino que exporte RIPS: ver
§2.b.

Cubre el circuito ambulatorio completo, urgencias, hospitalización con censo de
camas, y las barreras clínicas que impiden prescribir contra una alergia
declarada.

---

## 2. Lo que se puede hacer de punta a punta

Cada línea de esta tabla tiene detrás un recorrido E2E que la ejerce contra la
pila levantada, con sesiones reales y permisos reales. La columna «evidencia» es
el nombre del recorrido, ejecutable con `bun run e2e` desde `packages/api`.

### Agenda y admisión

| Qué se puede hacer | Evidencia |
|---|---|
| Publicar parrillas de disponibilidad, materializar cupos, cambiar el horario acotando el alcance temporal y desactivar una parrilla sin tocar las citas ya agendadas | `Agenda · cupos, doble reserva y cancelación` (16) |
| Agendar, reprogramar, cancelar y liberar el cupo; sobrecupo con permiso aparte; series de citas; lista de espera | `Agenda · sobrecupo, series, lista de espera y bloqueos` (21) |
| Feriados nacionales calculados (Perú, Ley 31794; Colombia con su ley de traslados) aplicados a todas las sedes de una vez, y bloqueos recurrentes con vista previa | `Agenda · feriados nacionales y bloqueos recurrentes` (31) |
| Ver el día entero como rejilla por profesional, con estado real de cada celda | `Agenda · la rejilla del día por profesional` (16) |
| Trabajar la jornada: sello de hora de llegada, motivo del bloqueo, búsqueda del próximo hueco por especialidad | `Agenda · la consola del día` (16) |
| **Cada oficio ve su propio menú**: el médico pasó de 35 rutas a 13, y tiene su propia pantalla de inicio (`/mi-jornada`) | 14 pruebas de `workspaces.ts` |
| **Cada médico ve lo suyo**: en el menú, las atenciones que atendió y lo que él firmó; en la ficha del paciente, su historial completo | `Clínico · cada médico ve lo suyo` (19) |
| **Cada médico ve su propia agenda**: el alcance lo impone el servidor desde el vínculo usuario↔profesional, no un filtro del cliente | `Agenda · cada médico ve la suya` (10) |
| **Farmacia tiene su propia bandeja**: sin filtrar, la misma pantalla de Prescripciones le contesta la **cola de lo pendiente de despachar**, no lo que ella recetó —que es nada— | `Farmacia · dispensar es un acto con responsable` (20) |
| Un paciente recién registrado aparece en la lista sin haberle agendado nada | `Admisión · el paciente recién registrado` (7) |

### Los padrones oficiales

Lo que decide qué códigos existen. Cada uno tiene su fichero original en
[`resources/peru/origen/`](../resources/peru/PROCEDENCIA.md) con su sha256, y se
carga con `bun run sync-peru-catalogs` —sin red: una siembra no puede depender
de que un portal del Estado esté en pie, y mientras se escribía esto el de
SUSALUD no lo estaba—.

| Padrón | Autoridad | Contenido | Sustituye a |
|---|---|---|---|
| **UBIGEO** | INEI (ODbL) | 25 departamentos · 196 provincias · **1.891 distritos** | `Municipio`, con 1.124 municipios colombianos |
| **CPMS** | MINSA, RM 550-2023 | **11.945 procedimientos** en 4 grupos y 113 subsecciones | `CUPSRips` (13.640 procedimientos de Colombia) |
| **CIE-10** | MINSA | 22 capítulos · 2.051 categorías · **12.639 subcategorías** | la CIE-10 que servía SISPRO |
| **PAIS** | ISO 3166-1 | 249 países con alfa-2 y alfa-3 | `Pais` de SISPRO |
| **ATC/DCI** | OMS · **provisional** | 2.105 principios activos; sostiene las tres barreras clínicas | 165.949 presentaciones del CUM colombiano |

Evidencia: `Padrones peruanos · el código es de aquí` (10 comprobaciones) y 21
pruebas unitarias que leen los ficheros de verdad, no un ejemplo.

**El de sustancias es provisional y lo dice en pantalla.** La clasificación ATC
es de la OMS y no cambia de país, pero *qué* sustancias trae esta lista sí: son
las que conocía el catálogo que hacía de puente, no el petitorio de DIGEMID
(`GAP-MED-001`). Un puente que se presenta como padrón es peor que un hueco.

### Atención clínica

| Qué se puede hacer | Evidencia |
|---|---|
| El circuito clínico completo: admitir, documentar, prescribir, cerrar | `Recorrido clínico completo` (26) |
| Triaje de urgencias, cola y atención, sin colapsar la cola sobre la tabla de citas | `Urgencias · triaje, cola y atención` (12) |
| Censo de camas, traslado entre ubicaciones y alta | `Censo de camas · ocupación, traslado y alta` (14) |
| Traspaso de responsabilidad ED → planta en estructura SBAR, con bandeja del servicio que recibe y aviso al personal | `Traspaso de responsabilidad ED → planta` (21) |

### Barreras clínicas

Estas son las que impiden un daño, no las que registran un dato.

| Qué impide | Evidencia |
|---|---|
| Prescribir un fármaco al que el paciente tiene alergia declarada | `Comprobación de alergia al prescribir` (10) |
| Que una alergia en texto libre se dé por comprobada: se recodifica a ATC con motivo, o se reclasifica | `Recodificación de alergias no comprobables` (12) |
| Prescribir una pareja de fármacos con interacción declarada | `Comprobación de interacciones al prescribir` (8) |
| Superar el techo de dosis diaria declarado | `Comprobación de dosis diaria máxima` (11) |
| **Que quien receta se despache a sí mismo lo recetado**: dispensar exige `pharmacy.dispense`, que no tienen ni el médico ni enfermería | `Farmacia · dispensar es un acto con responsable` (20) |
| **Escribir un código de otro país en la historia**: un procedimiento CUPS o una certeza diagnóstica de la Resolución 2275 se rechazan nombrando el padrón contra el que se comprobó | `Padrones peruanos · el código es de aquí` (10) |
| **Que una entrega quede a nombre de otro**: quien dispensa sale del vínculo usuario→profesional, no del formulario | íd. |

Las tres últimas responden **«no se comprobó»**, nunca «no hay problema», fuera
de lo que el catálogo declara. La diferencia importa: un silencio que parece
aprobación es peor que no tener la barrera.

### Las diez reglas del dominio, atacadas por la API

`R—01` … `R—10` en [`governance/invariantes-clinicas.md`](governance/invariantes-clinicas.md).
No son documentación: cada una tiene un recorrido que **intenta violarla** con
una sesión con permisos y comprueba que el servidor se niega.

| Regla | Evidencia |
|---|---|
| R—01 Una cita no contiene datos clínicos | 8 comprobaciones |
| R—02 Un traslado no cierra el episodio | 12 |
| R—03 Una devolución exige causa clínica tipificada | 13 |
| R—04 / R—05 La admisión es un servicio; el profesional no es de la cita | 11 |
| R—06 La facturación se deriva del acto clínico | 8 |
| R—07 … R—10 | verificadas dentro de los recorridos de barreras clínicas y del censo |

### Seguridad y trazabilidad

| Qué se defiende | Evidencia |
|---|---|
| Deny-by-default: sin permiso explícito, no se pasa | `Límites de acceso · deny-by-default` (8) |
| El portal del paciente no ve expedientes ajenos —ni los de su propia sede— | `Portal del paciente · la puerta sigue cerrada` (11) |
| El padrón no se puede editar desde la aplicación: solo lectura, y se recarga reemplazando el fichero versionado | 2 pruebas de `peru-reference.ts` |
| Cadena de auditoría con hash encadenado; un rechazo deja acta igual que un acierto | dentro de los recorridos anteriores |

---

## 3. Las cifras, verificadas hoy

| Medida | Valor | Cómo se reproduce |
|---|---|---|
| Pruebas unitarias | **1.288 en verde**, 0 fallos (1.271 de API + 17 del frontend) | `bun run test` |
| Recorridos E2E contra la pila | **342 comprobaciones** en 24 recorridos | `cd packages/api && bun run e2e` |
| Recorridos por pantalla | **10 comprobaciones** en 2 pantallas | `cd packages/api && bun run e2e:ui` |
| Invariantes de dominio ejecutables | **9**, 0 incumplimientos sobre la base real | `cd packages/api && bun run invariants` |
| Invariantes clínicas | **10** (`R—01`…`R—10`), atacadas por la API | incluidas en `bun run e2e` |
| Migraciones | 29 | `packages/db/src/migrations` |
| Routers oRPC | 42 | `packages/api/src/routers` |
| Rutas de UI autenticadas | 64 | `apps/web/src/routes/_authenticated` |
| Roles clínicos | **10** (nueve, más farmacia) | `packages/api/src/security/permissions.ts` |
| Permisos | **28**, deny-by-default | íd. |
| Padrones oficiales cargados | **5**, 31.467 entradas | `bun run sync-peru-catalogs` |

**El número que más dice sigue siendo el de las pantallas: 64, y 2 recorridas
desde la interfaz.** Ver sección 5.

---

## 4. Cómo se comprueba todo esto en cinco minutos

```bash
bun run test
```

```bash
cd packages/api && bun run invariants
```

Los dos recorridos que van contra la pila necesitan el servidor levantado
(`bun run dev`) y la base sembrada (`bun run seed`). La siembra carga los
padrones ella sola; para recargarlos sin sembrar:

```bash
bun run sync-peru-catalogs
```


```bash
cd packages/api && bun run e2e:ui && bun run e2e
```

**En ese orden.** El recorrido por pantalla necesita cupos libres del día y el de
API se los gasta; al revés, la pantalla de agendar responde «no hay cupos» y
parece un defecto suyo.

Cuentas de prueba: `seed@ibt-his.local` (administración), `physician@`,
`nurse@`, `reception@`, `scheduling@`, `billing@`, `auditor@`, y `pharmacy@`
—la única que puede dispensar—. Contraseña local `IbtHis2026!`.

**Médicos con agenda propia** —`morales@ibt-his.local` (Dra. Juliana Morales,
Psiquiatría) y `vargas@ibt-his.local` (Dra. Natalia Vargas, Ginecología)—
existen para poder comprobar qué ve cada médico como sí mismo. Las cuentas por
rol prueban permisos; estas prueban **alcance**, que no es lo mismo. Ver
[`arquitectura-de-roles.md`](arquitectura-de-roles.md) §0.

---

## 5. Lo que existe pero no está recorrido

Esto no es una lista de defectos. Es la frontera entre «está construido» y
«está probado que funciona donde lo usa una persona», y conviene no borrarla.

**63 de las 65 pantallas no tienen recorrido propio.** Solo «Nueva atención» y
«Agendar una cita» se ejercen desde la interfaz. Los 296 recorridos E2E van
contra la API: prueban que el servidor sostiene las reglas, no que el formulario
las envíe bien. La diferencia no es teórica —«Nueva atención» estaba rota y
ninguna de las otras cifras lo delataba—, y por eso ese recorrido existe.

**El episodio abierto por farmacia enseña pestañas que no puede abrir.** Llega
a él desde una receta, y ahí ve —además de lo suyo— «Documentos», «Evolución» y
un botón de «Eliminar» que el servidor le niega. No hay fuga: la puerta la
guarda el permiso, como siempre. Pero un menú que ofrece lo que no se puede
abrir enseña a ignorar los avisos, que es el mismo defecto que ya está descrito
para el portal del paciente en [`arquitectura-de-roles.md`](arquitectura-de-roles.md) §4.c.
Se arregla acotando el **espacio de trabajo dentro del episodio**, que hoy no
existe: el menú se acota por rol, el episodio no.

**Routers sin recorrido dedicado**, funcionando pero sin evidencia propia:
`referrals`, `waitlist` (parcial, vía agenda), `notifications`, `aiGovernance`,
`practitionerRoles`, `incapacityCertificates`, `ihceBundles`,
`retentionRecords`, `patientCopyRequests`, `attachments`.

**Los avisos al paciente no los envía nadie.** `resolveTransport()` devuelve
`null` a propósito y los trabajos `close-no-shows` y `dispatch-notifications`
existen como scripts pero no están programados. La agenda promete avisar y no
avisa. Es una decisión declarada, no un olvido: falta proveedor y credenciales,
y fingir un envío sería peor que no hacerlo.

---

## 5.b Qué tan peruano es esto

Se pregunta a menudo, y la respuesta honesta tiene dos mitades.

**Ya es peruano:** documento DNI/CE/PAS/CPP/CNV con sus reglas, **UBIGEO
completo del INEI** —25 departamentos, 196 provincias y 1.891 distritos—,
diagnósticos con la **CIE-10 del MINSA**, procedimientos con el **CPMS**
(RM 550-2023), sexo M/F/I, colegiaturas de los nueve colegios profesionales,
financiadores SIS/EsSalud/EPS, feriados calculados por la Ley 31794, zona
horaria `America/Lima`, formato `es-PE`, las sedes del Complejo Guillermo Kaelin
con su distrito real, y los rótulos y ejemplos de los formularios.

**Lo colombiano ya no está.** El 9 de septiembre de 2026 se retiró el módulo
RIPS entero: 34 tablas de catálogo, ~284k filas de referencia, el generador, el
validador, las exportaciones, sus pantallas y sus tres permisos. Los cuatro
campos del episodio que solo lo alimentaban se retiraron a
`legacy_rips_encounter_reporting` —R—07 no permite hacer desaparecer un dato
clínico, y retirar no es borrar—.

Ese mismo día, en una segunda tanda, se cerró el **residuo de nombres**: las
columnas cuyo contenido ya era peruano y cuya etiqueta seguía sin serlo.
`organization.reps_code` se retiró (RENIPRESS registra al establecimiento, no a
la persona jurídica: el código vive ahora en `site.ipress_code`, que no existía);
`tax_id` pasó a `ruc` **vaciando** el NIT que guardaba en vez de relabelarlo;
`municipality_code` pasó a `ubigeo_code` en sede y paciente; y
`procedure_record.cups_code` pasó a `procedure_code`, que es lo que de verdad
guarda desde que entró el CPMS. También se fueron la tarjeta «RIPS» del panel de
dirección —enlazaba a una ruta borrada y contaba ceros escritos a mano— y los
rótulos «Código CUPS», «Codigo REPS» y «NIT» que veía el clínico. Migración
`0029_peru_canon_identificadores`, escrita a mano, con retirada trazable a
`legacy_colombian_organization_identifiers`.

**Profesión, especialidad, rol y UPSS ya no comparten columna.** Eran cuatro
conceptos en cualquier campo de texto que quedara a mano:
`practitioner_role.role_code` guardaba «Cardiología» para unos y «Farmacia» para
otros, la profesión no llegaba a la base, y `service_unit.service_code` aceptaba
cualquier cadena. Hoy la especialidad sale de
`config/master-data/specialties.v0.yaml` (21 entradas, cada una con su
profesión, `GAP-ESP-001`), la profesión vive en `practitioner.professional_type`
y determina el colegio —una enfermera con CMP se rechaza—, el rol es uno de
`CLINICAL_ROLES`, y la UPSS se valida contra el vocabulario. Migración `0030`.

Con ello se conectaron los tres `isKnown*` que faltaban: los vocabularios de
UPSS, formas farmacéuticas y unidades de dosis **se publicaban y no se hacían
cumplir**. Un desplegable correcto no es una barrera —quien llama a la API no
pasa por el desplegable—, y por eso `CON-EXT` sobrevivió toda la vida del
proyecto. Ahora, además, se guarda el código canónico: validar sin canonizar
deja tantas variantes como manos escribiendo.

**Lo que sigue faltando, y por qué no se inventa:**

| Qué falta | Estado |
|---|---|
| **Petitorio DIGEMID** | El observatorio y el registro sanitario devuelven 403; el PNUME solo se publica como PDF de resolución. El padrón de sustancias se declara **provisional** y lo dice en pantalla (`GAP-MED-001`, `GAP-MED-002`) |
| **RENIPRESS** e **IAFAS** | SUSALUD no respondió: `datos.susalud.gob.pe`, `portal.susalud.gob.pe` y `app12` agotaron el tiempo de espera. Sin ellos, el código IPRESS de una sede no está verificado contra nada y los pagadores se cotejan contra el **esquema** de financiamiento, no contra la aseguradora (`GAP-SUS-002`, `GAP-FIN-001`) |
| **Qué reporta Perú** | Retirado el RIPS, lo que queda abierto es la pregunta, no el código: nadie ha dicho qué exige Perú en su lugar (`GAP-REP-001`) |
| **RUC** | `organization.ruc` valida la **forma** —once dígitos, prefijo 10/15/17/20— y nada más: sin padrón de SUNAT ingerido, un RUC bien formado que no pertenece a nadie pasa (`GAP-SUS-003`) |
| **Plazos de retención** | Los ocho plazos de `retention.ts` vienen de normativa colombiana y no se han cotejado con la peruana. Se dejan **declarados como pendientes** en vez de ajustarlos de memoria: un plazo legal inventado es peor que uno prestado y confesado (`GAP-RET-001`) |

Lo que **no se hará** es rellenar ninguno de esos huecos con datos inventados.
Un código sintético pasa las validaciones y llega al regulador; un hueco
declarado, no.

---

## 6. Lo que deliberadamente no hace

Un sistema clínico se juzga tanto por lo que se niega a hacer como por lo que
hace.

- **No genera RIPS, y ya no puede.** Era normativa colombiana y se retiró
  entero. Lo que queda abierto es qué exige Perú (`GAP-REP-001`).
- **No inventa códigos oficiales.** Códigos MINSA de tipo de documento, códigos
  SUSALUD de régimen, códigos IAFAS: todos `null` mientras no llegue el padrón.
  Un código sintético pasa las validaciones y llega al regulador; un hueco
  declarado, no.
- **No deja escribir un código que el padrón no contiene.** Un procedimiento
  CUPS o una certeza diagnóstica de la Resolución 2275 se rechazan **nombrando
  el padrón** contra el que se comprobó: «código inválido» a secas obliga a
  adivinar contra qué. Desde el 9 de septiembre eso alcanza también al maestro:
  un UBIGEO que el INEI no publica y un NIT colombiano colado por RUC se
  rechazan al dar de alta una sede o una organización.
- **No llama FHIR a lo que no lo es.** `ihce_bundle.bundle_json` guarda JSON
  propio, y la pantalla lo decía «Bundles FHIR/RDA». No hay capa de
  interoperabilidad todavía, y anunciar una que no existe es una afirmación
  falsa en un producto sanitario. La pantalla ahora dice lo que hay.
- **No descarga catálogos en caliente.** Los padrones se cargan de un fichero
  versionado. Un sistema clínico que no arranca porque un portal del Estado está
  caído es un sistema que no arranca — y mientras se escribía esto, el de
  SUSALUD lo estaba.
- **No afirma que un fármaco es seguro.** Fuera de los catálogos declarados
  —once parejas de interacción, quince techos de dosis, todos con
  `reviewedBy: null`— la respuesta es «no se comprobó».
- **No borra.** R—07 lo prohíbe. Lo que se corrige deja rastro de la corrección.

---

## 7. Mapa del código

```
apps/web        React 19 + Vite + TanStack Router (rutas por fichero)
apps/server     Hono, monta el router oRPC y Better Auth
packages/api    routers/     43 routers oRPC — consultan la DB y llaman a lo puro
                clinical/    lógica clínica pura, con su .test.ts al lado
                scheduling/  lógica de agenda pura, íd.
                security/    permisos, alcance horizontal, auditoría
                e2e/         21 recorridos contra la pila levantada
                e2e-ui/      recorridos que pasan por la pantalla
packages/db     esquema Drizzle + 29 migraciones
resources/peru  los padrones oficiales, con su original y su sha256
packages/ui     componentes base
packages/env    variables validadas con Zod en el borde
```

**La convención que sostiene el resto:** la lógica que decide algo vive en un
módulo puro con su prueba al lado; el router consulta la base y la llama. Por eso
hay 1.288 pruebas unitarias que corren en dos segundos sin base de datos.

---

## Referencias

- De dónde sale cada código: [`../resources/peru/PROCEDENCIA.md`](../resources/peru/PROCEDENCIA.md)
- Historial de cómo se llegó aquí: [`../AGENTS.md`](../AGENTS.md)
- Lo que falta y quién lo desbloquea: [`governance/pendientes-mvp.md`](governance/pendientes-mvp.md)
- El plan: [`plan-de-trabajo.md`](plan-de-trabajo.md)
- Las diez reglas: [`governance/invariantes-clinicas.md`](governance/invariantes-clinicas.md)
- Riesgos: [`governance/risk-register.md`](governance/risk-register.md)
- Brechas normativas: [`regulatory/peru/legal-gaps.md`](regulatory/peru/legal-gaps.md)
