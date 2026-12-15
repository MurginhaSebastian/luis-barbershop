import type { Metadata } from "next";
import { Suspense } from "react";
import { PanelShell } from "@/presentation/components/panel/panel-shell";
import { logoutAction } from "./actions";
import { getPanelSession } from "./session";

// Área privada: que no aparezca en buscadores. El manifest permite instalar el panel (en iPhone, para recibir avisos).
export const metadata: Metadata = { robots: { index: false, follow: false }, manifest: "/panel.webmanifest" };

export default function PanelLayout({ children }: LayoutProps<"/panel">) {
  return <Suspense><PanelNavigation>{children}</PanelNavigation></Suspense>;
}

async function PanelNavigation({ children }: Pick<LayoutProps<"/panel">, "children">) {
  const session = await getPanelSession();
  return <PanelShell role={session?.role} logout={logoutAction}>{children}</PanelShell>;
}
