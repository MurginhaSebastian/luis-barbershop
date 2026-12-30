import { beforeEach, describe, expect, test, vi } from "vitest";
import type { IAppointmentRepository } from "@/application/ports/repositories/appointment-repository";
import { shopIso } from "@/application/shop-time";
import { Appointment, AppointmentStatus } from "@/core/entities/appointment";
import type { Barber, Service } from "@/core/entities/catalog";
import type { BookingConfirmation } from "@/core/entities/confirmation";
import type { Customer } from "@/core/entities/customer";
import { SlotUnavailableError } from "@/core/errors/domain-errors";
import type { TimeSlot } from "@/core/entities/time-slot";
import { DEFAULT_SITE_SETTINGS } from "@/core/entities/site";
import { BookingConfirmationUseCase } from "../booking/booking-confirmation";
import { BookGroupUseCase } from "../booking/book-group";
import { CreateAppointmentUseCase } from "../booking/create-appointment";
import { GetAvailableSlotsUseCase } from "../booking/get-available-slots";
import { BotToolExecutor, type AppointmentProposal, type ToolContext } from "./bot-tool-executor";
import { botToolDefinitions } from "./bot-tools";

// Datos ficticios. Jueves 2026-11-12, la barbería abre de 10:00 a 13:00 en Lima.
const lima = (hhmm: string, date = "2026-11-12") => new Date(`${date}T${hhmm}:00-05:00`);
const NOW = lima("08:00");
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const CORTE = id(1);
const CEJAS = id(2);
const RETIRADO = id(3);
const LUIS = id(11);
const ANA = id(12);
const ME = "51900000001";
const OTHER = "51900000002";

function makeWorld() {
  const services: Service[] = [
    { id: CORTE, name: "Corte", durationMinutes: 30, priceCents: 3000, active: true },
    { id: CEJAS, name: "Cejas", durationMinutes: 15, priceCents: 1000, active: true },
    { id: RETIRADO, name: "Retirado", durationMinutes: 30, priceCents: 1000, active: false },
  ];
  const barbers: Barber[] = [
    { id: LUIS, name: "Luis", active: true },
    { id: ANA, name: "Ana", active: true },
  ];
  const customers: Customer[] = [
    { id: id(21), name: "Pedro", phone: ME },
    { id: id(22), name: "Otro", phone: OTHER },
  ];
  const appointments = new Map<string, Appointment>();
  const reminded = new Set<string>();
  const confirmations: BookingConfirmation[] = [];
  const clock = { now: NOW };
  const sendTemplate = vi.fn<(phone: string, template: string, parameters: readonly string[]) => Promise<void>>(async () => {});
  const report = { sent: 1, removed: 0, failed: 0 };
  const push = {
    notifyNewBooking: vi.fn<(a: Appointment) => Promise<typeof report>>(async () => report),
    notifyConfirmed: vi.fn<(a: Appointment) => Promise<typeof report>>(async () => report),
    notifyCancelled: vi.fn<(a: Appointment) => Promise<typeof report>>(async () => report),
  };

  const appointmentRepo: IAppointmentRepository = {
    findById: async (key) => appointments.get(key) ?? null,
    findInRange: async (range) => [...appointments.values()].filter((a) => a.slot.overlaps(range)),
    findByStatusFrom: async (status, from) => [...appointments.values()].filter((a) => a.status === status && a.slot.end > from),
    findByBarberInRange: async (barberId, range) =>
      [...appointments.values()].filter((a) => a.barberId === barberId && a.slot.overlaps(range)),
    findByCustomerFrom: async (customerId, from) =>
      [...appointments.values()].filter((a) => a.customerId === customerId && a.slot.end > from),
    save: async (a, displacing = []) => {
      for (const d of displacing) {
        if (appointments.get(d.id)?.status !== AppointmentStatus.AT_RISK) throw new SlotUnavailableError();
        appointments.set(d.id, d.changeStatus(AppointmentStatus.EXPIRED));
      }
      appointments.set(a.id, a);
    },
    updateStatus: async (a, expected) => {
      if (appointments.get(a.id)?.status !== expected) return false;
      appointments.set(a.id, a);
      return true;
    },
    claimReminder: async (key) => {
      if (reminded.has(key) || appointments.get(key)?.status !== AppointmentStatus.PENDING) return false;
      reminded.add(key);
      return true;
    },
    releaseReminder: async (key) => {
      reminded.delete(key);
    },
  };

  const deps = {
    services: {
      findByIds: async (ids: readonly string[]) => services.filter((s) => ids.includes(s.id)),
      findAllActive: async () => services.filter((s) => s.active),
      findAll: async () => services,
      save: async () => {},
    },
    barbers: {
      findById: async (key: string) => barbers.find((b) => b.id === key) ?? null,
      findByIds: async (ids: readonly string[]) => barbers.filter((b) => ids.includes(b.id)),
      findAllActive: async () => barbers.filter((b) => b.active),
      findAll: async () => barbers,
      save: async () => {},
    },
    products: { findByIds: async () => [], findAllActive: async () => [], findAll: async () => [], save: async () => {} },
    customers: {
      findByIds: async (ids: readonly string[]) => customers.filter((c) => ids.includes(c.id)),
      findByPhone: async (phone: string) => customers.find((c) => c.phone === phone) ?? null,
      save: async (c: Customer) => {
        customers.push(c);
        return c;
      },
    },
    schedule: {
      findBusinessHours: async (weekday: number) => (weekday === 4 ? [{ openMinute: 600, closeMinute: 780 }] : []),
      findBlocks: async (): Promise<TimeSlot[]> => [],
      saveBusinessHours: async () => {},
      findBlocksFrom: async () => [],
      addBlock: async () => {},
      removeBlock: async () => {},
    },
    appointments: appointmentRepo,
    confirmations: {
      save: async (c: BookingConfirmation) => void confirmations.push(c),
      findByCode: async (code: string) => confirmations.filter((c) => c.code === code),
      findByAppointments: async (ids: readonly string[]) => confirmations.filter((c) => ids.includes(c.appointmentId)),
    },
    siteSettings: { get: async () => DEFAULT_SITE_SETTINGS, save: async () => {} },
    messaging: { sendText: async () => {}, sendTemplate },
    confirmationNumber: "51911111111",
    now: () => clock.now,
    randomBytes: (n: number) => new Uint8Array(n),
  };
  const book = (key: string, phone: string, start: Date, status: AppointmentStatus = AppointmentStatus.PENDING) => {
    const customer = customers.find((c) => c.phone === phone)!;
    const a = Appointment.book({
      id: key,
      barberId: LUIS,
      customerId: customer.id,
      customerName: customer.name,
      start,
      bookedAt: new Date("2026-11-01T00:00:00Z"),
      services: [{ serviceId: CORTE, name: "Corte", durationMinutes: 30, priceCents: 3000 }],
      products: [],
    });
    appointments.set(key, Appointment.restore({ ...a, status }));
  };
  const executor = (moveIfCurrent?: (original: Appointment, target: TimeSlot) => Promise<boolean>, closeDueTurns?: (now: Date, staffId?: string) => Promise<number>) => {
    const availability = new GetAvailableSlotsUseCase({ ...deps, closeDueTurns });
    return new BotToolExecutor({
      ...deps,
      availability,
      moveIfCurrent,
      booking: new CreateAppointmentUseCase(deps),
      groupBooking: new BookGroupUseCase({ ...deps, saveMany: async (entries) => {
        for (const { appointment, displacing } of entries) await appointmentRepo.save(appointment, displacing);
        return entries.map(({ appointment }) => appointment);
      } }),
      confirmation: new BookingConfirmationUseCase(deps),
      push,
    });
  };
  return { deps, appointments, reminded, confirmations, clock, sendTemplate, push, book, executor };
}

