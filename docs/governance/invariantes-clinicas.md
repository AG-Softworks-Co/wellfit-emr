# Invariantes clínicas · estado verificado

Estado de las diez reglas del modelo, con la evidencia concreta en el código.
Cada veredicto se comprobó leyendo la implementación y ejecutando sus pruebas,
no a partir de la intención del diseño.

Última verificación: **5 de septiembre de 2026** · 959 pruebas en verde y 154
comprobaciones E2E contra la pila levantada.

| Regla | Enunciado | Estado |
| --- | --- | --- |
| R—01 | Una cita no contiene datos clínicos | Parcial |
| R—02 | Un traslado nunca cierra un episodio | Cumple |
| R—03 | Una devolución exige causa clínica tipificada | Cumple |
| R—04 | La admisión es un servicio, no un tipo de episodio | Cumple |
| R—05 | El profesional es independiente de la cita | Cumple |
| R—06 | La facturación se deriva del acto clínico | Cumple |
| R—07 | El registro clínico es inmutable y auditable | Cumple |
| R—08 | No se prescribe contra una alergia activa sin justificación | Cumple |
| R—09 | No se prescribe contra una interacción grave sin justificación | Cumple en mecanismo |
| R—10 | No se prescribe por encima de la dosis diaria máxima sin justificación | Cumple en mecanismo |

---

## R—01 · Una cita no contiene datos clínicos — Parcial

**Ejercida contra la pila real:** `packages/api/src/e2e/appointment-boundary.e2e.ts`
(8 comprobaciones). El recorrido la trata como lo que es —parcial—: comprueba
que la frontera **se mide**, no que se impida. La mitad de sus comprobaciones son
de lo contrario: que cuatro notas administrativas legítimas **no** salten, y que
un analito fuera de la lista declarada tampoco lo haga. Un detector que marca de
más se aprende a ignorar igual que uno que no marca nada, y entonces la medición
deja de medir.

**Qué hay.** La frontera está declarada y es medible. El campo se llama «Nota
administrativa», la sección que lo contiene ya no se llama «Observaciones»
—colisionaba con la pestaña clínica del mismo nombre— y el texto explica que lo
escrito ahí no se versiona ni se firma.

`detectClinicalContent` reconoce cuatro patrones de alta precisión —código
CIE-10, signos vitales con etiqueta, dosis con frecuencia o vía, resultado de
laboratorio con analito y valor— y el aviso dice **en qué pestaña** va cada
dato. Cuando la señal salta al guardar queda un evento de auditoría
(`scheduling.appointment.clinical_note_detected`).

**Qué falta para «cumple».** El aviso no bloquea. Es una decisión deliberada
—filtrar texto libre por heurística acabaría rechazando notas administrativas
legítimas y la reacción sería redactarlas peor— pero significa que la regla se
mide, no se impone.

- `packages/api/src/scheduling/appointment-boundary.ts`
- `packages/api/src/scheduling/appointment-boundary.test.ts` (14 pruebas, la
  mitad dedicadas a que **no** marque texto administrativo)
- `apps/web/src/components/appointment-note-field.tsx`

## R—02 · Un traslado nunca cierra un episodio — Cumple

**Ejercida contra la pila real** desde el 5 de septiembre:
`packages/api/src/e2e/encounter-transfer.e2e.ts` (12 comprobaciones). Hasta
entonces solo la fijaba una prueba de integración que construye su propio
esquema y llama a la función directamente; el recorrido pasa por HTTP, por la
sesión, por la autorización por sede y por la transacción de verdad.

Traslado y alta son operaciones distintas, con validaciones distintas y nombres
distintos. `validateTransfer` rechaza operar sobre un episodio cerrado, y la
única operación autorizada a escribir `ended_at` es el alta.

Fijado contra SQLite real, no solo sobre lógica pura: tras un traslado el
episodio sigue `in-progress` con `ended_at` nulo, la línea de tiempo no tiene
hueco, las camas cambian de estado y dos traslados dejan exactamente un tramo
abierto.

- `packages/api/src/clinical/encounter-transfer.ts`
- `packages/api/src/clinical/encounter-transfer.integration.test.ts` (5 pruebas)
- `packages/api/src/routers/discharge.ts`

## R—03 · Una devolución exige causa clínica tipificada — Cumple

**Ejercida contra la pila real:** `packages/api/src/e2e/medication-dispense.e2e.ts`
(8 comprobaciones). Comprueba lo que la prueba de lógica pura no puede: que el
catálogo que **sirve la API** es el mismo que declara el YAML, y que el rechazo
llega hasta quien devuelve.

