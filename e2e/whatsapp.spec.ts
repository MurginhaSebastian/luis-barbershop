import { createHmac } from "node:crypto";
import { type APIRequestContext, expect, test } from "@playwright/test";
import { E2E_WHATSAPP, resetBookings, withE2eDatabase } from "./database";
import { clearMeta, sentToMeta } from "./fake-meta";
import { seedBotBooking } from "./helpers";

// La reserva de punta a punta con WhatsApp: la web habla con un "Meta" falso (e2e/fake-meta.ts) y aquí se
// hace de Meta para entregar el mensaje del cliente al webhook, firmado como lo firmaría Meta.

// El número conectado a la API: aparte del WhatsApp de Luis, que no hace falta para confirmar.
const CONFIRMATION_NUMBER = E2E_WHATSAPP.displayNumber;

test.beforeEach(async () => {
  await resetBookings();
  await clearMeta();
});

/** Reserva por el caso de uso utilizado por el bot y recupera el código que se envía por WhatsApp. */
async function bookAndReadCode() {
  const booking = await seedBotBooking();
  expect(booking.code).toMatch(/^[A-Z]{3}\d{3}$/);
  return { ...booking, code: booking.code! };
}

/** Entrega al webhook un mensaje del cliente, firmado como lo firmaría Meta (texto o botón de una plantilla). */
function signedMessage(message: Record<string, unknown>) {
  const body = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "WABA",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: CONFIRMATION_NUMBER, phone_number_id: E2E_WHATSAPP.phoneNumberId },
              messages: [{ timestamp: "1762900000", ...message }],
            },
          },
        ],
      },
    ],
  });
  const signature = `sha256=${createHmac("sha256", E2E_WHATSAPP.appSecret).update(body).digest("hex")}`;
  return { body, signature };
}

const runCycle = async (request: APIRequestContext) =>
  (await request.get("/api/cron/vencer", { headers: { authorization: `Bearer ${E2E_WHATSAPP.cronSecret}` } })).json();

/** Mueve la cita del cliente para que empiece dentro de esos minutos (en vez de esperar). */
const startsIn = (phone: string, minutes: number) =>
  withE2eDatabase((db) =>
    db.query(
      `UPDATE appointments SET starts_at = now() + make_interval(mins => $2), ends_at = now() + make_interval(mins => $2 + 30)
       WHERE customer_id = (SELECT id FROM customers WHERE phone = $1)`,
      [phone, minutes],
    ),
  );

const status = (phone: string) =>
  withE2eDatabase(async (db) => {
    const { rows } = await db.query(
      "SELECT a.status FROM appointments a JOIN customers c ON c.id = a.customer_id WHERE c.phone = $1",
      [phone],
    );
    return rows.map((r) => r.status);
  });

test("el cliente confirma por WhatsApp y la cita queda confirmada", async ({ request }) => {
  const { phone, code } = await bookAndReadCode();
  expect(await status(phone)).toEqual(["PENDING"]);

  const { body, signature } = signedMessage({ from: phone, id: `wamid.${code}`, type: "text", text: { body: `Confirmo mi cita ${code}` } });
  const deliver = () =>
    request.post("/api/whatsapp", { data: body, headers: { "content-type": "application/json", "x-hub-signature-256": signature } });

  expect((await deliver()).status()).toBe(200);
  await expect.poll(() => status(phone)).toEqual(["CONFIRMED"]);
  await expect.poll(sentToMeta).toEqual([
    expect.objectContaining({ to: `+${phone}`, type: "text", text: { body: expect.stringContaining("quedó confirmada") } }),
  ]);

  // Meta reintenta el mismo aviso: no se responde dos veces.
  expect((await deliver()).status()).toBe(200);
  expect(await sentToMeta()).toHaveLength(1);

  // Sin la firma de Meta no se atiende.
  const forged = await request.post("/api/whatsapp", { data: body, headers: { "content-type": "application/json" } });
  expect(forged.status()).toBe(401);
});

test("a los -35 min se le pide confirmar y tocar 'Sí, voy' en WhatsApp la confirma", async ({ request }) => {
  const { phone, code } = await bookAndReadCode();
  await startsIn(phone, 30);

  expect((await request.get("/api/cron/vencer")).status()).toBe(401);
  expect(await runCycle(request)).toEqual({ reminded: 1, atRisk: 0, expired: 0, completed: 0, failed: 0 });
  const [reminder] = await sentToMeta();
  expect(reminder).toMatchObject({ to: `+${phone}`, type: "template", template: { name: "recordatorio_cita" } });
  expect(JSON.stringify(reminder)).toContain(`"payload":"Confirmo mi cita ${code}"`);
  // El siguiente ciclo no lo repite.
  expect(await runCycle(request)).toMatchObject({ reminded: 0 });

  // El botón de la plantilla llega como type "button" con el texto que se le puso.
  const tap = signedMessage({ from: phone, id: `wamid.boton${code}`, type: "button", button: { payload: `Confirmo mi cita ${code}`, text: "Sí, voy" } });
  const res = await request.post("/api/whatsapp", { data: tap.body, headers: { "content-type": "application/json", "x-hub-signature-256": tap.signature } });
  expect(res.status()).toBe(200);
  await expect.poll(() => status(phone)).toEqual(["CONFIRMED"]);
});

