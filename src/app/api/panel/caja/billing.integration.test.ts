import { afterAll, beforeAll, expect, test } from "vitest";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import * as schema from "@/infrastructure/db/schema";
import type { Db } from "@/infrastructure/db/client";
import { DrizzleServiceRepository } from "@/infrastructure/db/repositories/catalog-repositories";
import { billingTransaction } from "./db";
import { collect, requestCorrection } from "./payments";
import { closeCash, expense, openCash, reviewShortDuration, validatePayment } from "./cash";
import { setCountsForGoal } from "./catalog";
import { replaceRule } from "./rules";
import { calculateCompensation } from "@/core/compensation";
import { listOwnPayments, listUnpaidTurns, readPaymentQuote } from "./read-payments";
import { loadCashDashboard } from "./read-dashboard";
import { readStaffGoalProgress } from "@/app/panel/mi-silla/read-goal-progress";

// Base desechable creada exclusivamente para esta prueba. Nunca usa DATABASE_URL.
const url = process.env.BILLING_TEST_DATABASE_URL;
if (url) {
  const parsed = new URL(url);
  if (!["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname) || parsed.pathname !== "/billing_23b_test") {
    throw new Error("Se requiere la base local desechable billing_23b_test.");
  }
}
let db: Db;
const id = () => crypto.randomUUID();
const owner = { staffId: id(), role: "OWNER" as const, tokenVersion: 1 };
const staff = { staffId: id(), role: "STAFF" as const, tokenVersion: 1 };
const spa = { staffId: id(), role: "STAFF" as const, tokenVersion: 1 };
const barberService = id(), spaService = id();
const now = new Date("2026-12-28T15:00:00Z");
const customerId = id();
const rule = {
  schemeType: "PERCENTAGE_ONLY" as const, baseAmountCents: 0,
  goalMetric: "CONCILED_REVENUE" as const, goalBonusMode: "NONE" as const, goalTiers: [],
  applyRetroactive: false, serviceCommissionPct: 50, productCommissionPct: 0,
};

beforeAll(async () => {
  if (!url) return;
  db = drizzle(url, { schema });
  await migrate(db, { migrationsFolder: "src/infrastructure/db/migrations" });
  const [existingOwner] = await db.select({ id: schema.barbers.id }).from(schema.barbers).where(eq(schema.barbers.isOwner, true));
  owner.staffId = existingOwner.id;
  await db.insert(schema.barbers).values([
    { id: staff.staffId, name: "Barbería" },
    { id: spa.staffId, name: "Spa", areas: ["spa"] },
  ]);
  await db.insert(schema.customers).values({ id: customerId, name: "Cliente" });
}, 60000);
afterAll(async () => { await db?.$client.end(); });

test.skipIf(!url)("flujo transaccional de caja, catálogo, revisión y reglas históricas", async () => {
  const catalog = new DrizzleServiceRepository(db);
  await catalog.save({ id: barberService, name: "Servicio A", durationMinutes: 45, priceCents: 3000, active: true });
  await catalog.save({ id: spaService, name: "Servicio B", durationMinutes: 30, priceCents: 2000, active: true, area: "spa" });
  const turn = async (barberId: string, serviceId: string, name: string, priceCents: number, pending = false) => {
    const appointmentId = id();
    await db.insert(schema.appointments).values({
      id: appointmentId, barberId, customerId, customerName: "Cliente",
      startsAt: new Date(now.getTime() - 3600000), endsAt: now, completedAt: now,
      status: "COMPLETED", autoClosed: pending, needsServiceAssignment: pending, shortDurationFlag: pending,
    });
    await db.insert(schema.appointmentServices).values({ appointmentId, position: 0, serviceId, name, priceCents, durationMinutes: 45 });
    return appointmentId;
  };
  const barberTurn = await turn(staff.staffId, barberService, "Servicio A", 3000, true);
  const spaTurn = await turn(spa.staffId, spaService, "Servicio B", 2000);
  const session = await billingTransaction(db, owner, tx => openCash(tx, owner, { type: "open", openingCents: 1000 }, now));
  await expect(billingTransaction(db, owner, tx => openCash(tx, owner, { type: "open", openingCents: 0 }, now))).rejects.toMatchObject({ status: 409 });
  await expect(billingTransaction(db, staff, tx => collect(tx, staff, { type: "collect", appointmentId: barberTurn, method: "CASH" }, now))).rejects.toMatchObject({ status: 409 });
  await expect(readPaymentQuote(db, staff, barberTurn)).rejects.toMatchObject({ status: 409 });
  await expect(readPaymentQuote(db, staff, spaTurn)).rejects.toMatchObject({ status: 403 });
  await db.update(schema.appointments).set({ needsServiceAssignment: false }).where(eq(schema.appointments.id, barberTurn));
  expect(await readPaymentQuote(db, staff, barberTurn)).toEqual({ lines: [{ name: "Servicio A", amountCents: 3000 }], totalCents: 3000 });
  expect((await listUnpaidTurns(db, staff)).map(turn => turn.appointmentId)).toEqual([barberTurn]);
  expect(await listUnpaidTurns(db, owner)).toHaveLength(2);
  const [first] = await billingTransaction(db, staff, tx => collect(tx, staff, { type: "collect", appointmentId: barberTurn, method: "CASH" }, now));
  expect(first).toMatchObject({ validationStatus: "VERIFIED", collectedByStaffId: staff.staffId, amountCents: 3000, countsForGoalSnapshot: true, cashSessionId: session.id });
  await expect(loadCashDashboard(db, staff, "7d", now)).rejects.toMatchObject({ status: 403 });
  const directDashboard = await loadCashDashboard(db, owner, "session", now);
  expect(directDashboard.analytics).toMatchObject({ totalCents: 3000, pendingCount: 0, pendingCents: 0 });
  expect(directDashboard.inconsistencies).toMatchObject({ pending: 0, disputed: 0, durationAlerts: 1 });
  expect(directDashboard.disputable).toMatchObject([{ id: first.id }]);
  expect(await listOwnPayments(db, staff)).toMatchObject([{ id: first.id, amountCents: 3000 }]);
  expect(await listOwnPayments(db, spa)).toEqual([]);
  await expect(readPaymentQuote(db, staff, barberTurn)).rejects.toMatchObject({ status: 409 });
  expect(calculateCompensation(rule, [{ ...first, kind: "SERVICE", shortDurationPending: true }]).totalCents).toBe(0);
  await expect(billingTransaction(db, staff, tx => collect(tx, staff, { type: "collect", appointmentId: barberTurn, method: "CASH" }, now))).rejects.toMatchObject({ status: 409 });
  await billingTransaction(db, staff, tx => requestCorrection(tx, staff, { type: "requestCorrection", paymentId: first.id, reason: "Revisar" }));
  await billingTransaction(db, owner, tx => setCountsForGoal(tx, owner, { type: "setCountsForGoal", serviceId: barberService, countsForGoal: false }));
  await catalog.save({ id: barberService, name: "Editado", durationMinutes: 45, priceCents: 4000, active: true }, true, { countsForGoal: true, actor: owner });
  expect(await db.query.services.findFirst({ where: eq(schema.services.id, barberService) })).toMatchObject({ name: "Editado", priceCents: 4000, countsForGoal: true });
  expect(await catalog.delete(barberService, now)).toBe("archived");
  expect(await db.query.servicePayments.findFirst({ where: eq(schema.servicePayments.id, first.id) })).toMatchObject({
    serviceNameSnapshot: "Servicio A", amountCents: 3000, countsForGoalSnapshot: true,
  });
  // Simula un cobro legado pendiente creado antes de la verificación automática.
  await db.update(schema.servicePayments).set({ validationStatus: "PENDING_VALIDATION", validatedByStaffId: null, validatedAt: null }).where(eq(schema.servicePayments.id, first.id));
  await expect(billingTransaction(db, owner, tx => closeCash(tx, owner, { type: "close", countedCents: 0 }, now))).rejects.toMatchObject({ status: 409 });
  await billingTransaction(db, owner, tx => validatePayment(tx, owner, { type: "validate", paymentId: first.id, decision: "approve" }, now));
  await billingTransaction(db, owner, tx => reviewShortDuration(tx, owner, { type: "reviewShortDuration", appointmentId: barberTurn, eventAt: now.toISOString() }, now));
  expect(await db.select().from(schema.ownerAlertReviews)).toHaveLength(1);
  const [second] = await billingTransaction(db, owner, tx => collect(tx, spa, { type: "collect", appointmentId: spaTurn, method: "YAPE" }, now));
  expect(second).toMatchObject({ validationStatus: "VERIFIED", cashSessionId: session.id });
  await billingTransaction(db, owner, tx => expense(tx, owner, { type: "expense", expenseCents: 200, reason: "Insumos" }, now));
  await expect(billingTransaction(db, owner, tx => closeCash(tx, owner, { type: "close", countedCents: 4301 }, now))).rejects.toMatchObject({ status: 400 });
  const closure = await billingTransaction(db, owner, tx => closeCash(tx, owner, { type: "close", countedCents: 4301, differenceReason: "Redondeo del conteo" }, now));
  expect(closure.report).toMatchObject({ totals: { CASH: 3000, YAPE: 2000, TRANSFER: 0 }, expectedCents: 3800, differenceCents: 501,
    byArea: { BARBERIA: { CASH: 3000 }, SPA: { YAPE: 2000 } } });
  const weeklyDashboard = await loadCashDashboard(db, owner, "7d", now);
  expect(weeklyDashboard.analytics).toMatchObject({ totalCents: 5000, areas: { BARBERIA: 3000, SPA: 2000 }, expenseCents: 200 });
  expect(weeklyDashboard.analytics.services.map(service => service.name)).toEqual(["Servicio A", "Servicio B"]);
  const historyDashboard = await loadCashDashboard(db, owner, "history", now);
  expect(historyDashboard.history).toMatchObject([{ id: session.id, status: "CLOSED", totalValidatedCents: 5000,
    expectedAmountCents: 3800, countedAmountCents: 4301, differenceCents: 501 }]);
  const closeAudit = await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.action, "CASH_CLOSED"));
  expect(closeAudit).toMatchObject([{ after: { differenceCents: 501, differenceReason: "Redondeo del conteo" } }]);
  const command = { type: "replaceRule" as const, staffId: staff.staffId, effectiveFrom: "2026-12-28", payPeriod: "MONTHLY",
    rule, showGoalProgressToStaff: false, pin: "482951" };
  const previous = await billingTransaction(db, owner, tx => replaceRule(tx, owner, command, now));
  expect(await readStaffGoalProgress(db, staff, now)).toBeNull();
  expect(await readStaffGoalProgress(db, spa, now)).toBeNull();
  const spaRule = await billingTransaction(db, owner, tx => replaceRule(tx, owner, {
    ...command, staffId: spa.staffId, showGoalProgressToStaff: true,
    rule: { ...rule, schemeType: "FIXED_PLUS_GOAL_BONUS", goalBonusMode: "TIER_FIXED_BONUS", goalTiers: [{ threshold: 3333, bonusAmountCents: 100 }] },
  }, now));
  const progress = await readStaffGoalProgress(db, spa, now);
  expect(progress).toEqual({ mode: "PERCENT_ONLY", periodLabel: "Este mes", progressPct: 60, goalReached: false, pendingCount: 0 });
  expect(await readStaffGoalProgress(db, staff, now)).toBeNull();
  expect(await readStaffGoalProgress(db, owner, now)).toBeNull();
  const ruleAudit = await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.subjectId, spaRule.id));
  expect(ruleAudit).toMatchObject([{ after: { showGoalProgressToStaff: true } }]);
  await billingTransaction(db, owner, tx => replaceRule(tx, owner, { ...command, effectiveFrom: "2027-01-01", rule: { ...rule, serviceCommissionPct: 60 } }, now));
  expect(await db.query.staffCompensationRules.findFirst({ where: eq(schema.staffCompensationRules.id, previous.id) })).toMatchObject({
    effectiveTo: "2027-01-01", serviceCommissionPct: 50,
  });
  const disputed = await billingTransaction(db, owner, tx => validatePayment(tx, owner, { type: "validate", paymentId: second.id, decision: "dispute", reason: "Cobro inconsistente" }, now));
  expect(disputed).toMatchObject({ validationStatus: "DISPUTED", amountCents: 2000, collectedByStaffId: spa.staffId });
  expect((await loadCashDashboard(db, owner, "7d", now)).analytics).toMatchObject({ totalCents: 3000, disputedCount: 1 });
  expect(await readStaffGoalProgress(db, spa, now)).toMatchObject({ mode: "PERCENT_ONLY", progressPct: 0 });
  const paymentAudit = await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.subjectId, second.id));
  expect(paymentAudit).toEqual(expect.arrayContaining([
    expect.objectContaining({ action: "PAYMENT_COLLECTED", actorId: spa.staffId }),
    expect.objectContaining({ action: "PAYMENT_VALIDATED", actorId: owner.staffId, after: { status: "DISPUTED", reason: "Cobro inconsistente" } }),
  ]));
  expect(await db.select().from(schema.auditLogs)).not.toHaveLength(0);
  await expect(db.delete(schema.auditLogs)).rejects.toThrow();
}, 30000);


