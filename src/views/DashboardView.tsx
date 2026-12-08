import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Award,
  BarChart2,
  Calendar,
  ChevronRight,
  Eye,
  EyeOff,
  Lock,
  Pause,
  Play,
  ShieldAlert,
  SlidersHorizontal,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import React, {useMemo, useState} from 'react';
import {ConfirmModal} from '../components/ConfirmModal';
import {CopierSetupGuide} from '../components/CopierSetupGuide';
import {DailyPerformanceChart, ResultDistributionChart} from '../components/DashboardCharts';
import {LightweightChart} from '../components/LightweightChart';
import {
  EmptyState,
  PageHeader,
  SectionHeader,
  SegmentedTabs,
  SlideDrawer,
  StatusIndicator,
} from '../components/ui/WorkspacePrimitives';
import {Lang, ThemeMode, translations} from '../i18n/translations';
import {apiFetch} from '../lib/api';
import {
  buildAccountPerformanceCurves,
  computePerformanceRanking,
  computePeriodProfitSplit,
  computePortfolioTotals,
  PerformanceMetricMode,
  PerformancePeriod,
  RankingCriterion,
  tradeNetPnl,
} from '../lib/portfolioMath';
import {computeDeterministicAnalytics} from '../services/analyticsEngine';
import {
  AnalyticsSummary,
  CapitalMovement,
  CopierGlobalState,
  CopierRoute,
  DashboardKpiId,
  DashboardPreferences,
  DashboardWidgetId,
  DashboardWidgetSize,
  ExecutionLease,
  Mt5Account,
  NavSection,
  NotificationItem,
  RiskProfile,
  SymbolMapping,
  TradeItem,
} from '../types/trading';

interface DashboardViewProps {
  lang: Lang;
  theme: ThemeMode;
  accounts: Mt5Account[];
  capitalMovements?: CapitalMovement[];
  riskProfiles?: RiskProfile[];
  trades: TradeItem[];
  routes: CopierRoute[];
  symbolMappings: SymbolMapping[];
  analytics: AnalyticsSummary | null;
  copierGlobal: CopierGlobalState;
  leases: ExecutionLease[];
  notifications: NotificationItem[];
  dashboardPreferences: DashboardPreferences;
  lastLiveSyncAt: string | null;
  onCopierAction: (action: 'PAUSE' | 'RESUME' | 'EMERGENCY_STOP') => Promise<void>;
  onNavigate: (section: NavSection, accountId?: number) => void;
  onPreferencesChange: (prefs: DashboardPreferences) => void;
}

const ALL_WIDGETS: DashboardWidgetId[] = [
  'total_portfolio',
  'account_performance',
  'profit_loss',
  'account_overview',
  'risk_monitor',
  'trading_activity',
  'performance_ranking',
  'setup_guide',
];

const ALL_KPIS: DashboardKpiId[] = [
  'balance',
  'equity',
  'daily_pnl',
  'terminals',
  'win_rate',
  'profit_factor',
];

const DEFAULT_WIDGET_SIZES: Record<DashboardWidgetId, DashboardWidgetSize> = {
  total_portfolio: 'wide',
  account_performance: 'standard',
  profit_loss: 'compact',
  account_overview: 'wide',
  risk_monitor: 'standard',
  trading_activity: 'standard',
  performance_ranking: 'wide',
  setup_guide: 'wide',
};

function sizeToSpanClass(widgetId: DashboardWidgetId, size?: DashboardWidgetSize): string {
  const effective = size ?? DEFAULT_WIDGET_SIZES[widgetId] ?? 'standard';
  if (effective === 'wide') return 'lg:col-span-12';
  if (effective === 'compact') return 'lg:col-span-4';
  // For account_performance standard is 8 cols so it pairs naturally with 4-col profit_loss
  if (widgetId === 'account_performance' && effective === 'standard') return 'lg:col-span-8';
  return 'lg:col-span-6';
}

const fmtUsd = (val: number, signed = false) => {
  const abs = Math.abs(val).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (signed) return `${val >= 0 ? '+' : '-'}$${abs}`;
  return `${val < 0 ? '-' : ''}$${abs}`;
};

