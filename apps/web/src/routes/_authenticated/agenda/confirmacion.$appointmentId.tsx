import { scheduleModalityLabel } from "@ibt-his-platform/api/clinical/code-labels";
import { Button, buttonVariants } from "@ibt-his-platform/ui/components/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@ibt-his-platform/ui/components/card";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  Clock,
  FileText,
  Info,
  MapPin,
  Plus,
  Printer,
  Stethoscope,
  UserRound,
} from "lucide-react";

import { PageHeader } from "@/components/page-header";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import { orpc } from "@/utils/orpc";

import { formatDateLong, formatTime } from "./-components/agenda-shared";

export const Route = createFileRoute(
  "/_authenticated/agenda/confirmacion/$appointmentId"
)({
  beforeLoad: routeAccessBeforeLoad("/agenda/agendar"),
  component: BookingConfirmationPage,
});

const PATIENT_INSTRUCTIONS = [
  "Preséntese 15 minutos antes para el registro de admisión.",
  "Traiga su documento de identidad físico y el carné de la EPS.",
  "Traiga resultados de exámenes previos, si aplica.",
];

/** Paso 3 de Admisión: comprobante de la cita, imprimible en PDF. */
function BookingConfirmationPage() {
  const { appointmentId } = Route.useParams();

  const { data, isLoading } = useQuery(
    orpc.scheduling.getBookingReceipt.queryOptions({ input: { appointmentId } })
  );

  if (isLoading || !data) {
    return (
      <div className="p-6 text-muted-foreground text-sm">
        Cargando comprobante...
      </div>
    );
  }

  const endsAt = new Date(
    data.scheduledAt.getTime() + data.durationMinutes * 60_000
  );

  return (
    <div className="flex flex-col">
      <div className="print:hidden">
        <PageHeader
          breadcrumbs={[
            { label: "Maestro de Agenda" },
            { label: "Admisión", to: "/agenda/agendar" },
            { label: "Confirmación" },
          ]}
          description="Paso 3 de 3 · La reserva quedó confirmada y registrada en el sistema."
          icon={CheckCircle2}
          iconBgClass="bg-emerald-500/10 text-emerald-600"
          title="Cita asignada correctamente"
        />
      </div>

      <div className="p-4">
        <div className="mb-6 hidden text-center print:block">
          <h1 className="font-semibold text-xl">Comprobante de cita</h1>
          <p className="text-sm">IBT HIS Platform · {data.siteName ?? ""}</p>
        </div>

        <div className="mb-4 flex flex-col items-center gap-2 py-4 text-center print:hidden">
          <span className="flex size-14 items-center justify-center rounded-sm bg-emerald-500 text-white">
            <CheckCircle2 size={28} />
          </span>
          <h2 className="font-semibold text-2xl">
            Cita asignada correctamente
          </h2>
          <p className="text-muted-foreground text-sm">
            La reserva ha sido confirmada y registrada en el sistema.
          </p>
        </div>

        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <Card className="rounded-sm border-l-4 border-l-emerald-500">
            <CardHeader className="border-b py-3">
              <CardTitle className="flex items-center gap-2 text-sm">
                <ClipboardList size={16} />
                Detalle de la cita
              </CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 pt-4 sm:grid-cols-2">
              <ReceiptField
                icon={UserRound}
                label="Paciente"
                secondary={`Documento: ${data.patientDocument}`}
                value={data.patientName}
              />
              <ReceiptField
                icon={CalendarDays}
                label="Fecha y hora"
                secondary={`${formatTime(data.scheduledAt)} – ${formatTime(endsAt)} (${data.durationMinutes} min)`}
                value={formatDateLong(data.scheduledAt)}
              />
              <ReceiptField
                icon={Stethoscope}
                label="Profesional"
                secondary={data.specialtyName ?? "Sin especialidad"}
                value={data.practitionerName ?? "Por asignar"}
              />
              <ReceiptField
                icon={MapPin}
                label="Ubicación"
                secondary={`${data.serviceUnitName ?? "Sin consultorio"}${
                  data.modality
                    ? ` · ${scheduleModalityLabel(data.modality).label}`
                    : ""
                }`}
                value={data.siteName ?? "—"}
              />
              <ReceiptField
                icon={FileText}
                label="Motivo"
                secondary={data.notes ?? undefined}
                value={data.reason}
              />
              <ReceiptField
                icon={Clock}
                label="Registro"
                secondary={`Código: ${data.appointmentId.slice(0, 8).toUpperCase()}`}
                value={`${formatDateLong(data.createdAt)} ${formatTime(data.createdAt)}`}
              />
            </CardContent>
          </Card>

          <div className="space-y-3">
            <Card className="rounded-sm border-primary/30 bg-primary/5">
              <CardHeader className="py-3">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Info size={16} />
                  Instrucciones para el paciente
                </CardTitle>
              </CardHeader>
              <CardContent className="pt-0">
                <ul className="space-y-2 text-xs">
                  {PATIENT_INSTRUCTIONS.map((item) => (
                    <li className="flex items-start gap-2" key={item}>
                      <span className="mt-1.5 size-1 shrink-0 rounded-full bg-primary" />
                      {item}
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>

            <div className="space-y-2 print:hidden">
              <Button
                className="w-full"
                onClick={() => window.print()}
                type="button"
              >
                <Printer className="mr-2" size={15} />
                Imprimir comprobante (PDF)
              </Button>
              <Link
                className={buttonVariants({
                  variant: "outline",
                  className: "w-full",
                })}
                params={{ appointmentId }}
                to="/appointments/$appointmentId"
              >
                Ver cita en la agenda
              </Link>
              <Link
                className={buttonVariants({
                  variant: "outline",
                  className: "w-full",
                })}
                params={{ patientId: data.patientId }}
                to="/patients/$patientId"
              >
                Abrir historia clínica
              </Link>
              <Link
                className={buttonVariants({
                  variant: "ghost",
                  className: "w-full",
                })}
                to="/agenda/agendar"
              >
                <Plus className="mr-1.5" size={14} />
                Asignar otra cita
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function ReceiptField({
  icon: Icon,
  label,
  value,
  secondary,
}: {
  icon: React.ElementType;
  label: string;
  secondary?: string;
  value: string;
}) {
  return (
    <div className="flex items-start gap-2.5">
      <Icon className="mt-0.5 shrink-0 text-muted-foreground" size={15} />
      <div className="min-w-0">
        <p className="text-[11px] text-muted-foreground uppercase tracking-wide">
          {label}
        </p>
        <p className="font-medium text-sm">{value}</p>
        {secondary && (
          <p className="text-muted-foreground text-xs">{secondary}</p>
        )}
      </div>
    </div>
  );
}
