/**
 * El espacio de trabajo de cada rol: qué pantallas son **su oficio**.
 *
 * `ROUTE_PERMISSIONS` contesta «¿tiene permiso?». Esto contesta otra pregunta,
 * que no es la misma: «¿es parte de su trabajo?». Mezclarlas es lo que hacía
 * que un médico tuviera en el menú 35 de las 42 rutas —más que el
 * administrador de seguridad, que tenía 19—, incluida la consola de admisión,
 * el calendario de todos los profesionales y la administración de sedes.
 *
 * El caso que lo explica solo: `/facilities/*` exige `facilities.read`, y ese
 * permiso lo tienen siete de los nueve roles porque hace falta para **rellenar
 * un desplegable de sedes**. Leer el catálogo y abrir la pantalla de
 * administración de sedes son cosas distintas que hoy comparten permiso.
 *
 * **Esta capa nunca concede nada.** Una ruta se ve si el permiso la deja pasar
 * **y** además pertenece al oficio. Un menú más corto no es seguridad: si
 * alguien teclea la URL a mano, quien debe negarle es el servidor, no el menú.
 * Por eso el alcance de agenda se arregló primero en el servidor.
 *
 * Ver `docs/arquitectura-de-roles.md`.
 */

/**
 * Siempre visibles: no son de nadie en particular.
 *
 * `/` **no** esta aqui. Cada oficio tiene un inicio y solo uno: para el clinico
 * es su jornada, y para quien coordina es el panel operativo. Dejar las dos
 * entradas daria un menu con dos puertas al mismo sitio, porque `/` redirige a
 * la jornada de quien solo es clinico.
 */
const COMMON_ROUTES = ["/forbidden", "/settings/security"] as const;

/**
 * Roles sin espacio declarado.
 *
 * No es un olvido: para la auditoría y el soporte **la amplitud es el oficio**.
 * Recortarles el menú sería quitarles la herramienta. Cuando un rol no aparece
 * aquí, manda el permiso y nada más.
 */
export const WORKSPACES: Record<string, readonly string[]> = {
  /*
    Su pregunta es «¿a qué pacientes debo atender y qué tengo que hacer con
    ellos?». Todo lo que no la conteste, fuera: nada de admisión, de agendar,
    del calendario de otros, de sedes ni de catálogos.
  */
  physician: [
    "/mi-jornada",
    /* Su agenda en calendario. Es la misma pantalla que usa Admisión,
       acotada por el servidor a su vínculo y sin los filtros que para él
       no significan nada. */
    "/appointments",
    "/patients",
    "/encounters",
    "/clinical-documents",
    "/medication-orders",
    "/service-requests",
    "/interconsultations",
    "/referrals",
    "/incapacity-certificates",
    "/censo",
    "/traspasos",
    "/attachments",
    "/chat",
  ],

  /*
    «¿Qué pacientes debo preparar?». Comparte lo clínico con el médico, pero no
    la prescripción ni la agenda: preparar y ordenar son actos distintos.
  */
  nurse: [
    "/mi-jornada",
    "/patients",
    "/encounters",
    "/clinical-documents",
    "/service-requests",
    "/censo",
    "/traspasos",
    "/attachments",
  ],

  /*
    «¿Qué recetas tengo pendientes de entregar?». Ve la receta, el paciente y
    sus alergias —para poder frenar—, no la historia completa. La dispensación
    se hace dentro del episodio, al que se llega desde la receta.

    **«Atenciones» no es suya**, aunque el permiso se la deje abrir: esa lista
    contesta «qué he atendido yo», y farmacia no atiende. Ofrecerla en el menú
    la llevaría a una pantalla vacía que se lee como «no hay trabajo».
  */
  pharmacy: ["/patients", "/medication-orders", "/desperdicio"],

  /*
    «¿Qué pacientes tengo que gestionar?». Ve **que** hay una cita, no de qué
    trata: nada de historia clínica ni de resultados.
  */
  reception: [
    "/",
    "/agenda/admision",
    "/agenda/agendar",
    "/agenda/confirmacion",
    "/agenda/lista-espera",
    "/agenda/avisos",
    "/patients",
    "/appointments",
  ],

  /*
    «¿Qué disponibilidad tengo?». Administra oferta, no pacientes — y el
    calendario ya le oculta el nombre del paciente porque no tiene
    `patients.read`.
  */
  scheduling_admin: [
    "/",
    "/agenda/maestro",
    "/agenda/disponibilidad",
    "/agenda/bloqueos",
    "/agenda/lista-espera",
  ],

  /* «¿Qué servicios debo cobrar?». El acto clínico, no su contenido. */
  billing: [
    "/",
    "/appointments",
    "/patients",
    "/encounters",
    "/catalogs",
    "/regulatory-tasks",
  ],
};

/**
 * `true` si la ruta pertenece al oficio de alguno de estos roles.
 *
 * Con varios roles se **suma**, no se corta: quien es médico y jefe de
 * servicio necesita las dos cosas. Y si alguno de sus roles no declara espacio
 * —auditoría, soporte— manda el permiso, porque para ellos la amplitud es el
 * trabajo.
 */
export function routeInWorkspace(
  path: string,
  roleCodes: readonly string[]
): boolean {
  if (roleCodes.length === 0) {
    return true;
  }

  const declared = roleCodes.filter((code) => code in WORKSPACES);
  if (declared.length !== roleCodes.length) {
    return true;
  }

  if ((COMMON_ROUTES as readonly string[]).includes(path)) {
    return true;
  }

  return declared.some((code) =>
    (WORKSPACES[code] ?? []).some(
      (route) => path === route || path.startsWith(`${route}/`)
    )
  );
}

/** `true` si alguno de los roles del usuario declara espacio de trabajo. */
export function hasDeclaredWorkspace(roleCodes: readonly string[]): boolean {
  return roleCodes.length > 0 && roleCodes.every((code) => code in WORKSPACES);
}
