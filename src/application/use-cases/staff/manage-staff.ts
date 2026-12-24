import { isValidPin, type StaffArea, type StaffRole, type StaffSession } from "@/core/entities/staff-access";
import { pinSchemaForRole } from "./pin-schema";

export interface StaffChanges {
  id?: string;
  name: string;
  area: StaffArea;
  areas?: StaffArea[];
  isActive: boolean;
  allowStaffVoidActiveCut?: boolean;
  allowStaffDeleteWaiting?: boolean;
}

export interface StaffManagementRepository {
  saveProfile(owner: StaffSession, changes: StaffChanges): Promise<boolean>;
  resetPin(owner: StaffSession, id: string, role: StaffRole, hash: string, now: Date): Promise<boolean>;
}

export class ManageStaffUseCase {
  constructor(private readonly deps: {
    staff: StaffManagementRepository;
    hashPin: (pin: string) => Promise<string>;
    now: () => Date;
  }) {}

  saveProfile(owner: StaffSession, changes: StaffChanges): Promise<boolean> {
    return owner.role === "OWNER" ? this.deps.staff.saveProfile(owner, changes) : Promise.resolve(false);
  }

  async resetPin(owner: StaffSession, target: { staffId: string; role: StaffRole }, pin: string,
    confirmOwner: () => Promise<boolean>): Promise<{ ok: true } | { error: string }> {
    if (owner.role !== "OWNER" || !await confirmOwner()) return { error: "La credencial de Luis no es válida." };
    if (!pinSchemaForRole(target.role).safeParse(pin).success || !isValidPin(pin, target.role)) return { error: "El PIN debe tener la longitud indicada y evitar números repetidos o consecutivos." };
    const hash = await this.deps.hashPin(pin);
    const changed = await this.deps.staff.resetPin(owner, target.staffId, target.role, hash, this.deps.now());
    return changed ? { ok: true } : { error: "No se pudo guardar el PIN. Vuelve a entrar al panel." };
  }
}
