import { isValidPin, type StaffArea, type StaffRole, type StaffSession } from "@/core/entities/staff-access";
import { pinSchemaForRole } from "./pin-schema";

export interface StaffChanges {
  id?: string;
  name: string;
  area: StaffArea;
  isActive: boolean;
}

export interface StaffManagementRepository {
  saveProfile(owner: StaffSession, changes: StaffChanges): Promise<boolean>;
  resetPin(owner: StaffSession, id: string, role: StaffRole, hash: string, now: Date): Promise<boolean>;
}

export class ManageStaffUseCase {
  constructor(private readonly deps: {
    staff: StaffManagementRepository;
    generatePin: (role: StaffRole) => string;
    hashPin: (pin: string) => Promise<string>;
    now: () => Date;
  }) {}

  saveProfile(owner: StaffSession, changes: StaffChanges): Promise<boolean> {
    return owner.role === "OWNER" ? this.deps.staff.saveProfile(owner, changes) : Promise.resolve(false);
  }

  async resetPin(owner: StaffSession, target: { staffId: string; role: StaffRole }, requested: string | undefined,
    confirmOwner: () => Promise<boolean>): Promise<{ pin: string } | { error: string }> {
    if (owner.role !== "OWNER" || !await confirmOwner()) return { error: "La credencial de Luis no es válida." };
    const pin = requested ?? this.deps.generatePin(target.role);
    if (!pinSchemaForRole(target.role).safeParse(pin).success || !isValidPin(pin, target.role)) return { error: "El PIN debe tener la longitud indicada y evitar números repetidos o consecutivos." };
    const hash = await this.deps.hashPin(pin);
    const changed = await this.deps.staff.resetPin(owner, target.staffId, target.role, hash, this.deps.now());
    return changed ? { pin } : { error: "No se pudo guardar el PIN. Vuelve a entrar al panel." };
  }
}
