# Plan de trabajo — IBT HIS Platform

Actualizado el **9 de septiembre de 2026**, después de ejecutar el sistema, no
de leer los documentos anteriores.

## Cómo está ordenado

No por módulo ni por esfuerzo, sino por **qué pasa si no se hace**. Un pendiente
que puede dañar a un paciente y uno que incomoda a un desarrollador no compiten
por el mismo sitio, aunque cuesten lo mismo.

Y hay una división anterior a esa: **lo que no depende de nosotros no es trabajo
atrasado**. Los catálogos oficiales bloqueados fuera del equipo van aparte (§5),
porque mezclarlos con lo construible hace que el plan parezca retrasado cuando
lo que está es esperando una firma.

---

## 0. Dónde estamos hoy

| Medida | Valor |
|---|---|
| Pruebas unitarias | **1.288** (1.271 API + 17 frontend), 0 fallos |
| Recorridos E2E contra la pila | **342** comprobaciones en 24 recorridos |
| Recorridos por pantalla | **10** en 2 pantallas de 66 |
| Invariantes de dominio | 9, sin incumplimientos |
| Invariantes clínicas | 10 (`R—01`…`R—10`), atacadas por la API |

**Lo cerrado en esta tanda** (detalle en
[`arquitectura-de-roles.md`](arquitectura-de-roles.md)):

- El **alcance de agenda** lo impone el servidor: una médica ya no puede pedir
  la agenda de otra, y omitir el filtro devuelve lo suyo, no la sede entera.
- El **espacio de trabajo por rol**: el médico pasó de 35 rutas de menú a 13, y
  tiene su propia pantalla de inicio.
- El **alcance clínico**: seis listas que se abrían rotas —Atenciones,
  documentos, órdenes, interconsultas, incapacidades, prescripciones— ahora
  muestran **lo del propio profesional**, con el nombre del paciente en cada
  fila.
- **Un paciente recién registrado se ve.** Se guardaba y no aparecía en la
  lista, que es peor que no guardarse.
- **Farmacia existe como rol.** Dispensar dejó de estar cubierto por el permiso
  clínico general: hoy **un médico ya no puede despachar lo que acaba de
  recetar**, y la entrega queda a nombre de quien entró, no de quien el
  formulario dijera.
- **La terminología es peruana, y lo colombiano ya no está.** Cinco padrones
  oficiales cargados —UBIGEO del INEI, CPMS y CIE-10 del MINSA, países,
  sustancias— y el módulo RIPS retirado entero: 34 tablas, el generador, el
  validador, las exportaciones, sus pantallas y sus tres permisos. Detalle en
  §2.b y en [`../resources/peru/PROCEDENCIA.md`](../resources/peru/PROCEDENCIA.md).
- **GAP-GEO-001 cerrado.** El selector de distrito estaba vacío a propósito
  porque no había padrón. Ahora hay 1.891 distritos del INEI y la residencia del
  paciente baja hasta ese nivel.

---

## 1. Primero: cerrar el hueco entre «funciona» y «funciona en pantalla»

**Por qué esto antes que nada.** 336 comprobaciones atacan la API y **10** pasan
por la interfaz, sobre **66 pantallas**. Esa asimetría ya costó defectos reales
—«Nueva atención» rota, Prescripciones abriéndose con un error— mientras todas
las demás cifras estaban en verde.

Es lo primero porque **no añade superficie**: no hay nada nuevo que mantener, y
cada recorrido que se escribe puede encontrar un defecto que ya existe.

| Orden | Qué | Por qué en este orden |
|---|---|---|
| 1.1 | Recorrido por pantalla de **«Mi jornada»** y del paso a la atención | Es la pantalla nueva y la que más va a usarse; hoy solo está comprobada a mano |
| 1.2 | Recorrido por pantalla de **prescripción** | Ahí vive la barrera de alergia. La barrera está probada en la API; que el formulario la invoque, no |
| 1.3 | Recorrido por pantalla de **admisión y agenda del día** | Donde más manos tocan el sistema, y donde un fallo se nota con el paciente delante |
| 1.4 | Recorridos de API para los routers sin ninguno | `referrals`, `notifications`, `aiGovernance`, `practitionerRoles`, `ihceBundles`, `retentionRecords`, `patientCopyRequests`, `attachments` |

**Criterio de terminado:** un recorrido cuenta cuando **falla al romper el
código que protege**. Un recorrido que pasa siempre no prueba nada — ya ocurrió
cuatro veces en este proyecto y hubo que reescribirlos.

---

## 2. Los roles que faltan, y el trabajo que hoy no tiene dueño

