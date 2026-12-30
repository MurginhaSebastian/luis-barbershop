"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { addDays } from "@/core/scheduling/availability";
import { GOAL_BONUS_MODES, GOAL_METRICS, SCHEME_TYPES, type GoalTier } from "@/core/compensation";
import { compensationRuleSchema } from "@/application/use-cases/billing/rule-schema";
import { STAFF_AREA_LABEL } from "@/core/entities/staff-access";
import { formatPrice } from "@/presentation/lib/format";
import { FormDialog } from "./catalog-grid";
import { moneyToCents, sendBilling, type PayProfessional, type PayRule } from "./billing-model";

const schemes: Record<typeof SCHEME_TYPES[number], string> = {
  FIXED_ONLY: "Pago fijo", FIXED_PLUS_GOAL_BONUS: "Fijo + bono por meta",
  FIXED_PLUS_PERCENTAGE: "Fijo + comisión", PERCENTAGE_ONLY: "Solo comisión", CHAIR_OR_ROOM_RENT: "Alquiler de silla o cabina",
};
const periods: Record<string, string> = { DAILY: "Diario", WEEKLY: "Semanal", BIWEEKLY: "Quincenal", MONTHLY: "Mensual" };
const metrics: Record<typeof GOAL_METRICS[number], string> = { CONCILED_REVENUE: "Soles conciliados", QUALIFYING_SERVICES_COUNT: "Servicios elegibles" };
const modes: Record<typeof GOAL_BONUS_MODES[number], string> = {
  NONE: "Sin bono", TIER_FIXED_BONUS: "Bono fijo por escalón", PER_EXTRA_UNIT: "Por unidad extra", PERCENT_ON_EXCESS: "Porcentaje sobre excedente",
};
const field = "mt-1 min-h-11 w-full rounded-lg border border-dark-outline bg-dark-canvas px-3 py-2 text-on-dark-canvas focus-visible:outline-2 focus-visible:outline-gold";
const primary = "min-h-11 rounded-lg bg-gold px-4 py-2 font-semibold text-on-gold disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-gold";
const secondary = "min-h-11 rounded-lg border border-dark-outline px-3 text-sm font-semibold disabled:opacity-50";

function RuleDetails({ item }: { item: PayRule }) {
  const rule = item.rule;
  return <dl className="grid gap-2 text-sm sm:grid-cols-2">
    <div><dt className="text-dark-muted">Esquema</dt><dd>{schemes[rule.schemeType]}</dd></div>
    <div><dt className="text-dark-muted">Periodo</dt><dd>{periods[item.payPeriod] ?? item.payPeriod}</dd></div>
    <div><dt className="text-dark-muted">Vigencia</dt><dd>{item.effectiveFrom} · {item.effectiveTo ? "hasta antes del " + item.effectiveTo : "sin fecha de fin"}</dd></div>
    <div><dt className="text-dark-muted">Base</dt><dd>{formatPrice(rule.baseAmountCents)}</dd></div>
    <div><dt className="text-dark-muted">Comisiones</dt><dd>Servicios {rule.serviceCommissionPct}% · Productos {rule.productCommissionPct}%</dd></div>
    <div><dt className="text-dark-muted">Meta</dt><dd>{metrics[rule.goalMetric]} · {modes[rule.goalBonusMode]}</dd></div>
    <div><dt className="text-dark-muted">Progreso en Mi silla</dt><dd>{item.showGoalProgressToStaff ? "Visible" : "Oculto"}</dd></div>
    {rule.goalTiers.length > 0 && <div className="sm:col-span-2"><dt className="text-dark-muted">Escalones</dt><dd>{rule.goalTiers.map(tier =>
      `${rule.goalMetric === "CONCILED_REVENUE" ? formatPrice(tier.threshold) : tier.threshold} → ${tier.percent !== undefined ? tier.percent + "%" : formatPrice(tier.bonusAmountCents ?? 0)}`).join(" · ")}</dd></div>}
    {rule.applyRetroactive && <div className="sm:col-span-2">Bono retroactivo</div>}
    {item.notes && <div className="sm:col-span-2"><dt className="text-dark-muted">Notas</dt><dd className="break-words">{item.notes}</dd></div>}
  </dl>;
}

