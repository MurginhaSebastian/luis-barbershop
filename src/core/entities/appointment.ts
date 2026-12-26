import { InvalidAppointmentError, InvalidStatusChangeError } from "../errors/domain-errors";
import { BORN_CONFIRMED_UNDER_MINUTES, CUSTOMER_CANCEL_MIN_MINUTES } from "../scheduling/booking-policy";
import { shopDateOf, shopDayRange } from "../scheduling/availability";
import { turnDurationMinutes } from "../scheduling/turn-duration";
import { MINUTE_MS, TimeSlot } from "./time-slot";
import type { ServiceArea } from "./catalog";
import type { StaffArea } from "./staff-access";

export const AppointmentStatus = {
  PENDING: "PENDING",
  CONFIRMED: "CONFIRMED",
  IN_PROGRESS: "IN_PROGRESS",
  COMPLETED: "COMPLETED",
  CANCELLED: "CANCELLED",
  NO_SHOW: "NO_SHOW",
  /** Liberación condicional: faltan 15 min y no confirmó. Sigue siendo suya, pero otro cliente puede tomar el hueco. */
  AT_RISK: "AT_RISK",
  /** Nadie la confirmó a tiempo o otro cliente tomó su hueco en riesgo. */
  EXPIRED: "EXPIRED",
} as const;
export type AppointmentStatus = (typeof AppointmentStatus)[keyof typeof AppointmentStatus];

// Debe coincidir con el WHERE de appointments_no_overlap. Una cita en riesgo no bloquea.
const BLOCKING_STATUSES: ReadonlySet<AppointmentStatus> = new Set([AppointmentStatus.PENDING, AppointmentStatus.CONFIRMED, AppointmentStatus.IN_PROGRESS]);

// Una cita cancelada o vencida no se reabre: su hora ya podría ser de otro cliente. Una confirmada no vence.
const ALLOWED_CHANGES: Record<AppointmentStatus, readonly AppointmentStatus[]> = {
  // Una pendiente no vence directamente: antes pasa por en riesgo. Así "vencida" siempre significa que estuvo en
  // riesgo (no confirmó a tiempo) y el asistente puede decir con certeza que otro tomó su hora o que pasó.
  PENDING: ["CONFIRMED", "CANCELLED", "NO_SHOW", "AT_RISK"],
  CONFIRMED: ["COMPLETED", "CANCELLED", "NO_SHOW"],
  IN_PROGRESS: ["COMPLETED"],
  // Confirma tarde (si nadie tomó el hueco), llega igual o se pierde.
  AT_RISK: ["CONFIRMED", "COMPLETED", "CANCELLED", "NO_SHOW", "EXPIRED"],
  COMPLETED: [],
  CANCELLED: [],
  NO_SHOW: [],
  EXPIRED: [],
};

/** Foto del servicio al reservar: si luego cambia el precio, la cita conserva el suyo. */
export interface ServiceLine {
  serviceId: string;
  name: string;
  durationMinutes: number;
  priceCents: number;
}

export interface ProductLine {
  productId: string;
  name: string;
  quantity: number;
  unitPriceCents: number;
}

export interface AppointmentProps {
  id: string;
  barberId: string;
  customerId: string;
  /** Quien reservó, tal como lo escribió: un celular lo puede usar más de una persona. */
  customerName: string;
  slot: TimeSlot;
  status: AppointmentStatus;
  services: readonly ServiceLine[];
  products: readonly ProductLine[];
  source?: AppointmentSource;
  startedAt?: Date | null;
  groupId?: string | null;
  isServicePendingDefinition?: boolean;
  turnDate?: string | null;
  dailyTurnNumber?: number | null;
  /** Preferencia de corte o aclaración del cliente, visible para el barbero. */
  notes?: string | null;
  createdAt?: Date | null;
  completedAt?: Date | null;
  autoClosed?: boolean;
  needsServiceAssignment?: boolean;
  extensionMinutes?: number;
}

export const APPOINTMENT_SOURCES = ["LEGACY", "WHATSAPP", "PANEL", "WALK_IN"] as const;
export type AppointmentSource = (typeof APPOINTMENT_SOURCES)[number];

export class Appointment {
  private constructor(
    readonly id: string,
    readonly barberId: string,
    readonly customerId: string,
    readonly customerName: string,
    readonly slot: TimeSlot,
    readonly status: AppointmentStatus,
    readonly services: readonly ServiceLine[],
    readonly products: readonly ProductLine[],
    readonly source: AppointmentSource,
    readonly startedAt: Date | null,
    readonly groupId: string | null,
    readonly isServicePendingDefinition: boolean,
    readonly turnDate: string | null,
    readonly dailyTurnNumber: number | null,
    readonly notes: string | null,
    readonly createdAt: Date | null,
    readonly completedAt: Date | null,
    readonly autoClosed: boolean,
    readonly needsServiceAssignment: boolean,
    readonly extensionMinutes: number,
  ) {}

