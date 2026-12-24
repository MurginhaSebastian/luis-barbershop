import { describe, expect, test } from "vitest";
import type { AssistantPause, IAssistantPauseRepository } from "@/application/ports/repositories/assistant-pause-repository";
import { AssistantPauseUseCase, autoResumeMinutes } from "./assistant-pause";

const T0 = new Date("2026-11-16T15:30:00-05:00");
const PHONE = "51900000001";
const min = (m: number) => new Date(T0.getTime() + m * 60_000);

function build(autoResumeMinutes?: number) {
  const rows = new Map<string, AssistantPause>();
  const clock = { now: T0 };
  const assistantPauses: IAssistantPauseRepository = {
    find: async (phone) => rows.get(phone) ?? null,
    save: async (phone, pause) => void rows.set(phone, pause),
    remove: async (phone) => void rows.delete(phone),
  };
  return { rows, clock, pause: new AssistantPauseUseCase({ assistantPauses, now: () => clock.now, autoResumeMinutes }) };
}

describe("AssistantPauseUseCase", () => {
  test("la pausa configurable vence tras el tiempo de inactividad", async () => {
    const t = build(autoResumeMinutes({ BOT_AUTO_RESUME_HOURS: "1.5" }));
    await t.pause.luisAttends(PHONE);
    expect(t.rows.get(PHONE)?.until).toEqual(min(90));
    t.clock.now = min(90);
    expect(await t.pause.active(PHONE)).toBeNull();
  });
  test("luisAttends pausa 3 h con motivo luis, y cada llamada reinicia la hora", async () => {
    const t = build();
    await t.pause.luisAttends(PHONE);
    expect(t.rows.get(PHONE)).toEqual({ until: min(180), reason: "luis" });
    expect(await t.pause.active("51900000002")).toBeNull();
    t.clock.now = min(45);
    await t.pause.luisAttends(PHONE);
    expect(t.rows.get(PHONE)?.until).toEqual(min(225));
    t.clock.now = min(225);
    expect(await t.pause.active(PHONE)).toBeNull();
  });

  test("handoff pausa 30 min con motivo handoff", async () => {
    const t = build();
    await t.pause.handoff(PHONE);
    expect(t.rows.get(PHONE)).toEqual({ until: min(30), reason: "handoff" });
  });

  test("un handoff seguido de luisAttends queda en 3 h, y un handoff no acorta la pausa de Luis", async () => {
    const t = build();
    await t.pause.handoff(PHONE);
    await t.pause.luisAttends(PHONE);
    expect(t.rows.get(PHONE)).toEqual({ until: min(180), reason: "luis" });
    await t.pause.handoff(PHONE);
    expect(t.rows.get(PHONE)).toEqual({ until: min(180), reason: "luis" });
  });

  test("una pausa vencida devuelve null; vigente, la pausa", async () => {
    const t = build();
    await t.pause.handoff(PHONE);
    t.clock.now = min(29);
    expect(await t.pause.active(PHONE)).toEqual({ until: min(30), reason: "handoff" });
    t.clock.now = min(30);
    expect(await t.pause.active(PHONE)).toBeNull();
  });

  test("resume la quita, y el celular se normaliza", async () => {
    const t = build();
    await t.pause.luisAttends("+51 900 000 001");
    expect(t.rows.has(PHONE)).toBe(true);
    await t.pause.resume(PHONE);
    expect(await t.pause.active(PHONE)).toBeNull();
  });
});