let w: ReturnType<typeof makeWorld>;
let bot: BotToolExecutor;
// Un solo reloj para el contexto y para los casos de uso: si no, la regla de 35 min y "futuras" no coinciden.
const me = (): ToolContext => ({ verifiedPhone: ME, now: w.clock.now });
const call = (name: string, args: unknown = {}, context = me()) => bot.executeTool({ name, arguments: args }, context);
const at = (hhmm: string) => {
  w.clock.now = lima(hhmm);
};
const statusOf = (key: string) => w.appointments.get(key)?.status;

beforeEach(() => {
  w = makeWorld();
  bot = w.executor();
});

describe("listar_catalogo_y_mis_citas", () => {
  test("devuelve solo las citas vigentes del número, sin catálogo ni profesionales", async () => {
    w.book(id(31), ME, lima("11:00"));
    w.book(id(32), ME, lima("12:00"), AppointmentStatus.CANCELLED);
    w.book(id(33), OTHER, lima("10:00"));
    const result = await call("listar_catalogo_y_mis_citas");
    expect(result).toEqual({
      ok: true,
      data: {
        myActiveAppointments: [
          {
            id: id(31),
            startTime: "2026-11-12T11:00:00-05:00",
            endTime: "2026-11-12T11:30:00-05:00",
            when: expect.stringContaining("11:00"),
            status: "PENDING",
            barberName: "Luis",
            barberId: LUIS,
            serviceIds: [CORTE],
            createdAt: "2026-11-01T00:00:00.000Z",
            pendingService: false,
            durationMinutes: 30,
            price: "S/ 30",
            services: ["Corte"],
          },
        ],
      },
    });
    // Nada de otros clientes ni datos internos.
    expect(JSON.stringify(result)).not.toMatch(/5190000000|Otro|customerId/);
  });

  test("un número que nunca reservó no tiene citas", async () => {
    const result = await call("listar_catalogo_y_mis_citas", {}, { verifiedPhone: "51911111111", now: NOW });
    expect(result).toMatchObject({ ok: true, data: { myActiveAppointments: [] } });
  });
});

