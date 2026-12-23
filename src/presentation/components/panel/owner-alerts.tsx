"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { shopTime } from "@/application/shop-time";
import type { OwnerAlert, OwnerAlertKind } from "@/infrastructure/db/repositories/owner-alert-repository";

const categories: { title: string; kinds: OwnerAlertKind[] }[] = [
  { title: "Reportes de error en cortes", kinds: ["report"] },
  { title: "Esperas y cortes anulados por el equipo", kinds: ["waiting-void", "cut-void"] },
  { title: "Cortes de duración corta", kinds: ["short-cut"] },
];
const control = "min-h-10 rounded-lg border border-dark-outline px-3 text-sm disabled:opacity-50";
const date = new Intl.DateTimeFormat("es-PE", { timeZone: "America/Lima", dateStyle: "short" });

export function OwnerAlerts({ alerts }: { alerts: OwnerAlert[] }) {
  return <section aria-label="Alertas y reportes pendientes" className="space-y-3 rounded-xl border border-amber-500/40 bg-dark-elevated p-4">
    <h2 className="font-headline text-xl">Alertas y reportes pendientes ({alerts.length})</h2>
    {!alerts.length && <p className="text-sm text-dark-muted">Todo revisado.</p>}
    {categories.map(({ title, kinds }) => {
      const items = alerts.filter((alert) => kinds.includes(alert.kind));
      return items.length > 0 && <section key={title} className="space-y-2" aria-label={title}>
        <h3 className="font-semibold text-amber-200">{title}</h3>
        <ul className="divide-y divide-dark-outline">{items.map((item) => <AlertRow key={`${item.kind}-${item.subjectId}-${item.eventAt.toISOString()}`} item={item} />)}</ul>
      </section>;
    })}
  </section>;
}

function AlertRow({ item }: { item: OwnerAlert }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function request(path: string, body: object) {
    const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!response.ok) throw new Error((await response.json()).error ?? "No se pudo actualizar la alerta.");
  }
  async function review(voidCut = false) {
    if (voidCut && !window.confirm(`¿Anular el corte de ${item.client}? Se liberará el horario, incluida una posible cita agendada.`)) return;
    setBusy(true);
    setError("");
    try {
      if (voidCut) await request("/api/panel/stations", { action: "void", staffId: item.staffId, appointmentId: item.subjectId, reason: item.reason ?? "Anulación tras reporte" });
      await request("/api/panel/alerts", { kind: item.kind, subjectId: item.subjectId, eventAt: item.eventAt.toISOString() });
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo actualizar la alerta.");
      router.refresh();
    } finally { setBusy(false); }
  }
  return <li className="space-y-2 py-3">
    <div className="flex flex-wrap items-baseline justify-between gap-1">
      <p className="font-semibold">{item.professional} · {item.client}{item.turnNumber && !item.client.includes(`#${item.turnNumber}`) ? ` · #${item.turnNumber}` : ""}</p>
      <time dateTime={item.eventAt.toISOString()} className="text-xs text-dark-muted">{date.format(item.eventAt)} · {shopTime(item.eventAt)}</time>
    </div>
    <p className="text-sm">{item.kind === "short-cut" ? "Duración corta" : item.kind === "report" ? `Error reportado${item.reason ? ` · ${item.reason}` : " · Sin motivo especificado"}` : item.reason || "Sin motivo especificado"}</p>
    {item.actor && <p className="text-xs text-dark-muted">{item.kind === "report" ? "Reportó" : item.kind === "short-cut" ? "Terminó" : "Anuló"} {item.actor}</p>}
    <div className="flex flex-wrap gap-2">
      {item.kind === "report" && item.canVoid && <button type="button" className={control + " text-red-200"} disabled={busy} onClick={() => void review(true)}>Anular corte</button>}
      <button type="button" className={control} disabled={busy} onClick={() => void review()}>Marcar revisado</button>
    </div>
    {error && <p role="alert" className="text-sm text-red-200">{error}</p>}
  </li>;
}
