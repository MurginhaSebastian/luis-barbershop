import { beforeEach, describe, expect, test } from "vitest";
import { Appointment, AppointmentStatus } from "@/core/entities/appointment";
import type { Barber, Product, Service } from "@/core/entities/catalog";
import type { Customer } from "@/core/entities/customer";
import { TimeSlot } from "@/core/entities/time-slot";
import {
  BookingWindowError,
  InvalidAppointmentError,
  NotFoundError,
  SlotUnavailableError,
  TooManyActiveAppointmentsError,
} from "@/core/errors/domain-errors";
import type { BusinessHours } from "@/core/scheduling/availability";
import { CreateAppointmentUseCase } from "./create-appointment";
import { GetAvailableSlotsUseCase } from "./get-available-slots";

// Datos ficticios. Lunes 2026-11-02, Lima 10:00–13:00 = 15:00–18:00 UTC.
const NOW = new Date("2026-11-01T12:00:00Z");
const DATE = "2026-11-02";
const utc = (hhmm: string) => new Date(`${DATE}T${hhmm}:00Z`);
const starts = (slots: TimeSlot[]) => slots.map((s) => s.start.toISOString().slice(11, 16));

function makeRepos() {
  const barbers: Barber[] = [
    { id: "b1", name: "Barbero A", active: true },
    { id: "b2", name: "Barbero B", active: true },
  ];
  const services: Service[] = [
    { id: "corte", name: "Corte", durationMinutes: 30, priceCents: 3000, active: true },
    { id: "barba", name: "Barba", durationMinutes: 30, priceCents: 2000, active: true },
    { id: "cejas", name: "Cejas", durationMinutes: 15, priceCents: 1000, active: true },
    { id: "viejo", name: "Retirado", durationMinutes: 30, priceCents: 1000, active: false },
    { id: "mani", name: "Manicure", durationMinutes: 30, priceCents: 4000, active: true, area: "spa" },
  ];
  const products: Product[] = [{ id: "cera", name: "Cera", priceCents: 2500, active: true }];
  const hours: BusinessHours[] = [{ openMinute: 600, closeMinute: 780 }];
  const blocks: { barberId: string | null; slot: TimeSlot }[] = [];
  const appointments: Appointment[] = [];
  const customers: Customer[] = [];

  return {
    data: { blocks, appointments, customers, barbers, services },
    barbers: {
      findById: async (id: string) => barbers.find((b) => b.id === id) ?? null,
      findByIds: async (ids: readonly string[]) => barbers.filter((b) => ids.includes(b.id)),
      findAllActive: async () => barbers.filter((b) => b.active),
      findAll: async () => barbers,
      save: async () => {},
    },
    services: {
      findByIds: async (ids: readonly string[]) => services.filter((s) => ids.includes(s.id)),
      findAllActive: async () => services.filter((s) => s.active),
      findAll: async () => services,
      save: async () => {},
    },
    products: {
      findByIds: async (ids: readonly string[]) => products.filter((p) => ids.includes(p.id)),
      findAllActive: async () => products.filter((p) => p.active),
      findAll: async () => products,
      save: async () => {},
    },
    customers: {
      findByIds: async (ids: readonly string[]) => customers.filter((c) => ids.includes(c.id)),
      findByPhone: async (phone: string) => customers.find((c) => c.phone === phone) ?? null,
      save: async (c: Customer) => {
        const existing = customers.find((x) => x.phone === c.phone);
        if (existing) return existing;
        customers.push(c);
        return c;
      },
    },
    schedule: {
      findBusinessHours: async (weekday: number) => (weekday === 1 ? hours : []),
      findBlocks: async (barberId: string, range: TimeSlot) =>
        blocks.filter((b) => (b.barberId === null || b.barberId === barberId) && b.slot.overlaps(range)).map((b) => b.slot),
      saveBusinessHours: async () => {},
      findBlocksFrom: async () => [],
      addBlock: async () => {},
      removeBlock: async () => {},
    },
    appointments: {
      findById: async (id: string) => appointments.find((a) => a.id === id) ?? null,
      findInRange: async (range: TimeSlot) => appointments.filter((a) => a.slot.overlaps(range)),
      findByStatusFrom: async (status: string, from: Date) =>
        appointments.filter((a) => a.status === status && a.slot.end > from),
      findByBarberInRange: async (barberId: string, range: TimeSlot) =>
        appointments.filter((a) => a.barberId === barberId && a.slot.overlaps(range)),
      findByCustomerFrom: async (customerId: string, from: Date) =>
        appointments.filter((a) => a.customerId === customerId && a.slot.end > from),
      save: async (a: Appointment, displacing: readonly Appointment[] = []) => {
        for (const d of displacing) appointments.splice(appointments.findIndex((x) => x.id === d.id), 1, d.changeStatus("EXPIRED"));
        appointments.push(a);
      },
      updateStatus: async () => false,
      claimReminder: async () => false,
      releaseReminder: async () => {},
    },
    now: (): Date => NOW,
  };
}

