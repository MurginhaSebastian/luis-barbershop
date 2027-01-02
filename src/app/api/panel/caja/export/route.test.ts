import { expect, it, vi } from "vitest";
import { getPanelSession, requireOwner } from "@/app/panel/session";
import { getDb } from "@/infrastructure/db/client";
import { GET } from "./route";

vi.mock("@/app/panel/session", () => ({ getPanelSession: vi.fn(), requireOwner: vi.fn() }));
vi.mock("@/infrastructure/db/client", () => ({ getDb: vi.fn() }));
vi.mock("../read-dashboard", () => ({
  paymentRows: () => [], expenseRows: () => [], readClosedSessions: () => [],
}));

const owner = {
  staffId: "a", name: "Ana", slug: "ana", area: "SPA", isActive: true, tokenVersion: 1, role: "OWNER",
} as const;
const request = (month: string) => GET(new Request("http://localhost/api/panel/caja/export?month=" + month));

it("deniega STAFF antes de leer movimientos", async () => {
  vi.mocked(getPanelSession).mockResolvedValueOnce({ ...owner, role: "STAFF" });
  expect((await request("2026-12")).status).toBe(403);
  expect(getDb).not.toHaveBeenCalled();
});

it.each(["2026-13", "2026-1", "", "2026-10&month=2026-11"])("rechaza mes inválido o ambiguo %s", async month => {
  vi.mocked(getPanelSession).mockResolvedValueOnce(owner);
  expect((await request(month)).status).toBe(400);
});

it("descarga Excel para OWNER con BOM UTF-8, separador y nombre mensual", async () => {
  vi.mocked(getPanelSession).mockResolvedValueOnce(owner);
  vi.mocked(requireOwner).mockClear().mockResolvedValueOnce(owner);
  const response = await request("2026-12");
  expect(requireOwner).toHaveBeenCalledOnce();
  expect(response.status).toBe(200);
  expect(response.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
  expect(response.headers.get("Content-Disposition")).toBe('attachment; filename="reporte-caja-2026-12.csv"');
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  const bytes = Buffer.from(await response.arrayBuffer());
  expect(bytes.toString("utf8").startsWith("\uFEFFsep=,\r\n")).toBe(true);
  expect(bytes.toString("utf8")).toContain("Resumen 2026-12");
});
