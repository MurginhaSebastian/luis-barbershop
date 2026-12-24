import { beforeEach, describe, expect, test, vi } from "vitest";
import { Appointment, AppointmentStatus } from "@/core/entities/appointment";
import { TimeSlot } from "@/core/entities/time-slot";
import { InvalidStatusChangeError, NotFoundError } from "@/core/errors/domain-errors";
import { ChangeAppointmentStatusUseCase } from "./change-appointment-status";
import { GetAgendaUseCase } from "./get-agenda";

// Lunes 2026-11-02 en Lima (UTC−5). Datos ficticios.
const NOW = new Date("2026-11-02T14:00:00Z");
const service = { serviceId: "s1", name: "Corte", durationMinutes: 30, priceCents: 3000 };
const product = { productId: "p1", name: "Cera", quantity: 2, unitPriceCents: 2500 };

const book = (id: string, start: string, barberId = "b1") =>
  Appointment.book({
    id,
    barberId,
    customerId: "c1",
    customerName: "Pedro",
    start: new Date(start),
    bookedAt: new Date("2026-11-01T00:00:00Z"), // con días de antelación: nace pendiente
    services: [service],
    products: [product],
  });

function makeRepos(appointments: Appointment[]) {
  return {
    data: appointments,
    appointments: {
      findById: async (id: string) => appointments.find((a) => a.id === id) ?? null,
      findInRange: async (range: TimeSlot) => appointments.filter((a) => a.slot.overlaps(range)),
      findByStatusFrom: async (status: AppointmentStatus, from: Date) =>
        appointments.filter((a) => a.status === status && a.slot.end > from),
      findByBarberInRange: async () => [],
      findByCustomerFrom: async () => [],
      save: async (a: Appointment) => {
        appointments.splice(appointments.findIndex((x) => x.id === a.id), 1, a);
      },
      claimReminder: async () => false,
      releaseReminder: async () => {},
      updateStatus: async (a: Appointment, expected: AppointmentStatus) => {
        const i = appointments.findIndex((x) => x.id === a.id && x.status === expected);
        if (i < 0) return false;
        appointments.splice(i, 1, a);
        return true;
      },
    },
    customers: {
      findByIds: async () => [{ id: "c1", name: "María", phone: "51900000001" }],
      findByPhone: async () => null,
      save: async (c: { id: string; name: string; phone: string | null }) => c,
    },
    barbers: {
      findByIds: async () => [
        { id: "b1", name: "Luis", active: true },
        { id: "b2", name: "Antiguo", active: false },
      ],
      findById: async () => null,
      findAllActive: async () => [{ id: "b1", name: "Luis", active: true }],
      findAll: async () => [],
      save: async () => {},
    },
    schedule: {
      findBusinessHours: async (weekday: number) => (weekday === 1 ? [{ openMinute: 600, closeMinute: 840 }] : []),
      findBlocks: async () => [TimeSlot.create(new Date("2026-11-02T17:00:00Z"), new Date("2026-11-02T18:00:00Z"))],
      saveBusinessHours: async () => {},
      findBlocksFrom: async () => [],
      addBlock: async () => {},
      removeBlock: async () => {},
    },
    confirmations: {
      save: async () => {},
      findByCode: async () => [],
      findByAppointments: async (ids: readonly string[]) =>
        ids.includes("mañana") ? [{ appointmentId: "mañana", code: "KRT482", confirmBy: new Date("2026-11-02T14:00:00Z") }] : [],
    },
    now: () => NOW,
  };
}

