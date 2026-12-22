import { beforeEach, expect, test, vi } from "vitest";
import { POST } from "./route";
import { OutsideBusinessHoursError } from "@/core/errors/domain-errors";

const mocks = vi.hoisted(() => ({ session: vi.fn(), execute: vi.fn() }));
vi.mock("@/app/panel/session", () => ({ getPanelSession: mocks.session }));
vi.mock("@/infrastructure/container", () => ({ getUseCases: () => ({ operateStation: { execute: mocks.execute } }) }));

const staffId = "20000000-0000-4000-8000-000000000001";
const other = "20000000-0000-4000-8000-000000000002";
const serviceId = "20000000-0000-4000-8000-000000000003";
const staff = { staffId, role: "STAFF", tokenVersion: 1 };
const cmd = { action: "walk-in", staffId, serviceId };

function request(data: unknown, origin = "http://localhost") {
  return new Request("http://localhost/api/panel/stations", {
    method: "POST", body: JSON.stringify(data), headers: { origin, host: "localhost", "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue(staff);
  mocks.execute.mockResolvedValue("ok");
});

test("responde 403 si el STAFF envía otra silla o el origen no es el panel", async () => {
  expect((await POST(request({ ...cmd, staffId: other }))).status).toBe(403);
  expect((await POST(request(cmd, "https://example.com"))).status).toBe(403);
  expect(mocks.execute).not.toHaveBeenCalled();
});

test("OWNER puede operar cualquier silla", async () => {
  const owner = { ...staff, role: "OWNER" };
  mocks.session.mockResolvedValue(owner);
  expect((await POST(request({ ...cmd, staffId: other }))).status).toBe(200);
  expect(mocks.execute).toHaveBeenCalledWith(owner, { ...cmd, staffId: other });
  expect((await POST(request(cmd))).status).toBe(200);
  expect(mocks.execute).toHaveBeenCalledWith(owner, cmd);
});

test("rechaza el precio y otros datos que solo controla el servidor", async () => {
  expect((await POST(request({ ...cmd, priceSnapshot: 1 }))).status).toBe(400);
  expect(mocks.execute).not.toHaveBeenCalled();
  expect((await POST(request(cmd))).status).toBe(200);
  expect(mocks.execute).toHaveBeenCalledWith(staff, cmd);
});

test.each(["OWNER", "STAFF"])("devuelve 400 con próxima apertura para %s y permite finalizar", async (role) => {
  const actor = { ...staff, role };
  mocks.session.mockResolvedValue(actor);
  const nextOpening = "Abre hoy a las 10:00";
  mocks.execute.mockRejectedValueOnce(new OutsideBusinessHoursError("Fuera de horario · " + nextOpening, nextOpening));
  const response = await POST(request(cmd));
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({
    code: "OUTSIDE_BUSINESS_HOURS", error: "Fuera de horario · " + nextOpening, nextOpeningLabel: nextOpening,
  });
  const finish = { action: "finish", staffId, appointmentId: other };
  expect((await POST(request(finish))).status).toBe(200);
  expect(mocks.execute).toHaveBeenLastCalledWith(actor, finish);
});

test("si no hay próxima apertura conserva el aviso y devuelve null", async () => {
  mocks.execute.mockRejectedValueOnce(new OutsideBusinessHoursError("Fuera de horario", null));
  const response = await POST(request(cmd));
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ code: "OUTSIDE_BUSINESS_HOURS", nextOpeningLabel: null });
});
