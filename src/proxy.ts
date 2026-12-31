import { NextResponse, type NextRequest } from "next/server";
import { getPanelConfig, PANEL_SESSION_COOKIE, readSessionToken } from "@/infrastructure/auth/session";

// Responde antes del streaming; las páginas vuelven a comprobar la sesión en BD.
export function proxy(request: NextRequest) {
  const config = getPanelConfig();
  const token = request.cookies.get(PANEL_SESSION_COOKIE)?.value;
  const session = config ? readSessionToken(token, config.sessionSecret, new Date()) : null;
  if (session?.role === "STAFF") {
    return new NextResponse("Acceso reservado al dueño.", { status: 403, headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" } });
  }
  return NextResponse.next();
}

export const config = { matcher: ["/panel/caja/:path*", "/panel/pagos/:path*", "/panel/servicios/:path*"] };