let repos: ReturnType<typeof makeRepos>;
let getSlots: GetAvailableSlotsUseCase;
let create: CreateAppointmentUseCase;

beforeEach(() => {
  repos = makeRepos();
  getSlots = new GetAvailableSlotsUseCase(repos);
  create = new CreateAppointmentUseCase(repos);
});

const reserve = (overrides: Partial<Parameters<CreateAppointmentUseCase["execute"]>[0]> = {}) =>
  create.execute({
    barberId: "b1",
    serviceIds: ["corte"],
    customer: { name: "Cliente Prueba", phone: "900 000 001" },
    start: utc("15:00"),
    ...overrides,
  });
const book = async (overrides: Parameters<typeof reserve>[0] = {}) => (await reserve(overrides)).appointment;

describe("GetAvailableSlotsUseCase", () => {
  test("un servicio corto de barbería reserva 50 minutos y uno largo mantiene su duración", async () => {
    repos.data.services.push({ id: "diseno", name: "Diseno", durationMinutes: 80, priceCents: 5000, active: true });
    const short = await getSlots.execute({ barberId: "b1", serviceIds: ["cejas"], date: DATE });
    expect(short[0].durationMinutes).toBe(50);
    const appointment = await book({ serviceIds: ["cejas"] });
    expect(appointment.slot.durationMinutes).toBe(50);
    expect(appointment.services[0].durationMinutes).toBe(15);
    const long = await getSlots.execute({ barberId: "b1", serviceIds: ["diseno"], date: DATE });
    expect(long[0].durationMinutes).toBe(80);
    expect(long[0].start).toEqual(appointment.slot.end);
  });

  test("SPA conserva la duración real en disponibilidad y al crear la cita", async () => {
    repos.data.barbers.push({ id: "spa", name: "Jessi", active: true, areas: ["spa"] });
    const slots = await getSlots.execute({ barberId: "spa", serviceIds: ["mani"], date: DATE });
    expect(slots[0].durationMinutes).toBe(30);
    expect(starts(slots)).toContain("17:30");
    const appointment = await book({ barberId: "spa", serviceIds: ["mani"], start: utc("17:30") });
    expect(appointment.slot.end).toEqual(utc("18:00"));
  });

  test("la duración es la suma de los servicios elegidos", async () => {
    const slots = await getSlots.execute({ barberId: "b1", serviceIds: ["corte", "barba"], date: DATE });
    expect(starts(slots)).toEqual(["15:00", "15:30", "16:00", "16:30", "17:00"]);
  });

  test("tras una cita de 50 min (corte + cejas) la siguiente puede empezar justo al terminar", async () => {
    const first = await book({ serviceIds: ["corte", "cejas"] });
    expect(first.slot.end).toEqual(utc("15:50"));
    // El siguiente pide 75 min (corte + barba + cejas): a las 15:50 cabe, y a las 16:00 también.
    const slots = await getSlots.execute({ barberId: "b1", serviceIds: ["corte", "barba", "cejas"], date: DATE });
    expect(starts(slots)).toEqual(["15:50", "16:00", "16:30"]);
    const packed = await book({ serviceIds: ["corte", "barba", "cejas"], start: utc("15:50"), customer: { name: "Otro", phone: "900000002" } });
    expect(packed.slot.end).toEqual(utc("17:05"));
  });

  test("las citas activas ocupan el hueco y las canceladas lo liberan", async () => {
    const taken = await book({ start: utc("15:30") });
    const cancelled = await book({ start: utc("16:30"), customer: { name: "Otro", phone: "900000002" } });
    repos.data.appointments.splice(repos.data.appointments.indexOf(cancelled), 1,
      Appointment.restore({ ...cancelled, status: AppointmentStatus.CANCELLED }));

    const slots = await getSlots.execute({ barberId: "b1", serviceIds: ["corte"], date: DATE });
    expect(taken.status).toBe(AppointmentStatus.PENDING);
    expect(starts(slots)).toEqual(["16:20", "16:30", "17:00"]);
    // La agenda de otro barbero no se ve afectada.
    expect(await getSlots.execute({ barberId: "b2", serviceIds: ["corte"], date: DATE })).toHaveLength(5);
  });

  test("bloqueos del barbero y de toda la barbería", async () => {
    repos.data.blocks.push({ barberId: "b1", slot: TimeSlot.create(utc("15:00"), utc("16:00")) });
    repos.data.blocks.push({ barberId: null, slot: TimeSlot.create(utc("17:00"), utc("18:00")) });

    expect(starts(await getSlots.execute({ barberId: "b1", serviceIds: ["corte"], date: DATE }))).toEqual(["16:00"]);
    expect(starts(await getSlots.execute({ barberId: "b2", serviceIds: ["corte"], date: DATE }))).toEqual(["15:00", "15:30", "16:00"]);
  });

  test("día cerrado, barbero o servicio inexistente o inactivo", async () => {
    expect(await getSlots.execute({ barberId: "b1", serviceIds: ["corte"], date: "2026-11-03" })).toEqual([]);
    await expect(getSlots.execute({ barberId: "nadie", serviceIds: ["corte"], date: DATE })).rejects.toThrow(NotFoundError);
    await expect(getSlots.execute({ barberId: "b1", serviceIds: ["viejo"], date: DATE })).rejects.toThrow(NotFoundError);
  });
});

