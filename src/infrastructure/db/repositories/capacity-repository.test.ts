import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { sql } from "drizzle-orm";
import { Client } from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { Db } from "../client";
import * as schema from "../schema";
import { TimeSlot } from "@/core/entities/time-slot";
import { DrizzleCapacityRepository } from "./capacity-repository";
import { DrizzleScheduleRepository } from "./schedule-repository";

try { process.loadEnvFile(); } catch {}
const baseUrl = process.env.DATABASE_URL;
if (baseUrl && !["localhost", "127.0.0.1", "[::1]"].includes(new URL(baseUrl).hostname)) throw new Error("Las pruebas de integración requieren PostgreSQL local.");
const database = "barbershop_capacity_test";
const barber = "00000000-0000-4000-8000-000000000001";
const otherBarber = "00000000-0000-4000-8000-000000000002";
const spa = "00000000-0000-4000-8000-000000000003";
const now = new Date("2026-12-22T20:00:00Z");
let db: Db;

beforeAll(async () => {
  if (!baseUrl) return;
  const admin = new Client({ connectionString: baseUrl });
  await admin.connect();
  const { rowCount } = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [database]);
  if (!rowCount) await admin.query(`CREATE DATABASE ${database}`);
  await admin.end();
  const url = new URL(baseUrl);
  url.pathname = `/${database}`;
  db = drizzle(url.toString(), { schema });
  await migrate(db, { migrationsFolder: "src/infrastructure/db/migrations" });
  await db.transaction(async tx => {
    await tx.execute(sql`ALTER TABLE audit_logs DISABLE TRIGGER audit_logs_append_only`);
    await tx.execute(sql`TRUNCATE barbers, capacity_restrictions CASCADE`);
    await tx.execute(sql`ALTER TABLE audit_logs ENABLE TRIGGER audit_logs_append_only`);
  });
  await db.insert(schema.barbers).values([
    { id: barber, name: "Barbero A" }, { id: otherBarber, name: "Barbero B" }, { id: spa, name: "Especialista SPA", areas: ["spa"] },
  ]);
});

afterAll(async () => { await db?.$client.end(); });

test.skipIf(!baseUrl)("pausa individual afecta solo los nuevos huecos, la global todas las áreas y ambas admiten reanudar", async () => {
  const capacity = new DrizzleCapacityRepository(db);
  const schedule = new DrizzleScheduleRepository(db);
  const range = TimeSlot.ofMinutes(now, 60);
  await capacity.pause({ staffId: barber }, now);
  expect(await capacity.active(barber, now)).toMatchObject({ staffId: barber });
  expect(await capacity.active(otherBarber, now)).toBeNull();
  expect(await capacity.active(spa, now)).toBeNull();
  expect(await capacity.findBlocks(barber, range)).toHaveLength(1);
  expect(await schedule.findBlocks(barber, range)).toEqual([]);
  await capacity.pause({ staffId: null }, now);
  expect(await capacity.active(spa, now)).toMatchObject({ staffId: null });
  await capacity.resume(null, now);
  expect(await capacity.active(barber, now)).toMatchObject({ staffId: barber });
  expect(await capacity.active(spa, now)).toBeNull();
  await capacity.resume(barber, now);
  expect(await capacity.findBlocks(barber, range)).toEqual([]);

  await capacity.pause({ staffId: barber, fromTime: "17:00", toTime: "18:00" }, now);
  expect(await capacity.active(barber, now)).toBeNull();
  expect(await capacity.upcoming(barber, now)).toHaveLength(1);
  expect(await capacity.active(barber, new Date("2026-12-22T22:30:00Z"))).not.toBeNull();
  expect(await capacity.active(barber, new Date("2026-12-22T23:00:00Z"))).toBeNull();
  await capacity.resume(barber, now);
  expect(await capacity.upcoming(barber, now)).toEqual([]);
});