**Este es el que desbloquea probar los flujos por separado**, que es lo que
pediste. **Farmacia está hecha**; quedan tres.

| Rol | API que ya existe | Permiso | Estado |
|---|---|---|---|
| **Farmacia** | `medicationDispenses` (`dispense`, `returnDispense`, `wasteReport`), ruta `/desperdicio` | `pharmacy.dispense` | **hecho** — ver §2.a |
| **Laboratorio** | `serviceRequests` + `diagnosticReport` | `diagnostics.validate` | falta |
| **Imágenes** | `serviceRequests` (misma puerta) | íd., con su catálogo | falta |
| **Coordinador médico** | `dashboard.operationalSummary` | acceso con acta | falta |

Orden de lo que queda:

1. **Laboratorio e imágenes**, que comparten `serviceRequests`. Lo que hace
   falta no es solo el rol sino el **ciclo del resultado**: `solicitada →
   recibida → en proceso → completada → validada`. **`validada` es la que
   importa**: es el estado que hace visible el resultado al médico, y sin él
   «disponible» significaría «existe un número en una máquina».
2. **Coordinador**, que es el que permite quitarle al médico el panel operativo
   sin dejarlo sin pantalla de inicio.

### 2.a Farmacia, hecho el 9 de septiembre de 2026

Detalle en [`arquitectura-de-roles.md`](arquitectura-de-roles.md) §12. En corto:

- **`pharmacy.dispense`**, y el rol `pharmacy` que lo tiene. No lo tienen ni el
  médico ni enfermería: recetar y entregar vuelven a ser dos actos de dos
  personas, que es la barrera entera.
- **Quien dispensa sale del vínculo usuario→profesional**, no del cuerpo de la
  petición. Era el mismo defecto que se corrigió en la agenda: un identificador
  que decide quién eres convierte la firma de un acto en un campo de formulario.
- **Su bandeja es la cola, no su autoría.** Farmacia no receta, así que la regla
  del clínico —«lo mío es lo que firmé»— le habría dejado la pantalla vacía. Sin
  filtrar, Prescripciones le contesta lo que nadie ha despachado en sus sedes, y
  una receta sale de la cola sola en cuanto se entrega.
- **La cuenta `pharmacy@ibt-his.local`**, ligada a un químico farmacéutico
  sembrado aparte de los médicos: no atiende consulta ni tiene parrilla.

**Lo que deja pendiente:** dentro del episodio, farmacia ve pestañas que el
servidor le niega. El espacio de trabajo acota el menú, no el episodio. Ver
[`estado-del-sistema.md`](estado-del-sistema.md) §5.

### 2.b Canonización terminológica, hecha el 9 de septiembre de 2026

**Lo que se cargó**, con su fichero original y su sha256 en
[`../resources/peru/PROCEDENCIA.md`](../resources/peru/PROCEDENCIA.md):

| Padrón | Autoridad | Cifras | Sustituye a |
|---|---|---|---|
| UBIGEO | INEI (ODbL) | 25 · 196 · **1.891** | `Municipio`: 1.124 municipios colombianos |
| CPMS | MINSA, RM 550-2023 | **11.945** procedimientos | `CUPSRips`: 13.640 CUPS |
| CIE-10 | MINSA | **12.639** subcategorías | la CIE-10 de SISPRO |
| PAIS | ISO 3166-1 | 249 | `Pais` de SISPRO |
| ATC/DCI | OMS · provisional | 2.105 sustancias | 165.949 presentaciones del CUM |

**Lo que se retiró:** el módulo RIPS entero —34 tablas de catálogo, ~284k filas,
generador, validador, exportaciones, pantallas y los permisos `rips.read`,
`rips.sync` y `rips.export`—. Los cuatro campos del episodio que solo lo
alimentaban se retiraron a `legacy_rips_encounter_reporting`: R—07 no permite
hacer desaparecer un dato clínico, y retirar no es borrar.

**Y los vocabularios pequeños, que no tenían padrón.** El tipo de diagnóstico se
validaba contra `RIPSTipoDiagnosticoPrincipalVersion2` —la Resolución 2275 de
Colombia—, así que un HIS peruano escribía en la historia el código de otro país.
Ahora salen de `config/master-data/clinical-vocabularies.v0.yaml`, declarados
como **vocabulario operativo interno, no regulatorio**, con códigos en palabras
y no en números: un `01` se lee como código MINSA, un `PRESUNTIVO` no.

**Dos decisiones que conviene conocer:**

