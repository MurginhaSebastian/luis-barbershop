import { sql } from "drizzle-orm";
import { boolean, check, index, integer, pgTable, serial, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { barbers, services, staffArea } from "./schema";

export const waitingQueue = pgTable("waiting_queue", {
  id: uuid().primaryKey().defaultRandom(),
  staffId: uuid("staff_id").references(() => barbers.id),
  area: staffArea().notNull(),
  groupId: uuid("group_id").notNull(),
  name: text().notNull(),
  position: serial().notNull(),
  serviceId: uuid("service_id").references(() => services.id),
  durationMinutes: integer("duration_minutes").notNull(),
  isServicePendingDefinition: boolean("is_service_pending_definition").notNull(),
  status: text().$type<"WAITING" | "CANCELLED">().notNull().default("WAITING"),
  voidedAt: timestamp("voided_at", { withTimezone: true, mode: "date" }),
  voidedByStaffId: uuid("voided_by_staff_id").references(() => barbers.id),
  voidedReason: text("voided_reason"),
  ownerAlertAt: timestamp("owner_alert_at", { withTimezone: true, mode: "date" }),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (t) => [
  check("waiting_queue_status", sql`${t.status} in ('WAITING', 'CANCELLED')`),
  index("waiting_queue_area_position_idx").on(t.area, t.position),
  check("waiting_queue_positive_duration", sql`${t.durationMinutes} > 0`),
  check("waiting_queue_pending_service", sql`${t.isServicePendingDefinition} = (${t.serviceId} is null)`),
]);