test.skipIf(!url)("egreso concurrente normaliza el motivo, audita una sola vez y admite otro después de diez segundos", async () => {
  const session = await billingTransaction(db, owner, tx => openCash(tx, owner, { type: "open", openingCents: 1000 }, now));
  const command = { type: "expense" as const, expenseCents: 137, reason: "  Insumos   de prueba  " };
  const results = await Promise.allSettled([
    billingTransaction(db, owner, tx => expense(tx, owner, command, now)),
    billingTransaction(db, owner, tx => expense(tx, owner, { ...command, reason: "Insumos de prueba" }, now)),
  ]);
  expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
  expect(results.filter(result => result.status === "rejected")).toMatchObject([{ reason: { status: 409 } }]);
  const expenses = await db.select().from(schema.cashExpenses).where(eq(schema.cashExpenses.cashSessionId, session.id));
  expect(expenses).toMatchObject([{ amountCents: 137, description: "Insumos de prueba", createdByStaffId: owner.staffId }]);
  const logs = await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.subjectId, expenses[0].id));
  expect(logs).toMatchObject([{ action: "CASH_EXPENSE" }]);
  await billingTransaction(db, owner, tx => expense(tx, owner, { ...command, expenseCents: 138 }, now));
  await billingTransaction(db, owner, tx => expense(tx, owner, { ...command, reason: "Otro motivo" }, now));
  const later = new Date(now.getTime() + 10_001);
  await billingTransaction(db, owner, tx => expense(tx, owner, command, later));
  expect(await db.select().from(schema.cashExpenses).where(eq(schema.cashExpenses.cashSessionId, session.id))).toHaveLength(4);
  const { report } = await billingTransaction(db, owner, tx => closeCash(tx, owner, { type: "close", countedCents: 451 }, later));
  expect(report).toMatchObject({ expensesCents: 549, differenceCents: 0 });
}, 30000);

