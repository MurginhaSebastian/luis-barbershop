export const STAFF_ROLES = ["OWNER", "STAFF"] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];
export const STAFF_AREAS = ["BARBERIA", "SPA"] as const;
export type StaffArea = (typeof STAFF_AREAS)[number];
export const STAFF_AREA_LABEL: Record<StaffArea, string> = { BARBERIA: "Barbería", SPA: "Spa" };

export interface StaffSession {
  staffId: string;
  role: StaffRole;
  tokenVersion: number;
}

export interface PinLock {
  failedPinAttempts: number;
  lockedUntil: Date | null;
  permanentlyLocked: boolean;
}

export const CLEARED_PIN_LOCK: PinLock = { failedPinAttempts: 0, lockedUntil: null, permanentlyLocked: false };
export const pinLength = (role: StaffRole) => role === "OWNER" ? 6 : 4;

export function isValidPin(pin: string, role: StaffRole): boolean {
  if (pin.length !== pinLength(role) || !/^\d+$/.test(pin) || /^(\d)\1+$/.test(pin)) return false;
  return !"012345678901234".includes(pin) && !"987654321098765".includes(pin);
}

export function isPinLocked(lock: PinLock, now: Date): boolean {
  return lock.permanentlyLocked || (lock.lockedUntil !== null && lock.lockedUntil > now);
}

export function nextPinFailure(role: StaffRole, failures: number, now: Date): PinLock {
  const count = failures + 1;
  const permanentlyLocked = count >= (role === "OWNER" ? 5 : 8);
  const minutes = count === 3 ? (role === "OWNER" ? 5 : 2) : role === "STAFF" && count === 5 ? 15 : 0;
  return { failedPinAttempts: count, permanentlyLocked, lockedUntil: minutes ? new Date(now.getTime() + minutes * 60_000) : null };
}
