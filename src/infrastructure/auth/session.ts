import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { STAFF_ROLES, type StaffRole, type StaffSession } from "@/core/entities/staff-access";
import type { StaffAccount } from "@/application/use-cases/staff/authenticate-staff";

export const PANEL_SESSION_COOKIE = "panel_staff_session";
export const sessionMaxAge = (role: StaffRole) => (role === "OWNER" ? 12 : 24) * 3600;
const claims = z.object({ staffId: z.uuid(), role: z.enum(STAFF_ROLES), tokenVersion: z.int().positive(), expiresAt: z.int().positive() }).strict();

const sign = (payload: string, secret: string) => createHmac("sha256", secret).update(`panel-session:${payload}`).digest("base64url");

export function createSessionToken(session: StaffSession, secret: string, now: Date): string {
  const { staffId, role, tokenVersion } = session;
  const payload = Buffer.from(JSON.stringify({ staffId, role, tokenVersion, expiresAt: now.getTime() + sessionMaxAge(role) * 1000 })).toString("base64url");
  return `${payload}.${sign(payload, secret)}`;
}

export function readSessionToken(token: string | undefined, secret: string, now: Date): StaffSession | null {
  if (!token || !/^[\w-]{1,320}\.[\w-]{43}$/u.test(token)) return null;
  const [payload, signature] = token.split(".");
  const expected = Buffer.from(sign(payload, secret));
  const received = Buffer.from(signature);
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) return null;
  try {
    const decoded = claims.safeParse(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")));
    if (!decoded.success || decoded.data.expiresAt <= now.getTime()) return null;
    const { staffId, role, tokenVersion } = decoded.data;
    return { staffId, role, tokenVersion };
  } catch {
    return null;
  }
}

export async function resolveStaffSession(token: string | undefined, secret: string, now: Date,
  findAccount: (id: string) => Promise<StaffAccount | null>): Promise<StaffAccount | null> {
  const session = readSessionToken(token, secret, now);
  if (!session) return null;
  const account = await findAccount(session.staffId);
  return account?.isActive && account.tokenVersion === session.tokenVersion && account.role === session.role ? account : null;
}

const MIN_SECRET_LENGTH = 32;

/** Sin clave ni secreto bien configurados, el panel no deja entrar a nadie. */
export function getPanelConfig(): { passwordHash: string; sessionSecret: string } | null {
  const { PANEL_PASSWORD_HASH: passwordHash, PANEL_SESSION_SECRET: sessionSecret } = process.env;
  if (!passwordHash || !sessionSecret || sessionSecret.length < MIN_SECRET_LENGTH) return null;
  return { passwordHash, sessionSecret };
}
