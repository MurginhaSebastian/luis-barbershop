import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import { eq, lte, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { panelPinAttempts as attempts } from "../db/schema";

const LIMIT = 10;
const WINDOW_MS = 15 * 60_000;

export function panelClientIp(headers: Headers): string {
  // Railway repone el primer valor de X-Forwarded-For en su proxy de entrada.
  const ip = headers.get("x-forwarded-for")?.split(",")[0].trim() || headers.get("x-real-ip")?.trim() || "";
  return isIP(ip) ? ip.toLowerCase().replace(/^::ffff:(?=\d)/u, "") : "local";
}

/** Reserva un intento atómicamente. Devuelve 0 si se admite o los segundos restantes del límite. */
export async function consumePinAttempt(db: Db, ip: string, secret: string, now = new Date()): Promise<number> {
  const ipKey = createHmac("sha256", secret).update(`panel-ip:${ip}`).digest("hex");
  const expiresAt = new Date(now.getTime() + WINDOW_MS);
  const expired = lte(attempts.expiresAt, now);
  const [allowed] = await db.insert(attempts).values({ ipKey, expiresAt, attempts: 1 }).onConflictDoUpdate({
    target: attempts.ipKey,
    set: {
      attempts: sql`CASE WHEN ${expired} THEN 1 ELSE ${attempts.attempts} + 1 END`,
      expiresAt: sql`CASE WHEN ${expired} THEN excluded.expires_at ELSE ${attempts.expiresAt} END`,
    },
    setWhere: sql`${expired} OR ${attempts.attempts} < ${LIMIT}`,
  }).returning({ ipKey: attempts.ipKey });
  if (allowed) return 0;
  const [entry] = await db.select({ expiresAt: attempts.expiresAt }).from(attempts).where(eq(attempts.ipKey, ipKey));
  return Math.max(1, Math.ceil(((entry?.expiresAt ?? expiresAt).getTime() - now.getTime()) / 1000));
}
