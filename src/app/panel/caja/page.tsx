import { shopDateOf } from "@/core/scheduling/availability";
import type { Metadata } from "next";
import { Suspense } from "react";
import { getDb } from "@/infrastructure/db/client";
import { loadCashDashboard } from "@/app/api/panel/caja/read-dashboard";
import { parseCashPeriod } from "@/application/use-cases/billing/cash-bi";
import { CashPanel } from "@/presentation/components/panel/cash-panel";
import { UnpaidTurns } from "@/presentation/components/panel/staff-payments";
import { AutoRefresh } from "@/presentation/components/panel/auto-refresh";
import { CashHeader } from "@/presentation/components/panel/cash-dashboard/header";
import { CashKpis } from "@/presentation/components/panel/cash-dashboard/kpis";
import { CashDistribution, TodayPaymentMethods } from "@/presentation/components/panel/cash-dashboard/distribution";
import { CashTrend } from "@/presentation/components/panel/cash-dashboard/trend";
import { CashRankings } from "@/presentation/components/panel/cash-dashboard/rankings";
import { CashHistory } from "@/presentation/components/panel/cash-dashboard/history";
import { requireOwner, requirePanelSession } from "../session";

export const metadata: Metadata = { title: "Caja" };

type Props = { searchParams: Promise<{ periodo?: string | string[]; pagina?: string }> };

export default function CajaPage({ searchParams }: Props) {
  return <main className="mx-auto w-full min-w-0 max-w-[1600px] p-3 pb-24 sm:p-6">
    <Suspense fallback={<p className="min-h-96 text-muted-foreground">Cargando caja…</p>}>
      <Caja searchParams={searchParams} />
    </Suspense>
  </main>;
}

async function Caja({ searchParams }: Props) {
  await requirePanelSession({ forbiddenForStaff: true });
  const owner = await requireOwner();
  const { periodo, pagina } = await searchParams;
  const period = parseCashPeriod(periodo);
  const page = typeof pagina === "string" && /^[1-9]\d{0,6}$/.test(pagina) ? Number(pagina) : 1;
  const now = new Date();
  const dashboard = await loadCashDashboard(getDb(), owner, period, now, page);
  return <div className="min-w-0 space-y-6 rounded-3xl bg-dark-canvas p-4 text-on-dark-canvas sm:p-6 lg:p-8">
    <CashHeader month={shopDateOf(now).slice(0, 7)} period={period} cash={dashboard.cash} />
    {period === "history" ? <CashHistory page={page} hasMore={dashboard.historyHasMore} sessions={dashboard.history} /> : <>
      <CashKpis analytics={dashboard.analytics} period={period} variation={dashboard.comparison.periodDelta?.deltaPercent ?? null} />
      {period === "session" ? <>
        <TodayPaymentMethods analytics={dashboard.analytics} />
        <CashPanel key={dashboard.cash?.id ?? "new"} cash={dashboard.cash} reviews={dashboard.reviews} movements={dashboard.movements}
          dailyExpenses={dashboard.dailyExpenses} inconsistencies={dashboard.inconsistencies}>
          {dashboard.unpaid.length > 0 && <UnpaidTurns turns={dashboard.unpaid} owner />}
        </CashPanel>
      </> : <>
        <CashDistribution analytics={dashboard.analytics} />
        <CashTrend analytics={dashboard.analytics} />
        <CashRankings analytics={dashboard.analytics} staff={dashboard.staff} />
      </>}
    </>}
    <AutoRefresh intervalMs={5000} />
  </div>;
}
