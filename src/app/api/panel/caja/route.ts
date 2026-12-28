import { authorizeBilling, billingCommand, BillingError } from "@/application/use-cases/billing/contracts";
import { AuthenticateStaffUseCase } from "@/application/use-cases/staff/authenticate-staff";
import { isPanelOrigin } from "@/app/panel/origin";
import { getPanelSession } from "@/app/panel/session";
import { getPanelConfig } from "@/infrastructure/auth/session";
import { consumePinAttempt, panelClientIp } from "@/infrastructure/auth/pin-rate-limit";
import { verifyStaffPin } from "@/infrastructure/auth/staff-pin";
import { getDb } from "@/infrastructure/db/client";
import { DrizzleStaffRepository } from "@/infrastructure/db/repositories/staff-repository";
import { billingTransaction } from "./db";
import { collect, requestCorrection } from "./payments";
import { setCountsForGoal } from "./catalog";
import { closeCash, expense, openCash, reviewShortDuration, validatePayment } from "./cash";
import { replaceRule } from "./rules";
import { z } from "zod";
import { readPaymentQuote } from "./read-payments";

const json = (body: unknown, status = 200, retryAfter = 0) => Response.json(body, {
  status, headers: { "Cache-Control": "no-store", ...(retryAfter && { "Retry-After": String(retryAfter) }) },
});

export async function GET(request: Request) {
  const actor = await getPanelSession();
  if (!actor) return json({ error: "Sesión requerida." }, 401);
  const appointment = z.uuid().safeParse(new URL(request.url).searchParams.get("appointmentId"));
  if (!appointment.success) return json({ error: "Turno inválido." }, 400);
  try {
    return json(await readPaymentQuote(getDb(), actor, appointment.data));
  } catch (error) {
    if (error instanceof BillingError) return json({ error: error.message }, error.status);
    return json({ error: "No se pudo consultar el precio oficial." }, 500);
  }
}

export async function POST(request: Request) {
  if (!isPanelOrigin(request.headers)) return json({ error: "Origen no autorizado." }, 403);
  const actor = await getPanelSession();
  if (!actor) return json({ error: "Sesión requerida." }, 401);
  const parsed = billingCommand.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ error: "Datos de caja inválidos." }, 400);
  const command = parsed.data;
  try {
    authorizeBilling(actor, command);
    const db = getDb();
    if (command.type === "replaceRule") {
      const config = getPanelConfig();
      if (!config) return json({ error: "Panel no configurado." }, 503);
      const retryAfter = await consumePinAttempt(db, panelClientIp(request.headers), config.sessionSecret);
      if (retryAfter) return json({ error: "Demasiados intentos." }, 429, retryAfter);
      const authenticate = new AuthenticateStaffUseCase({
        staff: new DrizzleStaffRepository(db), now: () => new Date(),
        verifyPin: (pin, hash) => verifyStaffPin(pin, hash, config.sessionSecret),
      });
      const confirmed = actor.slug ? await authenticate.execute(actor.slug, command.pin) : null;
      if (confirmed?.staffId !== actor.staffId || confirmed.role !== "OWNER" || confirmed.tokenVersion !== actor.tokenVersion) {
        return json({ error: "PIN incorrecto o acceso bloqueado." }, 403);
      }
    }
    const result = await billingTransaction(db, actor, async (tx) => {
      const now = new Date();
      switch (command.type) {
        case "collect": return collect(tx, actor, command, now);
        case "requestCorrection": return requestCorrection(tx, actor, command);
        case "setCountsForGoal": return setCountsForGoal(tx, actor, command);
        case "open": return openCash(tx, actor, command, now);
        case "expense": return expense(tx, actor, command, now);
        case "validate": return validatePayment(tx, actor, command, now);
        case "reviewShortDuration": return reviewShortDuration(tx, actor, command, now);
        case "close": return closeCash(tx, actor, command, now);
        case "replaceRule": return replaceRule(tx, actor, command, now);
      }
    });
    return json(result);
  } catch (error) {
    if (error instanceof BillingError) return json({ error: error.message }, error.status);
    return json({ error: "No se pudo completar la operación de caja." }, 500);
  }
}