export const DashboardView: React.FC<DashboardViewProps> = ({
  lang,
  theme,
  accounts,
  capitalMovements = [],
  riskProfiles = [],
  trades,
  routes,
  symbolMappings,
  analytics,
  copierGlobal,
  leases,
  notifications,
  dashboardPreferences,
  lastLiveSyncAt,
  onCopierAction,
  onNavigate,
  onPreferencesChange,
}) => {
  const t = translations[lang].dashboard;
  const dt = translations[lang].dynamicDash;
  const tc = translations[lang].common;

  const [customizing, setCustomizing] = useState(false);
  const [confirmStopOpen, setConfirmStopOpen] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  // Account Performance Widget State
  const [perfMetric, setPerfMetric] = useState<PerformanceMetricMode>('BALANCE');
  const [perfPeriod, setPerfPeriod] = useState<PerformancePeriod>('30D');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');

  // Trading Activity Filter State
  const [activityTab, setActivityTab] = useState<'LATEST' | 'OPEN' | 'CLOSED' | 'COPIED'>('LATEST');

  // Performance Ranking Criterion State
  const [rankCriterion, setRankCriterion] = useState<RankingCriterion>('netProfit');

  const prefs = useMemo<DashboardPreferences>(() => {
    const rawOrder = Array.isArray(dashboardPreferences?.widgetOrder)
      ? dashboardPreferences.widgetOrder
      : ALL_WIDGETS;
    const validOrder = rawOrder.filter((id): id is DashboardWidgetId =>
      ALL_WIDGETS.includes(id),
    );
    const normalized = [
      ...validOrder,
      ...ALL_WIDGETS.filter((id) => !validOrder.includes(id)),
    ];
    const validHidden = (dashboardPreferences?.hiddenWidgets ?? []).filter(
      (id): id is DashboardWidgetId => ALL_WIDGETS.includes(id),
    );
    const validSelected = (dashboardPreferences?.selectedAccountIds ?? []).filter((id) =>
      accounts.some((a) => a.id === id),
    );
    return {
      widgetOrder: normalized,
      hiddenWidgets: validHidden,
      hiddenKpis: dashboardPreferences?.hiddenKpis ?? [],
      viewPreset: dashboardPreferences?.viewPreset ?? 'OVERVIEW',
      widgetSizes: dashboardPreferences?.widgetSizes ?? {},
      selectedAccountIds: validSelected,
    };
  }, [dashboardPreferences, accounts]);

  const persistPrefs = async (next: DashboardPreferences) => {
    onPreferencesChange(next);
    try {
      await apiFetch('/api/preferences/dashboard', {
        method: 'PUT',
        body: JSON.stringify(next),
      });
    } catch {
      // optimistic UI fallback
    }
  };

  const applyPreset = (preset: 'OVERVIEW' | 'EXECUTION' | 'PERFORMANCE') => {
    if (preset === 'EXECUTION') {
      persistPrefs({
        ...prefs,
        viewPreset: 'EXECUTION',
        hiddenWidgets: ['performance_ranking', 'setup_guide'],
        widgetOrder: [
          'total_portfolio',
          'trading_activity',
          'risk_monitor',
          'account_overview',
          'account_performance',
          'profit_loss',
          'performance_ranking',
          'setup_guide',
        ],
      });
    } else if (preset === 'PERFORMANCE') {
      persistPrefs({
        ...prefs,
        viewPreset: 'PERFORMANCE',
        hiddenWidgets: ['setup_guide'],
        widgetOrder: [
          'total_portfolio',
          'account_performance',
          'profit_loss',
          'performance_ranking',
          'risk_monitor',
          'account_overview',
          'trading_activity',
          'setup_guide',
        ],
      });
    } else {
      persistPrefs({
        ...prefs,
        viewPreset: 'OVERVIEW',
        hiddenWidgets: [],
        widgetOrder: ALL_WIDGETS,
        widgetSizes: {},
      });
    }
  };

  const toggleWidget = (id: DashboardWidgetId) => {
    const exists = prefs.hiddenWidgets.includes(id);
    const hiddenWidgets = exists
      ? prefs.hiddenWidgets.filter((w) => w !== id)
      : [...prefs.hiddenWidgets, id];
    persistPrefs({...prefs, hiddenWidgets});
  };

  const setWidgetSize = (id: DashboardWidgetId, size: DashboardWidgetSize) => {
    persistPrefs({
      ...prefs,
      widgetSizes: {...(prefs.widgetSizes ?? {}), [id]: size},
    });
  };

  const moveWidget = (id: DashboardWidgetId, dir: -1 | 1) => {
    const idx = prefs.widgetOrder.indexOf(id);
    const nextIdx = idx + dir;
    if (idx < 0 || nextIdx < 0 || nextIdx >= prefs.widgetOrder.length) return;
    const copy = [...prefs.widgetOrder];
    const [removed] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, removed);
    persistPrefs({...prefs, widgetOrder: copy});
  };

  const toggleKpi = (kpi: DashboardKpiId) => {
    const exists = prefs.hiddenKpis.includes(kpi);
    const hiddenKpis = exists
      ? prefs.hiddenKpis.filter((k) => k !== kpi)
      : [...prefs.hiddenKpis, kpi];
    persistPrefs({...prefs, hiddenKpis});
  };

  const toggleSelectedAccount = (accountId: number) => {
    const current = prefs.selectedAccountIds ?? [];
    if (current.length === 0) {
      // Currently viewing All -> isolate clicked account
      persistPrefs({...prefs, selectedAccountIds: [accountId]});
      return;
    }
    const exists = current.includes(accountId);
    const next = exists ? current.filter((id) => id !== accountId) : [...current, accountId];
    persistPrefs({...prefs, selectedAccountIds: next});
  };

  const selectAllAccounts = () => {
    persistPrefs({...prefs, selectedAccountIds: []});
  };

  const selectedIds = prefs.selectedAccountIds ?? [];
  const scopedAccounts = useMemo(() => {
    if (selectedIds.length === 0) return accounts;
    const set = new Set(selectedIds);
    return accounts.filter((a) => set.has(a.id));
  }, [accounts, selectedIds]);

  const scopedIdsSet = useMemo(() => new Set(scopedAccounts.map((a) => a.id)), [scopedAccounts]);

  const scopedTrades = useMemo(() => {
    if (selectedIds.length === 0) return trades;
    return trades.filter((tr) => scopedIdsSet.has(tr.accountId));
  }, [trades, selectedIds.length, scopedIdsSet]);

  const portfolio = useMemo(
    () => computePortfolioTotals(accounts, trades, capitalMovements, selectedIds),
    [accounts, trades, capitalMovements, selectedIds],
  );

  const profitSplit = useMemo(
    () => computePeriodProfitSplit(trades, selectedIds),
    [trades, selectedIds],
  );

  const perfCurves = useMemo(
    () =>
      buildAccountPerformanceCurves(
        accounts,
        trades,
        capitalMovements,
        perfPeriod,
        customFrom,
        customTo,
        selectedIds,
      ),
    [accounts, trades, capitalMovements, perfPeriod, customFrom, customTo, selectedIds],
  );

  const chartSeries = useMemo(() => {
    return perfCurves
      .filter((c) => c.points.length > 0)
      .map((c) => ({
        name: c.accountName,
        color: c.color,
        data: c.points.map((pt) => ({
          time: pt.time,
          value:
            perfMetric === 'EQUITY'
              ? pt.equity
              : perfMetric === 'RETURN_PCT'
                ? pt.returnPct
                : pt.balance,
        })),
      }));
  }, [perfCurves, perfMetric]);

  const curveSummaryTotals = useMemo(() => {
    return perfCurves.reduce(
      (acc, c) => ({
        tradingProfit: acc.tradingProfit + c.periodNetProfit,
        deposits: acc.deposits + c.periodDeposits,
        withdrawals: acc.withdrawals + c.periodWithdrawals,
        hasAnyCurve: acc.hasAnyCurve || c.hasSufficientHistory,
      }),
      {tradingProfit: 0, deposits: 0, withdrawals: 0, hasAnyCurve: false},
    );
  }, [perfCurves]);

  const scopedAnalytics = useMemo(() => {
    if (selectedIds.length === 0 && analytics) return analytics;
    return computeDeterministicAnalytics(
      scopedTrades.map((tr) => ({
        ...tr,
        openedAt: new Date(tr.openedAt),
        closedAt: tr.closedAt ? new Date(tr.closedAt) : null,
      })),
    );
  }, [selectedIds.length, analytics, scopedTrades]);

  const rankingRows = useMemo(
    () =>
      computePerformanceRanking(
        scopedAccounts,
        trades,
        capitalMovements,
        riskProfiles,
        rankCriterion,
      ),
    [scopedAccounts, trades, capitalMovements, riskProfiles, rankCriterion],
  );

  const riskSummary = useMemo(() => {
    const profilesByAccount = new Map(riskProfiles.map((r) => [r.accountId, r]));
    const rows = scopedAccounts.map((acc) => {
      const rp = profilesByAccount.get(acc.id);
      const dailyLossPct =
        acc.dailyPnl < 0 && acc.balance > 0 ? (Math.abs(acc.dailyPnl) / acc.balance) * 100 : 0;
      const openCount = trades.filter((tr) => tr.accountId === acc.id && tr.status === 'OPEN').length;
      const openRiskUsed = openCount * (rp?.riskPercent ?? 0);
      const dailyLimit = rp?.maxDailyLossPct ?? 5;
      const maxDdLimit = rp?.maxTotalDrawdownPct ?? 10;
      return {
        acc,
        rp,
        dailyLossPct,
        dailyLimit,
        dailyRatio: dailyLimit > 0 ? Math.min(100, (dailyLossPct / dailyLimit) * 100) : 0,
        ddPct: acc.currentDrawdownPct,
        maxDdLimit,
        ddRatio: maxDdLimit > 0 ? Math.min(100, (acc.currentDrawdownPct / maxDdLimit) * 100) : 0,
        openRiskUsed,
        maxOpenRisk: rp?.maxOpenRiskPct ?? 3,
      };
    });

    const maxCurrentDd = rows.reduce((m, r) => Math.max(m, r.ddPct), 0);
    const worstMaxDd = rankingRows.reduce((m, r) => Math.max(m, r.maxDrawdownPct), maxCurrentDd);
    const totalOpenRiskUsed = rows.reduce((s, r) => s + r.openRiskUsed, 0);
    const lockedCount = rows.filter((r) => r.rp?.isLocked).length;
    const riskAlerts = notifications
      .filter((n) => n.severity !== 'INFO' || n.category.includes('RISK'))
      .slice(0, 4);

    return {rows, maxCurrentDd, worstMaxDd, totalOpenRiskUsed, lockedCount, riskAlerts};
  }, [scopedAccounts, riskProfiles, trades, rankingRows, notifications]);

  const activityRows = useMemo(() => {
    const sorted = [...scopedTrades].sort(
      (a, b) => new Date(b.openedAt).getTime() - new Date(a.openedAt).getTime(),
    );
    if (activityTab === 'OPEN') return sorted.filter((tr) => tr.status === 'OPEN').slice(0, 10);
    if (activityTab === 'CLOSED') return sorted.filter((tr) => tr.status === 'CLOSED').slice(0, 10);
    if (activityTab === 'COPIED')
      return sorted.filter((tr) => tr.copyStatus === 'COPIED').slice(0, 10);
    return sorted.slice(0, 10);
  }, [scopedTrades, activityTab]);

  const accountNameById = useMemo(
    () => new Map(accounts.map((a) => [a.id, a.customName])),
    [accounts],
  );

  const visibleWidgets = prefs.widgetOrder.filter((id) => !prefs.hiddenWidgets.includes(id));

  const copierStatusTone = copierGlobal.emergencyStopped
    ? 'negative'
    : copierGlobal.isPaused
      ? 'warning'
      : 'positive';
  const copierStatusLabel = copierGlobal.emergencyStopped
    ? t.emergency
    : copierGlobal.isPaused
      ? t.paused
      : t.active;

  const renderWidget = (widgetId: DashboardWidgetId) => {
    switch (widgetId) {
      case 'total_portfolio': {
        const visibleKpis = ALL_KPIS.filter((k) => !prefs.hiddenKpis.includes(k));
        return (
          <section className="tcc-panel rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/75 pb-3.5 dark:border-white/[0.07]">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-[#2563EB] via-[#4F46E5] to-[#7C3AED] text-white shadow-xs">
                  <Wallet className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                    {dt.widgets.total_portfolio}
                  </h2>
                  <p className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                    {selectedIds.length === 0
                      ? lang === 'es'
                        ? `Consolidado de ${portfolio.totalAccounts} cuentas MT5`
                        : `Consolidated across ${portfolio.totalAccounts} MT5 accounts`
                      : lang === 'es'
                        ? `Filtro activo: ${scopedAccounts.length} cuenta(s)`
                        : `Filtered: ${scopedAccounts.length} account(s)`}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 text-xs">
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                    {lang === 'es' ? 'Depósitos / Retiros' : 'Deposits / Withdrawals'}
                  </span>
                  <div className="font-mono text-xs font-semibold text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                    +{fmtUsd(portfolio.totalDeposits)} / -{fmtUsd(portfolio.totalWithdrawals)}
                  </div>
                </div>
                <div className="border-l border-slate-200/80 pl-4 dark:border-white/[0.08]">
                  <span className="text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                    {lang === 'es' ? 'Variación trading' : 'Trading return'}
                  </span>
                  <div
                    className={`font-mono text-xs font-semibold tabular-nums ${
                      portfolio.returnPct >= 0
                        ? 'text-[#059669] dark:text-[#34D399]'
                        : 'text-[#DC2626] dark:text-[#F87171]'
                    }`}
                  >
                    {portfolio.returnPct >= 0 ? '+' : ''}
                    {portfolio.returnPct.toFixed(2)}%
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
              {visibleKpis.includes('balance') && (
                <div className="tcc-glass-elevated rounded-xl p-3.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                    {lang === 'es' ? 'Balance Total' : 'Total Balance'}
                  </div>
                  <div className="mt-1.5 font-mono text-lg font-bold tracking-tight text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                    {fmtUsd(portfolio.totalBalance)}
                  </div>
                  <div className="mt-1 font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                    {portfolio.activeAccounts} {lang === 'es' ? 'activas' : 'active'}
                  </div>
                </div>
              )}

              {visibleKpis.includes('equity') && (
                <div className="tcc-glass-elevated rounded-xl p-3.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                    {lang === 'es' ? 'Equidad Total' : 'Total Equity'}
                  </div>
                  <div className="mt-1.5 font-mono text-lg font-bold tracking-tight text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                    {fmtUsd(portfolio.totalEquity)}
                  </div>
                  <div
                    className={`mt-1 font-mono text-[11px] font-medium tabular-nums ${
                      portfolio.floatingPnl >= 0
                        ? 'text-[#059669] dark:text-[#34D399]'
                        : 'text-[#DC2626] dark:text-[#F87171]'
                    }`}
                  >
                    {fmtUsd(portfolio.floatingPnl, true)} {lang === 'es' ? 'flotante' : 'float'}
                  </div>
                </div>
              )}

              {visibleKpis.includes('daily_pnl') && (
                <div className="tcc-glass-elevated rounded-xl p-3.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                    {lang === 'es' ? 'Beneficio neto' : 'Net Profit'}
                  </div>
                  <div
                    className={`mt-1.5 font-mono text-lg font-bold tracking-tight tabular-nums ${
                      portfolio.netTradingProfit >= 0
                        ? 'text-[#059669] dark:text-[#34D399]'
                        : 'text-[#DC2626] dark:text-[#F87171]'
                    }`}
                  >
                    {fmtUsd(portfolio.netTradingProfit, true)}
                  </div>
                  <div className="mt-1 font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                    {lang === 'es' ? 'Pérdida' : 'Loss'}: -{fmtUsd(portfolio.grossTradingLoss)}
                  </div>
                </div>
              )}

              {visibleKpis.includes('terminals') && (
                <div className="tcc-glass-elevated rounded-xl p-3.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                    {lang === 'es' ? 'Cuentas conectadas' : 'Connected MT5'}
                  </div>
                  <div className="mt-1.5 font-mono text-lg font-bold tracking-tight text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                    {portfolio.connectedAccounts}
                    <span className="text-sm font-normal text-[#64748B] dark:text-[#9CA3AF]">
                      /{portfolio.totalAccounts}
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-[#4F46E5] dark:text-[#A5B4FC]">
                    {leases.filter((l) => l.activeEnv === 'VPS').length} VPS ·{' '}
                    {leases.filter((l) => l.activeEnv === 'PC').length} PC
                  </div>
                </div>
              )}

              {visibleKpis.includes('win_rate') && (
                <div className="tcc-glass-elevated rounded-xl p-3.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                    {dt.winRateKpi}
                  </div>
                  <div className="mt-1.5 font-mono text-lg font-bold tracking-tight text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                    {scopedAnalytics.winRate.toFixed(1)}%
                  </div>
                  <div className="mt-1 font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                    {scopedAnalytics.winningTrades}W / {scopedAnalytics.losingTrades}L
                  </div>
                </div>
              )}

              {visibleKpis.includes('profit_factor') && (
                <div className="tcc-glass-elevated rounded-xl p-3.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                    {dt.profitFactorKpi}
                  </div>
                  <div className="mt-1.5 font-mono text-lg font-bold tracking-tight text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                    {scopedAnalytics.profitFactor >= 99
                      ? '∞'
                      : scopedAnalytics.profitFactor.toFixed(2)}
                  </div>
                  <div className="mt-1 font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                    R:R {scopedAnalytics.riskRewardRatio.toFixed(2)}
                  </div>
                </div>
              )}
            </div>
          </section>
        );
      }

      case 'account_performance': {
        const periodButtons: Array<{id: PerformancePeriod; label: string}> = [
          {id: 'TODAY', label: lang === 'es' ? 'Hoy' : 'Today'},
          {id: '7D', label: '7D'},
          {id: '30D', label: '30D'},
          {id: '90D', label: '90D'},
          {id: 'YTD', label: 'YTD'},
          {id: 'CUSTOM', label: lang === 'es' ? 'Rango' : 'Custom'},
        ];
        return (
          <section className="tcc-panel rounded-2xl p-5 flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200/75 pb-3 dark:border-white/[0.07]">
                <div>
                  <h2 className="text-sm font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                    {dt.widgets.account_performance}
                  </h2>
                  <p className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                    {lang === 'es'
                      ? 'Evolución histórica real por cuenta · Depósitos aislados del rendimiento'
                      : 'Real per-account historical curve · Deposits isolated from trading return'}
                  </p>
                </div>

                <SegmentedTabs
                  value={perfMetric}
                  onChange={setPerfMetric}
                  options={[
                    {value: 'BALANCE', label: 'Balance'},
                    {value: 'EQUITY', label: lang === 'es' ? 'Equidad' : 'Equity'},
                    {value: 'RETURN_PCT', label: lang === 'es' ? '% Retorno' : 'Return %'},
                  ]}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-200/90 bg-slate-100/80 p-0.5 dark:border-white/[0.08] dark:bg-[#090B12]/70">
                  {periodButtons.map((pb) => {
                    const active = perfPeriod === pb.id;
                    return (
                      <button
                        key={pb.id}
                        type="button"
                        onClick={() => setPerfPeriod(pb.id)}
                        className={`rounded-lg px-2.5 py-1 text-[11px] font-medium whitespace-nowrap transition-all ${
                          active
                            ? 'bg-gradient-to-r from-[#2563EB] to-[#4F46E5] text-white shadow-xs'
                            : 'text-[#64748B] hover:text-[#0F172A] dark:text-[#9CA3AF] dark:hover:text-[#E5E7EB]'
                        }`}
                      >
                        {pb.label}
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={selectAllAccounts}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-medium whitespace-nowrap border transition-colors ${
                      selectedIds.length === 0
                        ? 'border-[#4F46E5] bg-[#4F46E5]/15 text-[#4F46E5] dark:text-[#A5B4FC]'
                        : 'border-slate-200/80 text-[#64748B] hover:text-[#0F172A] dark:border-white/[0.08] dark:text-[#9CA3AF]'
                    }`}
                  >
                    {dt.filterAll}
                  </button>
                  {accounts.map((acc) => {
                    const isSelected = selectedIds.includes(acc.id);
                    return (
                      <button
                        key={acc.id}
                        type="button"
                        onClick={() => toggleSelectedAccount(acc.id)}
                        className={`rounded-lg px-2.5 py-1 text-[11px] font-medium whitespace-nowrap border transition-colors ${
                          isSelected
                            ? 'border-[#4F46E5] bg-[#4F46E5]/15 text-[#4F46E5] dark:text-[#A5B4FC]'
                            : 'border-slate-200/80 text-[#64748B] hover:text-[#0F172A] dark:border-white/[0.08] dark:text-[#9CA3AF]'
                        }`}
                      >
                        {acc.customName}
                      </button>
                    );
                  })}
                </div>
              </div>

              {perfPeriod === 'CUSTOM' && (
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200/80 bg-slate-50/70 p-2.5 dark:border-white/[0.07] dark:bg-[#090B12]/60">
                  <Calendar className="h-3.5 w-3.5 text-[#4F46E5] dark:text-[#A5B4FC]" />
                  <input
                    type="date"
                    value={customFrom}
                    onChange={(e) => setCustomFrom(e.target.value)}
                    aria-label={lang === 'es' ? 'Fecha inicial' : 'From date'}
                    className="tcc-input !w-auto"
                  />
                  <span className="text-xs text-[#64748B] dark:text-[#9CA3AF]">→</span>
                  <input
                    type="date"
                    value={customTo}
                    onChange={(e) => setCustomTo(e.target.value)}
                    aria-label={lang === 'es' ? 'Fecha final' : 'To date'}
                    className="tcc-input !w-auto"
                  />
                </div>
              )}

              <LightweightChart
                series={chartSeries}
                height={275}
                theme={theme}
                seriesType={chartSeries.length > 1 ? 'line' : 'area'}
                valueSuffix={perfMetric === 'RETURN_PCT' ? '%' : '$'}
                emptyTitle={
                  lang === 'es'
                    ? 'Historial insuficiente para este período'
                    : 'Insufficient historical data for this period'
                }
                emptySubtitle={
                  lang === 'es'
                    ? 'No se generan puntos ficticios. Conecta tus terminales MT5 o amplía el rango de fechas para ver la evolución real.'
                    : 'No synthetic points are fabricated. Connect your MT5 terminals or widen the date range to inspect real history.'
                }
              />
            </div>

            {/* Honest Capital Flow vs Trading Profit Strip */}
            <div className="grid grid-cols-3 gap-2 rounded-xl border border-slate-200/75 bg-slate-50/70 px-3.5 py-2.5 text-xs dark:border-white/[0.07] dark:bg-[#090B12]/60">
              <div>
                <div className="text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                  {lang === 'es' ? 'PnL Trading (período)' : 'Trading P&L (period)'}
                </div>
                <div
                  className={`mt-0.5 font-mono text-xs font-semibold tabular-nums ${
                    curveSummaryTotals.tradingProfit >= 0
                      ? 'text-[#059669] dark:text-[#34D399]'
                      : 'text-[#DC2626] dark:text-[#F87171]'
                  }`}
                >
                  {fmtUsd(curveSummaryTotals.tradingProfit, true)}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                  {lang === 'es' ? 'Depósitos (no es ganancia)' : 'Deposits (non-profit)'}
                </div>
                <div className="mt-0.5 font-mono text-xs font-semibold text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                  +{fmtUsd(curveSummaryTotals.deposits)}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                  {lang === 'es' ? 'Retiros' : 'Withdrawals'}
                </div>
                <div className="mt-0.5 font-mono text-xs font-semibold text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                  -{fmtUsd(curveSummaryTotals.withdrawals)}
                </div>
              </div>
            </div>
          </section>
        );
      }

      case 'profit_loss': {
        return (
          <section className="tcc-panel rounded-2xl p-5 flex flex-col justify-between gap-4">
            <SectionHeader
              icon={<BarChart2 className="h-4 w-4" />}
              title={dt.widgets.profit_loss}
              subtitle={
                lang === 'es'
                  ? 'Desglose diario, semanal, mensual y bruto vs neto'
                  : 'Daily, weekly, monthly & gross vs net split'
              }
            />

            <div className="grid grid-cols-3 gap-2">
              {[
                {label: lang === 'es' ? 'Hoy' : 'Daily', value: profitSplit.dailyNet},
                {label: lang === 'es' ? '7 Días' : 'Weekly', value: profitSplit.weeklyNet},
                {label: lang === 'es' ? '30 Días' : 'Monthly', value: profitSplit.monthlyNet},
              ].map((item) => (
                <div key={item.label} className="tcc-glass-elevated rounded-xl p-2.5">
                  <div className="text-[10px] font-medium uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                    {item.label}
                  </div>
                  <div
                    className={`mt-1 font-mono text-xs font-semibold tabular-nums ${
                      item.value >= 0
                        ? 'text-[#059669] dark:text-[#34D399]'
                        : 'text-[#DC2626] dark:text-[#F87171]'
                    }`}
                  >
                    {fmtUsd(item.value, true)}
                  </div>
                </div>
              ))}
            </div>

            <div className="space-y-2 rounded-xl border border-slate-200/75 bg-slate-50/70 p-3 text-xs dark:border-white/[0.07] dark:bg-[#090B12]/60">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-[#64748B] dark:text-[#9CA3AF]">
                  <TrendingUp className="h-3.5 w-3.5 text-[#34D399]" />
                  {lang === 'es' ? 'Ganancia bruta' : 'Gross Profit'}
                </span>
                <span className="font-mono font-semibold text-[#059669] dark:text-[#34D399] tabular-nums">
                  +{fmtUsd(profitSplit.grossProfit)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-[#64748B] dark:text-[#9CA3AF]">
                  <TrendingDown className="h-3.5 w-3.5 text-[#F87171]" />
                  {lang === 'es' ? 'Pérdida bruta' : 'Gross Loss'}
                </span>
                <span className="font-mono font-semibold text-[#DC2626] dark:text-[#F87171] tabular-nums">
                  -{fmtUsd(profitSplit.grossLoss)}
                </span>
              </div>
              <div className="flex items-center justify-between border-t border-slate-200/75 pt-2 dark:border-white/[0.07]">
                <span className="font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                  {lang === 'es' ? 'Resultado neto' : 'Net Profit'}
                </span>
                <span
                  className={`font-mono font-bold tabular-nums ${
                    profitSplit.netProfit >= 0
                      ? 'text-[#059669] dark:text-[#34D399]'
                      : 'text-[#DC2626] dark:text-[#F87171]'
                  }`}
                >
                  {fmtUsd(profitSplit.netProfit, true)}
                </span>
              </div>
            </div>

            <DailyPerformanceChart trades={scopedTrades} lang={lang} />
            <ResultDistributionChart
              winningTrades={scopedAnalytics.winningTrades}
              losingTrades={scopedAnalytics.losingTrades}
              grossProfit={scopedAnalytics.grossProfit}
              grossLoss={scopedAnalytics.grossLoss}
              averageWin={scopedAnalytics.averageWin}
              averageLoss={scopedAnalytics.averageLoss}
              lang={lang}
            />
          </section>
        );
      }

      case 'account_overview': {
        return (
          <section className="tcc-panel rounded-2xl p-5">
            <SectionHeader
              title={dt.widgets.account_overview}
              subtitle={
                lang === 'es'
                  ? 'Tarjetas compactas por cuenta MT5 · Haz clic para enfocar o inspeccionar'
                  : 'Compact MT5 account cards · Click to focus or inspect'
              }
              right={
                <button
                  type="button"
                  onClick={() => onNavigate('accounts')}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#4F46E5] hover:underline dark:text-[#A5B4FC]"
                >
                  {t.manageAccounts}
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              }
            />

            {accounts.length === 0 ? (
              <EmptyState
                icon={<Wallet className="h-5 w-5" />}
                title={t.noAccountsTitle}
                description={t.noAccountsDesc}
                action={
                  <button
                    type="button"
                    onClick={() => onNavigate('accounts')}
                    className="tcc-btn-gradient rounded-lg px-4 py-2 text-xs"
                  >
                    {t.addFirstAccount}
                  </button>
                }
              />
            ) : (
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {accounts.map((acc) => {
                  const rowRank = rankingRows.find((r) => r.accountId === acc.id);
                  const accReturnPct = rowRank?.returnPct ?? 0;
                  const accNetProfit = rowRank?.netProfit ?? acc.cumulativePnl;
                  const isFocused = selectedIds.includes(acc.id);
                  return (
                    <div
                      key={acc.id}
                      onClick={() => toggleSelectedAccount(acc.id)}
                      className={`cursor-pointer rounded-xl border p-4 transition-all ${
                        isFocused
                          ? 'border-[#4F46E5] bg-[#4F46E5]/8 dark:border-[#A5B4FC]/50 dark:bg-[#202A40]/85'
                          : 'border-slate-200/80 bg-slate-50/70 hover:border-[#4F46E5]/35 dark:border-white/[0.07] dark:bg-[#090B12]/65 dark:hover:border-white/[0.15]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-xs font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                              {acc.customName}
                            </span>
                            <span className="rounded-md bg-slate-200/70 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#64748B] dark:bg-[#202A40] dark:text-[#A5B4FC]">
                              {acc.accountType}
                            </span>
                          </div>
                          <div className="mt-0.5 truncate text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                            {acc.broker} · #{acc.accountNumber}
                          </div>
                        </div>
                        <StatusIndicator
                          tone={acc.connectionStatus === 'CONNECTED' ? 'positive' : 'neutral'}
                          label={
                            acc.connectionStatus === 'CONNECTED' ? t.connected : t.disconnected
                          }
                        />
                      </div>

                      <div className="mt-3.5 grid grid-cols-2 gap-2.5 border-t border-slate-200/70 pt-3 dark:border-white/[0.07]">
                        <div>
                          <div className="text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                            Balance
                          </div>
                          <div className="font-mono text-sm font-semibold text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                            {fmtUsd(acc.balance)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                            {lang === 'es' ? 'Equidad' : 'Equity'}
                          </div>
                          <div className="font-mono text-sm font-semibold text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                            {fmtUsd(acc.equity)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                            P/L Neto · %
                          </div>
                          <div
                            className={`font-mono text-xs font-semibold tabular-nums ${
                              accNetProfit >= 0
                                ? 'text-[#059669] dark:text-[#34D399]'
                                : 'text-[#DC2626] dark:text-[#F87171]'
                            }`}
                          >
                            {fmtUsd(accNetProfit, true)} ({accReturnPct >= 0 ? '+' : ''}
                            {accReturnPct.toFixed(1)}%)
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                            Drawdown
                          </div>
                          <div className="flex items-center justify-between">
                            <span
                              className={`font-mono text-xs font-semibold tabular-nums ${
                                acc.currentDrawdownPct >= 5
                                  ? 'text-[#DC2626] dark:text-[#F87171]'
                                  : 'text-[#0F172A] dark:text-[#E5E7EB]'
                              }`}
                            >
                              {acc.currentDrawdownPct.toFixed(2)}%
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onNavigate('risk', acc.id);
                              }}
                              className="inline-flex items-center gap-0.5 text-[11px] font-medium text-[#4F46E5] hover:underline dark:text-[#A5B4FC]"
                            >
                              {t.colRisk}
                              <ArrowUpRight className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        );
      }

      case 'risk_monitor': {
        return (
          <section className="tcc-panel rounded-2xl p-5 flex flex-col justify-between gap-4">
            <SectionHeader
              icon={<ShieldAlert className="h-4 w-4" />}
              title={dt.widgets.risk_monitor}
              subtitle={
                lang === 'es'
                  ? 'Drawdown, límites diarios, exposición abierta y bloqueos activos'
                  : 'Drawdown, daily limits, open exposure & active locks'
              }
              right={
                <button
                  type="button"
                  onClick={() => onNavigate('risk')}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#4F46E5] hover:underline dark:text-[#A5B4FC]"
                >
                  {t.configure}
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              }
            />

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="tcc-glass-elevated rounded-xl p-3">
                <div className="text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                  {lang === 'es' ? 'DD Actual' : 'Current DD'}
                </div>
                <div className="mt-1 font-mono text-sm font-bold text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                  {riskSummary.maxCurrentDd.toFixed(2)}%
                </div>
              </div>
              <div className="tcc-glass-elevated rounded-xl p-3">
                <div className="text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                  {lang === 'es' ? 'DD Máx.' : 'Max DD'}
                </div>
                <div className="mt-1 font-mono text-sm font-bold text-[#FBBF24] tabular-nums">
                  {riskSummary.worstMaxDd.toFixed(2)}%
                </div>
              </div>
              <div className="tcc-glass-elevated rounded-xl p-3">
                <div className="text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                  {lang === 'es' ? 'Riesgo Abierto' : 'Open Risk'}
                </div>
                <div className="mt-1 font-mono text-sm font-bold text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                  {riskSummary.totalOpenRiskUsed.toFixed(2)}%
                </div>
              </div>
              <div className="tcc-glass-elevated rounded-xl p-3">
                <div className="text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                  {lang === 'es' ? 'Bloqueos' : 'Locked'}
                </div>
                <div
                  className={`mt-1 font-mono text-sm font-bold tabular-nums ${
                    riskSummary.lockedCount > 0
                      ? 'text-[#DC2626] dark:text-[#F87171]'
                      : 'text-[#059669] dark:text-[#34D399]'
                  }`}
                >
                  {riskSummary.lockedCount}
                </div>
              </div>
            </div>

            {riskSummary.rows.length > 0 && (
              <div className="space-y-2.5">
                {riskSummary.rows.slice(0, 4).map((r) => (
                  <div
                    key={r.acc.id}
                    className="rounded-xl border border-slate-200/75 bg-slate-50/70 p-3 dark:border-white/[0.07] dark:bg-[#090B12]/60"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                        {r.acc.customName}
                      </span>
                      <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
                        {r.rp?.isLocked && (
                          <span className="inline-flex items-center gap-1 text-[#DC2626] dark:text-[#F87171]">
                            <Lock className="h-3 w-3" /> {lang === 'es' ? 'Bloqueada' : 'Locked'}
                          </span>
                        )}
                        <span className="text-[#64748B] dark:text-[#9CA3AF]">
                          {lang === 'es' ? 'Día' : 'Day'}: {r.dailyLossPct.toFixed(2)}% /{' '}
                          {r.dailyLimit.toFixed(1)}% · DD: {r.ddPct.toFixed(2)}% /{' '}
                          {r.maxDdLimit.toFixed(1)}%
                        </span>
                      </div>
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <div className="h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-[#202A40]">
                        <div
                          className={`h-full rounded-full ${
                            r.dailyRatio >= 85
                              ? 'bg-[#F87171]'
                              : r.dailyRatio >= 60
                                ? 'bg-[#FBBF24]'
                                : 'bg-[#34D399]'
                          }`}
                          style={{width: `${Math.max(4, r.dailyRatio)}%`}}
                        />
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-[#202A40]">
                        <div
                          className={`h-full rounded-full ${
                            r.ddRatio >= 85
                              ? 'bg-[#F87171]'
                              : r.ddRatio >= 60
                                ? 'bg-[#FBBF24]'
                                : 'bg-[#4F46E5]'
                          }`}
                          style={{width: `${Math.max(4, r.ddRatio)}%`}}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {riskSummary.riskAlerts.length > 0 && (
              <div className="space-y-1.5 border-t border-slate-200/75 pt-3 dark:border-white/[0.07]">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                  {lang === 'es' ? 'Alertas recientes de riesgo' : 'Recent risk alerts'}
                </div>
                {riskSummary.riskAlerts.map((al) => (
                  <div key={al.id} className="flex items-start justify-between gap-2 text-[11px]">
                    <span className="flex items-center gap-1.5 text-[#0F172A] dark:text-[#E5E7EB] truncate">
                      <AlertTriangle
                        className={`h-3 w-3 shrink-0 ${
                          al.severity === 'CRITICAL' ? 'text-[#F87171]' : 'text-[#FBBF24]'
                        }`}
                      />
                      <span className="truncate">{al.title}</span>
                    </span>
                    <span className="font-mono text-[10px] text-[#64748B] dark:text-[#9CA3AF] shrink-0">
                      {new Date(al.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        );
      }

      case 'trading_activity': {
        return (
          <section className="tcc-panel rounded-2xl p-5 flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/75 pb-3 dark:border-white/[0.07]">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-[#4F46E5] dark:text-[#A5B4FC]" />
                <div>
                  <h2 className="text-sm font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                    {dt.widgets.trading_activity}
                  </h2>
                  <p className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                    {lastLiveSyncAt
                      ? `${t.lastTick}: ${new Date(lastLiveSyncAt).toLocaleTimeString()}`
                      : t.liveSyncActive}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <SegmentedTabs
                  value={activityTab}
                  onChange={setActivityTab}
                  options={[
                    {value: 'LATEST', label: lang === 'es' ? 'Recientes' : 'Latest'},
                    {value: 'OPEN', label: lang === 'es' ? 'Abiertas' : 'Open'},
                    {value: 'CLOSED', label: lang === 'es' ? 'Cerradas' : 'Closed'},
                    {value: 'COPIED', label: lang === 'es' ? 'Copiadas' : 'Copied'},
                  ]}
                />
                <button
                  type="button"
                  onClick={() =>
                    onNavigate(activityTab === 'OPEN' ? 'positions' : 'history')
                  }
                  className="text-xs font-medium text-[#4F46E5] hover:underline dark:text-[#A5B4FC]"
                >
                  {t.viewAllPositions}
                </button>
              </div>
            </div>

            {activityRows.length === 0 ? (
              <EmptyState
                icon={<Activity className="h-5 w-5" />}
                title={
                  activityTab === 'OPEN'
                    ? t.noOpenPositions
                    : lang === 'es'
                      ? 'Sin operaciones en esta vista'
                      : 'No trades in this filter'
                }
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200/75 text-[10px] font-semibold uppercase tracking-wider text-[#64748B] dark:border-white/[0.07] dark:text-[#9CA3AF]">
                      <th className="py-2 pr-3">{t.colSymbol}</th>
                      <th className="py-2 pr-3">{t.colAccount}</th>
                      <th className="py-2 pr-3">{t.colLots}</th>
                      <th className="py-2 pr-3">{lang === 'es' ? 'Estado' : 'Status'}</th>
                      <th className="py-2 text-right">{t.colPnl}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/60 dark:divide-white/[0.06]">
                    {activityRows.map((tr) => {
                      const net = tradeNetPnl(tr);
                      return (
                        <tr
                          key={tr.id}
                          className="hover:bg-slate-50/70 dark:hover:bg-[#202A40]/35 transition-colors"
                        >
                          <td className="py-2.5 pr-3">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                                {tr.symbol}
                              </span>
                              <span
                                className={`font-mono text-[10px] font-semibold ${
                                  tr.direction === 'BUY'
                                    ? 'text-[#059669] dark:text-[#34D399]'
                                    : 'text-[#DC2626] dark:text-[#F87171]'
                                }`}
                              >
                                {tr.direction}
                              </span>
                            </div>
                          </td>
                          <td className="py-2.5 pr-3 text-[#64748B] dark:text-[#9CA3AF] truncate max-w-[120px]">
                            {accountNameById.get(tr.accountId) ?? `#${tr.accountId}`}
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                            {tr.volume.toFixed(2)}
                          </td>
                          <td className="py-2.5 pr-3">
                            <span className="font-mono text-[10px] font-medium text-[#64748B] dark:text-[#9CA3AF]">
                              {lang === 'es'
                                ? tr.status === 'OPEN'
                                  ? 'ABIERTA'
                                  : tr.status === 'CLOSED'
                                    ? 'CERRADA'
                                    : tr.status === 'PENDING'
                                      ? 'PENDIENTE'
                                      : 'CANCELADA'
                                : tr.status}
                              {tr.copyStatus === 'COPIED'
                                ? lang === 'es'
                                  ? ' · COPIADA'
                                  : ' · COPIED'
                                : ''}
                            </span>
                          </td>
                          <td
                            className={`py-2.5 text-right font-mono font-semibold tabular-nums ${
                              net >= 0
                                ? 'text-[#059669] dark:text-[#34D399]'
                                : 'text-[#DC2626] dark:text-[#F87171]'
                            }`}
                          >
                            {fmtUsd(net, true)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        );
      }

      case 'performance_ranking': {
        const criteriaOptions: Array<{value: RankingCriterion; label: string}> = [
          {value: 'netProfit', label: lang === 'es' ? 'Beneficio neto' : 'Net Profit'},
          {value: 'returnPct', label: lang === 'es' ? '% Retorno' : 'Return %'},
          {value: 'winRate', label: lang === 'es' ? 'Tasa de acierto' : 'Win Rate'},
          {value: 'maxDrawdownPct', label: lang === 'es' ? 'Menor Drawdown' : 'Lowest DD'},
          {value: 'consistencyScore', label: lang === 'es' ? 'Consistencia' : 'Consistency'},
        ];
        return (
          <section className="tcc-panel rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/75 pb-3.5 dark:border-white/[0.07]">
              <div className="flex items-center gap-2">
                <Award className="h-4 w-4 text-[#4F46E5] dark:text-[#A5B4FC]" />
                <div>
                  <h2 className="text-sm font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                    {dt.widgets.performance_ranking}
                  </h2>
                  <p className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                    {lang === 'es'
                      ? 'Comparativa multicuenta ordenada por rendimiento real'
                      : 'Multi-account leaderboard sorted by real execution metrics'}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-200/90 bg-slate-100/80 p-0.5 dark:border-white/[0.08] dark:bg-[#090B12]/70">
                {criteriaOptions.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setRankCriterion(opt.value)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-medium whitespace-nowrap transition-all ${
                      rankCriterion === opt.value
                        ? 'bg-gradient-to-r from-[#2563EB] to-[#4F46E5] text-white shadow-xs'
                        : 'text-[#64748B] hover:text-[#0F172A] dark:text-[#9CA3AF] dark:hover:text-[#E5E7EB]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {rankingRows.length === 0 ? (
              <EmptyState
                icon={<Award className="h-5 w-5" />}
                title={t.noAccountsTitle}
                description={t.noAccountsDesc}
              />
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200/75 text-[10px] font-semibold uppercase tracking-wider text-[#64748B] dark:border-white/[0.07] dark:text-[#9CA3AF]">
                      <th className="py-2.5 pr-3">#</th>
                      <th className="py-2.5 pr-4">{t.colAccount}</th>
                      <th className="py-2.5 pr-4 text-right">Balance</th>
                      <th className="py-2.5 pr-4 text-right">
                        {lang === 'es' ? 'Beneficio neto' : 'Net Profit'}
                      </th>
                      <th className="py-2.5 pr-4 text-right">
                        {lang === 'es' ? '% Retorno' : '% Return'}
                      </th>
                      <th className="py-2.5 pr-4 text-right">
                        {lang === 'es' ? 'Acierto' : 'Win Rate'}
                      </th>
                      <th className="py-2.5 pr-4 text-right">
                        {lang === 'es' ? 'DD Máx.' : 'Max DD'}
                      </th>
                      <th className="py-2.5 pr-4 text-right">
                        {lang === 'es' ? 'Consistencia' : 'Consistency'}
                      </th>
                      <th className="py-2.5 text-right">
                        {lang === 'es' ? 'Operaciones' : 'Trades'}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/60 dark:divide-white/[0.06]">
                    {rankingRows.map((row, index) => (
                      <tr
                        key={row.accountId}
                        className="hover:bg-slate-50/70 dark:hover:bg-[#202A40]/35 transition-colors"
                      >
                        <td className="py-3 pr-3 font-mono text-[11px] font-bold text-[#4F46E5] dark:text-[#A5B4FC]">
                          #{index + 1}
                        </td>
                        <td className="py-3 pr-4">
                          <div className="font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                            {row.accountName}
                          </div>
                          <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                            {row.broker} · {row.accountType}
                          </div>
                        </td>
                        <td className="py-3 pr-4 text-right font-mono text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                          {fmtUsd(row.balance)}
                        </td>
                        <td
                          className={`py-3 pr-4 text-right font-mono font-semibold tabular-nums ${
                            row.netProfit >= 0
                              ? 'text-[#059669] dark:text-[#34D399]'
                              : 'text-[#DC2626] dark:text-[#F87171]'
                          }`}
                        >
                          {fmtUsd(row.netProfit, true)}
                        </td>
                        <td
                          className={`py-3 pr-4 text-right font-mono font-semibold tabular-nums ${
                            row.returnPct >= 0
                              ? 'text-[#059669] dark:text-[#34D399]'
                              : 'text-[#DC2626] dark:text-[#F87171]'
                          }`}
                        >
                          {row.returnPct >= 0 ? '+' : ''}
                          {row.returnPct.toFixed(2)}%
                        </td>
                        <td className="py-3 pr-4 text-right font-mono text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                          {row.winRate.toFixed(1)}%
                        </td>
                        <td className="py-3 pr-4 text-right font-mono text-[#DC2626] dark:text-[#F87171] tabular-nums">
                          {row.maxDrawdownPct.toFixed(2)}%
                        </td>
                        <td className="py-3 pr-4 text-right font-mono font-semibold text-[#4F46E5] dark:text-[#A5B4FC] tabular-nums">
                          {row.consistencyScore}/100
                        </td>
                        <td className="py-3 text-right font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                          {row.tradesCount}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        );
      }

      case 'setup_guide':
        return (
          <CopierSetupGuide
            lang={lang}
            accounts={accounts}
            routes={routes}
            symbolMappings={symbolMappings}
            copierGlobal={copierGlobal}
            onNavigate={onNavigate}
          />
        );

      default:
        return null;
    }
  };

  return (
    <div className="space-y-5 tcc-panel-enter">
      <PageHeader
        eyebrow={lang === 'es' ? 'Centro de mando financiero' : 'Financial Command Center'}
        title={lang === 'es' ? 'Resumen Ejecutivo MT5' : 'MT5 Executive Overview'}
        subtitle={
          lang === 'es'
            ? 'Portafolio consolidado, curva de rendimiento real, riesgo y ejecución multicuenta.'
            : 'Consolidated portfolio, real performance curves, risk monitor, and live execution.'
        }
        actions={
          <>
            <div className="flex items-center gap-2 rounded-xl border border-slate-200/80 bg-white/80 px-3 py-1.5 dark:border-white/[0.08] dark:bg-[#171D2D]/85">
              <StatusIndicator tone={copierStatusTone} label={copierStatusLabel} />
              <div className="h-3.5 w-px bg-slate-200 dark:bg-white/[0.1]" />
              {copierGlobal.isPaused || copierGlobal.emergencyStopped ? (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={async () => {
                    setActionBusy(true);
                    try {
                      await onCopierAction('RESUME');
                    } finally {
                      setActionBusy(false);
                    }
                  }}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#059669] hover:underline dark:text-[#34D399] whitespace-nowrap"
                >
                  <Play className="h-3 w-3" />
                  {t.resume}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={async () => {
                    setActionBusy(true);
                    try {
                      await onCopierAction('PAUSE');
                    } finally {
                      setActionBusy(false);
                    }
                  }}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#D97706] hover:underline dark:text-[#FBBF24] whitespace-nowrap"
                >
                  <Pause className="h-3 w-3" />
                  {t.pause}
                </button>
              )}
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => setConfirmStopOpen(true)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#DC2626] hover:underline dark:text-[#F87171] whitespace-nowrap"
              >
                <ShieldAlert className="h-3 w-3" />
                {t.emergencyStop}
              </button>
            </div>

            <SegmentedTabs
              value={prefs.viewPreset}
              onChange={applyPreset}
              options={[
                {value: 'OVERVIEW', label: dt.presetOverview},
                {value: 'EXECUTION', label: dt.presetExecution},
                {value: 'PERFORMANCE', label: dt.presetPerformance},
              ]}
            />

            <button
              type="button"
              onClick={() => setCustomizing(true)}
              className="tcc-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs whitespace-nowrap shrink-0"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-[#4F46E5] dark:text-[#A5B4FC]" />
              {dt.customize}
            </button>
          </>
        }
      />

      {/* Dynamic Configurable 12-Column Grid */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {visibleWidgets.map((widgetId) => (
          <div
            key={widgetId}
            className={sizeToSpanClass(widgetId, prefs.widgetSizes?.[widgetId])}
          >
            {renderWidget(widgetId)}
          </div>
        ))}
      </div>

      {/* Dashboard Customizer SlideDrawer */}
      <SlideDrawer
        open={customizing}
        onClose={() => setCustomizing(false)}
        title={dt.customize}
        subtitle={
          lang === 'es'
            ? 'Muestra, oculta, reordena, redimensiona módulos y filtra cuentas.'
            : 'Show, hide, reorder, resize widgets and filter visualized accounts.'
        }
      >
        <div className="space-y-6">
          {/* Account Selection Scope */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                {lang === 'es' ? 'Cuentas a visualizar' : 'Visualized accounts'}
              </span>
              <button
                type="button"
                onClick={selectAllAccounts}
                className="text-[11px] font-medium text-[#4F46E5] hover:underline dark:text-[#A5B4FC]"
              >
                {dt.filterAll}
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {accounts.map((acc) => {
                const active = selectedIds.length === 0 || selectedIds.includes(acc.id);
                return (
                  <button
                    key={acc.id}
                    type="button"
                    onClick={() => toggleSelectedAccount(acc.id)}
                    className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      active
                        ? 'border-[#4F46E5]/50 bg-[#4F46E5]/12 text-[#0F172A] dark:text-[#E5E7EB]'
                        : 'border-slate-200/80 text-[#64748B] opacity-60 dark:border-white/[0.08] dark:text-[#9CA3AF]'
                    }`}
                  >
                    {acc.customName}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Widgets Visibility, Reorder & Resize */}
          <div>
            <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
              {dt.widgetsLabel}
            </div>
            <div className="space-y-2">
              {prefs.widgetOrder.map((id, idx) => {
                const isHidden = prefs.hiddenWidgets.includes(id);
                const currentSize = prefs.widgetSizes?.[id] ?? DEFAULT_WIDGET_SIZES[id];
                return (
                  <div
                    key={id}
                    className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-2.5 dark:border-white/[0.08] dark:bg-[#171D2D]/75 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => toggleWidget(id)}
                        className="flex items-center gap-2 text-xs font-medium text-[#0F172A] dark:text-[#E5E7EB]"
                      >
                        {isHidden ? (
                          <EyeOff className="h-3.5 w-3.5 text-[#64748B]" />
                        ) : (
                          <Eye className="h-3.5 w-3.5 text-[#34D399]" />
                        )}
                        <span className={isHidden ? 'line-through opacity-60' : ''}>
                          {dt.widgets[id]}
                        </span>
                      </button>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveWidget(id, -1)}
                          aria-label={dt.moveUp}
                          className="rounded-md p-1 text-[#64748B] hover:bg-slate-200/70 disabled:opacity-30 dark:text-[#9CA3AF] dark:hover:bg-[#202A40]"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === prefs.widgetOrder.length - 1}
                          onClick={() => moveWidget(id, 1)}
                          aria-label={dt.moveDown}
                          className="rounded-md p-1 text-[#64748B] hover:bg-slate-200/70 disabled:opacity-30 dark:text-[#9CA3AF] dark:hover:bg-[#202A40]"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center gap-1">
                      {(
                        [
                          ['compact', dt.sizeCompact],
                          ['standard', dt.sizeStandard],
                          ['wide', dt.sizeWide],
                        ] as const
                      ).map(([sz, label]) => (
                        <button
                          key={sz}
                          type="button"
                          onClick={() => setWidgetSize(id, sz)}
                          className={`flex-1 rounded-lg py-1 text-[10px] font-medium transition-colors ${
                            currentSize === sz
                              ? 'bg-[#4F46E5] text-white'
                              : 'bg-white/70 text-[#64748B] hover:text-[#0F172A] dark:bg-[#090B12]/70 dark:text-[#9CA3AF]'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* KPI Strip Visibility */}
          <div>
            <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
              {dt.kpisLabel}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {ALL_KPIS.map((kpi) => {
                const hidden = prefs.hiddenKpis.includes(kpi);
                const kpiLabel =
                  kpi === 'balance'
                    ? 'Balance'
                    : kpi === 'equity'
                      ? lang === 'es'
                        ? 'Equidad'
                        : 'Equity'
                      : kpi === 'daily_pnl'
                        ? lang === 'es'
                          ? 'Beneficio neto'
                          : 'Net Profit'
                        : kpi === 'terminals'
                          ? lang === 'es'
                            ? 'Conectadas'
                            : 'Connected'
                          : kpi === 'win_rate'
                            ? dt.winRateKpi
                            : dt.profitFactorKpi;
                return (
                  <button
                    key={kpi}
                    type="button"
                    onClick={() => toggleKpi(kpi)}
                    className={`flex items-center justify-between rounded-lg border px-2.5 py-2 text-xs ${
                      hidden
                        ? 'border-slate-200/80 text-[#64748B] opacity-60 dark:border-white/[0.07] dark:text-[#9CA3AF]'
                        : 'border-[#4F46E5]/40 bg-[#4F46E5]/10 text-[#0F172A] dark:text-[#E5E7EB]'
                    }`}
                  >
                    <span>{kpiLabel}</span>
                    {hidden ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </SlideDrawer>

      <ConfirmModal
        open={confirmStopOpen}
        title={tc.confirmStopTitle}
        description={tc.confirmStopDesc}
        confirmLabel={tc.confirmStopAction}
        cancelLabel={tc.confirmCancel}
        busy={actionBusy}
        onCancel={() => setConfirmStopOpen(false)}
        onConfirm={async () => {
          setActionBusy(true);
          try {
            await onCopierAction('EMERGENCY_STOP');
            setConfirmStopOpen(false);
          } finally {
            setActionBusy(false);
          }
        }}
      />
    </div>
  );
};
