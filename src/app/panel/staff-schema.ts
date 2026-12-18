import { z } from "zod";
import { STAFF_AREAS, type StaffRole } from "@/core/entities/staff-access";
import { pinSchemaForRole } from "@/application/use-cases/staff/pin-schema";

export const staffName = z.string().max(90).transform((name) => name.normalize("NFC").trim().replace(/ +/gu, " "))
  .pipe(z.string().min(2).max(60).regex(/^[\p{L}\p{N}]+(?: [\p{L}\p{N}]+)*$/u, "Usa solo letras, números y espacios."));

const pinCommand = z.object({ type: z.literal("pin"), id: z.uuid(), pin: z.string().regex(/^\d{4,6}$/u).optional(),
  method: z.enum(["pin", "password"]), credential: z.string().min(1).max(200) }).strict();

export const staffPinCommandForRole = (role: StaffRole) => pinCommand.extend({ pin: pinSchemaForRole(role).optional() });

export const staffCommand = z.discriminatedUnion("type", [
  z.object({ type: z.literal("profile"), id: z.uuid().optional(), name: staffName, area: z.enum(STAFF_AREAS), isActive: z.boolean() }).strict(),
  pinCommand,
]);
