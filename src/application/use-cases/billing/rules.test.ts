import { expect, test } from "vitest";
import { planRuleTransition } from "./rules";

test("cierra únicamente la vigencia abierta, con fin exclusivo", () => {
  const previous = { id: "rule", effectiveFrom: "2026-12-01", effectiveTo: null };
  expect(planRuleTransition(previous, "2027-01-01", "2026-12-28")).toEqual({ id: "rule", effectiveTo: "2027-01-01" });
  expect(previous).toEqual({ id: "rule", effectiveFrom: "2026-12-01", effectiveTo: null });
});

test("rechaza retroactividad, fecha repetida y solape con periodo cerrado", () => {
  const previous = { id: "rule", effectiveFrom: "2026-12-01", effectiveTo: "2027-01-01" };
  expect(() => planRuleTransition(previous, "2026-12-20", "2026-12-28")).toThrow(expect.objectContaining({ status: 409 }));
  expect(() => planRuleTransition(previous, "2026-12-30", "2026-12-28")).toThrow(expect.objectContaining({ status: 409 }));
  expect(planRuleTransition(previous, "2027-01-01", "2026-12-28")).toBeNull();
  expect(planRuleTransition(undefined, "2026-12-28", "2026-12-28")).toBeNull();
});
