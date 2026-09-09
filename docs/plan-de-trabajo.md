# Plan de trabajo — IBT HIS Platform

Escrito el **8 de septiembre de 2026**, después de revisar el código y ejecutar
las pruebas, no de leer los documentos anteriores. La revisión encontró tres
pendientes que ya estaban pagados y seguían apuntados; están retirados
([`governance/pendientes-mvp.md`](governance/pendientes-mvp.md) §3).

## Cómo está ordenado

No por módulo ni por esfuerzo, sino por **qué pasa si no se hace**. Un
pendiente que puede dañar a un paciente y uno que incomoda a un desarrollador no
compiten por el mismo sitio en la lista, aunque cuesten lo mismo.

Y hay una división anterior a esa: **lo que no depende de nosotros no es
trabajo atrasado**. Los catálogos oficiales bloqueados fuera del equipo van
aparte (§4), porque mezclarlos con lo construible hace que el plan parezca
retrasado cuando lo que está es esperando una firma.

---

## 1. Primero: cerrar el hueco entre «funciona» y «funciona en pantalla»

**Por qué esto antes que nada.** El sistema tiene 296 comprobaciones que atacan
la API y 10 que pasan por la interfaz, sobre 65 pantallas. Esa asimetría ya
costó un defecto real: «Nueva atención» estaba rota mientras todas las demás
cifras estaban en verde, porque ninguna prueba enviaba el formulario. Cada
pantalla sin recorrer puede tener el mismo defecto ahora mismo y nada lo diría.

Es lo primero porque **no añade superficie**: no hay nada nuevo que mantener, y
cada recorrido que se escribe puede encontrar un defecto que ya existe.

| Orden | Qué | Por qué en este orden |
|---|---|---|
| 1.1 | Recorrido por pantalla de **admisión y agenda del día** | Es donde más manos tocan el sistema a diario, y donde un fallo se nota en mostrador con el paciente delante |
| 1.2 | Recorrido por pantalla de **prescripción** | Es la pantalla donde vive la barrera de alergia. La barrera está probada en la API; que el formulario la invoque, no |
| 1.3 | Recorrido por pantalla del **traspaso y su bandeja** | Lo más reciente y lo menos rodado |
| 1.4 | Recorridos de API para los routers sin ninguno | `referrals`, `notifications`, `aiGovernance`, `practitionerRoles`, `incapacityCertificates`, `ihceBundles`, `retentionRecords`, `patientCopyRequests`, `attachments` |

**Criterio de terminado:** un recorrido cuenta cuando falla al romper el código
que protege. Un recorrido que pasa siempre no prueba nada — ya ocurrió tres
veces en este proyecto y hubo que reescribirlos.

---

## 2. Después: lo que hoy deja un rastro falso en la historia de alguien

Estos son pocos y baratos, y comparten una propiedad: mientras no se hagan, el
sistema **guarda algo que no ocurrió**.

| Orden | Qué | El daño concreto |
|---|---|---|
| 2.1 | **Anulación por error de registro** | Una cita creada con el paciente equivocado solo se puede *cancelar*, y eso deja «cita cancelada» en la historia de alguien que nunca la tuvo: un contacto con el hospital que no existió. Hace falta un estado propio — no un `delete`, que R—07 prohíbe. Se vuelve más probable ahora que existe el registro fuera de parrilla, que se teclea deprisa en mostrador |
| 2.2 | **Posología estructurada en las recetas anteriores** | Las 95 prescripciones previas guardan «1 tableta», que no se puede sumar. Están marcadas `unverifiable` con su motivo, que es honesto pero no comprobable. Recodificarlas es lo que haría verificable el historial, no solo lo nuevo |

---

## 3. Después: la deuda que sólo se cobra cuando se añade lo siguiente

**D-OP-1 — unificar la aplicación de las barreras clínicas.** El agente de IA y
el router llaman a las mismas funciones puras pero orquestan por separado. Hoy
no hay riesgo, porque ambas puertas aplican las mismas cuatro barreras.

**Es un disparador, no una fecha:** se unifica **antes de añadir la quinta
barrera**. Añadirla antes de unificar la dejaría aplicada en una puerta y
ausente en la otra, y esa es exactamente la clase de fallo que nadie ve hasta
que alguien prescribe por el camino equivocado.