- **No hay descarga en caliente.** Los padrones se cargan de ficheros
  versionados. Un sistema clínico que no arranca porque un portal del Estado
  está caído es un sistema que no arranca — y mientras se hacía esto, el de
  SUSALUD lo estaba.
- **El padrón no se edita desde la aplicación.** El router es de solo lectura, y
  hay una prueba que falla el día que alguien añada un `create`. Un padrón al
  que se le pueden añadir filas deja de ser un padrón.

**Lo que sigue faltando, y no depende de nosotros:** RENIPRESS e IAFAS
(SUSALUD no responde), el petitorio de DIGEMID (403 y PDF), y **qué reporta
Perú** en lugar del RIPS. Ver §5.

---

## 3. Lo que hoy deja un rastro falso, o mide mal

| # | Qué | El daño concreto |
|---|---|---|
| 3.1 | **Estados `in_progress` y `ready`** en la cita | Hoy se salta de `arrived` a `completed`: no se sabe si el médico ya entró con el paciente, **no se puede medir el tiempo de atención**, y al recargar la pantalla se pierde el hilo. `ready` lo pondría enfermería al cerrar signos vitales, y debe ser **opcional por especialidad** o la consulta externa sin enfermería quedaría bloqueada |
| 3.2 | **Anulación por error de registro** | Una cita creada con el paciente equivocado solo se puede *cancelar*, y eso escribe «cita cancelada» en la historia de alguien que nunca la tuvo. Hace falta un estado propio — no un `delete`, que R—07 prohíbe |
| 3.3 | **Avisos entre roles** (llegada, listo, orden, resultado, receta, cierre) | Es lo que convierte diez tableros en un sistema. **No hay que construir la bandeja**: `staffAlerts` ya existe con `ALERT_KINDS` extensible y la regla de que un aviso se apaga cuando el hecho deja de ser cierto. Son seis tipos nuevos, no seis bandejas |
| 3.4 | **Posología estructurada en recetas anteriores** | Las 95 previas guardan «1 tableta», que no se puede sumar. Están marcadas `unverifiable` con su motivo, que es honesto pero no comprobable |

---

## 4. La bandeja del médico, que aún no está

La jornada de hoy ya es suya; **su bandeja de trabajo todavía no**. Falta lo que
en los mockups son las columnas de la derecha:

- **Mis pendientes**: resultados sin ver, atenciones sin cerrar, recetas por
  firmar.
- **Las alertas clínicas del paciente en la propia tarjeta** — la alergia
  visible **antes** de entrar, no dentro de la historia.

Va después del bloque 2 porque «resultado disponible» no significa nada mientras
no exista el estado `validada`.

---

## 5. Aparte: lo que espera una firma o un padrón

Nada de esto se resuelve escribiendo código, y **inventar el dato sería peor que
no tenerlo**: un código sintético pasa las validaciones y llega al regulador; un
hueco declarado, no.

Ficha completa en [`governance/pendientes-mvp.md`](governance/pendientes-mvp.md) §1.

| A quién | Qué |
|---|---|
| **Farmacia / dirección médica** | Firmar los catálogos de interacciones y dosis máximas (`GAP-PHARM-002`): once parejas y quince techos con `reviewedBy: null` |
| ~~**Archivo legal + Operaciones**~~ | ~~Padrón **INEI** de provincias y distritos (`GAP-GEO-001`)~~. **Cerrado el 9 de septiembre de 2026**: el padrón está publicado como datos abiertos con licencia ODbL y ya está ingerido |
| **Operaciones + SUSALUD** | Los padrones de **RENIPRESS** (prestadores) e **IAFAS** (financiadores). No es que falte una firma: `datos.susalud.gob.pe`, `portal.susalud.gob.pe` y `app12` **no respondieron**. Sin ellos el código IPRESS de una sede no está verificado contra nada (`GAP-SUS-002`, `GAP-FIN-001`) |
| **Legal** | Códigos MINSA de tipo de documento (`GAP-ID-001`), SUSALUD de régimen (`GAP-FIN-001`), **qué reporta Perú ahora que el RIPS se retiró** (`GAP-REP-001`), colegiatura vigente (`GAP-PRO-001`), plazo de `SIN_DOCUMENTO` (`GAP-ID-002`), vigencia CPP/PTP (`GAP-ID-003`), telemedicina (`GAP-TEL-001`), alcance SUSALUD (`GAP-SUS-001`) |
| **Producto / Operaciones** | Proveedor y credenciales de mensajería. Los avisos al paciente **no los envía nadie**: `resolveTransport()` devuelve `null` a propósito |
| **Dirección médica** | Revisar una por una las alergias antiguas en texto libre. La herramienta existe; el juicio clínico no se automatiza |
| **DIGEMID** | El **petitorio peruano** de medicamentos. El catálogo son 165.873 entradas del CUM colombiano; la comprobación de alergia funciona sobre él porque el ATC es internacional, así que lo que se sustituye es el listado, no la barrera |

