import { beforeEach, describe, expect, test } from "vitest";
import { GetAgendaUseCase } from "@/application/use-cases/agenda/get-agenda";
import { Appointment, AppointmentStatus } from "@/core/entities/appointment";
import type { Barber, Service } from "@/core/entities/catalog";
import type { Customer } from "@/core/entities/customer";
import { TimeSlot } from "@/core/entities/time-slot";
import { BookingWindowError, DomainError, SlotUnavailableError } from "@/core/errors/domain-errors";
import type { BusinessHours } from "@/core/scheduling/availability";
import { BookFromPanelUseCase } from "./book-from-panel";

// Lunes 2026-11-02 en Lima (UTC-5): 10:00–13:00 Lima = 15:00–18:00 UTC.
const MONDAY_10_12 = new Date("2026-11-02T15:12:00Z");
const TUESDAY = "2026-11-03";
const utc = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00Z`);

function makeDeps(now = MONDAY_10_12) {
  const barbers: Barber[] = [
    { id: "b-owner", name: "Luis", active: true, isOwner: true, areas: ["barberia"] },
    { id: "b-juan", name: "Juan", active: true, areas: ["barberia"] },
    { id: "b-spa", name: "Lucía", active: true, areas: ["spa"] },
  ];
  const services: Service[] = [
    { id: "fade", name: "Fade", durationMinutes: 45, priceCents: 3500, active: true, area: "barberia" },
    { id: "barba", name: "Perfilado de barba", durationMinutes: 15, priceCents: 1500, active: true, area: "barberia" },
    { id: "mani", name: "Manicure", durationMinutes: 30, priceCents: 4000, active: true, area: "spa" },
  ];
  const hours: BusinessHours[] = [{ openMinute: 600, closeMinute: 780 }]; // 10:00–13:00 Lima
  const appointments: Appointment[] = [];
  const customers: Customer[] = [];
  const clock = { now };

  return {
    clock,
    appointments,
    customers,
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
    customersRepo: {
      findByIds: async (ids: readonly string[]) => customers.filter((c) => ids.includes(c.id)),
      findByPhone: async (phone: string) => customers.find((c) => c.phone === phone) ?? null,
      save: async (c: Customer) => {
        customers.push(c);
        return c;
      },
    },
    schedule: {
      findBusinessHours: async (weekday: number) => (weekday === 0 ? [] : hours),
      findBlocks: async () => [] as TimeSlot[],
      saveBusinessHours: async () => {},
      findBlocksFrom: async () => [],
      addBlock: async () => {},
      removeBlock: async () => {},
    },
    appointmentsRepo: {
      findById: async (id: string) => appointments.find((a) => a.id === id) ?? null,
      findInRange: async (range: TimeSlot) => appointments.filter((a) => a.slot.overlaps(range)),
      findByStatusFrom: async (status: string, from: Date) => appointments.filter((a) => a.status === status && a.slot.end > from),
      findByBarberInRange: async (barberId: string, range: TimeSlot) =>
        appointments.filter((a) => a.barberId === barberId && a.slot.overlaps(range)),
      findByCustomerFrom: async (customerId: string, from: Date) =>
        appointments.filter((a) => a.customerId === customerId && a.slot.end > from),
      save: async (a: Appointment, displacing: readonly Appointment[] = []) => {
        for (const d of displacing) {
          const idx = appointments.findIndex((x) => x.id === d.id);
          if (idx >= 0) appointments[idx] = d.changeStatus(AppointmentStatus.EXPIRED);
        }
        if (appointments.some((x) => x.barberId === a.barberId && x.blocksSchedule() && x.slot.overlaps(a.slot))) {
          throw new SlotUnavailableError();
        }
        appointments.push(a);
      },
      updateStatus: async () => true,
      claimReminder: async () => true,
      releaseReminder: async () => {},
    },
    confirmations: {
      save: async () => {},
      findByCode: async () => [],
      findByAppointments: async () => [],
    },
  };
}

describe("BookFromPanelUseCase", () => {
  let t: ReturnType<typeof makeDeps>;
  let useCase: BookFromPanelUseCase;

  beforeEach(() => {
    t = makeDeps();
    useCase = new BookFromPanelUseCase({
      barbers: t.barbers,
      services: t.services,
      schedule: t.schedule,
      appointments: t.appointmentsRepo,
      customers: t.customersRepo,
      now: () => t.clock.now,
    });
  });

  test("la cita nace CONFIRMED aunque falten días, y no la bloquea el tope público de 2 citas", async () => {
    for (const hhmm of ["15:00", "16:00", "17:00"]) {
      const { appointment } = await useCase.execute({
        barberId: "b-owner",
        serviceIds: ["fade"],
        customer: { name: "Carlos", phone: "987654321" },
        start: utc(TUESDAY, hhmm),
      });
      expect(appointment.status).toBe(AppointmentStatus.CONFIRMED);
    }
    expect(t.appointments).toHaveLength(3);
    expect(t.customers).toHaveLength(1);
    expect(t.customers[0].phone).toBe("51987654321");
  });

  test("ofrece y permite reservar el hueco inmediato (redondeado a 30 min) para un imprevisto en el local", async () => {
    // Son las 10:12 Lima (15:12 UTC): el próximo múltiplo de 30 min es 10:30 Lima (15:30 UTC).
    const { slots } = await useCase.availableSlots({ barberId: "b-owner", serviceIds: ["fade"], date: "2026-11-02" });
    expect(slots[0].start.toISOString()).toBe("2026-11-02T15:30:00.000Z");

    const { appointment } = await useCase.execute({
      barberId: "b-owner",
      serviceIds: ["fade"],
      customer: { name: "Cliente de paso" },
      start: new Date("2026-11-02T15:30:00.000Z"),
    });
    expect(appointment.status).toBe(AppointmentStatus.CONFIRMED);
    expect(appointment.barberId).toBe("b-owner");

    // Ahora 10:15–11:00 está ocupado con Luis: ya no aparece ni se puede pisar.
    await expect(
      useCase.execute({
        barberId: "b-owner",
        serviceIds: ["barba"],
        customer: { name: "Otro" },
        start: new Date("2026-11-02T15:30:00.000Z"),
      }),
    ).rejects.toThrow(SlotUnavailableError);

    // En la agenda, una reserva sin celular muestra phone vacío (sin exponer el marcador interno).
    const agenda = await new GetAgendaUseCase({
      appointments: t.appointmentsRepo,
      customers: t.customersRepo,
      barbers: t.barbers,
      confirmations: t.confirmations,
      schedule: t.schedule,
      now: () => t.clock.now,
    }).execute({ date: "2026-11-02" });
    expect(agenda.items[0].phone).toBe("");
    expect(agenda.pending).toEqual([]);
  });

  test("sin horas con un barbero ofrece los demás del área (incluido el dueño) y el siguiente día", async () => {
    // Tres cortes de 45 minutos dejan huecos menores al servicio.
    for (const hhmm of ["15:00", "16:00", "17:00"]) {
      await useCase.execute({
        barberId: "b-juan",
        serviceIds: ["fade"],
        customer: { name: "Cliente" },
        start: utc(TUESDAY, hhmm),
      });
    }
    const res = await useCase.availableSlots({ barberId: "b-juan", serviceIds: ["fade"], date: TUESDAY });
    expect(res.slots).toEqual([]);
    expect(res.alternatives?.otherBarbers.map((b) => b.name)).toEqual(["Luis"]);
    expect(res.alternatives?.nextFree?.date).toBe("2026-11-04");
  });

  test("permite reservar un servicio de SPA de 30 min justo antes de cerrar", async () => {
    const res = await useCase.availableSlots({ barberId: "b-spa", serviceIds: ["mani"], date: TUESDAY });
    expect(res.slots.at(-1)?.durationMinutes).toBe(30);
    const { appointment } = await useCase.execute({ barberId: "b-spa", serviceIds: ["mani"], customer: { name: "Ana" }, start: utc(TUESDAY, "17:30") });
    expect(appointment.slot.end).toEqual(utc(TUESDAY, "18:00"));
  });

  test("rechaza mezclar áreas o reservar en el pasado", async () => {
    await expect(
      useCase.execute({
        barberId: null,
        serviceIds: ["fade", "mani"],
        customer: { name: "Ana" },
        start: utc(TUESDAY, "15:00"),
      }),
    ).rejects.toThrow(DomainError);

    await expect(
      useCase.execute({
        barberId: "b-owner",
        serviceIds: ["fade"],
        customer: { name: "Ana" },
        start: new Date("2026-11-02T15:00:00.000Z"), // 10:00 Lima, ya pasaron 12 min
      }),
    ).rejects.toThrow(BookingWindowError);
  });
});