**Comprobación de despliegue — `TRUST_PROXY`.** No es código: es verificar, en
el despliegue real, que la IP que llega a la auditoría es la del cliente y no la
del proxy. Una auditoría que registra siempre la misma IP es una auditoría que
no identifica a nadie.

---

## 4. Aparte: lo que espera una firma o un padrón

Nada de esto se resuelve escribiendo código, y **inventar el dato sería peor que
no tenerlo**: un código sintético pasa las validaciones y llega al regulador; un
hueco declarado, no.

El detalle completo, con su ficha y su consecuencia, está en
[`governance/pendientes-mvp.md`](governance/pendientes-mvp.md) §1. En resumen,
por a quién hay que pedírselo:

| A quién | Qué |
|---|---|
| **Farmacia / dirección médica** | Firmar los catálogos de interacciones y dosis máximas (`GAP-PHARM-002`). Los mecanismos funcionan; las once parejas y quince techos están con `reviewedBy: null` |
| **Legal** | Códigos MINSA de tipo de documento (`GAP-ID-001`), códigos SUSALUD de régimen (`GAP-FIN-001`), qué sustituye a RIPS (`GAP-REP-001`), colegiatura vigente (`GAP-PRO-001`), plazo de `SIN_DOCUMENTO` (`GAP-ID-002`), vigencia CPP/PTP (`GAP-ID-003`), telemedicina (`GAP-TEL-001`), alcance SUSALUD (`GAP-SUS-001`) |
| **Archivo legal + Operaciones** | Padrón INEI de provincias y distritos (`GAP-GEO-001`). Sin él la dirección del paciente no baja de departamento y ningún reporte territorial es posible |
| **Producto / Operaciones** | Proveedor y credenciales de mensajería. Los avisos al paciente **no los envía nadie**: `resolveTransport()` devuelve `null` a propósito y los trabajos no están programados. La agenda promete avisar y no avisa |
| **Dirección médica** | Revisar una por una las alergias antiguas en texto libre. La herramienta de recodificación existe; el juicio clínico no se automatiza |

**Y el catálogo de medicamentos entero sigue siendo colombiano:** 165.873
entradas del CUM con registro INVIMA. La comprobación de alergia funciona sobre
él porque el ATC es internacional, así que lo que hay que sustituir es el
listado de fármacos por el peruano (petitorio DIGEMID), no la barrera clínica.

---

## 5. Lo que no está en el plan, y por qué

- **Reescribir `DEVELOPMENT_SPEC.md`.** Es un documento histórico de un encargo
  colombiano y lleva una nota que lo dice. Buena parte de su modelo clínico
  —inmutabilidad con corrección trazable, custodia, reserva— no es colombiana
  sino sanitaria, y sigue siendo el fundamento. Reescribirlo borraría el
  razonamiento que lleva hasta ahí.
- **Actualizar las cifras de los documentos de agenda antiguos** (1.090
  pruebas, 237 comprobaciones…). Son actas de cuándo se hizo cada cosa.
  Cambiarlas convertiría un registro en una foto perpetua del presente, que vale
  menos.
- **Generar RIPS.** Es normativa colombiana. El generador se niega a producir
  fichero y explica por qué. No se reabre por necesitarlo, sino por una decisión
  de programa que hoy no existe (`GAP-REP-001`).
- **Traspaso entre turnos y vínculo traslado↔traspaso.** El traspaso entre
  *servicios* está hecho. El relevo de guardia —mismo servicio, otra persona— es
  otro caso. Y que trasladar *proponga* un traspaso es razonable, pero proponerlo
  no es exigirlo: esa frontera conviene discutirla antes de codificarla.
- **Las decisiones P0 abiertas del programa** — modelo ED, triaje Manchester,
  preingreso, nursing vs. documentación médica. Nada de lo construido las toca,
  y así debe seguir hasta que cierren. Ver
  [`governance/mapeo-outlines-hospitalizacion-urgencias.md`](governance/mapeo-outlines-hospitalizacion-urgencias.md).

---

## Referencias

- Qué funciona hoy y con qué evidencia: [`estado-del-sistema.md`](estado-del-sistema.md)
- Inventario de pendientes con su ficha: [`governance/pendientes-mvp.md`](governance/pendientes-mvp.md)
- Riesgos y residuales: [`governance/risk-register.md`](governance/risk-register.md)
- Brechas normativas: [`regulatory/peru/legal-gaps.md`](regulatory/peru/legal-gaps.md)
