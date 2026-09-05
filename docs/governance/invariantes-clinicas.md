# Invariantes clínicas · estado verificado

Estado de las siete reglas del modelo, con la evidencia concreta en el código.
Cada veredicto se comprobó leyendo la implementación y ejecutando sus pruebas,
no a partir de la intención del diseño.

Última verificación: **5 de septiembre de 2026** · 810 pruebas en verde.

| Regla | Enunciado | Estado |
| --- | --- | --- |
| R—01 | Una cita no contiene datos clínicos | Parcial |
| R—02 | Un traslado nunca cierra un episodio | Cumple |
| R—03 | Una devolución exige causa clínica tipificada | Cumple |
| R—04 | La admisión es un servicio, no un tipo de episodio | Parcial |
| R—05 | El profesional es independiente de la cita | Cumple |
| R—06 | La facturación se deriva del acto clínico | **No cumple** |
| R—07 | El registro clínico es inmutable y auditable | Parcial |

---

## R—01 · Una cita no contiene datos clínicos — Parcial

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

## R—04 · La admisión es un servicio, no un tipo de episodio — Parcial

El episodio lleva `encounterClass` FHIR (AMB/EMER/IMP/OBSENC) y `serviceUnitId`
por separado, así que hospitalizar no crea un episodio de otra naturaleza: es
un traslado a una unidad con una clase distinta, sobre el mismo episodio.

**Qué falta.** No hay una prueba que fije la invariante en sí. El caso
urgencias → UCI funciona y está cubierto por R—02, pero nada impide que alguien
introduzca un tipo de episodio «admisión» en el futuro.

## R—05 · El profesional es independiente de la cita — Cumple

`resolveReschedulePractitionerId` arrastra el profesional actual al reagendar
en lugar de dejar que un cupo de servicio —cuyo `practitionerId` es nulo—
escriba NULL en la cita. Ese defecto existía y era silencioso: la cita quedaba
sin profesional y rompía la generación de reportes aguas abajo.
`assertPractitionerHasNoOverlap` se aplica tanto al reagendar como en series.

- `packages/api/src/routers/scheduling.ts`

## R—06 · La facturación se deriva del acto clínico — No cumple

Los ítems de facturación se **crean a mano** por API con importe y código
recibidos en la entrada; no se derivan de diagnósticos, procedimientos ni
dispensaciones. La única regla existente es que un encuentro documental no
puede facturarse.

Esto significa que hoy la facturación puede afirmar un acto que no está en la
historia, y la historia puede contener un acto que nadie facturó, sin que nada
lo señale. Es la brecha más grande de las siete.

- `packages/api/src/routers/billing-items.ts:115-145`

## R—07 · El registro clínico es inmutable y auditable — Parcial

**Qué hay.** Diagnósticos, observaciones, procedimientos y alergias escriben
una revisión inmutable en cada cambio, encadenada por hash SHA-256.
`verifyRevisionChain` detecta por separado editar una revisión pasada, borrar
una intermedia y reordenar o insertar; el índice único
`(entity_type, entity_id, revision_no)` cierra la cuarta vía.

Corregir exige motivo, comprobado **antes** del UPDATE, y la revisión se
escribe en la misma transacción que el cambio. Los documentos clínicos ya
tenían su propio versionado con firma.

La pantalla de historial no afirma integridad sobre una cadena vacía: un
registro anterior al versionado dice «sin historial verificable», porque una
cadena de cero revisiones se verifica sola.

**Qué falta.** `interconsultation` sigue actualizándose en sitio. Las
prescripciones y órdenes de servicio no se corrigen desde la interfaz, así que
hoy no hay ruta de mutación, pero tampoco cadena que lo garantice.

- `packages/api/src/clinical/record-revision.ts`
- `packages/api/src/clinical/record-revision.test.ts` (20 pruebas)
- `packages/api/src/clinical/record-revision.integration.test.ts` (7 pruebas,
  incluida la atomicidad: si la revisión no entra, la corrección tampoco queda)
- `apps/web/src/components/record-history-dialog.tsx`

---

## Lo siguiente, por valor

1. **R—06**, que es la brecha real: derivar los ítems de facturación de los
   actos registrados en lugar de capturarlos aparte.
2. **R—07 en interconsultas**, la única mutación en sitio que queda.
3. **R—04**, fijar la invariante con una prueba antes de que alguien la rompa.
4. **R—01**, decidir con la operación si el aviso debe convertirse en bloqueo
   para algún patrón concreto —el código diagnóstico es el candidato— una vez
   haya datos de cuántas veces se cruza la frontera.
