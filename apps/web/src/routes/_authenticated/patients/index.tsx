import { useForm } from "@tanstack/react-form";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { env } from "@wellfit-emr/env/web";
import { Button } from "@wellfit-emr/ui/components/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@wellfit-emr/ui/components/card";
import { Input } from "@wellfit-emr/ui/components/input";
import { Label } from "@wellfit-emr/ui/components/label";
import { SearchSelect } from "@wellfit-emr/ui/components/search-select";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@wellfit-emr/ui/components/select";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  Eye,
  FileUp,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import z from "zod";
import { DataTable } from "@/components/data-table";
import { useMyAccess } from "@/hooks/use-my-access";
import { PERMISSIONS } from "@/lib/permissions";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import { calculateAge } from "@/utils/age";
import {
  orpc,
  queryClient,
  withSuppressedAccessDeniedToast,
} from "@/utils/orpc";

export const Route = createFileRoute("/_authenticated/patients/")({
  beforeLoad: routeAccessBeforeLoad("/patients"),
  component: PatientsListPage,
});

const createPatientSchema = z.object({
  primaryDocumentType: z.string().min(1, "Requerido"),
  primaryDocumentNumber: z.string().min(1, "Requerido"),
  firstName: z.string().min(1, "Requerido"),
  middleName: z.string(),
  lastName1: z.string().min(1, "Requerido"),
  lastName2: z.string(),
  birthDate: z.string().min(1, "Requerido"),
  sexAtBirth: z.string().min(1, "Requerido"),
  genderIdentity: z.string(),
  countryCode: z.string(),
  municipalityCode: z.string(),
  zoneCode: z.string(),
  deceasedAt: z.string(),
});

type CreatePatientFormValues = z.infer<typeof createPatientSchema>;

type PatientFormFieldName = keyof CreatePatientFormValues;

const DOCUMENT_TYPE_LABELS: Record<string, string> = {
  CC: "Cédula de ciudadanía",
  CE: "Cédula de extranjería",
  PA: "Pasaporte",
  RC: "Registro civil",
  TI: "Tarjeta de identidad",
  PEP: "Permiso especial de permanencia",
  PPT: "Permiso por protección temporal",
  NIT: "NIT",
};

const SEX_AT_BIRTH_LABELS: Record<string, string> = {
  H: "Hombre",
  I: "Indeterminado",
  M: "Mujer",
};

const GENDER_IDENTITY_LABELS: Record<string, string> = {
  femenino: "Femenino",
  masculino: "Masculino",
  no_binario: "No binario",
  otro: "Otro",
  prefiero_no_decir: "Prefiero no decir",
  transgenero: "Transgénero",
};

const ZONE_LABELS: Record<string, string> = {
  "01": "Rural",
  "02": "Urbano",
};

function getInitials(firstName: string, lastName1: string): string {
  const first = firstName.trim().charAt(0);
  const last = lastName1.trim().charAt(0);
  return `${first}${last}`.toUpperCase() || "–";
}

const PATIENT_PDF_AUTOFILL_MAX_SIZE_BYTES = 20 * 1024 * 1024;
const PATIENT_PDF_AUTOFILL_FIELD_NAMES = [
  "primaryDocumentType",
  "primaryDocumentNumber",
  "firstName",
  "middleName",
  "lastName1",
  "lastName2",
  "birthDate",
  "sexAtBirth",
  "genderIdentity",
  "countryCode",
  "municipalityCode",
  "zoneCode",
  "deceasedAt",
] as const satisfies readonly PatientFormFieldName[];

const PATIENT_AUTOFILL_FIELD_LABELS: Record<PatientFormFieldName, string> = {
  birthDate: "fecha de nacimiento",
  countryCode: "país",
  deceasedAt: "fecha de fallecimiento",
  firstName: "primer nombre",
  genderIdentity: "identidad de género",
  lastName1: "primer apellido",
  lastName2: "segundo apellido",
  middleName: "segundo nombre",
  municipalityCode: "municipio",
  primaryDocumentNumber: "número de documento",
  primaryDocumentType: "tipo de documento",
  sexAtBirth: "sexo al nacer",
  zoneCode: "zona",
};

