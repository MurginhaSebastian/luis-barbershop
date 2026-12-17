import { beforeEach, expect, test, vi } from "vitest";
import { POST } from "./route";

const mocks = vi.hoisted(() => ({ consume: vi.fn(), execute: vi.fn(), start: vi.fn() }));
vi.mock("@/app/panel/session", () => ({ startPanelSession: mocks.start }));
vi.mock("@/infrastructure/db/client", () => ({ getDb: () => ({}) }));
vi.mock("@/infrastructure/auth/session", () => ({ getPanelConfig: () => ({ sessionSecret: "secreto" }) }));
vi.mock("@/infrastructure/auth/pin-rate-limit", () => ({ consumePinAttempt: mocks.consume, panelClientIp: () => "192.0.2.1" }));
vi.mock("@/application/use-cases/staff/authenticate-staff", () => ({ AuthenticateStaffUseCase: class { execute = mocks.execute; } }));

const request = (data: object) => new Request("https://barberia.example/api/panel/pin", {
  method: "POST", headers: { host: "barberia.example", origin: "https://barberia.example" }, body: JSON.stringify(data),
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.consume.mockResolvedValue(0);
});

test("devuelve HTTP 429 y Retry-After antes de verificar el PIN bloqueado por IP", async () => {
  mocks.consume.mockResolvedValueOnce(120);
  const result = await POST(request({ slug: "keyler", pin: "5049" }));
  expect(result.status).toBe(429);
  expect(result.headers.get("retry-after")).toBe("120");
  expect(mocks.execute).not.toHaveBeenCalled();
  expect(mocks.start).not.toHaveBeenCalled();
});

test("acepta el rol únicamente de la sesión verificada", async () => {
  expect((await POST(request({ slug: "keyler", pin: "5049", role: "OWNER" }))).status).toBe(400);
  const account = { staffId: "keyler", role: "STAFF", tokenVersion: 2 };
  mocks.execute.mockResolvedValueOnce(account);
  const result = await POST(request({ slug: "keyler", pin: "5049" }));
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({ next: "/panel/mi-silla" });
  expect(mocks.start).toHaveBeenCalledExactlyOnceWith("secreto", account);
});
