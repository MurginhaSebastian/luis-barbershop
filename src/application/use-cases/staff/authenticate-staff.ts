import { CLEARED_PIN_LOCK, isPinLocked, isValidPin, nextPinFailure, type PinLock, type StaffArea, type StaffSession } from "@/core/entities/staff-access";
import { pinSchemaForRole } from "./pin-schema";

export interface StaffAccount extends StaffSession {
  name: string;
  slug: string | null;
  area: StaffArea;
  isActive: boolean;
  allowStaffVoidActiveCut?: boolean;
  allowStaffDeleteWaiting?: boolean;
}

export interface StaffPinAccount extends StaffAccount, PinLock {
  pinHash: string | null;
}

export interface StaffPinRepository {
  withPinAccount<T>(slug: string, work: (account: StaffPinAccount | null) => Promise<{ value: T; lock?: PinLock }>): Promise<T>;
}

type Result = StaffSession | null;

export class AuthenticateStaffUseCase {
  constructor(private readonly deps: {
    staff: StaffPinRepository;
    verifyPin: (pin: string, hash: string) => Promise<boolean>;
    now: () => Date;
  }) {}

  execute(slug: string, pin: string): Promise<Result> {
    return this.deps.staff.withPinAccount<Result>(slug, async (account) => {
      const now = this.deps.now();
      if (!account?.isActive || !account.pinHash || isPinLocked(account, now)) return { value: null };
      if (!pinSchemaForRole(account.role).safeParse(pin).success || !isValidPin(pin, account.role) || !await this.deps.verifyPin(pin, account.pinHash)) {
        return { value: null, lock: nextPinFailure(account.role, account.failedPinAttempts, now) };
      }
      const { staffId, role, tokenVersion } = account;
      return { value: { staffId, role, tokenVersion }, lock: CLEARED_PIN_LOCK };
    });
  }
}
