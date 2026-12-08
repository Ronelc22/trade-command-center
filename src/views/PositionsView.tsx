import {Activity, Radio} from 'lucide-react';
import React, {useMemo, useState} from 'react';
import {
  EmptyState,
  PageHeader,
  SectionHeader,
  SegmentedTabs,
  StatusIndicator,
} from '../components/ui/WorkspacePrimitives';
import {Lang, translations} from '../i18n/translations';
import {ExecutionEventItem, Mt5Account, TradeItem} from '../types/trading';

interface PositionsViewProps {
  lang: Lang;
  accounts: Mt5Account[];
  trades: TradeItem[];
  executionEvents: ExecutionEventItem[];
  lastLiveSyncAt: string | null;
}

export const PositionsView: React.FC<PositionsViewProps> = ({
  lang,
  accounts,
  trades,
  executionEvents,
  lastLiveSyncAt,
}) => {
  const t = translations[lang].positions;
  const [accountFilter, setAccountFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'PENDING' | 'ALL'>('ACTIVE');

  const accountName = (id: number | null) =>
    accounts.find((a) => a.id === id)?.customName ??
    (id ? `${t.accountPrefix} #${id}` : t.systemLabel);

  const visibleTrades = useMemo(() => {
    return trades.filter((tr) => {
      if (accountFilter !== 'ALL' && tr.accountId !== Number(accountFilter)) return false;
      if (statusFilter === 'ACTIVE') return tr.status === 'OPEN';
      if (statusFilter === 'PENDING') return tr.status === 'PENDING';
      return tr.status === 'OPEN' || tr.status === 'PENDING';
    });
  }, [trades, accountFilter, statusFilter]);

  const floatingNet = useMemo(
    () => visibleTrades.reduce((acc, tr) => acc + tr.profit, 0),
    [visibleTrades],
  );

  const totalLots = useMemo(
    () => visibleTrades.reduce((acc, tr) => acc + tr.volume, 0),
    [visibleTrades],
  );

  return (
    <div className="space-y-5 tcc-panel-enter">
      <PageHeader
        eyebrow={lang === 'es' ? 'Flujo de mercado en vivo' : 'Real-Time Execution Stream'}
        title={t.title}
        subtitle={`${t.subtitle} · ${t.liveStreamBadge}${
          lastLiveSyncAt ? ` (${new Date(lastLiveSyncAt).toLocaleTimeString()})` : ''
        }`}
        actions={
          <>
            <select
              value={accountFilter}
              onChange={(e) => setAccountFilter(e.target.value)}
              className="tcc-input !w-auto min-w-[160px]"
            >
              <option value="ALL">{t.allAccounts}</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.customName}
                </option>
              ))}
            </select>
            <SegmentedTabs
              value={statusFilter}
              onChange={setStatusFilter}
              options={[
                {value: 'ACTIVE', label: t.openTab},
                {value: 'PENDING', label: t.pendingTab},
                {value: 'ALL', label: t.allTab},
              ]}
            />
          </>
        }
      />

      {/* Exposure Summary Strip */}
      <div className="tcc-panel overflow-hidden rounded-2xl">
        <div className="grid grid-cols-3 divide-x divide-slate-200/75 dark:divide-white/[0.06]">
          <div className="p-4">
            <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
              {t.inProgress}
            </div>
            <div className="mt-1 font-mono text-lg font-bold text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
              {visibleTrades.length}
            </div>
          </div>
          <div className="p-4">
            <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
              {lang === 'es' ? 'Volumen total' : 'Total volume'}
            </div>
            <div className="mt-1 font-mono text-lg font-bold text-[#4F46E5] dark:text-[#A5B4FC] tabular-nums">
              {totalLots.toFixed(2)} lots
            </div>
          </div>
          <div className="p-4">
            <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
              {t.floatingTotal}
            </div>
            <div
              className={`mt-1 font-mono text-lg font-bold tabular-nums ${
                floatingNet >= 0
                  ? 'text-[#059669] dark:text-[#34D399]'
                  : 'text-[#DC2626] dark:text-[#F87171]'
              }`}
            >
              {floatingNet >= 0 ? '+' : '-'}${Math.abs(floatingNet).toFixed(2)}
            </div>
          </div>
        </div>
      </div>

      {/* 2-Pane Split Terminal: Live Positions (8 cols) + Execution Trace Rail (4 cols) */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="tcc-panel rounded-2xl p-5 xl:col-span-8">
          <SectionHeader
            icon={<Activity className="h-4 w-4" />}
            title={`${t.inProgress} (${visibleTrades.length})`}
            right={
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[#059669] dark:text-[#34D399]">
                <Radio className="h-3 w-3" />
                {t.liveStreamBadge}
              </span>
            }
          />

          {visibleTrades.length === 0 ? (
            <EmptyState title={t.empty} />
          ) : (
            <>
              <div className="mt-3 hidden overflow-x-auto md:block">
                <table className="w-full min-w-[700px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200/80 text-[11px] uppercase tracking-wider text-[#64748B] dark:border-white/[0.07] dark:text-[#9CA3AF]">
                      <th className="py-2 pr-3 font-medium">{t.colAccount}</th>
                      <th className="py-2 px-3 font-medium">{t.colTicket}</th>
                      <th className="py-2 px-3 font-medium">{t.colSymbol}</th>
                      <th className="py-2 px-3 text-right font-medium">{t.colLots}</th>
                      <th className="py-2 px-3 text-right font-medium">{t.colEntry}</th>
                      <th className="py-2 px-3 text-right font-medium">{t.colSlTp}</th>
                      <th className="py-2 px-3 font-medium">{t.colStatus}</th>
                      <th className="py-2 pl-3 text-right font-medium">{t.colProfit}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                    {visibleTrades.map((tr) => (
                      <tr
                        key={tr.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-[#202A40]/45 transition-colors"
                      >
                        <td className="py-2.5 pr-3 font-medium text-[#0F172A] dark:text-[#E5E7EB]">
                          {accountName(tr.accountId)}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                          #{tr.brokerTicket} · {tr.originTradeUid}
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
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {tr.volume}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {tr.openPrice.toFixed(5)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                          {tr.stopLoss ?? '—'} / {tr.takeProfit ?? '—'}
                        </td>
                        <td className="py-2.5 px-3 text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                          {tr.copyStatus} · {tr.status}
                        </td>
                        <td
                          className={`py-2.5 pl-3 text-right font-mono font-semibold tabular-nums ${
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

              {/* Mobile Card Rows */}
              <div className="mt-3 divide-y divide-slate-200/75 dark:divide-white/[0.06] md:hidden">
                {visibleTrades.map((tr) => (
                  <div key={tr.id} className="py-3 space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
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
                        · {tr.volume}
                      </span>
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
                    <div className="flex items-center justify-between font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                      <span>
                        {accountName(tr.accountId)} · #{tr.brokerTicket}
                      </span>
                      <span>
                        {tr.openPrice.toFixed(5)} · {tr.copyStatus}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>

        {/* Right: Execution Monitor Trace Stream */}
        <div className="tcc-panel rounded-2xl p-5 xl:col-span-4">
          <SectionHeader title={t.monitorTitle} />
          {executionEvents.length === 0 ? (
            <EmptyState title={t.noEvents} />
          ) : (
            <div className="mt-2 max-h-[540px] divide-y divide-slate-200/75 overflow-y-auto pr-1 dark:divide-white/[0.06]">
              {executionEvents.slice(0, 40).map((ev) => {
                const tone =
                  ev.status === 'ACCEPTED' || ev.status === 'DISPATCHED'
                    ? 'positive'
                    : ev.status === 'BLOCKED' || ev.status === 'FAILED'
                      ? 'negative'
                      : 'warning';
                return (
                  <div key={ev.id} className="py-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <StatusIndicator tone={tone} label={`${ev.eventType} · ${ev.status}`} />
                      <span className="font-mono text-[10px] text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                        {new Date(ev.createdAt).toLocaleTimeString()}
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] font-medium text-[#0F172A] dark:text-[#E5E7EB]">
                      {accountName(ev.sourceAccountId)} → {accountName(ev.targetAccountId)}
                    </div>
                    {(ev.errorMessage || ev.details) && (
                      <p className="mt-0.5 text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                        {ev.errorMessage || ev.details}
                      </p>
                    )}
                    <div className="mt-0.5 font-mono text-[10px] text-[#64748B]/75 dark:text-[#9CA3AF]/70">
                      {ev.traceId}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