interface PatientPdfAutofillResponse {
  displayLabels?: Partial<Record<PatientFormFieldName, string>>;
  documentKind?: string | null;
  fieldConfidence?: Partial<Record<PatientFormFieldName, number>>;
  fieldEvidence?: Partial<Record<PatientFormFieldName, string>>;
  fields: Partial<Record<PatientFormFieldName, string | null>>;
  pdfTotalPages?: number;
  summary?: string;
  warnings?: string[];
}

interface PatientRow {
  birthDate: Date | string;
  countryCode: string | null;
  createdAt: Date | string;
  deceasedAt: Date | string | null;
  firstName: string;
  genderIdentity: string | null;
  id: string;
  lastName1: string;
  lastName2: string | null;
  middleName: string | null;
  municipalityCode: string | null;
  primaryDocumentNumber: string;
  primaryDocumentType: string;
  sexAtBirth: string;
  updatedAt: Date | string;
  zoneCode: string | null;
}

function PatientForm({
  onCancel,
  editingId,
  initialValues,
}: {
  onCancel: () => void;
  editingId?: string;
  initialValues?: PatientRow;
}) {
  const [countrySearch, setCountrySearch] = useState("");
  const [municipalitySearch, setMunicipalitySearch] = useState("");
  const [pdfAutofillFile, setPdfAutofillFile] = useState<File | null>(null);
  const [isAutofilling, setIsAutofilling] = useState(false);
  const [autofillResult, setAutofillResult] =
    useState<PatientPdfAutofillResponse | null>(null);
  const [appliedAutofillLabels, setAppliedAutofillLabels] = useState<string[]>(
    []
  );

  const { data: countriesData, isLoading: countriesLoading } = useQuery(
    orpc.ripsReference.listEntries.queryOptions({
      input: {
        tableName: "Pais",
        limit: 20,
        search: countrySearch || undefined,
      },
    })
  );

  const { data: municipalitiesData, isLoading: municipalitiesLoading } =
    useQuery(
      orpc.ripsReference.listEntries.queryOptions({
        input: {
          tableName: "Municipio",
          limit: 20,
          search: municipalitySearch || undefined,
        },
      })
    );

  const createMutation = useMutation({
    ...orpc.patients.create.mutationOptions(),
    onSuccess: () => {
      toast.success("Paciente creado correctamente");
      queryClient.invalidateQueries({
        queryKey: orpc.patients.list.key({ type: "query" }),
      });
      onCancel();
    },
    onError: (error) => {
      toast.error(error.message || "Error al crear paciente");
    },
  });

  const updateMutation = useMutation({
    ...orpc.patients.update.mutationOptions(),
    onSuccess: () => {
      toast.success("Paciente actualizado");
      queryClient.invalidateQueries({
        queryKey: orpc.patients.list.key({ type: "query" }),
      });
      onCancel();
    },
    onError: (error) => {
      toast.error(error.message || "Error al actualizar paciente");
    },
  });

  const form = useForm({
    defaultValues: {
      primaryDocumentType: initialValues?.primaryDocumentType ?? "",
      primaryDocumentNumber: initialValues?.primaryDocumentNumber ?? "",
      firstName: initialValues?.firstName ?? "",
      middleName: initialValues?.middleName ?? "",
      lastName1: initialValues?.lastName1 ?? "",
      lastName2: initialValues?.lastName2 ?? "",
      birthDate: initialValues?.birthDate
        ? new Date(initialValues.birthDate).toISOString().slice(0, 10)
        : "",
      sexAtBirth: initialValues?.sexAtBirth ?? "",
      genderIdentity: initialValues?.genderIdentity ?? "",
      countryCode: initialValues?.countryCode ?? "",
      municipalityCode: initialValues?.municipalityCode ?? "",
      zoneCode: initialValues?.zoneCode ?? "",
      deceasedAt: initialValues?.deceasedAt
        ? new Date(initialValues.deceasedAt).toISOString().slice(0, 16)
        : "",
    },
    onSubmit: async ({ value }) => {
      if (editingId) {
        await updateMutation.mutateAsync({
          id: editingId,
          primaryDocumentType: value.primaryDocumentType,
          primaryDocumentNumber: value.primaryDocumentNumber,
          firstName: value.firstName,
          middleName: value.middleName || null,
          lastName1: value.lastName1,
          lastName2: value.lastName2 || null,
          birthDate: new Date(value.birthDate),
          sexAtBirth: value.sexAtBirth,
          genderIdentity: value.genderIdentity || null,
          countryCode: value.countryCode || null,
          municipalityCode: value.municipalityCode || null,
          zoneCode: value.zoneCode || null,
          deceasedAt: value.deceasedAt ? new Date(value.deceasedAt) : null,
        });
      } else {
        await createMutation.mutateAsync({
          primaryDocumentType: value.primaryDocumentType,
          primaryDocumentNumber: value.primaryDocumentNumber,
          firstName: value.firstName,
          middleName: value.middleName || null,
          lastName1: value.lastName1,
          lastName2: value.lastName2 || null,
          birthDate: new Date(value.birthDate),
          sexAtBirth: value.sexAtBirth,
          genderIdentity: value.genderIdentity || null,
          countryCode: value.countryCode || null,
          municipalityCode: value.municipalityCode || null,
          zoneCode: value.zoneCode || null,
          deceasedAt: value.deceasedAt ? new Date(value.deceasedAt) : null,
        });
      }
    },
    validators: {
      onSubmit: createPatientSchema,
    },
  });

  function applyPatientAutofill(result: PatientPdfAutofillResponse): number {
    const appliedLabels: string[] = [];

    for (const fieldName of PATIENT_PDF_AUTOFILL_FIELD_NAMES) {
      const value = result.fields[fieldName];
      if (typeof value === "string" && value.trim()) {
        form.setFieldValue(fieldName, value);
        appliedLabels.push(PATIENT_AUTOFILL_FIELD_LABELS[fieldName]);
      }
    }

    if (result.displayLabels?.countryCode) {
      setCountrySearch(result.displayLabels.countryCode);
    }
    if (result.displayLabels?.municipalityCode) {
      setMunicipalitySearch(result.displayLabels.municipalityCode);
    }

    setAutofillResult(result);
    setAppliedAutofillLabels(appliedLabels);
    return appliedLabels.length;
  }

  async function handlePdfAutofill() {
    if (!pdfAutofillFile) {
      return;
    }

    const isPdf =
      pdfAutofillFile.type === "application/pdf" ||
      pdfAutofillFile.name.toLowerCase().endsWith(".pdf");

    if (!isPdf) {
      toast.error("Selecciona un archivo PDF");
      return;
    }
    if (pdfAutofillFile.size > PATIENT_PDF_AUTOFILL_MAX_SIZE_BYTES) {
      toast.error("El PDF supera el máximo de 20 MB");
      return;
    }

    setIsAutofilling(true);
    try {
      const formData = new FormData();
      formData.append("file", pdfAutofillFile);
      const res = await fetch(
        `${env.VITE_SERVER_URL}/api/patients/extract-from-pdf`,
        { body: formData, credentials: "include", method: "POST" }
      );
      const body = (await res.json().catch(() => ({}))) as Partial<
        PatientPdfAutofillResponse & { error: string }
      >;

      if (!res.ok) {
        throw new Error(body.error || "No se pudo analizar el PDF");
      }
      if (!body.fields) {
        throw new Error("La respuesta de extracción no incluyó campos");
      }

      const appliedCount = applyPatientAutofill(
        body as PatientPdfAutofillResponse
      );
      if (appliedCount === 0) {
        toast("La IA no encontró campos confiables para prellenar");
        return;
      }
      toast.success(`Campos prellenados: ${appliedCount}`);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "No se pudo analizar el PDF"
      );
    } finally {
      setIsAutofilling(false);
    }
  }

  const fieldGrid = "space-y-1";

  return (
    <Card className="mx-6">
      <CardHeader>
        <CardTitle>
          {editingId ? "Editar paciente" : "Nuevo paciente"}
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
          {!editingId && (
            <div className="mb-4 rounded-md border border-primary/20 bg-primary/5 p-3">
              <div className="flex gap-3">
                <div className="flex size-9 shrink-0 items-center justify-center rounded-sm bg-primary/10 text-primary">
                  <Sparkles size={17} />
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-medium text-sm">
                      Autorrellenar desde PDF
                    </h3>
                    {autofillResult?.pdfTotalPages && (
                      <span className="rounded-full border bg-background px-2 py-0.5 text-[10px] text-muted-foreground">
                        {autofillResult.pdfTotalPages} pág.
                      </span>
                    )}
                  </div>
                  <p className="text-muted-foreground text-xs leading-relaxed">
                    Sube un PDF con identificación, admisión o documento
                    clínico. La IA extrae solo datos demográficos del paciente y
                    los prellena para revisión antes de guardar.
                  </p>
                </div>
              </div>

              <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                <Input
                  accept="application/pdf"
                  className="bg-background text-xs"
                  onChange={(e) => {
                    setPdfAutofillFile(e.target.files?.[0] ?? null);
                    setAutofillResult(null);
                    setAppliedAutofillLabels([]);
                  }}
                  type="file"
                />
                <Button
                  className="shrink-0"
                  disabled={!pdfAutofillFile || isAutofilling}
                  onClick={handlePdfAutofill}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <FileUp size={14} />
                  {isAutofilling ? "Analizando…" : "Analizar PDF"}
                </Button>
              </div>

              {autofillResult && (
                <div className="mt-3 space-y-2 rounded-sm border bg-background/80 p-3">
                  <div className="flex items-start gap-2 text-xs">
                    {appliedAutofillLabels.length > 0 ? (
                      <CheckCircle2
                        className="mt-0.5 shrink-0 text-emerald-600"
                        size={14}
                      />
                    ) : (
                      <AlertCircle
                        className="mt-0.5 shrink-0 text-amber-600"
                        size={14}
                      />
                    )}
                    <div className="space-y-1">
                      <p className="font-medium">
                        {appliedAutofillLabels.length > 0
                          ? `Se prellenaron ${appliedAutofillLabels.length} campos`
                          : "No se detectaron campos confiables"}
                      </p>
                      {appliedAutofillLabels.length > 0 && (
                        <p className="text-muted-foreground">
                          {appliedAutofillLabels.join(", ")}
                        </p>
                      )}
                      {autofillResult.summary && (
                        <p className="text-muted-foreground leading-relaxed">
                          {autofillResult.summary}
                        </p>
                      )}
                    </div>
                  </div>
                  {autofillResult.warnings &&
                    autofillResult.warnings.length > 0 && (
                      <ul className="list-disc space-y-0.5 pl-8 text-amber-700 text-xs">
                        {autofillResult.warnings.map((warning) => (
                          <li key={warning}>{warning}</li>
                        ))}
                      </ul>
                    )}
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <form.Field name="primaryDocumentType">
              {(field) => (
                <div className={fieldGrid}>
                  <Label htmlFor={field.name}>Tipo de documento *</Label>
                  <Select
                    onValueChange={(v) => field.handleChange(v as string)}
                    value={field.state.value}
                  >
                    <SelectTrigger id={field.name}>
                      <SelectValue placeholder="Seleccione...">
                        {DOCUMENT_TYPE_LABELS[field.state.value]}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="CC">Cédula de ciudadanía</SelectItem>
                      <SelectItem value="CE">Cédula de extranjería</SelectItem>
                      <SelectItem value="PA">Pasaporte</SelectItem>
                      <SelectItem value="RC">Registro civil</SelectItem>
                      <SelectItem value="TI">Tarjeta de identidad</SelectItem>
                      <SelectItem value="PEP">
                        Permiso especial de permanencia
                      </SelectItem>
                      <SelectItem value="PPT">
                        Permiso por protección temporal
                      </SelectItem>
                      <SelectItem value="NIT">NIT</SelectItem>
                    </SelectContent>
                  </Select>
                  {field.state.meta.errors.map((error) => (
                    <p
                      className="text-destructive text-xs"
                      key={error?.message}
                    >
                      {error?.message}
                    </p>
                  ))}
                </div>
              )}
            </form.Field>

            <form.Field name="primaryDocumentNumber">
              {(field) => (
                <div className={fieldGrid}>
                  <Label htmlFor={field.name}>Número de documento *</Label>
                  <Input
                    autoFocus
                    className="text-xs"
                    id={field.name}
                    name={field.name}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value)}
                    value={field.state.value}
                  />
                  {field.state.meta.errors.map((error) => (
                    <p
                      className="text-destructive text-xs"
                      key={error?.message}
                    >
                      {error?.message}
                    </p>
                  ))}
                </div>
              )}
            </form.Field>

            <form.Field name="firstName">
              {(field) => (
                <div className={fieldGrid}>
                  <Label htmlFor={field.name}>Primer nombre *</Label>
                  <Input
                    className="text-xs"
                    id={field.name}
                    name={field.name}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value)}
                    value={field.state.value}
                  />
                  {field.state.meta.errors.map((error) => (
                    <p
                      className="text-destructive text-xs"
                      key={error?.message}
                    >
                      {error?.message}
                    </p>
                  ))}
                </div>
              )}
            </form.Field>

            <form.Field name="middleName">
              {(field) => (
                <div className={fieldGrid}>
                  <Label htmlFor={field.name}>Segundo nombre</Label>
                  <Input
                    className="text-xs"
                    id={field.name}
                    name={field.name}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value)}
                    value={field.state.value}
                  />
                </div>
              )}
            </form.Field>

            <form.Field name="lastName1">
              {(field) => (
                <div className={fieldGrid}>
                  <Label htmlFor={field.name}>Primer apellido *</Label>
                  <Input
                    className="text-xs"
                    id={field.name}
                    name={field.name}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value)}
                    value={field.state.value}
                  />
                  {field.state.meta.errors.map((error) => (
                    <p
                      className="text-destructive text-xs"
                      key={error?.message}
                    >
                      {error?.message}
                    </p>
                  ))}
                </div>
              )}
            </form.Field>

            <form.Field name="lastName2">
              {(field) => (
                <div className={fieldGrid}>
                  <Label htmlFor={field.name}>Segundo apellido</Label>
                  <Input
                    className="text-xs"
                    id={field.name}
                    name={field.name}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value)}
                    value={field.state.value}
                  />
                </div>
              )}
            </form.Field>

            <form.Field name="birthDate">
              {(field) => (
                <div className={fieldGrid}>
                  <Label htmlFor={field.name}>Fecha de nacimiento *</Label>
                  <Input
                    className="text-xs"
                    id={field.name}
                    name={field.name}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value)}
                    type="date"
                    value={field.state.value}
                  />
                  {field.state.meta.errors.map((error) => (
                    <p
                      className="text-destructive text-xs"
                      key={error?.message}
                    >
                      {error?.message}
                    </p>
                  ))}
                </div>
              )}
            </form.Field>

            <form.Field name="sexAtBirth">
              {(field) => (
                <div className={fieldGrid}>
                  <Label htmlFor={field.name}>Sexo al nacer *</Label>
                  <Select
                    onValueChange={(v) => field.handleChange(v as string)}
                    value={field.state.value}
                  >
                    <SelectTrigger id={field.name}>
                      <SelectValue placeholder="Seleccione...">
                        {SEX_AT_BIRTH_LABELS[field.state.value]}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="H">Hombre</SelectItem>
                      <SelectItem value="M">Mujer</SelectItem>
                      <SelectItem value="I">Indeterminado</SelectItem>
                    </SelectContent>
                  </Select>
                  {field.state.meta.errors.map((error) => (
                    <p
                      className="text-destructive text-xs"
                      key={error?.message}
                    >
                      {error?.message}
                    </p>
                  ))}
                </div>
              )}
            </form.Field>

            <form.Field name="genderIdentity">
              {(field) => (
                <div className={fieldGrid}>
                  <Label htmlFor={field.name}>Identidad de género</Label>
                  <Select
                    onValueChange={(v) => field.handleChange(v as string)}
                    value={field.state.value}
                  >
                    <SelectTrigger id={field.name}>
                      <SelectValue placeholder="Seleccione...">
                        {GENDER_IDENTITY_LABELS[field.state.value]}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="masculino">Masculino</SelectItem>
                      <SelectItem value="femenino">Femenino</SelectItem>
                      <SelectItem value="transgenero">Transgénero</SelectItem>
                      <SelectItem value="no_binario">No binario</SelectItem>
                      <SelectItem value="otro">Otro</SelectItem>
                      <SelectItem value="prefiero_no_decir">
                        Prefiero no decir
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
            </form.Field>

            <form.Field name="countryCode">
              {(field) => (
                <div className={fieldGrid}>
                  <Label htmlFor={field.name}>País</Label>
                  <SearchSelect
                    clearable
                    emptyMessage="Escribe para buscar"
                    id={field.name}
                    loading={countriesLoading}
                    name={field.name}
                    onBlur={field.handleBlur}
                    onChange={(v) => field.handleChange(v)}
                    onSearchChange={setCountrySearch}
                    options={
                      countriesData?.entries.map((e) => ({
                        value: e.code,
                        label: e.name,
                        description: e.code,
                      })) ?? []
                    }
                    placeholder="Buscar país..."
                    search={countrySearch}
                    value={field.state.value}
                  />
                </div>
              )}
            </form.Field>

            <form.Field name="municipalityCode">
              {(field) => (
                <div className={fieldGrid}>
                  <Label htmlFor={field.name}>Municipio</Label>
                  <SearchSelect
                    clearable
                    emptyMessage="Escribe para buscar"
                    id={field.name}
                    loading={municipalitiesLoading}
                    name={field.name}
                    onBlur={field.handleBlur}
                    onChange={(v) => field.handleChange(v)}
                    onSearchChange={setMunicipalitySearch}
                    options={
                      municipalitiesData?.entries.map((e) => ({
                        value: e.code,
                        label: e.name,
                        description: e.code,
                      })) ?? []
                    }
                    placeholder="Buscar municipio..."
                    search={municipalitySearch}
                    value={field.state.value}
                  />
                </div>
              )}
            </form.Field>

            <form.Field name="zoneCode">
              {(field) => (
                <div className={fieldGrid}>
                  <Label htmlFor={field.name}>Zona</Label>
                  <Select
                    onValueChange={(v) => field.handleChange(v as string)}
                    value={field.state.value}
                  >
                    <SelectTrigger id={field.name}>
                      <SelectValue placeholder="Seleccione...">
                        {ZONE_LABELS[field.state.value]}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="01">Rural</SelectItem>
                      <SelectItem value="02">Urbano</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
            </form.Field>

            <form.Field name="deceasedAt">
              {(field) => (
                <div className={fieldGrid}>
                  <Label htmlFor={field.name}>Fecha de fallecimiento</Label>
                  <Input
                    className="text-xs"
                    id={field.name}
                    name={field.name}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value)}
                    type="datetime-local"
                    value={field.state.value}
                  />
                </div>
              )}
            </form.Field>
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
                      ? "Actualizar"
                      : "Guardar"}
                </Button>
              )}
            </form.Subscribe>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function PatientsListPage() {
  const navigate = useNavigate({ from: "/patients/" });
  const { hasPermission } = useMyAccess();
  const canCreatePatient = hasPermission(PERMISSIONS.PATIENTS_WRITE);
  const [search, setSearch] = useState("");
  const [querySearch, setQuerySearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [limit] = useState(25);
  const [sortBy, setSortBy] = useState<
    "createdAt" | "birthDate" | "firstName" | "lastName1"
  >("createdAt");
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("desc");
  const [showForm, setShowForm] = useState(false);
  const [editingPatient, setEditingPatient] = useState<PatientRow | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const pendingDeleteTimer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (pendingDeleteTimer.current !== null) {
        window.clearTimeout(pendingDeleteTimer.current);
      }
    },
    []
  );

  useEffect(() => {
    document.title = "Pacientes | IBT";
    return () => {
      document.title = "IBT";
    };
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      setQuerySearch(search);
      setOffset(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const { data, isLoading } = useQuery(
    withSuppressedAccessDeniedToast(
      orpc.patients.list.queryOptions({
        input: {
          limit,
          offset,
          search: querySearch || undefined,
          sortBy,
          sortDirection,
        },
      })
    )
  );

  const deleteMutation = useMutation({
    ...orpc.patients.delete.mutationOptions(),
    onSuccess: () => {
      toast.success("Paciente eliminado");
      queryClient.invalidateQueries({
        queryKey: orpc.patients.list.key({ type: "query" }),
      });
    },
    onError: (error: Error) => {
      toast.error(error.message || "Error al eliminar paciente");
    },
  });

  const columns = [
    {
      header: "Paciente",
      accessor: (row: {
        firstName: string;
        middleName: string | null;
        lastName1: string;
        lastName2: string | null;
        deceasedAt: Date | string | null;
      }) => (
        <span className="inline-flex items-center gap-2.5">
          <span
            aria-hidden="true"
            className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary font-semibold text-primary-foreground text-xs"
          >
            {getInitials(row.firstName, row.lastName1)}
          </span>
          <span className="min-w-0">
            <span className="block truncate font-medium">
              {row.firstName}
              {row.middleName ? ` ${row.middleName}` : ""} {row.lastName1}
              {row.lastName2 ? ` ${row.lastName2}` : ""}
            </span>
            {row.deceasedAt && (
              <span className="mt-0.5 inline-flex border border-red-200 bg-red-50 px-1.5 py-px font-medium text-[10px] text-red-700">
                Fallecido
              </span>
            )}
          </span>
        </span>
      ),
    },
    {
      header: "Documento",
      accessor: (row: {
        primaryDocumentType: string;
        primaryDocumentNumber: string;
      }) => (
        <span>
          <span className="block font-medium tabular-nums">
            {row.primaryDocumentNumber}
          </span>
          <span className="block text-[11px] text-muted-foreground">
            {DOCUMENT_TYPE_LABELS[row.primaryDocumentType] ??
              row.primaryDocumentType}
          </span>
        </span>
      ),
    },
    {
      header: "Nacimiento",
      accessor: (row: { birthDate: Date }) => (
        <span>
          <span className="block">
            {new Date(row.birthDate).toLocaleDateString("es-CO", {
              day: "2-digit",
              month: "short",
              year: "numeric",
            })}
          </span>
          <span className="block text-[11px] text-muted-foreground tabular-nums">
            {calculateAge(row.birthDate)} años
          </span>
        </span>
      ),
    },
    {
      header: "Sexo",
      accessor: (row: { sexAtBirth: string }) =>
        SEX_AT_BIRTH_LABELS[row.sexAtBirth] ?? row.sexAtBirth,
    },
    {
      header: "Acciones",
      accessor: (row: { id: string }) => (
        <div className="flex items-center gap-1">
          <Button
            aria-label="Ver paciente"
            className="hover:bg-blue-50 hover:text-blue-700"
            onClick={() =>
              navigate({
                to: "/patients/$patientId",
                params: { patientId: row.id },
              })
            }
            size="icon-xs"
            variant="ghost"
          >
            <Eye size={14} />
          </Button>
          <Button
            aria-label="Editar paciente"
            className="hover:bg-amber-50 hover:text-amber-700"
            onClick={() => {
              setEditingPatient(row as PatientRow);
              setShowForm(true);
            }}
            size="icon-xs"
            variant="ghost"
          >
            <Pencil size={12} />
          </Button>
          <Button
            aria-label={
              pendingDeleteId === row.id
                ? "Confirmar eliminación del paciente"
                : "Eliminar paciente"
            }
            className={
              pendingDeleteId === row.id
                ? "bg-red-600 text-white shadow-sm hover:bg-red-700 hover:text-white"
                : "hover:bg-red-50 hover:text-red-700"
            }
            disabled={deleteMutation.isPending}
            onClick={() => {
              if (pendingDeleteId === row.id) {
                if (pendingDeleteTimer.current !== null) {
                  window.clearTimeout(pendingDeleteTimer.current);
                  pendingDeleteTimer.current = null;
                }
                setPendingDeleteId(null);
                deleteMutation.mutate({ id: row.id });
                return;
              }
              setPendingDeleteId(row.id);
              if (pendingDeleteTimer.current !== null) {
                window.clearTimeout(pendingDeleteTimer.current);
              }
              pendingDeleteTimer.current = window.setTimeout(() => {
                setPendingDeleteId(null);
                pendingDeleteTimer.current = null;
              }, 3000);
            }}
            size="icon-xs"
            title={
              pendingDeleteId === row.id
                ? "Clic de nuevo para confirmar"
                : "Eliminar paciente"
            }
            variant="ghost"
          >
            <Trash2 size={12} />
          </Button>
        </div>
      ),
      className: "w-24",
    },
  ];

  function handleCancelForm() {
    setShowForm(false);
    setEditingPatient(null);
  }

  return (
    <div className="space-y-4">
      <div className="border-border/60 border-b bg-card/90 px-6 pt-5 pb-4 shadow-sm backdrop-blur-md">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className="flex size-10 items-center justify-center rounded-sm text-white shadow-md"
              style={{
                background: "linear-gradient(135deg, #002642 0%, #00509e 100%)",
              }}
            >
              <Users size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="font-semibold text-2xl text-foreground/90 tracking-tight">
                  Pacientes
                </h1>
                {typeof data?.total === "number" && (
                  <span className="rounded-full bg-primary/10 px-2 py-0.5 font-semibold text-[11px] text-primary tabular-nums">
                    {data.total}
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-muted-foreground text-sm">
                Gestión de pacientes del sistema
              </p>
            </div>
          </div>
          {canCreatePatient && (
            <Button
              className="min-w-36 justify-center gap-1.5 shadow-md"
              onClick={() => {
                if (showForm) {
                  handleCancelForm();
                } else {
                  setShowForm(true);
                }
              }}
              size="sm"
              variant={showForm ? "destructive" : "default"}
            >
              {showForm ? <X size={15} /> : <Plus size={15} />}
              {showForm ? "Cancelar" : "Nuevo paciente"}
            </Button>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <div className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-sm border bg-background px-3 shadow-sm transition-colors focus-within:border-primary/50 focus-within:ring-2 focus-within:ring-primary/15 sm:max-w-md">
            <Search className="shrink-0 text-muted-foreground" size={16} />
            <Input
              aria-label="Buscar pacientes"
              className="h-full border-0 bg-transparent p-0 text-sm shadow-none focus-visible:ring-0"
              onChange={(e) => {
                setSearch(e.target.value);
                setOffset(0);
              }}
              placeholder="Buscar por nombre o documento…"
              value={search}
            />
            {search && (
              <Button
                aria-label="Limpiar búsqueda"
                className="size-6 shrink-0"
                onClick={() => {
                  setSearch("");
                  setOffset(0);
                }}
                size="icon-xs"
                variant="ghost"
              >
                <X size={12} />
              </Button>
            )}
          </div>
          <div className="flex h-10 items-center gap-1.5 rounded-sm border bg-background px-2.5 shadow-sm">
            <ArrowUpDown className="shrink-0 text-muted-foreground" size={14} />
            <span className="hidden text-muted-foreground text-xs md:inline">
              Ordenar
            </span>
            <Select
              onValueChange={(v) => {
                setSortBy(v as typeof sortBy);
                setOffset(0);
              }}
              value={sortBy}
            >
              <SelectTrigger className="h-7 w-28 border-0 bg-transparent text-xs shadow-none focus:ring-0">
                <SelectValue>
                  {sortBy === "createdAt"
                    ? "Creación"
                    : sortBy === "firstName"
                      ? "Nombre"
                      : sortBy === "lastName1"
                        ? "Apellido"
                        : sortBy === "birthDate"
                          ? "Nacimiento"
                          : sortBy}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="createdAt">Creación</SelectItem>
                <SelectItem value="firstName">Nombre</SelectItem>
                <SelectItem value="lastName1">Apellido</SelectItem>
                <SelectItem value="birthDate">Nacimiento</SelectItem>
              </SelectContent>
            </Select>
            <Button
              aria-label={
                sortDirection === "asc"
                  ? "Ordenar descendente"
                  : "Ordenar ascendente"
              }
              className="size-7"
              onClick={() => {
                setSortDirection((d) => (d === "asc" ? "desc" : "asc"));
                setOffset(0);
              }}
              size="icon-xs"
              variant="ghost"
            >
              {sortDirection === "asc" ? (
                <ArrowUp size={14} />
              ) : (
                <ArrowDown size={14} />
              )}
            </Button>
          </div>
          {querySearch && (
            <span className="text-muted-foreground text-xs">
              Resultados para{" "}
              <span className="font-semibold text-foreground">
                “{querySearch}”
              </span>
            </span>
          )}
        </div>
      </div>

      {showForm && (
        <PatientForm
          editingId={editingPatient?.id}
          initialValues={editingPatient ?? undefined}
          key={editingPatient?.id || "new"}
          onCancel={handleCancelForm}
        />
      )}

      <div className="px-6">
        <DataTable
          columns={columns}
          data={data?.patients ?? []}
          emptyDescription={
            querySearch
              ? "Ningún paciente coincide con la búsqueda."
              : "No se encontraron pacientes registrados."
          }
          emptyTitle={querySearch ? "Sin resultados" : "No hay pacientes"}
          isLoading={isLoading}
          keyExtractor={(row) => row.id}
          onRowClick={(row) =>
            navigate({
              to: "/patients/$patientId",
              params: { patientId: row.id },
            })
          }
          pagination={
            data
              ? {
                  limit,
                  offset,
                  total: data.total,
                  onPageChange: setOffset,
                }
              : undefined
          }
        />
      </div>
    </div>
  );
}
