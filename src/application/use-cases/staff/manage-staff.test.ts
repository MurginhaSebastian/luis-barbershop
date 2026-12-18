import { expect, test, vi } from "vitest";
import { ManageStaffUseCase } from "./manage-staff";

const owner = { staffId: "luis", role: "OWNER", tokenVersion: 1 } as const;
const target = { staffId: "keyler", role: "STAFF" } as const;

function setup() {
  const resetPin = vi.fn(async () => true);
  const hashPin = vi.fn(async () => "hash-seguro");
  const now = new Date("2026-12-15T15:00:00Z");
  const useCase = new ManageStaffUseCase({ staff: { resetPin, saveProfile: vi.fn() }, hashPin, now: () => now });
  return { useCase, resetPin, hashPin, now };
}

test("exige un PIN manual válido, guarda solamente el hash y no devuelve el PIN", async () => {
  const { useCase, resetPin, hashPin, now } = setup();
  const confirmed = async () => true;
  for (const pin of ["", "1234", "0000", "50493", "504932"]) {
    expect(await useCase.resetPin(owner, target, pin, confirmed)).toHaveProperty("error");
  }
  expect(hashPin).not.toHaveBeenCalled();
  expect(resetPin).not.toHaveBeenCalled();
  expect(await useCase.resetPin(owner, target, "5049", confirmed)).toEqual({ ok: true });
  expect(hashPin).toHaveBeenCalledExactlyOnceWith("5049");
  expect(resetPin).toHaveBeenCalledExactlyOnceWith(owner, target.staffId, "STAFF", "hash-seguro", now);
});

test("ni el personal ni una credencial del propietario incorrecta pueden cambiar PIN", async () => {
  const { useCase, resetPin, hashPin } = setup();
  const confirmOwner = vi.fn(async () => false);
  expect(await useCase.resetPin({ ...owner, role: "STAFF" }, target, "5049", confirmOwner)).toHaveProperty("error");
  expect(confirmOwner).not.toHaveBeenCalled();
  expect(await useCase.resetPin(owner, target, "5049", confirmOwner)).toHaveProperty("error");
  expect(hashPin).not.toHaveBeenCalled();
  expect(resetPin).not.toHaveBeenCalled();
});
