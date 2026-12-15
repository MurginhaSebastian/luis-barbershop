import { SHOP_NAME } from "@/core/entities/site";
import type { Metadata } from "next";
import Image from "next/image";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { LoginForm } from "@/presentation/components/panel/login-form";
import { PinLogin } from "@/presentation/components/panel/pin-login";
import { getDb } from "@/infrastructure/db/client";
import { DrizzleStaffRepository } from "@/infrastructure/db/repositories/staff-repository";
import { getPanelConfig } from "@/infrastructure/auth/session";
import { loginAction } from "../actions";
import { getPanelSession } from "../session";

export const metadata: Metadata = { title: "Entrar al panel" };

export default function EntrarPage() {
  return (
    <main className="mx-auto w-full max-w-sm px-4 py-10 sm:py-16">
      <Image src="/images/logo-sello.webp" alt={SHOP_NAME} width={112} height={112} sizes="112px" preload className="mx-auto mb-6 size-28" />
      <h1 className="font-heading text-4xl">Panel de la barbería</h1>
      <Suspense fallback={<p className="mt-6 text-dark-muted">Cargando perfiles…</p>}>
        <PanelAccess />
      </Suspense>
    </main>
  );
}

async function PanelAccess() {
  const session = await getPanelSession();
  if (session) redirect(session.role === "OWNER" ? "/panel" : "/panel/mi-silla");
  const profiles = getPanelConfig() ? await new DrizzleStaffRepository(getDb()).listForLogin() : [];
  return (
    <>
      <PinLogin profiles={profiles.flatMap(({ slug, ...profile }) => slug ? [{ ...profile, slug }] : [])} />
      <details className="mt-6 rounded-xl border border-dark-outline p-4">
        <summary className="cursor-pointer font-label text-dark-muted hover:text-gold">Acceso de Luis con contraseña maestra</summary>
        <LoginForm action={loginAction} />
      </details>
    </>
  );
}
