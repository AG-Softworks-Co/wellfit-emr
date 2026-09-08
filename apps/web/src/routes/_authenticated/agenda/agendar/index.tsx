import { Button } from "@ibt-his-platform/ui/components/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@ibt-his-platform/ui/components/card";
import { Input } from "@ibt-his-platform/ui/components/input";
import { Label } from "@ibt-his-platform/ui/components/label";
import { cn } from "@ibt-his-platform/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  ArrowRight,
  CalendarCheck2,
  IdCard,
  Search,
  UserRound,
} from "lucide-react";
import { useState } from "react";
import { z } from "zod";
import { PageHeader } from "@/components/page-header";

import { sexLabel } from "@/lib/clinical-labels";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import { orpc } from "@/utils/orpc";

import { ageFromBirthDate, SiteSelect } from "../-components/agenda-shared";

/**
 * Contexto opcional que llega desde un cupo del calendario de `/appointments`.
 * Precarga sede, servicio, especialidad, modalidad, profesional, fecha y hora.
 */
const prefillSearchSchema = z.object({
  date: z.string().optional(),
  modality: z.string().optional(),
  practitionerId: z.string().optional(),
  serviceUnitId: z.string().optional(),
  siteId: z.string().optional(),
  slotId: z.string().optional(),
  specialtyCode: z.string().optional(),
});

export const Route = createFileRoute("/_authenticated/agenda/agendar/")({
  beforeLoad: routeAccessBeforeLoad("/agenda/agendar"),
  component: PatientPickerPage,
  validateSearch: prefillSearchSchema,
});

function initialsFor(first: string, last: string): string {
  return `${first.at(0) ?? ""}${last.at(0) ?? ""}`.toUpperCase();
}

/** Paso 1 de Admisión: elegir el paciente antes de ver la disponibilidad. */
function PatientPickerPage() {
  const prefill = Route.useSearch();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [siteId, setSiteId] = useState("");

  const { data, isLoading } = useQuery(
    orpc.patients.list.queryOptions({
      input: {
        limit: 25,
        offset: 0,
        search: search.trim() || undefined,
        siteId: siteId || undefined,
        sortBy: "lastName1",
        sortDirection: "asc",
      },
    })
  );

  const patients = data?.patients ?? [];

  return (
    <div className="flex flex-col">
      <PageHeader
        breadcrumbs={[
          { label: "Maestro de Agenda" },
          { label: "Admisión" },
          { label: "Paciente" },
        ]}
        description="Paso 1 de 3 · Busque y seleccione el paciente para el que va a agendar."
        icon={UserRound}
        title="Seleccionar paciente"
      />

      <div className="space-y-4 p-4">
        <Card className="rounded-sm">
          <CardHeader className="border-b py-3">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Search size={16} />
              Buscar paciente
            </CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 pt-4 md:grid-cols-[minmax(0,1fr)_260px]">
            <div className="space-y-1">
              <Label htmlFor="patient-search">Nombre o documento</Label>
              <Input
                autoFocus
                id="patient-search"
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Ej. Pérez, 1050000009..."
                value={search}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="agenda-site-select">Sede (opcional)</Label>
              <SiteSelect onChange={setSiteId} value={siteId} />
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-sm">
          <CardHeader className="border-b py-3">
            <CardTitle className="text-sm">
              Pacientes{data ? ` (${data.total})` : ""}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {isLoading && (
              <p className="p-4 text-muted-foreground text-sm">Cargando...</p>
            )}
            {!isLoading && patients.length === 0 && (
              <p className="p-6 text-center text-muted-foreground text-sm">
                No se encontraron pacientes con ese criterio.
              </p>
            )}
            <div className="divide-y">
              {patients.map((item) => (
                <button
                  className={cn(
                    "flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-accent"
                  )}
                  key={item.id}
                  onClick={() =>
                    navigate({
                      to: "/agenda/agendar/$patientId",
                      params: { patientId: item.id },
                      // Conserva la precarga del cupo elegido en el calendario.
                      search: prefill,
                    })
                  }
                  type="button"
                >
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-sm bg-primary/10 font-semibold text-primary text-sm">
                    {initialsFor(item.firstName, item.lastName1)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-sm">
                      {item.firstName} {item.middleName ?? ""} {item.lastName1}{" "}
                      {item.lastName2 ?? ""}
                    </span>
                    <span className="flex flex-wrap items-center gap-x-3 text-muted-foreground text-xs">
                      <span className="flex items-center gap-1">
                        <IdCard size={12} />
                        {item.primaryDocumentType} {item.primaryDocumentNumber}
                      </span>
                      <span>{ageFromBirthDate(item.birthDate)} años</span>
                      <span>{sexLabel(item.sexAtBirth).label}</span>
                    </span>
                  </span>
                  <span className="flex items-center gap-1.5 font-medium text-primary text-xs">
                    <CalendarCheck2 size={14} />
                    Agendar
                    <ArrowRight size={14} />
                  </span>
                </button>
              ))}
            </div>
          </CardContent>
        </Card>

        <p className="text-muted-foreground text-xs">
          ¿El paciente no está registrado?{" "}
          <Button
            className="h-auto p-0 text-xs"
            onClick={() => navigate({ to: "/patients" })}
            type="button"
            variant="link"
          >
            Registrarlo en Pacientes
          </Button>
        </p>
      </div>
    </div>
  );
}
