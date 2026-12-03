import { z } from "zod";
import { normalizePhone } from "@/core/entities/customer";
import { CONTACT_URL_FIELDS, IMAGE_SLOTS, type ImageSlot, type ShopContact, SITE_SECTIONS, type SiteSettings } from "@/core/entities/site";

// Formato del formulario de la web; las reglas (WhatsApp peruano, solo https) están en core/entities/site.ts.

const optionalText = z.preprocess(
  (v) => (typeof v === "string" && v.trim() ? v.trim() : undefined),
  z.string().max(500, "Un campo es demasiado largo.").optional(),
);

const contactSchema = z.object({
  whatsapp: optionalText.transform((v) => (v ? normalizePhone(v) : undefined)),
  address: optionalText,
  ...Object.fromEntries(CONTACT_URL_FIELDS.map((field) => [field, optionalText])),
});

export function parseContactForm(form: FormData) {
  const fields = ["whatsapp", "address", ...CONTACT_URL_FIELDS];
  const parsed = contactSchema.safeParse(Object.fromEntries(fields.map((f) => [f, form.get(f)])));
  if (!parsed.success) return parsed;
  // Lo vacío no se guarda: así la web simplemente no lo muestra.
  const contact = Object.fromEntries(Object.entries(parsed.data).filter(([, v]) => v !== undefined)) as ShopContact;
  return { success: true as const, data: contact };
}

export function parseSectionsForm(form: FormData): SiteSettings["sections"] {
  return Object.fromEntries(SITE_SECTIONS.map((s) => [s, form.get(s) === "on"])) as SiteSettings["sections"];
}

export type ImageTarget = { kind: "slot"; slot: ImageSlot } | { kind: "service"; serviceId: string } | { kind: "product"; productId: string };

/** "hero" (un hueco de la portada) "service:<uuid>" (la foto de un servicio) o "product:<uuid>". */
export function parseImageTarget(value: FormDataEntryValue | null): ImageTarget | null {
  if (typeof value !== "string") return null;
  const slot = z.enum(IMAGE_SLOTS).safeParse(value);
  if (slot.success) return { kind: "slot", slot: slot.data };
  const service = z.uuid().safeParse(value.replace(/^service:/, ""));
  if (value.startsWith("service:") && service.success) return { kind: "service", serviceId: service.data };
  const product = z.uuid().safeParse(value.replace(/^product:/, ""));
  return value.startsWith("product:") && product.success ? { kind: "product", productId: product.data } : null;
}
