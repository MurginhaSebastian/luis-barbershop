import { expect, test } from "@playwright/test";
import { loginOwner } from "./helpers";
import { resetBookings, withE2eDatabase } from "./database";
import { shopDateOf } from "../src/core/scheduling/availability";

test.beforeEach(() => resetBookings());
test.afterEach(() => resetBookings());

test("las atenciones consecutivas de una silla usan sus horas reales en el calendario", async ({ page }) => {
  const day = shopDateOf(new Date());
  const staff = "10000000-0000-4000-8000-000000000001";
  await withE2eDatabase(async (db) => {
    const customer = crypto.randomUUID();
    await db.query("INSERT INTO customers (id, name) VALUES ($1, 'Prueba de agenda')", [customer]);
    for (const [name, start, end, actualEnd] of [["Corte real A", "11:02", "11:52", "11:45"], ["Corte real B", "11:45", "12:35", "11:56"], ["Corte real C", "11:56", "12:46", "12:35"]]) {
      await db.query(`INSERT INTO appointments (id, barber_id, customer_id, customer_name, starts_at, ends_at, started_at, completed_at, status, source)
        VALUES ($1,$2,$3,$4,$5,$6,$5,$7,'COMPLETED','WALK_IN')`, [crypto.randomUUID(), staff, customer, name, `${day}T${start}:00-05:00`, `${day}T${end}:00-05:00`, `${day}T${actualEnd}:00-05:00`]);
    }
  });
  await loginOwner(page);
  const first = page.getByRole("button", { name: /11:02 Corte real A.*43 min/ });
  const second = page.getByRole("button", { name: /11:45 Corte real B.*11 min/ });
  const third = page.getByRole("button", { name: /11:56 Corte real C.*39 min/ });
  await expect(first).toBeVisible();
  await expect(second).toBeVisible();
  await expect(third).toBeVisible();
  const a = (await first.boundingBox())!;
  const b = (await second.boundingBox())!;
  const c = (await third.boundingBox())!;
  expect(a.x).toBeCloseTo(b.x, 0);
  expect(b.x).toBeCloseTo(c.x, 0);
  expect(a.y + a.height).toBeLessThanOrEqual(b.y + 1);
  expect(b.y + b.height).toBeLessThanOrEqual(c.y + 1);
});

test("un registro histórico de 4338 minutos no desborda la agenda", async ({ page }) => {
  const day = shopDateOf(new Date());
  const staff = "10000000-0000-4000-8000-000000000001";
  const start = `${day}T16:00:00-05:00`;
  const completedAt = new Date(Date.parse(start) + 4338 * 60_000).toISOString();
  await withE2eDatabase(async (db) => {
    const customer = crypto.randomUUID();
    await db.query("INSERT INTO customers (id, name) VALUES ($1, 'Histórico')", [customer]);
    await db.query(`INSERT INTO appointments (id, barber_id, customer_id, customer_name, starts_at, ends_at, started_at, completed_at, status, source)
      VALUES ($1,$2,$3,'Corte histórico',$4,$5,$4,$6,'COMPLETED','WALK_IN')`, [crypto.randomUUID(), staff, customer, start, `${day}T16:50:00-05:00`, completedAt]);
  });
  await loginOwner(page);
  const block = page.getByRole("button", { name: /Corte histórico.*Sin cierre manual/i });
  await expect(block).toBeVisible();
  expect((await block.boundingBox())?.height).toBeLessThanOrEqual(60);
});
