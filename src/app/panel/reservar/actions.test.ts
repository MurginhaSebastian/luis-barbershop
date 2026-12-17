import { beforeEach, describe, expect, test, vi } from "vitest";
import { Appointment } from "@/core/entities/appointment";
import { TimeSlot } from "@/core/entities/time-slot";
import { SlotUnavailableError } from "@/core/errors/domain-errors";
import { createPanelAppointmentAction, getPanelSlotsAction } from "./actions";

const mocks = vi.hoisted(() => ({
  requirePanelSession: vi.fn(),
  availableSlots: vi.fn(),
  execute: vi.fn(),
  findBusinessHours: vi.fn(),
  findByIds: vi.fn(),
  notifyReleased: vi.fn(),
  refresh: vi.fn(),
  afterTasks: [] as (() => Promise<void>)[],
}));

vi.mock("next/cache", () => ({ refresh: mocks.refresh }));
vi.mock("next/server", () => ({ after: (fn: () => Promise<void>) => void mocks.afterTasks.push(fn) }));
vi.mock("../session", () => ({ requirePanelSession: mocks.requirePanelSession }));
vi.mock("@/infrastructure/container", () => ({
  getUseCases: () => ({
    bookFromPanel: { availableSlots: mocks.availableSlots, execute: mocks.execute },
    schedule: { findBusinessHours: mocks.findBusinessHours },
    barbers: { findByIds: mocks.findByIds },
    bookingConfirmation: { notifyReleased: mocks.notifyReleased },
  }),
}));

const SERVICE = "10000000-0000-4000-8000-000000000001";
const BARBER = "20000000-0000-4000-8000-000000000001";

function formOf(entries: Record<string, string | string[]>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) {
    for (const item of [v].flat()) f.append(k, item);
  }
  return f;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.afterTasks.length = 0;
  mocks.requirePanelSession.mockResolvedValue(undefined);
  mocks.findBusinessHours.mockResolvedValue([{ openMinute: 540, closeMinute: 1200 }]);
  mocks.findByIds.mockResolvedValue([{ id: BARBER, name: "Luis", active: true }]);
});

describe("getPanelSlotsAction", () => {
  test("exige sesión del panel antes de consultar", async () => {
    mocks.requirePanelSession.mockRejectedValueOnce(new Error("REDIRECT /panel/entrar"));
    await expect(getPanelSlotsAction({ serviceIds: [SERVICE], barberId: null, date: "2026-11-10" })).rejects.toThrow("REDIRECT");
    expect(mocks.availableSlots).not.toHaveBeenCalled();
  });

  test("devuelve las horas libres verificadas en ISO", async () => {
    const start = new Date("2026-11-10T15:00:00.000Z");
    mocks.availableSlots.mockResolvedValueOnce({ slots: [TimeSlot.ofMinutes(start, 45)], closed: false });
    const res = await getPanelSlotsAction({ serviceIds: [SERVICE], barberId: BARBER, date: "2026-11-10" });
    expect(res.slots).toEqual(["2026-11-10T15:00:00.000Z"]);
    expect(res.closed).toBe(false);
  });
});

describe("createPanelAppointmentAction", () => {
  test("exige autorización OWNER antes de procesar una reserva manual", async () => {
    mocks.requirePanelSession.mockRejectedValueOnce(new Error("NEXT_HTTP_ERROR_FALLBACK;403"));
    await expect(createPanelAppointmentAction({ status: "idle" }, new FormData())).rejects.toThrow(";403");
    expect(mocks.requirePanelSession).toHaveBeenCalledWith({ mutation: true, forbiddenForStaff: true });
    expect(mocks.execute).not.toHaveBeenCalled();
  });
  test("exige sesión del panel antes de crear una cita", async () => {
    mocks.requirePanelSession.mockRejectedValueOnce(new Error("REDIRECT /panel/entrar"));
    await expect(
      createPanelAppointmentAction(
        { status: "idle" },
        formOf({ barberId: BARBER, serviceIds: [SERVICE], name: "Carlos", phone: "", start: "2026-11-10T15:00:00.000Z" }),
      ),
    ).rejects.toThrow("REDIRECT");
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  test("guarda la cita confirmada con celular opcional vacío y refresca el panel", async () => {
    const appointment = Appointment.bookConfirmed({
      id: "a1",
      barberId: BARBER,
      customerId: "c1",
      customerName: "Carlos",
      start: new Date("2026-11-10T15:00:00.000Z"),
      services: [{ serviceId: SERVICE, name: "Fade", durationMinutes: 45, priceCents: 3500 }],
      products: [],
    });
    mocks.execute.mockResolvedValueOnce({ appointment, barberName: "Luis", displaced: [] });

    const res = await createPanelAppointmentAction(
      { status: "idle" },
      formOf({ barberId: "cualquiera", serviceIds: [SERVICE], name: "Carlos", phone: "", start: "2026-11-10T15:00:00.000Z" }),
    );
    expect(res).toEqual({
      status: "ok",
      start: "2026-11-10T15:00:00.000Z",
      date: "2026-11-10",
      barberName: "Luis",
      customerName: "Carlos",
      services: ["Fade"],
      totalCents: 3500,
    });
    expect(mocks.execute).toHaveBeenCalledWith({
      barberId: null,
      serviceIds: [SERVICE],
      start: new Date("2026-11-10T15:00:00.000Z"),
      customer: { name: "Carlos", phone: undefined },
    });
    expect(mocks.refresh).toHaveBeenCalled();
  });

  test("traduce SlotUnavailableError marcando slotTaken y rechaza celulares inválidos", async () => {
    const bad = await createPanelAppointmentAction(
      { status: "idle" },
      formOf({ barberId: BARBER, serviceIds: [SERVICE], name: "Carlos", phone: "123", start: "2026-11-10T15:00:00.000Z" }),
    );
    expect(bad).toMatchObject({ status: "error" });
    expect(mocks.execute).not.toHaveBeenCalled();

    mocks.execute.mockRejectedValueOnce(new SlotUnavailableError());
    const taken = await createPanelAppointmentAction(
      { status: "idle" },
      formOf({ barberId: BARBER, serviceIds: [SERVICE], name: "Carlos", phone: "987654321", start: "2026-11-10T15:00:00.000Z" }),
    );
    expect(taken).toMatchObject({ status: "error", slotTaken: true });
  });
});
