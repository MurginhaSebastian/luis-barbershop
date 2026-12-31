import { cookies, headers } from "next/headers";
import { forbidden, redirect } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";
import { createSessionToken, getPanelConfig, PANEL_SESSION_COOKIE, resolveStaffSession, sessionMaxAge } from "@/infrastructure/auth/session";
import type { StaffSession } from "@/core/entities/staff-access";
import { getDb } from "@/infrastructure/db/client";
import { DrizzleStaffRepository } from "@/infrastructure/db/repositories/staff-repository";
import { isPanelOrigin } from "./origin";

export const getPanelSession = cache(async () => {
  await connection(); // La caducidad se compara con la hora actual: solo en tiempo de petición.
  const config = getPanelConfig();
  if (!config) return null;
  const token = (await cookies()).get(PANEL_SESSION_COOKIE)?.value;
  return resolveStaffSession(token, config.sessionSecret, new Date(), (id) => new DrizzleStaffRepository(getDb()).findAccount(id));
});

export async function hasPanelSession(): Promise<boolean> {
  return !!await getPanelSession();
}

export async function requireSession() {
  const account = await getPanelSession();
  if (!account) redirect("/panel/entrar");
  return account;
}

export async function requireOwner() {
  const account = await requireSession();
  if (account.role !== "OWNER") redirect("/panel/mi-silla");
  return account;
}

/** Las secciones existentes del panel y sus acciones son exclusivas del dueño. */
export async function requirePanelSession(options?: { mutation?: true; forbiddenForStaff?: true }): Promise<void> {
  if (options?.forbiddenForStaff) {
    const session = await requireSession();
    if (session.role !== "OWNER") forbidden();
  } else {
    await requireOwner();
  }
  if (options?.mutation && !isPanelOrigin(await headers())) forbidden();
}

export async function startPanelSession(sessionSecret: string, session?: StaffSession): Promise<boolean> {
  if (!session) {
    const owner = await new DrizzleStaffRepository(getDb()).findOwner();
    if (!owner?.isActive) return false;
    session = owner;
  }
  (await cookies()).set(PANEL_SESSION_COOKIE, createSessionToken(session, sessionSecret, new Date()), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: sessionMaxAge(session.role),
  });
  return true;
}

export async function endPanelSession(): Promise<void> {
  (await cookies()).delete({ name: PANEL_SESSION_COOKIE, path: "/" });
  (await cookies()).delete({ name: "panel_session", path: "/panel" });
}