test("el bot ofrece un grupo completo y lo reserva después de la confirmación", async () => {
  const group = { area: "barberia", mode: "sequential", people: [{ serviceId: CORTE }, { serviceId: null }] };
  const availability = await call("consultar_huecos_grupales", { group, barberId: LUIS, date: "2026-11-12" });
  expect(availability).toMatchObject({ ok: true, data: { options: expect.any(Array) } });
  const args = { customerName: "Pedro", serviceIds: [CORTE], group, barberId: LUIS, startTime: shopIso(lima("10:00")) };
  const proposal = await call("reservar_cita", args, { ...me(), prepareBooking: true });
  expect(proposal).toMatchObject({ ok: false, error: "BOOKING_OFFER" });
  expect(w.appointments.size).toBe(0);
  if (proposal.ok) throw new Error("Propuesta inesperada");
  const confirmed = await call("reservar_cita", (proposal.data as { booking: unknown }).booking);
  expect(confirmed).toMatchObject({ ok: true, data: { group: expect.any(Array) } });
  const saved = [...w.appointments.values()];
  expect(saved).toHaveLength(2);
  expect(saved[0].groupId).toBe(saved[1].groupId);
  expect(saved[0].slot.end).toEqual(saved[1].slot.start);
  expect(saved[1].isServicePendingDefinition).toBe(true);
  const other = await call("listar_catalogo_y_mis_citas", {}, { verifiedPhone: OTHER, now: NOW });
  expect(other).toMatchObject({ ok: true, data: { myActiveAppointments: [] } });
});

