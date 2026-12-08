import {HeartPulse, Plus, Trash2} from 'lucide-react';
import React, {useMemo, useState} from 'react';
import {
  EmptyState,
  PageHeader,
  SectionHeader,
} from '../components/ui/WorkspacePrimitives';
import {Lang, translations} from '../i18n/translations';
import {apiFetch} from '../lib/api';
import {computeDeterministicAnalytics} from '../services/analyticsEngine';
import {EmotionalLogItem, Mt5Account, TradeItem} from '../types/trading';

interface EmotionsViewProps {
  lang: Lang;
  accounts: Mt5Account[];
  trades: TradeItem[];
  emotionalLogs: EmotionalLogItem[];
  onRefresh: () => Promise<void>;
  onNotify?: (msg: string, kind?: 'success' | 'error') => void;
}

export const EmotionsView: React.FC<EmotionsViewProps> = ({
  lang,
  accounts,
  trades,
  emotionalLogs,
  onRefresh,
  onNotify,
}) => {
  const t = translations[lang].emotions;
  const tc = translations[lang].common;

  const [accountId, setAccountId] = useState<string>('');
  const [tradeId, setTradeId] = useState<string>('');
  const [emotionBefore, setEmotionBefore] = useState<string>('CALM');
  const [emotionAfter, setEmotionAfter] = useState<string>('NEUTRAL');
  const [confidence, setConfidence] = useState<number>(7);
  const [focus, setFocus] = useState<number>(7);
  const [stress, setStress] = useState<number>(3);
  const [impulsivity, setImpulsivity] = useState<number>(2);
  const [entryReason, setEntryReason] = useState('');
  const [exitReason, setExitReason] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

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
    setSaving(true);
    try {
      await apiFetch('/api/emotions', {
        method: 'POST',
        body: JSON.stringify({
          accountId: accountId ? Number(accountId) : null,
          tradeId: tradeId ? Number(tradeId) : null,
          emotionBefore,
          emotionAfter,
          confidenceLevel: confidence,
          focusLevel: focus,
          stressLevel: stress,
          impulsivityLevel: impulsivity,
          entryReason,
          exitReason,
          notes,
        }),
      });
      setEntryReason('');
      setExitReason('');
      setNotes('');
      setTradeId('');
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
      await apiFetch(`/api/emotions/${id}`, {method: 'DELETE'});
      await onRefresh();
      onNotify?.(tc.savedToast);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : tc.errorToast, 'error');
    }
  };

  const accountName = (id: number | null) =>
    id ? accounts.find((a) => a.id === id)?.customName ?? `#${id}` : 'General';

  return (
    <div className="space-y-5 tcc-panel-enter">
      <PageHeader
        eyebrow={lang === 'es' ? 'Psicología del trader' : 'Behavioral Discipline'}
        title={t.title}
        subtitle={t.subtitle}
      />

      {/* Rule Compliance Comparison Strip + Emotion Correlation Table */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="tcc-panel overflow-hidden rounded-2xl lg:col-span-4">
          <div className="p-5 pb-3">
            <SectionHeader title={t.ruleCompareTitle} />
          </div>
          <div className="grid grid-cols-1 divide-y divide-slate-200/75 border-t border-slate-200/75 dark:divide-white/[0.06] dark:border-white/[0.07]">
            <div className="p-4">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[#0F172A] dark:text-[#E5E7EB]">
                  {t.ruleFollowed}
                </span>
                <span className="font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                  {analytics.emotionalCorrelation.ruleFollowed.trades} ops ·{' '}
                  {analytics.emotionalCorrelation.ruleFollowed.winRate}% WR
                </span>
              </div>
              <div
                className={`mt-1 font-mono text-xl font-bold tabular-nums ${
                  analytics.emotionalCorrelation.ruleFollowed.netProfit >= 0
                    ? 'text-[#059669] dark:text-[#34D399]'
                    : 'text-[#DC2626] dark:text-[#F87171]'
                }`}
              >
                {analytics.emotionalCorrelation.ruleFollowed.netProfit >= 0 ? '+' : '-'}$
                {Math.abs(analytics.emotionalCorrelation.ruleFollowed.netProfit).toFixed(2)}
              </div>
            </div>
            <div className="p-4">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[#0F172A] dark:text-[#E5E7EB]">
                  {t.ruleBroken}
                </span>
                <span className="font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                  {analytics.emotionalCorrelation.ruleBroken.trades} ops ·{' '}
                  {analytics.emotionalCorrelation.ruleBroken.winRate}% WR
                </span>
              </div>
              <div
                className={`mt-1 font-mono text-xl font-bold tabular-nums ${
                  analytics.emotionalCorrelation.ruleBroken.netProfit >= 0
                    ? 'text-[#059669] dark:text-[#34D399]'
                    : 'text-[#DC2626] dark:text-[#F87171]'
                }`}
              >
                {analytics.emotionalCorrelation.ruleBroken.netProfit >= 0 ? '+' : '-'}$
                {Math.abs(analytics.emotionalCorrelation.ruleBroken.netProfit).toFixed(2)}
              </div>
            </div>
          </div>
        </div>

        <div className="tcc-panel rounded-2xl p-5 lg:col-span-8">
          <SectionHeader title={t.correlationTitle} />
          {analytics.emotionalCorrelation.byEmotionBefore.length === 0 ? (
            <EmptyState title={t.noCorr} />
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200/80 text-[11px] uppercase tracking-wider text-[#64748B] dark:border-white/[0.07] dark:text-[#9CA3AF]">
                    <th className="py-2 pr-3 font-medium">Estado</th>
                    <th className="py-2 px-3 text-right font-medium">Ops</th>
                    <th className="py-2 px-3 text-right font-medium">Win Rate</th>
                    <th className="py-2 px-3 text-right font-medium">{t.stress}</th>
                    <th className="py-2 px-3 text-right font-medium">{t.impulsivity}</th>
                    <th className="py-2 pl-3 text-right font-medium">PnL Neto</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                  {analytics.emotionalCorrelation.byEmotionBefore.map((row) => (
                    <tr key={row.emotion}>
                      <td className="py-2 pr-3 font-mono font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                        {row.emotion}
                      </td>
                      <td className="py-2 px-3 text-right font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                        {row.trades}
                      </td>
                      <td className="py-2 px-3 text-right font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                        {row.winRate}%
                      </td>
                      <td className="py-2 px-3 text-right font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                        {row.avgStress}/10
                      </td>
                      <td className="py-2 px-3 text-right font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                        {row.avgImpulsivity}/10
                      </td>
                      <td
                        className={`py-2 pl-3 text-right font-mono font-semibold tabular-nums ${
                          row.netProfit >= 0
                            ? 'text-[#059669] dark:text-[#34D399]'
                            : 'text-[#DC2626] dark:text-[#F87171]'
                        }`}
                      >
                        {row.netProfit >= 0 ? '+' : '-'}${Math.abs(row.netProfit).toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Composer + Psychological Timeline */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <form onSubmit={handleCreate} className="tcc-panel space-y-4 rounded-2xl p-5 lg:col-span-5">
          <SectionHeader icon={<HeartPulse className="h-4 w-4" />} title={t.newLog} />

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                {t.account}
              </label>
              <select
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                className="tcc-input mt-1"
              >
                <option value="">{t.noTrade}</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.customName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                {t.linkedTrade}
              </label>
              <select
                value={tradeId}
                onChange={(e) => setTradeId(e.target.value)}
                className="tcc-input mt-1"
              >
                <option value="">{t.noTrade}</option>
                {trades.slice(0, 60).map((tr) => (
                  <option key={tr.id} value={tr.id}>
                    {tr.symbol} {tr.direction} #{tr.brokerTicket} ({tr.profit >= 0 ? '+' : ''}
                    {tr.profit.toFixed(2)})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                {t.emotionBefore}
              </label>
              <select
                value={emotionBefore}
                onChange={(e) => setEmotionBefore(e.target.value)}
                className="tcc-input mt-1"
              >
                {t.states.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                {t.emotionAfter}
              </label>
              <select
                value={emotionAfter}
                onChange={(e) => setEmotionAfter(e.target.value)}
                className="tcc-input mt-1"
              >
                {t.states.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="flex justify-between text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                <span>{t.confidence}</span>
                <span className="font-mono tabular-nums">{confidence}/10</span>
              </div>
              <input
                type="range"
                min={1}
                max={10}
                value={confidence}
                onChange={(e) => setConfidence(Number(e.target.value))}
                className="mt-1 w-full accent-[#4F46E5]"
              />
            </div>
            <div>
              <div className="flex justify-between text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                <span>{t.focus}</span>
                <span className="font-mono tabular-nums">{focus}/10</span>
              </div>
              <input
                type="range"
                min={1}
                max={10}
                value={focus}
                onChange={(e) => setFocus(Number(e.target.value))}
                className="mt-1 w-full accent-[#4F46E5]"
              />
            </div>
            <div>
              <div className="flex justify-between text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                <span>{t.stress}</span>
                <span className="font-mono tabular-nums">{stress}/10</span>
              </div>
              <input
                type="range"
                min={1}
                max={10}
                value={stress}
                onChange={(e) => setStress(Number(e.target.value))}
                className="mt-1 w-full accent-[#F87171]"
              />
            </div>
            <div>
              <div className="flex justify-between text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                <span>{t.impulsivity}</span>
                <span className="font-mono tabular-nums">{impulsivity}/10</span>
              </div>
              <input
                type="range"
                min={1}
                max={10}
                value={impulsivity}
                onChange={(e) => setImpulsivity(Number(e.target.value))}
                className="mt-1 w-full accent-[#F87171]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                {t.entryReason}
              </label>
              <input
                value={entryReason}
                onChange={(e) => setEntryReason(e.target.value)}
                className="tcc-input mt-1"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                {t.exitReason}
              </label>
              <input
                value={exitReason}
                onChange={(e) => setExitReason(e.target.value)}
                className="tcc-input mt-1"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
              {t.notes}
            </label>
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="tcc-input mt-1"
            />
          </div>

          <button
            type="submit"
            disabled={saving}
            className="tcc-btn-gradient inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-xs disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            {t.saveLog}
          </button>
        </form>

        <div className="tcc-panel rounded-2xl p-5 lg:col-span-7">
          <SectionHeader title={t.historyTitle} />
          {emotionalLogs.length === 0 ? (
            <EmptyState title={t.empty} />
          ) : (
            <div className="mt-2 divide-y divide-slate-200/75 dark:divide-white/[0.06]">
              {emotionalLogs.map((log) => (
                <div key={log.id} className="py-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-medium text-[#0F172A] dark:text-[#E5E7EB]">
                      <span className="font-mono font-semibold text-[#4F46E5] dark:text-[#A5B4FC]">
                        {log.emotionBefore}
                      </span>{' '}
                      → <span className="font-mono">{log.emotionAfter}</span>{' '}
                      <span className="text-[#64748B] dark:text-[#9CA3AF]">
                        · {accountName(log.accountId)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                        {new Date(log.loggedAt).toLocaleString()}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleDelete(log.id)}
                        className="rounded-lg p-1 text-[#64748B] hover:text-[#DC2626] dark:text-[#9CA3AF] dark:hover:text-[#F87171] transition-colors"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-3 font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                    <span>
                      {t.confidence}: {log.confidenceLevel}/10
                    </span>
                    <span>
                      {t.focus}: {log.focusLevel}/10
                    </span>
                    <span>
                      {t.stress}: {log.stressLevel}/10
                    </span>
                    <span>
                      {t.impulsivity}: {log.impulsivityLevel}/10
                    </span>
                  </div>
                  {(log.entryReason || log.exitReason) && (
                    <div className="mt-1.5 text-[#0F172A] dark:text-[#E5E7EB]">
                      {log.entryReason && (
                        <span>
                          <strong>{t.entryReason}:</strong> {log.entryReason}
                        </span>
                      )}
                      {log.entryReason && log.exitReason && ' · '}
                      {log.exitReason && (
                        <span>
                          <strong>{t.exitReason}:</strong> {log.exitReason}
                        </span>
                      )}
                    </div>
                  )}
                  {log.notes && (
                    <p className="mt-1 text-[#64748B] dark:text-[#9CA3AF]">{log.notes}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