describe("alternatives", () => {
  const fullDay = (barberId: string | null, date = DATE) =>
    repos.data.blocks.push({ barberId, slot: TimeSlot.create(new Date(`${date}T14:00:00Z`), new Date(`${date}T19:00:00Z`)) });
  const alt = (barberId: string | null = "b1", date = DATE) =>
    getSlots.alternatives({ barberId, serviceIds: ["corte"], date });

  test("barbero lleno: ofrece al otro no-dueño, no al dueño", async () => {
    repos.data.barbers.push({ id: "b3", name: "Barbero C", active: true, isOwner: true });
    fullDay("b1");
    expect((await alt()).otherBarbers.map((b) => b.barberId)).toEqual(["b2"]);
  });

  test("todos los no-dueños llenos: ofrece al dueño", async () => {
    repos.data.barbers.push({ id: "b3", name: "Barbero C", active: true, isOwner: true });
    fullDay("b1");
    fullDay("b2");
    expect((await alt()).otherBarbers.map((b) => b.barberId)).toEqual(["b3"]);
  });

  test("sin preferencia no hay otros barberos", async () => {
    expect((await alt(null)).otherBarbers).toEqual([]);
  });

  test("nextFree salta los días cerrados y los llenos del barbero pedido", async () => {
    expect((await alt()).nextFree?.date).toBe("2026-11-09"); // 11-03 a 11-08 cerrados
    fullDay("b1", "2026-11-09");
    expect((await alt()).nextFree).toBeNull(); // b2 libre no cuenta para b1
    expect((await alt(null)).nextFree?.date).toBe("2026-11-09");
  });

  test("sin nada libre en la ventana, nextFree es null", async () => {
    fullDay(null, "2026-11-09");
    expect((await alt(null)).nextFree).toBeNull();
  });
});

describe("sin preferencia de barbero", () => {
  test("ofrece la unión de las horas libres de todos, sin repetir", async () => {
    await book({ barberId: "b1", start: utc("15:00") });
    await book({ barberId: "b2", start: utc("15:00"), customer: { name: "Otro", phone: "900000002" } });
    await book({ barberId: "b1", start: utc("16:00"), customer: { name: "Otro", phone: "900000003" } });

    const slots = await getSlots.execute({ barberId: null, serviceIds: ["corte"], date: DATE });
    expect(starts(slots)).toEqual(["15:50", "16:00", "16:30", "16:50", "17:00"]);
  });

  test("asigna al barbero con más huecos libres ese día", async () => {
    await book({ barberId: "b1", start: utc("16:00") });
    const a = await book({ barberId: null, start: utc("15:00"), customer: { name: "Otro", phone: "900000002" } });
    expect(a.barberId).toBe("b2");
  });

  describe("con dueño", () => {
    beforeEach(() => {
      repos.data.barbers[0].isOwner = true; // b1
    });

    test("aunque el dueño tenga más huecos, gana otro que también pueda", async () => {
      await book({ barberId: "b2", start: utc("16:00") });
      const a = await book({ barberId: null, start: utc("15:00"), customer: { name: "Otro", phone: "900000002" } });
      expect(a.barberId).toBe("b2");
    });

    test("si solo el dueño puede a esa hora, gana el dueño", async () => {
      await book({ barberId: "b2", start: utc("15:00") });
      const a = await book({ barberId: null, start: utc("15:00"), customer: { name: "Otro", phone: "900000002" } });
      expect(a.barberId).toBe("b1");
    });
  });

  test("si otra reserva gana el hueco al guardar, prueba con el siguiente barbero", async () => {
    const save = repos.appointments.save;
    repos.appointments.save = async (a) => {
      if (a.barberId === "b1") throw new SlotUnavailableError();
      return save(a);
    };
    const a = await book({ barberId: null });
    expect(a.barberId).toBe("b2");
  });

  test("sin ningún barbero libre a esa hora, avisa", async () => {
    await book({ barberId: "b1" });
    await book({ barberId: "b2", customer: { name: "Otro", phone: "900000002" } });
    await expect(
      book({ barberId: null, customer: { name: "Tercero", phone: "900000003" } }),
    ).rejects.toThrow(SlotUnavailableError);
  });
});

