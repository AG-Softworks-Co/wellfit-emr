# Guía de demostración — reunión con Álvaro y Hernán

## Mensaje de apertura

IBT HIS Platform es un HIS ambulatorio clínico-operativo construido para Colombia. La demostración no es un prototipo estático: usa autenticación y permisos reales, SQLite persistente, catálogos SISPRO sincronizados, agenda materializada por cupos y un expediente clínico conectado con RIPS.

La propuesta para IBT no es reemplazar todo de una vez. Es demostrar que ya existe una base funcional para cubrir las dos brechas señaladas: **maestro institucional de agenda** y **ciclo ambulatorio de punta a punta**.

## Acceso local

- Aplicación: `http://localhost:3001`
- API: `http://localhost:3004`
- Contraseña común de demostración: `IbtHis2026!`

| Perfil | Usuario | Qué demuestra |
|---|---|---|
| Administrador | `seed@ibt-his.local` | Configuración general y visión integral |
| Maestro de Agenda | `scheduling@ibt-his.local` | Parrillas, cupos, bloqueos y calendario maestro sin PHI del paciente |
| Admisión | `reception@ibt-his.local` | Pacientes, búsqueda de disponibilidad, reserva y ciclo de la cita |
| Médico | `physician@ibt-his.local` | Atención ambulatoria, historia clínica y cierre |
| Enfermería | `nurse@ibt-his.local` | Registros permitidos a enfermería |
| Facturación | `billing@ibt-his.local` | Facturación y preparación RIPS |
| Auditor | `auditor@ibt-his.local` | Consulta y trazabilidad sin modificación clínica |

## Guion recomendado de 20 minutos

### 1. Panel operativo — 2 minutos

Entrar como Administrador. Mostrar el panel del día: indicadores, operación por hora/especialidad, flujo de pacientes, alertas y tareas. Aclarar que el backend entrega un resumen agregado y que cada widget respeta permisos.

### 2. Maestro de Agenda — 5 minutos

Entrar como `scheduling@ibt-his.local`.

1. Abrir **Agenda → Disponibilidad**.
2. Mostrar una parrilla por sede, profesional, servicio y especialidad.
3. Explicar los turnos múltiples mañana/tarde, duración de consulta, buffer y proyección de cupos antes de publicar.
4. Abrir **Bloqueos**: seleccionar una franja, revisar impacto antes de guardar y explicar vacaciones, feriados, capacitación o mantenimiento.
5. Abrir el calendario maestro y señalar cupos libres, ocupados y bloqueados.
6. Pulsar **Editar parrilla**: cambiar la duración de la cita o añadir un turno y detenerse en **«Aplicar cambios a»** —toda la vigencia, solo esa semana, o de una fecha en adelante— y en el bloque **«Impacto de los cambios»**, que dice cuántos cupos entran, cuántos se retiran y cuántas citas ya agendadas caen dentro del periodo antes de guardar nada.

Mensaje clave: el Maestro publica capacidad, pero deliberadamente no ve el nombre del paciente; es separación real de funciones.

### 3. Admisión y reserva — 5 minutos

Entrar como `reception@ibt-his.local`.

0. Abrir **Agenda del día** y pasar por las tres lecturas: la lista con el detalle de la cita, la rejilla por profesional —la sede entera hora por hora, con el estado de cada paciente— y la de disponibilidad, donde se pulsa un hueco libre y se cae en el alta con todo precargado.
1. Abrir **Agenda → Agendar cita**.
2. Buscar un paciente existente o mostrar la creación con validación de duplicados.
3. Filtrar sede → servicio → especialidad → modalidad → profesional.
4. Elegir un cupo; mostrar sugerencia de primera vez/control y comprobante.
5. Abrir **Agenda del día** para confirmar, registrar llegada, reprogramar, cancelar o marcar inasistencia según el estado válido.
6. Mencionar sobrecupo con justificación, lista de espera, series recurrentes y bloqueo optimista para evitar doble reserva.

Mensaje clave: Admisión identifica y agenda, pero no abre información clínica que no le corresponde.

### 4. Atención ambulatoria — 5 minutos

Entrar como `physician@ibt-his.local`.

1. Abrir la cita que ya registró llegada.
2. Iniciar la atención vinculada a la cita.
3. Mostrar diagnósticos CIE-10, procedimientos CUPS, signos/observaciones, órdenes, medicamentos y documentos.
4. Cerrar la atención.
5. Regresar a agenda y mostrar que la cita termina como atendida/completada.

Mensaje clave: cita, atención, expediente, auditoría y facturación no son islas; comparten el mismo paciente y la misma trazabilidad.

### 5. RIPS, seguridad y cierre — 3 minutos

- Mostrar que CIE-10/CUPS y demás catálogos vienen de SISPRO y se persisten localmente.
- Explicar RBAC por rol y sede, MFA para operaciones privilegiadas, auditoría encadenada e historial de acciones.
- Mostrar Facturación/RIPS como continuidad del dato clínico, sin inventar códigos ni servicios.