El catálogo `medication-return-reasons.v0.yaml` declara ocho causas clínicas y
`policy: NO_ADMINISTRATIVE_CAUSE`. El cargador rechaza al arrancar cualquier
causa que parezca administrativa (reagendamiento, cambio de cita, cierre de
episodio), así que la regla no depende de que nadie añada una por descuido.

El formulario **no ofrece campo libre de motivo**: solo causas del catálogo. La
forma de impedir una devolución sin causa clínica es no ofrecerla.

Refuerzo relacionado: el alta advierte sobre dispensaciones abiertas pero no
bloquea, porque bloquear obligaría a devolver para poder dar de alta — que es
justo la presión que produce devoluciones administrativas.

- `config/master-data/medication-return-reasons.v0.yaml`
- `packages/api/src/master-data/demographics.ts` (guarda `FORBIDDEN_ADMIN_CAUSE`)
- `packages/api/src/clinical/medication-dispense.test.ts`

## R—04 · La admisión es un servicio, no un tipo de episodio — Cumple

**Ejercida contra la pila real:** `packages/api/src/e2e/admission-and-practitioner.e2e.ts`
(11 comprobaciones, compartidas con R—05). Ingresa un episodio a otra unidad con
clase `IMP` y comprueba que **el identificador del episodio no cambia**: cambia
el nivel de atención y el sitio, no la historia. Y que `ADMISION`,
`HOSPITALIZACION` e `INGRESO` se rechazan como clase por la API, no solo por el
tipo.

El episodio lleva `encounterClass` FHIR (AMB/EMER/IMP/OBSENC) y `serviceUnitId`
por separado, así que hospitalizar no crea un episodio de otra naturaleza: es
un traslado a una unidad con otro nivel de atención, sobre el mismo episodio.

Ahora hay pruebas que lo fijan. Comprueban que las clases siguen siendo cuatro
niveles de atención y no destinos administrativos, que `ADMISION`,
`HOSPITALIZACION` o `INGRESO` se rechazan como clase, que una clase inventada
se ignora en vez de escribirse, y —lo más fuerte— que el contrato del plan de
traslado **no expone ningún campo capaz de cerrar el episodio**: para que un
traslado cerrara uno habría que cambiar el tipo, no solo la implementación.

- `packages/api/src/clinical/admission-as-service.test.ts` (7 pruebas)

## R—05 · El profesional es independiente de la cita — Cumple

**Ejercida contra la pila real** en el mismo recorrido que R—04, y contra el
defecto que la invariante registra: reserva un cupo con profesional, reagenda a
un **cupo de servicio** —`practitionerId` nulo— y comprueba que la cita conserva
su profesional en vez de quedarse en `NULL`. También que cancelar devuelve el
cupo a la agenda: si no lo hiciera, cada ejecución consumiría agenda real.

`resolveReschedulePractitionerId` arrastra el profesional actual al reagendar
en lugar de dejar que un cupo de servicio —cuyo `practitionerId` es nulo—
escriba NULL en la cita. Ese defecto existía y era silencioso: la cita quedaba
sin profesional y rompía la generación de reportes aguas abajo.
`assertPractitionerHasNoOverlap` se aplica tanto al reagendar como en series.

- `packages/api/src/routers/scheduling.ts`

## R—06 · La facturación se deriva del acto clínico — Cumple

**Ejercida contra la pila real:** `packages/api/src/e2e/billing-link.e2e.ts`
(8 comprobaciones), con dos sesiones distintas —el médico lee la historia, el
facturador crea la línea— porque esa separación es parte de la regla.

**El recorrido encontró que la regla no se podía cumplir.** `billingItems.create`
exigía acceso de **escritura** al episodio, que reclama `patients.write` y
`encounters.write`. El rol de facturación no tiene ninguno de los dos; el rol que
sí los tiene no tiene `billing.write`. **Ningún rol real podía facturar**: lo
único que lo lograba era la cuenta demo multirol del seed, y como las filas de
facturación del seed se escriben directas a la base, nadie lo había notado.
Adjuntar una línea de factura no es escribir historia clínica: el alcance ahora
se comprueba por **lectura** —misma sede, mismo paciente autorizado— y el
permiso sigue siendo `billing.write`. Fijado por dos pruebas en
`priority-routers-scope.test.ts`: una comprueba que facturación llega al
manejador, la otra que quien no tiene `billing.write` sigue sin pasar.

**Corrección a una versión anterior de este documento.** Se afirmó aquí que los
ítems «no se derivan de diagnósticos, procedimientos ni dispensaciones». Era
inexacto: la pantalla ya ofrecía elegir el acto de origen —procedimiento,
medicamento con código ATC u orden de servicio— y rellenaba el tipo y el código
a partir de él. Lo que faltaba no era la derivación sino su **verificación**.

