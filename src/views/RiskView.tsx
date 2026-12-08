import {Lock, PlayCircle, ShieldCheck, Unlock} from 'lucide-react';
import React, {useEffect, useMemo, useState} from 'react';
import {ConfirmModal} from '../components/ConfirmModal';
import {LightweightChart} from '../components/LightweightChart';
import {
  EmptyState,
  PageHeader,
  SectionHeader,
  StatusIndicator,
} from '../components/ui/WorkspacePrimitives';
import {Lang, ThemeMode, translations} from '../i18n/translations';
import {apiFetch} from '../lib/api';
import {Mt5Account, RiskProfile, TradeItem} from '../types/trading';

interface RiskViewProps {
  lang: Lang;
  theme: ThemeMode;
  accounts: Mt5Account[];
  riskProfiles: RiskProfile[];
  trades?: TradeItem[];
  initialAccountId?: number | null;
  onRefresh: () => Promise<void>;
  onNotify?: (msg: string, kind?: 'success' | 'error') => void;
}

interface SimulationScenario {
  riskPct: number;
  finalBalance: number;
  netReturnPct: number;
  maxDrawdownPct: number;
  maxConsecutiveLosses: number;
  dailyLimitHits: number;
  curve: Array<{tradeIndex: number; date: string; equity: number; drawdownPct: number}>;
}

