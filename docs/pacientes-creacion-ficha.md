# Pacientes — creación en una pantalla y ficha

| Campo | Valor |
|-------|--------|
| Rama | `feat/maestro-agenda-admision` |
| Creación | `apps/web/src/routes/_authenticated/patients/nuevo.tsx` |
| Componentes | `patients/-components/` |
| Backend | `packages/api/src/routers/patients.ts` |
| Lógica pura | `packages/api/src/patients/` (+ tests) |

---

## 1. El riesgo principal: el modelo es más pequeño que el diseño

El mockup pide unos 25 campos. La tabla `patient` tiene **13 columnas** y no
incluye teléfono, correo, dirección, barrio, departamento, canal preferido,
«identidad verificada» ni número de historia clínica.

Mapeo aplicado, **sin tocar el esquema**:

| Dato del diseño | Dónde se guarda realmente |
|---|---|
| Teléfono, correo, dirección, canal | `patient_contact` con `contactType = "self"` |
| Barrio | Se compone dentro de `address` |
| Responsable o acompañante | `patient_contact` con `contactType = "guardian"` |
| Aseguramiento | `coverage` + `payer` |
| Departamento | **Derivado** del código DANE del municipio |
| Justificación de duplicado descartado | `patient_contact` con `contactType = "duplicate_review"` |

**Dos cosas del diseño no se implementaron por no poder respaldarlas:**

- **Número de historia clínica** (`HC-2026-001248`): no existe en el esquema.
  La ficha muestra el **id real** del paciente, que sí es un identificador
  verdadero y copiable. Inventar un formato habría creado un dato que no
  cuadra con nada.
- **«Identidad verificada»**: no hay campo ni proceso de verificación. Se
  omitió en vez de mostrar una insignia siempre verde.

---

## 2. Endpoints nuevos

### `patients.checkDuplicates`

```
input  { primaryDocumentType, primaryDocumentNumber, firstName?, lastName1?, birthDate? }
output { hasExactMatch, matches[] }
```

`patient` tiene índice único sobre (tipo, número) de documento, así que sin
esta consulta el usuario solo descubriría el choque al enviar el formulario.
Además detecta coincidencias **posibles** por nombre + fecha de nacimiento, que
el índice no ve.

El teléfono del candidato se devuelve **enmascarado** (`••• ••• 1234`): basta
para reconocer a la persona sin exponer el dato completo a quien todavía no
tiene relación con ese paciente.

### `patients.geography`

```
input  { departmentCode? }
output { departments[], municipalities[] }
```

Devuelve los 33 departamentos y los 1.123 municipios del catálogo SISPRO en una
consulta, en vez de traer todo y agrupar en el navegador. Los municipios llegan
en mayúsculas del feed y se capitalizan aquí.

**Dependencia documentada:** SISPRO publica `Municipio` con el código del
departamento en `extra_data.Extra_I`, pero **no publica el nombre del
departamento**. `packages/api/src/patients/colombia-departments.ts` aporta las
33 entradas DIVIPOLA del DANE. Es dato de referencia oficial y estable, no
simulado; si SISPRO llegara a publicar esa tabla, debe reemplazarse por la
sincronización.

---

## 3. Creación en una sola pantalla

Tres secciones visibles (Identificación, Datos personales, Contacto y
residencia) más tres acordeones cerrados (Aseguramiento, Responsable,
Información adicional), con la vista previa a la derecha.

**No hay** stepper, ni «Guardar borrador», ni formulario mezclado con la tabla,
ni fecha de fallecimiento en la creación normal.

### Reglas que conviene conocer

- **Nombres**: se eliminan caracteres inválidos y espacios repetidos, pero se
  conservan tildes, mayúsculas y nombres compuestos. `"Ana   María"` queda
  `"Ana María"`.
- **Fecha de nacimiento**: máscara `DD/MM/AAAA` o selector con salto por
  décadas y campo «ir al año». Se construye **al mediodía en hora local**, así
  ningún desfase de zona horaria mueve el día elegido. Rechaza días que no
  existen (31 de febrero) y fechas futuras; la edad aparece junto al campo.
- **Geografía dependiente**: cambiar el país limpia departamento y municipio;
  cambiar el departamento limpia el municipio.