describe("GetAgendaUseCase", () => {
  test("proyecta la atención real y sus notas sin cambiar el horario reservado", async () => {
    const appointment = Appointment.restore({ ...book("atendida", "2026-11-02T16:00:00Z"),
      status: AppointmentStatus.COMPLETED, startedAt: new Date("2026-11-02T16:02:00Z"), completedAt: new Date("2026-11-02T16:45:00Z"), notes: "Fade ondulado" });
    const repos = makeRepos([appointment]);
    const agenda = await new GetAgendaUseCase(repos).execute({ date: "2026-11-02" });
    expect(agenda.items[0]).toMatchObject({ start: "2026-11-02T16:00:00.000Z", actualStart: "2026-11-02T16:02:00.000Z", actualEnd: "2026-11-02T16:45:00.000Z", notes: "Fade ondulado" });
    const personal = await new GetAgendaUseCase({ ...repos, appointments: { ...repos.appointments, findByBarberInRange: async () => [appointment] } })
      .executePersonal({ staffId: "b1", name: "Luis", role: "STAFF", tokenVersion: 1 }, "2026-11-02", "dia");
    expect(personal.items[0]).toMatchObject({ actualEnd: "2026-11-02T16:45:00.000Z", notes: "Fade ondulado" });
  });
  test("el calendario personal semanal consulta únicamente el staff de la sesión y excluye datos financieros y teléfonos", async () => {
    const own = book("mía", "2026-11-02T15:00:00Z", "b1");
    const other = book("ajena", "2026-11-03T15:00:00Z", "b2");
    const repos = makeRepos([own, other]);
    const scoped = vi.fn(async () => [own, other]); // defensa adicional ante una respuesta incorrecta del repositorio
    const all = vi.fn(repos.appointments.findInRange);
    const customers = vi.fn(repos.customers.findByIds);
    const calendar = await new GetAgendaUseCase({
      ...repos, appointments: { ...repos.appointments, findByBarberInRange: scoped, findInRange: all },
      customers: { ...repos.customers, findByIds: customers },
    }).executePersonal({ staffId: "b1", name: "Luis", role: "STAFF", tokenVersion: 1 }, "2026-11-04", "semana");
    expect(scoped).toHaveBeenCalledExactlyOnceWith("b1", expect.objectContaining({
      start: new Date("2026-11-02T05:00:00Z"), end: new Date("2026-11-09T05:00:00Z"),
    }));
    expect(all).not.toHaveBeenCalled();
    expect(customers).not.toHaveBeenCalled();
    expect(calendar.items).toHaveLength(1);
    expect(calendar.items[0]).toEqual({
      id: "mía", start: "2026-11-02T15:00:00.000Z", end: "2026-11-02T15:30:00.000Z",
      status: "PENDING", customerName: "Pedro", barberName: "Luis", services: ["Corte"],
    });
    expect(calendar.days).toHaveLength(7);
  });
  test("separa lo que falta confirmar de la agenda del día", async () => {
    const later = book("a2", "2026-11-05T15:00:00Z");
    const confirmedToday = book("a1", "2026-11-02T16:00:00Z").changeStatus(AppointmentStatus.CONFIRMED);
    const repos = makeRepos([later, confirmedToday]);

    const agenda = await new GetAgendaUseCase(repos).execute({ date: "2026-11-02" });
    expect(agenda.pending.map((i) => i.id)).toEqual(["a2"]);
    expect(agenda.items.map((i) => i.id)).toEqual(["a1"]);
  });

  test("ordena por hora y da lo necesario para atender la cita", async () => {
    const repos = makeRepos([book("tarde", "2026-11-02T20:00:00Z"), book("mañana", "2026-11-02T15:00:00Z")]);
    const { items: day } = await new GetAgendaUseCase(repos).execute({ date: "2026-11-02" });

    expect(day.map((i) => i.id)).toEqual(["mañana", "tarde"]);
    expect(day[0]).toEqual({
      id: "mañana",
        staffId: "b1", source: "LEGACY",
      start: "2026-11-02T15:00:00.000Z",
      end: "2026-11-02T15:30:00.000Z",
      status: "PENDING",
      customerName: "Pedro",
      phone: "51900000001",
      barberName: "Luis",
      services: ["Corte"],
      products: ["2 × Cera"],
      totalCents: 8000,
      confirmBy: "2026-11-02T14:00:00.000Z",
    });
    // Sin confirmación por WhatsApp no hay plazo.
    expect(day[1].confirmBy).toBeUndefined();
  });

  test("una cita pasada sin confirmar no se queda en la lista de pendientes", async () => {
    const repos = makeRepos([book("vieja", "2026-11-02T09:00:00Z")]);
    const agenda = await new GetAgendaUseCase(repos).execute({ date: "2026-11-02" });
    expect(agenda.pending).toEqual([]);
    expect(agenda.items.map((i) => i.id)).toEqual(["vieja"]);
  });

  test("las citas en riesgo siguen en la lista de pendientes: aún pueden confirmar", async () => {
    const repos = makeRepos([book("riesgo", "2026-11-02T15:00:00Z").changeStatus(AppointmentStatus.AT_RISK)]);
    const { pending } = await new GetAgendaUseCase(repos).execute({ date: "2026-11-03" });
    expect(pending.map((i) => [i.id, i.status])).toEqual([["riesgo", AppointmentStatus.AT_RISK]]);
  });

  test("da el horario y los bloqueos del día, para no mostrar libre lo que no lo está", async () => {
    const { open, blocks } = await new GetAgendaUseCase(makeRepos([])).execute({ date: "2026-11-02" });
    expect(open).toEqual([{ date: "2026-11-02", start: "2026-11-02T15:00:00.000Z", end: "2026-11-02T19:00:00.000Z" }]);
    expect(blocks).toEqual([{ barberName: "Luis", start: "2026-11-02T17:00:00.000Z", end: "2026-11-02T18:00:00.000Z" }]);
  });

  test("da los barberos activos aunque no tengan citas", async () => {
    const { activeBarbers } = await new GetAgendaUseCase(makeRepos([])).execute({ date: "2026-11-02" });
    expect(activeBarbers).toEqual(["Luis"]);
  });

  test("semana: de lunes a domingo, con las citas de varios días", async () => {
    const repos = makeRepos([book("lun", "2026-11-02T15:00:00Z"), book("vie", "2026-11-06T15:00:00Z"), book("sig", "2026-11-09T15:00:00Z")]);
    const agenda = await new GetAgendaUseCase(repos).execute({ date: "2026-11-04", view: "semana" }); // miércoles
    expect(agenda.view).toBe("semana");
    expect(agenda.days).toEqual(["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06", "2026-11-07", "2026-11-08"]);
    expect(agenda.items.map((i) => i.id)).toEqual(["lun", "vie"]);
    expect(agenda.open.map((o) => o.date)).toEqual(["2026-11-02"]); // solo el lunes abre en el falso
  });

  test("mes: semanas completas de lunes a domingo", async () => {
    const nov = await new GetAgendaUseCase(makeRepos([])).execute({ date: "2026-11-17", view: "mes" });
    expect(nov.days).toHaveLength(42);
    expect([nov.days[0], nov.days.at(-1)]).toEqual(["2026-10-26", "2026-12-06"]);
    const feb = await new GetAgendaUseCase(makeRepos([])).execute({ date: "2027-02-10", view: "mes" });
    expect(feb.days).toHaveLength(28);
    const aug = await new GetAgendaUseCase(makeRepos([])).execute({ date: "2026-08-15", view: "mes" });
    expect([aug.days.length, aug.days[0], aug.days.at(-1)]).toEqual([42, "2026-07-27", "2026-09-06"]);
  });

  test("muestra el barbero aunque ya no esté activo", async () => {
    const repos = makeRepos([book("a1", "2026-11-02T15:00:00Z", "b2")]);
    const { items: day } = await new GetAgendaUseCase(repos).execute({ date: "2026-11-02" });
    expect(day[0].barberName).toBe("Antiguo");
  });
});