## Qué funciona hoy

- Gestión de pacientes, contactos, identificadores, cobertura y detección de duplicados.
- Maestro de agenda con parrillas, múltiples turnos, buffers, cupos, bloqueos, impacto y calendario.
- Edición de parrillas ya publicadas con alcance del cambio, vista previa del impacto y protección de las citas existentes; una parrilla no puede cruzarse con otra del mismo profesional.
- Calendario oficial de feriados de Perú y Colombia —incluidos los móviles de Semana Santa y los que la ley Emiliani corre al lunes— aplicable a un año entero y a todas las sedes de una vez.
- Bloqueos recurrentes semanales o mensuales por ordinal («el primer lunes de cada mes»), creados en una sola transacción y deshacibles como serie.
- Agenda de admisión día/semana/mes/lista, filtros, estados, reprogramación, cancelación y sobrecupo controlado.
- Agenda del día en tres lecturas —línea de tiempo del complejo, rejilla por profesional y rejilla de disponibilidad— con filtros por sede, especialidad, profesional y consultorio, indicadores que filtran, alertas operativas y alta directa desde un hueco libre.
- Búsqueda de disponibilidad sin fecha fija: por especialidad, profesional, consultorio y duración mínima sobre un periodo, con alta directa desde el resultado.
- Tiempo de espera real: registrar llegada sella la hora, y la agenda avisa de quien lleva más de quince minutos en sala.
- Lista de espera y ofrecimiento de cupos liberados.
- Series de citas y clasificación primera vez/control.
- Inasistencia automática y métricas de oportunidad.
- Bandeja de recordatorios, cancelaciones, cambios y cupos disponibles.
- Atención ambulatoria con diagnósticos, procedimientos, observaciones, medicamentos, órdenes, documentos y cierre.
- Facturación clínica, generación y prevalidación RIPS.
- Seguridad por rol/sede, MFA privilegiado, trazabilidad y auditoría encadenada.
- Datos demo persistentes con pacientes, profesionales, citas, atenciones, parrillas, cupos y bloqueos.

## Límites que deben decirse con claridad

- La bandeja de avisos está lista y redacta/programa mensajes, pero **no hay proveedor real de SMS, correo o WhatsApp conectado**. Hoy queda como tarea operativa o llamada.
- El portal del paciente todavía no tiene endpoints de titular completos.
- FHIR R4/IHCE interoperable completo sigue siendo una brecha crítica; no debe presentarse como terminado.
- La firma clínica usa hash, IP y agente de usuario; falta certificado digital y timestamp externo.
- Publicar el calendario institucional exige permiso sobre todas las sedes que se nombren: un maestro de agenda de una sola sede no puede hacerlo, y es deliberado.
- El cruce de horarios se valida por profesional, no por consultorio: el sistema aún no impide que dos médicos ocupen la misma sala.
- Los anexos binarios requieren RustFS/S3. El ciclo de agenda y atención funciona sin Docker; documentos/adjuntos sí necesitan el almacenamiento configurado.

## Evidencia técnica para la reunión

- Rama: `feat/maestro-parrilla-en-linea-actual`
- Commit verificado: `39d096f`
- Migraciones: correctas
- Pruebas ejecutadas localmente: **1.090 aprobadas, 0 fallos**
- Recorridos E2E contra la pila levantada: **237 comprobaciones, todo verde**
- Auditoría del editor de parrilla: [`maestro-parrilla-qa.md`](maestro-parrilla-qa.md)
- Feriados y bloqueos recurrentes: [`agenda-feriados-y-bloqueos-recurrentes.md`](agenda-feriados-y-bloqueos-recurrentes.md)
- Agenda del día por profesional: [`agenda-del-dia-tablero.md`](agenda-del-dia-tablero.md)
- Rediseño del módulo de agenda del día: [`agenda-del-dia-rediseno.md`](agenda-del-dia-rediseno.md)
- Dataset actual: 10 pacientes, 22 citas, 22 atenciones, 20 profesionales, 2 parrillas, 1.625 cupos y 7 bloqueos
- Web y API verificadas con HTTP 200
- Acceso real verificado para Administrador, Maestro de Agenda, Admisión, Médico, Enfermería, Facturación, Auditoría, Seguridad y Soporte

## Cierre sugerido

“Lo que queremos validar con ustedes no es si podemos dibujar una agenda: la agenda y el ciclo ambulatorio ya están funcionando. Queremos acordar cómo integrarlo al contexto de IBT, cuáles interfaces institucionales necesitamos y qué alcance debe tener el piloto de septiembre. Propongo escoger una sede, uno o dos servicios y un grupo de profesionales, medir reserva, llegada, atención, cierre y salida a facturación/RIPS.”