describe("consultar_huecos_dinamicos", () => {
  test("sin servicio usa la duración real del corte base de Barbería sin crear cita", async () => {
    w.deps.schedule.findBusinessHours = async () => [{ openMinute: 1080, closeMinute: 1200 }];
    const result = await call("consultar_huecos_dinamicos", { date: "2026-11-12", time: "19:00", limit: 2 });
    expect(result).toMatchObject({ ok: true, data: { totalDurationMinutes: 45, slots: [{ time: "19:00" }, { time: "18:30" }] } });
    expect(w.appointments.size).toBe(0);
  });
  test("la duración es la suma de los servicios y las horas van en hora de Lima con su desfase", async () => {
    w.book(id(31), OTHER, lima("10:00"));
    const result = await call("consultar_huecos_dinamicos", { serviceIds: [CORTE, CEJAS], date: "2026-11-12", barberId: LUIS });
    expect(result).toMatchObject({ ok: true, data: { date: "2026-11-12", totalDurationMinutes: 45 } });
    const { slots } = (result as { data: { slots: { startTime: string; time: string }[] } }).data;
    // 10:30 justo al terminar la cita de 10:00; devuelve hasta tres opciones.
    expect(slots.map((s) => s.time)).toEqual(["10:30", "11:00", "11:30"]);
    expect(slots[0].startTime).toBe("2026-11-12T10:30:00-05:00");
  });

  type FranjaData = { slots: { time: string }[]; noSlotsInFranja?: boolean; otherSlots?: { time: string }[] };
  const franja = async (value: "manana" | "tarde") =>
    ((await call("consultar_huecos_dinamicos", { serviceIds: [CORTE], date: "2026-11-12", barberId: LUIS, franja: value })) as { data: FranjaData }).data;

  test("franja: con horas solo de mañana, pedir tarde dice que no hay y ofrece las de la mañana aparte", async () => {
    const afternoon = await franja("tarde");
    expect(afternoon.slots).toEqual([]);
    expect(afternoon.noSlotsInFranja).toBe(true);
    expect(afternoon.otherSlots?.map((s) => s.time)).toEqual(["10:00", "10:30", "11:00"]);
    const morning = await franja("manana");
    expect(morning.slots.map((s) => s.time)).toEqual(["10:00", "10:30", "11:00"]);
    expect(morning.noSlotsInFranja).toBeUndefined();
  });

  test("franja: con horas de mañana y tarde, cada franja trae solo las suyas", async () => {
    w.deps.schedule.findBusinessHours = async () => [{ openMinute: 600, closeMinute: 1080 }];
    const afternoon = await franja("tarde");
    expect(afternoon.slots[0].time).toBe("13:00");
    expect(afternoon.slots.map((s) => s.time)).toEqual(["13:00", "13:30", "14:00"]);
    expect(afternoon.noSlotsInFranja).toBeUndefined();
    const morning = await franja("manana");
    expect(morning.slots[0].time).toBe("10:00");
    expect(morning.slots.map((s) => s.time)).toEqual(["10:00", "10:30", "11:00"]);
  });

  test("prioriza la hora exacta de la tarde y limita la oferta a dos opciones", async () => {
    w.deps.schedule.findBusinessHours = async () => [{ openMinute: 600, closeMinute: 1140 }];
    const result = await call("consultar_huecos_dinamicos", { serviceIds: [CORTE], date: "2026-11-12", time: "14:30", limit: 2 });
    expect(result).toMatchObject({ ok: true, data: { slots: [
      { time: "14:30", startTime: "2026-11-12T14:30:00-05:00" }, { time: "14:00" },
    ] } });
  });

  test("sin barbero es sin preferencia: cualquiera libre", async () => {
    w.book(id(31), OTHER, lima("10:00"));
    const result = await call("consultar_huecos_dinamicos", { serviceIds: [CORTE], date: "2026-11-12" });
    expect((result as { data: { slots: { time: string }[] } }).data.slots[0].time).toBe("10:00");
  });

  test("barbero lleno: alternatives con otro barbero y como mucho 3 horas reservables; con horas no hay alternatives", async () => {
    const day = ["10:00", "10:30", "11:00", "11:30", "12:00", "12:30"];
    day.forEach((h, i) => w.book(id(40 + i), OTHER, lima(h)));
    const full = (await call("consultar_huecos_dinamicos", { serviceIds: [CORTE], date: "2026-11-12", barberId: LUIS })) as {
      data: { slots: unknown[]; alternatives: { otherBarbers: { barberId: string; slots: { startTime: string }[] }[]; nextFree: unknown } };
    };
    expect(full.data.slots).toEqual([]);
    const [ana] = full.data.alternatives.otherBarbers;
    expect(ana.barberId).toBe(ANA);
    expect(ana).toMatchObject({ requiresProfessionalConfirmation: true });
    expect(full.data).toMatchObject({ requestedBarberId: LUIS });
    expect(ana.slots).toHaveLength(3);
    expect(ana.slots[0].startTime).toBe("2026-11-12T10:00:00-05:00");
    expect(full.data.alternatives.nextFree).toBeNull();
    const free = (await call("consultar_huecos_dinamicos", { serviceIds: [CORTE], date: "2026-11-12", barberId: ANA })) as { data: object };
    expect(free.data).not.toHaveProperty("alternatives");
  });

  test("WALK_IN ocupa la hora solicitada aunque queden otros huecos; alternativas solo del área principal", async () => {
    const spa = { id: id(13), name: "Profesional Spa", active: true, areas: ["spa", "barberia"] as Barber["areas"] };
    const inactive = { id: id(14), name: "Inactivo", active: false };
    const active = await w.deps.barbers.findAllActive();
    vi.spyOn(w.deps.barbers, "findAllActive").mockResolvedValue([...active, spa, inactive]);
    w.book(id(67), OTHER, lima("10:00"));
    const reservation = w.appointments.get(id(67))!;
    w.appointments.set(id(67), Appointment.restore({ ...reservation, source: "WALK_IN", status: AppointmentStatus.IN_PROGRESS, startedAt: lima("10:18") }));
    at("10:20");
    const args = { serviceIds: [CORTE], date: "2026-11-12", barberId: LUIS, time: "10:30" };
    const result = await call("consultar_huecos_dinamicos", args);
    expect(result).toMatchObject({ ok: true, data: { requestedTimeAvailable: false, requestedBarberId: LUIS,
      alternatives: { otherBarbers: [{ barberId: ANA, requiresProfessionalConfirmation: true, slots: expect.arrayContaining([{ startTime: shopIso(lima("10:30")), time: "10:30" }]) }] } } });
    const data = (result as { data: { slots: { time: string }[] } }).data;
    expect(data.slots.map((slot) => slot.time)).not.toContain("10:30");
    expect(data.slots.length).toBeGreaterThan(0);
    expect(await call("reservar_cita", { ...args, startTime: shopIso(lima("10:30")), customerName: "Pedro" }, { ...me(), prepareBooking: true })).toMatchObject({ ok: false });
    w.appointments.set(id(67), Appointment.restore({ ...reservation, status: AppointmentStatus.COMPLETED }));
    expect(await call("consultar_huecos_dinamicos", args)).toMatchObject({ ok: true, data: { requestedTimeAvailable: true } });
  });

  test("un corte que superó su estimación libera los huecos posteriores", async () => {
    w.book(id(68), OTHER, lima("10:00"));
    const reservation = w.appointments.get(id(68))!;
    w.appointments.set(id(68), Appointment.restore({ ...reservation, status: AppointmentStatus.IN_PROGRESS, source: "WALK_IN", startedAt: lima("10:00") }));
    at("10:51");
    const args = { serviceIds: [CORTE], date: "2026-11-12", barberId: LUIS, time: "11:00" };
    expect(await call("consultar_huecos_dinamicos", args)).toMatchObject({ ok: true, data: { requestedTimeAvailable: true } });
    w.appointments.set(id(68), Appointment.restore({ ...reservation, status: AppointmentStatus.COMPLETED }));
    expect(await call("consultar_huecos_dinamicos", args)).toMatchObject({ ok: true, data: { requestedTimeAvailable: true } });
  });

  test("autocierre antes de consultar huecos, sin bloquear dos veces ni mezclar áreas", async () => {
    const spa = { id: id(88), name: "Spa", active: true, areas: ["spa"] as Barber["areas"] };
    const active = await w.deps.barbers.findAllActive();
    vi.spyOn(w.deps.barbers, "findAllActive").mockResolvedValue([...active, spa]);
    w.book(id(89), OTHER, lima("10:00"), AppointmentStatus.IN_PROGRESS);
    const turn = w.appointments.get(id(89))!;
    const closeDue = vi.fn(async () => {
      w.appointments.set(turn.id, Appointment.restore({ ...turn, status: AppointmentStatus.COMPLETED, autoClosed: true, needsServiceAssignment: true }));
      return 1;
    });
    bot = w.executor(undefined, closeDue);
    at("10:51");
    const result = await call("consultar_huecos_dinamicos", { serviceIds: [CORTE], barberId: LUIS, date: "2026-11-12", time: "11:00" });
    expect(result).toMatchObject({ ok: true, data: { requestedTimeAvailable: true } });
    expect(closeDue).toHaveBeenCalledTimes(1);
    expect(closeDue).toHaveBeenCalledWith(w.clock.now, LUIS);
    expect(w.appointments.get(turn.id)?.needsServiceAssignment).toBe(true);
  });

  test("un servicio retirado es un error de negocio que el modelo puede explicar", async () => {
    expect(await call("consultar_huecos_dinamicos", { serviceIds: [RETIRADO], date: "2026-11-12" })).toMatchObject({
      ok: false,
      error: "DOMAIN_ERROR",
    });
  });
});

