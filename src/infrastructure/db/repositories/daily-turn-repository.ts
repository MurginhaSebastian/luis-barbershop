import { and, eq, sql } from "drizzle-orm";
import type { StaffArea } from "@/core/entities/staff-access";
import { shopDateOf } from "@/core/scheduling/availability";
import type { Db } from "../client";
import { dailyTurns } from "../schema";

/** Un mismo registro de numeración para la fila de espera y la atención que la sustituye. */
export async function reserveDailyTurns(tx: Pick<Db, "execute" | "insert" | "select">, area: StaffArea, now: Date, quantity: number) {
  const turnDate = shopDateOf(now);
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`daily-turn:${turnDate}:${area}`}, 0))`);
  const [last] = await tx.select({ maximum: sql<number>`coalesce(max(${dailyTurns.dailyTurnNumber}), 0)` }).from(dailyTurns)
    .where(and(eq(dailyTurns.turnDate, turnDate), eq(dailyTurns.area, area)));
  const allocated = Array.from({ length: quantity }, (_, index) => ({ turnDate, area, dailyTurnNumber: Number(last.maximum) + index + 1 }));
  await tx.insert(dailyTurns).values(allocated);
  return allocated;
}
