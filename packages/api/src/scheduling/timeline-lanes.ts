/**
 * Reparto de una agenda solapada en carriles.
 *
 * La agenda del dia de una sede tiene, a las siete de la mañana, tantas citas
 * simultaneas como profesionales atendiendo. Dibujadas una encima de otra se
 * tapan; dibujadas una detras de otra dejan de decir a que hora es cada una.
 * La solucion de toda agenda es repartirlas en **carriles**: cada bloque va al
 * primer carril donde no pisa a nadie, y los que compiten por la misma franja
 * se reparten el ancho.
 *
 * Es logica de agenda —quien se cruza con quien—, no de pintura: quien la usa
 * decide despues cuantos pixeles ocupa un carril.
 *
 * Modulo puro.
 */

export interface TimelineItem {
  /** Minuto de fin, exclusivo. */
  endMinutes: number;
  id: string;
  /** Minuto de inicio dentro del dia. */
  startMinutes: number;
}

export interface PlacedItem<T extends TimelineItem> {
  item: T;
  /** Carril que le toca, empezando en 0. */
  lane: number;
  /** Cuantos carriles se reparten la franja donde vive: su denominador. */
  laneCount: number;
}

/**
 * Dos bloques se pisan si se cruzan en el tiempo.
 *
 * El fin es exclusivo: una cita que acaba a las 08:00 y otra que empieza a las
 * 08:00 son consecutivas, no simultaneas. Tratarlas como simultaneas partiria
 * la agenda en dos columnas para nada.
 */
function overlaps(a: TimelineItem, b: TimelineItem): boolean {
  return a.startMinutes < b.endMinutes && b.startMinutes < a.endMinutes;
}

/** Primer carril donde el bloque no pisa a ninguno de los que ya estan. */
function firstFreeLane<T extends TimelineItem>(
  lanes: T[][],
  candidate: T
): number {
  for (const [index, lane] of lanes.entries()) {
    if (!lane.some((placed) => overlaps(placed, candidate))) {
      return index;
    }
  }
  return lanes.length;
}

/**
 * Grupos de bloques que se tocan entre si, directa o indirectamente.
 *
 * El denominador tiene que ser el del **grupo**, no el del par: si A se cruza
 * con B y B con C, los tres comparten la misma franja aunque A y C no se
 * toquen, y darles anchos distintos dejaria huecos y solapes a la vez.
 */
function clusterize<T extends TimelineItem>(items: readonly T[]): T[][] {
  const clusters: T[][] = [];
  let current: T[] = [];
  let clusterEnd = Number.NEGATIVE_INFINITY;

  for (const item of items) {
    if (current.length > 0 && item.startMinutes >= clusterEnd) {
      clusters.push(current);
      current = [];
      clusterEnd = Number.NEGATIVE_INFINITY;
    }
    current.push(item);
    clusterEnd = Math.max(clusterEnd, item.endMinutes);
  }

  if (current.length > 0) {
    clusters.push(current);
  }
  return clusters;
}

/**
 * Coloca cada bloque en su carril y le dice con cuantos comparte la franja.
 *
 * Se ordena por hora de inicio y, a igualdad, por el mas largo primero: asi el
 * bloque que abarca a los demas queda a la izquierda y la lectura de arriba
 * abajo sigue al reloj.
 */
export function assignLanes<T extends TimelineItem>(
  items: readonly T[]
): PlacedItem<T>[] {
  const sorted = [...items].sort(
    (a, b) =>
      a.startMinutes - b.startMinutes ||
      b.endMinutes - a.endMinutes ||
      a.id.localeCompare(b.id)
  );

  const placed: PlacedItem<T>[] = [];

  for (const cluster of clusterize(sorted)) {
    const lanes: T[][] = [];

    for (const item of cluster) {
      const lane = firstFreeLane(lanes, item);
      if (!lanes[lane]) {
        lanes[lane] = [];
      }
      lanes[lane]?.push(item);
      placed.push({ item, lane, laneCount: 0 });
    }

    /* El denominador es el del grupo entero, ya conocido al cerrarlo. */
    const laneCount = lanes.length;
    for (const entry of placed.slice(placed.length - cluster.length)) {
      entry.laneCount = laneCount;
    }
  }

  return placed;
}

/** Minutos desde la medianoche local: la agenda es del reloj de la sede. */
export function minutesOfDay(moment: Date): number {
  return moment.getHours() * 60 + moment.getMinutes();
}