describe("lo que manda el modelo no es de fiar", () => {
  test.each([
    ["sin servicios", { serviceIds: [], date: "2026-11-12" }],
    ["un id que no es uuid", { serviceIds: ["corte"], date: "2026-11-12" }],
    ["una fecha mal escrita", { serviceIds: [CORTE], date: "12/11/2026" }],
    ["sin argumentos", undefined],
  ])("%s: argumentos inválidos", async (_, args) => {
    expect(await call("consultar_huecos_dinamicos", args)).toMatchObject({ ok: false, error: "INVALID_ARGUMENTS" });
  });

  test("una herramienta que no existe", async () => {
    expect(await call("borrar_base", {})).toMatchObject({ ok: false, error: "UNKNOWN_TOOL" });
    expect(await call("toString", {})).toMatchObject({ ok: false, error: "UNKNOWN_TOOL" });
  });

  test("ninguna herramienta deja al modelo elegir el celular", () => {
    const definitions = botToolDefinitions();
    expect(definitions.map((d) => d.name)).toContain("consultar_huecos_dinamicos");
    expect(JSON.stringify(definitions)).not.toMatch(/phone|celular|telefono/i);
    expect(JSON.stringify(definitions)).not.toContain("\"pattern\"");
  });

  test("la herramienta de derivación devuelve una respuesta fija sin parámetros", async () => {
    expect(await call("derivar_a_luis", {})).toEqual({ ok: false, error: "HUMAN_HANDOFF", message: "Listo, ya le pasé tu chat a Luis. En breve te responde personalmente." });
  });
});

describe("aviso de que no podrá asistir hoy", () => {
  test("cancela solo su cita de hoy y conserva su reserva de mañana y la de otro número", async () => {
    w.book(id(31), ME, lima("11:00"));
    w.book(id(32), ME, lima("11:00", "2026-11-13"));
    w.book(id(33), OTHER, lima("12:00"));
    const context = { ...me(), todayOnly: true };
    expect(await call("cancelar_cita", { appointmentId: id(33) }, context)).toMatchObject({ ok: false });
    expect(await call("cancelar_cita", {}, context)).toMatchObject({ ok: true, data: { appointmentId: id(31) } });
    expect(await call("cancelar_cita", {}, context)).toMatchObject({ ok: false });
    expect(statusOf(id(31))).toBe(AppointmentStatus.CANCELLED);
    expect(statusOf(id(32))).toBe(AppointmentStatus.PENDING);
    expect(statusOf(id(33))).toBe(AppointmentStatus.PENDING);
  });

  test("si tiene dos citas hoy, no cancela sin aclarar cuál", async () => {
    w.book(id(31), ME, lima("11:00"));
    w.book(id(32), ME, lima("12:00"));
    expect(await call("cancelar_cita", {}, { ...me(), todayOnly: true })).toMatchObject({
      error: "MULTIPLE_APPOINTMENTS_FOUND", message: expect.stringContaining("11:00 o 12:00"),
    });
    expect([statusOf(id(31)), statusOf(id(32))]).toEqual([AppointmentStatus.PENDING, AppointmentStatus.PENDING]);
  });

  test("una cita confirmada a menos de 35 minutos sigue vigente", async () => {
    w.book(id(31), ME, lima("11:00"), AppointmentStatus.CONFIRMED);
    at("10:30");
    expect(await call("cancelar_cita", {}, { ...me(), todayOnly: true })).toMatchObject({ error: "CANCELLATION_TOO_LATE" });
    expect(statusOf(id(31))).toBe(AppointmentStatus.CONFIRMED);
  });
});