describe("estado al nacer y huecos en riesgo", () => {
  const at = (now: string) => {
    repos.now = () => utc(now);
    create = new CreateAppointmentUseCase(repos);
  };
  const otro = { name: "Cazador", phone: "900000009" };
  const putAtRisk = (a: Appointment) =>
    repos.data.appointments.splice(repos.data.appointments.indexOf(a), 1, a.changeStatus(AppointmentStatus.AT_RISK));

  test("con menos de 2 h nace confirmada; con 2 h o más, pendiente", async () => {
    at("14:00"); // 9:00 en Lima
    expect((await book({ start: utc("15:30") })).status).toBe(AppointmentStatus.CONFIRMED); // faltan 90 min
    expect((await book({ start: utc("16:00"), barberId: "b2", customer: otro })).status).toBe(AppointmentStatus.PENDING); // faltan 120
  });

  test("escenario B: quien reserva a última hora toma el hueco en riesgo y el primero queda vencido", async () => {
    at("10:00");
    const first = await book({ start: utc("15:00") });
    putAtRisk(first);
    at("14:50"); // faltan 10 min
    expect(starts(await getSlots.execute({ barberId: "b1", serviceIds: ["corte"], date: DATE }))[0]).toBe("15:00");

    const { appointment, displaced } = await reserve({ start: utc("15:00"), customer: otro });
    expect(appointment.status).toBe(AppointmentStatus.CONFIRMED);
    expect(displaced.map((a) => [a.id, a.status])).toEqual([[first.id, AppointmentStatus.EXPIRED]]);
    expect(repos.data.appointments.find((a) => a.id === first.id)?.status).toBe(AppointmentStatus.EXPIRED);
  });

  test("sin preferencia, antes otro barbero libre que desplazar a quien aún puede llegar", async () => {
    at("10:00");
    putAtRisk(await book({ start: utc("15:00") }));
    at("14:50");
    const { appointment, displaced } = await reserve({ barberId: null, start: utc("15:00"), customer: otro });
    expect(appointment.barberId).toBe("b2");
    expect(displaced).toEqual([]);
  });

  test("sin preferencia, el dueño libre gana a un no-dueño que solo puede desplazando", async () => {
    repos.data.barbers[0].isOwner = true; // b1
    at("10:00");
    putAtRisk(await book({ barberId: "b2", start: utc("15:00") }));
    at("14:50");
    const { appointment, displaced } = await reserve({ barberId: null, start: utc("15:00"), customer: otro });
    expect(appointment.barberId).toBe("b1");
    expect(displaced).toEqual([]);
  });

  test("una cita en riesgo no cuenta para el máximo de citas del celular", async () => {
    at("10:00");
    putAtRisk(await book({ start: utc("15:00") }));
    await book({ start: utc("16:00") });
    expect((await book({ start: utc("17:00") })).status).toBe(AppointmentStatus.PENDING);
  });
});

