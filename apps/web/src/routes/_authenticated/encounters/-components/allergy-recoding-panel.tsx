import { Button } from "@ibt-his-platform/ui/components/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@ibt-his-platform/ui/components/card";
import { Label } from "@ibt-his-platform/ui/components/label";
import { SearchSelect } from "@ibt-his-platform/ui/components/search-select";
import { Textarea } from "@ibt-his-platform/ui/components/textarea";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, Leaf, Search, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { orpc } from "@/utils/orpc";

/** Sistema con el que se guarda un alérgeno que sí se puede cotejar. */
const ATC = "ATC";

/** Látex, alimentos, ácaros: no se prescriben, así que no cotejan. */
const NON_DRUG = "NO-FARMACOLOGICO";

interface Suggestion {
  code: string;
  defaultReason: string;
  label: string | null;
  matchedSubstance: string | null;
  reason: string;
}

interface UncodedAllergy {
  codeSystem: string;
  criticality: string | null;
  id: string;
  reactionText: string | null;
  status: string;
  substanceCode: string;
  suggestions: Suggestion[];
}

/**
 * Las alergias que se ven pero no se comprueban, y cómo arreglarlas.
 *
 * La tabla ya decía «No — recodifique», que es honesto y no sirve de nada: no
 * decía contra qué recodificar ni ofrecía hacerlo. Una alergia registrada como
 * `A000` en CIE-10 —un código de cólera puesto donde va un alérgeno— aparece en
 * la cabecera del paciente con criticidad alta y **no puede frenar ninguna
 * receta**. Ese es el hueco que este panel cierra.
 *
 * **Propone, no decide.** Las sugerencias son parecidos de texto contra el
 * catálogo de alérgenos, y se muestra por qué se propone cada una para que quien
 * confirma pueda contrastarla. Recodificar es un acto clínico: pasa por
 * `updateAllergy`, que exige motivo y deja revisión encadenada con quien lo hizo.
 *
 * Cuando no hay sugerencia —que es lo que pasa con `A000`, porque no se parece a
 * nada— el panel no se inventa una: ofrece la búsqueda completa. Un alérgeno mal
 * codificado es peor que uno sin codificar, porque bloquea el fármaco que no es
 * y deja pasar el que sí.
 */
