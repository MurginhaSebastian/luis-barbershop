export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs" || !process.env.OWNER_INITIAL_PIN || process.env.NEXT_PHASE === "phase-production-build") return;
  const { initializeOwnerPin } = await import("@/infrastructure/auth/initialize-owner-pin");
  await initializeOwnerPin();
}
