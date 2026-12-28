import { expect, test } from "vitest";
import { goalTiersSchema } from "./rule-schema";

test("Zod rechaza tramos duplicados y porcentajes con precisión excesiva", () => {
  expect(goalTiersSchema.safeParse([{ threshold: 1 }, { threshold: 1 }]).success).toBe(false);
  expect(goalTiersSchema.safeParse([{ threshold: 1, percent: 12.345 }]).success).toBe(false);
});
