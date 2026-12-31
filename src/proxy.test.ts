import { afterEach, expect, test, vi } from "vitest";
import { NextRequest } from "next/server";
import { createSessionToken, PANEL_SESSION_COOKIE } from "@/infrastructure/auth/session";
import { config, proxy } from "./proxy";

const secret = "session-secret-for-local-unit-tests-only";
const staffId = "00000000-0000-4000-8000-000000000001";
afterEach(() => vi.unstubAllEnvs());

test.each(["caja", "pagos", "servicios"])("STAFF recibe 403 antes del streaming en %s", path => {
  vi.stubEnv("PANEL_SESSION_SECRET", secret);
  vi.stubEnv("PANEL_PASSWORD_HASH", "test");
  const token = createSessionToken({ staffId, role: "STAFF", tokenVersion: 1 }, secret, new Date());
  expect(config.matcher).toContain(`/panel/${path}/:path*`);
  const response = proxy(new NextRequest(`http://localhost/panel/${path}`, { headers: { cookie: `${PANEL_SESSION_COOKIE}=${token}` } }));
  expect(response.status).toBe(403);
});

test("OWNER conserva acceso al panel", () => {
  vi.stubEnv("PANEL_SESSION_SECRET", secret);
  vi.stubEnv("PANEL_PASSWORD_HASH", "test");
  const token = createSessionToken({ staffId, role: "OWNER", tokenVersion: 1 }, secret, new Date());
  const response = proxy(new NextRequest("http://localhost/panel/caja", { headers: { cookie: `${PANEL_SESSION_COOKIE}=${token}` } }));
  expect(response.headers.get("x-middleware-next")).toBe("1");
});
