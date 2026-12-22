import { createHmac, timingSafeEqual } from "node:crypto";
import { whatsappHours } from "@/application/shop-time";
import type { IMessagingService } from "@/application/ports/messaging";
import { normalizePhone } from "@/core/entities/customer";

export interface WhatsAppConfig {
  /** Token permanente de un usuario del sistema de Meta Business. */
  token: string;
  phoneNumberId: string;
  /** Secreto de la app: firma cada aviso que Meta envía al webhook. */
  appSecret: string;
  /** Lo eliges tú y lo escribes también en Meta al configurar el webhook. */
  verifyToken: string;
  /** El número conectado a la API, solo cifras: a él escriben los clientes para confirmar. No es el de Luis. */
  displayNumber: string;
  ownerPhone?: string;
  /** Solo para pruebas: otra dirección en lugar de la Graph API de Meta. */
  apiUrl?: string;
}

const GRAPH_API = "https://graph.facebook.com/v27.0";

/** Idioma con que se registró cada plantilla en Meta: tiene que coincidir exacto o Meta no la encuentra. Las demás, "es". */
const TEMPLATE_LANGUAGE: Record<string, string> = { cita_vencida: "es_PE" };

const SENT_TTL_MS = 10 * 60_000;
// shortcut: vive en la memoria del proceso (el contenedor crea un sender por petición); con varias instancias, el eco de otra
// instancia no se reconocería. Subir a una tabla si la web escala.
const sentIds = new Map<string, number>();

/** ¿Este id de mensaje lo envió nuestra API? Los ecos de la API no son Luis escribiendo a mano. */
export function sentByApi(id: string): boolean {
  const now = Date.now();
  for (const [key, at] of sentIds) if (now - at > SENT_TTL_MS) sentIds.delete(key);
  return sentIds.has(id);
}

/** WhatsApp Cloud API por fetch: sin SDK, como el envío de avisos push. */
export class WhatsAppCloudSender implements IMessagingService {
  constructor(
    private readonly config: Pick<WhatsAppConfig, "token" | "phoneNumberId" | "apiUrl">,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly remember?: (id: string) => Promise<boolean>,
  ) {}

  sendText(toPhone: string, text: string): Promise<void> {
    return this.send({ to: `+${toPhone}`, type: "text", text: { body: whatsappHours(text) } });
  }

  sendTemplate(toPhone: string, template: string, parameters: readonly string[], replies: readonly string[] = []): Promise<void> {
    const buttons = replies.map((payload, index) => ({
      type: "button",
      sub_type: "quick_reply",
      index: String(index),
      parameters: [{ type: "payload", payload }],
    }));
    return this.send({
      to: `+${toPhone}`,
      type: "template",
      template: {
        name: template,
        language: { code: TEMPLATE_LANGUAGE[template] ?? "es" },
        components: [{ type: "body", parameters: parameters.map((text) => ({ type: "text", text: whatsappHours(text) })) }, ...buttons],
      },
    });
  }

  private async send(message: Record<string, unknown>): Promise<void> {
    const response = await this.fetchImpl(`${this.config.apiUrl ?? GRAPH_API}/${this.config.phoneNumberId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.config.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", ...message }),
      signal: AbortSignal.timeout(10_000),
    });
    // Meta explica el motivo en el cuerpo (plantilla sin aprobar, ventana de 24 h cerrada…).
    if (!response.ok) throw new Error(`WhatsApp respondió ${response.status}: ${(await response.text()).slice(0, 300)}`);
    const body = (await response.json().catch(() => null)) as { messages?: { id?: unknown }[] } | null;
    const id = body?.messages?.[0]?.id;
    if (typeof id === "string") {
      sentIds.set(id, Date.now());
      try {
        await this.remember?.(id);
      } catch {
        console.error("WhatsApp aceptó el envío pero falló el registro de su identificador");
      }
    }
  }
}

/** Sin estas cinco variables no hay WhatsApp: las citas se confirman a mano, como antes. */
export function readWhatsAppConfig(env: Record<string, string | undefined>): WhatsAppConfig | null {
  // WHATSAPP_ACCESS_TOKEN: el nombre que usa Meta.
  const token = env.WHATSAPP_TOKEN || env.WHATSAPP_ACCESS_TOKEN;
  const {
    WHATSAPP_PHONE_NUMBER_ID: phoneNumberId,
    WHATSAPP_APP_SECRET: appSecret,
    WHATSAPP_VERIFY_TOKEN: verifyToken,
    WHATSAPP_API_URL: apiUrl,
  } = env;
  const configuredNumber = env.WHATSAPP_DISPLAY_NUMBER?.trim() ?? "";
  const displayNumber = normalizePhone(configuredNumber);
  const rawOwner = env.OWNER_WHATSAPP_PHONE?.trim();
  const ownerPhone = rawOwner ? normalizePhone(rawOwner) : undefined;
  if (rawOwner && (!/^\+?[\d\s()-]+$/.test(rawOwner) || !/^519\d{8}$/.test(ownerPhone!) || ownerPhone === displayNumber)) {
    throw new Error("OWNER_WHATSAPP_PHONE debe ser un móvil peruano distinto al número del negocio");
  }
  if (!token || !phoneNumberId || !appSecret || !verifyToken ||
    !/^\+?[\d\s()-]+$/.test(configuredNumber) || !/^[1-9]\d{7,14}$/.test(displayNumber)) return null;
  return { token, phoneNumberId, appSecret, verifyToken, displayNumber, ...(ownerPhone && { ownerPhone }), ...(apiUrl && { apiUrl }) };
}

/** ¿El aviso viene de Meta? HMAC-SHA256 del cuerpo tal cual llegó, con el secreto de la app. */
export function isSignedByMeta(rawBody: string, signatureHeader: string | null, appSecret: string): boolean {
  const received = signatureHeader?.startsWith("sha256=") ? Buffer.from(signatureHeader.slice(7), "hex") : null;
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest();
  return !!received && received.length === expected.length && timingSafeEqual(received, expected);
}
