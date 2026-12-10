import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { GET } from "./route";

const { run, after, recover } = vi.hoisted(() => ({ run: vi.fn(), after: vi.fn(), recover: vi.fn() }));
vi.mock("next/server", () => ({ after }));
vi.mock("@/infrastructure/container", () => ({
  getUseCases: () => ({ confirmationCycle: { run } }),
  getWhatsAppConfig: () => ({}),
  getWhatsAppInbox: () => ({ recover }),
}));

const call = (authorization?: string) =>
  GET(new Request("https://barberia.example/api/cron/vencer", { headers: authorization ? { authorization } : {} }));

beforeEach(() => {
  after.mockClear();
  recover.mockReset().mockResolvedValue(undefined);
  vi.stubEnv("CRON_SECRET", "secreto-del-cron");
  run.mockReset().mockResolvedValue({ reminded: 1, atRisk: 1, expired: 2, completed: 3, failed: 0 });
});
afterEach(() => vi.unstubAllEnvs());

test("con el secreto corre el ciclo y dice qué hizo", async () => {
  const response = await call("Bearer secreto-del-cron");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ reminded: 1, atRisk: 1, expired: 2, completed: 3, failed: 0 });
  expect(recover).not.toHaveBeenCalled();
  await after.mock.calls[0][0]();
  expect(recover).toHaveBeenCalledOnce();
});

test.each([
  ["sin cabecera", undefined],
  ["con otro secreto", "Bearer otro"],
  ["sin el prefijo", "secreto-del-cron"],
])("%s no hace nada", async (_, header) => {
  expect((await call(header)).status).toBe(401);
  expect(run).not.toHaveBeenCalled();
  expect(after).not.toHaveBeenCalled();
});

test("sin CRON_SECRET configurado no lo puede llamar nadie", async () => {
  vi.stubEnv("CRON_SECRET", "");
  expect((await call("Bearer ")).status).toBe(401);
  expect(run).not.toHaveBeenCalled();
});
