import type { IAppointmentRepository } from "@/application/ports/repositories/appointment-repository";
import { shopDateOf, shopDayRange } from "@/core/scheduling/availability";

export class GetStaffDayUseCase {
  constructor(private readonly appointments: Pick<IAppointmentRepository, "findByBarberInRange">) {}

  async execute(staffId: string, now: Date) {
    const range = shopDayRange(shopDateOf(now));
    const items = await this.appointments.findByBarberInRange(staffId, range);
    return items.filter((appointment) => appointment.barberId === staffId)
      .toSorted((a, b) => a.slot.start.getTime() - b.slot.start.getTime())
      .map((appointment) => ({ id: appointment.id, start: appointment.slot.start, end: appointment.slot.end,
        customerName: appointment.customerName, status: appointment.status, services: appointment.services.map((line) => line.name) }));
  }
}
