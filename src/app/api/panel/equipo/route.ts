import { isPanelOrigin } from "@/app/panel/origin";
import { getPanelSession } from "@/app/panel/session";
import { staffCommand, staffPinCommandForRole } from "@/app/panel/staff-schema";
import { AuthenticateStaffUseCase } from "@/application/use-cases/staff/authenticate-staff";
import { ManageStaffUseCase } from "@/application/use-cases/staff/manage-staff";
import { verifyPassword } from "@/infrastructure/auth/password";
import { consumePinAttempt, panelClientIp } from "@/infrastructure/auth/pin-rate-limit";
import { getPanelConfig } from "@/infrastructure/auth/session";
import { hashStaffPin, verifyStaffPin } from "@/infrastructure/auth/staff-pin";
import { getDb } from "@/infrastructure/db/client";
import { DrizzleStaffRepository } from "@/infrastructure/db/repositories/staff-repository";

const json = (body: unknown, status = 200, retryAfter = 0) => Response.json(body, {
  status, headers: { "Cache-Control": "no-store", ...(retryAfter && { "Retry-After": String(retryAfter) }) },
});

export async function POST(request: Request) {
  if (!isPanelOrigin(request.headers)) return json({ error: "Origen no autorizado." }, 403);
  const owner = await getPanelSession();
  if (!owner) return json({ error: "Vuelve a entrar al panel." }, 401);
  if (owner.role !== "OWNER") return json({ error: "Solo el dueño puede gestionar el equipo." }, 403);
  const config = getPanelConfig();
  if (!config) return json({ error: "El panel aún no está configurado." }, 503);

  const parsed = staffCommand.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ error: "Revisa los datos del perfil y el PIN indicado." }, 400);
  const command = parsed.data;
  const db = getDb();
  const staff = new DrizzleStaffRepository(db);
  const now = () => new Date();
  const manage = new ManageStaffUseCase({ staff, now, hashPin: (pin) => hashStaffPin(pin, config.sessionSecret) });
  if (command.type === "permission") {
    const saved = await staff.savePermission(owner, command.id, command.permission, command.allowed);
    return saved ? json({ ok: true }) : json({ error: "No se pudo actualizar el permiso." }, 409);
  }
  if (command.type === "profile") {
    const saved = await manage.saveProfile(owner, command);
    return saved ? json({ ok: true }) : json({ error: "No se pudo guardar el perfil. Luis debe permanecer activo." }, 409);
  }

  const retryAfter = await consumePinAttempt(db, panelClientIp(request.headers), config.sessionSecret);
  if (retryAfter) return json({ error: "Demasiados intentos. Vuelve a intentarlo más tarde." }, 429, retryAfter);
  const target = await staff.findAccount(command.id);
  if (!target) return json({ error: "No encontramos el perfil." }, 404);
  if (!staffPinCommandForRole(target.role).safeParse(command).success) return json({ error: "El PIN debe tener la longitud indicada para el perfil." }, 400);
  const result = await manage.resetPin(owner, target, command.pin, async () => {
    if (command.method === "password") return verifyPassword(command.credential, config.passwordHash);
    if (!owner.slug) return false;
    const auth = new AuthenticateStaffUseCase({ staff, now, verifyPin: (pin, hash) => verifyStaffPin(pin, hash, config.sessionSecret) });
    const confirmed = await auth.execute(owner.slug, command.credential);
    return confirmed?.staffId === owner.staffId && confirmed.tokenVersion === owner.tokenVersion;
  });
  return "error" in result ? json(result, 400) : json(result);
}
