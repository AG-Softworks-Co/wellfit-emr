import { Button, buttonVariants } from "@ibt-his-platform/ui/components/button";
import { Input } from "@ibt-his-platform/ui/components/input";
import { SearchSelect } from "@ibt-his-platform/ui/components/search-select";
import { cn } from "@ibt-his-platform/ui/lib/utils";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowLeft,
  Baby,
  Info,
  ShieldCheck,
  Upload,
  UserRound,
  UserX,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { useMyAccess } from "@/hooks/use-my-access";
import { PERMISSIONS } from "@/lib/permissions";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import { orpc, queryClient } from "@/utils/orpc";

import { BirthDatePicker } from "./-components/birth-date-picker";
import {
  DismissMatchDialog,
  DuplicateAlert,
  type DuplicateMatch,
  type VerificationState,
} from "./-components/duplicate-alert";
import {
  Field,
  FormAccordion,
  FormSection,
  SelectField,
  StatusPill,
  TextField,
} from "./-components/form-primitives";
import { PatientCreateConfirmation } from "./-components/patient-create-confirmation";
import {
  emptyPatientForm,
  type FieldErrors,
  finalizeName,
  firstInvalidField,
  hasErrors,
  isMinor,
  LOCAL_COUNTRY_CODE,
  normalizeDocumentNumber,
  normalizeName,
  type PatientFormValues,
  PREFERRED_CHANNELS,
  parseBirthDate,
  validatePatientForm,
} from "./-components/patient-form-model";
import { PatientLivePreview } from "./-components/patient-live-preview";

export const Route = createFileRoute("/_authenticated/patients/nuevo")({
  beforeLoad: routeAccessBeforeLoad("/patients"),
  component: PatientCreatePage,
});

/** Espera antes de consultar duplicados, para no llamar en cada tecla. */
const DUPLICATE_DEBOUNCE_MS = 500;

