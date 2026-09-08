import { Button, buttonVariants } from "@ibt-his-platform/ui/components/button";
import { cn } from "@ibt-his-platform/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  ClipboardPlus,
  FileUp,
  Mail,
  MapPin,
  Phone,
  Printer,
  ScrollText,
  ShieldCheck,
  User,
} from "lucide-react";

import { sexLabel } from "@/lib/clinical-labels";
import { orpc } from "@/utils/orpc";

import { ageOf, type ProfilePatient } from "./patient-profile-header";

const NOT_SET = "Sin registrar";

function Card({
  action,
  children,
  title,
}: {
  action?: React.ReactNode;
  children: React.ReactNode;
  title: string;
}) {
  return (
    <section
      aria-label={title}
      className="rounded-xl border bg-card p-4 shadow-sm"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="font-semibold text-[15px]">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function Item({
  icon: Icon,
  label,
  value,
}: {
  icon?: typeof User;
  label: string;
  value: React.ReactNode;
}) {
  return (
    <div className="flex gap-2.5">
      {Icon && (
        <Icon
          aria-hidden="true"
          className="mt-0.5 shrink-0 text-muted-foreground"
          size={15}
        />
      )}
      <div className="min-w-0">
        <p className="text-[11px] text-muted-foreground">{label}</p>
        <p className="text-sm">{value}</p>
      </div>
    </div>
  );
}

function EmptyBlock({
  action,
  icon: Icon,
  message,
}: {
  action?: React.ReactNode;
  icon: typeof User;
  message: string;
}) {
  return (
    <div className="flex flex-col items-center gap-2.5 rounded-lg border border-dashed px-4 py-7 text-center">
      <Icon aria-hidden="true" className="text-muted-foreground/50" size={26} />
      <p className="text-muted-foreground text-xs">{message}</p>
      {action}
    </div>
  );
}

/**
 * Pestaña «Resumen» de la ficha. Todo lo que muestra viene de la base: si el
 * paciente es nuevo, los bloques clínicos dicen que están vacíos en vez de
 * inventar actividad.
 */
export function PatientSummaryTab({
  canWrite,
  patient,
}: {
  canWrite: boolean;
  patient: ProfilePatient;
}) {
  const { data: contacts } = useQuery(
    orpc.patientContacts.list.queryOptions({
      input: { patientId: patient.id, limit: 20, offset: 0 },
    })
  );
  const { data: coverages } = useQuery(
    orpc.coverage.list.queryOptions({
      input: { patientId: patient.id, limit: 10, offset: 0 },
    })
  );
  const { data: encounters } = useQuery(
    orpc.encounters.list.queryOptions({
      input: { patientId: patient.id, limit: 5, offset: 0 },
    })
  );
  const { data: appointments } = useQuery(
    orpc.appointments.list.queryOptions({
      input: { patientId: patient.id, limit: 5, offset: 0 },
    })
  );

  const contactList = contacts?.items ?? [];
  const primary = contactList.find((item) => item.contactType === "self");
  const guardian = contactList.find((item) => item.contactType === "guardian");
  const coverage = coverages?.items.at(0) ?? null;
  const encounterList = encounters?.encounters ?? [];
  const upcoming = (appointments?.appointments ?? []).filter(
    (item) =>
      item.scheduledAt >= new Date() &&
      item.status !== "cancelled" &&
      item.status !== "no-show"
  );

  // La dirección guarda «dirección, barrio · Canal preferido: X».
  const [addressPart, channelPart] = (primary?.address ?? "").split(" · ");

  const pending = [
    {
      done: Boolean(primary?.phone),
      label: "Contacto verificado",
      action: "Verificar",
      to: "/patients/$patientId" as const,
    },
    {
      done: coverage !== null,
      label: "Aseguramiento",
      action: "Registrar",
      to: "/patients/$patientId" as const,
    },
  ];

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-4">
        <Card title="Datos del paciente">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Item
              label="Tipo y número de documento"
              value={`${patient.primaryDocumentType} ${patient.primaryDocumentNumber}`}
            />
            <Item
              label="Fecha de nacimiento"
              value={`${patient.birthDate.toLocaleDateString("es-PE", {
                day: "numeric",
                month: "long",
                year: "numeric",
              })} · ${ageOf(patient.birthDate)} años`}
            />
            <Item
              label="Sexo asignado al nacer"
              value={sexLabel(patient.sexAtBirth).label}
            />
            <Item
              label="Identidad de género"
              value={patient.genderIdentity ?? NOT_SET}
            />
          </div>
        </Card>

        <Card title="Contacto y residencia">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Item
              icon={Phone}
              label="Teléfono móvil"
              value={primary?.phone ?? NOT_SET}
            />
            <Item
              icon={Mail}
              label="Correo electrónico"
              value={primary?.email ?? NOT_SET}
            />
            <Item
              label="Canal preferido"
              value={channelPart?.replace("Canal preferido: ", "") ?? NOT_SET}
            />
            <Item
              icon={MapPin}
              label="Dirección"
              value={addressPart || NOT_SET}
            />
          </div>
          {guardian && (
            <div className="mt-3 border-t pt-3">
              <Item
                icon={User}
                label="Responsable o acompañante"
                value={`${guardian.fullName ?? ""}${guardian.phone ? ` · ${guardian.phone}` : ""}`}
              />
            </div>
          )}
        </Card>

        <Card
          action={
            coverage ? null : (
              <span className="text-muted-foreground text-xs">
                Se registra desde Administrativo
              </span>
            )
          }
          title="Aseguramiento"
        >
          {coverage ? (
            <div className="grid gap-3 sm:grid-cols-3">
              <Item label="Tipo de afiliado" value={coverage.affiliateType} />
              <Item
                label="Número de afiliación"
                value={coverage.policyNumber ?? NOT_SET}
              />
              <Item label="Plan" value={coverage.coveragePlanCode ?? NOT_SET} />
            </div>
          ) : (
            <p className="flex items-center gap-2 text-amber-700 text-sm dark:text-amber-400">
              <AlertTriangle aria-hidden="true" size={15} />
              Sin registrar
            </p>
          )}
        </Card>

        <div className="grid gap-4 sm:grid-cols-2">
          <Card title="Actividad clínica">
            {encounterList.length === 0 ? (
              <EmptyBlock
                action={
                  canWrite ? (
                    <Link
                      className={buttonVariants({
                        size: "sm",
                        variant: "outline",
                      })}
                      to="/encounters"
                    >
                      Iniciar atención
                    </Link>
                  ) : undefined
                }
                icon={ClipboardPlus}
                message="Este paciente aún no tiene atenciones. Inicia una atención para registrar su información clínica."
              />
            ) : (
              <ul className="space-y-2">
                {encounterList.map((item) => (
                  <li key={item.id}>
                    <Link
                      className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm hover:bg-muted/50"
                      params={{ encounterId: item.id }}
                      search={{ tab: undefined }}
                      to="/encounters/$encounterId"
                    >
                      <span className="min-w-0 truncate">
                        {item.startedAt.toLocaleDateString("es-PE")}
                      </span>
                      <ChevronRight size={14} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Próximas citas">
            {upcoming.length === 0 ? (
              <EmptyBlock
                action={
                  canWrite ? (
                    <Link
                      className={buttonVariants({
                        size: "sm",
                        variant: "outline",
                      })}
                      to="/agenda/agendar"
                    >
                      Agendar primera cita
                    </Link>
                  ) : undefined
                }
                icon={CalendarDays}
                message="No hay citas programadas. Agenda la primera cita para este paciente."
              />
            ) : (
              <ul className="space-y-2">
                {upcoming.map((item) => (
                  <li key={item.id}>
                    <Link
                      className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm hover:bg-muted/50"
                      params={{ appointmentId: item.id }}
                      to="/appointments/$appointmentId"
                    >
                      <span className="min-w-0 truncate">
                        {item.scheduledAt.toLocaleString("es-PE", {
                          day: "2-digit",
                          month: "short",
                          hour: "2-digit",
                          minute: "2-digit",
                          hour12: false,
                        })}{" "}
                        · {item.reason}
                      </span>
                      <ChevronRight className="shrink-0" size={14} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      <div className="min-w-0 space-y-4">
        <Card title="Alertas">
          <p className="flex items-center gap-2 text-sm">
            <CheckCircle2
              aria-hidden="true"
              className="text-emerald-600"
              size={15}
            />
            Sin alertas registradas
          </p>
        </Card>

        <Card title="Información pendiente">
          <ul className="space-y-2">
            {pending.map((item) => (
              <li
                className="flex items-center justify-between gap-2 text-sm"
                key={item.label}
              >
                <span className="min-w-0 truncate">{item.label}</span>
                <span
                  className={cn(
                    "flex shrink-0 items-center gap-1.5 text-xs",
                    item.done
                      ? "text-emerald-700 dark:text-emerald-400"
                      : "text-amber-700 dark:text-amber-400"
                  )}
                >
                  {item.done ? (
                    <>
                      <CheckCircle2 size={13} /> Completo
                    </>
                  ) : (
                    <>
                      <AlertTriangle size={13} /> Pendiente
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </Card>

        <Card title="Datos administrativos">
          <div className="space-y-2.5">
            <Item
              icon={ShieldCheck}
              label="Identificador"
              value={
                <span className="font-mono text-xs">
                  {patient.id.slice(0, 13)}…
                </span>
              }
            />
          </div>
        </Card>

        <Card title="Acciones rápidas">
          <ul className="space-y-1">
            <li>
              <Button
                className="w-full justify-start"
                onClick={() => window.print()}
                type="button"
                variant="ghost"
              >
                <Printer className="mr-2" size={15} />
                Imprimir identificación
              </Button>
            </li>
            <li>
              <Link
                className={cn(
                  buttonVariants({ variant: "ghost" }),
                  "w-full justify-start"
                )}
                to="/attachments"
              >
                <FileUp className="mr-2" size={15} />
                Adjuntar documento
              </Link>
            </li>
            <li>
              <Link
                className={cn(
                  buttonVariants({ variant: "ghost" }),
                  "w-full justify-start"
                )}
                to="/audit-events"
              >
                <ScrollText className="mr-2" size={15} />
                Ver auditoría
              </Link>
            </li>
          </ul>
        </Card>
      </div>
    </div>
  );
}