export function PaymentSettings({ professionals, today }: { professionals: PayProfessional[]; today: string }) {
  return <section aria-labelledby="payment-team" className="space-y-3">
    <h2 id="payment-team" className="font-headline text-2xl">Pagos del equipo</h2>
    <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-4">
      {professionals.map(person => <ProfessionalCard key={person.id} person={person} today={today} />)}
    </div>
    {!professionals.length && <p className="text-dark-muted">No hay profesionales activos.</p>}
  </section>;
}

function ProfessionalCard({ person, today }: { person: PayProfessional; today: string }) {
  const [open, setOpen] = useState(false);
  const active = person.rules.find(rule => rule.effectiveFrom <= today && (!rule.effectiveTo || today < rule.effectiveTo));
  const upcoming = person.rules.filter(rule => rule.effectiveFrom > today);
  return <article className="space-y-4 rounded-xl border border-dark-outline bg-dark-elevated p-4">
    <div className="flex items-center gap-3">
      <span aria-hidden className="grid size-12 shrink-0 place-items-center rounded-full border border-gold/40 bg-dark-canvas font-heading text-xl text-gold">{person.name.charAt(0)}</span>
      <div className="min-w-0 flex-1"><h3 className="font-headline text-xl break-words">{person.name}</h3><p className="text-sm text-dark-muted">{STAFF_AREA_LABEL[person.area]}</p></div>
      <span className="rounded-full border border-gold/40 px-2 py-1 text-xs font-semibold text-gold">{active ? "Vigente" : "Sin regla"}</span>
    </div>
    {active ? <RuleDetails item={active} /> : <p className="text-sm text-dark-muted">Aún no hay un esquema vigente.</p>}
    {upcoming.length > 0 && <p className="text-sm text-gold">Próxima regla desde {upcoming.at(-1)?.effectiveFrom}.</p>}
    <button type="button" aria-haspopup="dialog" className={primary + " w-full"} onClick={() => setOpen(true)}>Configurar pago</button>
    <details className="border-t border-dark-outline pt-3">
      <summary className="cursor-pointer py-1 text-sm font-semibold">Historial de reglas ({person.rules.length})</summary>
      <div className="space-y-3 pt-3">
        {person.rules.map(item => <section key={item.id} className="rounded-lg border border-dark-outline p-3"><RuleDetails item={item} /></section>)}
        {!person.rules.length && <p className="text-sm text-dark-muted">Sin historial.</p>}
      </div>
    </details>
    <FormDialog open={open} onClose={() => setOpen(false)}>
      <RuleForm person={person} today={today} onClose={() => setOpen(false)} />
    </FormDialog>
  </article>;
}