---

## 6. Estado de la canonización peruana

**Lo que ya es peruano:** documento DNI/CE/PAS/CPP/CNV, UBIGEO de tres niveles
(25 departamentos), sexo M/F/I, colegiaturas de los nueve colegios, financiadores
SIS/EsSalud/EPS, feriados por Ley 31794, zona horaria `America/Lima`, formato
`es-PE`, sedes del Complejo Guillermo Kaelin, y desde hoy también los **rótulos**
(«Distrito», no «Municipio») y los **ejemplos** de los formularios (móvil de nueve
dígitos, dirección con nomenclatura peruana).

**El residuo colombiano ya no está.** RIPS, SISPRO, CUM y CUPS se retiraron el
9 de septiembre de 2026; los diagnósticos son CIE-10 del MINSA, los
procedimientos CPMS y la geografía UBIGEO del INEI.

El 9 de septiembre se cerró además el **residuo de nombres**: columnas cuyo
contenido ya era peruano y cuya etiqueta seguía sin serlo, que es el peor de los
dos estados —el dato es correcto y nadie lo revisa porque el nombre miente—.

| Antes | Ahora | Cómo |
|---|---|---|
| `organization.reps_code` | *retirada* | El REPS registra a la persona jurídica; RENIPRESS registra al establecimiento. No era la misma columna en otro idioma: el código peruano vive en `site.ipress_code` |
| `organization.tax_id` | `organization.ruc` | Y el NIT de nueve dígitos que guardaba **no se relabeló**: se retiró y la columna quedó vacía. El router valida la forma del RUC (`GAP-SUS-003`) |
| `site.municipality_code` | `site.ubigeo_code` | Y ahora **se valida** contra el padrón del INEI, cosa que antes no ocurría en la sede |
| `patient.municipality_code` | `patient.ubigeo_code` | Se validaba desde que entró el padrón; solo faltaba el nombre |
| `procedure_record.cups_code` | `procedure_record.procedure_code` | Guardaba CPMS desde la 0028. Se nombra por lo que es, no por el catálogo del día |
| *no existía* | `site.ipress_code` | Estaba declarado en `facilities.v0.yaml` y la siembra lo tiraba. Sin él ninguna atención podía identificar su establecimiento ante SUSALUD |
| tarjeta «RIPS» del panel | *eliminada* | Enlazaba a `/rips-exports`, una ruta borrada, y se alimentaba de `const ripsTotal = 0` escrito a mano |
| «Código CUPS», «Codigo REPS», «NIT» | CPMS, IPRESS, RUC | Rótulos que veía el clínico y quien registra sedes cada día |
| «Bundles FHIR/RDA» | «formato propio, todavía no son FHIR» | `bundle_json` guarda JSON propio. Anunciarlo como FHIR era una afirmación falsa en un producto sanitario |
| justificación de `visit_type` | reescrita | Se apoyaba en CUPS, RIPS y «el criterio de las EAPB». El eje es clínico y sigue igual; la razón era prestada (`GAP-AGE-001`) |

Lo hace la migración `0029_peru_canon_identificadores`, escrita a mano como la
0028: lo único que pierde una columna copia antes a
`legacy_colombian_organization_identifiers`.

| Qué queda | Estado |
|---|---|
| `legacy_rips_*` y `legacy_colombian_organization_identifiers` | Tres tablas de legado con lo que se retiró. Nada del dominio activo las lee, y R—07 impide borrarlas |
| Plazos de retención | Siguen siendo los colombianos y **están declarados como tales** (`GAP-RET-001`). Cambiarlos de memoria sería inventarse un plazo legal |
| Comentarios que citan CUPS, RIPS o SISPRO | Se quedan: explican **qué se sustituyó y por qué**. Borrarlos convierte una decisión documentada en una casualidad |

---

## 7. Lo que no está en el plan, y por qué

- **Reescribir `DEVELOPMENT_SPEC.md`.** Es un documento histórico de un encargo
  colombiano y lleva una nota que lo dice. Buena parte de su modelo clínico
  —inmutabilidad con corrección trazable, custodia, reserva— no es colombiana
  sino sanitaria, y sigue siendo el fundamento.
- **Actualizar las cifras de los documentos de agenda antiguos.** Son actas de
  cuándo se hizo cada cosa; cambiarlas convertiría un registro en una foto
  perpetua del presente.
