import { and, gte, lt } from "drizzle-orm";
import { z } from "zod";
import { getPanelSession, requireOwner } from "@/app/panel/session";
import { cashExportCsv, monthRange } from "@/application/use-cases/billing/cash-export";
import { getDb } from "@/infrastructure/db/client";
import { cashExpenses, cashSessions, servicePayments } from "@/infrastructure/db/schema";
import { expenseRows, paymentRows, readClosedSessions } from "../read-dashboard";

const monthSchema = z.string().regex(/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/);

export async function GET(request: Request) {
  const session = await getPanelSession();
  if (!session) return new Response(null, { status: 401 });
  if (session.role !== "OWNER") return new Response(null, { status: 403 });
  await requireOwner();

  const months = new URL(request.url).searchParams.getAll("month");
  const parsed = monthSchema.safeParse(months[0]);
  if (!parsed.success || months.length !== 1) return new Response("Mes inválido. Usa YYYY-MM.", { status: 400 });
  const month = parsed.data;
  const { start, end } = monthRange(month);
  const db = getDb();
  const [payments, expenses, closures] = await Promise.all([
    paymentRows(db, and(gte(servicePayments.createdAt, start), lt(servicePayments.createdAt, end))!),
    expenseRows(db, and(gte(cashExpenses.createdAt, start), lt(cashExpenses.createdAt, end))!),
    readClosedSessions(db, and(gte(cashSessions.closedAt, start), lt(cashSessions.closedAt, end))),
  ]);
  return new Response(cashExportCsv(month, { payments, expenses, closures }), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="reporte-caja-' + month + '.csv"',
      "Cache-Control": "private, no-store",
    },
  });
}