export const RiskView: React.FC<RiskViewProps> = ({
  lang,
  theme,
  accounts,
  riskProfiles,
  trades = [],
  initialAccountId,
  onRefresh,
  onNotify,
}) => {
  const t = translations[lang].risk;
  const tc = translations[lang].common;

  const [selectedId, setSelectedId] = useState<number>(
    initialAccountId || accounts[0]?.id || 0,
  );
  const [draft, setDraft] = useState<RiskProfile | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [confirmUnlockOpen, setConfirmUnlockOpen] = useState(false);
  const [unlockBusy, setUnlockBusy] = useState(false);

  const [customPct, setCustomPct] = useState('0.75');
  const [simResults, setSimResults] = useState<SimulationScenario[] | null>(null);
  const [simTradesCount, setSimTradesCount] = useState(0);
  const [simLoading, setSimLoading] = useState(false);

  useEffect(() => {
    if (initialAccountId) setSelectedId(initialAccountId);
  }, [initialAccountId]);

  useEffect(() => {
    if (!selectedId && accounts[0]) setSelectedId(accounts[0].id);
  }, [accounts, selectedId]);

  useEffect(() => {
    const found = riskProfiles.find((r) => r.accountId === selectedId) || null;
    setDraft(found ? {...found} : null);
  }, [riskProfiles, selectedId]);

  const selectedAccount = useMemo(
    () => accounts.find((a) => a.id === selectedId) ?? null,
    [accounts, selectedId],
  );

  const accountHealth = useMemo(() => {
    if (!selectedAccount || !draft) return null;
    const base = Math.max(selectedAccount.balance, 1);
    const dailyLossPct =
      selectedAccount.dailyPnl < 0 ? (Math.abs(selectedAccount.dailyPnl) / base) * 100 : 0;
    const ddPct = selectedAccount.currentDrawdownPct;
    const dailyRatio = draft.maxDailyLossPct > 0 ? dailyLossPct / draft.maxDailyLossPct : 0;
    const ddRatio = draft.maxTotalDrawdownPct > 0 ? ddPct / draft.maxTotalDrawdownPct : 0;
    const openCount = trades.filter(
      (tr) => tr.accountId === selectedAccount.id && tr.status === 'OPEN',
    ).length;

    const getLevel = (ratio: number, locked: boolean): 'critical' | 'warning' | 'normal' => {
      if (locked || ratio >= 1) return 'critical';
      if (ratio >= 0.7) return 'warning';
      return 'normal';
    };

    return {
      dailyLossPct,
      dailyRatio,
      dailyLevel: getLevel(dailyRatio, draft.isLocked),
      ddPct,
      ddRatio,
      ddLevel: getLevel(ddRatio, draft.isLocked),
      openCount,
    };
  }, [selectedAccount, draft, trades]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    setSaving(true);
    setMessage('');
    try {
      await apiFetch(`/api/risk/${draft.accountId}`, {
        method: 'PUT',
        body: JSON.stringify(draft),
      });
      setMessage(t.savedMsg);
      onNotify?.(t.savedMsg);
      await onRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error saving profile';
      setMessage(msg);
      onNotify?.(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleUnlock = async () => {
    if (!draft) return;
    setUnlockBusy(true);
    try {
      await apiFetch(`/api/risk/${draft.accountId}/unlock`, {method: 'POST'});
      setConfirmUnlockOpen(false);
      await onRefresh();
      onNotify?.(tc.savedToast);
    } finally {
      setUnlockBusy(false);
    }
  };

  const handleSimulate = async () => {
    setSimLoading(true);
    try {
      const pcts = [0.25, 0.5, 1.0, 1.5, 2.0];
      const custom = Number(customPct);
      if (Number.isFinite(custom) && custom > 0 && !pcts.includes(custom)) {
        pcts.push(custom);
      }
      const res = await apiFetch<{
        tradesAnalyzed: number;
        scenarios: SimulationScenario[];
      }>('/api/risk/simulate', {
        method: 'POST',
        body: JSON.stringify({
          accountId: selectedId || undefined,
          percentages: pcts,
          dailyLossCapPct: draft?.maxDailyLossPct ?? 3.0,
        }),
      });
      setSimResults(res.scenarios);
      setSimTradesCount(res.tradesAnalyzed);
    } finally {
      setSimLoading(false);
    }
  };

  const simChartSeries = (simResults ?? []).slice(0, 4).map((sc, idx) => {
    const palette = ['#4F46E5', '#2563EB', '#FBBF24', '#F87171'];
    return {
      name: `${sc.riskPct}%`,
      color: palette[idx % palette.length],
      data: sc.curve.map((pt) => ({time: pt.date, value: pt.equity})),
    };
  });

  const barColor = (level: 'critical' | 'warning' | 'normal') =>
    level === 'critical'
      ? 'bg-[#DC2626] dark:bg-[#F87171]'
      : level === 'warning'
        ? 'bg-[#D97706] dark:bg-[#FBBF24]'
        : 'bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED]';

  const statusTone = (level: 'critical' | 'warning' | 'normal') =>
    level === 'critical' ? 'negative' : level === 'warning' ? 'warning' : 'positive';

  const statusLabel = (level: 'critical' | 'warning' | 'normal') =>
    level === 'critical'
      ? lang === 'es'
        ? 'Crítico'
        : 'Critical'
      : level === 'warning'
        ? lang === 'es'
          ? 'Advertencia'
          : 'Warning'
        : 'Normal';

  return (
    <div className="space-y-5 tcc-panel-enter">
      <PageHeader
        eyebrow={lang === 'es' ? 'Protección de capital' : 'Capital Guardrails'}
        title={t.title}
        subtitle={t.subtitle}
        actions={
          <>
            <select
              value={selectedId}
              onChange={(e) => setSelectedId(Number(e.target.value))}
              className="tcc-input !w-auto min-w-[200px]"
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.customName} ({a.broker})
                </option>
              ))}
            </select>
            {draft?.isLocked && (
              <button
                type="button"
                onClick={() => setConfirmUnlockOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#FBBF24]/50 bg-[#FBBF24]/15 px-3 py-1.5 text-xs font-medium text-[#92400E] hover:bg-[#FBBF24]/25 dark:text-[#FBBF24] transition-colors"
              >
                <Unlock className="h-3.5 w-3.5" />
                {t.unlock}
              </button>
            )}
          </>
        }
      />

      {/* Individual Account Risk Overview Grid */}
      {accounts.length > 0 && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {accounts.map((acc) => {
            const rp = riskProfiles.find((r) => r.accountId === acc.id);
            const active = acc.id === selectedId;
            const openCnt = trades.filter((tr) => tr.accountId === acc.id && tr.status === 'OPEN').length;
            const riskDollarEst =
              rp && rp.riskMode === 'FIXED_MONEY'
                ? rp.fixedRiskAmount
                : rp
                  ? (acc.balance * rp.riskPercent) / 100
                  : 0;
            return (
              <button
                key={acc.id}
                type="button"
                onClick={() => setSelectedId(acc.id)}
                className={`tcc-panel rounded-2xl p-4 text-left transition-all ${
                  active
                    ? 'ring-1 ring-[#4F46E5] dark:ring-[#A5B4FC]/60'
                    : 'hover:border-[#4F46E5]/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                    {acc.customName}
                  </span>
                  <StatusIndicator
                    tone={rp?.isLocked ? 'negative' : 'positive'}
                    label={rp?.isLocked ? t.locked : t.operational}
                  />
                </div>
                <div className="mt-2 grid grid-cols-3 gap-2 font-mono text-[11px] tabular-nums">
                  <div>
                    <div className="text-[10px] text-[#64748B] dark:text-[#9CA3AF]">
                      {lang === 'es' ? 'Riesgo' : 'Risk'}
                    </div>
                    <div className="font-semibold text-[#4F46E5] dark:text-[#A5B4FC]">
                      {rp ? `${rp.riskPercent}%` : '—'}
                    </div>
                    <div className="text-[10px] text-[#64748B] dark:text-[#9CA3AF]">
                      ${riskDollarEst.toFixed(0)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#64748B] dark:text-[#9CA3AF]">
                      {lang === 'es' ? 'DD / Máx.' : 'DD / Max'}
                    </div>
                    <div className="font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                      {acc.currentDrawdownPct.toFixed(1)}%
                    </div>
                    <div className="text-[10px] text-[#64748B] dark:text-[#9CA3AF]">
                      /{rp?.maxTotalDrawdownPct ?? 10}%
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#64748B] dark:text-[#9CA3AF]">
                      {lang === 'es' ? 'Exposición' : 'Exposure'}
                    </div>
                    <div className="font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                      {openCnt}/{rp?.maxSimultaneousTrades ?? 5}
                    </div>
                    <div className="text-[10px] text-[#64748B] dark:text-[#9CA3AF]">
                      {lang === 'es' ? 'Lím.' : 'Lim.'} {rp?.maxDailyLossPct ?? 5}%
                    </div>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Single-Elevation Live Exposure Strip */}
      {draft && selectedAccount && accountHealth && (
        <div className="tcc-panel overflow-hidden rounded-2xl">
          <div className="grid grid-cols-1 divide-y divide-slate-200/75 dark:divide-white/[0.06] sm:grid-cols-2 lg:grid-cols-4 lg:divide-x lg:divide-y-0">
            <div className="p-4">
              <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                {lang === 'es' ? 'Riesgo configurado' : 'Configured risk'}
              </div>
              <div className="mt-1 font-mono text-lg font-bold text-[#4F46E5] dark:text-[#A5B4FC] tabular-nums">
                {draft.riskMode === 'PERCENT'
                  ? `${draft.riskPercent}%`
                  : draft.riskMode === 'FIXED_MONEY'
                    ? `$${draft.fixedRiskAmount}`
                    : `${draft.riskPercent}x`}
              </div>
              <div className="mt-1 text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                {draft.calcBasis} · {draft.requireStopLoss ? 'SL obligatorio' : 'SL opcional'}
              </div>
            </div>

            <div className="p-4">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#64748B] dark:text-[#9CA3AF]">
                  {lang === 'es' ? 'Pérdida diaria' : 'Daily loss'}
                </span>
                <StatusIndicator
                  tone={statusTone(accountHealth.dailyLevel)}
                  label={statusLabel(accountHealth.dailyLevel)}
                />
              </div>
              <div className="mt-1 font-mono text-lg font-bold text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                {accountHealth.dailyLossPct.toFixed(2)}% / {draft.maxDailyLossPct}%
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-[#202A40]">
                <div
                  style={{width: `${Math.min(100, Math.round(accountHealth.dailyRatio * 100))}%`}}
                  className={`h-full transition-all duration-300 ${barColor(accountHealth.dailyLevel)}`}
                />
              </div>
            </div>

            <div className="p-4">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#64748B] dark:text-[#9CA3AF]">
                  {lang === 'es' ? 'Drawdown actual' : 'Current drawdown'}
                </span>
                <StatusIndicator
                  tone={statusTone(accountHealth.ddLevel)}
                  label={statusLabel(accountHealth.ddLevel)}
                />
              </div>
              <div className="mt-1 font-mono text-lg font-bold text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                {accountHealth.ddPct.toFixed(2)}% / {draft.maxTotalDrawdownPct}%
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-[#202A40]">
                <div
                  style={{width: `${Math.min(100, Math.round(accountHealth.ddRatio * 100))}%`}}
                  className={`h-full transition-all duration-300 ${barColor(accountHealth.ddLevel)}`}
                />
              </div>
            </div>

            <div className="p-4">
              <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                {lang === 'es' ? 'Protección & exposición' : 'Protection & exposure'}
              </div>
              <div className="mt-1.5">
                <StatusIndicator
                  tone={draft.isLocked ? 'negative' : 'positive'}
                  label={draft.isLocked ? t.locked : t.operational}
                />
              </div>
              <div className="mt-2 font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                {accountHealth.openCount}/{draft.maxSimultaneousTrades} ops · {draft.lockMode}
              </div>
            </div>
          </div>
        </div>
      )}

      {!draft ? (
        <div className="tcc-panel rounded-2xl p-6">
          <EmptyState title={t.noAccount} />
        </div>
      ) : (
        /* 2-Column Risk Cockpit */
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          {/* Left: Structured Guardrail Form (7 cols) */}
          <form onSubmit={handleSave} className="tcc-panel space-y-5 rounded-2xl p-5 xl:col-span-7">
            <SectionHeader
              icon={draft.isLocked ? <Lock className="h-4 w-4 text-[#F87171]" /> : <ShieldCheck className="h-4 w-4" />}
              title={`${t.engineStatus}: ${draft.isLocked ? `${t.locked} (${draft.lockMode})` : t.operational}`}
              right={
                <button
                  type="submit"
                  disabled={saving}
                  className="tcc-btn-gradient rounded-lg px-4 py-1.5 text-xs disabled:opacity-50"
                >
                  {saving ? t.saving : t.saveRules}
                </button>
              }
            />

            {message && (
              <div className="rounded-xl border border-[#4F46E5]/35 bg-[#4F46E5]/10 px-3 py-2 text-xs text-[#4F46E5] dark:text-[#A5B4FC]">
                {message}
              </div>
            )}

            {/* Group 1: Position Sizing */}
            <div className="space-y-3">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                {lang === 'es' ? 'Dimensionamiento de posición' : 'Position Sizing'}
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                    {t.riskMode}
                  </label>
                  <select
                    value={draft.riskMode}
                    onChange={(e) =>
                      setDraft({...draft, riskMode: e.target.value as RiskProfile['riskMode']})
                    }
                    className="tcc-input mt-1"
                  >
                    <option value="PERCENT">{t.modePercent}</option>
                    <option value="FIXED_MONEY">{t.modeFixed}</option>
                    <option value="LOT_MULTIPLIER">{t.modeMult}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                    {t.calcBasis}
                  </label>
                  <select
                    value={draft.calcBasis}
                    onChange={(e) =>
                      setDraft({...draft, calcBasis: e.target.value as 'BALANCE' | 'EQUITY'})
                    }
                    className="tcc-input mt-1"
                  >
                    <option value="EQUITY">Equity</option>
                    <option value="BALANCE">Balance</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                    {t.riskPct}
                  </label>
                  <input
                    type="number"
                    step="0.05"
                    value={draft.riskPercent}
                    onChange={(e) => setDraft({...draft, riskPercent: Number(e.target.value)})}
                    className="tcc-input mt-1 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                    {t.fixedMoney}
                  </label>
                  <input
                    type="number"
                    step="1"
                    value={draft.fixedRiskAmount}
                    onChange={(e) =>
                      setDraft({...draft, fixedRiskAmount: Number(e.target.value)})
                    }
                    className="tcc-input mt-1 font-mono"
                  />
                </div>
              </div>
            </div>

            {/* Group 2: Loss & Drawdown Limits */}
            <div className="space-y-3 border-t border-slate-200/75 pt-4 dark:border-white/[0.07]">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                {lang === 'es' ? 'Límites de pérdida y drawdown' : 'Loss & Drawdown Guardrails'}
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                    {t.maxDailyLoss}
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    value={draft.maxDailyLossPct}
                    onChange={(e) =>
                      setDraft({...draft, maxDailyLossPct: Number(e.target.value)})
                    }
                    className="tcc-input mt-1 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                    {t.maxWeeklyLoss}
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    value={draft.maxWeeklyLossPct}
                    onChange={(e) =>
                      setDraft({...draft, maxWeeklyLossPct: Number(e.target.value)})
                    }
                    className="tcc-input mt-1 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                    {t.maxMonthlyLoss}
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    value={draft.maxMonthlyLossPct}
                    onChange={(e) =>
                      setDraft({...draft, maxMonthlyLossPct: Number(e.target.value)})
                    }
                    className="tcc-input mt-1 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                    {t.maxTotalDd}
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    value={draft.maxTotalDrawdownPct}
                    onChange={(e) =>
                      setDraft({...draft, maxTotalDrawdownPct: Number(e.target.value)})
                    }
                    className="tcc-input mt-1 font-mono"
                  />
                </div>
              </div>
            </div>

            {/* Group 3: Execution Throttling */}
            <div className="space-y-3 border-t border-slate-200/75 pt-4 dark:border-white/[0.07]">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                {lang === 'es' ? 'Control de exposición y lotaje' : 'Exposure & Lot Caps'}
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                    {t.maxOpenRisk}
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    value={draft.maxOpenRiskPct}
                    onChange={(e) =>
                      setDraft({...draft, maxOpenRiskPct: Number(e.target.value)})
                    }
                    className="tcc-input mt-1 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                    {t.maxSimTrades}
                  </label>
                  <input
                    type="number"
                    value={draft.maxSimultaneousTrades}
                    onChange={(e) =>
                      setDraft({...draft, maxSimultaneousTrades: Number(e.target.value)})
                    }
                    className="tcc-input mt-1 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                    {t.maxDailyTrades}
                  </label>
                  <input
                    type="number"
                    value={draft.maxTradesPerDay}
                    onChange={(e) =>
                      setDraft({...draft, maxTradesPerDay: Number(e.target.value)})
                    }
                    className="tcc-input mt-1 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                    {t.minMaxLot}
                  </label>
                  <div className="mt-1 flex gap-2">
                    <input
                      type="number"
                      step="0.01"
                      value={draft.minLot}
                      onChange={(e) => setDraft({...draft, minLot: Number(e.target.value)})}
                      className="tcc-input w-1/2 font-mono"
                    />
                    <input
                      type="number"
                      step="0.01"
                      value={draft.maxLot}
                      onChange={(e) => setDraft({...draft, maxLot: Number(e.target.value)})}
                      className="tcc-input w-1/2 font-mono"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Group 4: Safety Enforcement */}
            <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-200/75 pt-4 dark:border-white/[0.07]">
              <div className="flex flex-wrap items-center gap-4 text-xs text-[#0F172A] dark:text-[#E5E7EB]">
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={draft.requireStopLoss}
                    onChange={(e) =>
                      setDraft({...draft, requireStopLoss: e.target.checked})
                    }
                    className="accent-[#4F46E5]"
                  />
                  {t.requireSl}
                </label>
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={draft.marginProtection}
                    onChange={(e) =>
                      setDraft({...draft, marginProtection: e.target.checked})
                    }
                    className="accent-[#4F46E5]"
                  />
                  {t.marginProtect}
                </label>
                <select
                  value={draft.lockMode}
                  onChange={(e) =>
                    setDraft({...draft, lockMode: e.target.value as 'SOFT_LOCK' | 'HARD_LOCK'})
                  }
                  className="tcc-input !w-auto"
                >
                  <option value="SOFT_LOCK">{t.softLock}</option>
                  <option value="HARD_LOCK">{t.hardLock}</option>
                </select>
              </div>
            </div>
          </form>

          {/* Right: Scenario Simulator Workbench (5 cols) */}
          <div className="tcc-panel rounded-2xl p-5 xl:col-span-5 space-y-4">
            <SectionHeader
              title={t.simTitle}
              subtitle={t.simSubtitle}
            />

            <div className="flex items-center gap-2">
              <input
                type="number"
                step="0.05"
                value={customPct}
                onChange={(e) => setCustomPct(e.target.value)}
                placeholder={t.customPctPh}
                className="tcc-input w-28 font-mono"
              />
              <button
                onClick={handleSimulate}
                disabled={simLoading}
                className="tcc-btn-gradient inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs disabled:opacity-50 whitespace-nowrap"
              >
                <PlayCircle className="h-3.5 w-3.5" />
                {simLoading ? t.simulating : t.simulate}
              </button>
            </div>

            <p className="rounded-xl border border-[#FBBF24]/35 bg-[#FBBF24]/10 px-3 py-2 text-[11px] leading-relaxed text-[#92400E] dark:text-[#FBBF24]">
              {t.simNotice}
            </p>

            {simResults ? (
              <div className="space-y-4">
                <p className="text-xs text-[#64748B] dark:text-[#9CA3AF]">
                  {t.tradesAnalyzed}:{' '}
                  <strong className="font-mono text-[#0F172A] dark:text-[#E5E7EB]">
                    {simTradesCount}
                  </strong>
                </p>
                <LightweightChart
                  series={simChartSeries}
                  height={210}
                  theme={theme}
                  emptyTitle={t.emptySimTitle}
                  emptySubtitle={t.emptySimSub}
                />
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200/80 text-[11px] uppercase tracking-wider text-[#64748B] dark:border-white/[0.07] dark:text-[#9CA3AF]">
                        <th className="py-2 pr-2 font-medium">{t.colScenario}</th>
                        <th className="py-2 px-2 text-right font-medium">{t.colSimBalance}</th>
                        <th className="py-2 px-2 text-right font-medium">{t.colReturn}</th>
                        <th className="py-2 pl-2 text-right font-medium">{t.colMaxDd}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                      {simResults.map((s) => (
                        <tr key={s.riskPct}>
                          <td className="py-2 pr-2 font-mono font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                            {s.riskPct}%
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums text-[#0F172A] dark:text-[#E5E7EB]">
                            ${s.finalBalance.toFixed(0)}
                          </td>
                          <td
                            className={`py-2 px-2 text-right font-mono tabular-nums ${
                              s.netReturnPct >= 0
                                ? 'text-[#059669] dark:text-[#34D399]'
                                : 'text-[#DC2626] dark:text-[#F87171]'
                            }`}
                          >
                            {s.netReturnPct >= 0 ? '+' : ''}
                            {s.netReturnPct.toFixed(1)}%
                          </td>
                          <td className="py-2 pl-2 text-right font-mono tabular-nums text-[#D97706] dark:text-[#FBBF24]">
                            {s.maxDrawdownPct.toFixed(1)}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <EmptyState
                icon={<PlayCircle className="h-5 w-5" />}
                title={t.emptySimTitle}
                description={t.emptySimSub}
              />
            )}
          </div>
        </div>
      )}

      <ConfirmModal
        open={confirmUnlockOpen}
        title={tc.confirmUnlockTitle}
        description={tc.confirmUnlockDesc}
        confirmLabel={tc.confirmUnlockAction}
        cancelLabel={tc.confirmCancel}
        tone="warning"
        busy={unlockBusy}
        onCancel={() => setConfirmUnlockOpen(false)}
        onConfirm={handleUnlock}
      />
    </div>
  );
};