describe("reservar_cita", () => {
  const reserve = (startTime: string, extra: Record<string, unknown> = {}) =>
    call("reservar_cita", { customerName: "Pedro", serviceIds: [CORTE], barberId: LUIS, startTime, ...extra });

  test("reprogramar conserva la cita hasta aceptar la hora propuesta", async () => {
    w.book(id(31), ME, lima("11:00"));
    const moveIfCurrent = vi.fn(async () => true);
    const executor = w.executor(moveIfCurrent);
    const result = await executor.executeTool({ name: "modificar_cita", arguments: { barberId: ANA } }, me());
    expect(result).toMatchObject({ ok: false, error: "APPOINTMENT_PROPOSAL", message: expect.stringContaining("11:00 con Ana") });
    expect(moveIfCurrent).not.toHaveBeenCalled();
    const proposal = result.data as AppointmentProposal;
    expect(await executor.confirmEdit({ ...me(), verifiedPhone: OTHER }, proposal)).toMatchObject({ ok: false, error: "APPOINTMENT_NOT_FOUND" });
    expect(await executor.confirmEdit({ ...me(), now: new Date(proposal.expiresAt) }, proposal)).toMatchObject({ ok: false, error: "DOMAIN_ERROR" });
    expect(await executor.confirmEdit(me(), proposal)).toMatchObject({ ok: true, data: { reply: expect.stringContaining("reprogramada") } });
    expect(moveIfCurrent.mock.calls).toHaveLength(1);
    expect(w.appointments.size).toBe(1);
  });

  test("pedir cancelar prepara una propuesta y solo el dueño puede confirmarla", async () => {
    const appointmentId = id(31);
    w.book(appointmentId, ME, lima("11:00"));
    const result = await call("cancelar_cita", { appointmentId }, { ...me(), prepareCancellation: true });
    expect(result).toMatchObject({ ok: false, error: "APPOINTMENT_PROPOSAL" });
    expect(statusOf(appointmentId)).toBe(AppointmentStatus.PENDING);
    const proposal = result.data as AppointmentProposal;
    expect(await bot.confirmEdit({ ...me(), verifiedPhone: OTHER }, proposal)).toMatchObject({ ok: false });
    expect(await bot.confirmEdit(me(), proposal)).toMatchObject({ ok: true });
    expect(statusOf(appointmentId)).toBe(AppointmentStatus.CANCELLED);
    expect(await bot.confirmEdit(me(), proposal)).toMatchObject({ ok: false });
  });

  test("preparar la confirmación muestra la hora local sin crear una cita", async () => {
    const args = { customerName: "Willy", serviceIds: [CORTE], barberId: LUIS, startTime: "2026-11-12T16:00:00Z" };
    const result = await call("reservar_cita", args, { ...me(), prepareBooking: true });
    expect(result).toMatchObject({ ok: false, error: "BOOKING_OFFER", message: expect.stringContaining("hoy jueves, 12 nov. a las 11:00") });
    expect(JSON.stringify(result.ok ? "" : result.message)).not.toContain("2026-11-12");
    expect(result).toMatchObject({ message: expect.stringContaining("Precio: S/ 30") });
    expect(w.appointments.size).toBe(0);
  });

  test("una reserva individual Por definir exige aceptación, guarda nota y verifica la cita de 45 min", async () => {
    const args = { customerName: "Nombre de Thiago", serviceIds: [], pendingService: true, notes: "Está durmiendo, luego digo qué corte", barberId: null, startTime: shopIso(lima("11:00")) };
    const proposed = await call("reservar_cita", args, { ...me(), prepareBooking: true });
    expect(proposed).toMatchObject({ ok: false, error: "BOOKING_OFFER", message: expect.stringContaining("Elige el corte con tu barbero"), data: { booking: { barberId: LUIS, customerName: "Thiago", notes: args.notes } } });
    expect(w.appointments.size).toBe(0);
    if (proposed.ok) throw new Error("Propuesta inesperada");
    const result = await call("reservar_cita", (proposed.data as { booking: unknown }).booking);
    expect(result).toMatchObject({ ok: true, data: { verifiedBooking: true, appointmentId: expect.any(String), appointment: { notes: args.notes, services: ["Corte a elegir con el barbero"], pendingService: true, durationMinutes: 45 } } });
    expect([...w.appointments.values()][0]).toMatchObject({ notes: args.notes, isServicePendingDefinition: true });
    expect(w.appointments.size).toBe(1);
  });

  test("un error de base al guardar o una escritura no verificable nunca confirma una reserva", async () => {
    vi.spyOn(w.deps.appointments, "save").mockRejectedValueOnce(new Error("simulated write failure"));
    const failed = await reserve(shopIso(lima("11:00")));
    expect(failed).toMatchObject({ ok: false, message: expect.stringContaining("No pude guardar") });
    expect(w.appointments.size).toBe(0);
    expect(w.push.notifyNewBooking).not.toHaveBeenCalled();
    vi.spyOn(w.deps.appointments, "save").mockResolvedValueOnce(undefined);
    const unverified = await reserve(shopIso(lima("11:00")));
    expect(unverified).toMatchObject({ ok: false, message: expect.stringContaining("No pude verificar") });
    expect(w.appointments.size).toBe(0);
  });

  test("una preferencia de estilo permanece en la cita y ofrece alternativas aunque el barbero original esté libre", async () => {
    const notes = "Buzz cut con taper fade";
    const available = await call("consultar_huecos_dinamicos", { serviceIds: [CORTE], date: "2026-11-12", barberId: LUIS, time: "11:00", otherProfessionals: true });
    expect(available).toMatchObject({ ok: true, data: { alternatives: { otherBarbers: [{ barberId: ANA, slots: expect.arrayContaining([expect.objectContaining({ time: "11:00" })]) }] } } });
    const result = await reserve(shopIso(lima("11:00")), { notes, customerName: "De Gabriel" });
    expect(result).toMatchObject({ ok: true, data: { customerName: "Gabriel", appointment: { notes }, verifiedBooking: true } });
    expect([...w.appointments.values()][0].notes).toBe(notes);
  });

  test("una hora devuelta por consultar_huecos_dinamicos se puede reservar tal cual, con el celular del chat", async () => {
    const free = await call("consultar_huecos_dinamicos", { serviceIds: [CORTE], date: "2026-11-12", barberId: LUIS });
    const startTime = (free as { data: { slots: { startTime: string }[] } }).data.slots[2].startTime; // 11:00
    const result = await reserve(startTime);
    expect(result).toMatchObject({
      ok: true,
      data: { appointment: { startTime: "2026-11-12T11:00:00-05:00", status: "PENDING", barberName: "Luis" }, next: expect.stringContaining("35 minutos"), customerName: "Pedro", durationMinutes: expect.any(Number), price: expect.stringMatching(/^S\/ \d/) },
    });
    const [booked] = [...w.appointments.values()];
    expect(booked.customerId).toBe(id(21)); // Pedro: el dueño de ME
    // Nace pendiente con código: así entra en el ciclo de -35 / -15 min.
    expect(w.confirmations.map((c) => c.appointmentId)).toEqual([booked.id]);
    expect(w.push.notifyNewBooking).toHaveBeenCalledWith(booked);
  });

  test("las 14:00 se pueden reservar en el límite de cinco minutos aunque la lectura de agenda tarde", async () => {
    const at = lima("13:55");
    w.clock.now = at;
    w.deps.schedule.findBusinessHours = async () => {
      w.clock.now = new Date(at.getTime() + 1_000);
      return [{ openMinute: 840, closeMinute: 960 }];
    };
    const context = { ...me(), now: at };
    const free = await call("consultar_huecos_dinamicos", { serviceIds: [CORTE], date: "2026-11-12", barberId: LUIS }, context);
    const { slots } = (free as { data: { slots: { startTime: string }[] } }).data;
    const args = { customerName: "Pedro", serviceIds: [CORTE], barberId: LUIS, startTime: slots[0].startTime };
    expect(args.startTime).toBe("2026-11-12T14:00:00-05:00");
    expect(await call("reservar_cita", args, { ...context, prepareBooking: true })).toMatchObject({ error: "BOOKING_OFFER" });
    w.clock.now = at;
    expect(await call("reservar_cita", args, context)).toMatchObject({ ok: true, data: { appointment: { startTime: args.startTime } } });
  });

  test("un nombre de relleno se rechaza sin reservar; uno real con tilde reserva", async () => {
    expect(await reserve("2026-11-12T11:00:00-05:00", { customerName: " Cliente " })).toMatchObject({ ok: false, error: "CUSTOMER_NAME_REQUIRED" });
    expect(w.appointments.size).toBe(0);
    expect(await reserve("2026-11-12T11:00:00-05:00", { customerName: "Sebastián" })).toMatchObject({ ok: true });
  });

  test("con menos de 2 h nace confirmada y sin código", async () => {
    at("09:30");
    expect(await reserve("2026-11-12T11:00:00-05:00")).toMatchObject({ ok: true, data: { appointment: { status: "CONFIRMED" } } });
    expect(w.confirmations).toEqual([]);
  });

  test("tomar una hora en riesgo la vence y avisa a su cliente, como en la web", async () => {
    w.book(id(31), OTHER, lima("10:00"), AppointmentStatus.AT_RISK);
    at("09:50");
    expect(await reserve("2026-11-12T10:00:00-05:00")).toMatchObject({ ok: true, data: { appointment: { status: "CONFIRMED" } } });
    expect(statusOf(id(31))).toBe(AppointmentStatus.EXPIRED);
    expect(w.sendTemplate).toHaveBeenCalledWith(OTHER, "cita_vencida", ["Otro", expect.stringContaining("10:00")]);
  });

  test("un celular que mande el modelo se ignora: vale el del chat", async () => {
    expect(await reserve("2026-11-12T11:00:00-05:00", { customerPhone: OTHER })).toMatchObject({ ok: true });
    expect([...w.appointments.values()][0].customerId).toBe(id(21)); // Pedro, el dueño de ME
  });

  test("si un aviso falla, la reserva vale igual y se cuenta", async () => {
    w.push.notifyNewBooking.mockRejectedValueOnce(new Error("push caído"));
    expect(await reserve("2026-11-12T11:00:00-05:00")).toMatchObject({ ok: true, failedNotices: 1 });
  });

  test("una hora ocupada es un error de negocio", async () => {
    w.book(id(31), OTHER, lima("11:00"));
    expect(await reserve("2026-11-12T11:00:00-05:00")).toMatchObject({ ok: false, error: "DOMAIN_ERROR" });
  });

  test("una hora sin desfase o un nombre vacío se rechazan", async () => {
    expect(await reserve("12/11/2026 11:00")).toMatchObject({ ok: false, error: "INVALID_ARGUMENTS" });
    expect(await reserve("2026-11-12T11:00:00-05:00", { customerName: " " })).toMatchObject({ ok: false, error: "INVALID_ARGUMENTS" });
  });
});

