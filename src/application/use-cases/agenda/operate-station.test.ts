import { expect, test, vi } from "vitest";
import { canSeat, isShortService } from "@/core/entities/station";
import { OperateStationUseCase } from "./operate-station";

const staff = { staffId: "keyler", role: "STAFF", tokenVersion: 1 } as const;
const start = new Date("2026-12-17T15:00:00Z");
const end = new Date("2026-12-17T15:40:00Z");

test("un STAFF no llega al repositorio al intentar operar otra silla", async () => {
  const operate = vi.fn(async () => "ok" as const);
  const clock = () => start;
  const useCase = new OperateStationUseCase({ operate }, clock);
  const command = { action: "finish", staffId: "miguel", appointmentId: "turno" } as const;
  expect(await useCase.execute(staff, command)).toBe("forbidden");
  expect(operate).not.toHaveBeenCalled();
  const owner = { ...staff, role: "OWNER" } as const;
  expect(await useCase.execute(owner, command)).toBe("ok");
  expect(operate).toHaveBeenCalledWith(owner, command, clock);
  expect(await useCase.execute(owner, { ...command, staffId: owner.staffId })).toBe("ok");
  expect(operate).toHaveBeenCalledWith(owner, { ...command, staffId: owner.staffId }, clock);
});

test("solo se puede sentar un turno vigente que empieza en los próximos 15 minutos o ya empezó", () => {
  expect(canSeat("CONFIRMED", start, end, new Date("2026-12-17T14:44:59Z"))).toBe(false);
  expect(canSeat("CONFIRMED", start, end, new Date("2026-12-17T14:45:00Z"))).toBe(true);
  expect(canSeat("COMPLETED", start, end, start)).toBe(false);
  expect(canSeat("PENDING", start, end, end)).toBe(false);
});

test("la alerta requiere una atención estrictamente menor al 35 % de lo reservado", () => {
  expect(isShortService(start, new Date("2026-12-17T15:13:59Z"), 40)).toBe(true);
  expect(isShortService(start, new Date("2026-12-17T15:14:00Z"), 40)).toBe(false);
});

