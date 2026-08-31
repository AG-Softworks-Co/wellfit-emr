/**
 * Comprobante de cita imprimible (flujo de admisión). Genera un documento
 * HTML autocontenido e imprime en una ventana nueva: no interfiere con el
 * layout de la SPA ni requiere CSS de impresión global.
 */
import type { AppointmentRecord } from "./status-meta";

export interface ReceiptPatient {
  documentLabel: string;
  firstName: string;
  lastName1: string;
}

export interface ReceiptData {
  appointment: AppointmentRecord;
  patient: ReceiptPatient | null;
  practitionerName?: string;
  serviceUnitName?: string;
  siteName?: string;
  statusLabel: string;
  typeName?: string | null;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function formatDateTime(value: string | Date): string {
  const date = new Date(value);
  return date.toLocaleString("es-CO", {
    dateStyle: "full",
    timeStyle: "short",
  });
}

export function printAppointmentReceipt(data: ReceiptData): void {
  const { appointment, patient } = data;
  const verificationCode = appointment.id
    .replaceAll("-", "")
    .slice(0, 12)
    .toUpperCase();

  const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<title>Comprobante de cita — WellFit EMR</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: -apple-system, "Segoe UI", Roboto, sans-serif; color: #0f172a; margin: 40px auto; max-width: 640px; padding: 0 16px; }
  .receipt { border: 2px solid #0f172a; border-radius: 12px; padding: 28px; }
  .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #0f172a; padding-bottom: 16px; }
  .brand { font-size: 22px; font-weight: 800; letter-spacing: -0.02em; }
  .brand small { display: block; font-size: 11px; font-weight: 500; color: #475569; letter-spacing: 0.1em; text-transform: uppercase; }
  .folio { text-align: right; font-size: 11px; color: #475569; }
  .folio strong { display: block; font-size: 15px; color: #0f172a; font-family: ui-monospace, monospace; }
  h2 { font-size: 15px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; margin: 22px 0 8px; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 24px; font-size: 14px; }
  .grid div { display: flex; justify-content: space-between; gap: 12px; border-bottom: 1px dashed #e2e8f0; padding: 6px 0; }
  .grid span:first-child { color: #64748b; }
  .grid span:last-child { font-weight: 600; text-align: right; }
  .status { display: inline-block; padding: 4px 12px; border-radius: 999px; font-size: 12px; font-weight: 700; background: #eff6ff; color: #1d4ed8; }
  .footer { margin-top: 24px; padding-top: 14px; border-top: 1px dashed #cbd5e1; font-size: 11px; color: #64748b; text-align: center; }
  @media print { body { margin: 0; } .no-print { display: none; } }
</style>
</head>
<body>
  <div class="receipt">
    <div class="head">
      <div class="brand">Clínica WellFit<small>Historia Clínica Electrónica · Colombia</small></div>
      <div class="folio">Comprobante de cita<strong>${verificationCode}</strong></div>
    </div>

    <h2>Paciente</h2>
    <div class="grid">
      <div><span>Nombre</span><span>${escapeHtml(
        patient ? `${patient.firstName} ${patient.lastName1}` : "Paciente"
      )}</span></div>
      <div><span>Identificación</span><span>${escapeHtml(
        patient?.documentLabel ?? "—"
      )}</span></div>
    </div>

    <h2>Cita</h2>
    <div class="grid">
      <div><span>Fecha y hora</span><span>${escapeHtml(formatDateTime(appointment.scheduledAt))}</span></div>
      <div><span>Duración</span><span>${appointment.durationMinutes} min</span></div>
      <div><span>Tipo</span><span>${escapeHtml(data.typeName ?? "Consulta")}</span></div>
      <div><span>Estado</span><span class="status">${escapeHtml(data.statusLabel)}</span></div>
      <div><span>Profesional</span><span>${escapeHtml(data.practitionerName ?? "Por asignar")}</span></div>
      <div><span>Unidad</span><span>${escapeHtml(data.serviceUnitName ?? "Consulta externa")}</span></div>
      <div style="grid-column: 1 / -1"><span>Sede</span><span>${escapeHtml(data.siteName ?? "—")}</span></div>
      <div style="grid-column: 1 / -1"><span>Motivo</span><span>${escapeHtml(appointment.reason)}</span></div>
    </div>

    <div class="footer">
      Presente este comprobante en la recepción el día de la cita.<br />
      Código de verificación: <strong>${verificationCode}</strong>
    </div>
  </div>
  <script>window.onload = function () { window.print(); };</script>
</body>
</html>`;

  const win = window.open("", "_blank", "width=720,height=900");
  if (!win) {
    return;
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
}
