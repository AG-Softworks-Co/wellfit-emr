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
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  createFileRoute,
  Link,
  useNavigate,
  useSearch,
} from "@tanstack/react-router";
import {
  AlertTriangle,
  Eye,
  FilterX,
  Pill,
  Plus,
  Search,
  Syringe,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";

import { DataTable } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import { useMyAccess } from "@/hooks/use-my-access";
import { type ClinicalCheck, clinicalConflictOf } from "@/lib/orpc-errors";
import { PERMISSIONS } from "@/lib/permissions";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import {
  orpc,
  queryClient,
  withSuppressedAccessDeniedToast,
} from "@/utils/orpc";

const searchSchema = z.object({
  encounterId: z.string().optional(),
  patientId: z.string().optional(),
});

export const Route = createFileRoute("/_authenticated/medication-orders/")({
  beforeLoad: routeAccessBeforeLoad("/medication-orders"),
  component: MedicationOrdersListPage,
  validateSearch: searchSchema,
});

const medicationOrderSchema = z.object({
  patientId: z.string().min(1, "Requerido"),
  encounterId: z.string().min(1, "Requerido"),
  prescriberId: z.string().min(1, "Requerido"),
  diagnosisId: z.string().nullable(),
  genericName: z.string().min(1, "Requerido"),
  concentration: z.string().min(1, "Requerido"),
  dosageForm: z.string().min(1, "Requerido"),
  dose: z.string().min(1, "Requerido"),
  doseUnit: z.string(),
  /*
    Posologia estructurada. Opcional a proposito: hay pautas que no se dejan
    medir asi —una nebulizacion, una crema— y exigirla bloquearia recetas
    legitimas. Sin ella la dosis maxima no se comprueba, y eso se dice.
  */
  doseAmount: z.string(),
  doseAmountUnit: z.string(),
  dosesPerDay: z.string(),
  routeCode: z.string().min(1, "Requerido"),
  frequencyText: z.string().min(1, "Requerido"),
  durationText: z.string().min(1, "Requerido"),
  quantityTotal: z.string().min(1, "Requerido"),
  indications: z.string(),
  signedAt: z.string().min(1, "Requerido"),
  atcCode: z.string().nullable(),
});

function CreateMedicationOrderForm({
  onCancel,
  defaultPatientId,
  defaultEncounterId,
}: {
  onCancel: () => void;
  defaultPatientId?: string;
  defaultEncounterId?: string;
}) {
  const [patientSearch, setPatientSearch] = useState("");
  const [encounterSearch, setEncounterSearch] = useState("");
  const [prescriberSearch, setPrescriberSearch] = useState("");
  const [cumSearch, setCumSearch] = useState("");
  const [selectedCumCode, setSelectedCumCode] = useState("");
  const [ffmSearch, setFfmSearch] = useState("");
  const [ummSearch, setUmmSearch] = useState("");

  const { data: patientsData, isLoading: patientsLoading } = useQuery(
    orpc.patients.list.queryOptions({
      input: {
        limit: 20,
        offset: 0,
        search: patientSearch || undefined,
      },
    })
  );

  const { data: encountersData, isLoading: encountersLoading } = useQuery(
    orpc.encounters.list.queryOptions({
      input: {
        limit: 20,
        offset: 0,
        search: encounterSearch || undefined,
      },
    })
  );

  const { data: practitionersData, isLoading: practitionersLoading } = useQuery(
    orpc.facilities.listPractitioners.queryOptions({
      input: {
        limit: 20,
        offset: 0,
        search: prescriberSearch || undefined,
      },
    })
  );

  const { data: cumData, isLoading: cumLoading } = useQuery(
    orpc.peruReference.listEntries.queryOptions({
      input: {
        catalogCode: "ATC",
        limit: 20,
        search: cumSearch || undefined,
      },
    })
  );

  const { data: selectedCumData } = useQuery({
    ...orpc.peruReference.getEntry.queryOptions({
      input: { catalogCode: "ATC", code: selectedCumCode },
    }),
    enabled: !!selectedCumCode,
  });

  /*
    Forma farmaceutica y unidad de dosis salen del vocabulario propio. `FFM`
    traia codigos del NCI Thesaurus servidos por un feed colombiano y `UMM`
    274 unidades, la mayoria irrelevantes para una receta ambulatoria: buscar
    «mg» entre 274 filas es peor que elegir entre diez.
  */
  const { data: vocabularies } = useQuery(
    orpc.masterData.listClinicalVocabularies.queryOptions({ input: {} })
  );
  const ffmLoading = false;
  const ummLoading = false;
  const ffmData = {
    entries: (vocabularies?.pharmaceuticalForms ?? [])
      .filter((entry) =>
        ffmSearch
          ? entry.displayName.toLowerCase().includes(ffmSearch.toLowerCase())
          : true
      )
      .map((entry) => ({ code: entry.code, name: entry.displayName })),
  };
  const ummData = {
    entries: (vocabularies?.doseUnits ?? [])
      .filter((entry) =>
        ummSearch
          ? entry.displayName.toLowerCase().includes(ummSearch.toLowerCase())
          : true
      )
      .map((entry) => ({ code: entry.code, name: entry.displayName })),
  };

  /**
   * El aviso clínico no se da por toast.
   *
   * Un toast se va solo a los pocos segundos y no impide nada: sería «mostrar»
   * otra vez, que es justo lo que fallaba. El rechazo del servidor abre aquí un
   * panel que se queda, y que solo se cierra escribiendo la justificación o
   * cambiando de medicamento.
   */
  const [conflict, setConflict] = useState<{
    check: ClinicalCheck;
    message: string;
  } | null>(null);
  const [overrideReason, setOverrideReason] = useState("");

  const create = useMutation({
    ...orpc.medicationOrders.create.mutationOptions(),
    onSuccess: () => {
      toast.success("Prescripción creada");
      setConflict(null);
      setOverrideReason("");
      queryClient.invalidateQueries({
        queryKey: orpc.medicationOrders.list.key({ type: "query" }),
      });
      onCancel();
    },
    onError: (error: Error) => {
      const check = clinicalConflictOf(error);
      if (check) {
        setConflict({ check, message: error.message });
        return;
      }
      toast.error(error.message || "Error al crear prescripción");
    },
  });

  const { data: defaultPatientData } = useQuery({
    ...orpc.patients.get.queryOptions({
      input: { id: defaultPatientId ?? "" },
    }),
    enabled: !!defaultPatientId,
  });

  const { data: defaultEncounterData } = useQuery({
    ...orpc.encounters.get.queryOptions({
      input: { id: defaultEncounterId ?? "" },
    }),
    enabled: !!defaultEncounterId,
  });

  const form = useForm({
    defaultValues: {
      patientId: defaultPatientId ?? "",
      encounterId: defaultEncounterId ?? "",
      prescriberId: "",
      diagnosisId: null as string | null,
      genericName: "",
      concentration: "",
      dosageForm: "",
      dose: "",
      doseUnit: "",
      doseAmount: "",
      doseAmountUnit: "mg",
      dosesPerDay: "",
      routeCode: "",
      frequencyText: "",
      durationText: "",
      quantityTotal: "",
      indications: "",
      signedAt: new Date().toISOString().slice(0, 16),
      atcCode: null as string | null,
    },
    onSubmit: async ({ value }) => {
      await create.mutateAsync({
        patientId: value.patientId,
        encounterId: value.encounterId,
        prescriberId: value.prescriberId,
        diagnosisId: value.diagnosisId,
        genericName: value.genericName,
        concentration: value.concentration,
        dosageForm: value.dosageForm,
        dose: value.dose,
        doseUnit: value.doseUnit || null,
        doseAmount: value.doseAmount ? Number(value.doseAmount) : null,
        doseAmountUnit: value.doseAmountUnit || null,
        dosesPerDay: value.dosesPerDay ? Number(value.dosesPerDay) : null,
        routeCode: value.routeCode,
        frequencyText: value.frequencyText,
        durationText: value.durationText,
        quantityTotal: value.quantityTotal,
        indications: value.indications || null,
        status: "active",
        signedAt: new Date(value.signedAt),
        // El motivo escrito va al campo de la comprobación que lo pidió: si se
        // enviara a las dos, una justificación de alergia acabaría archivada
        // como si autorizara también una interacción que nadie miró.
        allergyOverrideReason:
          conflict?.check === "allergy" ? overrideReason.trim() || null : null,
        interactionOverrideReason:
          conflict?.check === "interaction"
            ? overrideReason.trim() || null
            : null,
        maxDoseOverrideReason:
          conflict?.check === "maxDose" ? overrideReason.trim() || null : null,
        atcCode: value.atcCode,
        validUntil: null,
      });
    },
    validators: {
      onSubmit: medicationOrderSchema,
    },
  });

  /*
    Elegir el principio activo rellena el nombre y el ATC, y **ya no rellena la
    concentracion ni la via**.

    Antes se elegia una presentacion comercial del catalogo colombiano y de ahi
    salian «400 mg» y «ORAL» ya escritos. Eso era comodo y era falso: la
    concentracion y la via son de la presentacion concreta, no del principio
    activo, y darlas por sabidas ponia en la receta una dosis que nadie habia
    decidido. Se prescribe por DCI —como manda la norma peruana— y esos dos
    campos los escribe quien receta.
  */
  useEffect(() => {
    if (selectedCumData) {
      form.setFieldValue("genericName", selectedCumData.name);
      form.setFieldValue("atcCode", selectedCumData.code);
      // Cambiar de medicamento invalida el aviso y la justificación escrita
      // para el anterior: si se arrastrara, quedaría en la historia un motivo
      // que habla de otro fármaco.
      setConflict(null);
      setOverrideReason("");
    }
  }, [selectedCumData, form]);

  const [selectedEncounterId, setSelectedEncounterId] = useState(
    defaultEncounterId ?? ""
  );

  const { data: diagnosesData } = useQuery({
    ...orpc.clinicalRecords.listDiagnoses.queryOptions({
      input: { encounterId: selectedEncounterId },
    }),
    enabled: !!selectedEncounterId,
  });

  return (
    <Card className="mx-6">
      <CardHeader>
        <CardTitle>Nueva prescripción</CardTitle>
      </CardHeader>
      <CardContent>
        <form
          className="grid grid-cols-1 gap-3 md:grid-cols-3"
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            form.handleSubmit();
          }}
        >
          <form.Field name="patientId">
            {(field) => (
              <div className="space-y-1">
                <Label htmlFor={field.name}>Paciente *</Label>
                <SearchSelect
                  emptyMessage="Escribe para buscar pacientes"
                  loading={patientsLoading}
                  onChange={(v) => field.handleChange(v)}
                  onSearchChange={setPatientSearch}
                  options={[
                    ...(defaultPatientData && defaultPatientId
                      ? [
                          {
                            value: defaultPatientData.id,
                            label: `${defaultPatientData.firstName} ${defaultPatientData.lastName1}`,
                            description: `${defaultPatientData.primaryDocumentType} ${defaultPatientData.primaryDocumentNumber}`,
                          },
                        ]
                      : []),
                    ...(patientsData?.patients ?? [])
                      .filter((p) => p.id !== defaultPatientId)
                      .map((p) => ({
                        value: p.id,
                        label: `${p.firstName} ${p.lastName1}`,
                        description: `${p.primaryDocumentType} ${p.primaryDocumentNumber}`,
                      })),
                  ]}
                  placeholder="Buscar paciente..."
                  required
                  search={patientSearch}
                  value={field.state.value}
                />
                {field.state.meta.errors.map((error) => (
                  <p
                    className="text-destructive text-xs"
                    key={errorText(error)}
                  >
                    {errorText(error)}
                  </p>
                ))}
              </div>
            )}
          </form.Field>

          <form.Field name="encounterId">
            {(field) => (
              <div className="space-y-1">
                <Label htmlFor={field.name}>Atención *</Label>
                <SearchSelect
                  emptyMessage="Escribe para buscar atenciones"
                  loading={encountersLoading}
                  onChange={(v) => {
                    field.handleChange(v);
                    setSelectedEncounterId(v);
                  }}
                  onSearchChange={setEncounterSearch}
                  options={[
                    ...(defaultEncounterData && defaultEncounterId
                      ? [
                          {
                            value: defaultEncounterData.id,
                            label:
                              defaultEncounterData.reasonForVisit ||
                              "Sin motivo",
                            description: new Date(
                              defaultEncounterData.startedAt
                            ).toLocaleDateString("es-PE"),
                          },
                        ]
                      : []),
                    ...(encountersData?.encounters ?? [])
                      .filter((e) => e.id !== defaultEncounterId)
                      .map((e) => ({
                        value: e.id,
                        label: e.reasonForVisit || "Sin motivo",
                        description: new Date(e.startedAt).toLocaleDateString(
                          "es-PE"
                        ),
                      })),
                  ]}
                  placeholder="Buscar atención..."
                  required
                  search={encounterSearch}
                  value={field.state.value}
                />
                {field.state.meta.errors.map((error) => (
                  <p
                    className="text-destructive text-xs"
                    key={errorText(error)}
                  >
                    {errorText(error)}
                  </p>
                ))}
              </div>
            )}
          </form.Field>

          <form.Field name="prescriberId">
            {(field) => (
              <div className="space-y-1">
                <Label htmlFor={field.name}>Prescriptor *</Label>
                <SearchSelect
                  emptyMessage="Escribe para buscar profesionales"
                  loading={practitionersLoading}
                  onChange={(v) => field.handleChange(v)}
                  onSearchChange={setPrescriberSearch}
                  options={
                    practitionersData?.practitioners.map((p) => ({
                      value: p.id,
                      label: p.fullName,
                      description: p.documentNumber,
                    })) ?? []
                  }
                  placeholder="Buscar profesional..."
                  required
                  search={prescriberSearch}
                  value={field.state.value}
                />
                {field.state.meta.errors.map((error) => (
                  <p
                    className="text-destructive text-xs"
                    key={errorText(error)}
                  >
                    {errorText(error)}
                  </p>
                ))}
              </div>
            )}
          </form.Field>

          <form.Field name="diagnosisId">
            {(field) => (
              <div className="space-y-1">
                <Label htmlFor={field.name}>Diagnóstico *</Label>
                <Select
                  onValueChange={(v) =>
                    field.handleChange(
                      (v as string) === "__none__" ? null : (v as string)
                    )
                  }
                  value={field.state.value ?? "__none__"}
                >
                  <SelectTrigger id={field.name}>
                    <SelectValue placeholder="Seleccionar diagnóstico..." />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">Sin diagnóstico</SelectItem>
                    {diagnosesData?.map((d) => (
                      <SelectItem key={d.id} value={d.id}>
                        {d.description} ({d.code})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {field.state.meta.errors.map((error) => (
                  <p
                    className="text-destructive text-xs"
                    key={errorText(error)}
                  >
                    {errorText(error)}
                  </p>
                ))}
              </div>
            )}
          </form.Field>

          <div className="space-y-1 md:col-span-3">
            <Label>Medicamento (CUM)</Label>
            <SearchSelect
              clearable
              emptyMessage="Escribe para buscar en catálogo CUMs"
              loading={cumLoading}
              onChange={(v) => {
                setSelectedCumCode(v);
              }}
              onSearchChange={setCumSearch}
              options={
                cumData?.entries.map((e) => ({
                  value: e.code,
                  label: e.name,
                  description: e.code,
                })) ?? []
              }
              placeholder="Buscar medicamento por nombre o CUM..."
              search={cumSearch}
              value={selectedCumCode}
            />
          </div>

          <form.Field name="genericName">
            {(field) => (
              <div className="space-y-1 md:col-span-2">
                <Label htmlFor={field.name}>Nombre genérico (DCI) *</Label>
                <Input
                  autoFocus
                  id={field.name}
                  name={field.name}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                  required
                  value={field.state.value}
                />
                {field.state.meta.errors.map((error) => (
                  <p
                    className="text-destructive text-xs"
                    key={errorText(error)}
                  >
                    {errorText(error)}
                  </p>
                ))}
              </div>
            )}
          </form.Field>

          <form.Field name="concentration">
            {(field) => (
              <div className="space-y-1">
                <Label htmlFor={field.name}>Concentración *</Label>
                <Input
                  id={field.name}
                  name={field.name}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                  placeholder="Ej: 500 mg"
                  required
                  value={field.state.value}
                />
                {field.state.meta.errors.map((error) => (
                  <p
                    className="text-destructive text-xs"
                    key={errorText(error)}
                  >
                    {errorText(error)}
                  </p>
                ))}
              </div>
            )}
          </form.Field>

          <form.Field name="dosageForm">
            {(field) => (
              <div className="space-y-1">
                <Label htmlFor={field.name}>Forma farmacéutica *</Label>
                <SearchSelect
                  emptyMessage="Escribe para buscar en FFM"
                  loading={ffmLoading}
                  onChange={(v) => field.handleChange(v)}
                  onSearchChange={setFfmSearch}
                  options={
                    ffmData?.entries.map((e) => ({
                      value: e.name,
                      label: e.name,
                      description: e.code,
                    })) ?? []
                  }
                  placeholder="Buscar forma farmacéutica..."
                  required
                  search={ffmSearch}
                  value={field.state.value}
                />
                {field.state.meta.errors.map((error) => (
                  <p
                    className="text-destructive text-xs"
                    key={errorText(error)}
                  >
                    {errorText(error)}
                  </p>
                ))}
              </div>
            )}
          </form.Field>

          <form.Field name="dose">
            {(field) => (
              <div className="space-y-1">
                <Label htmlFor={field.name}>Dosis *</Label>
                <Input
                  id={field.name}
                  name={field.name}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                  required
                  value={field.state.value}
                />
                {field.state.meta.errors.map((error) => (
                  <p
                    className="text-destructive text-xs"
                    key={errorText(error)}
                  >
                    {errorText(error)}
                  </p>
                ))}
              </div>
            )}
          </form.Field>

          <form.Field name="doseUnit">
            {(field) => (
              <div className="space-y-1">
                <Label htmlFor={field.name}>Unidad dosis</Label>
                <SearchSelect
                  emptyMessage="Escribe para buscar en UMM"
                  loading={ummLoading}
                  onChange={(v) => field.handleChange(v)}
                  onSearchChange={setUmmSearch}
                  options={
                    ummData?.entries.map((e) => ({
                      value: e.name,
                      label: e.name,
                      description: e.code,
                    })) ?? []
                  }
                  placeholder="Buscar unidad..."
                  search={ummSearch}
                  value={field.state.value}
                />
              </div>
            )}
          </form.Field>

          {/*
            Los tres campos que hacen comprobable la dosis maxima. Van juntos y
            con una explicacion, porque pedir «cantidad por toma» junto a un
            campo «dosis» que ya existe se lee como una duplicidad si no se dice
            para que sirve cada uno: «1 tableta» no permite sumar, «500 mg» si.
          */}
          <div className="space-y-1 md:col-span-2">
            <Label>Posología para la comprobación de dosis</Label>
            <div className="flex flex-wrap items-end gap-2">
              <form.Field name="doseAmount">
                {(field) => (
                  <div className="space-y-1">
                    <Label
                      className="text-[11px] text-muted-foreground"
                      htmlFor={field.name}
                    >
                      Cantidad por toma
                    </Label>
                    <Input
                      className="w-32"
                      id={field.name}
                      inputMode="decimal"
                      name={field.name}
                      onBlur={field.handleBlur}
                      onChange={(e) => field.handleChange(e.target.value)}
                      placeholder="500"
                      value={field.state.value}
                    />
                  </div>
                )}
              </form.Field>

              <form.Field name="doseAmountUnit">
                {(field) => (
                  <div className="space-y-1">
                    <Label
                      className="text-[11px] text-muted-foreground"
                      htmlFor={field.name}
                    >
                      Unidad
                    </Label>
                    <Select
                      onValueChange={(v) => field.handleChange(v as string)}
                      value={field.state.value}
                    >
                      <SelectTrigger className="h-9 w-28" id={field.name}>
                        <SelectValue />
                      </SelectTrigger>
                      {/*
                        Las unidades salen del catálogo, no de una lista escrita
                        aquí. Había cinco a mano —mg, g, mcg, UI, mL— mientras
                        el vocabulario declara diez: las otras cinco existían en
                        el servidor y no había forma de elegirlas. Añadir una al
                        YAML la pone aquí sin tocar este fichero.
                      */}
                      <SelectContent>
                        {ummData.entries.map((entry) => (
                          <SelectItem key={entry.code} value={entry.code}>
                            {entry.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </form.Field>

              <form.Field name="dosesPerDay">
                {(field) => (
                  <div className="space-y-1">
                    <Label
                      className="text-[11px] text-muted-foreground"
                      htmlFor={field.name}
                    >
                      Tomas al día
                    </Label>
                    <Input
                      className="w-28"
                      id={field.name}
                      inputMode="numeric"
                      name={field.name}
                      onBlur={field.handleBlur}
                      onChange={(e) => field.handleChange(e.target.value)}
                      placeholder="3"
                      value={field.state.value}
                    />
                  </div>
                )}
              </form.Field>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Cantidad de principio activo, no de comprimidos. Sin estos datos
              la prescripción se guarda igual, pero la dosis máxima queda{" "}
              <strong>sin comprobar</strong>, que no es lo mismo que correcta.
            </p>
          </div>

          <form.Field name="routeCode">
            {(field) => (
              <div className="space-y-1">
                <Label htmlFor={field.name}>Vía *</Label>
                <Input
                  id={field.name}
                  name={field.name}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                  placeholder="Ej: oral"
                  required
                  value={field.state.value}
                />
                {field.state.meta.errors.map((error) => (
                  <p
                    className="text-destructive text-xs"
                    key={errorText(error)}
                  >
                    {errorText(error)}
                  </p>
                ))}
              </div>
            )}
          </form.Field>

          <form.Field name="frequencyText">
            {(field) => (
              <div className="space-y-1">
                <Label htmlFor={field.name}>Frecuencia *</Label>
                <Input
                  id={field.name}
                  name={field.name}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                  placeholder="Ej: cada 8 horas"
                  required
                  value={field.state.value}
                />
                {field.state.meta.errors.map((error) => (
                  <p
                    className="text-destructive text-xs"
                    key={errorText(error)}
                  >
                    {errorText(error)}
                  </p>
                ))}
              </div>
            )}
          </form.Field>

          <form.Field name="durationText">
            {(field) => (
              <div className="space-y-1">
                <Label htmlFor={field.name}>Duración *</Label>
                <Input
                  id={field.name}
                  name={field.name}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                  placeholder="Ej: 7 días"
                  required
                  value={field.state.value}
                />
                {field.state.meta.errors.map((error) => (
                  <p
                    className="text-destructive text-xs"
                    key={errorText(error)}
                  >
                    {errorText(error)}
                  </p>
                ))}
              </div>
            )}
          </form.Field>

          <form.Field name="quantityTotal">
            {(field) => (
              <div className="space-y-1">
                <Label htmlFor={field.name}>Cantidad total *</Label>
                <Input
                  id={field.name}
                  name={field.name}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                  required
                  value={field.state.value}
                />
                {field.state.meta.errors.map((error) => (
                  <p
                    className="text-destructive text-xs"
                    key={errorText(error)}
                  >
                    {errorText(error)}
                  </p>
                ))}
              </div>
            )}
          </form.Field>

          <form.Field name="indications">
            {(field) => (
              <div className="space-y-1 md:col-span-2">
                <Label htmlFor={field.name}>Indicaciones</Label>
                <Input
                  id={field.name}
                  name={field.name}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                  value={field.state.value}
                />
              </div>
            )}
          </form.Field>

          <form.Field name="signedAt">
            {(field) => (
              <div className="space-y-1">
                <Label htmlFor={field.name}>Fecha firma *</Label>
                <Input
                  id={field.name}
                  name={field.name}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                  required
                  type="datetime-local"
                  value={field.state.value}
                />
                {field.state.meta.errors.map((error) => (
                  <p
                    className="text-destructive text-xs"
                    key={errorText(error)}
                  >
                    {errorText(error)}
                  </p>
                ))}
              </div>
            )}
          </form.Field>

          {conflict ? (
            <div className="space-y-2 border border-destructive bg-destructive/5 p-4 md:col-span-3">
              <p className="flex items-center gap-2 font-semibold text-destructive text-sm">
                <AlertTriangle size={14} />
                {conflictHeading(conflict.check)}
              </p>
              <p className="text-sm">{conflict.message}</p>
              <div className="space-y-1">
                <Label htmlFor="clinical-override-reason">
                  Justificación clínica *
                </Label>
                <Input
                  className="text-xs"
                  id="clinical-override-reason"
                  onChange={(e) => setOverrideReason(e.target.value)}
                  placeholder={conflictPlaceholder(conflict.check)}
                  value={overrideReason}
                />
                <p className="text-muted-foreground text-xs">
                  Queda en la historia y en la auditoría con su nombre, la hora,
                  el medicamento y {conflictNoun(conflict.check)}.
                </p>
              </div>
            </div>
          ) : null}

          <div className="flex items-end gap-2 md:col-span-3">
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
                  disabled={!canSubmit || isSubmitting}
                  size="sm"
                  type="submit"
                  variant={conflict ? "destructive" : "default"}
                >
                  {submitLabel(isSubmitting, conflict?.check ?? null)}
                </Button>
              )}
            </form.Subscribe>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

/**
 * Texto de un error de validación.
 *
 * `String(error)` sobre el objeto que devuelve el validador imprime
 * «[object Object]». El formulario se negaba a guardar —correctamente, faltaba
 * la forma farmacéutica— y lo único que decía era eso: quien prescribe veía un
 * botón que no respondía y ningún motivo. El error tiene el mensaje dentro;
 * solo había que sacarlo.
 */
function errorText(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) {
    return String((error as { message: unknown }).message);
  }
  return String(error);
}

/**
 * El boton dice lo que va a pasar.
 *
 * Con el aviso en pantalla, «Guardar prescripcion» seria el mismo texto para
 * dos actos distintos: uno rutinario y otro que hay que sostener despues.
 */
function submitLabel(
  isSubmitting: boolean,
  conflict: ClinicalCheck | null
): string {
  if (isSubmitting) {
    return "Guardando...";
  }
  if (conflict === "allergy") {
    return "Prescribir pese a la alergia";
  }
  if (conflict === "interaction") {
    return "Prescribir pese a la interacción";
  }
  if (conflict === "maxDose") {
    return "Prescribir por encima del techo";
  }
  return "Guardar prescripción";
}

const CONFLICT_COPY: Record<
  ClinicalCheck,
  { heading: string; noun: string; placeholder: string }
> = {
  allergy: {
    heading: "Alergia documentada",
    noun: "la alergia detectada",
    placeholder: "Por qué se mantiene la prescripción pese a la alergia",
  },
  interaction: {
    heading: "Interacción con la medicación activa",
    noun: "la interacción detectada",
    placeholder: "Por qué se mantiene la prescripción pese a la interacción",
  },
  maxDose: {
    heading: "Por encima de la dosis diaria máxima",
    noun: "el exceso sobre el techo diario",
    placeholder: "Por qué se prescribe por encima del techo diario",
  },
};

function conflictHeading(check: ClinicalCheck): string {
  return CONFLICT_COPY[check].heading;
}

function conflictPlaceholder(check: ClinicalCheck): string {
  return CONFLICT_COPY[check].placeholder;
}

function conflictNoun(check: ClinicalCheck): string {
  return CONFLICT_COPY[check].noun;
}

function MedicationOrderRowActions({
  row,
}: {
  row: {
    id: string;
  };
}) {
  const [showModal, setShowModal] = useState(false);
  return (
    <>
      <Button
        aria-label="Registrar administración"
        onClick={() => setShowModal(true)}
        size="icon-xs"
        variant="ghost"
      >
        <Syringe size={14} />
      </Button>
      {showModal && (
        <MedicationAdministrationModal
          medicationOrderId={row.id}
          onClose={() => setShowModal(false)}
        />
      )}
    </>
  );
}

/* ─── Medication Administration Modal ─── */

function MedicationAdministrationModal({
  medicationOrderId,
  onClose,
}: {
  medicationOrderId: string;
  onClose: () => void;
}) {
  useEffect(() => {
    function handleEscape(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onClose();
      }
    }
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [onClose]);

  const [practitionerSearch, setPractitionerSearch] = useState("");

  const { data: practitionersData, isLoading: practitionersLoading } = useQuery(
    orpc.facilities.listPractitioners.queryOptions({
      input: {
        limit: 20,
        offset: 0,
        search: practitionerSearch || undefined,
      },
    })
  );

  const { data: administrationsData, isLoading: administrationsLoading } =
    useQuery(
      orpc.medicationOrders.listAdministrations.queryOptions({
        input: {
          medicationOrderId,
          limit: 25,
          offset: 0,
          sortDirection: "desc",
        },
      })
    );

  const createAdministration = useMutation({
    ...orpc.medicationOrders.createAdministration.mutationOptions(),
    onSuccess: () => {
      toast.success("Administración registrada");
      queryClient.invalidateQueries({
        queryKey: orpc.medicationOrders.listAdministrations.key({
          type: "query",
        }),
      });
      adminForm.reset();
    },
    onError: (error: Error) => {
      toast.error(error.message || "Error al registrar administración");
    },
  });

  const adminForm = useForm({
    defaultValues: {
      status: "completed",
      administeredAt: new Date().toISOString().slice(0, 16),
      administeredBy: "",
      doseAdministered: "",
      reasonNotAdministered: "",
    },
    onSubmit: async ({ value }) => {
      await createAdministration.mutateAsync({
        medicationOrderId,
        administeredAt: new Date(value.administeredAt),
        administeredBy: value.administeredBy,
        doseAdministered: value.doseAdministered || null,
        reasonNotAdministered:
          value.status === "not-given"
            ? value.reasonNotAdministered || null
            : null,
        status: value.status,
      });
    },
    validators: {
      onSubmit: z.object({
        status: z.string().min(1, "Requerido"),
        administeredAt: z.string().min(1, "Requerido"),
        administeredBy: z.string().min(1, "Requerido"),
        doseAdministered: z.string(),
        reasonNotAdministered: z.string(),
      }),
    },
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40"
      role="dialog"
    >
      <Card className="mx-4 max-h-[90vh] w-full max-w-2xl overflow-auto">
        <CardHeader className="flex flex-row items-center justify-between pb-4">
          <CardTitle>Administración de medicamento</CardTitle>
          <Button
            aria-label="Cerrar"
            onClick={onClose}
            size="icon"
            variant="ghost"
          >
            <X size={16} />
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {administrationsLoading ? (
            <p className="text-muted-foreground text-sm">Cargando...</p>
          ) : administrationsData && administrationsData.items.length > 0 ? (
            <div className="space-y-2">
              <p className="font-medium text-[10px] text-muted-foreground uppercase tracking-wider">
                Administraciones previas
              </p>
              <div className="border">
                {administrationsData.items.map((admin) => (
                  <div
                    className="flex items-center justify-between border-b px-3 py-2 text-xs last:border-b-0"
                    key={admin.id}
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className={`inline-flex border px-1.5 py-0.5 text-[10px] ${
                          admin.status === "completed"
                            ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                            : admin.status === "not-given"
                              ? "border-red-200 bg-red-50 text-red-700"
                              : "border-slate-200 bg-slate-50 text-slate-700"
                        }`}
                      >
                        {admin.status === "completed"
                          ? "Administrado"
                          : admin.status === "not-given"
                            ? "No administrado"
                            : admin.status}
                      </span>
                      <span>
                        {new Date(admin.administeredAt).toLocaleString("es-PE")}
                      </span>
                    </div>
                    {admin.doseAdministered && (
                      <span className="text-muted-foreground">
                        {admin.doseAdministered}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-muted-foreground text-sm">
              No hay administraciones registradas para esta orden.
            </p>
          )}

          <div className="border-t pt-4">
            <p className="mb-3 font-medium text-[10px] text-muted-foreground uppercase tracking-wider">
              Registrar nueva administración
            </p>
            <form
              className="grid grid-cols-1 gap-3 md:grid-cols-2"
              onSubmit={(e) => {
                e.preventDefault();
                e.stopPropagation();
                adminForm.handleSubmit();
              }}
            >
              <adminForm.Field name="status">
                {(field) => (
                  <div className="space-y-1">
                    <Label htmlFor={field.name}>Estado *</Label>
                    <Select
                      onValueChange={(v) => field.handleChange(v as string)}
                      value={field.state.value}
                    >
                      <SelectTrigger id={field.name}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="completed">Administrado</SelectItem>
                        <SelectItem value="not-given">
                          No administrado
                        </SelectItem>
                        <SelectItem value="entered-in-error">
                          Error de registro
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </adminForm.Field>

              <adminForm.Field name="administeredAt">
                {(field) => (
                  <div className="space-y-1">
                    <Label htmlFor={field.name}>Fecha y hora *</Label>
                    <Input
                      id={field.name}
                      name={field.name}
                      onBlur={field.handleBlur}
                      onChange={(e) => field.handleChange(e.target.value)}
                      required
                      type="datetime-local"
                      value={field.state.value}
                    />
                    {field.state.meta.errors.map((error) => (
                      <p
                        className="text-destructive text-xs"
                        key={errorText(error)}
                      >
                        {errorText(error)}
                      </p>
                    ))}
                  </div>
                )}
              </adminForm.Field>

              <adminForm.Field name="administeredBy">
                {(field) => (
                  <div className="space-y-1 md:col-span-2">
                    <Label htmlFor={field.name}>Administrado por *</Label>
                    <SearchSelect
                      emptyMessage="Escribe para buscar profesionales"
                      loading={practitionersLoading}
                      onChange={(v) => field.handleChange(v)}
                      onSearchChange={setPractitionerSearch}
                      options={
                        practitionersData?.practitioners.map((p) => ({
                          value: p.id,
                          label: p.fullName,
                          description: p.documentNumber,
                        })) ?? []
                      }
                      placeholder="Buscar profesional..."
                      required
                      search={practitionerSearch}
                      value={field.state.value}
                    />
                    {field.state.meta.errors.map((error) => (
                      <p
                        className="text-destructive text-xs"
                        key={errorText(error)}
                      >
                        {errorText(error)}
                      </p>
                    ))}
                  </div>
                )}
              </adminForm.Field>

              <adminForm.Field name="doseAdministered">
                {(field) => (
                  <div className="space-y-1">
                    <Label htmlFor={field.name}>Dosis administrada</Label>
                    <Input
                      id={field.name}
                      name={field.name}
                      onBlur={field.handleBlur}
                      onChange={(e) => field.handleChange(e.target.value)}
                      placeholder="Ej: 500 mg"
                      value={field.state.value}
                    />
                  </div>
                )}
              </adminForm.Field>

              <adminForm.Field name="reasonNotAdministered">
                {(field) => (
                  <div className="space-y-1">
                    <Label htmlFor={field.name}>Razón si no administrado</Label>
                    <Input
                      id={field.name}
                      name={field.name}
                      onBlur={field.handleBlur}
                      onChange={(e) => field.handleChange(e.target.value)}
                      placeholder="Ej: paciente rechazó, alergia..."
                      value={field.state.value}
                    />
                  </div>
                )}
              </adminForm.Field>

              <div className="flex items-end justify-end gap-2 md:col-span-2">
                <adminForm.Subscribe
                  selector={(state) => ({
                    canSubmit: state.canSubmit,
                    isSubmitting: state.isSubmitting,
                  })}
                >
                  {({ canSubmit, isSubmitting }) => (
                    <Button
                      disabled={!canSubmit || isSubmitting}
                      size="sm"
                      type="submit"
                    >
                      {isSubmitting
                        ? "Guardando..."
                        : "Registrar administración"}
                    </Button>
                  )}
                </adminForm.Subscribe>
              </div>
            </form>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

/** Qué contesta esta lista cuando nadie la ha filtrado. */
function describeScope(isPharmacy: boolean, unfiltered: boolean): string {
  if (!unfiltered) {
    return "Órdenes de medicamentos con denominación común internacional";
  }
  return isPharmacy
    ? "Las recetas que están esperando ser dispensadas, y de qué paciente"
    : "Las prescripciones que usted ha emitido, y a qué paciente";
}

function emptyScopeTitle(isPharmacy: boolean, unfiltered: boolean): string {
  if (!unfiltered) {
    return "Sin resultados";
  }
  return isPharmacy
    ? "Nada pendiente de dispensar"
    : "Sin prescripciones suyas";
}

function emptyScopeDescription(
  isPharmacy: boolean,
  unfiltered: boolean
): string {
  if (!unfiltered) {
    return "Ninguna prescripción coincide con los filtros aplicados.";
  }
  return isPharmacy
    ? "Todo lo recetado en sus sedes ya se despachó. Esta lista se vacía sola cuando el trabajo está hecho."
    : "Todavía no ha prescrito nada. Sin filtro, esta lista muestra sus propias prescripciones.";
}

function MedicationOrdersListPage() {
  const navigate = useNavigate();
  const { hasPermission } = useMyAccess();
  const { encounterId: defaultEncounterId, patientId: defaultPatientId } =
    useSearch({
      from: "/_authenticated/medication-orders/",
    });
  const [encounterId, setEncounterId] = useState(defaultEncounterId ?? "");
  const [encounterSearch, setEncounterSearch] = useState("");
  const [queryEncounterSearch, setQueryEncounterSearch] = useState("");
  const [patientId, setPatientId] = useState(defaultPatientId ?? "");
  const [patientSearch, setPatientSearch] = useState("");
  const [queryPatientSearch, setQueryPatientSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [limit] = useState(25);
  const [showForm, setShowForm] = useState(
    !!(defaultEncounterId || defaultPatientId)
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      setQueryEncounterSearch(encounterSearch);
    }, 300);
    return () => clearTimeout(timer);
  }, [encounterSearch]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setQueryPatientSearch(patientSearch);
    }, 300);
    return () => clearTimeout(timer);
  }, [patientSearch]);

  useEffect(() => {
    document.title = "Prescripciones | IBT HIS Platform";
    return () => {
      document.title = "IBT HIS Platform";
    };
  }, []);

  const { data: encountersData, isLoading: encountersLoading } = useQuery(
    orpc.encounters.list.queryOptions({
      input: {
        limit: 20,
        offset: 0,
        search: queryEncounterSearch || undefined,
      },
    })
  );

  const { data: patientsData, isLoading: patientsLoading } = useQuery(
    orpc.patients.list.queryOptions({
      input: {
        limit: 20,
        offset: 0,
        search: queryPatientSearch || undefined,
      },
    })
  );

  const { data, isLoading } = useQuery(
    withSuppressedAccessDeniedToast(
      orpc.medicationOrders.list.queryOptions({
        input: {
          limit,
          offset,
          encounterId: encounterId || undefined,
          patientId: patientId || undefined,
          sortDirection: "desc",
        },
      })
    )
  );

  const deleteMutation = useMutation({
    ...orpc.medicationOrders.delete.mutationOptions(),
    onSuccess: () => {
      toast.success("Prescripción eliminada");
      queryClient.invalidateQueries({
        queryKey: orpc.medicationOrders.list.key({ type: "query" }),
      });
    },
    onError: (error: Error) => {
      toast.error(error.message || "Error al eliminar prescripción");
    },
  });

  const columns = [
    /*
      A quién, antes que qué. Una lista de fármacos sin destinatario obliga a
      abrir una por una para saber de quién es cada receta.
    */
    {
      accessor: (row: NonNullable<typeof data>["items"][0]) =>
        row.patientName ?? "—",
      header: "Paciente",
    },
    {
      header: "Medicamento",
      accessor: (row: NonNullable<typeof data>["items"][0]) => (
        <span className="inline-flex items-center gap-1.5">
          <Pill size={14} />
          {row.genericName}
        </span>
      ),
    },
    {
      header: "Concentración",
      accessor: (row: NonNullable<typeof data>["items"][0]) =>
        row.concentration,
    },
    {
      header: "Vía",
      accessor: (row: NonNullable<typeof data>["items"][0]) => row.routeCode,
    },
    {
      header: "Frecuencia",
      accessor: (row: NonNullable<typeof data>["items"][0]) =>
        row.frequencyText,
    },
    {
      header: "Estado",
      accessor: (row: NonNullable<typeof data>["items"][0]) => (
        <span
          className={`inline-flex border px-1.5 py-0.5 font-medium text-[10px] ${
            row.status === "active"
              ? "border-emerald-200 bg-emerald-50 text-emerald-700"
              : "border-slate-200 bg-slate-50 text-slate-700"
          }`}
        >
          {row.status}
        </span>
      ),
    },
    {
      header: "Firmado",
      accessor: (row: NonNullable<typeof data>["items"][0]) =>
        new Date(row.signedAt).toLocaleString("es-PE"),
    },
    {
      header: "Acciones",
      accessor: (row: NonNullable<typeof data>["items"][0]) => (
        <div className="flex items-center gap-1">
          <MedicationOrderRowActions row={row} />
          <Link
            aria-label="Ver prescripción"
            className="inline-flex text-muted-foreground hover:text-foreground"
            params={{ orderId: row.id }}
            to="/medication-orders/$orderId"
          >
            <Eye size={14} />
          </Link>
          <Button
            aria-label="Eliminar prescripción"
            disabled={deleteMutation.isPending}
            onClick={() => {
              if (confirm("¿Eliminar esta prescripción permanentemente?")) {
                deleteMutation.mutate({ id: row.id });
              }
            }}
            size="icon-xs"
            variant="ghost"
          >
            <Trash2 size={12} />
          </Button>
        </div>
      ),
      className: "w-24",
    },
  ];

  /*
    La misma pantalla contesta dos preguntas distintas segun quien la abra.
    Para quien receta, «lo mio» es lo que ha emitido; para farmacia es la cola
    de lo que nadie ha despachado. Decirlo mal es peor que no decirlo: una lista
    vacia bajo el rotulo equivocado se lee como «no hay trabajo».
  */
  const isPharmacy = hasPermission(PERMISSIONS.PHARMACY_DISPENSE);
  const unfiltered = !(encounterId || patientId);

  return (
    <div className="space-y-4">
      <PageHeader
        actions={
          /* Farmacia no prescribe: el servidor se lo niega, asi que ofrecer el
             boton seria un control que solo puede acabar en un error. */
          isPharmacy ? null : (
            <Button onClick={() => setShowForm((s) => !s)} size="sm">
              <Plus size={14} />
              {showForm ? "Cancelar" : "Nueva prescripción"}
            </Button>
          )
        }
        description={describeScope(isPharmacy, unfiltered)}
        icon={Pill}
        iconBgClass="bg-teal-50 text-teal-600"
        title="Prescripciones"
      />

      {showForm && (
        <CreateMedicationOrderForm
          defaultEncounterId={defaultEncounterId}
          defaultPatientId={defaultPatientId}
          onCancel={() => setShowForm(false)}
        />
      )}

      <div className="px-6">
        <div className="mb-3 flex flex-wrap items-end gap-2">
          <div className="flex items-center gap-2">
            <Search className="text-muted-foreground" size={14} />
            <SearchSelect
              className="max-w-xs"
              clearable
              emptyMessage="Escribe para buscar atenciones"
              loading={encountersLoading}
              onChange={(v) => {
                setEncounterId(v);
                setOffset(0);
              }}
              onSearchChange={setEncounterSearch}
              options={
                encountersData?.encounters.map((e) => ({
                  value: e.id,
                  label: e.reasonForVisit || "Sin motivo",
                  description: new Date(e.startedAt).toLocaleDateString(
                    "es-PE"
                  ),
                })) ?? []
              }
              placeholder="Filtrar por atención..."
              search={encounterSearch}
              value={encounterId}
            />
          </div>
          <div className="flex items-center gap-2">
            <Search className="text-muted-foreground" size={14} />
            <SearchSelect
              className="max-w-xs"
              clearable
              emptyMessage="Escribe para buscar pacientes"
              loading={patientsLoading}
              onChange={(v) => {
                setPatientId(v);
                setOffset(0);
              }}
              onSearchChange={setPatientSearch}
              options={
                patientsData?.patients.map((p) => ({
                  value: p.id,
                  label: `${p.firstName} ${p.lastName1}`,
                  description: `${p.primaryDocumentType} ${p.primaryDocumentNumber}`,
                })) ?? []
              }
              placeholder="Filtrar por paciente..."
              search={patientSearch}
              value={patientId}
            />
          </div>
          {(encounterId || patientId) && (
            <Button
              onClick={() => {
                setEncounterId("");
                setEncounterSearch("");
                setPatientId("");
                setPatientSearch("");
                setOffset(0);
              }}
              size="sm"
              variant="ghost"
            >
              <FilterX size={14} />
              Limpiar filtros
            </Button>
          )}
        </div>

        <DataTable
          columns={columns}
          data={data?.items ?? []}
          emptyDescription={emptyScopeDescription(isPharmacy, unfiltered)}
          emptyTitle={emptyScopeTitle(isPharmacy, unfiltered)}
          isLoading={isLoading}
          keyExtractor={(row) => row.id}
          onRowClick={(row) => {
            navigate({
              to: "/medication-orders/$orderId",
              params: { orderId: row.id },
            });
          }}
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
