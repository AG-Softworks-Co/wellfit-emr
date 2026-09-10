import { Button } from "@ibt-his-platform/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@ibt-his-platform/ui/components/card";
import { Input } from "@ibt-his-platform/ui/components/input";
import { Label } from "@ibt-his-platform/ui/components/label";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { PageHeader } from "@/components/page-header";
import { TotpQrDialog, TotpQrDialogTrigger } from "@/components/totp-qr-dialog";
import { useMyAccess } from "@/hooks/use-my-access";
import { authClient } from "@/lib/auth-client";
import { routeAccessBeforeLoad } from "@/lib/require-route-access";
import { orpc } from "@/utils/orpc";

export const Route = createFileRoute("/_authenticated/settings/security")({
  beforeLoad: routeAccessBeforeLoad("/settings/security"),
  component: SecuritySettingsPage,
});

type SetupStep = "idle" | "scan" | "backup";

function SecuritySettingsPage() {
  const queryClient = useQueryClient();
  const { data: session, refetch: refetchSession } = authClient.useSession();
  const {
    requiresMfaEnrollment,
    isLoading: accessLoading,
    refetch: refetchAccess,
  } = useMyAccess();

  const [password, setPassword] = useState("");
  const [verifyCode, setVerifyCode] = useState("");
  const [disablePassword, setDisablePassword] = useState("");
  const [setupStep, setSetupStep] = useState<SetupStep>("idle");
  const [totpUri, setTotpUri] = useState<string | null>(null);
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [qrModalOpen, setQrModalOpen] = useState(false);

  const twoFactorEnabled = session?.user.twoFactorEnabled === true;

  useEffect(() => {
    document.title = "Seguridad | IBT HIS Platform";
    return () => {
      document.title = "IBT HIS Platform";
    };
  }, []);

  useEffect(() => {
    if (setupStep === "scan" && totpUri) {
      setQrModalOpen(true);
    }
  }, [setupStep, totpUri]);

  async function refreshAuthState() {
    await refetchSession();
    await refetchAccess();
    await queryClient.invalidateQueries({
      queryKey: orpc.security.getMyAccess.key({ type: "query" }),
    });
  }

  async function handleEnable() {
    if (!password.trim()) {
      toast.error("Ingrese su contraseña para continuar.");
      return;
    }
    setBusy(true);
    const { data, error } = await authClient.twoFactor.enable({
      password,
      issuer: "IBT HIS Platform",
    });
    setBusy(false);
    if (error) {
      toast.error(
        error.message || "No se pudo iniciar la configuración de 2FA."
      );
      return;
    }
    setTotpUri(data.totpURI ?? null);
    setBackupCodes(data.backupCodes ?? []);
    setSetupStep("scan");
    setQrModalOpen(true);
    setPassword("");
    toast.success("Escanee el código QR en su aplicación autenticadora.");
  }

  async function handleVerifyTotp() {
    if (!verifyCode.trim()) {
      toast.error("Ingrese el código de 6 dígitos.");
      return;
    }
    setBusy(true);
    const { error } = await authClient.twoFactor.verifyTotp({
      code: verifyCode.trim(),
      trustDevice: true,
    });
    setBusy(false);
    if (error) {
      toast.error(error.message || "Código incorrecto. Intente de nuevo.");
      return;
    }
    setVerifyCode("");
    setSetupStep("backup");
    await refreshAuthState();
    toast.success("Autenticación en dos pasos activada.");
  }

  async function handleDisable() {
    if (!disablePassword.trim()) {
      toast.error("Ingrese su contraseña para desactivar 2FA.");
      return;
    }
    setBusy(true);
    const { error } = await authClient.twoFactor.disable({
      password: disablePassword,
    });
    setBusy(false);
    if (error) {
      toast.error(error.message || "No se pudo desactivar 2FA.");
      return;
    }
    setDisablePassword("");
    setSetupStep("idle");
    setTotpUri(null);
    setBackupCodes([]);
    setQrModalOpen(false);
    await refreshAuthState();
    toast.success("Autenticación en dos pasos desactivada.");
  }

  function finishSetup() {
    setSetupStep("idle");
    setTotpUri(null);
    setBackupCodes([]);
    setQrModalOpen(false);
  }

  function cancelSetup() {
    setSetupStep("idle");
    setTotpUri(null);
    setBackupCodes([]);
    setQrModalOpen(false);
  }

  return (
    <div className="space-y-4 pb-6">
      <PageHeader
        backTo="/"
        description="Autenticación en dos pasos (TOTP) para acciones privilegiadas y cumplimiento de seguridad."
        icon={ShieldCheck}
        iconBgClass="bg-amber-100 text-amber-700"
        title="Seguridad de la cuenta"
      />

      <div className="mx-6 max-w-2xl space-y-4">
        {!accessLoading && requiresMfaEnrollment && !twoFactorEnabled ? (
          <div
            className="rounded-sm border border-amber-300 bg-amber-50 px-4 py-3 text-amber-950 text-sm"
            role="alert"
          >
            Su rol exige tener 2FA activo antes de exportar información
            clínica, impersonar usuarios u otras operaciones sensibles.
          </div>
        ) : null}

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Estado actual</CardTitle>
            <CardDescription>
              {twoFactorEnabled
                ? "2FA está activo en su cuenta."
                : "2FA no está configurado."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <span
              className={`inline-flex border px-2 py-0.5 font-medium text-xs ${
                twoFactorEnabled
                  ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                  : "border-slate-300 bg-slate-50 text-slate-700"
              }`}
            >
              {twoFactorEnabled ? "Activo" : "Inactivo"}
            </span>
          </CardContent>
        </Card>

        {!twoFactorEnabled && setupStep === "idle" ? (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Activar 2FA</CardTitle>
              <CardDescription>
                Use una aplicación autenticadora (Google Authenticator,
                1Password, etc.). Se le pedirá su contraseña actual.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="enable-password">Contraseña</Label>
                <Input
                  autoComplete="current-password"
                  id="enable-password"
                  onChange={(e) => setPassword(e.target.value)}
                  type="password"
                  value={password}
                />
              </div>
              <Button disabled={busy} onClick={handleEnable} type="button">
                {busy ? "Preparando..." : "Iniciar configuración"}
              </Button>
            </CardContent>
          </Card>
        ) : null}

        {!twoFactorEnabled && setupStep === "scan" && totpUri ? (
          <>
            <TotpQrDialog
              onOpenChange={setQrModalOpen}
              open={qrModalOpen}
              totpUri={totpUri}
            />
            <Card>
              <CardHeader>
                <CardTitle className="text-base">
                  Verificar aplicación
                </CardTitle>
                <CardDescription>
                  Escanee el código QR con su autenticador y luego ingrese el
                  código de 6 dígitos para confirmar.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <TotpQrDialogTrigger onClick={() => setQrModalOpen(true)} />
                <div className="space-y-2">
                  <Label htmlFor="totp-code">Código de 6 dígitos</Label>
                  <Input
                    autoComplete="one-time-code"
                    id="totp-code"
                    inputMode="numeric"
                    maxLength={6}
                    onChange={(e) => setVerifyCode(e.target.value)}
                    placeholder="000000"
                    value={verifyCode}
                  />
                </div>
                <div className="flex gap-2">
                  <Button
                    disabled={busy}
                    onClick={handleVerifyTotp}
                    type="button"
                  >
                    {busy ? "Verificando..." : "Confirmar código"}
                  </Button>
                  <Button
                    disabled={busy}
                    onClick={cancelSetup}
                    type="button"
                    variant="outline"
                  >
                    Cancelar
                  </Button>
                </div>
              </CardContent>
            </Card>
          </>
        ) : null}

        {!twoFactorEnabled && setupStep === "backup" ? (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Códigos de respaldo</CardTitle>
              <CardDescription>
                Guarde estos códigos en un lugar seguro. Cada uno solo puede
                usarse una vez.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <ul className="grid grid-cols-2 gap-2 font-mono text-sm">
                {backupCodes.map((code) => (
                  <li
                    className="rounded-sm border bg-muted/30 px-2 py-1"
                    key={code}
                  >
                    {code}
                  </li>
                ))}
              </ul>
              <Button onClick={finishSetup} type="button">
                Finalizar
              </Button>
            </CardContent>
          </Card>
        ) : null}

        {twoFactorEnabled ? (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Desactivar 2FA</CardTitle>
              <CardDescription>
                Solo desactive 2FA si ya no es requerido por su rol o política
                institucional.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="disable-password">Contraseña</Label>
                <Input
                  autoComplete="current-password"
                  id="disable-password"
                  onChange={(e) => setDisablePassword(e.target.value)}
                  type="password"
                  value={disablePassword}
                />
              </div>
              <Button
                disabled={busy}
                onClick={handleDisable}
                type="button"
                variant="outline"
              >
                {busy ? "Desactivando..." : "Desactivar 2FA"}
              </Button>
            </CardContent>
          </Card>
        ) : null}
      </div>
    </div>
  );
}
