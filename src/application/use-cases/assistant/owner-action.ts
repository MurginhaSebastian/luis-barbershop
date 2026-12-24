import { z } from "zod";
import { capacityWindowSchema } from "../agenda/capacity-input";
import type { Service } from "@/core/entities/catalog";
export type OwnerServiceChange = { before: Service | null; after: Service };
import type { OwnerAppointmentSnapshot } from "./owner-appointment";

const staffArea = z.enum(["BARBERIA", "SPA"]);
export const ownerActionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("booking"), area: z.enum(["barberia", "spa"]), mode: z.enum(["parallel", "sequential"]),
    customerName: z.string().trim().min(2).max(100), customerPhone: z.string().optional().nullable(),
    people: z.array(z.object({ name: z.string().optional(), serviceId: z.uuid().nullable().optional() })).min(1).max(5),
    barberId: z.uuid().nullable().optional(), start: z.iso.datetime({ offset: true }),
  }),
  z.object({
    kind: z.literal("queue"), area: staffArea, staffId: z.uuid().nullable(), quantity: z.number().int().min(1).max(5),
    name: z.string().optional(), serviceId: z.uuid().nullable().optional(),
  }),
  capacityWindowSchema.extend({ kind: z.literal("capacity"), operation: z.enum(["pause", "resume"]) }),
  z.object({
    kind: z.literal("absence"), barberId: z.uuid(), from: z.iso.date(), to: z.iso.date(),
    fromTime: z.string().regex(/^\d{2}:\d{2}$/).optional(), toTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
    reason: z.string().trim().min(1).max(100), quick: z.boolean().optional(),
  }),
  z.object({ kind: z.literal("service"), operation: z.enum(["create", "update"]), serviceId: z.uuid().optional(), name: z.string().trim().min(2).max(60), area: z.enum(["barberia", "spa"]).optional(), priceCents: z.number().int().min(0).optional(), durationMinutes: z.number().int().min(5).max(300).optional(), active: z.boolean().optional() }),
  z.object({
    kind: z.literal("appointment"), operation: z.enum(["cancel", "reschedule"]),
    appointmentId: z.uuid().optional(), groupId: z.uuid().optional(), wholeGroup: z.boolean().optional(), memberNumber: z.number().int().min(1).max(5).optional(),
    customerName: z.string().trim().min(1).max(100).optional(), barberId: z.uuid().optional(), date: z.iso.date().optional(), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
    start: z.iso.datetime({ offset: true }).optional(), newBarberId: z.uuid().optional(), reason: z.string().trim().max(250).optional(),
  }),
]);

export type OwnerAction = z.infer<typeof ownerActionSchema>;
export interface OwnerPreparation {
  action: OwnerAction;
  summary: string;
  acknowledgedIds?: string[];
  expectedBarberIds?: string[];
  expectedDurations?: number[];
  expectedCapacityDate?: string;
  appointmentSnapshots?: OwnerAppointmentSnapshot[];
  choices?: OwnerAction[];
  serviceChange?: OwnerServiceChange;
}
export interface OwnerPendingStore {
  save(phone: string, action: OwnerPreparation, now: Date): Promise<void>;
  take(phone: string, now: Date): Promise<OwnerPreparation | "expired" | null>;
}
