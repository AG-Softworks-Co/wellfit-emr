import { Button } from "@ibt-his-platform/ui/components/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@ibt-his-platform/ui/components/card";
import { Input } from "@ibt-his-platform/ui/components/input";
import { Label } from "@ibt-his-platform/ui/components/label";
import { SearchSelect } from "@ibt-his-platform/ui/components/search-select";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@ibt-his-platform/ui/components/select";
import { useForm } from "@tanstack/react-form";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createFileRoute,
  useNavigate,
  useSearch,
} from "@tanstack/react-router";
import { ClipboardList, FilterX, Plus, Search, X } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";

import { DataTable } from "@/components/data-table";
import { EncounterRowMenu } from "@/components/encounter-row-menu";
import { EncounterStatusBadge } from "@/components/encounter-status-badge";
import { PageHeader } from "@/components/page-header";
import { PersonAvatar } from "@/components/person-avatar";
import { PractitionerSelect } from "@/components/practitioner-select";
import { encounterClassLabel } from "@/lib/clinical-labels";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import { formatAge } from "@/utils/age";
import { orpc, queryClient, withInlineErrorHandling } from "@/utils/orpc";

const searchSchema = z.object({
  documentary: z.boolean().optional(),
  patientId: z.string().optional(),
});

const DOCUMENTARY_ENCOUNTER_TYPE = "documentary";
const CLINICAL_ENCOUNTER_TYPE = "clinical";
const DOCUMENTARY_DEFAULT_REASON =
  "Adición o actualización de datos del paciente";

/**
 * La última sede consultada, recordada entre visitas.
 *
 * A quien no alcanza toda la organización el servidor le exige acotar por sede,
 * así que abrir Atenciones sin elegir una no muestra nada. Se explicaba en
 * pantalla, pero se explicaba cada vez y en cada turno. Se recuerda en el
 * navegador y no en el servidor porque es una comodidad de esta estación de
 * trabajo, no una preferencia que deba viajar con el usuario.
 */
const LAST_SITE_KEY = "ibt.encounters.lastSiteId";

function readLastSiteId(): string {
  try {
    return localStorage.getItem(LAST_SITE_KEY) ?? "";
  } catch {
    // Ventana privada o almacenamiento bloqueado. Recordar es opcional.
    return "";
  }
}

function writeLastSiteId(siteId: string): void {
  try {
    if (siteId) {
      localStorage.setItem(LAST_SITE_KEY, siteId);
    } else {
      localStorage.removeItem(LAST_SITE_KEY);
    }
  } catch {
    // Igual que arriba: no recordar no interrumpe nada.
  }
}

/**
 * El rango de fechas escrito en letra, en español peruano.
 *
 * Sirve de desempate al formato del navegador: si el control dice «03/04» y
 * aqui pone «4 de marzo», no queda duda de que se filtro.
 */
