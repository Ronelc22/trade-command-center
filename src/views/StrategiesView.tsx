import {CheckSquare, Layers, Plus, Target, Trash2} from 'lucide-react';
import React, {useMemo, useState} from 'react';
import {
  EmptyState,
  PageHeader,
  SectionHeader,
  SlideDrawer,
} from '../components/ui/WorkspacePrimitives';
import {Lang, translations} from '../i18n/translations';
import {apiFetch} from '../lib/api';
import {computeDeterministicAnalytics} from '../services/analyticsEngine';
import {TradeItem, TradingStrategy} from '../types/trading';

interface StrategiesViewProps {
  lang: Lang;
  strategies: TradingStrategy[];
  trades: TradeItem[];
  onRefresh: () => Promise<void>;
  onNotify?: (msg: string, kind?: 'success' | 'error') => void;
}

export const StrategiesView: React.FC<StrategiesViewProps> = ({
  lang,
  strategies,
  trades,
  onRefresh,
  onNotify,
}) => {
  const t = translations[lang].strategies;
  const tc = translations[lang].common;

  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [targetRiskReward, setTargetRiskReward] = useState('2.0');
  const [preferredTimeframes, setPreferredTimeframes] = useState('');
  const [preferredSymbols, setPreferredSymbols] = useState('');
  const [description, setDescription] = useState('');
  const [rules, setRules] = useState('');
  const [saving, setSaving] = useState(false);

  const [assignStrategy, setAssignStrategy] = useState('');
  const [assignTimeframe, setAssignTimeframe] = useState('');
  const [selectedTradeIds, setSelectedTradeIds] = useState<number[]>([]);
  const [selectedBreakdown, setSelectedBreakdown] = useState<string>('');

  const analytics = useMemo(
    () =>
      computeDeterministicAnalytics(
        trades.map((tr) => ({
          ...tr,
          openedAt: new Date(tr.openedAt),
          closedAt: tr.closedAt ? new Date(tr.closedAt) : null,
        })),
      ),
    [trades],
  );

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      await apiFetch('/api/strategies', {
        method: 'POST',
        body: JSON.stringify({
          name,
          description,
          rules,
          preferredTimeframes,
          preferredSymbols,
          targetRiskReward: Number(targetRiskReward) || 2.0,
        }),
      });
      setName('');
      setDescription('');
      setRules('');
      setPreferredSymbols('');
      setPreferredTimeframes('');
      setCreateOpen(false);
      await onRefresh();
      onNotify?.(tc.savedToast);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : tc.errorToast, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: number) => {
    try {
      await apiFetch(`/api/strategies/${id}`, {method: 'DELETE'});
      await onRefresh();
      onNotify?.(tc.savedToast);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : tc.errorToast, 'error');
    }
  };

  const toggleTrade = (id: number) => {
    setSelectedTradeIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleAssign = async () => {
    const targetName = assignStrategy || strategies[0]?.name || '';
    if (!targetName || selectedTradeIds.length === 0) return;
    try {
      await apiFetch('/api/strategies/assign-trades', {
        method: 'POST',
        body: JSON.stringify({
          strategyName: targetName,
          tradeIds: selectedTradeIds,
          timeframe: assignTimeframe || undefined,
        }),
      });
      setSelectedTradeIds([]);
      await onRefresh();
      onNotify?.(tc.savedToast);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : tc.errorToast, 'error');
    }
  };

  const activeBreakdown =
    analytics.byStrategy.find((s) => s.strategy === selectedBreakdown) ??
    analytics.byStrategy[0];

  return (
    <div className="space-y-5 tcc-panel-enter">
      <PageHeader
        eyebrow={lang === 'es' ? 'Playbooks & Edge' : 'Playbooks & Edge'}
        title={t.title}
        subtitle={t.subtitle}
        actions={
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="tcc-btn-gradient inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            {t.createTitle}
          </button>
        }
      />

      {/* Strategy Performance Comparison */}
      <section className="tcc-panel rounded-2xl overflow-hidden">
        <div className="px-5 pt-4 pb-3">
          <SectionHeader
            icon={<Layers className="h-4 w-4" />}
            title={t.compareTitle}
            subtitle={
              lang === 'es'
                ? 'Haz clic en una estrategia para inspeccionar su desglose por par y temporalidad.'
                : 'Select a strategy row to inspect symbol and timeframe attribution.'
            }
            right={
              <span className="font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                {analytics.byStrategy.length} {lang === 'es' ? 'activas' : 'tracked'}
              </span>
            }
          />
        </div>

        {analytics.byStrategy.length === 0 ? (
          <EmptyState
            icon={<Target className="h-5 w-5" />}
            title={t.empty}
            action={
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="tcc-btn-gradient inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs"
              >
                <Plus className="h-3.5 w-3.5" />
                {t.createTitle}
              </button>
            }
          />
        ) : (
          <>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[760px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-y border-slate-200/80 bg-slate-50/70 text-[10px] font-semibold uppercase tracking-[0.1em] text-[#64748B] dark:border-white/[0.07] dark:bg-[#101421]/60 dark:text-[#9CA3AF]">
                    <th className="py-2.5 pl-5 pr-3">
                      {lang === 'es' ? 'Estrategia' : 'Strategy'}
                    </th>
                    <th className="py-2.5 px-3 text-right">Trades</th>
                    <th className="py-2.5 px-3 text-right">Win Rate</th>
                    <th className="py-2.5 px-3 text-right">Profit Factor</th>
                    <th className="py-2.5 px-3 text-right">Max DD</th>
                    <th className="py-2.5 px-3 text-right">Expectancy</th>
                    <th className="py-2.5 px-3 text-right">
                      {lang === 'es' ? 'Duración Prom' : 'Avg Hold'}
                    </th>
                    <th className="py-2.5 pl-3 pr-5 text-right">PnL Neto</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                  {analytics.byStrategy.map((row) => {
                    const selected = activeBreakdown?.strategy === row.strategy;
                    return (
                      <tr
                        key={row.strategy}
                        onClick={() => setSelectedBreakdown(row.strategy)}
                        className={`cursor-pointer transition-colors ${
                          selected
                            ? 'bg-indigo-50/80 dark:bg-[#202A40]/75'
                            : 'hover:bg-slate-50/80 dark:hover:bg-[#202A40]/40'
                        }`}
                      >
                        <td className="py-3 pl-5 pr-3 font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                          <span className="inline-flex items-center gap-2">
                            {selected && (
                              <span className="h-1.5 w-1.5 rounded-full bg-[#4F46E5] dark:bg-[#A5B4FC]" />
                            )}
                            {row.strategy}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                          {row.trades}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                          {row.winRate}%
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                          {row.profitFactor}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-[#DC2626] dark:text-[#F87171] tabular-nums">
                          ${row.maxDrawdown.toFixed(2)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                          ${row.expectancy.toFixed(2)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                          {row.avgHoldingMinutes}m
                        </td>
                        <td
                          className={`py-3 pl-3 pr-5 text-right font-mono font-semibold tabular-nums ${
                            row.netProfit >= 0
                              ? 'text-[#059669] dark:text-[#34D399]'
                              : 'text-[#DC2626] dark:text-[#F87171]'
                          }`}
                        >
                          {row.netProfit >= 0 ? '+' : '-'}${Math.abs(row.netProfit).toFixed(2)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="divide-y divide-slate-200/70 dark:divide-white/[0.06] md:hidden">
              {analytics.byStrategy.map((row) => {
                const selected = activeBreakdown?.strategy === row.strategy;
                return (
                  <button
                    key={row.strategy}
                    type="button"
                    onClick={() => setSelectedBreakdown(row.strategy)}
                    className={`w-full px-5 py-3.5 text-left transition-colors ${
                      selected ? 'bg-indigo-50/70 dark:bg-[#202A40]/70' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                        {row.strategy}
                      </span>
                      <span
                        className={`font-mono text-xs font-semibold tabular-nums ${
                          row.netProfit >= 0
                            ? 'text-[#059669] dark:text-[#34D399]'
                            : 'text-[#DC2626] dark:text-[#F87171]'
                        }`}
                      >
                        {row.netProfit >= 0 ? '+' : '-'}${Math.abs(row.netProfit).toFixed(2)}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-3 font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                      <span>{row.trades} ops</span>
                      <span>WR {row.winRate}%</span>
                      <span>PF {row.profitFactor}</span>
                      <span>DD ${row.maxDrawdown.toFixed(0)}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </section>

      {/* Master-Detail Split: Inspector & Catalog (5 cols) | Bulk Trade Assignment (7 cols) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="space-y-5 lg:col-span-5">
          {activeBreakdown && (
            <section className="tcc-panel rounded-2xl p-5 space-y-4">
              <SectionHeader
                icon={<Target className="h-4 w-4" />}
                title={`${t.breakdownTitle} · ${activeBreakdown.strategy}`}
                right={
                  <span className="font-mono text-[11px] font-semibold text-[#4F46E5] dark:text-[#A5B4FC]">
                    WR {activeBreakdown.winRate}%
                  </span>
                }
              />

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                <div>
                  <div className="mb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#64748B] dark:text-[#9CA3AF]">
                    {lang === 'es' ? 'Por instrumento' : 'By symbol'}
                  </div>
                  <div className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                    {activeBreakdown.bySymbol.map((s) => (
                      <div
                        key={s.symbol}
                        className="flex items-center justify-between py-2 text-xs"
                      >
                        <div>
                          <div className="font-mono font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                            {s.symbol}
                          </div>
                          <div className="font-mono text-[10px] text-[#64748B] dark:text-[#9CA3AF]">
                            {s.trades} ops · {s.winRate}%
                          </div>
                        </div>
                        <span
                          className={`font-mono font-semibold tabular-nums ${
                            s.netProfit >= 0
                              ? 'text-[#059669] dark:text-[#34D399]'
                              : 'text-[#DC2626] dark:text-[#F87171]'
                          }`}
                        >
                          ${s.netProfit.toFixed(2)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="mb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#64748B] dark:text-[#9CA3AF]">
                    {lang === 'es' ? 'Por temporalidad' : 'By timeframe'}
                  </div>
                  <div className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                    {activeBreakdown.byTimeframe.map((tf) => (
                      <div
                        key={tf.timeframe}
                        className="flex items-center justify-between py-2 text-xs"
                      >
                        <div>
                          <div className="font-mono font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                            {tf.timeframe}
                          </div>
                          <div className="font-mono text-[10px] text-[#64748B] dark:text-[#9CA3AF]">
                            {tf.trades} ops · {tf.winRate}%
                          </div>
                        </div>
                        <span
                          className={`font-mono font-semibold tabular-nums ${
                            tf.netProfit >= 0
                              ? 'text-[#059669] dark:text-[#34D399]'
                              : 'text-[#DC2626] dark:text-[#F87171]'
                          }`}
                        >
                          ${tf.netProfit.toFixed(2)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* Saved Strategies Catalog */}
          <section className="tcc-panel rounded-2xl p-5 space-y-3">
            <SectionHeader
              title={lang === 'es' ? 'Playbooks registrados' : 'Registered playbooks'}
              right={
                <span className="font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                  {strategies.length}
                </span>
              }
            />
            {strategies.length === 0 ? (
              <p className="text-xs text-[#64748B] dark:text-[#9CA3AF] py-3">
                {lang === 'es'
                  ? 'Crea tu primera estrategia desde el botón superior.'
                  : 'Create your first strategy using the button above.'}
              </p>
            ) : (
              <div className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                {strategies.map((st) => (
                  <div
                    key={st.id}
                    className="flex items-start justify-between gap-3 py-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                          {st.name}
                        </span>
                        <span className="font-mono text-[11px] text-[#4F46E5] dark:text-[#A5B4FC]">
                          R:R {st.targetRiskReward}
                        </span>
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                        {st.preferredSymbols || '—'} · {st.preferredTimeframes || '—'}
                      </div>
                      {st.rules && (
                        <p className="mt-1 line-clamp-2 text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                          {st.rules}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDelete(st.id)}
                      aria-label="Delete strategy"
                      className="rounded-lg p-1.5 text-[#64748B] hover:bg-red-50 hover:text-[#DC2626] dark:text-[#9CA3AF] dark:hover:bg-red-500/10 dark:hover:text-[#F87171] transition-colors shrink-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Bulk Assignment Ledger */}
        <section className="tcc-panel rounded-2xl p-5 lg:col-span-7 flex flex-col">
          <SectionHeader
            icon={<CheckSquare className="h-4 w-4" />}
            title={t.assignTitle}
            subtitle={t.unassignedTrades}
            right={
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={assignStrategy || strategies[0]?.name || ''}
                  onChange={(e) => setAssignStrategy(e.target.value)}
                  className="tcc-input !w-auto min-w-[140px]"
                >
                  {strategies.map((s) => (
                    <option key={s.id} value={s.name}>
                      {s.name}
                    </option>
                  ))}
                </select>
                <input
                  value={assignTimeframe}
                  onChange={(e) => setAssignTimeframe(e.target.value)}
                  placeholder="M15"
                  className="tcc-input !w-20 font-mono"
                />
                <button
                  type="button"
                  disabled={selectedTradeIds.length === 0 || strategies.length === 0}
                  onClick={handleAssign}
                  className="tcc-btn-gradient rounded-xl px-3 py-2 text-xs disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  {t.assignBtn} ({selectedTradeIds.length})
                </button>
              </div>
            }
          />

          <div className="mt-3 max-h-[520px] divide-y divide-slate-200/70 overflow-y-auto dark:divide-white/[0.06]">
            {trades.slice(0, 60).map((tr) => {
              const checked = selectedTradeIds.includes(tr.id);
              return (
                <label
                  key={tr.id}
                  className={`flex cursor-pointer items-center justify-between gap-3 px-2 py-2.5 text-xs transition-colors ${
                    checked
                      ? 'bg-indigo-50/70 dark:bg-[#202A40]/60'
                      : 'hover:bg-slate-50/80 dark:hover:bg-[#202A40]/35'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleTrade(tr.id)}
                      className="accent-[#4F46E5] shrink-0"
                    />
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
                    <span className="font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                      #{tr.brokerTicket}
                    </span>
                    {tr.strategyTag && (
                      <span className="truncate text-[11px] text-[#4F46E5] dark:text-[#A5B4FC]">
                        · {tr.strategyTag} {tr.timeframe ? `(${tr.timeframe})` : ''}
                      </span>
                    )}
                  </div>
                  <span
                    className={`font-mono font-semibold tabular-nums shrink-0 ${
                      tr.profit >= 0
                        ? 'text-[#059669] dark:text-[#34D399]'
                        : 'text-[#DC2626] dark:text-[#F87171]'
                    }`}
                  >
                    {tr.profit >= 0 ? '+' : ''}
                    {tr.profit.toFixed(2)}
                  </span>
                </label>
              );
            })}
          </div>
        </section>
      </div>

      {/* Create Strategy Drawer */}
      <SlideDrawer
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={t.createTitle}
        subtitle={
          lang === 'es'
            ? 'Define reglas claras de entrada, gestión y temporalidades objetivo.'
            : 'Define clear entry criteria, target R:R, and preferred sessions.'
        }
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="block text-[11px] font-medium text-[#64748B] dark:text-[#9CA3AF]">
                {t.name}
              </label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="London Breakout"
                className="tcc-input mt-1"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#64748B] dark:text-[#9CA3AF]">
                {t.targetRr}
              </label>
              <input
                type="number"
                step="0.1"
                value={targetRiskReward}
                onChange={(e) => setTargetRiskReward(e.target.value)}
                className="tcc-input mt-1 font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-[#64748B] dark:text-[#9CA3AF]">
                {t.timeframes}
              </label>
              <input
                value={preferredTimeframes}
                onChange={(e) => setPreferredTimeframes(e.target.value)}
                placeholder="M15, H1"
                className="tcc-input mt-1"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#64748B] dark:text-[#9CA3AF]">
                {t.symbols}
              </label>
              <input
                value={preferredSymbols}
                onChange={(e) => setPreferredSymbols(e.target.value)}
                placeholder="XAUUSD, EURUSD"
                className="tcc-input mt-1"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-[#64748B] dark:text-[#9CA3AF]">
              {t.description}
            </label>
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="tcc-input mt-1"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-[#64748B] dark:text-[#9CA3AF]">
              {t.rules}
            </label>
            <textarea
              rows={5}
              value={rules}
              onChange={(e) => setRules(e.target.value)}
              className="tcc-input mt-1"
            />
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-slate-200/80 pt-4 dark:border-white/[0.07]">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="tcc-btn-secondary rounded-xl px-4 py-2 text-xs"
            >
              {tc.confirmCancel}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="tcc-btn-gradient inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              {t.save}
            </button>
          </div>
        </form>
      </SlideDrawer>
    </div>
  );
};
