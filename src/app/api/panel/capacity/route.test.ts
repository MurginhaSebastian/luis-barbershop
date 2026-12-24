import { beforeEach, expect, test, vi } from "vitest";
import { POST } from "./route";

const mocks = vi.hoisted(() => ({ session: vi.fn(), pause: vi.fn(), resume: vi.fn() }));
vi.mock("@/app/panel/session", () => ({ getPanelSession: mocks.session }));
vi.mock("@/infrastructure/db/client", () => ({ getDb: () => ({}) }));
vi.mock("@/infrastructure/db/repositories/capacity-repository", () => ({
  DrizzleCapacityRepository: class { pause = mocks.pause; resume = mocks.resume; },
}));
const staffId = "20000000-0000-4000-8000-000000000001";
function request(data: unknown, origin = "http://localhost") {
  return new Request("http://localhost/api/panel/capacity", {
    method: "POST", body: JSON.stringify(data), headers: { origin, host: "localhost", "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue({ staffId, role: "STAFF", tokenVersion: 1 });
});

test("STAFF no puede cambiar cupos y OWNER debe usar el origen del panel", async () => {
  expect((await POST(request({ action: "pause", staffId }))).status).toBe(403);
  mocks.session.mockResolvedValue({ staffId, role: "OWNER", tokenVersion: 1 });
  expect((await POST(request({ action: "pause", staffId: null }, "https://example.com"))).status).toBe(403);
  expect(mocks.pause).not.toHaveBeenCalled();
});

test("OWNER puede pausar y reanudar una silla o todo el local", async () => {
  mocks.session.mockResolvedValue({ staffId, role: "OWNER", tokenVersion: 1 });
  expect((await POST(request({ action: "pause", staffId, fromTime: "18:00", toTime: "19:00" }))).status).toBe(200);
  expect(mocks.pause).toHaveBeenCalledWith(expect.objectContaining({ staffId, fromTime: "18:00", toTime: "19:00" }), expect.any(Date));
  expect((await POST(request({ action: "pause", staffId: null }))).status).toBe(200);
  expect(mocks.pause).toHaveBeenLastCalledWith(expect.objectContaining({ staffId: null }), expect.any(Date));
  expect((await POST(request({ action: "resume", staffId: null }))).status).toBe(200);
  expect(mocks.resume).toHaveBeenCalledWith(null, expect.any(Date));
});
