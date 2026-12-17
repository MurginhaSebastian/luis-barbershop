import { and, eq, isNull } from "drizzle-orm";
import { isValidPin } from "@/core/entities/staff-access";
import { getDb } from "../db/client";
import { barbers } from "../db/schema";
import { hashStaffPin } from "./staff-pin";

export async function initializeOwnerPin(): Promise<void> {
  const { OWNER_INITIAL_PIN: pin, PANEL_SESSION_SECRET: secret } = process.env;
  if (!pin) return;
  if (!isValidPin(pin, "OWNER") || !secret || secret.length < 32) {
    console.warn("PIN inicial de Luis omitido: revisa OWNER_INITIAL_PIN y PANEL_SESSION_SECRET.");
    return;
  }

  const db = getDb();
  const uninitialized = and(eq(barbers.role, "OWNER"), isNull(barbers.pinHash));
  const [owner] = await db.select({ id: barbers.id }).from(barbers).where(uninitialized).limit(1);
  if (!owner) return;
  const pinHash = await hashStaffPin(pin, secret);
  const now = new Date();
  await db.update(barbers).set({ pinHash, pinUpdatedAt: now, updatedAt: now })
    .where(and(eq(barbers.id, owner.id), uninitialized));
}
