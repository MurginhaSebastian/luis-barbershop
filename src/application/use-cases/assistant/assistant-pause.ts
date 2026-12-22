import type { AssistantPause, IAssistantPauseRepository } from "@/application/ports/repositories/assistant-pause-repository";
import { normalizePhone } from "@/core/entities/customer";

export function autoResumeMinutes(env: Record<string, string | undefined>): number {
  const hours = Number(env.BOT_AUTO_RESUME_HOURS ?? 3);
  return Number.isFinite(hours) && hours > 0 ? hours * 60 : 180;
}
const HANDOFF_MINUTES = 30;

/** El asistente se calla en un chat cuando Luis lo atiende (escribió él) o el cliente pidió hablar con él. */
export class AssistantPauseUseCase {
  constructor(private readonly deps: { assistantPauses: IAssistantPauseRepository; now: () => Date; autoResumeMinutes?: number; ownerPhone?: string }) {}

  /** Luis escribió a mano: 3 h desde ahora; cada mensaje suyo la reinicia. */
  luisAttends(phone: string, echoId?: string): Promise<void> {
    if (this.deps.ownerPhone === normalizePhone(phone)) return Promise.resolve();
    return this.pause(phone, this.deps.autoResumeMinutes ?? 180, "luis", echoId);
  }

  /** El cliente pidió hablar con Luis: 30 min, sin acortar una pausa de Luis que siga vigente. */
  async handoff(phone: string): Promise<void> {
    const current = await this.active(phone);
    if (current?.reason === "luis") return;
    await this.pause(phone, HANDOFF_MINUTES, "handoff");
  }

  resume(phone: string): Promise<void> {
    return this.deps.assistantPauses.remove(normalizePhone(phone));
  }

  /** La pausa vigente o null (también si ya venció). */
  async active(phone: string): Promise<AssistantPause | null> {
    const pause = await this.deps.assistantPauses.find(normalizePhone(phone));
    return pause && pause.until > this.deps.now() ? pause : null;
  }

  private pause(phone: string, minutes: number, reason: AssistantPause["reason"], echoId?: string): Promise<void> {
    const until = new Date(this.deps.now().getTime() + minutes * 60_000);
    return this.deps.assistantPauses.save(normalizePhone(phone), { until, reason }, echoId);
  }
}