**Qué había.** `service_id` se guardaba tal como llegaba, sin comprobar nada.
Una línea podía apuntar a un acto de otro episodio, a uno inexistente, o llevar
un código distinto al del acto, y nada lo señalaba.

**Qué hay ahora.** El servidor recalcula los actos del episodio —no confía en la
lista que envía el cliente, porque entonces bastaría con enviar otra— y rechaza
tres afirmaciones falsas: acto que no pertenece al episodio, tipo que no
corresponde y código que diverge del acto.

La ausencia de vínculo **no** se rechaza. Hay cobros legítimos sin acto clínico
—una estancia, un insumo— y exigir uno empujaría a colgar la línea del acto que
estuviera a mano, que es peor que no tener vínculo. Se reporta en su lugar.

`billingItems.reconcile` responde las dos preguntas que faltaban: qué se
registró y nadie cobró —dinero que la institución pierde sin enterarse— y qué
se cobró sin respaldo en la historia. La comparación es por acto y no por
código: dos procedimientos iguales el mismo día son dos actos, y agrupar por
código haría invisible el segundo.

- `packages/api/src/billing/act-reconciliation.ts`
- `packages/api/src/billing/act-reconciliation.test.ts` (14 pruebas)
- `packages/api/src/routers/billing-items.ts` (`assertActLink`, `reconcile`)
- `apps/web/src/components/billing-reconciliation-panel.tsx`

## R—07 · El registro clínico es inmutable y auditable — Cumple

Diagnósticos, observaciones, procedimientos, alergias e interconsultas escriben
una revisión inmutable en cada cambio, encadenada por hash SHA-256.
`verifyRevisionChain` detecta por separado editar una revisión pasada, borrar
una intermedia y reordenar o insertar; el índice único
`(entity_type, entity_id, revision_no)` cierra la cuarta vía. Los documentos
clínicos ya tenían su propio versionado con firma.

**Corregir** exige motivo, comprobado antes del UPDATE, y la revisión se escribe
en la misma transacción que el cambio.

**Transicionar no es corregir.** Responder una interconsulta avanza un flujo;
pedir ahí un «motivo de la corrección» obligaría a inventar una justificación
que no existe y llenaría el historial de texto vacío. El motivo lo redacta el
sistema («Cambio de estado: Solicitada → Respondida») y el resumen no dice «se
corrigió». Los estados se traducen en el motivo porque lo lee una persona; el
valor de máquina sigue intacto en el payload de la revisión.

La pantalla de historial no afirma integridad sobre una cadena vacía: un
registro anterior al versionado dice «sin historial verificable», porque una
cadena de cero revisiones se verifica sola.

**Qué vigilar.** Prescripciones y órdenes de servicio no tienen hoy ruta de
mutación —no se corrigen desde ninguna pantalla— así que no hay nada que
encadenar. El día que se añada una, debe añadirse su revisión con ella.

- `packages/api/src/clinical/record-revision.ts`
- `packages/api/src/clinical/record-revision.test.ts` (23 pruebas)
- `packages/api/src/clinical/record-revision.integration.test.ts` (7 pruebas,
  incluida la atomicidad: si la revisión no entra, la corrección tampoco queda)
- `apps/web/src/components/record-history-dialog.tsx`

## R—08 · No se prescribe contra una alergia activa sin justificación — Cumple

La auditoría del MVP encontró que el sistema aceptaba prescribir **Penicilina G**
a un paciente con alergia activa a penicilina, criticidad alta, reacción
anafilaxia, **sin un solo aviso**. La alergia se mostraba en la cabecera del
paciente, pero mostrar no es comprobar.

**Vocabulario: subgrupo ATC de cuarto nivel** (`J01C`), no de quinto. No es
comodidad: el catálogo codifica «Penicilina G Benzatínica» como `J01CE01` en una
entrada y `J01CE08` en otra —el mismo fármaco, dos códigos—, así que una alergia
guardada al quinto nivel no habría avisado ante la mitad de las presentaciones.
Al cuarto, ambas caen bajo `J01C`.

Se descartó codificar contra DCI: las 9.610 entradas de esa tabla no traen ATC,
y haría falta una tabla de mapeo que no existe. Cobertura medida: **156.552 de
165.873 entradas (94,4 %)** traen ATC válido; los 234 subgrupos que de hecho
aparecen forman el catálogo de alérgenos, derivado del propio catálogo de
medicamentos en vez de declararse a mano.

