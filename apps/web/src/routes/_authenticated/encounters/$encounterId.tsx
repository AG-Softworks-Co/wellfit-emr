import { Button } from "@ibt-his-platform/ui/components/button";
import { Card, CardContent } from "@ibt-his-platform/ui/components/card";
import { Skeleton } from "@ibt-his-platform/ui/components/skeleton";
import {
  Tabs,
  TabsList,
  TabsPanel,
  TabsTab,
} from "@ibt-his-platform/ui/components/tabs";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  createFileRoute,
  useNavigate,
  useParams,
} from "@tanstack/react-router";
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  BedDouble,
  ClipboardList,
  Eye,
  FileCheck,
  FileText,
  FlaskConical,
  History,
  LogOut,
  Mail,
  PackageCheck,
  Paperclip,
  Pill,
  ReceiptText,
  RefreshCw,
  Scissors,
  Siren,
  Stethoscope,
  Syringe,
  Trash2,
  Users,
} from "lucide-react";
import { useEffect } from "react";
import { toast } from "sonner";

import { PageHeader } from "@/components/page-header";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import { orpc, queryClient } from "@/utils/orpc";

import { AllergiesTab } from "./-components/allergies-tab";
import { AttachmentsTab } from "./-components/attachments-tab";
import { BillingItemsTab } from "./-components/billing-items-tab";
import { ClinicalDocumentsTab } from "./-components/clinical-documents-tab";
import { ConsentsTab } from "./-components/consents-tab";
import { DiagnosesTab } from "./-components/diagnoses-tab";
import { DiagnosticReportsTab } from "./-components/diagnostic-reports-tab";
import { DischargeTab } from "./-components/discharge-tab";
import { EncounterParticipantsTab } from "./-components/encounter-participants-tab";
import { EncounterPatientHeader } from "./-components/encounter-patient-header";
import { EncounterSidebar } from "./-components/encounter-sidebar";
import { EvolutionTab } from "./-components/evolution-tab";
import { HandoffTab } from "./-components/handoff-tab";
import { IncapacityCertificatesTab } from "./-components/incapacity-certificates-tab";
import { InterconsultationsTab } from "./-components/interconsultations-tab";
import { LocationTimelineTab } from "./-components/location-timeline-tab";
import { MedicationAdministrationsTab } from "./-components/medication-administrations-tab";
import { MedicationOrdersTab } from "./-components/medication-orders-tab";
import { ObservationsTab } from "./-components/observations-tab";
import { PharmacyTab } from "./-components/pharmacy-tab";
import { ProceduresTab } from "./-components/procedures-tab";
import { ServiceRequestsTab } from "./-components/service-requests-tab";
import { TimelineTab } from "./-components/timeline-tab";
import { TriageTab } from "./-components/triage-tab";

/**
 * Las pestañas de la atención, cada una con el grupo al que pertenece.
 *
 * Veintiuna pestañas en una sola fila envolvían en cuatro líneas y encontrar
 * algo exigía barrer la pantalla entera. Agrupadas, la primera fila dice de qué
 * se está hablando y la segunda solo ofrece lo que cabe bajo esa pregunta.
 */
const TABS = [
  { id: "evolution", label: "Evolución", icon: FileText, group: "clinical" },
  { id: "timeline", label: "Cronología", icon: History, group: "clinical" },
  { id: "diagnoses", label: "Diagnósticos", icon: Activity, group: "clinical" },
  {
    id: "allergies",
    label: "Alergias",
    icon: AlertTriangle,
    group: "clinical",
  },
  { id: "observations", label: "Observaciones", icon: Eye, group: "clinical" },
  {
    id: "procedures",
    label: "Procedimientos",
    icon: Scissors,
    group: "clinical",
  },
  { id: "triage", label: "Triaje", icon: Siren, group: "clinical" },
  { id: "locations", label: "Recorrido", icon: BedDouble, group: "clinical" },
  {
    group: "clinical",
    icon: ArrowLeftRight,
    id: "handoff",
    label: "Traspaso",
  },
  { id: "discharge", label: "Alta", icon: LogOut, group: "clinical" },
  {
    id: "medicationOrders",
    label: "Medicamentos",
    icon: Pill,
    group: "medication",
  },
  {
    id: "medicationAdministrations",
    label: "Administraciones",
    icon: Syringe,
    group: "medication",
  },
  {
    id: "pharmacy",
    label: "Farmacia",
    icon: PackageCheck,
    group: "medication",
  },
  {
    id: "serviceRequests",
    label: "Órdenes",
    icon: FlaskConical,
    group: "orders",
  },
  {
    id: "diagnosticReports",
    label: "Informes",
    icon: ClipboardList,
    group: "orders",
  },
  {
    id: "interconsultations",
    label: "Interconsultas",
    icon: Mail,
    group: "orders",
  },
  {
    id: "clinicalDocuments",
    label: "Documentos",
    icon: FileText,
    group: "documents",
  },
  { id: "attachments", label: "Anexos", icon: Paperclip, group: "documents" },
  {
    id: "consents",
    label: "Consentimientos",
    icon: FileCheck,
    group: "documents",
  },
  {
    id: "incapacityCertificates",
    label: "Incapacidades",
    icon: FileText,
    group: "documents",
  },
  {
    id: "participants",
    label: "Participantes",
    icon: Users,
    group: "administrative",
  },
  {
    id: "billingItems",
    label: "Facturación",
    icon: ReceiptText,
    group: "administrative",
  },
];

