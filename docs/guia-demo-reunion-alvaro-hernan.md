# Guía de demostración — reunión con Álvaro y Hernán

> Actualizada el **8 de septiembre de 2026**. La versión anterior abría diciendo
> «construido para Colombia» y citaba 890 pruebas: se escribió antes de la
> canonización peruana y no se había vuelto a tocar. Si encuentra una cifra aquí
> que no cuadra con lo que ve en pantalla, esta guía está vieja otra vez —
> corríjala antes de usarla.

## Mensaje de apertura

IBT HIS Platform es un HIS clínico-operativo **canonizado a normativa peruana**.
No es un prototipo: autenticación y permisos reales, base persistente, agenda
materializada por cupos, expediente clínico conectado y auditoría encadenada por
hash.

Lo que se propone validar no es si sabemos dibujar una agenda. La agenda y el
ciclo ambulatorio ya funcionan. Lo que hay que acordar es **cuáles interfaces
institucionales hacen falta** y **qué alcance tiene el piloto**.

## Acceso

- Aplicación: `http://localhost:3001` · API: `http://localhost:3004`
- Contraseña de demostración: `IbtHis2026!`

| Perfil | Usuario | Qué demuestra |
|---|---|---|
| Administrador | `seed@ibt-his.local` | Visión integral |
| Maestro de Agenda | `scheduling@ibt-his.local` | Parrillas y capacidad, **sin ver pacientes** |
| Admisión | `reception@ibt-his.local` | Pacientes, disponibilidad, reserva y ciclo de la cita |
| Médico | `physician@ibt-his.local` | Atención, historia clínica, prescripción y alta |
| Enfermería | `nurse@ibt-his.local` | Lo que enfermería puede registrar, y lo que no |
| Facturación | `billing@ibt-his.local` | Facturación derivada del acto clínico |
| Auditor | `auditor@ibt-his.local` | Trazabilidad sin poder modificar nada |

---

## Guion de 20 minutos

El orden va **de lo que a Hernán le duele hacia lo que le sorprende**. No siga el
orden del menú lateral: empezar por el dashboard gasta los primeros minutos en lo
que menos diferencia hay.

### 1 · Maestro de Agenda — 6 minutos

`scheduling@ibt-his.local`. Es la brecha que él nombró; empiece ahí.

1. **Agenda → Disponibilidad**: una parrilla por sede, profesional, servicio y
   especialidad. Turnos de mañana y tarde, duración de consulta, buffer, y la
   proyección de cuántos cupos saldrán **antes** de publicar.
2. **Editar parrilla** — aquí está el momento que vende el módulo. Cambie la
   duración de la cita y deténgase en dos cosas:
   - **«Aplicar cambios a»**: toda la vigencia, solo esa semana, o de una fecha
     en adelante.
   - **«Impacto de los cambios»**: cuántos cupos entran, cuántos se retiran, y
     **cuántas citas ya agendadas caen dentro del periodo** — antes de guardar
     nada.
3. **Bloqueos**: seleccione una franja y revise el impacto. Vacaciones,
   feriados, capacitación, mantenimiento. Y los recurrentes: «el primer lunes de
   cada mes» se crea como una serie en una sola transacción y se deshace como
   serie.
4. Mencione que el **calendario de feriados peruanos se calcula, no se tabula**:
   12 antes de 2024 y 16 desde la Ley 31794, con los móviles de Semana Santa
   derivados de la Pascua.

> **Frase que se lleva la reunión:** el Maestro de Agenda publica capacidad y
> **deliberadamente no ve el nombre de ningún paciente**. Es separación real de
> funciones, no una pantalla filtrada.

### 2 · Admisión y reserva — 4 minutos

`reception@ibt-his.local`.

1. **Agenda del día** en sus tres lecturas: la lista con el detalle, la rejilla
   por profesional —la sede entera hora por hora— y la de disponibilidad, donde
   se pulsa un hueco y se cae en el alta con todo precargado.
2. Buscar paciente o crearlo, con detección de duplicados.
3. Reservar sobre un cupo. Registrar llegada — eso **sella la hora**, y la
   agenda avisa de quien lleva más de quince minutos en sala.
4. Mencione, sin demostrarlo, que existe sobrecupo con tope y motivo, lista de
   espera, y bloqueo optimista contra la doble reserva.

> **Si le preguntan por citas pactadas por teléfono:** se registran, y quedan
> marcadas como **fuera de parrilla** con motivo tipificado. No se cuelan como si
> hubieran salido de un cupo. Lo que el sistema no permite, con motivo o sin él,
> es citar a dos pacientes a la vez con el mismo profesional.

### 3 · Atención y el momento que decide — 6 minutos

`physician@ibt-his.local`.

1. Abrir la cita con llegada registrada e iniciar la atención.
2. Diagnóstico CIE-10 con tipo y **diagnóstico principal**.
3. **Prescribir algo a lo que el paciente es alérgico.** El sistema lo para. Para
   forzarlo hay que escribir la justificación clínica, y queda firmada.

> **Esta pantalla es la que separa un HIS de un formulario bonito.** Y hay un
> matiz que conviene decir en voz alta: las tres comprobaciones —alergia,
> interacción y dosis máxima— responden en **tres estados**, no en dos.
> Comprobado, forzado con justificación, o **no comprobable**. «No se comprobó»
> nunca se pinta como «no hay problema».

