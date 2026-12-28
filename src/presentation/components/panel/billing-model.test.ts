import { expect, test } from "vitest";
import { moneyToCents } from "./billing-model";

test("los importes de dueño se convierten exactamente a céntimos", () => {
  expect(moneyToCents("0.01")).toBe(1);
  expect(moneyToCents("30,50")).toBe(3050);
  expect(moneyToCents("10")).toBe(1000);
  expect(() => moneyToCents("1.001")).toThrow();
  expect(() => moneyToCents("-1")).toThrow();
  expect(() => moneyToCents("")).toThrow();
});