function RuleForm({ person, today, onClose }: { person: PayProfessional; today: string; onClose: () => void }) {
  const router = useRouter();
  const latest = person.rules[0];
  const previous = latest?.rule;
  const earliest = latest ? [today, addDays(latest.effectiveFrom, 1), latest.effectiveTo ?? today].sort().at(-1)! : today;
  const [scheme, setScheme] = useState<typeof SCHEME_TYPES[number]>(previous?.schemeType ?? "FIXED_ONLY");
  const [metric, setMetric] = useState<typeof GOAL_METRICS[number]>(previous?.goalMetric ?? "CONCILED_REVENUE");
  const [mode, setMode] = useState<typeof GOAL_BONUS_MODES[number]>(previous?.goalBonusMode ?? "NONE");
  const [tiers, setTiers] = useState<{ key: number; tier?: GoalTier }[]>(() => (previous?.goalTiers ?? []).map((tier, index) => ({ key: index, tier })));
  const nextTier = useRef(tiers.length);
  const locked = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const bonus = scheme === "FIXED_PLUS_GOAL_BONUS";
  const hasTiers = bonus && mode !== "NONE";
  const unit = metric === "CONCILED_REVENUE" ? "S/" : "servicios";
  const availableModes = GOAL_BONUS_MODES.filter(value => value !== "PERCENT_ON_EXCESS" || metric === "CONCILED_REVENUE");

  async function save(form: FormData) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true); setError("");
    const text = (name: string) => String(form.get(name) ?? "").trim();
    try {
      const goalTiers = hasTiers ? tiers.map(({ key }) => ({
        threshold: metric === "CONCILED_REVENUE" ? moneyToCents(text(`threshold-${key}`)) : Number(text(`threshold-${key}`)),
        ...(mode === "PERCENT_ON_EXCESS" ? { percent: Number(text(`bonus-${key}`)) } : { bonusAmountCents: moneyToCents(text(`bonus-${key}`)) }),
      })) : [];
      const parsed = compensationRuleSchema.safeParse({
        schemeType: scheme, goalMetric: metric, goalBonusMode: bonus ? mode : "NONE", goalTiers,
        applyRetroactive: form.has("retroactive"), baseAmountCents: moneyToCents(text("base")),
        serviceCommissionPct: Number(text("servicePct")), productCommissionPct: Number(text("productPct")),
      });
      if (!parsed.success) throw new Error("Revisa los importes, porcentajes y escalones ascendentes de la meta.");
      await sendBilling({
        type: "replaceRule", staffId: person.id, effectiveFrom: text("date"), payPeriod: text("period"),
        rule: parsed.data, pin: text("pin"), notes: text("notes") || undefined,
        showGoalProgressToStaff: form.has("showGoalProgressToStaff"),
      });
      router.refresh();
      onClose();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No se pudo guardar."); }
    finally { locked.current = false; setBusy(false); }
  }

  return <form aria-label="Configurar pago" className="max-h-[85dvh] space-y-4 overflow-y-auto overscroll-contain scroll-py-4 rounded-xl border border-dark-outline bg-dark-elevated p-4 text-on-dark-elevated sm:p-5"
    onSubmit={event => { event.preventDefault(); void save(new FormData(event.currentTarget)); }}>
    <header className="flex items-center justify-between gap-3"><div><h3 className="font-headline text-xl">Configurar pago</h3><p className="text-sm text-dark-muted">{person.name}</p></div><button type="button" className={secondary} disabled={busy} onClick={onClose}>Cerrar</button></header>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="text-sm sm:col-span-2">Esquema<select className={field} value={scheme} onChange={event => setScheme(event.target.value as typeof scheme)}>{SCHEME_TYPES.map(value => <option key={value} value={value}>{schemes[value]}</option>)}</select></label>
      <label className="text-sm">Periodo<select name="period" defaultValue={latest?.payPeriod ?? "MONTHLY"} className={field}>{latest && !periods[latest.payPeriod] && <option>{latest.payPeriod}</option>}{Object.entries(periods).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label className="text-sm">Vigente desde<input name="date" type="date" min={earliest} defaultValue={earliest} required className={field} /></label>
      <label className="text-sm">Base / alquiler (S/)<input name="base" inputMode="decimal" required defaultValue={previous ? (previous.baseAmountCents / 100).toFixed(2) : ""} placeholder="0.00" className={field} /></label>
      <label className="text-sm">Comisión servicios (%)<input name="servicePct" type="number" min={0} max={100} step="0.01" required defaultValue={previous?.serviceCommissionPct ?? 0} className={field} /></label>
      <label className="text-sm">Comisión productos (%)<input name="productPct" type="number" min={0} max={100} step="0.01" required defaultValue={previous?.productCommissionPct ?? 0} className={field} /></label>
    </div>
    <fieldset className="space-y-3 rounded-lg border border-dark-outline p-3">
      <legend className="px-1 text-sm font-semibold text-gold">Meta y escalones</legend>
      <label className="block text-sm">Métrica<select className={field} value={metric} onChange={event => { setMetric(event.target.value as typeof metric); if (event.target.value === "QUALIFYING_SERVICES_COUNT" && mode === "PERCENT_ON_EXCESS") setMode("NONE"); setTiers([]); }}>{GOAL_METRICS.map(value => <option key={value} value={value}>{metrics[value]}</option>)}</select></label>
      <p className="text-xs text-dark-muted">Soles conciliados suma ingresos verificados. Servicios elegibles cuenta solo los que cuentan para la meta. Pendientes, disputas y alertas de duración sin revisar quedan excluidos.</p>
      <label className="block text-sm">Modo de bono<select className={field} value={bonus ? mode : "NONE"} disabled={!bonus} onChange={event => setMode(event.target.value as typeof mode)}>{availableModes.map(value => <option key={value} value={value}>{modes[value]}</option>)}</select></label>
      {hasTiers && <div className="space-y-2">
        {tiers.map(({ key, tier }) => <div key={key} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
          <label className="min-w-0 text-xs">Desde ({unit})<input name={`threshold-${key}`} required type="number" min="0" step={metric === "CONCILED_REVENUE" ? "0.01" : "1"} defaultValue={tier ? metric === "CONCILED_REVENUE" ? tier.threshold / 100 : tier.threshold : ""} className={field} /></label>
          <label className="min-w-0 text-xs">{mode === "PERCENT_ON_EXCESS" ? "Bono (%)" : "Bono (S/)"}<input key={mode} name={`bonus-${key}`} type="number" required min="0" max={mode === "PERCENT_ON_EXCESS" ? 100 : undefined} step="0.01" defaultValue={tier ? mode === "PERCENT_ON_EXCESS" ? tier.percent : tier.bonusAmountCents === undefined ? "" : tier.bonusAmountCents / 100 : ""} className={field} /></label>
          <button type="button" aria-label="Quitar escalón" className={secondary} onClick={() => setTiers(items => items.filter(item => item.key !== key))}>×</button>
        </div>)}
        {mode === "PER_EXTRA_UNIT" && <p className="text-xs text-dark-muted">Bono por cada {metric === "CONCILED_REVENUE" ? "céntimo" : "servicio"} adicional al umbral.</p>}
        <button type="button" className={secondary} onClick={() => { const key = nextTier.current++; setTiers(items => [...items, { key }]); }}>+ Agregar escalón</button>
      </div>}
      <label className="flex min-h-11 items-center gap-2 text-sm"><input name="retroactive" type="checkbox" defaultChecked={previous?.applyRetroactive ?? false} className="size-5 accent-gold" /> Aplicar bono retroactivo</label>
      <label htmlFor={`goal-progress-${person.id}`} className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-xl border border-dark-outline p-3 text-sm">
        <span className="min-w-0"><span className="block font-semibold">Mostrar progreso personal en Mi silla</span><span className="block text-xs text-dark-muted">Solo avance propio. Las cifras de pago permanecen privadas.</span></span>
        <span className="relative inline-flex h-6 w-11 shrink-0">
          <input id={`goal-progress-${person.id}`} name="showGoalProgressToStaff" type="checkbox" role="switch" aria-label="Mostrar progreso personal en Mi silla" defaultChecked={latest?.showGoalProgressToStaff ?? false} className="peer absolute inset-0 z-10 size-full cursor-pointer opacity-0" />
          <span aria-hidden="true" className="pointer-events-none size-full rounded-full border-2 border-transparent bg-dark-outline peer-checked:bg-gold peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-gold" />
          <span aria-hidden="true" className="pointer-events-none absolute top-0.5 left-0.5 size-5 rounded-full bg-on-dark-canvas transition-transform duration-150 peer-checked:translate-x-5 peer-checked:bg-on-gold motion-reduce:transition-none" />
        </span>
      </label>
    </fieldset>
    <label className="block text-sm">Notas<textarea name="notes" rows={2} maxLength={500} defaultValue={latest?.notes ?? ""} className={field} /></label>
    <label htmlFor={`rule-pin-${person.id}`} className="block text-sm">PIN de dueño (6 dígitos)
      <input id={`rule-pin-${person.id}`} name="pin" type="password" inputMode="numeric" pattern="[0-9]{6}" minLength={6} maxLength={6} autoComplete="off" required placeholder="6 dígitos"
        className="mt-2 block min-h-11 h-12 w-full rounded-lg border border-dark-outline bg-dark-canvas px-3 text-on-dark-canvas placeholder:text-dark-muted ring-1 ring-gold/35 focus-visible:outline-2 focus-visible:outline-gold" />
    </label>
    <p className="text-xs text-dark-muted">Se conserva la regla anterior y se crea una nueva vigencia.</p>
    {error && <p role="alert" className="text-sm text-red-200">{error}</p>}
    <button type="submit" disabled={busy} className={primary + " w-full"}>{busy ? "Guardando…" : "Guardar nueva regla"}</button>
  </form>;
}
