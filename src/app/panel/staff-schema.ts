import { z } from "zod";
import { STAFF_AREAS } from "@/core/entities/staff-access";

export const staffName = z.string().max(90).transform((name) => name.normalize("NFC").trim().replace(/ +/gu, " "))
  .pipe(z.string().min(2).max(60).regex(/^[\p{L}\p{N}]+(?: [\p{L}\p{N}]+)*$/u, "Usa solo letras, números y espacios."));

export const staffCommand = z.discriminatedUnion("type", [
  z.object({ type: z.literal("profile"), id: z.uuid().optional(), name: staffName, area: z.enum(STAFF_AREAS), isActive: z.boolean() }).strict(),
  z.object({ type: z.literal("pin"), id: z.uuid(), pin: z.string().regex(/^\d{4,6}$/u).optional(),
    method: z.enum(["pin", "password"]), credential: z.string().min(1).max(200) }).strict(),
]);
