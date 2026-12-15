export function isPanelOrigin(headers: Headers, siteUrl = process.env.SITE_URL): boolean {
  const origin = headers.get("origin");
  if (!origin) return false;
  try {
    const url = new URL(origin);
    if (!/^https?:$/u.test(url.protocol) || url.origin !== origin) return false;
    if (url.host === headers.get("host")?.toLowerCase()) {
      return url.protocol === "https:" || process.env.NODE_ENV !== "production" || ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    }
    // El host reenviado solo se acepta para el dominio configurado por el servidor.
    return Boolean(siteUrl && url.origin === new URL(siteUrl).origin && url.host === headers.get("x-forwarded-host")?.toLowerCase());
  } catch {
    return false;
  }
}