**Conducta: bloqueo con justificación clínica obligatoria.** El servidor rechaza
la prescripción; para mantenerla hay que escribir por qué. Quedan registrados
quién autorizó, cuándo, qué medicamento y contra qué alergia
(`medication_order.allergy_conflict.overridden`); el intento rechazado también
deja acta (`…denied`).

**El tercer resultado.** El cotejo no es un booleano. Si la prescripción no trae
ATC o la alergia está en texto libre anterior a esta codificación, el sistema
**no ha comprobado nada**, y eso no es «no hay alergia»: la prescripción se marca
`unverifiable` con el motivo. Las prescripciones ya existentes quedaron marcadas
así por migración — dejarlas en `clear` habría afirmado de ellas una comprobación
que nunca ocurrió.

**La vía del asistente también queda cerrada.** La herramienta de prescripción
del chat escribía por la vía directa, sin pasar por el router. Ahí no hay
excepción posible: la justificación la firma quien prescribe, y el asistente no
puede firmarla en su nombre, así que solo puede negarse.

Verificado en ejecución: el caso exacto de la auditoría devuelve `409` nombrando
grupo, criticidad y reacción; con justificación se guarda como `overridden`; sin
ATC queda `unverifiable`; un fármaco de otro grupo pasa `clear`.

- `packages/api/src/clinical/allergy-check.ts`
- `packages/api/src/clinical/allergy-check.test.ts` (20 pruebas)
- `packages/api/src/clinical/atc-allergen-groups.ts`
- `packages/api/src/clinical/atc-allergen-groups.integration.test.ts` (6 pruebas)
- `packages/api/src/e2e/allergy-check.e2e.ts`

## R—09 · No se prescribe contra una interacción grave sin justificación — Cumple en mecanismo

Misma forma que R—08 —grupo ATC de cuarto nivel, bloqueo con justificación
obligatoria y registro en la cadena de auditoría—, con dos diferencias que salen
de la naturaleza del problema:

- **Solo bloquea la severidad alta.** Una interacción moderada se registra y deja
  pasar. Un AINE sobre un IECA es media consulta de atención primaria; bloquearlo
  convertiría la barrera en un trámite diario, y un trámite diario se despacha
  sin leerlo — se perdería justo la atención que las altas necesitan.
- **La cobertura se declara aparte de las parejas.** Un catálogo pequeño que solo
  respondiera «hay interacción» o «no hay» mentiría en el segundo caso: la
  inmensa mayoría de las parejas no están en él. `COVERED_GROUPS` dice qué grupos
  se han revisado de verdad; fuera de esa lista la respuesta no es «no hay
  interacción», es **«no se comprobó»**, y así queda escrito en la prescripción.

Se coteja contra la medicación activa **del paciente**, no la del episodio: una
interacción no deja de existir porque los dos fármacos se prescribieran en
atenciones distintas.

**Por qué «en mecanismo» y no «sin matiz».** El mecanismo está construido y
probado, pero el catálogo son **11 parejas** —7 de severidad alta— redactadas aquí, todas con
`reviewedBy: null`: ninguna lleva revisión farmacológica firmada. Sostiene las parejas que cubre; no es una base de
interacciones. Mientras no lo firme un farmacéutico, la cobertura real es la que
declara `COVERED_GROUPS` y nada más.

Verificado en ejecución: warfarina seguida de ibuprofeno devuelve `409`
explicando el riesgo hemorrágico; warfarina sola queda `unverifiable` porque
ninguna pareja de las cubiertas aplicaba.

- `packages/api/src/clinical/interaction-check.ts`
- `packages/api/src/clinical/interaction-check.test.ts` (18 pruebas)
- `packages/api/src/clinical/interaction-catalog.ts` (11 parejas, 15 grupos en `COVERED_GROUPS`)
- `packages/api/src/e2e/interaction-check.e2e.ts`

## R—10 · No se prescribe por encima de la dosis diaria máxima sin justificación — Cumple en mecanismo

Era el último riesgo clínico alto **sin ningún control**: `R-CLI-003` decía
«Ninguno. No es implementable con el modelo actual», y era cierto — la receta
guardaba `dose: "1"` y `doseUnit: "tableta"`, una cuenta de comprimidos con la
que no se puede saber cuánto principio activo recibe el paciente al día.

**Lo que hizo falta primero: posología estructurada.** Tres columnas nuevas
—`dose_amount`, `dose_amount_unit`, `doses_per_day`— que **no sustituyen** al
texto libre, porque el texto sigue siendo lo que lee quien administra. Existen
solo para poder sumar, que es algo que una frase no permite hacer. Son
**opcionales a propósito**: exigirlas bloquearía todo lo que no se deja medir
así —una nebulización, una crema— y una receta que no se puede firmar se acaba
firmando por otro sitio.

