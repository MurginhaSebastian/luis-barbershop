import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { createSessionToken, getPanelConfig, resolveStaffSession, sessionMaxAge } from "@/infrastructure/auth/session";
import type { StaffSession } from "@/core/entities/staff-access";
import { getDb } from "@/infrastructure/db/client";
import { DrizzleStaffRepository } from "@/infrastructure/db/repositories/staff-repository";

const COOKIE = "panel_session";

export async function getPanelSession() {
  await connection(); // La caducidad se compara con la hora actual: solo en tiempo de petición.
  const config = getPanelConfig();
  if (!config) return null;
  const token = (await cookies()).get(COOKIE)?.value;
  return resolveStaffSession(token, config.sessionSecret, new Date(), (id) => new DrizzleStaffRepository(getDb()).findAccount(id));
}

export async function hasPanelSession(): Promise<boolean> {
  return !!await getPanelSession();
}

/** Cada página y cada acción del panel la llama: proteger la página no protege sus acciones. */
export async function requirePanelSession(): Promise<void> {
  if (!(await hasPanelSession())) redirect("/panel/entrar");
}

export async function startPanelSession(sessionSecret: string, session?: StaffSession): Promise<boolean> {
  if (!session) {
    const owner = await new DrizzleStaffRepository(getDb()).findOwner();
    if (!owner?.isActive) return false;
    session = owner;
  }
  (await cookies()).set(COOKIE, createSessionToken(session, sessionSecret, new Date()), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: sessionMaxAge(session.role),
  });
  return true;
}

export async function endPanelSession(): Promise<void> {
  (await cookies()).delete({ name: COOKIE, path: "/" });
  (await cookies()).delete({ name: COOKIE, path: "/panel" });
}
