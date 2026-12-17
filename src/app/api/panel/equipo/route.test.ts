import { beforeEach, expect, test, vi } from "vitest";
import { POST } from "./route";
import { staffCommand } from "@/app/panel/staff-schema";

const mocks = vi.hoisted(() => ({ session: vi.fn(), db: vi.fn() }));
vi.mock("@/app/panel/session", () => ({ getPanelSession: mocks.session }));
vi.mock("@/infrastructure/db/client", () => ({ getDb: mocks.db }));

const create = { type: "profile", name: "María 2", area: "SPA", isActive: true };
const request = (data: unknown, origin = "https://barberia.example") => new Request("https://barberia.example/api/panel/equipo", {
  method: "POST", headers: { host: "barberia.example", origin }, body: JSON.stringify(data),
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue({ staffId: "staff", role: "STAFF", tokenVersion: 1 });
});

test("rechaza una acción de dueño iniciada por STAFF aunque atribuya el rol OWNER en el cuerpo", async () => {
  const response = await POST(request({ ...create, role: "OWNER" }));
  expect(response.status).toBe(403);
  expect(mocks.db).not.toHaveBeenCalled();
});

test("rechaza origen distinto antes de leer la sesión", async () => {
  const response = await POST(request(create, "https://otro.example"));
  expect(response.status).toBe(403);
  expect(mocks.session).not.toHaveBeenCalled();
});

test("solo acepta campos de perfil y nombres sin HTML", () => {
  expect(staffCommand.safeParse({ ...create, name: " Ana   Lucía " })).toMatchObject({ success: true, data: { name: "Ana Lucía" } });
  expect(staffCommand.safeParse({ ...create, name: "<script>alert(1)</script>" }).success).toBe(false);
  expect(staffCommand.safeParse({ ...create, role: "OWNER" }).success).toBe(false);
  expect(staffCommand.safeParse({ ...create, staffId: "otro" }).success).toBe(false);
});