4. Dar el alta. **No se cierra un episodio sin financiador y sin diagnóstico
   principal** — se exige al cerrar, no al abrir, porque durante la atención el
   diagnóstico se está construyendo.

### 4 · Cierre por lo que nadie enseña — 4 minutos

Abra una terminal y ejecute:

```bash
cd packages/api && bun run invariants
```

Nueve afirmaciones sobre estados que el modelo no admite jamás —una cama ocupada
por un episodio cerrado, un episodio cerrado sin financiador, un profesional
figurando como responsable de una atención terminada—, en verde.

> Es la respuesta a **«¿y cómo sé que los datos no se están pudriendo?»**. Están
> escritas en SQL y se ejecutan contra cualquier base, incluida una copia de
> producción, sin levantar la aplicación.

---

## Lo que hay que decir antes de que lo pregunten

**Lo que falta no lo desbloquea el equipo de desarrollo, y eso es una petición,
no una disculpa.**

El sistema todavía no genera el reporte peruano porque **no tenemos el layout
oficial de SETI-IPRESS**. Un generador con estructura inventada produce ficheros
que ninguna autoridad acepta, genera incumplimiento con fecha, y crea la falsa
sensación de módulo terminado. Lo mismo con:

| Qué falta | Quién lo desbloquea |
|---|---|
| Layout SETI-IPRESS | SUSALUD / Legal |
| Padrón de medicamentos DIGEMID / SISMED | Dirección + Farmacia |
| Códigos RENIPRESS de establecimiento | Legal (Datos Abiertos) |
| Códigos de registro IAFAS | Legal + Facturación |
| REFEPS de profesionales | Legal |
| Firma farmacéutica de interacciones y dosis máximas | Farmacia o dirección médica |

**Ninguno se inventa.** Un código falso pasa las validaciones y llega al
regulador; un hueco declarado, no.

Y una decisión de programa que le toca a IBT: **el catálogo de medicamentos
cargado hoy es colombiano** (165.949 CUM). Sirve para la comprobación de alergias
—ATC es internacional— pero el maestro peruano tiene que sustituirlo, y eso
necesita la fuente oficial.

## Lo que NO conviene enseñar

- **El portal del paciente**: está deliberadamente cerrado.
- **La exportación RIPS**: es normativa **colombiana**, y el generador hoy **se
  niega a arrancar** a propósito. Enseñarlo confunde el mensaje.
- **Los avisos al paciente**: el código está, falta proveedor y credenciales. Se
  redactan y se programan; no los envía nadie.

## Límites que deben decirse con claridad

- FHIR R4 / IHCE interoperable completo sigue siendo brecha crítica.
- La firma clínica usa hash, IP y agente de usuario; falta certificado digital y
  sello de tiempo externo.
- El cruce de horarios se valida por profesional, no por consultorio: el sistema
  aún no impide que dos médicos ocupen la misma sala.
- Una cita creada por error solo se puede **cancelar**, lo que deja una «cita
  cancelada» en la historia de un paciente que nunca la tuvo. Falta el concepto
  de anulación por error de registro; está identificado y pendiente.
- Los adjuntos requieren RustFS/S3 por Docker. La agenda y la atención funcionan
  sin él.

---

## Evidencia técnica

Verificado el 8 de septiembre de 2026, con **siembra desde cero**, no sobre una
base existente.

| | |
|---|---|
| Rama | `feat/maestro-parrilla-en-linea-actual` |
| Commit | `dc3eec8` |
| Migraciones | 27, aplicadas |
| Pruebas unitarias | **1.221 aprobadas, 0 fallos** |
| Recorridos E2E contra la pila levantada | **296 comprobaciones, todo verde** |
| Recorridos por pantalla (navegador real) | **10 comprobaciones, todo verde** |
| Invariantes de dominio | **9, sin incumplimientos** |

**Datos de la demostración:** 10 pacientes, 20 profesionales, 2 sedes, 42 citas,
29 atenciones, 34 diagnósticos, 20 prescripciones, 24 dispensaciones, 7
parrillas, 6.912 cupos, 40 bloqueos y 35.135 eventos de auditoría encadenados.

Documentación de respaldo, por si preguntan por algo concreto:

- [`docs/governance/invariantes-de-dominio.md`](governance/invariantes-de-dominio.md) — las nueve invariantes y las reglas operativas
- [`docs/governance/pendientes-mvp.md`](governance/pendientes-mvp.md) — inventario de lo que falta, por quién lo desbloquea
- [`docs/regulatory/peru/auditoria-captura-campos-seccion-5.md`](regulatory/peru/auditoria-captura-campos-seccion-5.md) — qué campos exige la normativa y cuáles están
- [`docs/governance/adr-0001-modalidad-de-atencion.md`](governance/adr-0001-modalidad-de-atencion.md) — por qué se retiró el residuo colombiano
- [`docs/maestro-parrilla-qa.md`](maestro-parrilla-qa.md) — auditoría del editor de parrilla

## Cierre sugerido

> «Lo que queremos validar con ustedes no es si podemos dibujar una agenda: la
> agenda y el ciclo ambulatorio ya están funcionando, y lo pueden probar hoy.
> Queremos acordar tres cosas: qué interfaces institucionales necesitamos, quién
> nos consigue los catálogos oficiales que faltan —porque no los vamos a
> inventar— y qué alcance tiene el piloto de septiembre. Nuestra propuesta es una
> sede, uno o dos servicios y un grupo de profesionales, midiendo reserva,
> llegada, atención, cierre y salida a facturación.»
