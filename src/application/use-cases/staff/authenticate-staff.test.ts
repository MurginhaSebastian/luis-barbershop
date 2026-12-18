import { describe, expect, test, vi } from "vitest";
import { CLEARED_PIN_LOCK, isValidPin, type StaffRole } from "@/core/entities/staff-access";
import { AuthenticateStaffUseCase, type StaffPinAccount, type StaffPinRepository } from "./authenticate-staff";
import { pinSchemaForRole } from "./pin-schema";

const NOW = Date.parse("2026-12-15T15:00:00Z");

function setup(role: StaffRole) {
  const account: StaffPinAccount = { staffId: "id", role, slug: "perfil", name: "Perfil", area: "BARBERIA", isActive: true,
    pinHash: "hash", tokenVersion: 1, ...CLEARED_PIN_LOCK };
  let now = new Date(NOW);
  const verifyPin = vi.fn(async (pin: string) => pin === (role === "OWNER" ? "504932" : "5049"));
  const staff: StaffPinRepository = {
    async withPinAccount(_slug, work) {
      const { value, lock } = await work(account);
      if (lock) Object.assign(account, lock);
      return value;
    },
  };
  const auth = new AuthenticateStaffUseCase({ staff, verifyPin, now: () => now });
  return { account, verifyPin, at: (minutes: number) => { now = new Date(NOW + minutes * 60_000); }, login: (pin: string) => auth.execute("perfil", pin) };
}

describe("acceso por PIN", () => {
  test.each([
    { role: "OWNER" as const, correct: "504932", wrong: "5049" },
    { role: "STAFF" as const, correct: "5049", wrong: "504932" },
  ])("Zod exige la longitud exacta de $role y contabiliza los intentos fallidos", async ({ role, correct, wrong }) => {
    const schema = pinSchemaForRole(role);
    expect(schema.safeParse(correct).success).toBe(true);
    expect(schema.safeParse(wrong).success).toBe(false);
    expect(schema.safeParse("50493").success).toBe(false);
    const t = setup(role);
    expect(await t.login(wrong)).toBeNull();
    expect(await t.login("50493")).toBeNull();
    expect(t.account.failedPinAttempts).toBe(2);
    expect(t.verifyPin).not.toHaveBeenCalled();
  });

  test("exige seis dígitos a Luis y cuatro al equipo", () => {
    expect(isValidPin("504932", "OWNER")).toBe(true);
    expect(isValidPin("5049", "OWNER")).toBe(false);
    expect(isValidPin("5049", "STAFF")).toBe(true);
    expect(isValidPin("504932", "STAFF")).toBe(false);
  });

  test.each(["0000", "1111", "1234", "4321", "7890", "000000", "123456", "987654", "901234"])("rechaza el PIN trivial %s", (pin) => {
    expect(isValidPin(pin, pin.length === 6 ? "OWNER" : "STAFF")).toBe(false);
  });

  test("STAFF bloquea 2 min, 15 min y luego de forma permanente", async () => {
    const t = setup("STAFF");
    for (let i = 0; i < 3; i++) expect(await t.login("5179")).toBeNull();
    expect(t.account.lockedUntil).toEqual(new Date(NOW + 2 * 60_000));
    expect(await t.login("5049")).toBeNull();
    expect(t.verifyPin).toHaveBeenCalledTimes(3);
    t.at(2);
    await t.login("5179");
    await t.login("5179");
    expect(t.account.lockedUntil).toEqual(new Date(NOW + 17 * 60_000));
    t.at(17);
    for (let i = 0; i < 3; i++) await t.login("5179");
    t.at(120);
    expect(t.account.permanentlyLocked).toBe(true);
    expect(await t.login("5049")).toBeNull();
  });

  test("OWNER bloquea 5 min y permanentemente al quinto fallo", async () => {
    const t = setup("OWNER");
    for (let i = 0; i < 3; i++) await t.login("517928");
    expect(t.account.lockedUntil).toEqual(new Date(NOW + 5 * 60_000));
    expect(await t.login("504932")).toBeNull();
    t.at(5);
    await t.login("517928");
    await t.login("517928");
    expect(t.account.permanentlyLocked).toBe(true);
  });

  test("una entrada válida corta la racha de fallos", async () => {
    const t = setup("STAFF");
    await t.login("5179");
    expect(await t.login("5049")).toEqual({ staffId: "id", role: "STAFF", tokenVersion: 1 });
    expect(t.account.failedPinAttempts).toBe(0);
  });
});
