import { createHmac, randomInt } from "node:crypto";
import { isValidPin, pinLength, type StaffRole } from "@/core/entities/staff-access";
import { hashPassword, verifyPassword } from "./password";

// Evita que una copia de la base baste para probar todos los PIN cortos fuera del servidor.
const peppered = (pin: string, secret: string) => createHmac("sha256", secret).update(`panel-pin:${pin}`).digest("hex");

export const hashStaffPin = (pin: string, secret: string) => hashPassword(peppered(pin, secret));
export const verifyStaffPin = (pin: string, hash: string, secret: string) => verifyPassword(peppered(pin, secret), hash);

export function generateStaffPin(role: StaffRole): string {
  const length = pinLength(role);
  let pin: string;
  do {
    pin = String(randomInt(10 ** length)).padStart(length, "0");
  } while (!isValidPin(pin, role));
  return pin;
}
