import { Badge } from "@ibt-his-platform/ui/components/badge";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@ibt-his-platform/ui/components/card";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  Building2,
  CalendarClock,
  ClipboardList,
  FileSignature,
  FlaskConical,
  Pill,
  Stethoscope,
  Timer,
} from "lucide-react";
import { ClinicalCode } from "@/components/clinical-code";
import { PersonAvatar } from "@/components/person-avatar";
import {
  encounterClassLabel,
  participantRoleLabel,
} from "@/lib/clinical-labels";
import { orpc } from "@/utils/orpc";

function formatMoment(value: Date | string): string {
  return new Date(value).toLocaleString("es-PE", {
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

/** Duracion legible entre el inicio y el cierre —o ahora, si sigue abierta. */
function elapsedSince(startedAt: Date | string, endedAt: Date | string | null) {
  const end = endedAt ? new Date(endedAt).getTime() : Date.now();
  const minutes = Math.max(
    0,
    Math.round((end - new Date(startedAt).getTime()) / 60_000)
  );
  if (minutes < 60) {
    return `${minutes} min`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const rest = minutes % 60;
    return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
  }
  return `${Math.floor(hours / 24)} d ${hours % 24} h`;
}

function SummaryRow({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Stethoscope;
  label: string;
  value: React.ReactNode;
}) {
  return (
    <div className="flex gap-2">
      <Icon className="mt-0.5 shrink-0 text-muted-foreground" size={13} />
      <div className="min-w-0">
        <p className="text-[11px] text-muted-foreground">{label}</p>
        {/*
          El valor no siempre es texto: hay filas que muestran un componente con
          su propio esqueleto de carga, y un <div> dentro de un <p> es HTML
          invalido — el navegador cierra el parrafo por su cuenta y el arbol que
          pinta deja de coincidir con el que React espera.
        */}
        <div className="font-medium text-xs">{value}</div>
      </div>
    </div>
  );
}

/**
 * Panel lateral de la atención.
 *
 * Responde de un vistazo tres preguntas que si no están a la vista nadie va a
 * buscar: en qué consiste esta atención, qué queda pendiente y quién está
 * respondiendo por ella.
 *
 * Los pendientes se cuentan de lo que hay registrado. Un contador en cero es un
 * dato —no hay nada pendiente—, distinto de no mostrar la fila, que dejaría en
 * duda si se comprobó.
 */
export function EncounterSidebar({
  encounterClass,
  encounterId,
  endedAt,
  patientId,
  reasonForVisit,
  serviceUnitName,
  siteName,
  startedAt,
}: {
  encounterClass: string;
  encounterId: string;
  endedAt: Date | string | null;
  patientId: string;
  reasonForVisit: string;
  serviceUnitName: React.ReactNode;
  siteName: React.ReactNode;
  startedAt: Date | string;
}) {
  const { data: medications } = useQuery(
    orpc.medicationOrders.list.queryOptions({
      input: { encounterId, limit: 100, offset: 0 },
    })
  );

  const { data: requests } = useQuery(
    orpc.serviceRequests.list.queryOptions({
      input: { encounterId, limit: 100, offset: 0 },
    })
  );

  const { data: documents } = useQuery(
    orpc.clinicalDocuments.list.queryOptions({
      input: { encounterId, limit: 100, offset: 0 },
    })
  );

  const { data: allergies } = useQuery({
    ...orpc.clinicalRecords.listAllergies.queryOptions({
      input: { patientId },
    }),
    enabled: Boolean(patientId),
  });

  const { data: participants } = useQuery(
    orpc.encounterParticipants.list.queryOptions({
      input: { encounterId, limit: 25, offset: 0 },
    })
  );

  const pendingResults = (requests?.items ?? []).filter(
    (request) => request.status !== "completed"
  ).length;
  const unsignedDocuments = (documents?.documents ?? []).filter(
    (item) => item.status === "draft"
  ).length;
  const activeAllergies = (allergies ?? []).filter(
    (allergy) => allergy.status === "active"
  ).length;

  const pending = [
    {
      icon: Pill,
      label: "Órdenes médicas",
      value: medications?.total ?? 0,
    },
    {
      icon: FlaskConical,
      label: "Resultados pendientes",
      value: pendingResults,
    },
    {
      icon: FileSignature,
      label: "Documentos por firmar",
      value: unsignedDocuments,
    },
  ];

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Resumen de atención</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <SummaryRow
            icon={Stethoscope}
            label="Motivo de consulta"
            value={reasonForVisit}
          />
          <SummaryRow
            icon={ClipboardList}
            label="Servicio"
            value={serviceUnitName}
          />
          {/*
            Era «Modalidad», leida de `careModality`. Esa columna se retiro al
            legado (ADR-0001): decia lo mismo que la clase con vocabulario
            colombiano. Ahora se lee de donde vive el hecho.
          */}
          <SummaryRow
            icon={Building2}
            label="Clase de atención"
            value={<ClinicalCode value={encounterClassLabel(encounterClass)} />}
          />
          <SummaryRow icon={Building2} label="Sede" value={siteName} />
          <SummaryRow
            icon={CalendarClock}
            label="Fecha y hora de inicio"
            value={formatMoment(startedAt)}
          />
          <SummaryRow
            icon={Timer}
            label={endedAt ? "Duración" : "Tiempo transcurrido"}
            value={
              <Badge className="border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-100">
                {elapsedSince(startedAt, endedAt)}
              </Badge>
            }
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Pendientes</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {pending.map((item) => (
            <div
              className="flex items-center justify-between gap-2"
              key={item.label}
            >
              <span className="flex items-center gap-2 text-xs">
                <item.icon className="text-muted-foreground" size={13} />
                {item.label}
              </span>
              <span className="rounded-sm bg-muted px-2 py-0.5 font-medium text-xs tabular-nums">
                {item.value}
              </span>
            </div>
          ))}

          {activeAllergies > 0 ? (
            <div className="flex items-center justify-between gap-2 border-t pt-2">
              <span className="flex items-center gap-2 text-red-700 text-xs dark:text-red-300">
                <AlertTriangle size={13} />
                Alertas clínicas
              </span>
              <span className="rounded-sm bg-red-100 px-2 py-0.5 font-medium text-red-800 text-xs tabular-nums dark:bg-red-950 dark:text-red-200">
                {activeAllergies}
              </span>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Participantes</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {(participants?.items ?? []).length === 0 ? (
            <p className="text-muted-foreground text-xs">
              Ningún profesional registrado como participante de esta atención.
            </p>
          ) : (
            (participants?.items ?? []).map((participant) => (
              <div className="flex items-center gap-2" key={participant.id}>
                <PersonAvatar name={participant.practitionerName} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-xs">
                    {participant.practitionerName ?? participant.practitionerId}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    <ClinicalCode
                      value={participantRoleLabel(participant.participantRole)}
                    />
                  </p>
                </div>
                {participant.endedAt ? null : (
                  <Badge className="border-emerald-300 bg-emerald-50 text-[10px] text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-100">
                    Activo
                  </Badge>
                )}
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
