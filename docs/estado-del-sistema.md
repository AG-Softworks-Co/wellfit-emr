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
nueve roles clínicos y 30 permisos deny-by-default.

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
| Un paciente recién registrado aparece en la lista sin haberle agendado nada | `Admisión · el paciente recién registrado` (7) |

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
| Exportar RIPS es privilegiado, exige segundo factor y **el generador se niega a producir fichero** diciendo por qué | `RIPS · exportar es privilegiado, y la pila es colombiana` (11) |
| Cadena de auditoría con hash encadenado; un rechazo deja acta igual que un acierto | dentro de los recorridos anteriores |

---

## 3. Las cifras, verificadas hoy

| Medida | Valor | Cómo se reproduce |
|---|---|---|
| Pruebas unitarias | **1.245 en verde**, 0 fallos, 102 archivos (1.231 de API + 14 del frontend) | `bun run test` |
| Recorridos E2E contra la pila | **336 comprobaciones** en 24 recorridos | `cd packages/api && bun run e2e` |
| Recorridos por pantalla | **10 comprobaciones** en 2 pantallas | `cd packages/api && bun run e2e:ui` |
| Invariantes de dominio ejecutables | **9**, 0 incumplimientos sobre la base real | `cd packages/api && bun run invariants` |
| Invariantes clínicas | **10** (`R—01`…`R—10`), atacadas por la API | incluidas en `bun run e2e` |
| Migraciones | 27 | `packages/db/src/migrations` |
| Routers oRPC | 43 | `packages/api/src/routers` |
| Rutas de UI autenticadas | 66 | `apps/web/src/routes/_authenticated` |

**El número que más dice de los siete es el último con el de más arriba: 65
pantallas, 2 recorridas.** Ver sección 5.

---

## 4. Cómo se comprueba todo esto en cinco minutos

```bash
bun run test
```

```bash
cd packages/api && bun run invariants
```

Los dos recorridos que van contra la pila necesitan el servidor levantado
(`bun run dev`) y la base sembrada (`bun run seed`):

```bash
cd packages/api && bun run e2e && bun run e2e:ui
```

Cuentas de prueba: `seed@ibt-his.local` (administración), `physician@`,
`nurse@`, `reception@`, `scheduling@`, `billing@`, `auditor@`. Contraseña local
`IbtHis2026!`.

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

**Ya es peruano:** documento DNI/CE/PAS/CPP/CNV con sus reglas, UBIGEO de tres
niveles y seis dígitos (25 departamentos completos), sexo M/F/I, colegiaturas de
los nueve colegios profesionales, financiadores SIS/EsSalud/EPS, feriados
calculados por la Ley 31794, zona horaria `America/Lima`, formato `es-PE`, las
sedes del Complejo Guillermo Kaelin, y los rótulos y ejemplos de los formularios
(«Distrito», móvil de nueve dígitos, dirección con nomenclatura peruana).

**Sigue siendo colombiano, aislado y declarado:**

| Qué | Por qué sigue ahí |
|---|---|
| RIPS, 34 tablas | Hay código que aún las referencia. **El generador se niega a producir fichero** y explica por qué (`GAP-REP-001`). Ninguna ruta de admisión o atención depende de ellas |
| CUM (165.873 fármacos), CUPS, SISPRO | Son padrones. Se sustituyen cuando llegue el peruano (DIGEMID), no antes: inventarlos sería peor |
| `municipalityCode` | El nombre de la columna. La etiqueta ya dice «Distrito»; renombrar la columna es una migración que no aporta hasta que llegue el padrón INEI |

Lo que **no se hará** es rellenar ninguno de esos huecos con datos inventados.
Un código sintético pasa las validaciones y llega al regulador; un hueco
declarado, no.

---

## 6. Lo que deliberadamente no hace

Un sistema clínico se juzga tanto por lo que se niega a hacer como por lo que
hace.

- **No genera RIPS.** Es normativa colombiana. El generador se niega a producir
  fichero y explica por qué (`GAP-REP-001`). Las 34 tablas coexisten etiquetadas
  como colombianas porque hay código que aún las referencia, no porque se usen.
- **No inventa códigos oficiales.** UBIGEO de provincia y distrito, códigos
  MINSA de tipo de documento, códigos SUSALUD de régimen: todos `null` mientras
  no llegue el padrón. Un código sintético pasa las validaciones y llega al
  regulador; un hueco declarado, no.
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
packages/db     esquema Drizzle + 27 migraciones
packages/ui     componentes base
packages/env    variables validadas con Zod en el borde
```

**La convención que sostiene el resto:** la lógica que decide algo vive en un
módulo puro con su prueba al lado; el router consulta la base y la llama. Por eso
hay 1.221 pruebas unitarias que corren en dos segundos sin base de datos.

---

## Referencias

- Historial de cómo se llegó aquí: [`../AGENTS.md`](../AGENTS.md)
- Lo que falta y quién lo desbloquea: [`governance/pendientes-mvp.md`](governance/pendientes-mvp.md)
- El plan: [`plan-de-trabajo.md`](plan-de-trabajo.md)
- Las diez reglas: [`governance/invariantes-clinicas.md`](governance/invariantes-clinicas.md)
- Riesgos: [`governance/risk-register.md`](governance/risk-register.md)
- Brechas normativas: [`regulatory/peru/legal-gaps.md`](regulatory/peru/legal-gaps.md)