test.skipIf(!url)("cierre con tolerancia de ±500 y motivo obligatorio auditado para ±501", async () => {
  for (const difference of [500, -500, 501, -501]) {
    const session = await billingTransaction(db, owner, tx => openCash(tx, owner, { type: "open", openingCents: 1000 }, now));
    const command = { type: "close" as const, countedCents: 1000 + difference };
    if (Math.abs(difference) > 500) {
      await expect(billingTransaction(db, owner, tx => closeCash(tx, owner, command, now))).rejects.toMatchObject({ status: 400 });
      expect(await db.query.cashSessions.findFirst({ where: eq(schema.cashSessions.id, session.id) })).toMatchObject({ status: "OPEN" });
      await billingTransaction(db, owner, tx => closeCash(tx, owner, { ...command, differenceReason: "Motivo de prueba" }, now));
    } else {
      await billingTransaction(db, owner, tx => closeCash(tx, owner, command, now));
    }
    const logs = await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.subjectId, session.id));
    const closure = logs.filter(log => log.action === "CASH_CLOSED");
    expect(closure).toHaveLength(1);
    expect(closure[0].after).toMatchObject({ differenceCents: difference });
    if (Math.abs(difference) > 500) {
      expect(closure[0].after).toMatchObject({ differenceReason: "Motivo de prueba" });
    } else {
      expect(closure[0].after).not.toHaveProperty("differenceReason");
    }
  }
}, 30000);
