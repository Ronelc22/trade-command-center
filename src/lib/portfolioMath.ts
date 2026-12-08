import {CapitalMovement, Mt5Account, RiskProfile, TradeItem} from '../types/trading';

export type PerformancePeriod = 'TODAY' | '7D' | '30D' | '90D' | 'YTD' | 'CUSTOM';
export type PerformanceMetricMode = 'BALANCE' | 'EQUITY' | 'RETURN_PCT';
export type RankingCriterion =
  | 'netProfit'
  | 'returnPct'
  | 'winRate'
  | 'maxDrawdownPct'
  | 'consistencyScore';

export interface PortfolioTotals {
  totalBalance: number;
  totalEquity: number;
  floatingPnl: number;
  netTradingProfit: number;
  grossTradingProfit: number;
  grossTradingLoss: number;
  returnPct: number;
  totalDeposits: number;
  totalWithdrawals: number;
  netCapitalFlow: number;
  connectedAccounts: number;
  totalAccounts: number;
  activeAccounts: number;
}

export interface PeriodProfitSplit {
  dailyNet: number;
  weeklyNet: number;
  monthlyNet: number;
  grossProfit: number;
  grossLoss: number;
  netProfit: number;
  winTrades: number;
  lossTrades: number;
  dailyBars: Array<{date: string; profit: number; trades: number}>;
}

export interface AccountPerformanceCurve {
  accountId: number;
  accountName: string;
  color: string;
  points: Array<{time: string; balance: number; equity: number; returnPct: number}>;
  periodNetProfit: number;
  periodReturnPct: number;
  periodDeposits: number;
  periodWithdrawals: number;
  hasSufficientHistory: boolean;
}

export interface AccountRankRow {
  accountId: number;
  accountName: string;
  broker: string;
  accountType: Mt5Account['accountType'];
  connectionStatus: Mt5Account['connectionStatus'];
  balance: number;
  equity: number;
  netProfit: number;
  returnPct: number;
  winRate: number;
  maxDrawdownPct: number;
  consistencyScore: number;
  tradesCount: number;
  deposits: number;
  withdrawals: number;
}

export const ACCOUNT_CHART_PALETTE = [
  '#2563EB', // Blue
  '#7C3AED', // Violet
  '#34D399', // Emerald
  '#A5B4FC', // Lavender
  '#38BDF8', // Sky
  '#FBBF24', // Amber
  '#F472B6', // Pink
  '#818CF8', // Indigo
  '#2DD4BF', // Teal
  '#FB7185', // Rose
];

export function tradeNetPnl(tr: TradeItem): number {
  return Number(tr.profit ?? 0) + Number(tr.commission ?? 0) + Number(tr.swap ?? 0);
}

export function resolvePeriodWindow(
  period: PerformancePeriod,
  customFrom?: string,
  customTo?: string,
  now = new Date(),
): {startMs: number; endMs: number} {
  const endMs =
    period === 'CUSTOM' && customTo
      ? new Date(`${customTo}T23:59:59.999`).getTime()
      : now.getTime();

  if (period === 'TODAY') {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    return {startMs: start.getTime(), endMs};
  }
  if (period === '7D') {
    return {startMs: endMs - 7 * 86_400_000, endMs};
  }
  if (period === '30D') {
    return {startMs: endMs - 30 * 86_400_000, endMs};
  }
  if (period === '90D') {
    return {startMs: endMs - 90 * 86_400_000, endMs};
  }
  if (period === 'YTD') {
    const start = new Date(now.getFullYear(), 0, 1, 0, 0, 0, 0);
    return {startMs: start.getTime(), endMs};
  }
  const startMs = customFrom ? new Date(`${customFrom}T00:00:00.000`).getTime() : 0;
  return {
    startMs: Number.isFinite(startMs) ? startMs : 0,
    endMs: Number.isFinite(endMs) ? endMs : now.getTime(),
  };
}

