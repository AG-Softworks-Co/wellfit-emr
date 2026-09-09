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
| Pruebas unitarias | **1.245** (1.231 API + 14 frontend), 0 fallos |
| Recorridos E2E contra la pila | **336** comprobaciones en 24 recorridos |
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
pediste.

Cuatro roles del encargo no existen, y lo grave es que **su API ya está
construida**: la protege el permiso clínico general, así que hoy **un médico
puede dispensar medicamentos**.

| Rol | API que ya existe | Permiso que hay que crear |
|---|---|---|
| **Farmacia** | `medicationDispenses` (`dispense`, `returnDispense`, `wasteReport`), ruta `/desperdicio` | `pharmacy.dispense` |
| **Laboratorio** | `serviceRequests` + `diagnosticReport` | `diagnostics.validate` |
| **Imágenes** | `serviceRequests` (misma puerta) | íd., con su catálogo |
| **Coordinador médico** | `dashboard.operationalSummary` | acceso con acta |

Orden sugerido dentro de este bloque:

1. **Farmacia**, porque es donde la ausencia de rol tiene consecuencia clínica
   directa: dispensar es un acto con responsable, y hoy no la tiene.
2. **Laboratorio e imágenes**, que comparten `serviceRequests`. Lo que hace
   falta no es solo el rol sino el **ciclo del resultado**: `solicitada →
   recibida → en proceso → completada → validada`. **`validada` es la que
   importa**: es el estado que hace visible el resultado al médico, y sin él
   «disponible» significaría «existe un número en una máquina».
3. **Coordinador**, que es el que permite quitarle al médico el panel operativo
   sin dejarlo sin pantalla de inicio.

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
| **Archivo legal + Operaciones** | Padrón **INEI** de provincias y distritos (`GAP-GEO-001`). Sin él la dirección del paciente no baja de departamento, y el selector de distrito está vacío a propósito |
| **Legal** | Códigos MINSA de tipo de documento (`GAP-ID-001`), SUSALUD de régimen (`GAP-FIN-001`), qué sustituye a RIPS (`GAP-REP-001`), colegiatura vigente (`GAP-PRO-001`), plazo de `SIN_DOCUMENTO` (`GAP-ID-002`), vigencia CPP/PTP (`GAP-ID-003`), telemedicina (`GAP-TEL-001`), alcance SUSALUD (`GAP-SUS-001`) |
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

**El residuo colombiano que queda, aislado y declarado:**

| Qué | Estado |
|---|---|
| RIPS (34 tablas) | Normativa colombiana. **El generador se niega a producir fichero** y dice por qué (`GAP-REP-001`, ADR-0001). Ninguna ruta de admisión o atención depende de ellas |
| CUM / CUPS / SISPRO | Catálogos colombianos, etiquetados como tales. Se sustituyen cuando llegue el padrón peruano |
| `municipalityCode` | El **nombre del campo** en la base sigue siendo el colombiano; la etiqueta ya dice «Distrito». Renombrar la columna es una migración que no aporta hasta que llegue el padrón INEI |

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
cd packages/api && bun run e2e && bun run e2e:ui && bun run invariants
```

Cuentas (contraseña `IbtHis2026!`): `seed@`, `physician@`, `nurse@`,
`reception@`, `scheduling@`, `billing@`, `auditor@`, `security-admin@`,
`support@`, `patient-portal@`, y las dos médicas con agenda propia
`morales@` y `vargas@`.

---

## Referencias

- Para arrancar una sesión nueva sin perder el hilo: [`prompt-de-continuidad.md`](prompt-de-continuidad.md)
- Qué funciona hoy y con qué evidencia: [`estado-del-sistema.md`](estado-del-sistema.md)
- Roles, alcance y espacio de trabajo: [`arquitectura-de-roles.md`](arquitectura-de-roles.md)
- Inventario de pendientes: [`governance/pendientes-mvp.md`](governance/pendientes-mvp.md)
- Riesgos: [`governance/risk-register.md`](governance/risk-register.md)
- Brechas normativas: [`regulatory/peru/legal-gaps.md`](regulatory/peru/legal-gaps.md)