**Vocabulario: ATC de quinto nivel, no de cuarto.** Aquí la decisión es la
contraria a la de R—08, y por una razón concreta: dentro de `J01C` conviven la
amoxicilina, que se mide en gramos al día, y la bencilpenicilina, que se mide en
millones de unidades internacionales. Un techo de familia sería a la vez absurdo
para una y peligroso para la otra. La alergia se hereda por familia; la dosis,
no.

**Se suma la medicación activa de la misma sustancia.** El caso que de verdad
mata no suele ser una receta excesiva sino **dos correctas**: paracetamol pautado
en urgencias y paracetamol pautado en planta. Como en R—09, se mira la medicación
del paciente y no la del episodio. Es lo que ninguna receta leída por separado
detecta.

**Los cuatro motivos de «no se comprobó».** Aquí el tercer estado pesa más que en
las otras dos barreras, porque hay cuatro causas distintas y las cuatro son
corrientes: la receta no trae posología estructurada; el catálogo no cubre la
sustancia; las unidades no son comparables (una pauta en mL contra un techo en
mg, que no se convierte sin conocer la concentración); o **el paciente no es
adulto**. Ese último importa: aplicarle a un niño de doce kilos el techo de
paracetamol de un adulto convertiría una sobredosis real en un `clear`, que es
exactamente el modo de fallo que estas barreras existen para evitar.

**Lo que se deja fuera a propósito.** Warfarina —la dosis la fija el INR—,
morfina en dolor oncológico —la titulación no tiene techo— y corticoides
sistémicos —la pauta depende de la indicación—. Ninguno está en el catálogo, así
que prescribirlos devuelve «no se comprobó», que es la verdad, y no «está bien»,
que sería una afirmación que nadie ha hecho.

**Por qué «en mecanismo» y no «sin matiz».** Igual que R—09: el mecanismo está
construido, probado y recorrido en la pantalla real, pero las **quince
sustancias** del catálogo llevan `reviewedBy: null`. Es la misma brecha
`GAP-PHARM-002` y se cierra con la misma firma.

Verificado contra la pila levantada: 5 g/día de paracetamol se rechazan nombrando
total y techo; con justificación se guarda como `overridden` con acta; una
segunda receta correcta se suma a la activa y también se rechaza; sin posología
queda `unverifiable`. Y recorrido en pantalla: el panel rojo «Por encima de la
dosis diaria máxima», el botón que dice «Prescribir por encima del techo» y la
ficha de la prescripción mostrando las tres comprobaciones.

- `packages/api/src/clinical/max-dose-catalog.ts` (15 sustancias)
- `packages/api/src/clinical/max-dose-check.ts`
- `packages/api/src/clinical/max-dose-check.test.ts` (33 pruebas)
- `packages/api/src/e2e/max-dose-check.e2e.ts` (11 comprobaciones)
- Migración `0017_fantastic_avengers` con el relleno retroactivo

---

## Lo siguiente, por valor

Siete de las diez se cumplen sin matiz. R—01 sigue parcial —mide pero no
impide—, y R—09 y R—10 cumplen en mecanismo: sus catálogos —once parejas de
interacción y quince techos de dosis— no los ha firmado ningún farmacéutico
todavía. El mecanismo no es el contenido, y decir lo contrario sería exactamente
la confianza mal puesta que estas reglas evitan.

1. **R—01** es la única parcial: el aviso mide pero no impide. Decidir con la
   operación si algún patrón concreto —el código diagnóstico es el candidato—
   debe pasar a bloqueo, una vez haya datos de cuántas veces se cruza.
2. **R—07**: cualquier ruta de mutación nueva (prescripciones, órdenes) debe
   nacer con su cadena.
3. **R—06**: la conciliación señala discrepancias por episodio; falta una vista
   agregada por sede y periodo para dirigir el trabajo de facturación.
4. ~~**R—01, R—04 y R—05 no tienen recorrido E2E propio.**~~ Ya lo tienen. **Las
   diez invariantes se ejercen ahora contra la pila real**: sesión de verdad,
   HTTP de verdad, escritura en `local.db`. 154 comprobaciones en catorce
   recorridos, repetibles.
5. **El residuo de los recorridos está medido, no supuesto.** Una vuelta completa
   deja la base idéntica salvo cuatro tramos de estancia, dos citas canceladas y
   las actas de auditoría — las tres cosas son registro legítimo que el propio
   modelo prohíbe borrar. Todo lo demás vuelve a su cuenta inicial.