describe("confirmar_asistencia", () => {
  test("con una sola cita pendiente, confirma esa y avisa al barbero", async () => {
    w.book(id(31), ME, lima("11:00"));
    expect(await call("confirmar_asistencia")).toMatchObject({ ok: true, data: { appointment: { id: id(31), status: "CONFIRMED" } } });
    expect(statusOf(id(31))).toBe(AppointmentStatus.CONFIRMED);
    expect(w.push.notifyConfirmed).toHaveBeenCalled();
  });

  test("la cita de otro número se rechaza igual que una que no existe", async () => {
    w.book(id(31), OTHER, lima("11:00"));
    const foreign = await call("confirmar_asistencia", { appointmentId: id(31) });
    const missing = await call("confirmar_asistencia", { appointmentId: id(99) });
    expect(foreign).toEqual(missing);
    expect(foreign).toMatchObject({ ok: false, error: "APPOINTMENT_NOT_FOUND" });
    expect(statusOf(id(31))).toBe(AppointmentStatus.PENDING);
  });

  test("con dos citas y sin decir cuál, no adivina: devuelve ambas para preguntar", async () => {
    w.book(id(31), ME, lima("11:00"));
    w.book(id(32), ME, lima("12:00"));
    const result = await call("confirmar_asistencia");
    expect(result).toMatchObject({ ok: false, error: "MULTIPLE_APPOINTMENTS_FOUND" });
    expect((result as { data: { appointments: { id: string }[] } }).data.appointments.map((a) => a.id)).toEqual([id(31), id(32)]);
    expect([statusOf(id(31)), statusOf(id(32))]).toEqual([AppointmentStatus.PENDING, AppointmentStatus.PENDING]);
    // Diciendo cuál, sí.
    expect(await call("confirmar_asistencia", { appointmentId: id(32) })).toMatchObject({ ok: true });
  });

  test("en riesgo y sin que nadie tomara la hora: salvado por la campana", async () => {
    w.book(id(31), ME, lima("10:00"), AppointmentStatus.AT_RISK);
    at("09:50");
    expect(await call("confirmar_asistencia")).toMatchObject({ ok: true, data: { appointment: { status: "CONFIRMED" } } });
  });

  test("si otro ya tomó su hora, lo dice y ofrece las 3 siguientes libres de ese día", async () => {
    w.book(id(31), ME, lima("10:00"), AppointmentStatus.EXPIRED);
    w.book(id(32), OTHER, lima("10:00"), AppointmentStatus.CONFIRMED);
    at("09:50");
    const result = await call("confirmar_asistencia");
    expect(result).toMatchObject({ ok: false, error: "SLOT_ALREADY_TAKEN_BY_ANOTHER_CUSTOMER" });
    const { nextSlots } = (result as { data: { nextSlots: { time: string }[] } }).data;
    expect(nextSlots.map((s) => s.time)).toEqual(["10:30", "11:00", "11:30"]);
  });

  test("sin nada que confirmar no dice que otro tomó su hora: NO_APPOINTMENTS_TO_CONFIRM", async () => {
    w.book(id(31), ME, lima("09:00", "2026-11-11"), AppointmentStatus.EXPIRED); // vencida, pero de ayer
    w.book(id(32), ME, lima("11:00"), AppointmentStatus.CANCELLED);
    expect(await call("confirmar_asistencia")).toMatchObject({
      ok: false,
      error: "NO_APPOINTMENTS_TO_CONFIRM",
      message: "No tienes ninguna cita pendiente por confirmar.",
    });
  });

  test("si ya estaba confirmada, lo dice", async () => {
    w.book(id(31), ME, lima("11:00"), AppointmentStatus.CONFIRMED);
    expect(await call("confirmar_asistencia")).toMatchObject({ ok: true, data: { note: "Ya estaba confirmada." } });
  });
});

