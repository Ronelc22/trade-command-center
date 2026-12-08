import React, {useEffect, useMemo, useState} from 'react';
import {LightweightChart} from '../components/LightweightChart';
import {
  PageHeader,
  SectionHeader,
  SegmentedTabs,
} from '../components/ui/WorkspacePrimitives';
import {Lang, ThemeMode, translations} from '../i18n/translations';
import {apiFetch} from '../lib/api';
import {
  buildAccountPerformanceCurves,
  computePerformanceRanking,
} from '../lib/portfolioMath';
import {
  AnalyticsSummary,
  CapitalMovement,
  Mt5Account,
  RiskProfile,
  TradeItem,
  TradingStrategy,
} from '../types/trading';

interface AnalyticsViewProps {
  lang: Lang;
  theme: ThemeMode;
  accounts: Mt5Account[];
  strategies: TradingStrategy[];
  trades?: TradeItem[];
  capitalMovements?: CapitalMovement[];
  riskProfiles?: RiskProfile[];
}

type AnalyticsTab = 'TIME' | 'ATTRIBUTION' | 'COHORTS' | 'COMPARISON';

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({
  lang,
  theme,
  accounts,
  strategies,
  trades = [],
  capitalMovements = [],
  riskProfiles = [],
}) => {
  const t = translations[lang].analytics;
  const dt = translations[lang].dashboard;

  const [tab, setTab] = useState<AnalyticsTab>('TIME');
  const [accountId, setAccountId] = useState('ALL');
  const [strategy, setStrategy] = useState('ALL');
  const [timeframe, setTimeframe] = useState('ALL');
  const [symbol, setSymbol] = useState('ALL');
  const [direction, setDirection] = useState('ALL');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [summary, setSummary] = useState<AnalyticsSummary | null>(null);
  const [loading, setLoading] = useState(false);

  const loadAnalytics = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        accountId,
        strategy,
        timeframe,
        symbol,
        direction,
        ...(from ? {from} : {}),
        ...(to ? {to} : {}),
      });
      const res = await apiFetch<{analytics: AnalyticsSummary}>(`/api/analytics?${qs.toString()}`);
      setSummary(res.analytics);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAnalytics();
  }, [accountId, strategy, timeframe, symbol, direction, from, to]);

  const curveSeries = useMemo(() => {
    if (!summary || summary.equityCurve.length === 0) return [];
    return [
      {
        name: 'Balance',
        color: '#4F46E5',
        data: summary.equityCurve.map((pt) => ({time: pt.time, value: pt.balance})),
      },
      {
        name: 'Drawdown %',
        color: '#F87171',
        data: summary.equityCurve.map((pt) => ({time: pt.time, value: pt.drawdownPct})),
      },
    ];
  }, [summary]);

  const comparisonCurves = useMemo(() => {
    const curves = buildAccountPerformanceCurves(
      accounts,
      trades,
      capitalMovements,
      '90D',
    );
    return curves
      .filter((c) => c.points.length > 0)
      .map((c) => ({
        name: c.accountName,
        color: c.color,
        data: c.points.map((p) => ({time: p.time, value: p.returnPct})),
      }));
  }, [accounts, trades, capitalMovements]);

  const comparisonRows = useMemo(
    () =>
      computePerformanceRanking(
        accounts,
        trades,
        capitalMovements,
        riskProfiles,
        'returnPct',
      ),
    [accounts, trades, capitalMovements, riskProfiles],
  );

  return (
    <div className="space-y-5 tcc-panel-enter">
      <PageHeader
        eyebrow={lang === 'es' ? 'Estadística cuantitativa' : 'Quantitative Breakdown'}
        title={t.title}
        subtitle={t.subtitle}
      />

      {/* Compact Unified Filter Bar */}
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={accountId}
          onChange={(e) => setAccountId(e.target.value)}
          className="tcc-input !w-auto min-w-[140px]"
        >
          <option value="ALL">{t.allAccounts}</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.customName}
            </option>
          ))}
        </select>
        <select
          value={strategy}
          onChange={(e) => setStrategy(e.target.value)}
          className="tcc-input !w-auto min-w-[140px]"
        >
          <option value="ALL">{t.allStrategies}</option>
          {strategies.map((s) => (
            <option key={s.id} value={s.name}>
              {s.name}
            </option>
          ))}
        </select>
        <select
          value={timeframe}
          onChange={(e) => setTimeframe(e.target.value)}
          className="tcc-input !w-auto"
        >
          <option value="ALL">{t.allTimeframes}</option>
          {['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1'].map((tf) => (
            <option key={tf} value={tf}>
              {tf}
            </option>
          ))}
        </select>
        <select
          value={direction}
          onChange={(e) => setDirection(e.target.value)}
          className="tcc-input !w-auto"
        >
          <option value="ALL">{t.bothDir}</option>
          <option value="BUY">{t.buyOnly}</option>
          <option value="SELL">{t.sellOnly}</option>
        </select>
        <input
          value={symbol === 'ALL' ? '' : symbol}
          onChange={(e) => setSymbol(e.target.value.trim().toUpperCase() || 'ALL')}
          placeholder={t.symbolPh}
          className="tcc-input !w-36"
        />
        <input
          type="date"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
          className="tcc-input !w-auto"
        />
        <input
          type="date"
          value={to}
          onChange={(e) => setTo(e.target.value)}
          className="tcc-input !w-auto"
        />
      </div>

      {loading || !summary ? (
        <div className="tcc-panel h-36 animate-pulse rounded-2xl" />
      ) : (
        <>
          {/* Tiered Single-Elevation 4x2 Metric Grid */}
          <div className="tcc-panel overflow-hidden rounded-2xl">
            <div className="grid grid-cols-2 divide-x divide-y divide-slate-200/75 dark:divide-white/[0.06] sm:grid-cols-4">
              <div className="p-4">
                <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">{t.winRate}</div>
                <div className="mt-1 font-mono text-xl font-bold text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                  {summary.winRate}%
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                  {summary.winningTrades}W / {summary.losingTrades}L
                </div>
              </div>
              <div className="p-4">
                <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                  {t.profitFactor}
                </div>
                <div className="mt-1 font-mono text-xl font-bold text-[#4F46E5] dark:text-[#A5B4FC] tabular-nums">
                  {summary.profitFactor}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                  {t.expectancy} ${summary.expectancy}
                </div>
              </div>
              <div className="p-4">
                <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                  {t.netProfit}
                </div>
                <div
                  className={`mt-1 font-mono text-xl font-bold tabular-nums ${
                    summary.netProfit >= 0
                      ? 'text-[#059669] dark:text-[#34D399]'
                      : 'text-[#DC2626] dark:text-[#F87171]'
                  }`}
                >
                  ${summary.netProfit.toFixed(2)}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                  +${summary.grossProfit} / -${summary.grossLoss}
                </div>
              </div>
              <div className="p-4">
                <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">{t.rrRatio}</div>
                <div className="mt-1 font-mono text-xl font-bold text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                  {summary.riskRewardRatio}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                  Avg {summary.averageR}R
                </div>
              </div>
              <div className="p-4">
                <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                  {t.maxDrawdown}
                </div>
                <div className="mt-1 font-mono text-xl font-bold text-[#DC2626] dark:text-[#F87171] tabular-nums">
                  {summary.maxDrawdownPct}%
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                  {t.recovery} {summary.recoveryFactor}
                </div>
              </div>
              <div className="p-4">
                <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">{t.avgHold}</div>
                <div className="mt-1 font-mono text-xl font-bold text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                  {summary.averageHoldingMinutes}m
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                  {summary.totalTrades} trades
                </div>
              </div>
              <div className="p-4">
                <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                  {t.sharpeSortino}
                </div>
                <div className="mt-1 font-mono text-xl font-bold text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                  {summary.sharpeRatio} / {summary.sortinoRatio}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                  {t.avgWin} ${summary.averageWin} · {t.loss} ${summary.averageLoss}
                </div>
              </div>
              <div className="p-4">
                <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                  {t.costsSlippage}
                </div>
                <div className="mt-1 font-mono text-xl font-bold text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                  ${(summary.commissions + summary.swaps).toFixed(2)}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                  {t.avgSlippage}: {summary.avgSlippagePips} pips
                </div>
              </div>
            </div>
          </div>

          {/* Main Equity Curve Stage */}
          <div className="tcc-panel rounded-2xl p-5 space-y-4">
            <SectionHeader title={t.curveTitle} />
            <LightweightChart
              series={curveSeries}
              height={280}
              theme={theme}
              emptyTitle={dt.emptyChartTitle}
              emptySubtitle={dt.emptyChartSub}
            />
          </div>

          {/* Tabbed Analytical Breakdown */}
          <div className="space-y-4">
            <SegmentedTabs
              value={tab}
              onChange={setTab}
              size="md"
              options={[
                {
                  value: 'TIME',
                  label: lang === 'es' ? 'Horarios y días' : 'Time & Weekday',
                },
                {
                  value: 'ATTRIBUTION',
                  label: lang === 'es' ? 'Instrumentos y estrategias' : 'Instruments & Strategies',
                },
                {
                  value: 'COHORTS',
                  label: lang === 'es' ? 'Mensual, anual y Master/Slave' : 'Cohorts & Master/Slave',
                },
                {
                  value: 'COMPARISON',
                  label: lang === 'es' ? 'Comparar cuentas' : 'Account Comparison',
                },
              ]}
            />

            {tab === 'TIME' && (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div className="tcc-panel rounded-2xl p-5 space-y-3">
                  <SectionHeader title={t.byWeekday} />
                  {summary.byWeekday.map((d) => {
                    const maxAbs = Math.max(
                      ...summary.byWeekday.map((x) => Math.abs(x.netProfit)),
                      1,
                    );
                    const widthPct = Math.min(100, (Math.abs(d.netProfit) / maxAbs) * 100);
                    return (
                      <div key={d.day} className="grid grid-cols-12 items-center gap-2 text-xs">
                        <span className="col-span-2 text-[#64748B] dark:text-[#9CA3AF]">{d.day}</span>
                        <div className="col-span-6 h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-[#202A40]">
                          <div
                            style={{width: `${widthPct}%`}}
                            className={`h-full rounded-full ${
                              d.netProfit >= 0
                                ? 'bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED]'
                                : 'bg-[#F87171]'
                            }`}
                          />
                        </div>
                        <span
                          className={`col-span-4 text-right font-mono tabular-nums ${
                            d.netProfit >= 0
                              ? 'text-[#059669] dark:text-[#34D399]'
                              : 'text-[#DC2626] dark:text-[#F87171]'
                          }`}
                        >
                          ${d.netProfit.toFixed(2)} ({d.trades})
                        </span>
                      </div>
                    );
                  })}
                </div>

                <div className="tcc-panel rounded-2xl p-5 space-y-3">
                  <SectionHeader title={t.byHour} />
                  {summary.byHour.length === 0 ? (
                    <p className="text-xs text-[#64748B] dark:text-[#9CA3AF]">{t.noSymbolData}</p>
                  ) : (
                    summary.byHour.map((h) => {
                      const maxAbs = Math.max(
                        ...summary.byHour.map((x) => Math.abs(x.netProfit)),
                        1,
                      );
                      const widthPct = Math.min(100, (Math.abs(h.netProfit) / maxAbs) * 100);
                      return (
                        <div key={h.hour} className="grid grid-cols-12 items-center gap-2 text-xs">
                          <span className="col-span-3 font-mono text-[#64748B] dark:text-[#9CA3AF]">
                            {h.hour}
                          </span>
                          <div className="col-span-5 h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-[#202A40]">
                            <div
                              style={{width: `${widthPct}%`}}
                              className={`h-full rounded-full ${
                                h.netProfit >= 0
                                  ? 'bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED]'
                                  : 'bg-[#F87171]'
                              }`}
                            />
                          </div>
                          <span
                            className={`col-span-4 text-right font-mono tabular-nums ${
                              h.netProfit >= 0
                                ? 'text-[#059669] dark:text-[#34D399]'
                                : 'text-[#DC2626] dark:text-[#F87171]'
                            }`}
                          >
                            ${h.netProfit.toFixed(2)} ({h.winRate}%)
                          </span>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {tab === 'ATTRIBUTION' && (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div className="tcc-panel rounded-2xl p-5">
                  <SectionHeader title={t.byInstrument} />
                  {summary.bySymbol.length === 0 ? (
                    <p className="mt-3 text-xs text-[#64748B] dark:text-[#9CA3AF]">{t.noSymbolData}</p>
                  ) : (
                    <table className="mt-3 w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200/80 text-[11px] uppercase tracking-wider text-[#64748B] dark:border-white/[0.07] dark:text-[#9CA3AF]">
                          <th className="py-2 font-medium">{t.colSymbol}</th>
                          <th className="py-2 text-right font-medium">{t.colTrades}</th>
                          <th className="py-2 text-right font-medium">{t.colWinRate}</th>
                          <th className="py-2 text-right font-medium">{t.colNetPnl}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                        {summary.bySymbol.map((s) => (
                          <tr key={s.symbol}>
                            <td className="py-2 font-mono font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                              {s.symbol}
                            </td>
                            <td className="py-2 text-right font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                              {s.trades}
                            </td>
                            <td className="py-2 text-right font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                              {s.winRate}%
                            </td>
                            <td
                              className={`py-2 text-right font-mono font-semibold tabular-nums ${
                                s.netProfit >= 0
                                  ? 'text-[#059669] dark:text-[#34D399]'
                                  : 'text-[#DC2626] dark:text-[#F87171]'
                              }`}
                            >
                              ${s.netProfit.toFixed(2)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

                <div className="tcc-panel rounded-2xl p-5">
                  <SectionHeader title={t.byStrategy} />
                  {summary.byStrategy.length === 0 ? (
                    <p className="mt-3 text-xs text-[#64748B] dark:text-[#9CA3AF]">{t.noSymbolData}</p>
                  ) : (
                    <table className="mt-3 w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200/80 text-[11px] uppercase tracking-wider text-[#64748B] dark:border-white/[0.07] dark:text-[#9CA3AF]">
                          <th className="py-2 font-medium">{t.byStrategy}</th>
                          <th className="py-2 text-right font-medium">{t.colTrades}</th>
                          <th className="py-2 text-right font-medium">{t.colWinRate}</th>
                          <th className="py-2 text-right font-medium">PF</th>
                          <th className="py-2 text-right font-medium">{t.colNetPnl}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                        {summary.byStrategy.map((s) => (
                          <tr key={s.strategy}>
                            <td className="py-2 font-medium text-[#0F172A] dark:text-[#E5E7EB]">
                              {s.strategy}
                            </td>
                            <td className="py-2 text-right font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                              {s.trades}
                            </td>
                            <td className="py-2 text-right font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                              {s.winRate}%
                            </td>
                            <td className="py-2 text-right font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                              {s.profitFactor}
                            </td>
                            <td
                              className={`py-2 text-right font-mono font-semibold tabular-nums ${
                                s.netProfit >= 0
                                  ? 'text-[#059669] dark:text-[#34D399]'
                                  : 'text-[#DC2626] dark:text-[#F87171]'
                              }`}
                            >
                              ${s.netProfit.toFixed(2)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            )}

            {tab === 'COHORTS' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <div className="tcc-panel rounded-2xl p-5">
                    <SectionHeader title={t.monthlyComp} />
                    {summary.byMonth.length === 0 ? (
                      <p className="mt-3 text-xs text-[#64748B] dark:text-[#9CA3AF]">{t.noSymbolData}</p>
                    ) : (
                      <table className="mt-3 w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200/80 text-[11px] uppercase tracking-wider text-[#64748B] dark:border-white/[0.07] dark:text-[#9CA3AF]">
                            <th className="py-2 font-medium">{lang === 'es' ? 'Mes' : 'Month'}</th>
                            <th className="py-2 text-right font-medium">{t.colTrades}</th>
                            <th className="py-2 text-right font-medium">{t.colWinRate}</th>
                            <th className="py-2 text-right font-medium">{t.colNetPnl}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                          {summary.byMonth.map((m) => (
                            <tr key={m.month}>
                              <td className="py-2 font-mono font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                                {m.month}
                              </td>
                              <td className="py-2 text-right font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                                {m.trades}
                              </td>
                              <td className="py-2 text-right font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                                {m.winRate}%
                              </td>
                              <td
                                className={`py-2 text-right font-mono font-semibold tabular-nums ${
                                  m.netProfit >= 0
                                    ? 'text-[#059669] dark:text-[#34D399]'
                                    : 'text-[#DC2626] dark:text-[#F87171]'
                                }`}
                              >
                                ${m.netProfit.toFixed(2)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>

                  <div className="tcc-panel rounded-2xl p-5">
                    <SectionHeader title={t.annualComp} />
                    {summary.byYear.length === 0 ? (
                      <p className="mt-3 text-xs text-[#64748B] dark:text-[#9CA3AF]">{t.noSymbolData}</p>
                    ) : (
                      <table className="mt-3 w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200/80 text-[11px] uppercase tracking-wider text-[#64748B] dark:border-white/[0.07] dark:text-[#9CA3AF]">
                            <th className="py-2 font-medium">{lang === 'es' ? 'Año' : 'Year'}</th>
                            <th className="py-2 text-right font-medium">{t.colTrades}</th>
                            <th className="py-2 text-right font-medium">{t.colWinRate}</th>
                            <th className="py-2 text-right font-medium">{t.colNetPnl}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                          {summary.byYear.map((yr) => (
                            <tr key={yr.year}>
                              <td className="py-2 font-mono font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                                {yr.year}
                              </td>
                              <td className="py-2 text-right font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                                {yr.trades}
                              </td>
                              <td className="py-2 text-right font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                                {yr.winRate}%
                              </td>
                              <td
                                className={`py-2 text-right font-mono font-semibold tabular-nums ${
                                  yr.netProfit >= 0
                                    ? 'text-[#059669] dark:text-[#34D399]'
                                    : 'text-[#DC2626] dark:text-[#F87171]'
                                }`}
                              >
                                ${yr.netProfit.toFixed(2)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                </div>

                <div className="tcc-panel rounded-2xl p-5">
                  <SectionHeader title={t.masterVsSlave} />
                  {summary.masterVsSlave.length === 0 ? (
                    <p className="mt-3 text-xs text-[#64748B] dark:text-[#9CA3AF]">{t.noPairs}</p>
                  ) : (
                    <div className="mt-3 overflow-x-auto">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200/80 text-[11px] uppercase tracking-wider text-[#64748B] dark:border-white/[0.07] dark:text-[#9CA3AF]">
                            <th className="py-2 font-medium">{t.colUid}</th>
                            <th className="py-2 font-medium">{t.colSymbol}</th>
                            <th className="py-2 text-right font-medium">{t.colMasterPnl}</th>
                            <th className="py-2 text-right font-medium">{t.colSlavePnl}</th>
                            <th className="py-2 text-right font-medium">{t.colDeltaSlip}</th>
                            <th className="py-2 text-right font-medium">{t.colDeltaComm}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                          {summary.masterVsSlave.map((row) => (
                            <tr key={row.originTradeUid}>
                              <td className="py-2 font-mono text-[#64748B] dark:text-[#9CA3AF]">
                                {row.originTradeUid}
                              </td>
                              <td className="py-2 font-mono font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                                {row.symbol}
                              </td>
                              <td className="py-2 text-right font-mono tabular-nums">
                                ${row.masterProfit}
                              </td>
                              <td className="py-2 text-right font-mono tabular-nums">
                                ${row.slaveAvgProfit}
                              </td>
                              <td className="py-2 text-right font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                                {row.slippageDelta} pips
                              </td>
                              <td className="py-2 text-right font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                                ${row.commissionDelta}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}

            {tab === 'COMPARISON' && (
              <div className="space-y-4">
                <div className="tcc-panel rounded-2xl p-5 space-y-4">
                  <SectionHeader
                    title={
                      lang === 'es'
                        ? 'Curva comparativa por cuenta (% Retorno 90D)'
                        : 'Multi-Account Return % Comparison (90D)'
                    }
                    subtitle={
                      lang === 'es'
                        ? 'Los depósitos y retiros están excluidos del % de retorno.'
                        : 'Deposits and withdrawals are strictly excluded from Return %.'
                    }
                  />
                  <LightweightChart
                    series={comparisonCurves}
                    height={260}
                    theme={theme}
                    seriesType="line"
                    valueSuffix="%"
                    emptyTitle={dt.emptyChartTitle}
                    emptySubtitle={dt.emptyChartSub}
                  />
                </div>

                <div className="tcc-panel rounded-2xl p-5">
                  <SectionHeader
                    title={
                      lang === 'es'
                        ? 'Comparativa estadística por cuenta'
                        : 'Per-Account Statistical Comparison'
                    }
                  />
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200/80 text-[11px] uppercase tracking-wider text-[#64748B] dark:border-white/[0.07] dark:text-[#9CA3AF]">
                          <th className="py-2 pr-3">{lang === 'es' ? 'Cuenta' : 'Account'}</th>
                          <th className="py-2 pr-3 text-right">Balance</th>
                          <th className="py-2 pr-3 text-right">
                            {lang === 'es' ? 'Beneficio neto' : 'Net Profit'}
                          </th>
                          <th className="py-2 pr-3 text-right">
                            {lang === 'es' ? '% Retorno' : '% Return'}
                          </th>
                          <th className="py-2 pr-3 text-right">
                            {lang === 'es' ? 'Acierto' : 'Win Rate'}
                          </th>
                          <th className="py-2 pr-3 text-right">
                            {lang === 'es' ? 'DD Máx.' : 'Max DD'}
                          </th>
                          <th className="py-2 pr-3 text-right">
                            {lang === 'es' ? 'Consistencia' : 'Consistency'}
                          </th>
                          <th className="py-2 text-right">{t.colTrades}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                        {comparisonRows.map((r) => (
                          <tr key={r.accountId}>
                            <td className="py-2.5 pr-3">
                              <div className="font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                                {r.accountName}
                              </div>
                              <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                                {r.broker} · {r.accountType}
                              </div>
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                              ${r.balance.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}
                            </td>
                            <td
                              className={`py-2.5 pr-3 text-right font-mono font-semibold tabular-nums ${
                                r.netProfit >= 0
                                  ? 'text-[#059669] dark:text-[#34D399]'
                                  : 'text-[#DC2626] dark:text-[#F87171]'
                              }`}
                            >
                              {r.netProfit >= 0 ? '+' : '-'}${Math.abs(r.netProfit).toFixed(2)}
                            </td>
                            <td
                              className={`py-2.5 pr-3 text-right font-mono font-semibold tabular-nums ${
                                r.returnPct >= 0
                                  ? 'text-[#059669] dark:text-[#34D399]'
                                  : 'text-[#DC2626] dark:text-[#F87171]'
                              }`}
                            >
                              {r.returnPct >= 0 ? '+' : ''}
                              {r.returnPct.toFixed(2)}%
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                              {r.winRate.toFixed(1)}%
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono text-[#DC2626] dark:text-[#F87171] tabular-nums">
                              {r.maxDrawdownPct.toFixed(2)}%
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono font-semibold text-[#4F46E5] dark:text-[#A5B4FC] tabular-nums">
                              {r.consistencyScore}/100
                            </td>
                            <td className="py-2.5 text-right font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                              {r.tradesCount}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
