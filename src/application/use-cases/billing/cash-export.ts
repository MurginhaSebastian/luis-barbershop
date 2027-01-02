import { STAFF_AREA_LABEL } from "@/core/entities/staff-access";
import { shopDayRange } from "@/core/scheduling/availability";
import { cashAnalytics, type BiExpense, type BiPayment } from "./cash-bi";

interface MonthlyReport {
  payments: BiPayment[];
  expenses: (BiExpense & { staffName: string; description: string })[];
  closures: {
    closedAt: Date | null;
    totalValidatedCents: number;
    expectedAmountCents: number | null;
    countedAmountCents: number | null;
    differenceCents: number | null;
  }[];
}

export function monthRange(month: string) {
  const start = shopDayRange(month + "-01").start;
  const end = new Date(start);
  end.setUTCMonth(start.getUTCMonth() + 1);
  return { start, end };
}

const date = new Intl.DateTimeFormat("es-PE", {
  timeZone: "America/Lima", dateStyle: "short", timeStyle: "short", hourCycle: "h23",
});
const methods = { CASH: "Efectivo", TRANSFER: "Transferencia", YAPE: "Yape" };
const states = { VERIFIED: "Validado", DISPUTED: "Disputado", PENDING_VALIDATION: "Pendiente" };

// Solo los importes internos se emiten como números. Excel puede evaluar texto como fórmula.
function cell(value: string | number | null) {
  if (value === null) return "";
  if (typeof value === "number") return (value / 100).toFixed(2);
  const safe = /^\s*[=+@-]/.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function cashExportCsv(month: string, { payments, expenses, closures }: MonthlyReport) {
  const totals = cashAnalytics(payments, expenses);
  const rows: (string | number | null)[][] = [
    ["Resumen " + month, "Monto (S/)"],
    ["Total validado", totals.totalCents],
    ["Yape", totals.methods.YAPE], ["Transferencia", totals.methods.TRANSFER], ["Efectivo", totals.methods.CASH],
    ["Barbería", totals.areas.BARBERIA], ["Spa", totals.areas.SPA], ["Egresos", totals.expenseCents],
    [], ["Cobros"], ["Fecha (Lima)", "Profesional", "Área", "Servicio", "Medio", "Estado", "Monto (S/)"],
    ...payments.map(p => [date.format(p.createdAt), p.staffName, STAFF_AREA_LABEL[p.area], p.serviceNameSnapshot,
      methods[p.method], states[p.validationStatus], p.amountCents]),
    [], ["Egresos"], ["Fecha (Lima)", "Responsable", "Motivo", "Monto (S/)"],
    ...expenses.map(e => [date.format(e.createdAt), e.staffName, e.description, e.amountCents]),
    [], ["Cierres de caja"], ["Fecha (Lima)", "Total validado (S/)", "Esperado (S/)", "Contado (S/)", "Diferencia (S/)"],
    ...closures.map(c => [c.closedAt && date.format(c.closedAt), c.totalValidatedCents, c.expectedAmountCents,
      c.countedAmountCents, c.differenceCents]),
  ];
  return "\uFEFFsep=,\r\n" + rows.map(row => row.map(cell).join(",")).join("\r\n") + "\r\n";
}
