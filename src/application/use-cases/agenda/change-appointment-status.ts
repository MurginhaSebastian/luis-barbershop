import type { IAppointmentRepository } from "@/application/ports/repositories/appointment-repository";
import { CONSULTATION_CUT_ID } from "@/core/entities/catalog";
import { AppointmentStatus } from "@/core/entities/appointment";
import { InvalidStatusChangeError, NotFoundError } from "@/core/errors/domain-errors";

export class ChangeAppointmentStatusUseCase {
  constructor(private readonly deps: { appointments: IAppointmentRepository }) {}

  async execute({ id, status }: { id: string; status: AppointmentStatus }): Promise<void> {
    const appointment = await this.deps.appointments.findById(id);
    if (!appointment) throw new NotFoundError("La cita");
    if (appointment.status === AppointmentStatus.IN_PROGRESS || status === AppointmentStatus.IN_PROGRESS || ((appointment.isServicePendingDefinition || !appointment.services.length || appointment.services.some((service) => service.serviceId === CONSULTATION_CUT_ID)) && status === AppointmentStatus.COMPLETED)) {
      throw new InvalidStatusChangeError();
    }
    // Si cambió mientras tanto (el cliente confirmó o venció), no se pisa: el barbero recarga y decide.
    const changed = await this.deps.appointments.updateStatus(appointment.changeStatus(status), appointment.status);
    if (!changed) throw new InvalidStatusChangeError();
  }
}