export function computePortfolioTotals(
  accounts: Mt5Account[],
  trades: TradeItem[],
  capitalMovements: CapitalMovement[],
  selectedAccountIds?: number[],
): PortfolioTotals {
  const scopeSet =
    selectedAccountIds && selectedAccountIds.length > 0 ? new Set(selectedAccountIds) : null;

  const scopedAccounts = scopeSet
    ? accounts.filter((a) => scopeSet.has(a.id))
    : accounts;
  const scopedIds = new Set(scopedAccounts.map((a) => a.id));

  const closedTrades = trades.filter(
    (tr) => tr.status === 'CLOSED' && scopedIds.has(tr.accountId),
  );

  let grossTradingProfit = 0;
  let grossTradingLoss = 0;
  for (const tr of closedTrades) {
    const net = tradeNetPnl(tr);
    if (net >= 0) grossTradingProfit += net;
    else grossTradingLoss += Math.abs(net);
  }
  const netTradingProfit = grossTradingProfit - grossTradingLoss;

  let totalDeposits = 0;
  let totalWithdrawals = 0;
  for (const mv of capitalMovements) {
    if (!scopedIds.has(mv.accountId)) continue;
    if (mv.type === 'DEPOSIT') totalDeposits += Number(mv.amount || 0);
    else if (mv.type === 'WITHDRAWAL') totalWithdrawals += Number(mv.amount || 0);
  }
  const netCapitalFlow = totalDeposits - totalWithdrawals;

  const totalBalance = scopedAccounts.reduce((sum, a) => sum + Number(a.balance || 0), 0);
  const totalEquity = scopedAccounts.reduce((sum, a) => sum + Number(a.equity || 0), 0);
  const floatingPnl = totalEquity - totalBalance;

  // Base capital excluding trading profit = Balance - Net Trading Profit (so deposits are NOT counted as return)
  const effectiveBaseCapital = Math.max(totalBalance - netTradingProfit, totalDeposits, 0);
  const returnPct =
    effectiveBaseCapital > 0 ? (netTradingProfit / effectiveBaseCapital) * 100 : 0;

  return {
    totalBalance,
    totalEquity,
    floatingPnl,
    netTradingProfit,
    grossTradingProfit,
    grossTradingLoss,
    returnPct,
    totalDeposits,
    totalWithdrawals,
    netCapitalFlow,
    connectedAccounts: scopedAccounts.filter((a) => a.connectionStatus === 'CONNECTED').length,
    totalAccounts: scopedAccounts.length,
    activeAccounts: scopedAccounts.filter((a) => a.isActive).length,
  };
}

export function computePeriodProfitSplit(
  trades: TradeItem[],
  selectedAccountIds?: number[],
  now = new Date(),
): PeriodProfitSplit {
  const scopeSet =
    selectedAccountIds && selectedAccountIds.length > 0 ? new Set(selectedAccountIds) : null;

  const closed = trades.filter(
    (tr) => tr.status === 'CLOSED' && (!scopeSet || scopeSet.has(tr.accountId)),
  );

  const dayStart = new Date(now);
  dayStart.setHours(0, 0, 0, 0);
  const dayMs = dayStart.getTime();
  const weekMs = now.getTime() - 7 * 86_400_000;
  const monthMs = now.getTime() - 30 * 86_400_000;

  let dailyNet = 0;
  let weeklyNet = 0;
  let monthlyNet = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let winTrades = 0;
  let lossTrades = 0;
  const byDay = new Map<string, {profit: number; trades: number}>();

  for (const tr of closed) {
    const net = tradeNetPnl(tr);
    const ts = new Date(tr.closedAt || tr.openedAt).getTime();
    if (net >= 0) {
      grossProfit += net;
      winTrades += 1;
    } else {
      grossLoss += Math.abs(net);
      lossTrades += 1;
    }
    if (ts >= dayMs) dailyNet += net;
    if (ts >= weekMs) weeklyNet += net;
    if (ts >= monthMs) monthlyNet += net;

    const dateKey = (tr.closedAt || tr.openedAt).slice(0, 10);
    const prev = byDay.get(dateKey) ?? {profit: 0, trades: 0};
    byDay.set(dateKey, {profit: prev.profit + net, trades: prev.trades + 1});
  }

  const dailyBars = Array.from(byDay.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-14)
    .map(([date, v]) => ({date, profit: Number(v.profit.toFixed(2)), trades: v.trades}));

  return {
    dailyNet,
    weeklyNet,
    monthlyNet,
    grossProfit,
    grossLoss,
    netProfit: grossProfit - grossLoss,
    winTrades,
    lossTrades,
    dailyBars,
  };
}

/**
 * Reconstructs historical per-account Balance, Equity, and Pure Trading Return % curves.
 * Strictly separates capital movements (deposits/withdrawals) from trading profits so
 * deposits increase Balance/Equity at that timestamp WITHOUT inflating Trading Return %.
 */
