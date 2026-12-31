import { beforeEach, expect, test, vi } from "vitest";
import { GET, POST } from "./route";
import { getPanelSession } from "@/app/panel/session";
import { getDb } from "@/infrastructure/db/client";

vi.mock("@/app/panel/session", () => ({ getPanelSession: vi.fn() }));
vi.mock("@/infrastructure/db/client", () => ({ getDb: vi.fn() }));

const id = "00000000-0000-4000-8000-000000000001";
const staff = { staffId: id, name: "Staff", slug: "staff", role: "STAFF" as const, tokenVersion: 1, area: "BARBERIA" as const, isActive: true };
const request = (body: unknown) => new Request("http://localhost/api/panel/caja", {
  method: "POST", headers: { origin: "http://localhost", host: "localhost", "content-type": "application/json" }, body: JSON.stringify(body),
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getPanelSession).mockResolvedValue(staff);
});

test.each([
  { type: "open", openingCents: 0 },
  { type: "expense", expenseCents: 100, reason: "Compra" },
  { type: "close", countedCents: 100 },
  { type: "validate", paymentId: id, decision: "approve" },
  { type: "validate", paymentId: id, decision: "dispute", reason: "Revisar" },
  { type: "reviewShortDuration", appointmentId: id, eventAt: "2026-12-28T15:00:00Z" },
  { type: "setCountsForGoal", serviceId: id, countsForGoal: false },
  { type: "replaceRule", staffId: id, effectiveFrom: "2027-01-01", payPeriod: "MONTHLY", pin: "482951", rule: {
    schemeType: "FIXED_ONLY", baseAmountCents: 0, goalMetric: "CONCILED_REVENUE", goalBonusMode: "NONE",
    goalTiers: [], serviceCommissionPct: 0, productCommissionPct: 0,
  } },
])("STAFF recibe 403 para $type sin tocar la BD", async command => {
  const response = await POST(request(command));
  expect(response.status).toBe(403);
  expect(getDb).not.toHaveBeenCalled();
});

test.each(["amountCents", "role", "validationStatus"])("rechaza %s del cliente", async field => {
  const response = await POST(request({ type: "collect", appointmentId: id, method: "CASH", [field]: 1 }));
  expect(response.status).toBe(400);
  expect(getDb).not.toHaveBeenCalled();
});

test("requiere sesión y origen válido", async () => {
  vi.mocked(getPanelSession).mockResolvedValue(null);
  expect((await POST(request({ type: "open", openingCents: 0 }))).status).toBe(401);
  const wrong = new Request("http://localhost/api/panel/caja", { method: "POST", headers: { origin: "http://otro.test", host: "localhost" } });
  expect((await POST(wrong)).status).toBe(403);
});

test("el precio oficial requiere sesión y un identificador válido antes de consultar BD", async () => {
  const quote = new Request("http://localhost/api/panel/caja?appointmentId=invalid");
  expect((await GET(quote)).status).toBe(400);
  vi.mocked(getPanelSession).mockResolvedValue(null);
  expect((await GET(quote)).status).toBe(401);
  expect(getDb).not.toHaveBeenCalled();
});
