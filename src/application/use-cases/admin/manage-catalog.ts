import type { IAppointmentRepository } from "@/application/ports/repositories/appointment-repository";
import type { IBarberRepository } from "@/application/ports/repositories/barber-repository";
import type { IAdminProductRepository } from "@/application/ports/repositories/product-repository";
import type { IAdminServiceRepository, ServiceGoalChange } from "@/application/ports/repositories/service-repository";
import { assertBarberChange, assertValidBarber, assertValidProduct, assertValidService } from "@/core/catalog/rules";
import type { Barber, Product, Service } from "@/core/entities/catalog";
import { TimeSlot } from "@/core/entities/time-slot";
import { bookingWindow } from "@/core/scheduling/availability";

/** Sin id es un alta. */
type Input<T extends { id: string }> = Omit<T, "id"> & { id?: string };

export interface ManageCatalogDeps {
  services: IAdminServiceRepository;
  products: IAdminProductRepository;
  barbers: IBarberRepository;
  appointments: IAppointmentRepository;
  now: () => Date;
}

export class ManageCatalogUseCase {
  constructor(private readonly deps: ManageCatalogDeps) {}

  listServices = () => this.deps.services.findAll();
  listProducts = () => this.deps.products.findAll();
  listBarbers = () => this.deps.barbers.findAll();

  async saveService(input: Input<Service>, goal?: ServiceGoalChange): Promise<void> {
    assertValidService(input);
    if (goal) await this.deps.services.save(withId(input), Boolean(input.id), goal);
    else await this.deps.services.save(withId(input), Boolean(input.id));
  }

  async saveProduct(input: Input<Product>): Promise<void> {
    assertValidProduct(input);
    await this.deps.products.save(withId(input), Boolean(input.id));
  }

  deleteService = (id: string) => this.deps.services.delete(id, this.deps.now());
  deleteProduct = (id: string) => this.deps.products.delete(id, this.deps.now());

  /** Devuelve cuántas citas futuras conserva un barbero al ocultarlo: no se cancelan solas. */
  async saveBarber(input: Input<Barber>): Promise<{ upcoming: number }> {
    assertValidBarber(input);
    const barber = withId(input);
    if (input.id) {
      const current = await this.deps.barbers.findById(input.id);
      if (current) assertBarberChange(current, barber);
      barber.isOwner = current?.isOwner ?? false;
      if (current?.isOwner) barber.areas = current.areas; // el dueño no tiene formulario: conserva las suyas
    } else {
      // El primer barbero que se crea es el dueño.
      barber.isOwner = (await this.deps.barbers.findAll()).length === 0;
    }
    await this.deps.barbers.save(barber);
    if (barber.active) return { upcoming: 0 };

    const now = this.deps.now();
    const range = TimeSlot.create(now, bookingWindow(now).notAfter);
    const appointments = await this.deps.appointments.findByBarberInRange(barber.id, range);
    return { upcoming: appointments.filter((a) => a.blocksSchedule()).length };
  }
}

function withId<T extends { id: string; name: string }>(input: Input<T>): T {
  return { ...input, id: input.id ?? crypto.randomUUID(), name: input.name.trim() } as T;
}