export function buildAccountPerformanceCurves(
  accounts: Mt5Account[],
  trades: TradeItem[],
  capitalMovements: CapitalMovement[],
  period: PerformancePeriod,
  customFrom?: string,
  customTo?: string,
  selectedAccountIds?: number[],
  now = new Date(),
): AccountPerformanceCurve[] {
  const {startMs, endMs} = resolvePeriodWindow(period, customFrom, customTo, now);
  const scopeSet =
    selectedAccountIds && selectedAccountIds.length > 0 ? new Set(selectedAccountIds) : null;
  const targetAccounts = scopeSet
    ? accounts.filter((a) => scopeSet.has(a.id))
    : accounts;

  return targetAccounts.map((acc, idx) => {
    const accClosed = trades
      .filter((tr) => tr.accountId === acc.id && tr.status === 'CLOSED')
      .map((tr) => ({
        kind: 'TRADE' as const,
        ts: new Date(tr.closedAt || tr.openedAt).getTime(),
        iso: (tr.closedAt || tr.openedAt).slice(0, 10),
        deltaBalance: tradeNetPnl(tr),
        deltaTradeProfit: tradeNetPnl(tr),
        deltaCapital: 0,
      }));

    const accMovements = capitalMovements
      .filter((mv) => mv.accountId === acc.id)
      .map((mv) => {
        const signed = mv.type === 'DEPOSIT' ? Number(mv.amount || 0) : -Number(mv.amount || 0);
        return {
          kind: mv.type,
          ts: new Date(mv.occurredAt).getTime(),
          iso: String(mv.occurredAt).slice(0, 10),
          deltaBalance: signed,
          deltaTradeProfit: 0,
          deltaCapital: signed,
        };
      });

    const allEvents = [...accClosed, ...accMovements]
      .filter((e) => Number.isFinite(e.ts))
      .sort((a, b) => a.ts - b.ts);

    const totalDeltaBalance = allEvents.reduce((s, e) => s + e.deltaBalance, 0);
    const totalCapitalFlow = allEvents.reduce((s, e) => s + e.deltaCapital, 0);

    // Infer initial balance before tracked events cleanly; clamp at 0 only if negative artifact
    const initialCapitalBeforeEvents = Math.max(0, Number(acc.balance || 0) - totalDeltaBalance);

    // Walk chronologically to compute exact running balance & pure cumulative trading return %
    let runningBalance = initialCapitalBeforeEvents;
    let runningInvestedCapital = Math.max(
      initialCapitalBeforeEvents,
      initialCapitalBeforeEvents + Math.max(0, totalCapitalFlow) > 0
        ? initialCapitalBeforeEvents
        : 0,
    );
    let runningTradeProfit = 0;

    // Step events before window to get accurate window-start baseline
    for (const ev of allEvents) {
      if (ev.ts < startMs) {
        runningBalance += ev.deltaBalance;
        runningInvestedCapital = Math.max(1, runningInvestedCapital + ev.deltaCapital);
        runningTradeProfit += ev.deltaTradeProfit;
      }
    }

    const windowStartTradeProfit = runningTradeProfit;
    const windowStartCapital = Math.max(runningBalance, runningInvestedCapital, 1);

    const inWindowEvents = allEvents.filter((ev) => ev.ts >= startMs && ev.ts <= endMs);

    // Group events by calendar date (YYYY-MM-DD) for crisp LightweightCharts timestamps
    const dailyMap = new Map<
      string,
      {balance: number; equity: number; returnPct: number}
    >();

    let periodNetProfit = 0;
    let periodDeposits = 0;
    let periodWithdrawals = 0;

    // Anchor start of window if we have events inside window
    if (inWindowEvents.length > 0) {
      const startDayIso = new Date(Math.max(startMs, inWindowEvents[0].ts - 86_400_000))
        .toISOString()
        .slice(0, 10);
      dailyMap.set(startDayIso, {
        balance: Number(runningBalance.toFixed(2)),
        equity: Number(runningBalance.toFixed(2)),
        returnPct: 0,
      });
    }

    for (const ev of inWindowEvents) {
      runningBalance += ev.deltaBalance;
      if (ev.kind === 'DEPOSIT') {
        runningInvestedCapital += ev.deltaCapital;
        periodDeposits += ev.deltaCapital;
      } else if (ev.kind === 'WITHDRAWAL') {
        runningInvestedCapital = Math.max(1, runningInvestedCapital + ev.deltaCapital);
        periodWithdrawals += Math.abs(ev.deltaCapital);
      } else {
        runningTradeProfit += ev.deltaTradeProfit;
        periodNetProfit += ev.deltaTradeProfit;
      }

      const periodProfitSoFar = runningTradeProfit - windowStartTradeProfit;
      const denom = Math.max(windowStartCapital, runningInvestedCapital, 1);
      const returnPct = (periodProfitSoFar / denom) * 100;

      dailyMap.set(ev.iso, {
        balance: Number(runningBalance.toFixed(2)),
        equity: Number(runningBalance.toFixed(2)),
        returnPct: Number(returnPct.toFixed(2)),
      });
    }

    // Append current live equity snapshot on today's date if window includes now and account has history
    const todayIso = now.toISOString().slice(0, 10);
    if (endMs >= now.getTime() - 86_400_000 && dailyMap.size > 0) {
      const floating = Number(acc.equity || 0) - Number(acc.balance || 0);
      const periodProfitWithFloat = runningTradeProfit - windowStartTradeProfit + floating;
      const denom = Math.max(windowStartCapital, runningInvestedCapital, 1);
      dailyMap.set(todayIso, {
        balance: Number(acc.balance.toFixed(2)),
        equity: Number(acc.equity.toFixed(2)),
        returnPct: Number(((periodProfitWithFloat / denom) * 100).toFixed(2)),
      });
    }

    const points = Array.from(dailyMap.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([time, vals]) => ({
        time,
        balance: vals.balance,
        equity: vals.equity,
        returnPct: vals.returnPct,
      }));

    const finalPeriodReturn = points.length > 0 ? points[points.length - 1].returnPct : 0;

    return {
      accountId: acc.id,
      accountName: acc.customName,
      color: ACCOUNT_CHART_PALETTE[idx % ACCOUNT_CHART_PALETTE.length],
      points,
      periodNetProfit: Number(periodNetProfit.toFixed(2)),
      periodReturnPct: Number(finalPeriodReturn.toFixed(2)),
      periodDeposits: Number(periodDeposits.toFixed(2)),
      periodWithdrawals: Number(periodWithdrawals.toFixed(2)),
      hasSufficientHistory: points.length >= 2,
    };
  });
}