test("si no confirma, a los -15 min queda en riesgo y a su hora vence", async ({ request }) => {
  const { phone } = await bookAndReadCode();
  await startsIn(phone, 10);
  expect(await runCycle(request)).toEqual({ reminded: 0, atRisk: 1, expired: 0, completed: 0, failed: 0 });
  expect(await status(phone)).toEqual(["AT_RISK"]);

  await startsIn(phone, -1);
  expect(await runCycle(request)).toEqual({ reminded: 0, atRisk: 0, expired: 1, completed: 0, failed: 0 });
  expect(await status(phone)).toEqual(["EXPIRED"]);
});

test("otro cliente puede tomar una hora en riesgo y al primero se le avisa", async () => {
  const { appointment, date, phone } = await bookAndReadCode();
  // En riesgo sin esperar a que falten 15 min: así el resto del flujo es la reserva real.
  await withE2eDatabase((db) => db.query("UPDATE appointments SET status = 'AT_RISK'"));
  await clearMeta();

  const replacement = await seedBotBooking({ date, start: appointment.slot.start });
  expect(replacement.appointment.slot.start).toEqual(appointment.slot.start);

  expect(await status(phone)).toEqual(["EXPIRED"]);
  await expect
    .poll(sentToMeta)
    .toContainEqual(expect.objectContaining({ to: `+${phone}`, type: "template", template: expect.objectContaining({ name: "cita_vencida" }) }));
});

test("los ecos manuales pausan al cliente pero excluyen al propietario y los envíos de API", async ({ request }) => {
  const client = "51933333333";
  const apiClient = "51944444444";
  const owner = E2E_WHATSAPP.ownerPhone;
  const apiId = "wamid.api." + crypto.randomUUID();
  await withE2eDatabase(async (db) => {
    await db.query("DELETE FROM assistant_pauses WHERE phone = ANY($1)", [[client, apiClient, owner]]);
    await db.query("INSERT INTO processed_messages (message_id) VALUES ($1)", ["out:" + apiId]);
  });
  const echo = async (to: string, id: string = crypto.randomUUID()) => {
    const body = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{
      field: "smb_message_echoes",
      value: { metadata: { phone_number_id: E2E_WHATSAPP.phoneNumberId }, message_echoes: [{ from: E2E_WHATSAPP.displayNumber, to, type: "text", id }] },
    }] }] });
    const signature = "sha256=" + createHmac("sha256", E2E_WHATSAPP.appSecret).update(body).digest("hex");
    expect((await request.post("/api/whatsapp", { data: body, headers: { "content-type": "application/json", "x-hub-signature-256": signature } })).status()).toBe(200);
  };
  await echo(client);
  await echo(owner);
  await echo(apiClient, apiId);
  const pauses = await withE2eDatabase(async (db) => (await db.query("SELECT phone, reason FROM assistant_pauses WHERE phone = ANY($1)", [[client, apiClient, owner]])).rows);
  expect(pauses).toEqual([{ phone: client, reason: "luis" }]);
});

test("el audio privado sin configuración STT ofrece la instrucción por texto", async ({ request }) => {
  const owner = E2E_WHATSAPP.ownerPhone;
  const audio = signedMessage({ id: crypto.randomUUID(), from: owner, type: "audio", audio: { id: "123", mime_type: "audio/ogg" } });
  expect((await request.post("/api/whatsapp", { data: audio.body, headers: { "content-type": "application/json", "x-hub-signature-256": audio.signature } })).status()).toBe(200);
  await expect.poll(sentToMeta).toContainEqual(expect.objectContaining({
    to: "+" + owner, type: "text", text: { body: expect.stringContaining("El soporte de audio aún no está activado") },
  }));
});

test("la confirmación privada registra una cita sin copiar el teléfono del dueño", async ({ request }) => {
  const owner = E2E_WHATSAPP.ownerPhone;
  const staffId = "10000000-0000-4000-8000-000000000001";
  await withE2eDatabase(async (db) => {
    const { rows } = await db.query("SELECT to_char(d, 'YYYY-MM-DD') AS day FROM generate_series((now() AT TIME ZONE 'America/Lima')::date + 3, (now() AT TIME ZONE 'America/Lima')::date + 4, '1 day') AS d WHERE extract(isodow FROM d) < 7 LIMIT 1");
    const preparation = {
      action: { kind: "booking", area: "barberia", mode: "sequential", customerName: "Cliente sin número",
        people: [{ serviceId: "20000000-0000-4000-8000-000000000001" }], barberId: staffId,
        start: rows[0].day + "T11:00:00-05:00" },
      summary: "Cliente sin número · Corte clásico", expectedBarberIds: [staffId],
    };
    await db.query("INSERT INTO owner_actions (phone, preparation, expires_at) VALUES ($1, $2, now() + interval '5 minutes') ON CONFLICT (phone) DO UPDATE SET preparation = excluded.preparation, expires_at = excluded.expires_at", [owner, JSON.stringify(preparation)]);
  });
  const confirmation = signedMessage({ id: crypto.randomUUID(), from: owner, type: "text", text: { body: "Sí" } });
  expect((await request.post("/api/whatsapp", { data: confirmation.body, headers: { "content-type": "application/json", "x-hub-signature-256": confirmation.signature } })).status()).toBe(200);
  const booked = () => withE2eDatabase(async (db) => (await db.query("SELECT a.status, c.phone FROM appointments a JOIN customers c ON c.id = a.customer_id WHERE a.customer_name = 'Cliente sin número'")).rows);
  await expect.poll(booked).toEqual([{ status: "CONFIRMED", phone: null }]);
  await expect.poll(sentToMeta).toEqual([expect.objectContaining({ to: "+" + owner, type: "text", text: { body: "Reserva registrada." } })]);
});
