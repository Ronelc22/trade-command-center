import {jsPDF} from 'jspdf';
import {Download, FileSpreadsheet, FileText} from 'lucide-react';
import React, {useEffect, useState} from 'react';
import {
  EmptyState,
  PageHeader,
  SectionHeader,
  SegmentedTabs,
} from '../components/ui/WorkspacePrimitives';
import {Lang, translations} from '../i18n/translations';
import {apiFetch} from '../lib/api';
import {AnalyticsSummary, Mt5Account, TradeItem} from '../types/trading';

interface ReportsViewProps {
  lang: Lang;
  accounts: Mt5Account[];
}

interface ReportPayload {
  period: string;
  periodLabel: string;
  scopeLabel: string;
  generatedAt: string;
  analytics: AnalyticsSummary;
  trades: Array<TradeItem & {accountName: string}>;
}

export const ReportsView: React.FC<ReportsViewProps> = ({lang, accounts}) => {
  const t = translations[lang].reports;

  const [period, setPeriod] = useState<'DAILY' | 'WEEKLY' | 'MONTHLY' | 'ANNUAL'>('MONTHLY');
  const [accountId, setAccountId] = useState('ALL');
  const [refDate, setRefDate] = useState(new Date().toISOString().slice(0, 10));
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState<ReportPayload | null>(null);

  const loadReport = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({period, accountId, date: refDate});
      const res = await apiFetch<{report: ReportPayload}>(`/api/reports/generate?${qs.toString()}`);
      setReport(res.report);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadReport();
  }, [period, accountId, refDate]);

  const exportCsv = () => {
    if (!report) return;
    const headers = [
      'Account',
      'Ticket',
      'Symbol',
      'Direction',
      'Volume',
      'OpenPrice',
      'ClosePrice',
      'Commission',
      'Swap',
      'Profit',
      'Strategy',
      'Timeframe',
      'DurationMin',
      'OpenedAt',
      'ClosedAt',
    ];
    const escape = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = report.trades.map((tr) =>
      [
        tr.accountName,
        tr.brokerTicket,
        tr.symbol,
        tr.direction,
        tr.volume,
        tr.openPrice,
        tr.closePrice ?? '',
        tr.commission,
        tr.swap,
        tr.profit,
        tr.strategyTag,
        tr.timeframe,
        tr.durationMinutes ?? '',
        tr.openedAt,
        tr.closedAt ?? '',
      ]
        .map(escape)
        .join(','),
    );
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], {type: 'text/csv;charset=utf-8;'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tcc-report-${report.period.toLowerCase()}-${report.periodLabel}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportPdf = () => {
    if (!report) return;
    const doc = new jsPDF({unit: 'pt', format: 'a4'});
    const margin = 40;
    let y = 44;

    doc.setFontSize(15);
    doc.text('Trade Command Center MT5 — Performance Report', margin, y);
    y += 18;
    doc.setFontSize(9);
    doc.text(
      `Period: ${report.period} (${report.periodLabel}) | Scope: ${report.scopeLabel} | Generated: ${new Date(report.generatedAt).toLocaleString()}`,
      margin,
      y,
    );
    y += 22;

    const a = report.analytics;
    const summaryLines = [
      `Total Trades: ${a.totalTrades} (${a.winningTrades}W / ${a.losingTrades}L) | Win Rate: ${a.winRate}% | Profit Factor: ${a.profitFactor}`,
      `Net Profit: $${a.netProfit.toFixed(2)} | Gross Profit: $${a.grossProfit.toFixed(2)} | Gross Loss: -$${a.grossLoss.toFixed(2)}`,
      `Expectancy: $${a.expectancy.toFixed(2)} | R:R Ratio: ${a.riskRewardRatio} | Avg Hold: ${a.averageHoldingMinutes} min`,
      `Max Drawdown: $${a.maxDrawdown.toFixed(2)} (${a.maxDrawdownPct}%) | Recovery Factor: ${a.recoveryFactor}`,
    ];
    doc.setFontSize(10);
    for (const line of summaryLines) {
      doc.text(line, margin, y);
      y += 15;
    }

    y += 12;
    doc.setFontSize(11);
    doc.text('Closed & Tracked Trades', margin, y);
    y += 14;
    doc.setFontSize(8);

    for (const tr of report.trades.slice(0, 60)) {
      if (y > 780) {
        doc.addPage();
        y = 44;
      }
      const line = `${tr.accountName} | #${tr.brokerTicket} | ${tr.symbol} ${tr.direction} ${tr.volume} | ${tr.openPrice}->${tr.closePrice ?? '-'} | Net: ${(tr.profit + tr.commission + tr.swap).toFixed(2)} | ${tr.strategyTag || '-'}`;
      doc.text(line.slice(0, 105), margin, y);
      y += 12;
    }

    doc.save(`tcc-report-${report.period.toLowerCase()}-${report.periodLabel}.pdf`);
  };

  return (
    <div className="space-y-5 tcc-panel-enter">
      <PageHeader
        eyebrow={lang === 'es' ? 'Estados de Cuenta' : 'Performance Statements'}
        title={t.title}
        subtitle={t.subtitle}
        actions={
          <>
            <button
              type="button"
              disabled={!report || loading}
              onClick={exportCsv}
              className="tcc-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-[#4F46E5] dark:text-[#A5B4FC]" />
              {t.exportCsv}
            </button>
            <button
              type="button"
              disabled={!report || loading}
              onClick={exportPdf}
              className="tcc-btn-gradient inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              {t.exportPdf}
            </button>
          </>
        }
      />

      {/* Unified Report Controls */}
      <section className="tcc-panel rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <SegmentedTabs
          value={period}
          onChange={setPeriod}
          options={[
            {value: 'DAILY', label: t.daily},
            {value: 'WEEKLY', label: t.weekly},
            {value: 'MONTHLY', label: t.monthly},
            {value: 'ANNUAL', label: t.annual},
          ]}
        />

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
            className="tcc-input !w-auto min-w-[170px]"
          >
            <option value="ALL">{t.consolidated}</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.customName}
              </option>
            ))}
          </select>

          <input
            type="date"
            value={refDate}
            onChange={(e) => setRefDate(e.target.value)}
            className="tcc-input !w-auto font-mono"
          />
        </div>
      </section>

      {report && (
        <>
          {/* Document Summary Sheet */}
          <section className="tcc-panel rounded-2xl overflow-hidden">
            <div className="px-5 pt-4 pb-3 border-b border-slate-200/80 dark:border-white/[0.07]">
              <SectionHeader
                icon={<FileText className="h-4 w-4" />}
                title={`${t.summaryTitle} · ${report.periodLabel}`}
                subtitle={`${report.scopeLabel} · ${new Date(report.generatedAt).toLocaleString()}`}
                right={
                  loading ? (
                    <span className="text-[11px] text-[#4F46E5] dark:text-[#A5B4FC]">
                      {lang === 'es' ? 'Actualizando...' : 'Refreshing...'}
                    </span>
                  ) : (
                    <span className="font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                      {report.analytics.totalTrades} ops
                    </span>
                  )
                }
              />
            </div>

            <div className="grid grid-cols-2 divide-y sm:grid-cols-3 lg:grid-cols-6 sm:divide-y-0 sm:divide-x divide-slate-200/80 dark:divide-white/[0.07]">
              <div className="px-5 py-4">
                <div className="text-[10px] font-semibold uppercase tracking-[0.11em] text-[#64748B] dark:text-[#9CA3AF]">
                  Net Profit
                </div>
                <div
                  className={`mt-1.5 font-mono text-lg font-semibold tabular-nums ${
                    report.analytics.netProfit >= 0
                      ? 'text-[#059669] dark:text-[#34D399]'
                      : 'text-[#DC2626] dark:text-[#F87171]'
                  }`}
                >
                  {report.analytics.netProfit >= 0 ? '+' : '-'}$
                  {Math.abs(report.analytics.netProfit).toFixed(2)}
                </div>
              </div>

              <div className="px-5 py-4">
                <div className="text-[10px] font-semibold uppercase tracking-[0.11em] text-[#64748B] dark:text-[#9CA3AF]">
                  Win Rate
                </div>
                <div className="mt-1.5 font-mono text-lg font-semibold text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                  {report.analytics.winRate}%
                </div>
              </div>

              <div className="px-5 py-4">
                <div className="text-[10px] font-semibold uppercase tracking-[0.11em] text-[#64748B] dark:text-[#9CA3AF]">
                  Profit Factor
                </div>
                <div className="mt-1.5 font-mono text-lg font-semibold text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                  {report.analytics.profitFactor}
                </div>
              </div>

              <div className="px-5 py-4">
                <div className="text-[10px] font-semibold uppercase tracking-[0.11em] text-[#64748B] dark:text-[#9CA3AF]">
                  Expectancy
                </div>
                <div className="mt-1.5 font-mono text-lg font-semibold text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                  ${report.analytics.expectancy}
                </div>
              </div>

              <div className="px-5 py-4">
                <div className="text-[10px] font-semibold uppercase tracking-[0.11em] text-[#64748B] dark:text-[#9CA3AF]">
                  Max DD %
                </div>
                <div className="mt-1.5 font-mono text-lg font-semibold text-[#DC2626] dark:text-[#F87171] tabular-nums">
                  {report.analytics.maxDrawdownPct}%
                </div>
              </div>

              <div className="px-5 py-4">
                <div className="text-[10px] font-semibold uppercase tracking-[0.11em] text-[#64748B] dark:text-[#9CA3AF]">
                  R:R / Hold
                </div>
                <div className="mt-1.5 font-mono text-lg font-semibold text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                  {report.analytics.riskRewardRatio} · {report.analytics.averageHoldingMinutes}m
                </div>
              </div>
            </div>
          </section>

          {/* Included Trades Ledger */}
          <section className="tcc-panel rounded-2xl overflow-hidden">
            <div className="px-5 pt-4 pb-3">
              <SectionHeader
                title={`${t.tradesIncluded} (${report.trades.length})`}
                right={
                  <span className="font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                    {report.period}
                  </span>
                }
              />
            </div>

            {report.trades.length === 0 ? (
              <EmptyState icon={<FileText className="h-5 w-5" />} title={t.noTrades} />
            ) : (
              <>
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full min-w-[780px] border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-y border-slate-200/80 bg-slate-50/70 text-[10px] font-semibold uppercase tracking-[0.1em] text-[#64748B] dark:border-white/[0.07] dark:bg-[#101421]/60 dark:text-[#9CA3AF]">
                        <th className="py-2.5 pl-5 pr-3">
                          {lang === 'es' ? 'Cuenta' : 'Account'}
                        </th>
                        <th className="py-2.5 px-3">
                          {lang === 'es' ? 'Símbolo' : 'Symbol'}
                        </th>
                        <th className="py-2.5 px-3 text-right">
                          {lang === 'es' ? 'Lotes' : 'Lots'}
                        </th>
                        <th className="py-2.5 px-3 text-right">
                          {lang === 'es' ? 'Precios' : 'Prices'}
                        </th>
                        <th className="py-2.5 px-3">
                          {lang === 'es' ? 'Estrategia' : 'Strategy'}
                        </th>
                        <th className="py-2.5 px-3 text-right">
                          {lang === 'es' ? 'Duración' : 'Duration'}
                        </th>
                        <th className="py-2.5 pl-3 pr-5 text-right">
                          {lang === 'es' ? 'Resultado' : 'Result'}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                      {report.trades.map((tr) => (
                        <tr
                          key={tr.id}
                          className="hover:bg-slate-50/80 dark:hover:bg-[#202A40]/35 transition-colors"
                        >
                          <td className="py-2.5 pl-5 pr-3 font-medium text-[#0F172A] dark:text-[#E5E7EB]">
                            {tr.accountName}{' '}
                            <span className="font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                              #{tr.brokerTicket}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 font-mono font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                            {tr.symbol}{' '}
                            <span
                              className={
                                tr.direction === 'BUY'
                                  ? 'text-[#059669] dark:text-[#34D399]'
                                  : 'text-[#DC2626] dark:text-[#F87171]'
                              }
                            >
                              {tr.direction}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                            {tr.volume}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                            {tr.openPrice} → {tr.closePrice ?? '—'}
                          </td>
                          <td className="py-2.5 px-3 text-[#64748B] dark:text-[#9CA3AF]">
                            {tr.strategyTag || '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                            {tr.durationMinutes ?? '—'}m
                          </td>
                          <td
                            className={`py-2.5 pl-3 pr-5 text-right font-mono font-semibold tabular-nums ${
                              tr.profit >= 0
                                ? 'text-[#059669] dark:text-[#34D399]'
                                : 'text-[#DC2626] dark:text-[#F87171]'
                            }`}
                          >
                            {tr.profit >= 0 ? '+' : ''}
                            {tr.profit.toFixed(2)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="divide-y divide-slate-200/70 dark:divide-white/[0.06] md:hidden">
                  {report.trades.map((tr) => (
                    <div key={tr.id} className="px-5 py-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <div className="font-mono font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                          {tr.symbol}{' '}
                          <span
                            className={
                              tr.direction === 'BUY'
                                ? 'text-[#059669] dark:text-[#34D399]'
                                : 'text-[#DC2626] dark:text-[#F87171]'
                            }
                          >
                            {tr.direction}
                          </span>{' '}
                          <span className="font-normal text-[#64748B] dark:text-[#9CA3AF]">
                            {tr.volume}
                          </span>
                        </div>
                        <span
                          className={`font-mono font-semibold tabular-nums ${
                            tr.profit >= 0
                              ? 'text-[#059669] dark:text-[#34D399]'
                              : 'text-[#DC2626] dark:text-[#F87171]'
                          }`}
                        >
                          {tr.profit >= 0 ? '+' : ''}
                          {tr.profit.toFixed(2)}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap justify-between gap-2 text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                        <span>
                          {tr.accountName} #{tr.brokerTicket}
                        </span>
                        <span className="font-mono">
                          {tr.openPrice} → {tr.closePrice ?? '—'}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
};