const TAB_GROUPS = [
  { id: "clinical", label: "Clínico" },
  { id: "medication", label: "Medicación" },
  { id: "orders", label: "Órdenes y resultados" },
  { id: "documents", label: "Documentos" },
  { id: "administrative", label: "Administrativo" },
];

/**
 * La evolucion clinica es la vista de entrada.
 *
 * Es lo que quien recibe a un paciente necesita leer antes que nada: que le
 * pasa, en orden y con las palabras del clinico. La cronologia queda detras
 * porque responde otra pregunta —que registros existen en el episodio— y no
 * sustituye a la lectura de la nota.
 */
const DEFAULT_TAB = "evolution";

export const Route = createFileRoute("/_authenticated/encounters/$encounterId")(
  {
    beforeLoad: routeAccessBeforeLoad("/encounters"),
    component: EncounterDetailPage,
    validateSearch: (search: Record<string, unknown>) => ({
      tab: typeof search.tab === "string" ? search.tab : undefined,
    }),
  }
);

function SiteName({ siteId }: { siteId: string }) {
  const { data, isLoading } = useQuery({
    ...orpc.facilities.getSite.queryOptions({ input: { id: siteId } }),
    enabled: !!siteId,
  });
  if (isLoading) {
    return <Skeleton className="h-4 w-24" />;
  }
  if (!data) {
    return <span className="text-muted-foreground">{siteId}</span>;
  }
  return <span>{data.name}</span>;
}

function ServiceUnitName({ unitId }: { unitId: string }) {
  const { data, isLoading } = useQuery({
    ...orpc.facilities.getServiceUnit.queryOptions({ input: { id: unitId } }),
    enabled: !!unitId,
  });
  if (isLoading) {
    return <Skeleton className="h-4 w-24" />;
  }
  if (!data) {
    return <span className="text-muted-foreground">{unitId}</span>;
  }
  return <span>{data.name}</span>;
}

