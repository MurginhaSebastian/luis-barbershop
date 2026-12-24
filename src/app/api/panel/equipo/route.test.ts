import { beforeEach, expect, test, vi } from "vitest";
import { POST } from "./route";
import { staffCommand, staffPinCommandForRole } from "@/app/panel/staff-schema";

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
  expect(staffCommand.safeParse({ ...create, areas: ["SPA", "BARBERIA"] }).success).toBe(true);
  expect(staffCommand.safeParse({ ...create, areas: [] }).success).toBe(false);
  expect(staffCommand.safeParse({ ...create, areas: ["BARBERIA"] }).success).toBe(false);
});

test.each([
  { role: "OWNER" as const, correct: "504932", wrong: "5049" },
  { role: "STAFF" as const, correct: "5049", wrong: "504932" },
])("Zod exige un PIN manual para el rol objetivo $role", ({ role, correct, wrong }) => {
  const command = { type: "pin", id: "00000000-0000-4000-8000-000000000001", method: "password", credential: "prueba" };
  const schema = staffPinCommandForRole(role);
  expect(schema.safeParse({ ...command, pin: correct }).success).toBe(true);
  expect(schema.safeParse({ ...command, pin: wrong }).success).toBe(false);
  expect(schema.safeParse({ ...command, pin: "50493" }).success).toBe(false);
  expect(schema.safeParse({ ...command, role }).success).toBe(false);
  expect(schema.safeParse(command).success).toBe(false);
  expect(staffCommand.safeParse(command).success).toBe(false);
});

test("el permiso independiente exige propietario y campos explícitos", async () => {
  const command = { type: "permission", id: "00000000-0000-4000-8000-000000000001", permission: "allowStaffDeleteWaiting", allowed: false };
  expect(staffCommand.safeParse(command).success).toBe(true);
  expect(staffCommand.safeParse({ ...command, permission: "role" }).success).toBe(false);
  expect(staffCommand.safeParse({ ...command, allowed: "false" }).success).toBe(false);
  expect((await POST(request(command))).status).toBe(403);
});
