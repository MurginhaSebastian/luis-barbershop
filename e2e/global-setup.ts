import { rmSync } from "node:fs";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { E2E_UPLOADS_DIR, e2eDatabaseUrl, recreateE2eDatabase, resetCatalog } from "./database";
import { startFakeMeta } from "./fake-meta";

export default async function globalSetup() {
  await recreateE2eDatabase();
  rmSync(E2E_UPLOADS_DIR, { recursive: true, force: true });
  const db = drizzle(e2eDatabaseUrl());
  await migrate(db, { migrationsFolder: "src/infrastructure/db/migrations" });
  await db.$client.end();
  await resetCatalog();
  // Lo que devuelve globalSetup se ejecuta al terminar: apaga el WhatsApp de mentira.
  return startFakeMeta();
}