describe("áreas", () => {
  const MIX = "Reserva por separado los servicios de Barbería y de Spa y estilista.";
  beforeEach(() => {
    repos.data.barbers.push({ id: "e1", name: "Estilista", active: true, areas: ["spa"] });
  });

  test("mezclar áreas falla con el aviso", async () => {
    await expect(reserve({ serviceIds: ["corte", "mani"], barberId: null })).rejects.toThrow(MIX);
    await expect(getSlots.execute({ barberId: null, serviceIds: ["corte", "mani"], date: DATE })).rejects.toThrow(MIX);
  });

  test("sin preferencia de spa solo asigna a una estilista", async () => {
    const a = await book({ serviceIds: ["mani"], barberId: null });
    expect(a.barberId).toBe("e1");
  });

  test("un barbero de barbería no puede tomar un servicio de spa, ni la estilista uno de barbería", async () => {
    await expect(reserve({ serviceIds: ["mani"], barberId: "b1" })).rejects.toThrow(NotFoundError);
    await expect(reserve({ serviceIds: ["corte"], barberId: "e1" })).rejects.toThrow(NotFoundError);
  });

  test("alternatives no ofrece profesionales de otra área", async () => {
    repos.data.blocks.push({ barberId: "b1", slot: TimeSlot.create(new Date(`${DATE}T14:00:00Z`), new Date(`${DATE}T19:00:00Z`)) });
    const { otherBarbers } = await getSlots.alternatives({ barberId: "b1", serviceIds: ["corte"], date: DATE });
    expect(otherBarbers.map((b) => b.barberId)).toEqual(["b2"]);
  });
});

describe("CreateAppointmentUseCase", () => {
  test("guarda la cita PENDING con foto de precios y productos", async () => {
    const a = await book({ serviceIds: ["corte", "barba"], products: [{ productId: "cera", quantity: 1 }] });
    expect(repos.data.appointments).toEqual([a]);
    expect(a.slot.end).toEqual(utc("16:00"));
    expect(a.totalCents).toBe(3000 + 2000 + 2500);
  });

  test("rechaza solapamientos, inicios desalineados y fuera de horario", async () => {
    await book();
    await expect(book({ start: utc("15:00"), customer: { name: "Otro", phone: "900000002" } })).rejects.toThrow(SlotUnavailableError);
    await expect(book({ start: utc("16:15") })).rejects.toThrow(SlotUnavailableError);
    await expect(book({ start: utc("17:45") })).rejects.toThrow(SlotUnavailableError); // no cabe antes del cierre
    expect(repos.data.appointments).toHaveLength(1);
  });

  test("rechaza reservas fuera de la ventana", async () => {
    await expect(book({ start: new Date("2026-11-01T12:03:00Z") })).rejects.toThrow(BookingWindowError);
    await expect(book({ start: new Date("2026-12-07T15:00:00Z") })).rejects.toThrow(BookingWindowError);
  });

  test("reconoce al cliente por teléfono aunque lo escriba distinto", async () => {
    const first = await book({ customer: { name: "Cliente Prueba", phone: "900 000 001" } });
    const second = await book({ start: utc("16:00"), customer: { name: "Cliente", phone: "+51 900-000-001" } });
    expect(second.customerId).toBe(first.customerId);
    expect(repos.data.customers).toHaveLength(1);
  });

  test("la cita conserva el nombre escrito aunque el celular sea de otro cliente", async () => {
    await book({ customer: { name: "María", phone: "900000001" } });
    const a = await book({ start: utc("16:00"), customer: { name: "  Pedro ", phone: "900000001" } });
    expect(a.customerName).toBe("Pedro");
  });

  test("sin servicios, sea el día que sea", async () => {
    await expect(book({ serviceIds: [] })).rejects.toThrow(InvalidAppointmentError);
    await expect(getSlots.execute({ barberId: "b1", serviceIds: [], date: "2026-11-03" })).rejects.toThrow(InvalidAppointmentError);
  });

  test("un celular no puede tener más de 2 citas activas", async () => {
    await book({ start: utc("15:00") });
    const second = await book({ start: utc("15:50") });
    await expect(book({ start: utc("16:40") })).rejects.toThrow(TooManyActiveAppointmentsError);

    // Cancelar una libera el cupo; otro celular nunca se ve afectado.
    repos.data.appointments.splice(repos.data.appointments.indexOf(second), 1,
      Appointment.restore({ ...second, status: AppointmentStatus.CANCELLED }));
    await expect(book({ start: utc("16:00") })).resolves.toBeInstanceOf(Appointment);
    await expect(book({ start: utc("16:50"), customer: { name: "Otro", phone: "900000002" } })).resolves.toBeInstanceOf(Appointment);
  });

  test("producto inexistente", async () => {
    await expect(book({ products: [{ productId: "nada", quantity: 1 }] })).rejects.toThrow(NotFoundError);
  });
});