describe("ChangeAppointmentStatusUseCase", () => {
  let repos: ReturnType<typeof makeRepos>;
  beforeEach(() => {
    repos = makeRepos([book("a1", "2026-11-03T15:00:00Z")]);
  });

  test("guarda el nuevo estado", async () => {
    await new ChangeAppointmentStatusUseCase(repos).execute({ id: "a1", status: AppointmentStatus.CONFIRMED });
    expect(repos.data[0].status).toBe(AppointmentStatus.CONFIRMED);
  });

  test("rechaza un cambio no permitido sin tocar la cita", async () => {
    const change = new ChangeAppointmentStatusUseCase(repos);
    await expect(change.execute({ id: "a1", status: AppointmentStatus.COMPLETED })).rejects.toThrow(InvalidStatusChangeError);
    expect(repos.data[0].status).toBe(AppointmentStatus.PENDING);
  });

  test("si la cita cambió mientras tanto (venció o la confirmó el cliente), no la pisa", async () => {
    const snapshot = repos.data[0];
    repos.data[0] = snapshot.changeStatus(AppointmentStatus.AT_RISK).changeStatus(AppointmentStatus.EXPIRED);
    const stale = { ...repos, appointments: { ...repos.appointments, findById: async () => snapshot } };
    await expect(new ChangeAppointmentStatusUseCase(stale).execute({ id: "a1", status: AppointmentStatus.CONFIRMED })).rejects.toThrow(
      InvalidStatusChangeError,
    );
    expect(repos.data[0].status).toBe(AppointmentStatus.EXPIRED);
  });

  test("avisa si la cita no existe", async () => {
    const change = new ChangeAppointmentStatusUseCase(repos);
    await expect(change.execute({ id: "nada", status: AppointmentStatus.CONFIRMED })).rejects.toThrow(NotFoundError);
  });
});
