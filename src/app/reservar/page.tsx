import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { getAssistantWhatsApp } from "@/infrastructure/container";
import { whatsappLink } from "@/presentation/lib/whatsapp";

export const metadata: Metadata = { title: "Reservar por WhatsApp" };

export default function ReservarPage() {
  return <Suspense fallback={<p className="p-6">Abriendo reservas…</p>}><BookingChannel /></Suspense>;
}

async function BookingChannel() {
  await connection();
  const number = getAssistantWhatsApp();
  if (number) redirect(whatsappLink(number, "Hola, quiero reservar una cita"));
  return (
    <main className="mx-auto max-w-xl space-y-4 p-6">
      <h1 className="font-heading text-4xl">Reservar por WhatsApp</h1>
      <p>El asistente está temporalmente desconectado. Puedes volver a intentar más tarde.</p>
      <Link className="underline" href="/#servicios">Ver servicios</Link>
    </main>
  );
}