- **Menor de edad**: si la fecha da menos de 18 años, el responsable pasa de
  opcional a obligatorio (nombre, parentesco y teléfono).
- **Canal preferido**: la etiqueta dice explícitamente que es para
  comunicaciones **de la atención**, no comerciales.

### Duplicados

La verificación corre con *debounce* de 500 ms y al salir del campo. Estados:
verificando, disponible, coincidencia y error.

Ante una **coincidencia exacta de documento**, «Revisar y crear paciente» queda
deshabilitado. Para continuar hay que pulsar «No es la misma persona» y escribir
una justificación de al menos 10 caracteres, que se guarda junto al paciente
creado.

### Protección contra doble envío

El botón de confirmar se deshabilita mientras la petición está en vuelo y el
diálogo no se cierra hasta recibir respuesta. **Verificado con doble clic
deliberado: se creó un solo paciente.** Si falla, el formulario conserva todo lo
diligenciado y muestra el error dentro del propio diálogo.

---

## 4. Ficha del paciente

«Resumen» pasa a ser la primera pestaña y la predeterminada. El encabezado
muestra iniciales, nombre, estado, documento, edad, identidad de género e
identificador copiable; las acciones principales son Agendar cita, Nueva
atención y Más acciones (donde vive Editar).

El Resumen muestra datos del paciente, contacto y residencia, aseguramiento,
actividad clínica, próximas citas, alertas, información pendiente, datos
administrativos y acciones rápidas. **Para un paciente nuevo los bloques
clínicos dicen que están vacíos** en vez de inventar actividad.

---

## 5. Listado

Se eliminó el icono de papelera de cada fila: borrar un paciente no es una
acción de listado. «Nuevo paciente» ahora navega a la pantalla dedicada en vez
de desplegar el formulario bajo la tabla.

---

## 6. Verificación

| Caso | Resultado |
|---|---|
| Catálogos reales | 17 tipos de documento, 3 sexos, 249 países, 33 departamentos, 1.123 municipios |
| Normalización de nombre | `"Ana   María"` → `"Ana María"` |
| Edad calculada | 34 años junto al campo, en vivo |
| Vista previa | Refleja documento, nacimiento, contacto, residencia y «Sin registrar» |
| Municipio dependiente | Antioquia → Medellín; la vista previa muestra «Medellín, Antioquia» |
| Confirmación | Resumen correcto antes de crear |
| Doble clic | **Un solo paciente** en base |
| Persistencia | Paciente + contacto con teléfono, correo, dirección y canal |
| Duplicado exacto | Bloquea el envío, muestra teléfono enmascarado |
| Descartar duplicado | Exige ≥10 caracteres de justificación; luego habilita |
| Ficha | 5 pestañas, Resumen por defecto, datos reales |
| Móvil 375 px | Sin desborde, barra fija, botón de 44 px, vista previa visible |
| Consola | 0 recursos con error |

**Tests:** 16 nuevos en `duplicate-detection.test.ts` (425 en total, antes 409).
`biome` y `tsc` limpios; `vite build` correcto.

Un test corrigió una suposición mía: yo daba por hecho que el mismo número con
**distinto tipo de documento** no era la misma persona. Es al revés — el menor
con TI que cumple 18 y recibe CC es el duplicado más frecuente en Colombia. El
código ya lo marcaba como coincidencia posible; se corrigió la prueba y quedó
documentado el motivo.

---

## 7. Pendientes conocidos

- **Información adicional** (nacionalidad, etnia, ocupación, estado civil,
  lengua) queda como acordeón informativo: **el modelo no tiene esas columnas**.
  Requiere migración antes de poder capturarlas.
- **Autocompletar desde PDF** existe como endpoint (`/api/patients/extract-from-pdf`)
  pero en esta pantalla el botón solo informa; conectarlo es trabajo aparte.
- **Registrar condición de fallecido** debe vivir en «Más acciones» de la ficha
  con permiso y justificación; hoy el campo solo existe en el formulario de
  edición heredado.
- El **canal preferido** se guarda dentro de `address` por falta de columna
  propia. Funciona y se lee bien en la ficha, pero es un apaño: merece columna.