function EncounterDetailPage() {
  const { encounterId } = useParams({
    from: "/_authenticated/encounters/$encounterId",
  });
  const navigate = useNavigate({ from: "/encounters/$encounterId" });
  const search = Route.useSearch();

  const {
    data: encounter,
    isLoading: encounterLoading,
    isError: encounterError,
  } = useQuery(
    orpc.encounters.get.queryOptions({ input: { id: encounterId } })
  );

  const deleteMutation = useMutation({
    ...orpc.encounters.delete.mutationOptions(),
    onSuccess: () => {
      toast.success("Atención eliminada");
      queryClient.invalidateQueries({
        queryKey: orpc.encounters.list.key({ type: "query" }),
      });
      navigate({ to: "/encounters" });
    },
    onError: (error: Error) => {
      toast.error(error.message || "Error al eliminar atención");
    },
  });

  function setTab(tabId: string) {
    navigate({ search: (prev) => ({ ...prev, tab: tabId }) });
  }

  const isDocumentary = encounter?.encounterType === "documentary";
  const visibleTabs = isDocumentary
    ? TABS.filter((tab) => tab.id !== "billingItems")
    : TABS;
  const activeTab =
    search.tab && visibleTabs.some((tab) => tab.id === search.tab)
      ? search.tab
      : DEFAULT_TAB;
  const activeGroup =
    visibleTabs.find((tab) => tab.id === activeTab)?.group ?? "clinical";
  const visibleGroups = TAB_GROUPS.map((group) => {
    const tabs = visibleTabs.filter((tab) => tab.group === group.id);
    return { ...group, count: tabs.length, firstTabId: tabs[0]?.id ?? "" };
  }).filter((group) => group.count > 0);
  const statusLabel =
    encounter?.status === "in-progress"
      ? "En progreso"
      : encounter?.status === "finished"
        ? "Finalizada"
        : (encounter?.status ?? "—");

  useEffect(() => {
    if (encounter) {
      document.title = `${encounter.reasonForVisit} | IBT HIS Platform`;
    }
    return () => {
      document.title = "IBT HIS Platform";
    };
  }, [encounter]);

  return (
    <div className="space-y-4">
      <PageHeader
        actions={
          encounter ? (
            <div className="flex items-center gap-2">
              {encounter.status === "in-progress" && (
                <Button
                  onClick={() => setTab("discharge")}
                  size="sm"
                  variant="destructive"
                >
                  <LogOut size={14} />
                  <span className="ml-1.5">Dar de alta</span>
                </Button>
              )}
              <Button
                disabled={deleteMutation.isPending}
                onClick={() => {
                  if (confirm("¿Eliminar esta atención permanentemente?")) {
                    deleteMutation.mutate({ id: encounterId });
                  }
                }}
                size="sm"
                variant="outline"
              >
                <Trash2 size={14} />
                <span className="ml-1.5">
                  {deleteMutation.isPending ? "Eliminando..." : "Eliminar"}
                </span>
              </Button>
            </div>
          ) : null
        }
        backTo="/encounters"
        description={
          encounterLoading
            ? "..."
            : isDocumentary
              ? `Actualización documental · Estado: ${statusLabel} · ID de atención: ${encounterId}`
              : `Estado: ${statusLabel} · ID de atención: ${encounterId}`
        }
        icon={Stethoscope}
        iconBgClass="bg-teal-100 text-teal-600"
        title={
          encounterLoading
            ? "Cargando..."
            : (encounter?.reasonForVisit ?? "Atención")
        }
      />

      {encounterError && (
        <div className="px-6">
          <Card>
            <CardContent className="flex flex-col items-center justify-center gap-2 py-12">
              <p className="text-destructive text-sm">
                Error al cargar atención
              </p>
              <Button
                onClick={() =>
                  queryClient.invalidateQueries({
                    queryKey: orpc.encounters.get.key({ type: "query" }),
                  })
                }
                size="sm"
                variant="outline"
              >
                <RefreshCw size={12} />
                Reintentar
              </Button>
            </CardContent>
          </Card>
        </div>
      )}

      {isDocumentary && (
        <div className="px-6">
          <Card className="border-sky-200 bg-sky-50/80 dark:border-sky-900 dark:bg-sky-950/40">
            <CardContent className="py-3 text-sky-900 text-sm dark:text-sky-200">
              <strong>Encuentro documental:</strong> use este registro para
              antecedentes, actualización de datos, dolencias, medicamentos
              históricos y contexto familiar. Lo asociado aquí no alimenta
              facturación, RIPS ni bundles IHCE/RDA.
            </CardContent>
          </Card>
        </div>
      )}

      {encounter ? (
        <div className="px-6">
          <EncounterPatientHeader
            encounterId={encounterId}
            patientId={encounter.patientId}
          />
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 px-6 xl:grid-cols-[1fr_320px]">
        <div>
          <Tabs
            onValueChange={(value) => setTab(value as string)}
            value={activeTab}
          >
            {/*
              El grupo no es estado propio: se deriva de la pestaña abierta, que
              vive en la URL. Asi un enlace compartido llega al mismo sitio y no
              hay forma de que la fila de grupos diga una cosa y la de pestañas
              otra. Elegir grupo abre su primera pestaña, porque un grupo sin
              pestaña elegida no muestra nada.
            */}
            <div className="mb-2 flex flex-wrap gap-1">
              {visibleGroups.map((group) => (
                <button
                  aria-pressed={group.id === activeGroup}
                  className={
                    group.id === activeGroup
                      ? "rounded-sm bg-primary px-3 py-1.5 font-medium text-primary-foreground text-xs"
                      : "rounded-sm px-3 py-1.5 font-medium text-muted-foreground text-xs hover:bg-accent hover:text-accent-foreground"
                  }
                  key={group.id}
                  onClick={() => setTab(group.firstTabId)}
                  type="button"
                >
                  {group.label}
                  <span className="ml-1.5 opacity-70">{group.count}</span>
                </button>
              ))}
            </div>

            <TabsList className="mb-3 h-auto w-full flex-wrap justify-start">
              {visibleTabs
                .filter((tab) => tab.group === activeGroup)
                .map((tab) => (
                  <TabsTab key={tab.id} value={tab.id}>
                    <tab.icon size={14} />
                    {tab.label}
                  </TabsTab>
                ))}
            </TabsList>

            <TabsPanel value="diagnoses">
              <DiagnosesTab encounterId={encounterId} />
            </TabsPanel>
            <TabsPanel value="allergies">
              <AllergiesTab patientId={encounter?.patientId ?? ""} />
            </TabsPanel>
            <TabsPanel value="observations">
              <ObservationsTab
                encounterId={encounterId}
                patientId={encounter?.patientId ?? ""}
              />
            </TabsPanel>
            <TabsPanel value="procedures">
              <ProceduresTab
                encounterId={encounterId}
                patientId={encounter?.patientId ?? ""}
              />
            </TabsPanel>
            <TabsPanel value="evolution">
              <EvolutionTab
                encounterId={encounterId}
                patientId={encounter?.patientId ?? ""}
              />
            </TabsPanel>
            <TabsPanel value="timeline">
              <TimelineTab
                encounterId={encounterId}
                patientId={encounter?.patientId ?? ""}
              />
            </TabsPanel>
            <TabsPanel value="triage">
              <TriageTab encounterId={encounterId} />
            </TabsPanel>
            <TabsPanel value="pharmacy">
              <PharmacyTab
                encounterId={encounterId}
                encounterStatus={encounter?.status ?? ""}
              />
            </TabsPanel>
            <TabsPanel value="discharge">
              <DischargeTab
                encounterId={encounterId}
                endedAt={encounter?.endedAt ?? null}
                status={encounter?.status ?? ""}
              />
            </TabsPanel>
            <TabsPanel value="locations">
              <LocationTimelineTab
                encounterId={encounterId}
                siteId={encounter?.siteId ?? ""}
              />
            </TabsPanel>
            <TabsPanel value="handoff">
              <HandoffTab
                encounterId={encounterId}
                siteId={encounter?.siteId ?? ""}
              />
            </TabsPanel>
            <TabsPanel value="participants">
              <EncounterParticipantsTab encounterId={encounterId} />
            </TabsPanel>
            {!isDocumentary && (
              <TabsPanel value="billingItems">
                <BillingItemsTab encounterId={encounterId} />
              </TabsPanel>
            )}
            <TabsPanel value="medicationOrders">
              <MedicationOrdersTab
                encounterId={encounterId}
                patientId={encounter?.patientId ?? ""}
              />
            </TabsPanel>
            <TabsPanel value="medicationAdministrations">
              <MedicationAdministrationsTab
                encounterId={encounterId}
                patientId={encounter?.patientId ?? ""}
              />
            </TabsPanel>
            <TabsPanel value="serviceRequests">
              <ServiceRequestsTab
                encounterId={encounterId}
                patientId={encounter?.patientId ?? ""}
              />
            </TabsPanel>
            <TabsPanel value="diagnosticReports">
              <DiagnosticReportsTab
                encounterId={encounterId}
                patientId={encounter?.patientId ?? ""}
              />
            </TabsPanel>
            <TabsPanel value="clinicalDocuments">
              <ClinicalDocumentsTab
                encounterId={encounterId}
                patientId={encounter?.patientId ?? ""}
              />
            </TabsPanel>
            <TabsPanel value="attachments">
              <AttachmentsTab encounterId={encounterId} />
            </TabsPanel>
            <TabsPanel value="consents">
              <ConsentsTab
                encounterId={encounterId}
                patientId={encounter?.patientId ?? ""}
              />
            </TabsPanel>
            <TabsPanel value="interconsultations">
              <InterconsultationsTab encounterId={encounterId} />
            </TabsPanel>
            <TabsPanel value="incapacityCertificates">
              <IncapacityCertificatesTab
                encounterId={encounterId}
                patientId={encounter?.patientId ?? ""}
              />
            </TabsPanel>
          </Tabs>
        </div>

        {encounter ? (
          <EncounterSidebar
            encounterClass={encounter.encounterClass}
            encounterId={encounterId}
            endedAt={encounter.endedAt}
            patientId={encounter.patientId}
            reasonForVisit={encounter.reasonForVisit}
            serviceUnitName={
              <ServiceUnitName unitId={encounter.serviceUnitId} />
            }
            siteName={<SiteName siteId={encounter.siteId} />}
            startedAt={encounter.startedAt}
          />
        ) : null}
      </div>
    </div>
  );
}