  /**
   * Nueva reserva: dura la suma de sus servicios. Nace PENDING si se reserva con 2 h o más de antelación y
   * CONFIRMED si es con menos (el "cazador de huecos" no tiene tiempo de confirmar: ya viene).
   */
  static book(input: Omit<AppointmentProps, "slot" | "status"> & { start: Date; bookedAt: Date; area?: ServiceArea | StaffArea }): Appointment {
    if (input.services.length === 0 && !input.isServicePendingDefinition) {
      throw new InvalidAppointmentError("La cita necesita al menos un servicio.");
    }
    if (input.products.some((p) => !Number.isInteger(p.quantity) || p.quantity < 1)) {
      throw new InvalidAppointmentError("La cantidad de cada producto debe ser un entero positivo.");
    }
    const slot = TimeSlot.ofMinutes(input.start, totalDuration(input.services, input.area));
    const soon = input.start.getTime() - input.bookedAt.getTime() < BORN_CONFIRMED_UNDER_MINUTES * MINUTE_MS;
    return Appointment.restore({ ...input, createdAt: input.bookedAt, slot, status: soon ? AppointmentStatus.CONFIRMED : AppointmentStatus.PENDING });
  }

  /** Reserva manual desde el panel del barbero: nace confirmada sin importar cuánta antelación falte. */
  static bookConfirmed(input: Omit<AppointmentProps, "slot" | "status"> & { start: Date; area?: ServiceArea | StaffArea }): Appointment {
    if (input.services.length === 0) {
      throw new InvalidAppointmentError("La cita necesita al menos un servicio.");
    }
    if (input.products.some((p) => !Number.isInteger(p.quantity) || p.quantity < 1)) {
      throw new InvalidAppointmentError("La cantidad de cada producto debe ser un entero positivo.");
    }
    const slot = TimeSlot.ofMinutes(input.start, totalDuration(input.services, input.area));
    return Appointment.restore({ ...input, slot, status: AppointmentStatus.CONFIRMED });
  }

  /** Reconstruye una cita ya persistida (uso de los repositorios). */
  static restore(p: AppointmentProps): Appointment {
    return new Appointment(p.id, p.barberId, p.customerId, p.customerName, p.slot, p.status, p.services, p.products,
      p.source ?? "LEGACY", p.startedAt ?? null, p.groupId ?? null, p.isServicePendingDefinition ?? false, p.turnDate ?? null, p.dailyTurnNumber ?? null,
      p.notes ?? null, p.createdAt ?? null, p.completedAt ?? null, p.autoClosed ?? false, p.needsServiceAssignment ?? false, p.extensionMinutes ?? 0);
  }

  changeStatus(status: AppointmentStatus): Appointment {
    if (!ALLOWED_CHANGES[this.status].includes(status)) throw new InvalidStatusChangeError();
    return Appointment.restore({ ...this, status });
  }

  /**
   * ¿Puede cancelarla el propio cliente? Con 35 min o más de antelación, sí. Con menos, solo si aún no la había
   * confirmado (responde "no podré ir" al aviso de -35 min); una confirmada, ya no: debe avisar a la barbería.
   */
  customerCanCancel(now: Date): boolean {
    const minutesLeft = (this.slot.start.getTime() - now.getTime()) / MINUTE_MS;
    if (minutesLeft >= CUSTOMER_CANCEL_MIN_MINUTES) return ALLOWED_CHANGES[this.status].includes(AppointmentStatus.CANCELLED);
    return (this.status === AppointmentStatus.PENDING || this.status === AppointmentStatus.AT_RISK) && minutesLeft > 0;
  }

  blocksSchedule(): boolean {
    return BLOCKING_STATUSES.has(this.status);
  }

  occupiedSlot(now: Date): TimeSlot | null {
    if (this.status === AppointmentStatus.IN_PROGRESS && this.startedAt) return inChairSlot(this.slot, this.startedAt, now);
    return this.blocksSchedule() ? this.slot : null;
  }

  get totalCents(): number {
    return (
      this.services.reduce((sum, s) => sum + s.priceCents, 0) +
      this.products.reduce((sum, p) => sum + p.unitPriceCents * p.quantity, 0)
    );
  }
}

export function inChairSlot(slot: TimeSlot, startedAt: Date, now: Date): TimeSlot {
  // Si se supera la estimación, ya no hay hora de salida fiable. No se promete otro turno hoy hasta finalizar.
  const estimatedEnd = Math.max(slot.end.getTime(), startedAt.getTime() + slot.durationMinutes * MINUTE_MS);
  const end = now.getTime() >= estimatedEnd ? shopDayRange(shopDateOf(now)).end.getTime() : estimatedEnd;
  return TimeSlot.create(
    new Date(Math.min(slot.start.getTime(), startedAt.getTime())),
    new Date(end),
  );
}

export function totalDuration(services: readonly { durationMinutes: number; area?: ServiceArea }[], area?: ServiceArea | StaffArea): number {
  return turnDurationMinutes(services.length ? services.reduce((sum, s) => sum + s.durationMinutes, 0) : undefined, area ?? services[0]?.area);
}