describe("cancelar_cita", () => {
  test("una cita que nació confirmada (sin código) se cancela con 35 min o más", async () => {
    w.book(id(31), ME, lima("11:00"), AppointmentStatus.CONFIRMED);
    at("10:25");
    expect(await call("cancelar_cita")).toMatchObject({ ok: true, data: { appointmentId: id(31), status: "CANCELLED", appointment: { barberName: expect.any(String) } } });
    expect(w.push.notifyCancelled).toHaveBeenCalled();
  });

  test("confirmada y con menos de 35 min, no: debe avisar a la barbería", async () => {
    w.book(id(31), ME, lima("11:00"), AppointmentStatus.CONFIRMED);
    at("10:30");
    expect(await call("cancelar_cita")).toMatchObject({ ok: false, error: "CANCELLATION_TOO_LATE" });
    expect(statusOf(id(31))).toBe(AppointmentStatus.CONFIRMED);
  });

  test("sin citas activas lo dice", async () => {
    expect(await call("cancelar_cita")).toMatchObject({ ok: false, error: "NO_ACTIVE_APPOINTMENTS" });
  });

  test("con varias citas activas y sin decir cuál, pregunta", async () => {
    w.book(id(31), ME, lima("11:00"));
    w.book(id(32), ME, lima("12:00"), AppointmentStatus.CONFIRMED);
    expect(await call("cancelar_cita")).toMatchObject({ ok: false, error: "MULTIPLE_APPOINTMENTS_FOUND" });
  });

  test("no cancela la cita de otro número", async () => {
    w.book(id(31), OTHER, lima("11:00"));
    expect(await call("cancelar_cita", { appointmentId: id(31) })).toMatchObject({ ok: false, error: "APPOINTMENT_NOT_FOUND" });
    expect(statusOf(id(31))).toBe(AppointmentStatus.PENDING);
  });
});

test("shopIso: hora de Lima con desfase, también al cruzar la medianoche UTC", () => {
  expect(shopIso(new Date("2026-11-13T03:30:00Z"))).toBe("2026-11-12T22:30:00-05:00");
  expect(shopIso(new Date("2026-11-13T05:00:00Z"))).toBe("2026-11-13T00:00:00-05:00");
});