- **Generar RIPS.** No se reabre por necesitarlo, sino por una decisión de
  programa que hoy no existe.
- **Las decisiones P0 abiertas del programa** — modelo ED, triaje Manchester,
  preingreso, nursing vs. documentación médica. Nada de lo construido las toca,
  y así debe seguir hasta que cierren.
  Ver [`governance/mapeo-outlines-hospitalizacion-urgencias.md`](governance/mapeo-outlines-hospitalizacion-urgencias.md).

---

## 8. Cómo trabajar en esto sin tropezar

Aprendido a base de tropezar, en esta misma tanda:

1. **Sembrar con el servidor parado.** `bun run seed --clean` con la API
   sirviendo peticiones falla por el bloqueo de escritura de SQLite. Se para,
   se siembra, se levanta.
2. **Una pasada de E2E por siembra.** Cada pasada consume recursos del demo
   —cierra episodios, ocupa camas, gasta cupos—, así que la segunda seguida
   puede fallar por el estado y no por un defecto. Validación fiable =
   *sembrar → una pasada*.
3. **Reiniciar la API tras tocar un router.** El servidor de desarrollo no
   siempre recarga rutas ni esquemas nuevos, y se depura un fantasma.
4. **Un recorrido que depende del estado de la base es un recorrido roto.** Si
   necesita una cita, que la agende; si necesita un acto sin facturar, que lo
   cree. Ya hubo que rehacer cuatro por esto.

Comandos:

```bash
bun run test
```

```bash
bun run sync-peru-catalogs
```

```bash
cd packages/api && bun run e2e:ui && bun run e2e && bun run invariants
```

Cuentas (contraseña `IbtHis2026!`): `seed@`, `physician@`, `nurse@`,
`reception@`, `scheduling@`, `billing@`, `auditor@`, `security-admin@`,
`support@`, `patient-portal@`, `pharmacy@`, y las dos médicas con agenda propia
`morales@` y `vargas@`.

5. **`e2e:ui` va ANTES que `e2e`, no después.** El recorrido por pantalla
   necesita cupos libres del día y el de API se los gasta. Ejecutados al revés,
   la pantalla de agendar responde «no hay cupos» y parece un defecto suyo.
6. **Una siembra a medias parece completa.** Si el proceso se corta después de
   los pacientes pero antes de `createDoctorAccounts`, la base tiene sus 10
   pacientes y sus 25 atenciones —todo aparenta estar— pero las médicas se
   quedan sin vínculo profesional y el E2E muere con «Access denied». Si un
   recorrido falla por permisos sin que se haya tocado seguridad, cuente los
   vínculos antes de buscar el defecto.
7. **Reiniciar la API de verdad, no confiar en la recarga en caliente.** Una
   comprobación de barrera pasó en verde con la barrera borrada porque el
   servidor seguía sirviendo el código anterior. Un falso verde así sobrevive al
   día que la regla desaparezca.
8. **Un recorrido no puede pedirle al sistema que se contradiga.** El recorrido
   de admisión cogía el primer cupo libre de dentro de una hora y luego exigía
   que cancelar lo devolviera a la agenda — pero la política **retira** a
   propósito un cupo demasiado próximo. Fallaba o no según la hora del día a la
   que se ejecutara, y no había ningún defecto: el recorrido estaba mal escrito.
9. **El rol nuevo no basta: hay que abrir la aplicación con su cuenta.** El de
   farmacia pasó las 343 comprobaciones con dos pantallas que se abrían vacías
   —«Atenciones» y «Prescripciones»—, porque el alcance del clínico se acota por
   autoría y farmacia no firma nada. Ninguna cifra lo delataba. Es el mismo
   defecto de las seis pantallas de la tanda anterior, en su versión silenciosa:
   una lista vacía no da error, parece que no hay trabajo.

---

## Referencias

- Para arrancar una sesión nueva sin perder el hilo: [`prompt-de-continuidad.md`](prompt-de-continuidad.md)
- Qué funciona hoy y con qué evidencia: [`estado-del-sistema.md`](estado-del-sistema.md)
- Roles, alcance y espacio de trabajo: [`arquitectura-de-roles.md`](arquitectura-de-roles.md)
- Inventario de pendientes: [`governance/pendientes-mvp.md`](governance/pendientes-mvp.md)
- Riesgos: [`governance/risk-register.md`](governance/risk-register.md)
- Brechas normativas: [`regulatory/peru/legal-gaps.md`](regulatory/peru/legal-gaps.md)
