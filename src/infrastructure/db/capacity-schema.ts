import { sql } from "drizzle-orm";
import { check, index, pgTable, timestamp, uuid } from "drizzle-orm/pg-core";
import { barbers } from "./schema";

export const capacityRestrictions = pgTable("capacity_restrictions", {
  id: uuid().primaryKey().defaultRandom(),
  staffId: uuid("staff_id").references(() => barbers.id),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
  endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
}, (t) => [
  index("capacity_restrictions_staff_range_idx").on(t.staffId, t.startsAt, t.endsAt),
  check("capacity_restrictions_valid_range", sql`${t.endsAt} > ${t.startsAt}`),
]);
