import { SearchSelect } from "@ibt-his-platform/ui/components/search-select";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

import { orpc, withSuppressedAccessDeniedToast } from "@/utils/orpc";

export const RETENTION_ENTITY_TYPE_OPTIONS = [
  { value: "patient", label: "Paciente" },
  { value: "encounter", label: "Atención" },
  { value: "clinical_document", label: "Documento clínico" },
  { value: "attachment", label: "Anexo" },
  { value: "rips_export", label: "RIPS" },
  { value: "ihce_bundle", label: "IHCE" },
] as const;

export type RetentionEntityType =
  (typeof RETENTION_ENTITY_TYPE_OPTIONS)[number]["value"];

const DOCUMENT_TYPE_LABELS: Record<string, string> = {
  evolucion_medica: "Evolución médica",
  nota_enfermeria: "Nota de enfermería",
  consentimiento_informado: "Consentimiento informado",
  epicrisis: "Epicrisis",
  historia_clinica: "Historia clínica",
  informe_quirurgico: "Informe quirúrgico",
  orden_medica: "Orden médica",
  otros: "Otro documento",
};

function formatPatientLabel(patient: {
  firstName: string;
  lastName1: string;
  lastName2?: string | null;
  primaryDocumentType: string;
  primaryDocumentNumber: string;
}) {
  const name = `${patient.firstName} ${patient.lastName1}${patient.lastName2 ? ` ${patient.lastName2}` : ""}`;
  return {
    label: name.trim(),
    description: `${patient.primaryDocumentType} ${patient.primaryDocumentNumber}`,
  };
}

function formatDateEs(value: Date | string) {
  return new Date(value).toLocaleDateString("es-PE");
}

function needsPatientScope(entityType: string) {
  return (
    entityType === "encounter" ||
    entityType === "clinical_document" ||
    entityType === "attachment" ||
    entityType === "ihce_bundle"
  );
}

type RetentionEntitySelectProps = {
  className?: string;
  disabled?: boolean;
  entityType: string;
  id?: string;
  onChange: (value: string) => void;
  required?: boolean;
  value: string;
};

export function getRetentionEntityTypeLabel(value: string): string | undefined {
  return RETENTION_ENTITY_TYPE_OPTIONS.find((option) => option.value === value)
    ?.label;
}

