import {ArrowDownUp, Check, Copy, Plus, RefreshCw, Trash2, Wallet, X} from 'lucide-react';
import React, {useMemo, useState} from 'react';
import {ConfirmModal} from '../components/ConfirmModal';
import {
  EmptyState,
  PageHeader,
  SectionHeader,
  SlideDrawer,
  StatusIndicator,
} from '../components/ui/WorkspacePrimitives';
import {Lang, translations} from '../i18n/translations';
import {apiFetch} from '../lib/api';
import {CapitalMovement, Mt5Account} from '../types/trading';

interface AccountsViewProps {
  lang: Lang;
  accounts: Mt5Account[];
  capitalMovements: CapitalMovement[];
  onRefresh: () => Promise<void>;
  onNotify?: (msg: string, kind?: 'success' | 'error') => void;
}

export const AccountsView: React.FC<AccountsViewProps> = ({
  lang,
  accounts,
  capitalMovements,
  onRefresh,
  onNotify,
}) => {
  const t = translations[lang].accounts;
  const tc = translations[lang].common;

  const [showCreate, setShowCreate] = useState(false);
  const [showCapital, setShowCapital] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(accounts[0]?.id ?? null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [newTokenBanner, setNewTokenBanner] = useState<{name: string; token: string} | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);
  const [compareIds, setCompareIds] = useState<number[]>([]);
  const [deleteTarget, setDeleteTarget] = useState<Mt5Account | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [form, setForm] = useState({
    customName: '',
    broker: '',
    accountNumber: '',
    server: '',
    accountType: 'DEMO',
    marginMode: 'HEDGING',
    currency: 'USD',
    executionEnv: 'PC',
    initialBalance: '10000',
  });

  const [capAccountId, setCapAccountId] = useState<string>(String(accounts[0]?.id || ''));
  const [capType, setCapType] = useState<'DEPOSIT' | 'WITHDRAWAL'>('DEPOSIT');
  const [capAmount, setCapAmount] = useState('');
  const [capNote, setCapNote] = useState('');

  const selectedAccount = useMemo(
    () => accounts.find((a) => a.id === selectedId) ?? accounts[0] ?? null,
    [accounts, selectedId],
  );

  const portfolioTotals = useMemo(() => {
    const balance = accounts.reduce((s, a) => s + a.balance, 0);
    const equity = accounts.reduce((s, a) => s + a.equity, 0);
    const connected = accounts.filter((a) => a.connectionStatus === 'CONNECTED').length;
    return {balance, equity, connected};
  }, [accounts]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      const res = await apiFetch<{account: Mt5Account; agentToken: string}>('/api/accounts', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          initialBalance: Number(form.initialBalance) || 0,
        }),
      });
      setNewTokenBanner({name: res.account.customName, token: res.agentToken});
      setSelectedId(res.account.id);
      setForm({
        customName: '',
        broker: '',
        accountNumber: '',
        server: '',
        accountType: 'DEMO',
        marginMode: 'HEDGING',
        currency: 'USD',
        executionEnv: 'PC',
        initialBalance: '10000',
      });
      setShowCreate(false);
      await onRefresh();
      onNotify?.(tc.savedToast);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error creating account';
      setError(msg);
      onNotify?.(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRotateToken = async (acc: Mt5Account) => {
    try {
      const res = await apiFetch<{account: Mt5Account; newAgentToken?: string}>(
        `/api/accounts/${acc.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({rotateToken: true}),
        },
      );
      if (res.newAgentToken) {
        setNewTokenBanner({name: acc.customName, token: res.newAgentToken});
      }
      await onRefresh();
      onNotify?.(tc.savedToast);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : tc.errorToast, 'error');
    }
  };

  const handleToggleActive = async (acc: Mt5Account) => {
    try {
      await apiFetch(`/api/accounts/${acc.id}`, {
        method: 'PATCH',
        body: JSON.stringify({isActive: !acc.isActive}),
      });
      await onRefresh();
      onNotify?.(tc.savedToast);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : tc.errorToast, 'error');
    }
  };

  const handleDelete = async (acc: Mt5Account) => {
    setDeleting(true);
    try {
      await apiFetch(`/api/accounts/${acc.id}`, {method: 'DELETE'});
      setDeleteTarget(null);
      await onRefresh();
      onNotify?.(tc.savedToast);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : tc.errorToast, 'error');
    } finally {
      setDeleting(false);
    }
  };

  const handleCapitalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetId = Number(capAccountId || selectedAccount?.id || accounts[0]?.id);
    if (!targetId || !Number(capAmount)) return;
    setSubmitting(true);
    try {
      await apiFetch(`/api/accounts/${targetId}/capital`, {
        method: 'POST',
        body: JSON.stringify({
          type: capType,
          amount: Number(capAmount),
          note: capNote,
        }),
      });
      setCapAmount('');
      setCapNote('');
      setShowCapital(false);
      await onRefresh();
      onNotify?.(tc.savedToast);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Capital movement error';
      setError(msg);
      onNotify?.(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const toggleCompare = (id: number) => {
    setCompareIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const comparedAccounts = accounts.filter((a) => compareIds.includes(a.id));
  const accountName = (id: number) =>
    accounts.find((a) => a.id === id)?.customName ?? `#${id}`;

  return (
    <div className="space-y-5 tcc-panel-enter">
      <PageHeader
        eyebrow={lang === 'es' ? 'Terminales MetaTrader 5' : 'MetaTrader 5 Terminals'}
        title={`${t.title} (${accounts.length}/10)`}
        subtitle={t.subtitle}
        actions={
          <>
            <button
              type="button"
              onClick={() => {
                setCapAccountId(String(selectedAccount?.id || accounts[0]?.id || ''));
                setShowCapital(true);
              }}
              disabled={accounts.length === 0}
              className="tcc-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs disabled:opacity-40 whitespace-nowrap"
            >
              <ArrowDownUp className="h-3.5 w-3.5 text-[#4F46E5] dark:text-[#A5B4FC]" />
              {t.depositWithdraw}
            </button>
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              disabled={accounts.length >= 10}
              className="tcc-btn-gradient inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs disabled:opacity-40 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              {t.newAccount}
            </button>
          </>
        }
      />

      {/* Portfolio Hairline Summary Strip */}
      <div className="tcc-panel overflow-hidden rounded-2xl">
        <div className="grid grid-cols-2 divide-x divide-y divide-slate-200/75 dark:divide-white/[0.06] sm:grid-cols-4 sm:divide-y-0">
          <div className="p-4">
            <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
              {lang === 'es' ? 'Cuentas activas' : 'Active accounts'}
            </div>
            <div className="mt-1 font-mono text-lg font-bold text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
              {accounts.filter((a) => a.isActive).length} / {accounts.length}
            </div>
          </div>
          <div className="p-4">
            <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
              {lang === 'es' ? 'Terminales conectados' : 'Connected terminals'}
            </div>
            <div className="mt-1 font-mono text-lg font-bold text-[#059669] dark:text-[#34D399] tabular-nums">
              {portfolioTotals.connected}
            </div>
          </div>
          <div className="p-4">
            <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">{t.balance}</div>
            <div className="mt-1 font-mono text-lg font-bold text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
              ${portfolioTotals.balance.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}
            </div>
          </div>
          <div className="p-4">
            <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">{t.equity}</div>
            <div className="mt-1 font-mono text-lg font-bold text-[#4F46E5] dark:text-[#A5B4FC] tabular-nums">
              ${portfolioTotals.equity.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}
            </div>
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-[#F87171]/45 bg-[#F87171]/10 px-4 py-2.5 text-xs text-[#DC2626] dark:text-[#F87171]">
          {error}
        </div>
      )}

      {newTokenBanner && (
        <div className="rounded-2xl border border-[#4F46E5]/35 bg-[#4F46E5]/8 p-4 text-xs dark:border-[#A5B4FC]/30 dark:bg-[#4F46E5]/15">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                {t.tokenGenerated} {newTokenBanner.name}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(newTokenBanner.token);
                  setCopiedToken(true);
                  window.setTimeout(() => setCopiedToken(false), 2000);
                }}
                className="tcc-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5"
              >
                {copiedToken ? (
                  <Check className="h-3.5 w-3.5 text-[#34D399]" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {copiedToken ? t.copied : t.copyToken}
              </button>
              <button
                type="button"
                onClick={() => setNewTokenBanner(null)}
                className="tcc-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5"
              >
                <X className="h-3.5 w-3.5" />
                {t.hide}
              </button>
            </div>
          </div>
          <pre className="mt-2.5 overflow-x-auto rounded-lg border border-slate-200/80 bg-white px-3 py-2 font-mono text-xs text-[#0F172A] dark:border-white/[0.08] dark:bg-[#090B12] dark:text-[#A5B4FC]">
            {newTokenBanner.token}
          </pre>
        </div>
      )}

      {/* Master-Detail Split Workspace */}
      {accounts.length === 0 ? (
        <div className="tcc-panel rounded-2xl p-6">
          <EmptyState
            icon={<Wallet className="h-5 w-5" />}
            title={t.subtitle}
            action={
              <button
                type="button"
                onClick={() => setShowCreate(true)}
                className="tcc-btn-gradient inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs"
              >
                <Plus className="h-3.5 w-3.5" />
                {t.newAccount}
              </button>
            }
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Left Ledger Table */}
          <div className="tcc-panel rounded-2xl p-5 lg:col-span-7">
            <SectionHeader
              title={lang === 'es' ? 'Directorio de cuentas' : 'Account directory'}
              subtitle={
                lang === 'es'
                  ? 'Selecciona una cuenta para inspeccionarla o marca 2+ para comparar.'
                  : 'Select an account to inspect or check 2+ to compare.'
              }
            />

            <div className="mt-3 hidden overflow-x-auto sm:block">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200/80 text-[10px] font-semibold uppercase tracking-[0.1em] text-[#64748B] dark:border-white/[0.07] dark:text-[#9CA3AF]">
                    <th className="py-2 pr-2">Cmp</th>
                    <th className="py-2 px-2">{t.colAccount}</th>
                    <th className="py-2 px-2">{lang === 'es' ? 'Estado' : 'Status'}</th>
                    <th className="py-2 px-2 text-right">{t.balance}</th>
                    <th className="py-2 px-2 text-right">{t.equity}</th>
                    <th className="py-2 pl-2 text-right">{t.drawdown}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                  {accounts.map((acc) => {
                    const isSelected = selectedAccount?.id === acc.id;
                    return (
                      <tr
                        key={acc.id}
                        onClick={() => setSelectedId(acc.id)}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-indigo-50/75 dark:bg-[#202A40]/70'
                            : 'hover:bg-slate-50/80 dark:hover:bg-[#202A40]/40'
                        }`}
                      >
                        <td className="py-3 pr-2" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={compareIds.includes(acc.id)}
                            onChange={() => toggleCompare(acc.id)}
                            aria-label={t.compare}
                            className="accent-[#4F46E5]"
                          />
                        </td>
                        <td className="py-3 px-2">
                          <div className="font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                            {acc.customName}
                          </div>
                          <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                            {acc.broker} · #{acc.accountNumber} · {acc.accountType}
                          </div>
                        </td>
                        <td className="py-3 px-2">
                          <StatusIndicator
                            tone={acc.connectionStatus === 'CONNECTED' ? 'positive' : 'neutral'}
                            label={acc.connectionStatus === 'CONNECTED' ? t.connected : t.disconnected}
                          />
                        </td>
                        <td className="py-3 px-2 text-right font-mono text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                          {acc.balance.toFixed(2)}
                        </td>
                        <td className="py-3 px-2 text-right font-mono text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                          {acc.equity.toFixed(2)}
                        </td>
                        <td className="py-3 pl-2 text-right font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                          {acc.currentDrawdownPct.toFixed(2)}%
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Account Rows */}
            <div className="mt-3 divide-y divide-slate-200/75 dark:divide-white/[0.06] sm:hidden">
              {accounts.map((acc) => {
                const isSelected = selectedAccount?.id === acc.id;
                return (
                  <div
                    key={acc.id}
                    onClick={() => setSelectedId(acc.id)}
                    className={`py-3 px-2 rounded-lg transition-colors ${
                      isSelected ? 'bg-indigo-50/75 dark:bg-[#202A40]/60' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-xs text-[#0F172A] dark:text-[#E5E7EB]">
                        {acc.customName}
                      </span>
                      <StatusIndicator
                        tone={acc.connectionStatus === 'CONNECTED' ? 'positive' : 'neutral'}
                        label={acc.connectionStatus === 'CONNECTED' ? t.connected : t.disconnected}
                      />
                    </div>
                    <div className="mt-1 flex items-center justify-between font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                      <span>
                        #{acc.accountNumber} · {acc.executionEnv}
                      </span>
                      <span>
                        {acc.currency} {acc.equity.toFixed(2)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right Account Detail Inspector */}
          {selectedAccount && (
            <div className="tcc-panel rounded-2xl p-5 lg:col-span-5 space-y-4">
              <SectionHeader
                title={selectedAccount.customName}
                subtitle={`${selectedAccount.broker} · #${selectedAccount.accountNumber} · ${selectedAccount.server}`}
                right={
                  <StatusIndicator
                    tone={selectedAccount.connectionStatus === 'CONNECTED' ? 'positive' : 'neutral'}
                    label={
                      selectedAccount.connectionStatus === 'CONNECTED'
                        ? t.connected
                        : t.disconnected
                    }
                  />
                }
              />

              <div className="grid grid-cols-3 divide-x divide-slate-200/75 rounded-xl border border-slate-200/80 dark:divide-white/[0.06] dark:border-white/[0.08]">
                <div className="p-3">
                  <div className="text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                    {t.balance}
                  </div>
                  <div className="mt-1 font-mono text-sm font-semibold text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                    {selectedAccount.currency} {selectedAccount.balance.toFixed(2)}
                  </div>
                </div>
                <div className="p-3">
                  <div className="text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                    {t.equity}
                  </div>
                  <div className="mt-1 font-mono text-sm font-semibold text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                    {selectedAccount.currency} {selectedAccount.equity.toFixed(2)}
                  </div>
                </div>
                <div className="p-3">
                  <div className="text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                    {t.drawdown}
                  </div>
                  <div className="mt-1 font-mono text-sm font-semibold text-[#DC2626] dark:text-[#F87171] tabular-nums">
                    {selectedAccount.currentDrawdownPct.toFixed(2)}%
                  </div>
                </div>
              </div>

              <div className="divide-y divide-slate-200/75 text-xs dark:divide-white/[0.06]">
                <div className="flex items-center justify-between py-2">
                  <span className="text-[#64748B] dark:text-[#9CA3AF]">{t.accountType}</span>
                  <span className="font-mono font-medium text-[#0F172A] dark:text-[#E5E7EB]">
                    {selectedAccount.accountType} · {selectedAccount.marginMode}
                  </span>
                </div>
                <div className="flex items-center justify-between py-2">
                  <span className="text-[#64748B] dark:text-[#9CA3AF]">{t.envLabel}</span>
                  <span className="font-mono font-medium text-[#0F172A] dark:text-[#E5E7EB]">
                    {selectedAccount.executionEnv}
                  </span>
                </div>
                <div className="flex items-center justify-between py-2">
                  <span className="text-[#64748B] dark:text-[#9CA3AF]">{t.freeMargin}</span>
                  <span className="font-mono font-medium text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                    {selectedAccount.marginFree.toFixed(2)} ({selectedAccount.marginLevel.toFixed(0)}%)
                  </span>
                </div>
                <div className="flex items-center justify-between py-2">
                  <span className="text-[#64748B] dark:text-[#9CA3AF]">Agent Token</span>
                  <span className="font-mono font-medium text-[#4F46E5] dark:text-[#A5B4FC]">
                    {selectedAccount.agentTokenPrefix ? `${selectedAccount.agentTokenPrefix}***` : '—'}
                  </span>
                </div>
                <div className="flex items-center justify-between py-2">
                  <span className="text-[#64748B] dark:text-[#9CA3AF]">Heartbeat</span>
                  <span className="font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                    {selectedAccount.lastHeartbeatAt
                      ? new Date(selectedAccount.lastHeartbeatAt).toLocaleTimeString()
                      : '—'}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 border-t border-slate-200/75 pt-3 dark:border-white/[0.07]">
                <button
                  type="button"
                  onClick={() => handleRotateToken(selectedAccount)}
                  className="tcc-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs"
                >
                  <RefreshCw className="h-3.5 w-3.5 text-[#4F46E5] dark:text-[#A5B4FC]" />
                  {t.rotateToken}
                </button>
                <button
                  type="button"
                  onClick={() => handleToggleActive(selectedAccount)}
                  className="tcc-btn-secondary rounded-lg px-3 py-1.5 text-xs"
                >
                  {selectedAccount.isActive ? t.deactivate : t.activate}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCapAccountId(String(selectedAccount.id));
                    setShowCapital(true);
                  }}
                  className="tcc-btn-secondary inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs"
                >
                  <ArrowDownUp className="h-3.5 w-3.5 text-[#4F46E5] dark:text-[#A5B4FC]" />
                  {t.depositWithdraw}
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteTarget(selectedAccount)}
                  aria-label={tc.confirmDelete}
                  className="ml-auto inline-flex items-center gap-1 rounded-lg border border-[#F87171]/35 px-2.5 py-1.5 text-xs text-[#DC2626] hover:bg-[#F87171]/15 dark:text-[#F87171] transition-colors"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Multi-Account Normalized Comparison */}
      {comparedAccounts.length >= 2 && (
        <div className="tcc-panel rounded-2xl p-5">
          <SectionHeader title={t.compareTitle} />
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200/80 text-[10px] font-semibold uppercase tracking-[0.1em] text-[#64748B] dark:border-white/[0.07] dark:text-[#9CA3AF]">
                  <th className="py-2 pr-3">{t.colAccount}</th>
                  <th className="py-2 px-3 text-right">{t.balance}</th>
                  <th className="py-2 px-3 text-right">{t.equity}</th>
                  <th className="py-2 px-3 text-right">{t.colCumReturn}</th>
                  <th className="py-2 px-3 text-right">{t.colDayReturn}</th>
                  <th className="py-2 px-3 text-right">{t.colDrawdown}</th>
                  <th className="py-2 pl-3 text-right">{t.colOpenPos}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                {comparedAccounts.map((acc) => {
                  const baseBalance = acc.balance - acc.cumulativePnl;
                  const cumReturnPct =
                    baseBalance > 0 ? (acc.cumulativePnl / baseBalance) * 100 : 0;
                  const dayReturnPct = acc.balance > 0 ? (acc.dailyPnl / acc.balance) * 100 : 0;
                  return (
                    <tr key={acc.id}>
                      <td className="py-2.5 pr-3 font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                        {acc.customName} ({acc.accountType})
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                        {acc.balance.toFixed(2)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                        {acc.equity.toFixed(2)}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono font-semibold tabular-nums ${
                          cumReturnPct >= 0
                            ? 'text-[#059669] dark:text-[#34D399]'
                            : 'text-[#DC2626] dark:text-[#F87171]'
                        }`}
                      >
                        {cumReturnPct >= 0 ? '+' : ''}
                        {cumReturnPct.toFixed(2)}%
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono font-semibold tabular-nums ${
                          dayReturnPct >= 0
                            ? 'text-[#059669] dark:text-[#34D399]'
                            : 'text-[#DC2626] dark:text-[#F87171]'
                        }`}
                      >
                        {dayReturnPct >= 0 ? '+' : ''}
                        {dayReturnPct.toFixed(2)}%
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-[#DC2626] dark:text-[#F87171] tabular-nums">
                        {acc.currentDrawdownPct.toFixed(2)}%
                      </td>
                      <td className="py-2.5 pl-3 text-right font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                        {acc.openPositionsCount}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Capital Movements Log */}
      {capitalMovements.length > 0 && (
        <div className="tcc-panel rounded-2xl p-5">
          <SectionHeader title={t.movementsTitle} />
          <div className="mt-2 divide-y divide-slate-200/70 dark:divide-white/[0.06]">
            {capitalMovements.slice(0, 12).map((m) => (
              <div key={m.id} className="flex items-center justify-between py-2.5 text-xs">
                <div>
                  <span className="font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                    {accountName(m.accountId)}
                  </span>{' '}
                  <span
                    className={`font-mono font-semibold ${
                      m.type === 'DEPOSIT'
                        ? 'text-[#059669] dark:text-[#34D399]'
                        : 'text-[#DC2626] dark:text-[#F87171]'
                    }`}
                  >
                    · {m.type === 'DEPOSIT' ? t.deposit : t.withdrawal}
                  </span>
                  {m.note && (
                    <span className="ml-2 text-[#64748B] dark:text-[#9CA3AF]">— {m.note}</span>
                  )}
                </div>
                <div className="font-mono text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                  {m.type === 'DEPOSIT' ? '+' : '-'}${m.amount.toFixed(2)}{' '}
                  <span className="ml-2 text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                    {new Date(m.occurredAt).toLocaleDateString()}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Slide-Over New Account Drawer */}
      <SlideDrawer
        open={showCreate}
        onClose={() => setShowCreate(false)}
        title={t.formTitle}
        subtitle={
          lang === 'es'
            ? 'Genera credenciales y token único para tu EA MT5.'
            : 'Generate credentials and a unique token for your MT5 EA.'
        }
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                {t.customName}
              </label>
              <input
                required
                placeholder={t.customNamePh}
                value={form.customName}
                onChange={(e) => setForm({...form, customName: e.target.value})}
                className="tcc-input mt-1"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                {t.broker}
              </label>
              <input
                required
                placeholder={t.brokerPh}
                value={form.broker}
                onChange={(e) => setForm({...form, broker: e.target.value})}
                className="tcc-input mt-1"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                {t.accountNumber}
              </label>
              <input
                required
                placeholder="51029481"
                value={form.accountNumber}
                onChange={(e) => setForm({...form, accountNumber: e.target.value})}
                className="tcc-input mt-1 font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                {t.server}
              </label>
              <input
                required
                placeholder="ICMarketsSC-Demo"
                value={form.server}
                onChange={(e) => setForm({...form, server: e.target.value})}
                className="tcc-input mt-1"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                {t.accountType}
              </label>
              <select
                value={form.accountType}
                onChange={(e) => setForm({...form, accountType: e.target.value})}
                className="tcc-input mt-1"
              >
                <option value="DEMO">{t.typeDemo}</option>
                <option value="REAL">{t.typeReal}</option>
                <option value="FUNDED">{t.typeFunded}</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                {t.marginMode}
              </label>
              <select
                value={form.marginMode}
                onChange={(e) => setForm({...form, marginMode: e.target.value})}
                className="tcc-input mt-1"
              >
                <option value="HEDGING">HEDGING</option>
                <option value="NETTING">NETTING</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                {t.initialEnv}
              </label>
              <select
                value={form.executionEnv}
                onChange={(e) => setForm({...form, executionEnv: e.target.value})}
                className="tcc-input mt-1"
              >
                <option value="PC">{t.envPc}</option>
                <option value="VPS">{t.envVps}</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                {t.currency}
              </label>
              <input
                value={form.currency}
                onChange={(e) => setForm({...form, currency: e.target.value.toUpperCase()})}
                className="tcc-input mt-1 font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                {t.initialBalance}
              </label>
              <input
                type="number"
                step="0.01"
                value={form.initialBalance}
                onChange={(e) => setForm({...form, initialBalance: e.target.value})}
                className="tcc-input mt-1 font-mono"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 border-t border-slate-200/80 pt-4 dark:border-white/[0.07]">
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="tcc-btn-secondary rounded-lg px-4 py-2 text-xs"
            >
              {t.cancel}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="tcc-btn-gradient rounded-lg px-4 py-2 text-xs disabled:opacity-50"
            >
              {submitting ? t.saving : t.saveAccount}
            </button>
          </div>
        </form>
      </SlideDrawer>

      {/* Slide-Over Capital Movement Drawer */}
      <SlideDrawer
        open={showCapital}
        onClose={() => setShowCapital(false)}
        title={t.capitalTitle}
      >
        <form onSubmit={handleCapitalSubmit} className="space-y-4">
          <div>
            <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
              {t.colAccount}
            </label>
            <select
              value={capAccountId || String(accounts[0]?.id || '')}
              onChange={(e) => setCapAccountId(e.target.value)}
              className="tcc-input mt-1"
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.customName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
              {t.accountType}
            </label>
            <select
              value={capType}
              onChange={(e) => setCapType(e.target.value as 'DEPOSIT' | 'WITHDRAWAL')}
              className="tcc-input mt-1"
            >
              <option value="DEPOSIT">{t.deposit}</option>
              <option value="WITHDRAWAL">{t.withdrawal}</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
              {t.amount}
            </label>
            <input
              type="number"
              step="0.01"
              required
              value={capAmount}
              onChange={(e) => setCapAmount(e.target.value)}
              placeholder="2500"
              className="tcc-input mt-1 font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
              {t.notePh}
            </label>
            <input
              value={capNote}
              onChange={(e) => setCapNote(e.target.value)}
              placeholder={t.notePh}
              className="tcc-input mt-1"
            />
          </div>
          <div className="flex justify-end gap-2 border-t border-slate-200/80 pt-4 dark:border-white/[0.07]">
            <button
              type="button"
              onClick={() => setShowCapital(false)}
              className="tcc-btn-secondary rounded-lg px-4 py-2 text-xs"
            >
              {t.cancel}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="tcc-btn-gradient rounded-lg px-4 py-2 text-xs disabled:opacity-50"
            >
              {t.saveMovement}
            </button>
          </div>
        </form>
      </SlideDrawer>

      <ConfirmModal
        open={deleteTarget !== null}
        title={tc.confirmDeleteAccountTitle}
        description={
          deleteTarget
            ? `${deleteTarget.customName} (#${deleteTarget.accountNumber}) — ${tc.confirmDeleteAccountDesc}`
            : tc.confirmDeleteAccountDesc
        }
        confirmLabel={tc.confirmDelete}
        cancelLabel={tc.confirmCancel}
        tone="danger"
        busy={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (deleteTarget) await handleDelete(deleteTarget);
        }}
      />
    </div>
  );
};