function readableRange(from: string, to: string): string {
  const label = (value: string) => {
    if (!value) {
      return null;
    }
    const [year, month, day] = value.split("-").map(Number);
    if (!(year && month && day)) {
      return null;
    }
    return new Date(year, month - 1, day).toLocaleDateString("es-PE", {
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  };
  const start = label(from);
  const end = label(to);
  if (start && end) {
    return `Del ${start} al ${end}`;
  }
  if (start) {
    return `Desde el ${start}`;
  }
  return end ? `Hasta el ${end}` : "";
}

export const Route = createFileRoute("/_authenticated/encounters/")({
  beforeLoad: routeAccessBeforeLoad("/encounters"),
  component: EncountersPage,
  validateSearch: searchSchema,
});

const STATUS_OPTIONS = [
  { label: "Todas", value: "" },
  { label: "En progreso", value: "in-progress" },
  { label: "Finalizadas", value: "finished" },
  { label: "Canceladas", value: "cancelled" },
];

const encounterSchema = z.object({
  patientId: z.string().min(1, "Paciente es obligatorio"),
  siteId: z.string().min(1, "Sede es obligatoria"),
  serviceUnitId: z.string().min(1, "Unidad de servicio es obligatoria"),
  encounterClass: z.string().min(1, "Clase de atención es obligatoria"),
  encounterType: z.enum([CLINICAL_ENCOUNTER_TYPE, DOCUMENTARY_ENCOUNTER_TYPE]),
  careModality: z.string().min(1, "Modalidad es obligatoria"),
  reasonForVisit: z.string().min(1, "Motivo de consulta es obligatorio"),
  startedAt: z.string().min(1, "Fecha de inicio es obligatoria"),
  admissionSource: z.string(),
  causeExternalCode: z.string(),
  finalidadConsultaCode: z.string(),
  modalidadAtencionCode: z.string(),
});

interface EncounterRow {
  admissionSource: string | null;
  careModality: string;
  causeExternalCode: string | null;
  condicionDestinoCode: string | null;
  createdAt: Date | string;
  encounterClass: string;
  encounterType: "clinical" | "documentary";
  endedAt: Date | string | null;
  finalidadConsultaCode: string | null;
  id: string;
  modalidadAtencionCode: string | null;
  patientId: string;
  reasonForVisit: string;
  serviceUnitId: string;
  siteId: string;
  startedAt: Date | string;
  status: string;
  updatedAt: Date | string;
  vidaCode: string | null;
}

function EncounterForm({
  onCancel,
  defaultPatientId,
  editingId,
  initialValues,
  requestedEncounterType = CLINICAL_ENCOUNTER_TYPE,
}: {
  onCancel: () => void;
  defaultPatientId?: string;
  editingId?: string;
  initialValues?: EncounterRow;
  requestedEncounterType?: "clinical" | "documentary";
}) {
  const queryClient = useQueryClient();

  const [patientSearch, setPatientSearch] = useState("");
  const [groupSearch, setGroupSearch] = useState("");
  const [modalitySearch, setModalitySearch] = useState("");
  const [admissionSearch, setAdmissionSearch] = useState("");
  const [causeSearch, setCauseSearch] = useState("");
  const [finalidadSearch, setFinalidadSearch] = useState("");
  const [selectedSiteId, setSelectedSiteId] = useState(
    initialValues?.siteId ?? ""
  );
  const [selectedServiceUnitId, setSelectedServiceUnitId] = useState(
    initialValues?.serviceUnitId ?? ""
  );
  const isDocumentary =
    (initialValues?.encounterType ?? requestedEncounterType) ===
    DOCUMENTARY_ENCOUNTER_TYPE;

  const { data: patientsData } = useQuery(
    orpc.patients.list.queryOptions({
      input: {
        limit: 20,
        offset: 0,
        search: patientSearch || undefined,
      },
    })
  );

  const { data: defaultPatientData } = useQuery({
    ...orpc.patients.get.queryOptions({
      input: { id: defaultPatientId ?? "" },
    }),
    enabled: !!defaultPatientId,
  });

  const { data: editingPatientData } = useQuery({
    ...orpc.patients.get.queryOptions({
      input: { id: initialValues?.patientId ?? "" },
    }),
    enabled:
      !!initialValues?.patientId &&
      initialValues.patientId !== defaultPatientId,
  });

  const defaultPatientOption =
    defaultPatientData && defaultPatientId
      ? {
          value: defaultPatientData.id,
          label: `${defaultPatientData.firstName} ${defaultPatientData.lastName1}`,
          description: `${defaultPatientData.primaryDocumentType} ${defaultPatientData.primaryDocumentNumber}`,
        }
      : null;

  const editingPatientOption =
    editingPatientData && initialValues?.patientId
      ? {
          value: editingPatientData.id,
          label: `${editingPatientData.firstName} ${editingPatientData.lastName1}`,
          description: `${editingPatientData.primaryDocumentType} ${editingPatientData.primaryDocumentNumber}`,
        }
      : null;

  const patientOptions = [
    ...(editingPatientOption ? [editingPatientOption] : []),
    ...(defaultPatientOption ? [defaultPatientOption] : []),
    ...(patientsData?.patients ?? [])
      .filter(
        (p) => p.id !== defaultPatientId && p.id !== initialValues?.patientId
      )
      .map((p) => ({
        value: p.id,
        label: `${p.firstName} ${p.lastName1}`,
        description: `${p.primaryDocumentType} ${p.primaryDocumentNumber}`,
      })),
  ];

  const { data: sitesData } = useQuery(
    orpc.facilities.listSites.queryOptions({
      input: {
        limit: 50,
        offset: 0,
      },
    })
  );

  const { data: groupData, isLoading: groupLoading } = useQuery(
    orpc.ripsReference.listEntries.queryOptions({
      input: {
        tableName: "GrupoServicios",
        limit: 20,
        search: groupSearch || undefined,
      },
    })
  );

  const { data: modalityData, isLoading: modalityLoading } = useQuery(
    orpc.ripsReference.listEntries.queryOptions({
      input: {
        tableName: "ModalidadAtencion",
        limit: 20,
        search: modalitySearch || undefined,
      },
    })
  );

  const { data: admissionData, isLoading: admissionLoading } = useQuery(
    orpc.ripsReference.listEntries.queryOptions({
      input: {
        tableName: "ViaIngresoUsuario",
        limit: 20,
        search: admissionSearch || undefined,
      },
    })
  );

  const { data: causeData, isLoading: causeLoading } = useQuery(
    orpc.ripsReference.listEntries.queryOptions({
      input: {
        tableName: "RIPSCausaExternaVersion2",
        limit: 20,
        search: causeSearch || undefined,
      },
    })
  );

  const { data: finalidadData, isLoading: finalidadLoading } = useQuery(
    orpc.ripsReference.listEntries.queryOptions({
      input: {
        tableName: "RIPSFinalidadConsultaVersion2",
        limit: 20,
        search: finalidadSearch || undefined,
      },
    })
  );

  const createMutation = useMutation({
    ...orpc.encounters.create.mutationOptions(),
    onSuccess: () => {
      toast.success("Atención creada correctamente");
      onCancel();
      queryClient.invalidateQueries({
        queryKey: orpc.encounters.list.key({ type: "query" }),
      });
    },
    onError: (error: Error) => {
      toast.error(`Error al crear atención: ${error.message}`);
    },
  });

  const updateMutation = useMutation({
    ...orpc.encounters.update.mutationOptions(),
    onSuccess: () => {
      toast.success("Atención actualizada");
      onCancel();
      queryClient.invalidateQueries({
        queryKey: orpc.encounters.list.key({ type: "query" }),
      });
    },
    onError: (error: Error) => {
      toast.error(`Error al actualizar atención: ${error.message}`);
    },
  });

  const form = useForm({
    defaultValues: {
      patientId: initialValues?.patientId ?? defaultPatientId ?? "",
      siteId: initialValues?.siteId ?? "",
      serviceUnitId: initialValues?.serviceUnitId ?? "",
      encounterClass:
        initialValues?.encounterClass ?? (isDocumentary ? "documentary" : ""),
      encounterType: initialValues?.encounterType ?? requestedEncounterType,
      careModality:
        initialValues?.careModality ?? (isDocumentary ? "documentary" : ""),
      reasonForVisit:
        initialValues?.reasonForVisit ??
        (isDocumentary ? DOCUMENTARY_DEFAULT_REASON : ""),
      startedAt: initialValues?.startedAt
        ? new Date(initialValues.startedAt).toISOString().slice(0, 16)
        : new Date().toISOString().slice(0, 16),
      admissionSource: initialValues?.admissionSource ?? "",
      causeExternalCode: initialValues?.causeExternalCode ?? "",
      finalidadConsultaCode: initialValues?.finalidadConsultaCode ?? "",
      modalidadAtencionCode: initialValues?.modalidadAtencionCode ?? "",
    },
    onSubmit: async ({ value }) => {
      if (editingId) {
        await updateMutation.mutateAsync({
          id: editingId,
          patientId: value.patientId,
          siteId: value.siteId,
          serviceUnitId: value.serviceUnitId,
          encounterClass: value.encounterClass,
          encounterType: value.encounterType,
          careModality: value.careModality,
          reasonForVisit: value.reasonForVisit,
          startedAt: new Date(value.startedAt),
          admissionSource: value.admissionSource || null,
          causeExternalCode: value.causeExternalCode || null,
          finalidadConsultaCode: value.finalidadConsultaCode || null,
          modalidadAtencionCode: value.modalidadAtencionCode || null,
        });
      } else {
        await createMutation.mutateAsync({
          patientId: value.patientId,
          siteId: value.siteId,
          serviceUnitId: value.serviceUnitId,
          encounterClass: value.encounterClass,
          encounterType: value.encounterType,
          careModality: value.careModality,
          reasonForVisit: value.reasonForVisit,
          startedAt: new Date(value.startedAt),
          status: "in-progress",
          admissionSource: value.admissionSource || null,
          causeExternalCode: value.causeExternalCode || null,
          finalidadConsultaCode: value.finalidadConsultaCode || null,
          modalidadAtencionCode: value.modalidadAtencionCode || null,
          vidaCode: null,
          condicionDestinoCode: null,
        });
      }
    },
    validators: {
      onSubmit: encounterSchema,
    },
  });

  const selectedSiteName = sitesData?.sites.find(
    (site) => site.id === selectedSiteId
  )?.name;

  const { data: serviceUnitsData } = useQuery({
    ...orpc.facilities.listServiceUnits.queryOptions({
      input: {
        limit: 50,
        offset: 0,
        siteId: selectedSiteId || undefined,
      },
    }),
    enabled: !!selectedSiteId,
  });

  const selectedServiceUnitName = serviceUnitsData?.serviceUnits.find(
    (unit) => unit.id === selectedServiceUnitId
  )?.name;
  const fieldGrid = "space-y-1";

  return (
    <Card className="mx-6">
      <CardHeader>
        <CardTitle>
          {editingId
            ? "Editar atención"
            : isDocumentary
              ? "Nueva actualización documental"
              : "Nueva atención"}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            form.handleSubmit();
          }}
        >
          {isDocumentary && (
            <div className="mb-4 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-sky-900 text-xs dark:border-sky-900 dark:bg-sky-950 dark:text-sky-200">
              Use este encuentro para registrar datos iniciales o actualizar
              antecedentes del paciente. Sus medicamentos, procedimientos y
              datos asociados quedan como historial documental y no alimentan
              facturación, RIPS ni IHCE/RDA.
            </div>
          )}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <form.Field name="patientId">
              {(field) => (
                <div className={fieldGrid}>
                  <Label htmlFor={field.name}>Paciente *</Label>
                  <SearchSelect
                    emptyMessage="Escribe para buscar pacientes"
                    id={field.name}
                    name={field.name}
                    onBlur={field.handleBlur}
                    onChange={(v) => field.handleChange(v)}
                    onSearchChange={setPatientSearch}
                    options={patientOptions}
                    placeholder="Buscar paciente..."
                    search={patientSearch}
                    value={field.state.value}
                  />
                  {field.state.meta.errors.map((error) => (
                    <p className="text-destructive text-xs" key={String(error)}>
                      {String(error)}
                    </p>
                  ))}
                </div>
              )}
            </form.Field>

            <form.Field name="siteId">
              {(field) => (
                <div className={fieldGrid}>
                  <Label htmlFor={field.name}>Sede *</Label>
                  <Select
                    onValueChange={(v) => {
                      const nextSiteId = v as string;
                      field.handleChange(nextSiteId);
                      setSelectedSiteId(nextSiteId);
                      setSelectedServiceUnitId("");
                      form.setFieldValue("serviceUnitId", "");
                    }}
                    value={field.state.value}
                  >
                    <SelectTrigger id={field.name}>
                      <SelectValue placeholder="Seleccione sede">
                        {selectedSiteName}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {sitesData?.sites.map(
                        (s: (typeof sitesData.sites)[0]) => (
                          <SelectItem key={s.id} value={s.id}>
                            {s.name}
                          </SelectItem>
                        )
                      )}
                    </SelectContent>
                  </Select>
                  {field.state.meta.errors.map((error) => (
                    <p className="text-destructive text-xs" key={String(error)}>
                      {String(error)}
                    </p>
                  ))}
                </div>
              )}
            </form.Field>

            <form.Field name="serviceUnitId">
              {(field) => (
                <div className={fieldGrid}>
                  <Label htmlFor={field.name}>Unidad de servicio *</Label>
                  <Select
                    disabled={!(selectedSiteId && serviceUnitsData)}
                    onValueChange={(v) => {
                      const nextServiceUnitId = v as string;
                      setSelectedServiceUnitId(nextServiceUnitId);
                      field.handleChange(nextServiceUnitId);
                    }}
                    value={field.state.value}
                  >
                    <SelectTrigger id={field.name}>
                      <SelectValue
                        placeholder={
                          selectedSiteId
                            ? serviceUnitsData?.serviceUnits.length === 0
                              ? "Sin unidades"
                              : "Seleccione unidad"
                            : "Seleccione sede primero"
                        }
                      >
                        {selectedServiceUnitName}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {serviceUnitsData?.serviceUnits.map(
                        (u: (typeof serviceUnitsData.serviceUnits)[0]) => (
                          <SelectItem key={u.id} value={u.id}>
                            {u.name}
                          </SelectItem>
                        )
                      )}
                    </SelectContent>
                  </Select>
                  {field.state.meta.errors.map((error) => (
                    <p className="text-destructive text-xs" key={String(error)}>
                      {String(error)}
                    </p>
                  ))}
                </div>
              )}
            </form.Field>

            <form.Field name="encounterType">
              {(field) => (
                <input
                  name={field.name}
                  type="hidden"
                  value={field.state.value}
                />
              )}
            </form.Field>

            {!isDocumentary && (
              <form.Field name="encounterClass">
                {(field) => (
                  <div className={fieldGrid}>
                    <Label htmlFor={field.name}>
                      Clase de atención (grupo servicios) *
                    </Label>
                    <SearchSelect
                      emptyMessage="Escribe para buscar grupo"
                      id={field.name}
                      loading={groupLoading}
                      name={field.name}
                      onBlur={field.handleBlur}
                      onChange={(v) => field.handleChange(v)}
                      onSearchChange={setGroupSearch}
                      options={
                        groupData?.entries.map((e) => ({
                          value: e.code,
                          label: e.name,
                          description: e.code,
                        })) ?? []
                      }
                      placeholder="Buscar grupo de servicios..."
                      search={groupSearch}
                      value={field.state.value}
                    />
                    {field.state.meta.errors.map((error) => (
                      <p
                        className="text-destructive text-xs"
                        key={String(error)}
                      >
                        {String(error)}
                      </p>
                    ))}
                  </div>
                )}
              </form.Field>
            )}

            {!isDocumentary && (
              <form.Field name="careModality">
                {(field) => (
                  <div className={fieldGrid}>
                    <Label htmlFor={field.name}>Modalidad de atención *</Label>
                    <SearchSelect
                      emptyMessage="Escribe para buscar modalidad"
                      id={field.name}
                      loading={modalityLoading}
                      name={field.name}
                      onBlur={field.handleBlur}
                      onChange={(v) => {
                        field.handleChange(v);
                        const currentModalidad = form.getFieldValue(
                          "modalidadAtencionCode"
                        );
                        if (!currentModalidad) {
                          form.setFieldValue("modalidadAtencionCode", v);
                        }
                      }}
                      onSearchChange={setModalitySearch}
                      options={
                        modalityData?.entries.map((e) => ({
                          value: e.code,
                          label: e.name,
                          description: e.code,
                        })) ?? []
                      }
                      placeholder="Buscar modalidad..."
                      search={modalitySearch}
                      value={field.state.value}
                    />
                    {field.state.meta.errors.map((error) => (
                      <p
                        className="text-destructive text-xs"
                        key={String(error)}
                      >
                        {String(error)}
                      </p>
                    ))}
                  </div>
                )}
              </form.Field>
            )}

            <form.Field name="reasonForVisit">
              {(field) => (
                <div className={`${fieldGrid} md:col-span-2`}>
                  <Label htmlFor={field.name}>Motivo de consulta *</Label>
                  <Input
                    className="text-xs"
                    id={field.name}
                    name={field.name}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value)}
                    placeholder="Describa el motivo de consulta"
                    value={field.state.value}
                  />
                  {field.state.meta.errors.map((error) => (
                    <p className="text-destructive text-xs" key={String(error)}>
                      {String(error)}
                    </p>
                  ))}
                </div>
              )}
            </form.Field>

            <form.Field name="startedAt">
              {(field) => (
                <div className={fieldGrid}>
                  <Label htmlFor={field.name}>Fecha y hora de inicio *</Label>
                  <Input
                    className="text-xs"
                    id={field.name}
                    name={field.name}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value)}
                    type="datetime-local"
                    value={field.state.value}
                  />
                  {field.state.meta.errors.map((error) => (
                    <p className="text-destructive text-xs" key={String(error)}>
                      {String(error)}
                    </p>
                  ))}
                </div>
              )}
            </form.Field>

            {!isDocumentary && (
              <form.Field name="admissionSource">
                {(field) => (
                  <div className={fieldGrid}>
                    <Label htmlFor={field.name}>Vía de ingreso (RIPS)</Label>
                    <SearchSelect
                      clearable
                      emptyMessage="Escribe para buscar"
                      id={field.name}
                      loading={admissionLoading}
                      name={field.name}
                      onBlur={field.handleBlur}
                      onChange={(v) => field.handleChange(v)}
                      onSearchChange={setAdmissionSearch}
                      options={
                        admissionData?.entries.map((e) => ({
                          value: e.code,
                          label: e.name,
                          description: e.code,
                        })) ?? []
                      }
                      placeholder="Buscar vía de ingreso..."
                      search={admissionSearch}
                      value={field.state.value}
                    />
                  </div>
                )}
              </form.Field>
            )}

            {!isDocumentary && (
              <form.Field name="causeExternalCode">
                {(field) => (
                  <div className={fieldGrid}>
                    <Label htmlFor={field.name}>Causa externa (RIPS)</Label>
                    <SearchSelect
                      clearable
                      emptyMessage="Escribe para buscar"
                      id={field.name}
                      loading={causeLoading}
                      name={field.name}
                      onBlur={field.handleBlur}
                      onChange={(v) => field.handleChange(v)}
                      onSearchChange={setCauseSearch}
                      options={
                        causeData?.entries.map((e) => ({
                          value: e.code,
                          label: e.name,
                          description: e.code,
                        })) ?? []
                      }
                      placeholder="Buscar causa externa..."
                      search={causeSearch}
                      value={field.state.value}
                    />
                  </div>
                )}
              </form.Field>
            )}

            {!isDocumentary && (
              <form.Field name="finalidadConsultaCode">
                {(field) => (
                  <div className={fieldGrid}>
                    <Label htmlFor={field.name}>
                      Finalidad consulta (RIPS)
                    </Label>
                    <SearchSelect
                      clearable
                      emptyMessage="Escribe para buscar"
                      id={field.name}
                      loading={finalidadLoading}
                      name={field.name}
                      onBlur={field.handleBlur}
                      onChange={(v) => field.handleChange(v)}
                      onSearchChange={setFinalidadSearch}
                      options={
                        finalidadData?.entries.map((e) => ({
                          value: e.code,
                          label: e.name,
                          description: e.code,
                        })) ?? []
                      }
                      placeholder="Buscar finalidad..."
                      search={finalidadSearch}
                      value={field.state.value}
                    />
                  </div>
                )}
              </form.Field>
            )}

            {!isDocumentary && (
              <form.Field name="modalidadAtencionCode">
                {(field) => (
                  <div className={fieldGrid}>
                    <Label htmlFor={field.name}>
                      Modalidad atención (RIPS)
                    </Label>
                    <SearchSelect
                      clearable
                      emptyMessage="Escribe para buscar modalidad"
                      id={field.name}
                      loading={modalityLoading}
                      name={field.name}
                      onBlur={field.handleBlur}
                      onChange={(v) => {
                        field.handleChange(v);
                        const currentCare = form.getFieldValue("careModality");
                        if (!currentCare) {
                          form.setFieldValue("careModality", v);
                        }
                      }}
                      onSearchChange={setModalitySearch}
                      options={
                        modalityData?.entries.map((e) => ({
                          value: e.code,
                          label: e.name,
                          description: e.code,
                        })) ?? []
                      }
                      placeholder="Buscar modalidad RIPS..."
                      search={modalitySearch}
                      value={field.state.value}
                    />
                  </div>
                )}
              </form.Field>
            )}
          </div>

          <div className="mt-4 flex justify-end gap-2">
            <Button
              onClick={onCancel}
              size="sm"
              type="button"
              variant="outline"
            >
              Cancelar
            </Button>
            <form.Subscribe
              selector={(state) => ({
                canSubmit: state.canSubmit,
                isSubmitting: state.isSubmitting,
              })}
            >
              {({ canSubmit, isSubmitting }) => (
                <Button
                  disabled={
                    !canSubmit ||
                    isSubmitting ||
                    createMutation.isPending ||
                    updateMutation.isPending
                  }
                  size="sm"
                  type="submit"
                >
                  {isSubmitting ||
                  createMutation.isPending ||
                  updateMutation.isPending
                    ? "Guardando..."
                    : editingId
                      ? "Actualizar atención"
                      : "Guardar atención"}
                </Button>
              )}
            </form.Subscribe>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function EncountersPage() {
  const navigate = useNavigate();
  const { documentary, patientId } = useSearch({
    from: "/_authenticated/encounters/",
  });
  const [offset, setOffset] = useState(0);
  const [limit, setLimit] = useState(10);
  const [search, setSearch] = useState("");
  const [querySearch, setQuerySearch] = useState("");
  const [status, setStatus] = useState("");
  const [siteId, setSiteId] = useState(readLastSiteId);
  const [serviceUnitId, setServiceUnitId] = useState("");
  const [practitionerId, setPractitionerId] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [showForm, setShowForm] = useState(!!patientId);
  const [editingEncounter, setEditingEncounter] = useState<EncounterRow | null>(
    null
  );

  useEffect(() => {
    document.title = "Atenciones | IBT HIS Platform";
    return () => {
      document.title = "IBT HIS Platform";
    };
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      setQuerySearch(search);
      setOffset(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const { data: sitesData } = useQuery(
    orpc.facilities.listSites.queryOptions({
      input: { limit: 100, offset: 0 },
    })
  );

  /**
   * Una sede recordada puede haber dejado de estar al alcance: el usuario
   * cambió de rol, o la sede se dio de baja. Filtrar por ella devolvería una
   * lista vacía que se leería como «no hay atenciones». Si ya no está entre las
   * que el servidor ofrece, se olvida.
   */
  useEffect(() => {
    if (!(siteId && sitesData)) {
      return;
    }
    if (!sitesData.sites.some((site) => site.id === siteId)) {
      setSiteId("");
      writeLastSiteId("");
    }
  }, [siteId, sitesData]);

  const {
    data,
    error: listError,
    isLoading,
  } = useQuery(
    withInlineErrorHandling(
      orpc.encounters.list.queryOptions({
        input: {
          limit,
          offset,
          search: querySearch || undefined,
          status: status || undefined,
          encounterType: documentary ? DOCUMENTARY_ENCOUNTER_TYPE : undefined,
          from: fromDate ? new Date(fromDate) : undefined,
          patientId: patientId || undefined,
          practitionerId: practitionerId || undefined,
          serviceUnitId: serviceUnitId || undefined,
          siteId: siteId || undefined,
          to: toDate ? new Date(`${toDate}T23:59:59`) : undefined,
        },
      })
    )
  );

  const { data: unitsData } = useQuery({
    ...orpc.facilities.listServiceUnits.queryOptions({
      input: { limit: 100, offset: 0, siteId },
    }),
    enabled: Boolean(siteId),
  });

  const baseCountInput = {
    from: fromDate ? new Date(fromDate) : undefined,
    encounterType: (documentary ? DOCUMENTARY_ENCOUNTER_TYPE : undefined) as
      | "documentary"
      | undefined,
    limit: 1,
    offset: 0,
    patientId: patientId || undefined,
    practitionerId: practitionerId || undefined,
    search: querySearch || undefined,
    serviceUnitId: serviceUnitId || undefined,
    siteId: siteId || undefined,
    to: toDate ? new Date(`${toDate}T23:59:59`) : undefined,
  };

  /**
   * Contadores por estado.
   *
   * Se piden con los mismos filtros que la tabla: un contador que ignorara la
   * sede diria «129 en progreso» mientras la lista muestra tres, y quien lo lea
   * pensaria que la pantalla se equivoca.
   */
  /**
   * El servidor exige acotar por sede o paciente a quien no alcanza toda la
   * organizacion. Sin esto la tabla decia «no hay atenciones», que es falso: no
   * las hay *sin elegir sede*, y quien lo leyera concluiria que el sistema esta
   * vacio.
   */
  const needsSiteScope =
    listError instanceof Error &&
    listError.message.includes("Provide siteId or patientId");

  // Los contadores solo se piden si la lista pudo cargarse. Con un alcance
  // insuficiente fallarian los cuatro por la misma razon, sin añadir nada a lo
  // que la pantalla ya explica.
  const countsEnabled = !needsSiteScope;

  const { data: allCount } = useQuery({
    ...withInlineErrorHandling(
      orpc.encounters.list.queryOptions({ input: baseCountInput })
    ),
    enabled: countsEnabled,
  });
  const { data: inProgressCount } = useQuery({
    ...withInlineErrorHandling(
      orpc.encounters.list.queryOptions({
        input: { ...baseCountInput, status: "in-progress" },
      })
    ),
    enabled: countsEnabled,
  });
  const { data: finishedCount } = useQuery({
    ...withInlineErrorHandling(
      orpc.encounters.list.queryOptions({
        input: { ...baseCountInput, status: "finished" },
      })
    ),
    enabled: countsEnabled,
  });
  const { data: cancelledCount } = useQuery({
    ...withInlineErrorHandling(
      orpc.encounters.list.queryOptions({
        input: { ...baseCountInput, status: "cancelled" },
      })
    ),
    enabled: countsEnabled,
  });

  const statusCounts: Record<string, number | undefined> = {
    "": allCount?.total,
    cancelled: cancelledCount?.total,
    finished: finishedCount?.total,
    "in-progress": inProgressCount?.total,
  };

  // La sede no cuenta como filtro: «Limpiar filtros» la conserva, así que
  // ofrecer el botón por tenerla puesta seria ofrecer un boton que no hace
  // nada.
  const hasFilters = Boolean(
    status ||
      serviceUnitId ||
      practitionerId ||
      fromDate ||
      toDate ||
      querySearch
  );

  type EncounterListRow = NonNullable<typeof data>["encounters"][number];

  const deleteMutation = useMutation({
    ...orpc.encounters.delete.mutationOptions(),
    onSuccess: () => {
      toast.success("Atención eliminada");
      queryClient.invalidateQueries({
        queryKey: orpc.encounters.list.key({ type: "query" }),
      });
    },
    onError: (error: Error) => {
      toast.error(error.message || "Error al eliminar atención");
    },
  });

  const columns = [
    {
      header: "Paciente",
      accessor: (row: EncounterListRow) => (
        <div className="flex items-center gap-2.5">
          <PersonAvatar
            name={row.patientName}
            sexAtBirth={row.patientSexAtBirth}
          />
          <div className="min-w-0">
            <p className="truncate font-semibold text-foreground">
              {row.patientName ?? "Paciente"}
            </p>
            <p className="text-[11px] text-muted-foreground">
              {row.patientDocumentType} {row.patientDocumentNumber}
              {row.patientBirthDate
                ? ` · ${formatAge(row.patientBirthDate)}`
                : ""}
            </p>
          </div>
        </div>
      ),
    },
    {
      header: "Motivo de consulta",
      accessor: (row: EncounterListRow) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium">{row.reasonForVisit}</span>
          {/*
            Solo se destaca lo que no es ambulatorio: marcar tambien la consulta
            corriente pondria una insignia en casi todas las filas y dejaria de
            señalar nada.
          */}
          {row.encounterClass && row.encounterClass !== "AMB" ? (
            <span className="rounded-sm border border-rose-200 bg-rose-50 px-1.5 py-0.5 font-semibold text-[10px] text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-300">
              {encounterClassLabel(row.encounterClass)}
            </span>
          ) : null}
          {row.encounterType === DOCUMENTARY_ENCOUNTER_TYPE && (
            <span className="rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 font-medium text-[10px] text-sky-700 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-300">
              Documental · no facturable
            </span>
          )}
        </div>
      ),
    },
    {
      header: "Sede",
      accessor: (row: EncounterListRow) => (
        <span className="text-xs">{row.siteName ?? "—"}</span>
      ),
    },
    {
      header: "Profesional",
      accessor: (row: EncounterListRow) =>
        row.practitionerName ? (
          <div className="flex items-center gap-2">
            <PersonAvatar name={row.practitionerName} size="sm" />
            <div className="min-w-0">
              <p className="truncate font-medium text-xs">
                {row.practitionerName}
              </p>
              <p className="text-[11px] text-muted-foreground">
                {row.serviceUnitName ?? "—"}
              </p>
            </div>
          </div>
        ) : (
          <span className="text-muted-foreground text-xs">Sin asignar</span>
        ),
    },
    {
      header: "Fecha / hora de inicio",
      accessor: (row: EncounterListRow) => (
        <span className="text-xs tabular-nums">
          {new Date(row.startedAt).toLocaleString("es-PE", {
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            month: "short",
            year: "numeric",
          })}
        </span>
      ),
    },
    {
      header: "Estado",
      accessor: (row: EncounterListRow) => (
        <EncounterStatusBadge status={row.status} />
      ),
    },
    {
      header: "Acciones",
      accessor: (row: EncounterListRow) => (
        <EncounterRowMenu
          onDelete={() => {
            if (confirm("¿Eliminar esta atención permanentemente?")) {
              deleteMutation.mutate({ id: row.id });
            }
          }}
          onEdit={() => {
            setEditingEncounter(row);
            setShowForm(true);
          }}
          onView={() => {
            navigate({
              params: { encounterId: row.id },
              search: { tab: undefined },
              to: "/encounters/$encounterId",
            });
          }}
        />
      ),
      className: "w-20",
    },
  ];

  function handleCancelForm() {
    setShowForm(false);
    setEditingEncounter(null);
  }

  return (
    <div className="space-y-4">
      <PageHeader
        actions={
          <Button
            className="gap-1.5 shadow-md"
            onClick={() => {
              if (showForm) {
                handleCancelForm();
              } else {
                setShowForm(true);
              }
            }}
            size="sm"
          >
            {showForm ? <X size={15} /> : <Plus size={15} />}
            {showForm ? "Cancelar" : "Nueva atención"}
          </Button>
        }
        description={
          documentary
            ? "Actualizaciones documentales sin impacto en facturación, RIPS ni IHCE/RDA"
            : "Gestión de atenciones clínicas y registro de consultas"
        }
        icon={ClipboardList}
        iconBgClass="bg-teal-50 text-teal-600"
        title="Atenciones"
      />

      {showForm && (
        <EncounterForm
          defaultPatientId={patientId}
          editingId={editingEncounter?.id}
          initialValues={editingEncounter ?? undefined}
          key={
            editingEncounter?.id || (documentary ? "new-documentary" : "new")
          }
          onCancel={handleCancelForm}
          requestedEncounterType={
            documentary ? DOCUMENTARY_ENCOUNTER_TYPE : CLINICAL_ENCOUNTER_TYPE
          }
        />
      )}

      <div className="px-6">
        <div className="mb-4 space-y-3 rounded-md border bg-card px-3 py-3 shadow-md">
          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex items-center rounded-sm border bg-background p-0.5">
              {STATUS_OPTIONS.map((opt) => (
                <button
                  className={`flex flex-col items-center px-3 py-1 font-medium text-xs transition-colors ${
                    status === opt.value
                      ? "rounded-sm bg-primary text-primary-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                  key={opt.value}
                  onClick={() => {
                    setStatus(opt.value);
                    setOffset(0);
                  }}
                  type="button"
                >
                  <span>{opt.label}</span>
                  {statusCounts[opt.value] === undefined ? null : (
                    <span className="text-[10px] tabular-nums opacity-80">
                      {statusCounts[opt.value]}
                    </span>
                  )}
                </button>
              ))}
            </div>

            <div className="ml-auto flex items-center gap-2 rounded-sm border bg-background px-2.5 py-1.5">
              <Search className="text-muted-foreground" size={14} />
              <Input
                className="h-6 w-56 border-0 bg-transparent p-0 text-xs focus-visible:ring-0"
                onChange={(e) => {
                  setSearch(e.target.value);
                  setOffset(0);
                }}
                placeholder="Buscar por paciente, motivo o documento..."
                value={search}
              />
              {search && (
                <Button
                  aria-label="Limpiar busqueda"
                  className="size-5"
                  onClick={() => {
                    setSearch("");
                    setOffset(0);
                  }}
                  size="icon-xs"
                  variant="ghost"
                >
                  <X size={10} />
                </Button>
              )}
            </div>
          </div>

          {/*
            Se alinea por arriba con una altura de etiqueta fija en vez de por
            abajo: el disparador del Select deja unos pixeles muertos bajo su
            caja, y alinear por el borde inferior desplazaba sede y servicio
            respecto de los demas campos.
          */}
          <div className="flex flex-wrap items-start gap-3">
            <div className="space-y-1">
              <Label
                className="block h-4 text-[11px] leading-4"
                htmlFor="flt-sede"
              >
                Sede
              </Label>
              <Select
                onValueChange={(v) => {
                  setSiteId(v as string);
                  writeLastSiteId(v as string);
                  setServiceUnitId("");
                  setOffset(0);
                }}
                value={siteId}
              >
                <SelectTrigger
                  className="h-8 w-52 bg-background [&>span]:truncate"
                  id="flt-sede"
                >
                  <SelectValue placeholder="Todas las sedes" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">Todas las sedes</SelectItem>
                  {sitesData?.sites.map(
                    (site: { id: string; name: string }) => (
                      <SelectItem key={site.id} value={site.id}>
                        {site.name}
                      </SelectItem>
                    )
                  )}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label
                className="block h-4 text-[11px] leading-4"
                htmlFor="flt-desde"
              >
                Fecha de inicio
              </Label>
              <div className="flex items-center gap-1">
                <Input
                  className="h-8 w-36 bg-background text-xs"
                  id="flt-desde"
                  onChange={(e) => {
                    setFromDate(e.target.value);
                    setOffset(0);
                  }}
                  type="date"
                  value={fromDate}
                />
                <span className="text-muted-foreground text-xs">-</span>
                <Input
                  aria-label="Hasta"
                  className="h-8 w-36 bg-background text-xs"
                  onChange={(e) => {
                    setToDate(e.target.value);
                    setOffset(0);
                  }}
                  type="date"
                  value={toDate}
                />
              </div>
              {/*
                El formato que pinta un <input type="date"> lo decide el idioma
                del navegador, no la aplicacion: en un equipo en ingles se lee
                «mm/dd/yyyy». En una fecha clinica, «03/04» ambiguo es un error
                esperando ocurrir, asi que debajo se escribe en letra el rango
                que de verdad se esta aplicando.
              */}
              {fromDate || toDate ? (
                <p className="text-[11px] text-muted-foreground">
                  {readableRange(fromDate, toDate)}
                </p>
              ) : null}
            </div>

            <div className="space-y-1">
              <Label
                className="block h-4 text-[11px] leading-4"
                htmlFor="flt-prof"
              >
                Profesional
              </Label>
              <PractitionerSelect
                id="flt-prof"
                onChange={(value) => {
                  setPractitionerId(value);
                  setOffset(0);
                }}
                placeholder="Todos"
                value={practitionerId}
              />
            </div>

            <div className="space-y-1">
              <Label
                className="block h-4 text-[11px] leading-4"
                htmlFor="flt-serv"
              >
                Servicio
              </Label>
              {/*
                El aviso vive en el marcador de posicion y no debajo: una linea
                extra bajo un solo campo desalineaba toda la fila de filtros, y
                al elegir sede la fila se movia de sitio.
              */}
              <Select
                disabled={!siteId}
                onValueChange={(v) => {
                  setServiceUnitId(v as string);
                  setOffset(0);
                }}
                value={serviceUnitId}
              >
                <SelectTrigger
                  className="h-8 w-48 bg-background [&>span]:truncate"
                  id="flt-serv"
                >
                  <SelectValue
                    placeholder={siteId ? "Todos" : "Elija una sede primero"}
                  />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">Todos</SelectItem>
                  {(unitsData?.serviceUnits ?? []).map((unit) => (
                    <SelectItem key={unit.id} value={unit.id}>
                      {unit.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {hasFilters ? (
              <Button
                className="h-8 gap-1 text-xs"
                onClick={() => {
                  setStatus("");
                  // La sede se conserva: es el alcance obligatorio de la
                  // consulta, no un filtro más. Limpiarla devolvería la
                  // pantalla al vacío que exige elegir sede otra vez.
                  setServiceUnitId("");
                  setPractitionerId("");
                  setFromDate("");
                  setToDate("");
                  setSearch("");
                  setOffset(0);
                }}
                size="sm"
                variant="outline"
              >
                <FilterX size={13} />
                Limpiar
              </Button>
            ) : null}
          </div>
        </div>

        {needsSiteScope ? (
          <div className="mb-3 rounded-sm border border-amber-300 bg-amber-50/80 px-3 py-2 text-amber-950 text-sm dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
            <p className="font-medium">Elija una sede para ver atenciones.</p>
            <p className="mt-1 text-xs">
              Su rol no tiene alcance sobre todas las sedes, así que el listado
              solo puede mostrarse acotado a una. No significa que no haya
              atenciones registradas.
            </p>
          </div>
        ) : null}

        <DataTable
          columns={columns}
          data={data?.encounters ?? []}
          emptyDescription={
            hasFilters
              ? "Ninguna atención coincide con los filtros aplicados."
              : "No hay atenciones visibles con su alcance de acceso. Cree una nueva para comenzar."
          }
          emptyTitle={hasFilters ? "Sin resultados" : "No hay atenciones"}
          isLoading={isLoading}
          keyExtractor={(row) => row.id}
          onRowClick={(row) => {
            navigate({
              to: "/encounters/$encounterId",
              params: { encounterId: row.id },
              search: { tab: undefined },
            });
          }}
          pagination={
            data
              ? {
                  itemLabel: "atenciones",
                  limit,
                  offset,
                  onLimitChange: (next) => {
                    setLimit(next);
                    setOffset(0);
                  },
                  onPageChange: setOffset,
                  total: data.total,
                }
              : undefined
          }
        />
      </div>
    </div>
  );
}