export function computePerformanceRanking(
  accounts: Mt5Account[],
  trades: TradeItem[],
  capitalMovements: CapitalMovement[],
  riskProfiles: RiskProfile[],
  criterion: RankingCriterion,
): AccountRankRow[] {
  const rows: AccountRankRow[] = accounts.map((acc) => {
    const accClosed = trades
      .filter((tr) => tr.accountId === acc.id && tr.status === 'CLOSED')
      .sort(
        (a, b) =>
          new Date(a.closedAt || a.openedAt).getTime() -
          new Date(b.closedAt || b.openedAt).getTime(),
      );

    let wins = 0;
    let netProfit = 0;
    let ruleFollowedCount = 0;
    for (const tr of accClosed) {
      const net = tradeNetPnl(tr);
      netProfit += net;
      if (net > 0) wins += 1;
      if (tr.ruleFollowed) ruleFollowedCount += 1;
    }

    const deposits = capitalMovements
      .filter((m) => m.accountId === acc.id && m.type === 'DEPOSIT')
      .reduce((s, m) => s + Number(m.amount || 0), 0);
    const withdrawals = capitalMovements
      .filter((m) => m.accountId === acc.id && m.type === 'WITHDRAWAL')
      .reduce((s, m) => s + Number(m.amount || 0), 0);

    const baseCapital = Math.max(acc.balance - netProfit, deposits, 1);
    const returnPct = acc.balance > 0 || netProfit !== 0 ? (netProfit / baseCapital) * 100 : 0;
    const winRate = accClosed.length > 0 ? (wins / accClosed.length) * 100 : 0;

    // Compute peak-to-trough drawdown across closed trades relative to account base
    let running = baseCapital;
    let peak = baseCapital;
    let maxDdPct = acc.currentDrawdownPct || 0;
    for (const tr of accClosed) {
      running += tradeNetPnl(tr);
      if (running > peak) peak = running;
      if (peak > 0) {
        const dd = ((peak - running) / peak) * 100;
        if (dd > maxDdPct) maxDdPct = dd;
      }
    }

    const rp = riskProfiles.find((r) => r.accountId === acc.id);
    const ruleAdherence = accClosed.length > 0 ? (ruleFollowedCount / accClosed.length) * 100 : 100;
    const ddPenalty = rp && rp.maxTotalDrawdownPct > 0
      ? Math.min(40, (maxDdPct / rp.maxTotalDrawdownPct) * 25)
      : Math.min(40, maxDdPct * 2);
    const consistencyScore =
      accClosed.length > 0
        ? Math.max(0, Math.min(100, Math.round(ruleAdherence * 0.6 + winRate * 0.4 - ddPenalty * 0.3)))
        : 0;

    return {
      accountId: acc.id,
      accountName: acc.customName,
      broker: acc.broker,
      accountType: acc.accountType,
      connectionStatus: acc.connectionStatus,
      balance: acc.balance,
      equity: acc.equity,
      netProfit: Number(netProfit.toFixed(2)),
      returnPct: Number(returnPct.toFixed(2)),
      winRate: Number(winRate.toFixed(1)),
      maxDrawdownPct: Number(maxDdPct.toFixed(2)),
      consistencyScore,
      tradesCount: accClosed.length,
      deposits: Number(deposits.toFixed(2)),
      withdrawals: Number(withdrawals.toFixed(2)),
    };
  });

  rows.sort((a, b) => {
    if (criterion === 'maxDrawdownPct') {
      return a.maxDrawdownPct - b.maxDrawdownPct;
    }
    return b[criterion] - a[criterion];
  });

  return rows;
}
