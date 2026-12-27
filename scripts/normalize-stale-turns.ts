import { Client } from "pg";
import { CONSULTATION_CUT_ID, isPendingServiceName } from "../src/core/entities/catalog";
import { turnDeadline } from "../src/core/scheduling/turn-autoclose";
import { turnDurationMinutes } from "../src/core/scheduling/turn-duration";

// Requiere DATABASE_URL. Ejecutar con tsx y añadir --apply solo tras revisar la simulación.
interface TurnRow {
  id: string;
  status: "IN_PROGRESS" | "COMPLETED";
  starts_at: Date;
  ends_at: Date;
  started_at: Date | null;
  completed_at: Date | null;
  is_service_pending_definition: boolean;
  needs_service_assignment: boolean;
  auto_closed: boolean;
  extension_minutes: number;
  service_ids: string[];
  service_names: string[];
  service_minutes: number | null;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || args.some((arg) => arg !== "--apply" && arg !== "--dry-run")) {
    throw new Error("Uso: normalize-stale-turns.ts [--dry-run | --apply]");
  }
  const apply = args.includes("--apply");
  if (!process.env.DATABASE_URL) throw new Error("Configura DATABASE_URL.");
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query(apply ? "BEGIN" : "BEGIN READ ONLY");
    const now = new Date();
    const { rows } = await client.query<TurnRow>(`
      SELECT a.id, a.status, a.starts_at, a.ends_at, a.started_at, a.completed_at,
             a.is_service_pending_definition, a.needs_service_assignment, a.auto_closed, a.extension_minutes,
             lines.service_ids, lines.service_names, lines.service_minutes
      FROM appointments a
      CROSS JOIN LATERAL (
        SELECT coalesce(array_agg(s.service_id::text), ARRAY[]::text[]) AS service_ids,
               coalesce(array_agg(s.name), ARRAY[]::text[]) AS service_names,
               sum(s.duration_minutes)::integer AS service_minutes
        FROM appointment_services s WHERE s.appointment_id = a.id
      ) lines
      WHERE a.status = 'IN_PROGRESS' OR (
        a.status = 'COMPLETED' AND (
          coalesce(a.completed_at, a.ends_at) > coalesce(a.started_at, a.starts_at) + interval '240 minutes'
          OR coalesce(a.completed_at, a.ends_at) >
            (((coalesce(a.started_at, a.starts_at) AT TIME ZONE 'America/Lima')::date + time '21:00') AT TIME ZONE 'America/Lima')
        )
      )
      ORDER BY a.id
      ${apply ? "FOR UPDATE OF a" : ""}
    `);
    let count = 0;
    for (const row of rows) {
      const start = row.started_at ?? row.starts_at;
      const previousEnd = row.completed_at ?? row.ends_at;
      const pending = row.is_service_pending_definition || row.needs_service_assignment || !row.service_ids.length
        || row.service_ids.includes(CONSULTATION_CUT_ID) || row.service_names.some(isPendingServiceName);
      const plannedMinutes = (row.ends_at.getTime() - row.starts_at.getTime()) / 60_000;
      const duration = turnDurationMinutes(pending ? undefined : row.service_minutes
        ?? (plannedMinutes > 0 && plannedMinutes <= 240 ? plannedMinutes : undefined));
      const deadline = turnDeadline(start, duration, row.extension_minutes);
      if (row.status === "IN_PROGRESS" && deadline > now) continue;
      const end = row.status === "COMPLETED" ? new Date(Math.min(previousEnd.getTime(), deadline.getTime())) : deadline;
      if (row.status === "COMPLETED" && row.auto_closed && row.completed_at?.getTime() === end.getTime()
        && row.needs_service_assignment === pending && row.is_service_pending_definition === pending) continue;

      console.log(`${row.id} ${row.status}: ${row.completed_at?.toISOString() ?? "sin cierre"} → ${end.toISOString()}${pending ? " · falta servicio" : ""}`);
      if (apply) {
        await client.query(`
          UPDATE appointments SET status = 'COMPLETED', completed_at = $2, auto_closed = true,
            needs_service_assignment = $3, is_service_pending_definition = $3
          WHERE id = $1
        `, [row.id, end, pending]);
      }
      count++;
    }
    await client.query(apply ? "COMMIT" : "ROLLBACK");
    console.log(`${apply ? "Aplicado" : "Simulación sin cambios"}: ${count} turno(s).`);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Error al normalizar los turnos.");
  process.exitCode = 1;
});