export function RetentionEntitySelect({
  entityType,
  value,
  onChange,
  className,
  disabled = false,
  id,
  required = false,
}: RetentionEntitySelectProps) {
  const [scopePatientId, setScopePatientId] = useState("");
  const [scopeEncounterId, setScopeEncounterId] = useState("");
  const [patientSearch, setPatientSearch] = useState("");
  const [encounterSearch, setEncounterSearch] = useState("");
  const [entitySearch, setEntitySearch] = useState("");

  useEffect(() => {
    setScopePatientId("");
    setScopeEncounterId("");
    setPatientSearch("");
    setEncounterSearch("");
    setEntitySearch("");
  }, [entityType]);

  const { data: patientsData, isLoading: patientsLoading } = useQuery({
    ...withSuppressedAccessDeniedToast(
      orpc.patients.list.queryOptions({
        input: {
          limit: 20,
          offset: 0,
          search: patientSearch || undefined,
        },
      })
    ),
    enabled:
      entityType === "patient" ||
      needsPatientScope(entityType) ||
      Boolean(value),
  });

  const { data: scopeEncountersData, isLoading: scopeEncountersLoading } =
    useQuery({
      ...withSuppressedAccessDeniedToast(
        orpc.encounters.list.queryOptions({
          input: {
            limit: 20,
            offset: 0,
            patientId: scopePatientId || undefined,
            search: encounterSearch || undefined,
          },
        })
      ),
      enabled: entityType === "ihce_bundle" && Boolean(scopePatientId),
    });

  const { data: encountersData, isLoading: encountersLoading } = useQuery({
    ...withSuppressedAccessDeniedToast(
      orpc.encounters.list.queryOptions({
        input: {
          limit: 20,
          offset: 0,
          patientId: scopePatientId || undefined,
          search: entitySearch || undefined,
        },
      })
    ),
    enabled: entityType === "encounter" && Boolean(scopePatientId),
  });

  const { data: documentsData, isLoading: documentsLoading } = useQuery({
    ...withSuppressedAccessDeniedToast(
      orpc.clinicalDocuments.list.queryOptions({
        input: {
          limit: 50,
          offset: 0,
          patientId: scopePatientId,
        },
      })
    ),
    enabled: entityType === "clinical_document" && Boolean(scopePatientId),
  });

  const { data: attachmentsData, isLoading: attachmentsLoading } = useQuery({
    ...withSuppressedAccessDeniedToast(
      orpc.patientDocuments.list.queryOptions({
        input: {
          limit: 50,
          offset: 0,
          patientId: scopePatientId,
        },
      })
    ),
    enabled: entityType === "attachment" && Boolean(scopePatientId),
  });

  const { data: ripsData, isLoading: ripsLoading } = useQuery({
    ...withSuppressedAccessDeniedToast(
      orpc.ripsExports.list.queryOptions({
        input: {
          limit: 50,
          offset: 0,
          sortDirection: "desc",
        },
      })
    ),
    enabled: entityType === "rips_export",
  });

  const { data: ihceData, isLoading: ihceLoading } = useQuery({
    ...withSuppressedAccessDeniedToast(
      orpc.ihceBundles.list.queryOptions({
        input: {
          limit: 50,
          offset: 0,
          encounterId: scopeEncounterId,
        },
      })
    ),
    enabled: entityType === "ihce_bundle" && Boolean(scopeEncounterId),
  });

  const { data: selectedPatient } = useQuery({
    ...orpc.patients.get.queryOptions({ input: { id: value } }),
    enabled: entityType === "patient" && Boolean(value),
  });

  const { data: selectedEncounter } = useQuery({
    ...orpc.encounters.get.queryOptions({ input: { id: value } }),
    enabled: entityType === "encounter" && Boolean(value),
  });

  const { data: selectedDocument } = useQuery({
    ...orpc.clinicalDocuments.get.queryOptions({ input: { id: value } }),
    enabled: entityType === "clinical_document" && Boolean(value),
  });

  const { data: selectedAttachment } = useQuery({
    ...orpc.patientDocuments.get.queryOptions({ input: { id: value } }),
    enabled: entityType === "attachment" && Boolean(value),
  });

  const { data: selectedRipsExport } = useQuery({
    ...orpc.ripsExports.get.queryOptions({ input: { id: value } }),
    enabled: entityType === "rips_export" && Boolean(value),
  });

  const { data: selectedIhceBundle } = useQuery({
    ...orpc.ihceBundles.get.queryOptions({ input: { id: value } }),
    enabled: entityType === "ihce_bundle" && Boolean(value),
  });

  const { data: selectedIhceEncounter } = useQuery({
    ...orpc.encounters.get.queryOptions({
      input: { id: selectedIhceBundle?.encounterId ?? "" },
    }),
    enabled:
      entityType === "ihce_bundle" && Boolean(selectedIhceBundle?.encounterId),
  });

  useEffect(() => {
    if (entityType === "encounter" && selectedEncounter?.patientId) {
      setScopePatientId(selectedEncounter.patientId);
    }
  }, [entityType, selectedEncounter?.patientId]);

  useEffect(() => {
    if (
      entityType === "clinical_document" &&
      selectedDocument?.document.patientId
    ) {
      setScopePatientId(selectedDocument.document.patientId);
    }
  }, [entityType, selectedDocument?.document.patientId]);

  useEffect(() => {
    if (entityType === "attachment" && selectedAttachment?.patientId) {
      setScopePatientId(selectedAttachment.patientId);
    }
  }, [entityType, selectedAttachment?.patientId]);

  useEffect(() => {
    if (entityType === "ihce_bundle" && selectedIhceBundle?.encounterId) {
      setScopeEncounterId(selectedIhceBundle.encounterId);
    }
  }, [entityType, selectedIhceBundle?.encounterId]);

  useEffect(() => {
    if (entityType === "ihce_bundle" && selectedIhceEncounter?.patientId) {
      setScopePatientId(selectedIhceEncounter.patientId);
    }
  }, [entityType, selectedIhceEncounter?.patientId]);

  const patientOptions = useMemo(() => {
    const options =
      patientsData?.patients.map((patient) => {
        const { label, description } = formatPatientLabel(patient);
        return { value: patient.id, label, description };
      }) ?? [];

    if (
      selectedPatient &&
      !options.some((option) => option.value === selectedPatient.id)
    ) {
      const { label, description } = formatPatientLabel(selectedPatient);
      options.unshift({ value: selectedPatient.id, label, description });
    }

    return options;
  }, [patientsData?.patients, selectedPatient]);

  const scopeEncounterOptions = useMemo(
    () =>
      scopeEncountersData?.encounters.map((encounter) => ({
        value: encounter.id,
        label: encounter.reasonForVisit || "Sin motivo",
        description: formatDateEs(encounter.startedAt),
      })) ?? [],
    [scopeEncountersData?.encounters]
  );

  const entityOptions = useMemo(() => {
    if (entityType === "patient") {
      return patientOptions;
    }

    if (entityType === "encounter") {
      const options =
        encountersData?.encounters.map((encounter) => ({
          value: encounter.id,
          label: encounter.reasonForVisit || "Sin motivo",
          description: formatDateEs(encounter.startedAt),
        })) ?? [];

      if (
        selectedEncounter &&
        !options.some((option) => option.value === selectedEncounter.id)
      ) {
        options.unshift({
          value: selectedEncounter.id,
          label: selectedEncounter.reasonForVisit || "Sin motivo",
          description: formatDateEs(selectedEncounter.startedAt),
        });
      }

      return options;
    }

    if (entityType === "clinical_document") {
      const query = entitySearch.trim().toLowerCase();
      const options =
        documentsData?.documents
          .filter((document) => {
            if (!query) {
              return true;
            }
            const typeLabel =
              DOCUMENT_TYPE_LABELS[document.documentType] ??
              document.documentType;
            return (
              typeLabel.toLowerCase().includes(query) ||
              document.status.toLowerCase().includes(query) ||
              document.id.toLowerCase().includes(query)
            );
          })
          .map((document) => ({
            value: document.id,
            label:
              DOCUMENT_TYPE_LABELS[document.documentType] ??
              document.documentType,
            description: `${document.status} · ${formatDateEs(document.createdAt)}`,
          })) ?? [];

      if (
        selectedDocument &&
        !options.some((option) => option.value === selectedDocument.document.id)
      ) {
        options.unshift({
          value: selectedDocument.document.id,
          label:
            DOCUMENT_TYPE_LABELS[selectedDocument.document.documentType] ??
            selectedDocument.document.documentType,
          description: `${selectedDocument.document.status} · ${formatDateEs(selectedDocument.document.createdAt)}`,
        });
      }

      return options;
    }

    if (entityType === "attachment") {
      const query = entitySearch.trim().toLowerCase();
      const options =
        attachmentsData?.items
          .filter((attachment) => {
            if (!query) {
              return true;
            }
            return (
              attachment.originalFileName.toLowerCase().includes(query) ||
              attachment.status.toLowerCase().includes(query) ||
              attachment.id.toLowerCase().includes(query)
            );
          })
          .map((attachment) => ({
            value: attachment.id,
            label: attachment.originalFileName,
            description: `${attachment.status} · ${formatDateEs(attachment.createdAt)}`,
          })) ?? [];

      if (
        selectedAttachment &&
        !options.some((option) => option.value === selectedAttachment.id)
      ) {
        options.unshift({
          value: selectedAttachment.id,
          label: selectedAttachment.originalFileName,
          description: `${selectedAttachment.status} · ${formatDateEs(selectedAttachment.createdAt)}`,
        });
      }

      return options;
    }

    if (entityType === "rips_export") {
      const query = entitySearch.trim().toLowerCase();
      const options =
        ripsData?.items
          .filter((item) => {
            if (!query) {
              return true;
            }
            return (
              item.operationType.toLowerCase().includes(query) ||
              item.status.toLowerCase().includes(query) ||
              (item.invoiceNumber?.toLowerCase().includes(query) ?? false) ||
              item.id.toLowerCase().includes(query)
            );
          })
          .map((item) => ({
            value: item.id,
            label: item.invoiceNumber
              ? `${item.operationType} · ${item.invoiceNumber}`
              : item.operationType,
            description: `${item.status} · ${formatDateEs(item.periodFrom)} – ${formatDateEs(item.periodTo)}`,
          })) ?? [];

      if (
        selectedRipsExport &&
        !options.some((option) => option.value === selectedRipsExport.id)
      ) {
        options.unshift({
          value: selectedRipsExport.id,
          label: selectedRipsExport.invoiceNumber
            ? `${selectedRipsExport.operationType} · ${selectedRipsExport.invoiceNumber}`
            : selectedRipsExport.operationType,
          description: `${selectedRipsExport.status} · ${formatDateEs(selectedRipsExport.periodFrom)} – ${formatDateEs(selectedRipsExport.periodTo)}`,
        });
      }

      return options;
    }

    if (entityType === "ihce_bundle") {
      const query = entitySearch.trim().toLowerCase();
      const options =
        ihceData?.items
          .filter((bundle) => {
            if (!query) {
              return true;
            }
            return (
              bundle.bundleType.toLowerCase().includes(query) ||
              bundle.status.toLowerCase().includes(query) ||
              bundle.id.toLowerCase().includes(query)
            );
          })
          .map((bundle) => ({
            value: bundle.id,
            label: bundle.bundleType,
            description: `${bundle.status} · ${formatDateEs(bundle.generatedAt)}`,
          })) ?? [];

      if (
        selectedIhceBundle &&
        !options.some((option) => option.value === selectedIhceBundle.id)
      ) {
        options.unshift({
          value: selectedIhceBundle.id,
          label: selectedIhceBundle.bundleType,
          description: `${selectedIhceBundle.status} · ${formatDateEs(selectedIhceBundle.generatedAt)}`,
        });
      }

      return options;
    }

    return [];
  }, [
    entityType,
    patientOptions,
    encountersData?.encounters,
    selectedEncounter,
    documentsData?.documents,
    selectedDocument,
    attachmentsData?.items,
    selectedAttachment,
    ripsData?.items,
    selectedRipsExport,
    ihceData?.items,
    selectedIhceBundle,
    entitySearch,
  ]);

  const entityLoading =
    entityType === "patient"
      ? patientsLoading
      : entityType === "encounter"
        ? encountersLoading
        : entityType === "clinical_document"
          ? documentsLoading
          : entityType === "attachment"
            ? attachmentsLoading
            : entityType === "rips_export"
              ? ripsLoading
              : entityType === "ihce_bundle"
                ? ihceLoading
                : false;

  const entityDisabled =
    disabled ||
    !entityType ||
    (entityType === "encounter" && !scopePatientId) ||
    (entityType === "clinical_document" && !scopePatientId) ||
    (entityType === "attachment" && !scopePatientId) ||
    (entityType === "ihce_bundle" && !scopeEncounterId);

  const entityPlaceholder = (() => {
    if (!entityType) {
      return "Seleccione tipo primero";
    }
    if (entityType === "patient") {
      return "Buscar paciente...";
    }
    if (entityType === "encounter") {
      return scopePatientId
        ? "Buscar atención..."
        : "Seleccione paciente primero";
    }
    if (entityType === "clinical_document") {
      return scopePatientId
        ? "Buscar documento..."
        : "Seleccione paciente primero";
    }
    if (entityType === "attachment") {
      return scopePatientId ? "Buscar anexo..." : "Seleccione paciente primero";
    }
    if (entityType === "rips_export") {
      return "Buscar exportación RIPS...";
    }
    if (entityType === "ihce_bundle") {
      return scopeEncounterId
        ? "Buscar bundle IHCE..."
        : "Seleccione atención primero";
    }
    return "Buscar entidad...";
  })();

  if (!entityType) {
    return (
      <SearchSelect
        className={className}
        disabled
        emptyMessage="Seleccione un tipo de entidad"
        id={id}
        onChange={onChange}
        onSearchChange={() => undefined}
        options={[]}
        placeholder="Seleccione tipo primero"
        required={required}
        search=""
        value=""
      />
    );
  }

  return (
    <>
      {needsPatientScope(entityType) && (
        <SearchSelect
          className={className}
          disabled={disabled}
          emptyMessage="Escribe para buscar pacientes"
          loading={patientsLoading}
          onChange={(patientId) => {
            setScopePatientId(patientId);
            setScopeEncounterId("");
            onChange("");
          }}
          onSearchChange={setPatientSearch}
          options={patientOptions}
          placeholder="Paciente de contexto *"
          required
          search={patientSearch}
          value={scopePatientId}
        />
      )}
      {entityType === "ihce_bundle" && (
        <SearchSelect
          className={className}
          disabled={disabled || !scopePatientId}
          emptyMessage={
            scopePatientId
              ? "Escribe para buscar atenciones"
              : "Seleccione paciente primero"
          }
          loading={scopeEncountersLoading}
          onChange={(encounterId) => {
            setScopeEncounterId(encounterId);
            onChange("");
          }}
          onSearchChange={setEncounterSearch}
          options={scopeEncounterOptions}
          placeholder="Atención de contexto *"
          required
          search={encounterSearch}
          value={scopeEncounterId}
        />
      )}
      <SearchSelect
        className={className}
        disabled={entityDisabled}
        emptyMessage={
          entityDisabled
            ? "Complete los campos de contexto"
            : "Escribe para buscar"
        }
        id={id}
        loading={entityLoading}
        onChange={onChange}
        onSearchChange={setEntitySearch}
        options={entityOptions}
        placeholder={entityPlaceholder}
        required={required}
        search={entitySearch}
        value={value}
      />
    </>
  );
}
