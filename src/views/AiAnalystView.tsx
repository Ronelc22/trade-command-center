import {BrainCircuit, MessageSquare, Send, ShieldCheck, Sparkles} from 'lucide-react';
import React, {useMemo, useState} from 'react';
import {
  EmptyState,
  PageHeader,
  SectionHeader,
  SegmentedTabs,
} from '../components/ui/WorkspacePrimitives';
import {Lang, translations} from '../i18n/translations';
import {apiFetch} from '../lib/api';
import {computeDeterministicAnalytics} from '../services/analyticsEngine';
import {Mt5Account, TradeItem} from '../types/trading';

interface AiAnalystViewProps {
  lang: Lang;
  accounts: Mt5Account[];
  trades: TradeItem[];
}

type Mode =
  | 'DAILY_REVIEW'
  | 'WEEKLY_REVIEW'
  | 'MONTHLY_REVIEW'
  | 'PERFORMANCE_COACH'
  | 'RISK_INTELLIGENCE'
  | 'QA';

type CoachHorizon = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'SESSION';

interface CoachMsg {
  role: 'user' | 'coach';
  text: string;
  ts: string;
}

export const AiAnalystView: React.FC<AiAnalystViewProps> = ({lang, accounts, trades}) => {
  const t = translations[lang].ai;

  const [tab, setTab] = useState<'ANALYST' | 'COACH'>('ANALYST');
  const [accountId, setAccountId] = useState('ALL');
  const [periodDays, setPeriodDays] = useState('30');

  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{
    report: string;
    periodLabel: string;
    tradesEvaluated: number;
    generatedAt: string;
    mode?: string;
  } | null>(null);
  const [historyList, setHistoryList] = useState<
    Array<{
      mode: string;
      report: string;
      periodLabel: string;
      tradesEvaluated: number;
      generatedAt: string;
    }>
  >([]);

  const [coachHorizon, setCoachHorizon] = useState<CoachHorizon>('WEEKLY');
  const [coachInput, setCoachInput] = useState('');
  const [coachLoading, setCoachLoading] = useState(false);
  const [coachMessages, setCoachMessages] = useState<CoachMsg[]>([]);

  const diagnostics = useMemo(() => {
    const cutoff = Date.now() - Number(periodDays) * 86_400_000;
    const filtered = trades.filter((tr) => {
      if (accountId !== 'ALL' && tr.accountId !== Number(accountId)) return false;
      return new Date(tr.openedAt).getTime() >= cutoff;
    });
    return computeDeterministicAnalytics(
      filtered.map((tr) => ({
        ...tr,
        openedAt: new Date(tr.openedAt),
        closedAt: tr.closedAt ? new Date(tr.closedAt) : null,
      })),
    ).behavioralDiagnostics;
  }, [trades, accountId, periodDays]);

  const runAnalysis = async (mode: Mode, customQuestion?: string) => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<{
        report: string;
        periodLabel: string;
        tradesEvaluated: number;
        generatedAt: string;
      }>('/api/ai/analyze', {
        method: 'POST',
        body: JSON.stringify({
          mode,
          question: customQuestion ?? question,
          accountId,
          periodDays: Number(periodDays),
          language: lang,
        }),
      });
      const enriched = {...res, mode};
      setResult(enriched);
      setHistoryList((prev) => [enriched, ...prev.slice(0, 5)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI analysis failed');
    } finally {
      setLoading(false);
    }
  };

  const sendCoachMessage = async (msgText: string) => {
    const trimmed = msgText.trim();
    if (!trimmed) return;
    setCoachLoading(true);
    setError('');
    const nextUserMsg: CoachMsg = {role: 'user', text: trimmed, ts: new Date().toISOString()};
    const historySnapshot = [...coachMessages, nextUserMsg];
    setCoachMessages(historySnapshot);
    setCoachInput('');

    try {
      const res = await apiFetch<{
        reply: string;
        tradesEvaluated: number;
        generatedAt: string;
      }>('/api/ai/coach', {
        method: 'POST',
        body: JSON.stringify({
          message: trimmed,
          horizon: coachHorizon,
          history: coachMessages.slice(-8).map((m) => ({role: m.role, text: m.text})),
          accountId,
          periodDays: Number(periodDays),
          language: lang,
        }),
      });
      setCoachMessages((prev) => [
        ...prev,
        {role: 'coach', text: res.reply, ts: res.generatedAt},
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI Coach failed');
    } finally {
      setCoachLoading(false);
    }
  };

  return (
    <div className="space-y-5 tcc-panel-enter">
      <PageHeader
        eyebrow={lang === 'es' ? 'Inteligencia de ejecución' : 'Execution Intelligence'}
        title={t.title}
        subtitle={t.subtitle}
        actions={
          <>
            <SegmentedTabs
              value={tab}
              onChange={setTab}
              options={[
                {value: 'ANALYST', label: t.tabAnalyst, icon: <BrainCircuit className="h-3.5 w-3.5" />},
                {value: 'COACH', label: t.tabCoach, icon: <MessageSquare className="h-3.5 w-3.5" />},
              ]}
            />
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
              value={periodDays}
              onChange={(e) => setPeriodDays(e.target.value)}
              className="tcc-input !w-auto min-w-[110px]"
            >
              <option value="1">{t.d1}</option>
              <option value="7">{t.d7}</option>
              <option value="30">{t.d30}</option>
              <option value="90">{t.d90}</option>
            </select>
          </>
        }
      />

      {error && (
        <div className="rounded-xl border border-[#F87171]/45 bg-[#F87171]/10 px-4 py-2.5 text-xs text-[#DC2626] dark:text-[#F87171]">
          {error}
        </div>
      )}

      {/* 12-Col AI Workstation Split */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left Diagnostics & Mode Rail (4 cols) */}
        <aside className="space-y-4 lg:col-span-4">
          <div className="tcc-panel rounded-2xl p-5">
            <SectionHeader
              title={lang === 'es' ? 'Diagnóstico de conducta' : 'Behavioral signals'}
            />
            <div className="mt-3 mb-3 space-y-2 rounded-xl border border-slate-200/75 bg-slate-50/70 p-3 dark:border-white/[0.07] dark:bg-[#090B12]/60">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[#64748B] dark:text-[#9CA3AF]">
                  {t.sigConsistency}
                </span>
                <span className="font-mono font-bold text-[#4F46E5] dark:text-[#A5B4FC] tabular-nums">
                  {diagnostics.consistencyScore}/100
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-[#202A40]">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED] transition-all duration-300"
                  style={{width: `${Math.min(100, Math.max(4, diagnostics.consistencyScore))}%`}}
                />
              </div>
            </div>
            <div className="divide-y divide-slate-200/75 text-xs dark:divide-white/[0.06]">
              <div className="flex items-center justify-between py-2.5">
                <span className="text-[#64748B] dark:text-[#9CA3AF]">{t.sigGoodLoss}</span>
                <span className="font-mono font-semibold text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                  {diagnostics.goodProcessLossCount}
                </span>
              </div>
              <div className="flex items-center justify-between py-2.5">
                <span className="text-[#64748B] dark:text-[#9CA3AF]">{t.sigBadWin}</span>
                <span className="font-mono font-semibold text-[#DC2626] dark:text-[#F87171] tabular-nums">
                  {diagnostics.badProcessWinCount}
                </span>
              </div>
              <div className="flex items-center justify-between py-2.5">
                <span className="text-[#64748B] dark:text-[#9CA3AF]">{t.sigLotEsc}</span>
                <span className="font-mono font-semibold text-[#DC2626] dark:text-[#F87171] tabular-nums">
                  {diagnostics.lotEscalationAfterLossCount}
                </span>
              </div>
              <div className="flex items-center justify-between py-2.5">
                <span className="text-[#64748B] dark:text-[#9CA3AF]">{t.sigOutStrat}</span>
                <span className="font-mono font-semibold text-[#D97706] dark:text-[#FBBF24] tabular-nums">
                  {diagnostics.outOfStrategyCount}
                </span>
              </div>
            </div>
          </div>

          {historyList.length > 0 && tab === 'ANALYST' && (
            <div className="tcc-panel rounded-2xl p-5">
              <SectionHeader
                title={lang === 'es' ? 'Historial de consultas' : 'Query History'}
              />
              <div className="mt-2 space-y-1.5">
                {historyList.map((item, i) => (
                  <button
                    key={`${item.generatedAt}-${i}`}
                    type="button"
                    onClick={() => setResult(item)}
                    className="flex w-full items-center justify-between rounded-lg border border-slate-200/75 px-2.5 py-2 text-left text-[11px] hover:border-[#4F46E5]/40 dark:border-white/[0.07] dark:bg-[#090B12]/50 transition-colors"
                  >
                    <span className="font-medium text-[#0F172A] dark:text-[#E5E7EB] truncate">
                      {item.mode} · {item.tradesEvaluated} trades
                    </span>
                    <span className="font-mono text-[10px] text-[#64748B] dark:text-[#9CA3AF] shrink-0">
                      {new Date(item.generatedAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {tab === 'ANALYST' ? (
            <div className="tcc-panel rounded-2xl p-5">
              <SectionHeader
                icon={<Sparkles className="h-4 w-4" />}
                title={lang === 'es' ? 'Auditorías rápidas' : 'Quick Audits'}
              />
              <div className="mt-2 divide-y divide-slate-200/75 dark:divide-white/[0.06]">
                {t.modes.map(([mode, title, desc]) => (
                  <button
                    key={mode}
                    type="button"
                    disabled={loading}
                    onClick={() => runAnalysis(mode)}
                    className="block w-full py-3 text-left hover:bg-slate-50/75 dark:hover:bg-[#202A40]/45 px-1.5 rounded-lg transition-colors disabled:opacity-50"
                  >
                    <div className="text-xs font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                      {title}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                      {desc}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="tcc-panel rounded-2xl p-5 space-y-3.5">
              <SectionHeader
                icon={<ShieldCheck className="h-4 w-4" />}
                title={lang === 'es' ? 'Horizonte del Coach' : 'Coach Horizon'}
              />
              <p className="text-[11px] leading-relaxed text-[#64748B] dark:text-[#9CA3AF]">
                {t.coachIntro}
              </p>
              <select
                value={coachHorizon}
                onChange={(e) => setCoachHorizon(e.target.value as CoachHorizon)}
                className="tcc-input"
              >
                {t.horizons.map(([val, label]) => (
                  <option key={val} value={val}>
                    {label}
                  </option>
                ))}
              </select>
              <div className="space-y-1.5 pt-1">
                {t.coachPrompts.map((p) => (
                  <button
                    key={p}
                    type="button"
                    disabled={coachLoading}
                    onClick={() => sendCoachMessage(p)}
                    className="tcc-btn-secondary w-full rounded-lg px-3 py-2 text-left text-xs disabled:opacity-50"
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
          )}
        </aside>

        {/* Right Main Stage (8 cols) */}
        <section className="lg:col-span-8">
          {tab === 'ANALYST' ? (
            <div className="tcc-panel rounded-2xl p-5 space-y-5">
              <SectionHeader title={t.qaTitle} />
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (question.trim()) runAnalysis('QA', question);
                }}
                className="flex flex-wrap gap-2"
              >
                <input
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder={t.qaPh}
                  className="tcc-input flex-1 min-w-[220px]"
                />
                <button
                  type="submit"
                  disabled={loading || !question.trim()}
                  className="tcc-btn-gradient inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs disabled:opacity-50 whitespace-nowrap"
                >
                  <Send className="h-3.5 w-3.5" />
                  {t.analyze}
                </button>
              </form>

              <div className="flex flex-wrap gap-1.5">
                {t.presets.map((q) => (
                  <button
                    key={q}
                    disabled={loading}
                    onClick={() => {
                      setQuestion(q);
                      runAnalysis('QA', q);
                    }}
                    className="tcc-btn-secondary rounded-lg px-2.5 py-1.5 text-[11px] text-left"
                  >
                    {q}
                  </button>
                ))}
              </div>

              <div className="border-t border-slate-200/75 pt-4 dark:border-white/[0.07]">
                {loading ? (
                  <div className="flex items-center gap-3 py-10 text-xs text-[#64748B] dark:text-[#9CA3AF]">
                    <BrainCircuit className="h-5 w-5 text-[#4F46E5] dark:text-[#A5B4FC]" />
                    {t.loading}
                  </div>
                ) : result ? (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#64748B] dark:text-[#9CA3AF]">
                      <span>
                        {t.period}:{' '}
                        <strong className="text-[#0F172A] dark:text-[#E5E7EB]">
                          {result.periodLabel}
                        </strong>{' '}
                        · {t.evaluated}:{' '}
                        <strong className="font-mono text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                          {result.tradesEvaluated}
                        </strong>
                      </span>
                      <span className="font-mono text-[11px]">
                        {new Date(result.generatedAt).toLocaleString()}
                      </span>
                    </div>
                    <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-4 whitespace-pre-wrap text-xs leading-relaxed text-[#0F172A] dark:border-white/[0.07] dark:bg-[#101421] dark:text-[#E5E7EB]">
                      {result.report}
                    </div>
                  </div>
                ) : (
                  <EmptyState
                    icon={<BrainCircuit className="h-5 w-5" />}
                    title={t.placeholder}
                  />
                )}
              </div>
            </div>
          ) : (
            <div className="tcc-panel flex h-full min-h-[540px] flex-col rounded-2xl p-5">
              <SectionHeader
                icon={<MessageSquare className="h-4 w-4" />}
                title={t.tabCoach}
                subtitle={t.horizons.find(([v]) => v === coachHorizon)?.[1]}
              />

              <div className="my-4 flex-1 space-y-3 overflow-y-auto rounded-xl border border-slate-200/75 bg-slate-50/70 p-4 dark:border-white/[0.07] dark:bg-[#101421]">
                {coachMessages.length === 0 ? (
                  <EmptyState
                    icon={<MessageSquare className="h-5 w-5" />}
                    title={t.coachPlaceholder}
                  />
                ) : (
                  coachMessages.map((msg, idx) => (
                    <div
                      key={idx}
                      className={`rounded-xl p-3.5 text-xs leading-relaxed ${
                        msg.role === 'user'
                          ? 'tcc-btn-gradient ml-auto max-w-[82%]'
                          : 'border border-slate-200/80 bg-white mr-auto max-w-[90%] text-[#0F172A] dark:border-white/[0.08] dark:bg-[#171D2D] dark:text-[#E5E7EB]'
                      }`}
                    >
                      <div className="mb-1 font-mono text-[10px] opacity-75">
                        {msg.role === 'user' ? 'Trader' : 'AI Coach'} ·{' '}
                        {new Date(msg.ts).toLocaleTimeString()}
                      </div>
                      <div className="whitespace-pre-wrap">{msg.text}</div>
                    </div>
                  ))
                )}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  sendCoachMessage(coachInput);
                }}
                className="flex gap-2"
              >
                <input
                  value={coachInput}
                  onChange={(e) => setCoachInput(e.target.value)}
                  placeholder={t.coachPlaceholder}
                  className="tcc-input flex-1"
                />
                <button
                  type="submit"
                  disabled={coachLoading || !coachInput.trim()}
                  className="tcc-btn-gradient inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs disabled:opacity-50 whitespace-nowrap"
                >
                  <Send className="h-3.5 w-3.5" />
                  {t.coachSend}
                </button>
              </form>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
