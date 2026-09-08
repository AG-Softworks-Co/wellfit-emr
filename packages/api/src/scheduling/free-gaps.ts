/**
 * Cupos contiguos que se leen como una sola franja libre.
 *
 * Una parrilla de siete de la mañana a ocho de la tarde con citas de treinta
 * minutos son veintiseis cupos por profesional. Pintados uno a uno, la agenda
 * del dia de una sede con seis profesionales enseña ciento cincuenta
 * rectangulos identicos con el mismo boton: es exactamente el ruido que impide
 * ver lo unico que importa mirando huecos —**donde hay un rato libre y cuanto
 * dura**—.
 *
 * Los cupos seguidos del mismo profesional son ese rato. Se juntan en una
 * franja que dice de cuando a cuando va y cuantos cupos contiene; al reservar
 * se vuelve al cupo concreto, que es lo que el servidor entiende.
 *
 * Modulo puro.
 */

export interface Gappable {
  endAt: Date;
  /** Lo que tiene que coincidir para que dos cupos sean el mismo rato. */
  groupKey: string;
  id: string;
  startAt: Date;
}

export interface MergedGap<T extends Gappable> {
  endAt: Date;
  /** Los cupos que la componen, en orden. */
  items: T[];
  /** El primer cupo: el que se reserva si alguien pulsa la franja. */
  leadId: string;
  startAt: Date;
}

/**
 * Tolerancia entre dos cupos para considerarlos seguidos.
 *
 * Una parrilla con descanso entre citas deja huecos de unos minutos que no son
 * un descanso de verdad: son el margen del propio cupo. Un minuto de diferencia
 * no parte la franja; media hora si.
 */
const CONTIGUOUS_TOLERANCE_MS = 60_000;

/**
 * Junta los cupos seguidos del mismo grupo en franjas.
 *
 * El `groupKey` lo decide quien llama: normalmente el profesional, porque dos
 * huecos a la misma hora de dos medicos distintos no son un rato libre de una
 * hora, son dos ratos de media.
 */
export function mergeContiguous<T extends Gappable>(
  items: readonly T[]
): MergedGap<T>[] {
  const sorted = [...items].sort(
    (a, b) =>
      a.groupKey.localeCompare(b.groupKey) ||
      a.startAt.getTime() - b.startAt.getTime()
  );

  const merged: MergedGap<T>[] = [];
  let current: MergedGap<T> | null = null;
  let currentKey = "";

  for (const item of sorted) {
    const continues =
      current !== null &&
      currentKey === item.groupKey &&
      item.startAt.getTime() - current.endAt.getTime() <=
        CONTIGUOUS_TOLERANCE_MS;

    if (current && continues) {
      current.items.push(item);
      current.endAt = new Date(
        Math.max(current.endAt.getTime(), item.endAt.getTime())
      );
      continue;
    }

    if (current) {
      merged.push(current);
    }
    currentKey = item.groupKey;
    current = {
      endAt: item.endAt,
      items: [item],
      leadId: item.id,
      startAt: item.startAt,
    };
  }

  if (current) {
    merged.push(current);
  }

  return merged.sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
}