export function AllergyRecodingPanel({ patientId }: { patientId: string }) {
  const queryClient = useQueryClient();
  const [openId, setOpenId] = useState<string | null>(null);
  const [chosenGroup, setChosenGroup] = useState("");
  const [reason, setReason] = useState("");
  const [manualSearch, setManualSearch] = useState("");
  const [showManual, setShowManual] = useState(false);
  /** Qué se va a guardar: un grupo ATC o «esto no es un fármaco». */
  const [system, setSystem] = useState<typeof ATC | typeof NON_DRUG>(ATC);

  const { data } = useQuery(
    orpc.clinicalRecords.allergyCodingReview.queryOptions({
      input: { patientId },
    })
  );

  const { data: allergenData, isLoading: allergenLoading } = useQuery({
    ...orpc.peruReference.listAllergenGroups.queryOptions({
      input: { limit: 30, search: manualSearch || undefined },
    }),
    enabled: showManual,
  });

  const recode = useMutation({
    ...orpc.clinicalRecords.updateAllergy.mutationOptions(),
    onError: (error: Error) => toast.error(error.message),
    onSuccess: () => {
      toast.success("Alergia recodificada. Ya se comprueba al prescribir.");
      queryClient.invalidateQueries({
        queryKey: orpc.clinicalRecords.allergyCodingReview.key({
          type: "query",
        }),
      });
      queryClient.invalidateQueries({
        queryKey: orpc.clinicalRecords.listAllergies.key({ type: "query" }),
      });
      close();
    },
  });

  function close() {
    setOpenId(null);
    setChosenGroup("");
    setReason("");
    setManualSearch("");
    setShowManual(false);
    setSystem(ATC);
  }

  function choose(allergy: UncodedAllergy, suggestion: Suggestion) {
    setOpenId(allergy.id);
    setSystem(ATC);
    setChosenGroup(suggestion.code);
    setReason(suggestion.defaultReason);
    setShowManual(false);
  }

  /**
   * Marcar el alérgeno como no farmacológico.
   *
   * Se conserva el texto original como código: «ácaros del polvo» es lo que
   * describe la alergia, y sustituirlo por una etiqueta genérica perdería el
   * dato clínico a cambio de nada.
   */
  function chooseNonDrug(allergy: UncodedAllergy) {
    setOpenId(allergy.id);
    setSystem(NON_DRUG);
    setChosenGroup(allergy.substanceCode);
    setReason(
      `Reclasificación del alérgeno «${allergy.substanceCode}» (${allergy.codeSystem}) como no farmacológico: no es un medicamento, así que el cotejo contra el ATC de una prescripción no le aplica.`
    );
    setShowManual(false);
  }

  function chooseManual(allergy: UncodedAllergy, code: string) {
    setOpenId(allergy.id);
    setSystem(ATC);
    setChosenGroup(code);
    setReason(
      `Recodificación del alérgeno «${allergy.substanceCode}» (${allergy.codeSystem}) al grupo ATC ${code} para que el cotejo al prescribir pueda comprobarlo.`
    );
  }

  const uncoded = (data?.allergies ?? []).filter(
    (allergy) => allergy.state === "uncoded"
  ) as UncodedAllergy[];

  if (uncoded.length === 0) {
    return null;
  }

  return (
    <Card
      className="border-amber-300 bg-amber-50/70 dark:border-amber-900 dark:bg-amber-950/30"
      size="sm"
    >
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-amber-900 text-sm dark:text-amber-100">
          <AlertTriangle size={15} />
          {uncoded.length === 1
            ? "1 alergia documentada que el sistema no puede comprobar"
            : `${uncoded.length} alergias documentadas que el sistema no puede comprobar`}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-amber-900 text-xs dark:text-amber-100">
          Se muestran en la cabecera del paciente, pero al prescribir la
          comprobación queda en «no comprobado» — que no es lo mismo que «no hay
          alergia». Codificarlas contra un grupo ATC es lo que las convierte en
          una barrera real; si el alérgeno no es un medicamento —ácaros, látex,
          mariscos— márquelo como tal y dejará de contarse como pendiente.
        </p>

        {uncoded.map((allergy) => (
          <div className="rounded-sm border bg-background p-3" key={allergy.id}>
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="font-semibold text-sm">
                {allergy.substanceCode}
              </span>
              <span className="text-muted-foreground text-xs">
                registrada como {allergy.codeSystem}
              </span>
              {allergy.criticality ? (
                <span className="rounded-sm border border-rose-300 bg-rose-50 px-1.5 py-0.5 text-[10px] text-rose-900 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-100">
                  criticidad {allergy.criticality}
                </span>
              ) : null}
            </div>
            {allergy.reactionText ? (
              <p className="mt-0.5 text-muted-foreground text-xs">
                Reacción: {allergy.reactionText}
              </p>
            ) : null}

            {openId === allergy.id ? (
              <div className="mt-3 space-y-2 border-t pt-3">
                <p className="text-sm">
                  {system === NON_DRUG ? (
                    <>
                      Marcar{" "}
                      <span className="font-semibold">{chosenGroup}</span> como
                      alérgeno no farmacológico
                    </>
                  ) : (
                    <>
                      Recodificar a{" "}
                      <span className="font-semibold">{chosenGroup}</span>
                    </>
                  )}
                </p>
                <div className="space-y-1">
                  <Label htmlFor={`reason-${allergy.id}`}>
                    Motivo de la corrección *
                  </Label>
                  <Textarea
                    id={`reason-${allergy.id}`}
                    onChange={(event) => setReason(event.target.value)}
                    rows={3}
                    value={reason}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Queda en el historial del registro con su nombre y la hora.
                    Puede reescribirlo; lo que no puede es dejarlo vacío.
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button
                    disabled={recode.isPending || reason.trim().length === 0}
                    onClick={() =>
                      recode.mutate({
                        changeReason: reason.trim(),
                        codeSystem: system,
                        criticality: allergy.criticality,
                        id: allergy.id,
                        reactionText: allergy.reactionText,
                        status: allergy.status,
                        substanceCode: chosenGroup,
                      })
                    }
                    size="sm"
                  >
                    <Check size={13} />
                    <span className="ml-1.5">
                      {recode.isPending ? "Guardando…" : "Confirmar"}
                    </span>
                  </Button>
                  <Button onClick={close} size="sm" variant="outline">
                    <X size={13} />
                    <span className="ml-1.5">Cancelar</span>
                  </Button>
                </div>
              </div>
            ) : (
              <div className="mt-2 space-y-2">
                {allergy.suggestions.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {allergy.suggestions.map((suggestion) => (
                      <button
                        className="rounded-sm border px-2 py-1 text-left text-xs hover:bg-accent"
                        key={suggestion.code}
                        onClick={() => choose(allergy, suggestion)}
                        type="button"
                      >
                        <span className="font-medium">
                          {suggestion.label ?? suggestion.code}
                        </span>
                        <span className="ml-1 text-muted-foreground">
                          {suggestion.code}
                        </span>
                        <span className="block text-[10px] text-muted-foreground">
                          {suggestion.reason}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="text-muted-foreground text-xs">
                    Lo registrado no se parece a ninguna sustancia del catálogo,
                    así que el sistema no propone nada: buscar el grupo es una
                    decisión clínica, no un parecido de texto.
                  </p>
                )}

                {/*
                  El dato real pedia esta salida: la base traia «ácaros del
                  polvo» con un codigo CIE-10. No hay grupo ATC correcto para un
                  acaro, y forzar uno inventaria una alergia medicamentosa que
                  nadie ha diagnosticado.
                */}
                {showManual ? (
                  <div className="space-y-1">
                    <SearchSelect
                      emptyMessage="Escriba el fármaco al que reaccionó: «penicilina», «ibuprofeno»…"
                      loading={allergenLoading}
                      onChange={(value) => chooseManual(allergy, value)}
                      onSearchChange={setManualSearch}
                      options={(allergenData?.groups ?? []).map((group) => ({
                        value: group.code,
                        label: group.label
                          ? `${group.label} · ${group.code}`
                          : group.code,
                        description: group.substances.slice(0, 6).join(", "),
                      }))}
                      placeholder="Buscar por fármaco o grupo…"
                      search={manualSearch}
                      value=""
                    />
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      onClick={() => {
                        setOpenId(null);
                        setShowManual(true);
                      }}
                      size="sm"
                      variant="outline"
                    >
                      <Search size={13} />
                      <span className="ml-1.5">Buscar el grupo</span>
                    </Button>
                    <Button
                      onClick={() => chooseNonDrug(allergy)}
                      size="sm"
                      variant="outline"
                    >
                      <Leaf size={13} />
                      <span className="ml-1.5">No es un fármaco</span>
                    </Button>
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