function PatientCreatePage() {
  const navigate = useNavigate();
  const { hasPermission } = useMyAccess();
  const canWrite = hasPermission(PERMISSIONS.PATIENTS_WRITE);

  const [values, setValues] = useState<PatientFormValues>(emptyPatientForm);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [verification, setVerification] = useState<VerificationState>({
    kind: "idle",
  });
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(new Set());
  const [dismissTarget, setDismissTarget] = useState<DuplicateMatch | null>(
    null
  );
  const [dismissNotes, setDismissNotes] = useState<string[]>([]);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [municipalitySearch, setMunicipalitySearch] = useState("");
  const [payerSearch, setPayerSearch] = useState("");

  useEffect(() => {
    document.title = "Crear paciente | IBT HIS Platform";
    return () => {
      document.title = "IBT HIS Platform";
    };
  }, []);

  const set = <K extends keyof PatientFormValues>(
    key: K,
    value: PatientFormValues[K]
  ) => {
    setValues((prev) => ({ ...prev, [key]: value }));
    // El error del campo desaparece en cuanto el usuario lo corrige.
    setErrors((prev) => {
      if (!prev[key]) {
        return prev;
      }
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  // ── Catálogos reales ─────────────────────────────────────────────────────
  // Identidad del paciente desde el catálogo canónico peruano, no desde
  // `TipoIdPISIS` de SISPRO Colombia: ese catálogo ofrece cédula de ciudadanía
  // y no contempla DNI (PER-ID-001).
  const { data: documentTypes } = useQuery(
    orpc.masterData.listDocumentTypes.queryOptions({
      input: { subject: "patient" },
    })
  );
  // Sexo y zona desde el catálogo canónico peruano, no desde SISPRO Colombia.
  const { data: demographics } = useQuery(
    orpc.masterData.listDemographics.queryOptions({ input: {} })
  );
  const sexes = useMemo(
    () => ({
      entries: (demographics?.sexes ?? []).map((entry) => ({
        code: entry.code,
        name: entry.displayName,
      })),
    }),
    [demographics]
  );
  const zones = useMemo(
    () => ({
      entries: (demographics?.residenceZones ?? []).map((entry) => ({
        code: entry.code,
        name: entry.displayName,
      })),
    }),
    [demographics]
  );
  const { data: countries } = useQuery(
    orpc.ripsReference.listEntries.queryOptions({
      input: { tableName: "Pais", limit: 300, offset: 0 },
    })
  );
  const { data: geography, isLoading: geographyLoading } = useQuery(
    orpc.patients.geography.queryOptions({
      input: { departmentCode: values.departmentCode || undefined },
    })
  );
  const { data: payers } = useQuery(
    orpc.payers.list.queryOptions({
      input: { limit: 50, offset: 0, search: payerSearch || undefined },
    })
  );
  // Financiamiento peruano (SIS, EsSalud, EPS…), no el régimen colombiano de
  // `RIPSTipoUsuarioVersion2` (contributivo / subsidiado).
  const affiliateTypes = useMemo(
    () => ({
      entries: (demographics?.financingSchemes ?? []).map((scheme) => ({
        code: scheme.code,
        name: scheme.displayName,
      })),
    }),
    [demographics]
  );

  const documentTypeOptions = useMemo(
    () =>
      (documentTypes?.documentTypes ?? []).map((type) => ({
        value: type.code,
        label: type.displayName,
      })),
    [documentTypes]
  );

  // ── Verificación de duplicados con debounce ──────────────────────────────
  const checkDuplicates = useMutation({
    ...orpc.patients.checkDuplicates.mutationOptions(),
  });

  // Los datos que solo afinan el resultado (nombre, fecha) se leen de un ref:
  // no deben volver a disparar la verificación por sí solos.
  const refineRef = useRef(values);
  refineRef.current = values;

  const runDuplicateCheck = (documentType: string, documentNumber: string) => {
    const trimmed = documentNumber.trim();
    if (!(documentType && trimmed.length >= 3)) {
      setVerification({ kind: "idle" });
      return;
    }
    const refine = refineRef.current;
    setVerification({ kind: "checking" });
    checkDuplicates.mutate(
      {
        primaryDocumentType: documentType,
        primaryDocumentNumber: trimmed,
        firstName: finalizeName(refine.firstName),
        lastName1: finalizeName(refine.lastName1),
        birthDate: parseBirthDate(refine.birthDate),
      },
      {
        onSuccess: (result) => {
          const matches = result.matches as DuplicateMatch[];
          setVerification(
            matches.length > 0
              ? { kind: "matches", matches }
              : { kind: "clear" }
          );
        },
        onError: () => setVerification({ kind: "error" }),
      }
    );
  };

  const checkRef = useRef(runDuplicateCheck);
  checkRef.current = runDuplicateCheck;

  const documentType = values.primaryDocumentType;
  const documentNumber = values.primaryDocumentNumber;
  useEffect(() => {
    const timer = setTimeout(
      () => checkRef.current(documentType, documentNumber),
      DUPLICATE_DEBOUNCE_MS
    );
    return () => clearTimeout(timer);
  }, [documentType, documentNumber]);

  const pendingMatches =
    verification.kind === "matches"
      ? verification.matches.filter((match) => !dismissedIds.has(match.id))
      : [];
  const hasExactMatch = pendingMatches.some(
    (match) => match.kind === "exact_document"
  );

  // ── Creación ─────────────────────────────────────────────────────────────
  const createPatient = useMutation({
    ...orpc.patients.create.mutationOptions(),
  });
  const createContact = useMutation({
    ...orpc.patientContacts.create.mutationOptions(),
  });
  const createCoverage = useMutation({
    ...orpc.coverage.create.mutationOptions(),
  });

  const birthDate = parseBirthDate(values.birthDate);
  const minor = birthDate !== null && isMinor(birthDate);

  const focusField = (field: keyof PatientFormValues) => {
    const element = document.getElementById(`patient-${field}`);
    element?.focus();
    element?.scrollIntoView({ block: "center", behavior: "smooth" });
  };

  const handleReview = () => {
    const nextErrors = validatePatientForm(values);
    setErrors(nextErrors);
    if (hasErrors(nextErrors)) {
      const first = firstInvalidField(nextErrors);
      if (first) {
        focusField(first);
      }
      toast.error("Revise los campos marcados antes de continuar.");
      return;
    }
    setCreateError(null);
    setConfirmOpen(true);
  };

  const handleCreate = async () => {
    if (!birthDate) {
      return;
    }
    setCreateError(null);
    try {
      const created = await createPatient.mutateAsync({
        primaryDocumentType: values.primaryDocumentType,
        primaryDocumentNumber: values.primaryDocumentNumber.trim(),
        firstName: finalizeName(values.firstName),
        middleName: finalizeName(values.middleName) || null,
        lastName1: finalizeName(values.lastName1),
        lastName2: finalizeName(values.lastName2) || null,
        birthDate,
        sexAtBirth: values.sexAtBirth,
        genderIdentity: values.genderIdentity || null,
        countryCode: values.countryCode || null,
        municipalityCode: values.municipalityCode || null,
        zoneCode: values.zoneCode || null,
      });

      // El teléfono, el correo y la dirección viven en `patient_contact`:
      // el modelo de paciente no tiene esas columnas.
      const addressLine = [values.address.trim(), values.neighborhood.trim()]
        .filter(Boolean)
        .join(", ");
      const channelNote = `Canal preferido: ${
        PREFERRED_CHANNELS.find((c) => c.value === values.preferredChannel)
          ?.label ?? values.preferredChannel
      }`;
      await createContact.mutateAsync({
        patientId: created.id,
        contactType: "self",
        fullName: `${finalizeName(values.firstName)} ${finalizeName(values.lastName1)}`,
        phone: `${values.phoneCountry} ${values.phone.trim()}`,
        email: values.email.trim() || null,
        address: [addressLine, channelNote].filter(Boolean).join(" · "),
        isPrimary: true,
      });

      if (finalizeName(values.guardianName)) {
        await createContact.mutateAsync({
          patientId: created.id,
          contactType: "guardian",
          fullName: finalizeName(values.guardianName),
          relationshipCode: values.guardianRelationship || null,
          phone: values.guardianPhone.trim() || null,
          email: values.guardianEmail.trim() || null,
          isPrimary: false,
        });
      }

      if (values.payerId && values.affiliateType) {
        await createCoverage.mutateAsync({
          patientId: created.id,
          payerId: values.payerId,
          affiliateType: values.affiliateType,
          coveragePlanCode: values.coveragePlanCode || null,
          policyNumber: values.policyNumber.trim() || null,
          effectiveFrom: new Date(),
        });
      }

      // La decisión de descartar un duplicado queda junto al paciente.
      for (const note of dismissNotes) {
        await createContact.mutateAsync({
          patientId: created.id,
          contactType: "duplicate_review",
          fullName: "Revisión de duplicados",
          address: note,
          isPrimary: false,
        });
      }

      queryClient.invalidateQueries({
        queryKey: orpc.patients.list.key({ type: "query" }),
      });
      toast.success("Paciente creado correctamente");
      setConfirmOpen(false);
      navigate({
        to: "/patients/$patientId",
        params: { patientId: created.id },
        search: { tab: undefined },
      });
    } catch (error) {
      // El formulario conserva todo lo diligenciado: solo se informa el error.
      setCreateError(
        error instanceof Error
          ? error.message
          : "No fue posible crear el paciente. Intente de nuevo."
      );
    }
  };

  const labelOf = (
    entries: { code: string; name: string }[] | undefined,
    code: string
  ) => entries?.find((entry) => entry.code === code)?.name ?? "";

  /** Etiqueta del catálogo canónico de documentos, que no usa `name`. */
  const documentTypeLabel =
    documentTypeOptions.find(
      (option) => option.value === values.primaryDocumentType
    )?.label ?? "";

  const municipalityLabel = useMemo(() => {
    const municipality = geography?.municipalities.find(
      (item) => item.code === values.municipalityCode
    );
    const department = geography?.departments.find(
      (item) => item.code === values.departmentCode
    );
    return [municipality?.name, department?.name].filter(Boolean).join(", ");
  }, [geography, values.municipalityCode, values.departmentCode]);

  const payerLabel =
    payers?.items.find((item) => item.id === values.payerId)?.name ?? null;

  const creating =
    createPatient.isPending ||
    createContact.isPending ||
    createCoverage.isPending;

  if (!canWrite) {
    return (
      <div className="p-6">
        <p className="rounded-lg border border-dashed px-6 py-12 text-center text-muted-foreground text-sm">
          No tiene permiso para registrar pacientes.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col">
      <header className="flex flex-wrap items-center justify-between gap-3 px-6 pt-5">
        <div className="flex items-center gap-3">
          <Link
            className={buttonVariants({ size: "sm", variant: "outline" })}
            to="/patients"
          >
            <ArrowLeft className="mr-1.5" size={15} />
            Volver a pacientes
          </Link>
        </div>
        <p className="text-muted-foreground text-xs">
          Los campos con <span className="text-red-600">*</span> son
          obligatorios
        </p>
      </header>

      <div className="px-6 pt-3 pb-2">
        <h1 className="font-semibold text-2xl tracking-tight">
          Crear paciente
        </h1>
        <p className="mt-0.5 text-muted-foreground text-sm">
          Registra la información básica del paciente.
        </p>
      </div>

      <div className="grid gap-4 px-6 pb-28 xl:grid-cols-[minmax(0,3fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-3">
          <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
            <FormSection index={1} title="Identificación">
              <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_auto]">
                <SelectField
                  error={errors.primaryDocumentType}
                  id="patient-primaryDocumentType"
                  label="Tipo de documento"
                  onChange={(value) => set("primaryDocumentType", value)}
                  options={documentTypeOptions}
                  required
                  value={values.primaryDocumentType}
                />
                <TextField
                  error={errors.primaryDocumentNumber}
                  id="patient-primaryDocumentNumber"
                  label="Número de documento"
                  onBlur={() =>
                    runDuplicateCheck(
                      values.primaryDocumentType,
                      values.primaryDocumentNumber
                    )
                  }
                  onChange={(value) =>
                    set("primaryDocumentNumber", normalizeDocumentNumber(value))
                  }
                  placeholder="1.050.000.006"
                  required
                  value={values.primaryDocumentNumber}
                />
                <div className="flex items-end">
                  <Button
                    className="w-full whitespace-nowrap"
                    onClick={() =>
                      toast.info(
                        "El autocompletado desde PDF está disponible en la ficha del paciente."
                      )
                    }
                    type="button"
                    variant="outline"
                  >
                    <Upload className="mr-1.5" size={14} />
                    Autocompletar desde PDF
                  </Button>
                </div>
              </div>

              <DuplicateAlert
                onDismissMatch={setDismissTarget}
                state={
                  verification.kind === "matches"
                    ? pendingMatches.length > 0
                      ? { kind: "matches", matches: pendingMatches }
                      : { kind: "clear" }
                    : verification
                }
              />

              <div className="mt-2 flex flex-wrap gap-4 text-xs">
                <button
                  className="flex items-center gap-1.5 text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => set("primaryDocumentType", "AS")}
                  type="button"
                >
                  <UserX size={13} />
                  Paciente sin documento
                </button>
                <button
                  className="flex items-center gap-1.5 text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => set("primaryDocumentType", "RC")}
                  type="button"
                >
                  <Baby size={13} />
                  Registrar recién nacido
                </button>
              </div>
            </FormSection>

            <FormSection index={2} title="Datos personales">
              <div className="grid gap-3 md:grid-cols-3">
                <TextField
                  error={errors.firstName}
                  id="patient-firstName"
                  label="Primer nombre"
                  onBlur={() =>
                    set("firstName", finalizeName(values.firstName))
                  }
                  onChange={(value) => set("firstName", normalizeName(value))}
                  required
                  value={values.firstName}
                />
                <TextField
                  id="patient-middleName"
                  label="Segundo nombre"
                  onBlur={() =>
                    set("middleName", finalizeName(values.middleName))
                  }
                  onChange={(value) => set("middleName", normalizeName(value))}
                  value={values.middleName}
                />
                <TextField
                  error={errors.lastName1}
                  id="patient-lastName1"
                  label="Primer apellido"
                  onBlur={() =>
                    set("lastName1", finalizeName(values.lastName1))
                  }
                  onChange={(value) => set("lastName1", normalizeName(value))}
                  required
                  value={values.lastName1}
                />
                <TextField
                  id="patient-lastName2"
                  label="Segundo apellido"
                  onBlur={() =>
                    set("lastName2", finalizeName(values.lastName2))
                  }
                  onChange={(value) => set("lastName2", normalizeName(value))}
                  value={values.lastName2}
                />
                <Field
                  htmlFor="patient-birthDate"
                  label="Fecha de nacimiento"
                  required
                >
                  <BirthDatePicker
                    error={errors.birthDate}
                    id="patient-birthDate"
                    onChange={(value) => set("birthDate", value)}
                    value={values.birthDate}
                  />
                </Field>
                <SelectField
                  error={errors.sexAtBirth}
                  id="patient-sexAtBirth"
                  label="Sexo asignado al nacer"
                  onChange={(value) => set("sexAtBirth", value)}
                  options={(sexes?.entries ?? []).map((entry) => ({
                    value: entry.code,
                    label: entry.name,
                  }))}
                  required
                  value={values.sexAtBirth}
                />
                <SelectField
                  hint="Cómo se identifica la persona. Puede diferir del sexo asignado al nacer."
                  id="patient-genderIdentity"
                  label="Identidad de género"
                  onChange={(value) => set("genderIdentity", value)}
                  options={[
                    { value: "Mujer", label: "Mujer" },
                    { value: "Hombre", label: "Hombre" },
                    { value: "No binario", label: "No binario" },
                    { value: "Otro", label: "Otro" },
                    {
                      value: "Prefiere no decirlo",
                      label: "Prefiere no decirlo",
                    },
                  ]}
                  placeholder="Opcional"
                  value={values.genderIdentity}
                />
              </div>
            </FormSection>

            <FormSection index={3} title="Contacto y residencia">
              <div className="grid gap-3 md:grid-cols-3">
                <Field
                  error={errors.phone}
                  htmlFor="patient-phone"
                  label="Teléfono móvil"
                  required
                >
                  <div className="flex gap-2">
                    <Input
                      aria-label="Indicativo del país"
                      className="w-20"
                      onChange={(event) =>
                        set("phoneCountry", event.target.value)
                      }
                      value={values.phoneCountry}
                    />
                    <Input
                      aria-describedby={
                        errors.phone ? "patient-phone-error" : undefined
                      }
                      aria-invalid={Boolean(errors.phone)}
                      className="flex-1"
                      id="patient-phone"
                      inputMode="tel"
                      onChange={(event) => set("phone", event.target.value)}
                      placeholder="987 654 321"
                      value={values.phone}
                    />
                  </div>
                </Field>
                <TextField
                  error={errors.email}
                  id="patient-email"
                  inputMode="email"
                  label="Correo electrónico"
                  onChange={(value) => set("email", value)}
                  placeholder="Opcional"
                  type="email"
                  value={values.email}
                />
                <SelectField
                  hint="Se usará para comunicaciones relacionadas con la atención, no comerciales."
                  id="patient-preferredChannel"
                  label="Canal preferido"
                  onChange={(value) => set("preferredChannel", value)}
                  options={PREFERRED_CHANNELS.map((channel) => ({
                    value: channel.value,
                    label: channel.label,
                  }))}
                  value={values.preferredChannel}
                />

                <SelectField
                  error={errors.countryCode}
                  id="patient-countryCode"
                  label="País"
                  onChange={(value) => {
                    // Cambiar de país invalida departamento y municipio.
                    setValues((prev) => ({
                      ...prev,
                      countryCode: value,
                      departmentCode: "",
                      municipalityCode: "",
                    }));
                  }}
                  options={(countries?.entries ?? []).map((entry) => ({
                    value: entry.code,
                    label: entry.name,
                  }))}
                  required
                  value={values.countryCode}
                />
                <SelectField
                  disabled={values.countryCode !== LOCAL_COUNTRY_CODE}
                  error={errors.departmentCode}
                  id="patient-departmentCode"
                  label="Departamento"
                  onChange={(value) => {
                    // Cambiar de departamento invalida el municipio anterior.
                    setValues((prev) => ({
                      ...prev,
                      departmentCode: value,
                      municipalityCode: "",
                    }));
                  }}
                  options={(geography?.departments ?? []).map((item) => ({
                    value: item.code,
                    label: item.name,
                  }))}
                  required={values.countryCode === LOCAL_COUNTRY_CODE}
                  value={values.departmentCode}
                />
                {/*
                  «Distrito» es el tercer nivel del UBIGEO peruano; se llamaba
                  «Municipio», que es la division colombiana. No es obligatorio
                  mientras el catalogo no traiga provincias ni distritos
                  (GAP-GEO-001): exigir un campo sin una sola opcion impedia
                  registrar pacientes.
                */}
                <Field
                  error={errors.municipalityCode}
                  htmlFor="patient-municipalityCode"
                  label="Distrito"
                >
                  <SearchSelect
                    disabled={!values.departmentCode}
                    emptyMessage={
                      values.departmentCode
                        ? "El catálogo de distritos aún no está cargado"
                        : "Seleccione primero el departamento"
                    }
                    id="patient-municipalityCode"
                    loading={geographyLoading}
                    onChange={(value) => set("municipalityCode", value)}
                    onSearchChange={setMunicipalitySearch}
                    options={(geography?.municipalities ?? [])
                      .filter((item) =>
                        municipalitySearch
                          ? item.name
                              .toLowerCase()
                              .includes(municipalitySearch.toLowerCase())
                          : true
                      )
                      .slice(0, 50)
                      .map((item) => ({ value: item.code, label: item.name }))}
                    placeholder="Buscar distrito..."
                    search={municipalitySearch}
                    value={values.municipalityCode}
                  />
                </Field>

                <SelectField
                  error={errors.zoneCode}
                  id="patient-zoneCode"
                  label="Zona"
                  onChange={(value) => set("zoneCode", value)}
                  options={(zones?.entries ?? []).map((entry) => ({
                    value: entry.code,
                    label: entry.name,
                  }))}
                  required
                  value={values.zoneCode}
                />
                <TextField
                  className="md:col-span-1"
                  error={errors.address}
                  id="patient-address"
                  label="Dirección"
                  maxLength={120}
                  onChange={(value) => set("address", value)}
                  placeholder="Av. Los Álamos 245, Surco"
                  required
                  value={values.address}
                />
                <TextField
                  id="patient-neighborhood"
                  label="Barrio"
                  onChange={(value) => set("neighborhood", value)}
                  placeholder="Opcional"
                  value={values.neighborhood}
                />
              </div>
            </FormSection>
          </div>

          <div className="flex flex-col gap-2 lg:flex-row">
            <FormAccordion
              badge={
                values.payerId ? (
                  <StatusPill tone="ok">Registrado</StatusPill>
                ) : (
                  <StatusPill tone="pending">Pendiente</StatusPill>
                )
              }
              description="Opcional según configuración"
              icon={ShieldCheck}
              title="Aseguramiento"
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <Field htmlFor="patient-payerId" label="Asegurador">
                  <SearchSelect
                    emptyMessage="No hay aseguradores"
                    id="patient-payerId"
                    onChange={(value) => set("payerId", value)}
                    onSearchChange={setPayerSearch}
                    options={(payers?.items ?? []).map((item) => ({
                      value: item.id,
                      label: item.name,
                      description: item.code,
                    }))}
                    placeholder="Buscar asegurador..."
                    search={payerSearch}
                    value={values.payerId}
                  />
                </Field>
                <SelectField
                  id="patient-affiliateType"
                  label="Financiamiento"
                  onChange={(value) => set("affiliateType", value)}
                  options={(affiliateTypes?.entries ?? []).map((entry) => ({
                    value: entry.code,
                    label: entry.name,
                  }))}
                  value={values.affiliateType}
                />
                <TextField
                  id="patient-policyNumber"
                  label="Número de afiliación"
                  onChange={(value) => set("policyNumber", value)}
                  value={values.policyNumber}
                />
                <TextField
                  id="patient-coveragePlanCode"
                  label="Plan"
                  onChange={(value) => set("coveragePlanCode", value)}
                  value={values.coveragePlanCode}
                />
              </div>
            </FormAccordion>

            <FormAccordion
              badge={
                minor ? <StatusPill tone="pending">Requerido</StatusPill> : null
              }
              description={
                minor
                  ? "Obligatorio: el paciente es menor de edad"
                  : "Requerido para menores o dependientes"
              }
              icon={UserRound}
              title="Responsable o acompañante"
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <TextField
                  error={errors.guardianName}
                  id="patient-guardianName"
                  label="Nombre completo"
                  onChange={(value) =>
                    set("guardianName", normalizeName(value))
                  }
                  required={minor}
                  value={values.guardianName}
                />
                <TextField
                  error={errors.guardianRelationship}
                  id="patient-guardianRelationship"
                  label="Parentesco"
                  onChange={(value) => set("guardianRelationship", value)}
                  placeholder="Madre, padre, tutor…"
                  required={minor}
                  value={values.guardianRelationship}
                />
                <TextField
                  error={errors.guardianPhone}
                  id="patient-guardianPhone"
                  inputMode="tel"
                  label="Teléfono"
                  onChange={(value) => set("guardianPhone", value)}
                  required={minor}
                  value={values.guardianPhone}
                />
                <TextField
                  id="patient-guardianEmail"
                  inputMode="email"
                  label="Correo"
                  onChange={(value) => set("guardianEmail", value)}
                  placeholder="Opcional"
                  type="email"
                  value={values.guardianEmail}
                />
              </div>
            </FormAccordion>

            <FormAccordion
              description="Nacionalidad, etnia y condición especial"
              icon={Info}
              title="Información adicional"
            >
              <p className="text-muted-foreground text-xs">
                El modelo de paciente actual no almacena nacionalidad, etnia,
                ocupación ni estado civil. Cuando esas columnas existan se
                registrarán aquí. La condición de fallecido se registra desde la
                ficha, con permiso y justificación.
              </p>
            </FormAccordion>
          </div>
        </div>

        <div className="min-w-0">
          <div className="xl:sticky xl:top-4">
            <PatientLivePreview
              documentTypeLabel={documentTypeLabel}
              genderLabel={values.genderIdentity}
              municipalityLabel={municipalityLabel}
              onAddInsurance={() =>
                document
                  .getElementById("patient-payerId")
                  ?.scrollIntoView({ behavior: "smooth", block: "center" })
              }
              payerLabel={payerLabel}
              sexLabel={labelOf(sexes?.entries, values.sexAtBirth)}
              values={values}
            />
          </div>
        </div>
      </div>

      {/* Barra de acciones fija: solo Cancelar y Revisar. */}
      <div className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-between gap-3 border-t bg-card/95 px-6 py-3 shadow-lg backdrop-blur lg:left-[var(--sidebar-width,0px)]">
        <Link className={buttonVariants({ variant: "outline" })} to="/patients">
          Cancelar
        </Link>
        <div className="flex items-center gap-3">
          {hasExactMatch && (
            <p className="hidden text-red-600 text-xs sm:block">
              Resuelva la coincidencia de documento para continuar.
            </p>
          )}
          <Button
            className={cn("min-h-11 px-6")}
            disabled={hasExactMatch || creating}
            onClick={handleReview}
            type="button"
          >
            Revisar y crear paciente
          </Button>
        </div>
      </div>

      {dismissTarget && (
        <DismissMatchDialog
          match={dismissTarget}
          onCancel={() => setDismissTarget(null)}
          onConfirm={(justification) => {
            setDismissedIds((prev) => new Set(prev).add(dismissTarget.id));
            setDismissNotes((prev) => [
              ...prev,
              `Se descartó la coincidencia con ${dismissTarget.fullName} (${dismissTarget.primaryDocumentType} ${dismissTarget.primaryDocumentNumber}): ${justification}`,
            ]);
            setDismissTarget(null);
          }}
        />
      )}

      {confirmOpen && (
        <PatientCreateConfirmation
          documentTypeLabel={documentTypeLabel}
          error={createError}
          municipalityLabel={municipalityLabel}
          onCancel={() => setConfirmOpen(false)}
          onConfirm={handleCreate}
          payerLabel={payerLabel}
          pending={creating}
          values={values}
        />
      )}
    </div>
  );
}
