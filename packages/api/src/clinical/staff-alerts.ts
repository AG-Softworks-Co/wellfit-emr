/**
 * Avisos al personal: lo que un servicio tiene que atender ahora.
 *
 * Los avisos que ya existian son **para el paciente** —recordatorios por SMS o
 * correo, con su bandeja de salida y sus reintentos—. Esto es lo contrario:
 * nadie sale del sistema, el destinatario es un servicio y lo que se avisa es
 * trabajo pendiente.
 *
 * La diferencia que sostiene todo lo demas: **un aviso no se cierra porque
 * alguien lo lea, sino porque el hecho que lo provoco deja de ser cierto.** El
 * aviso de un traspaso pendiente se apaga cuando alguien acepta el traspaso, no
 * cuando alguien pulsa «visto». Una bandeja que se vacia leyendo se vacia sola
 * el primer dia y deja de decir nada el segundo.
 *
 * Se puede marcar como **visto**, que es otra cosa: sirve para que el equipo
 * sepa que alguien esta en ello. El aviso sigue abierto.
 *
 * Modulo puro, reutilizable: el traspaso es su primer usuario, no el unico.
 */

export type AlertSeverity = "critical" | "info" | "warning";

export type AlertStatus = "open" | "resolved";

/**
 * De donde nace un aviso.
 *
 * Cada tipo declara cuanto tarda en escalar y que texto lleva, para que dos
 * sitios distintos no describan el mismo hecho de dos maneras.
 */
export const ALERT_KINDS = ["handoff.pending"] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];

export interface AlertKindSpec {
  /** Minutos hasta que el aviso sube de severidad. */
  escalateAfterMinutes: number;
  /** Severidad con la que nace. */
  initialSeverity: AlertSeverity;
  label: string;
}

export const ALERT_KIND_SPECS: Readonly<Record<AlertKind, AlertKindSpec>> = {
  "handoff.pending": {
    escalateAfterMinutes: 30,
    initialSeverity: "info",
    label: "Traspaso pendiente de aceptar",
  },
};

export function isAlertKind(value: string): value is AlertKind {
  return (ALERT_KINDS as readonly string[]).includes(value);
}

export interface StaffAlert {
  createdAt: Date;
  id: string;
  kind: string;
  severity: string;
  status: string;
}

/**
 * Severidad de un aviso **ahora**, no cuando nacio.
 *
 * Un traspaso sin aceptar a los cinco minutos es normal; a la hora, ya no. Que
 * la severidad se calcule en lectura y no se congele al crearlo evita tener un
 * trabajo en segundo plano cuya unica tarea sea subir numeros de columna.
 */
export function currentSeverity(
  alert: Pick<StaffAlert, "createdAt" | "kind" | "severity">,
  now: number = Date.now()
): AlertSeverity {
  const base = (alert.severity as AlertSeverity) ?? "info";
  if (!isAlertKind(alert.kind)) {
    return base;
  }

  const spec = ALERT_KIND_SPECS[alert.kind];
  const minutes = (now - alert.createdAt.getTime()) / 60_000;
  if (minutes < spec.escalateAfterMinutes) {
    return base;
  }

  /* Un aviso escala un peldaño, no hasta el techo: subir todo a crítico haría
     que «crítico» dejara de significar algo. */
  return base === "info" ? "warning" : "critical";
}

const SEVERITY_RANK: Readonly<Record<AlertSeverity, number>> = {
  critical: 0,
  info: 2,
  warning: 1,
};

/**
 * Lo que se añade a un aviso al ordenarlo.
 *
 * Es generico para conservar los campos de quien llama —titulo, cuerpo, el
 * servicio— en vez de recortarlos a los cuatro que esta logica necesita.
 */
export type RankedAlert<T extends StaffAlert = StaffAlert> = T & {
  /** La que toca ahora, ya escalada. */
  effectiveSeverity: AlertSeverity;
  minutesOpen: number;
};

/**
 * Ordena lo abierto: primero lo grave, y a igual gravedad lo que lleva mas
 * tiempo esperando.
 *
 * Ordenar solo por fecha entierra un aviso critico recien creado bajo veinte
 * avisos informativos de la mañana.
 */
export function rankAlerts<T extends StaffAlert>(
  alerts: readonly T[],
  now: number = Date.now()
): RankedAlert<T>[] {
  return alerts
    .map((alert) => ({
      ...alert,
      effectiveSeverity: currentSeverity(alert, now),
      minutesOpen: Math.max(
        0,
        Math.floor((now - alert.createdAt.getTime()) / 60_000)
      ),
    }))
    .sort(
      (a, b) =>
        SEVERITY_RANK[a.effectiveSeverity] -
          SEVERITY_RANK[b.effectiveSeverity] || b.minutesOpen - a.minutesOpen
    );
}

/**
 * Clave que identifica el hecho, no el aviso.
 *
 * Sin ella, entregar un traspaso y que la pantalla reintente crearia dos
 * avisos del mismo paciente. Con ella, el segundo intento no hace nada: el
 * hecho ya estaba avisado.
 */
export function dedupeKeyFor(kind: string, entityId: string): string {
  return `${kind}:${entityId}`;
}

/** Cuantos avisos abiertos hay de cada gravedad. */
export function countBySeverity(
  alerts: readonly { effectiveSeverity: AlertSeverity }[]
): Record<AlertSeverity, number> {
  const counts: Record<AlertSeverity, number> = {
    critical: 0,
    info: 0,
    warning: 0,
  };
  for (const alert of alerts) {
    counts[alert.effectiveSeverity]++;
  }
  return counts;
}
