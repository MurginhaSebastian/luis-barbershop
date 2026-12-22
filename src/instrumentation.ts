export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;
  if (process.env.OWNER_WHATSAPP_PHONE?.trim()) {
    const { readWhatsAppConfig } = await import("@/infrastructure/whatsapp/whatsapp-cloud");
    readWhatsAppConfig(process.env);
  }
  if (!process.env.OWNER_INITIAL_PIN) return;
  const { initializeOwnerPin } = await import("@/infrastructure/auth/initialize-owner-pin");
  await initializeOwnerPin();
}
