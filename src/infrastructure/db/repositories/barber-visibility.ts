import { and, eq } from "drizzle-orm";
import { barbers } from "../schema";

/** Los profesionales retirados de pruebas conservan sus relaciones históricas. */
export const realBarbers = eq(barbers.isDemo, false);
export const activeRealBarbers = and(realBarbers, eq(barbers.active, true));
