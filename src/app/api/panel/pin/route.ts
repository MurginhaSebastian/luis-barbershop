import { z } from "zod";
import { isPanelOrigin } from "@/app/panel/origin";
import { startPanelSession } from "@/app/panel/session";
import { AuthenticateStaffUseCase } from "@/application/use-cases/staff/authenticate-staff";
import { getPanelConfig } from "@/infrastructure/auth/session";
import { consumePinAttempt, panelClientIp } from "@/infrastructure/auth/pin-rate-limit";
import { verifyStaffPin } from "@/infrastructure/auth/staff-pin";
import { getDb } from "@/infrastructure/db/client";
import { DrizzleStaffRepository } from "@/infrastructure/db/repositories/staff-repository";

// El rol aún no se conoce. La longitud exacta se valida dentro de la transacción
// de autenticación, de modo que un PIN de longitud incorrecta también cuente como fallo del perfil.
const loginInput = z.object({ slug: z.string().regex(/^[a-z0-9-]{1,80}$/u), pin: z.string().regex(/^\d{4,6}$/u) }).strict();
const json = (body: unknown, status: number, retryAfter = 0) => Response.json(body, {
  status, headers: { "Cache-Control": "no-store", ...(retryAfter && { "Retry-After": String(retryAfter) }) },
});

export async function POST(request: Request) {
  if (!isPanelOrigin(request.headers)) return json({ error: "Origen no autorizado." }, 403);
  const config = getPanelConfig();
  if (!config) return json({ error: "El panel aún no está configurado." }, 503);

  const db = getDb();
  const retryAfter = await consumePinAttempt(db, panelClientIp(request.headers), config.sessionSecret);
  if (retryAfter) return json({ error: "Demasiados intentos. Vuelve a intentarlo más tarde." }, 429, retryAfter);

  const parsed = loginInput.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ error: "Revisa el perfil y el PIN." }, 400);
  const authenticate = new AuthenticateStaffUseCase({
    staff: new DrizzleStaffRepository(db), now: () => new Date(),
    verifyPin: (pin, hash) => verifyStaffPin(pin, hash, config.sessionSecret),
  });
  const session = await authenticate.execute(parsed.data.slug, parsed.data.pin);
  if (!session) return json({ error: "PIN incorrecto o acceso bloqueado." }, 401);

  await startPanelSession(config.sessionSecret, session);
  return json({ next: session.role === "OWNER" ? "/panel" : "/panel/mi-silla" }, 200);
}
