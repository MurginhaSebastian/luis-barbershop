import type { StaffGoalProgress } from "@/application/use-cases/billing/staff-goal-progress";

export function StaffGoalCard({ progress }: { progress: StaffGoalProgress | null }) {
  if (!progress) return null;
  const percentage = progress.progressPct === null ? null : Math.min(progress.progressPct, 100);

  return <section aria-label="Mi progreso personal" className="min-w-0 space-y-2 rounded-xl border border-dark-outline bg-dark-elevated p-3 sm:p-4 text-on-dark-elevated">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h2 className="font-headline text-base">Mi progreso</h2>
        <p className="text-sm text-dark-muted">{progress.periodLabel}</p>
      </div>
      {progress.pendingCount > 0 && <span className="rounded-full border border-dark-outline px-3 py-1 text-sm tabular-nums text-dark-muted">Por validar: {progress.pendingCount}</span>}
    </header>
    {progress.mode === "PERCENT_ONLY" ? <div>
      <p className="text-3xl font-semibold tracking-tight tabular-nums text-gold">{progress.goalReached ? "Meta alcanzada" : `${progress.progressPct}%`}</p>
      <p className="text-sm text-dark-muted">de tu meta validada</p>
    </div> : <div className="flex flex-wrap items-baseline justify-between gap-2">
      <div><p className="text-2xl font-semibold tabular-nums text-gold">Validados: {progress.validatedCount}</p><p className="text-sm text-dark-muted">Solo servicios elegibles</p></div>
      {progress.targetCount !== null && <p className="text-sm font-medium tabular-nums">{progress.goalReached ? "Meta alcanzada · " : ""}Meta: {progress.targetCount}</p>}
    </div>}
    {percentage !== null && <div role="progressbar" aria-label="Avance de la meta personal" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percentage}
      className="h-2 overflow-hidden rounded-full bg-dark-canvas">
      <div className="h-full rounded-full bg-gold" style={{ width: percentage + "%" }} />
    </div>}
  </section>;
}
