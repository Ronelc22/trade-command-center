import {
  Activity,
  ArrowLeftRight,
  Check,
  Copy,
  GitBranch,
  Layers,
  Pause,
  Play,
  Plus,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import React, {useMemo, useState} from 'react';
import {ConfirmModal} from '../components/ConfirmModal';
import {CopierSetupGuide} from '../components/CopierSetupGuide';
import {
  EmptyState,
  PageHeader,
  SectionHeader,
  SegmentedTabs,
  SlideDrawer,
  StatusIndicator,
} from '../components/ui/WorkspacePrimitives';
import {Lang, translations} from '../i18n/translations';
import {apiFetch} from '../lib/api';
import {
  CopierGlobalState,
  CopierRoute,
  ExecutionEventItem,
  Mt5Account,
  NavSection,
  RiskProfile,
  SymbolMapping,
  TradeItem,
} from '../types/trading';

interface CopierViewProps {
  lang: Lang;
  accounts: Mt5Account[];
  routes: CopierRoute[];
  symbolMappings: SymbolMapping[];
  executionEvents: ExecutionEventItem[];
  copierGlobal: CopierGlobalState;
  trades?: TradeItem[];
  riskProfiles?: RiskProfile[];
  onCopierAction: (action: 'PAUSE' | 'RESUME' | 'EMERGENCY_STOP') => Promise<void>;
  onNavigate: (section: NavSection) => void;
  onRefresh: () => Promise<void>;
  onNotify?: (msg: string, kind?: 'success' | 'error') => void;
}

type CopierTab = 'ROUTES' | 'SYMBOLS' | 'DIAGNOSTICS';

export const CopierView: React.FC<CopierViewProps> = ({
  lang,
  accounts,
  routes,
  symbolMappings,
  executionEvents,
  copierGlobal,
  trades = [],
  riskProfiles = [],
  onCopierAction,
  onNavigate,
  onRefresh,
  onNotify,
}) => {
  const t = translations[lang].copier;
  const tc = translations[lang].common;
  const backendUrl = typeof window !== 'undefined' ? window.location.origin : '';

  const [tab, setTab] = useState<CopierTab>('ROUTES');
  const [showNewRoute, setShowNewRoute] = useState(false);
  const [showNewMapping, setShowNewMapping] = useState(false);
  const [urlCopied, setUrlCopied] = useState(false);

  const [name, setName] = useState('');
  const [groupName, setGroupName] = useState('Principal');
  const [masterId, setMasterId] = useState<string>('');
  const [slaveId, setSlaveId] = useState<string>('');
  const [lotMode, setLotMode] = useState<CopierRoute['lotMode']>('RISK_PERCENT');
  const [lotValue, setLotValue] = useState('1.0');
  const [directionFilter, setDirectionFilter] = useState<CopierRoute['directionFilter']>('BOTH');
  const [symbolFilter, setSymbolFilter] = useState('');
  const [strategyFilter, setStrategyFilter] = useState('');
  const [error, setError] = useState('');

  // Symbol Mapping Form
  const [canonicalSymbol, setCanonicalSymbol] = useState('');
  const [brokerSymbol, setBrokerSymbol] = useState('');
  const [mapAccountId, setMapAccountId] = useState('');
  const [contractSize, setContractSize] = useState('100');
  const [digits, setDigits] = useState('2');
  const [tickValue, setTickValue] = useState('1.0');
  const [minVolume, setMinVolume] = useState('0.01');
  const [maxVolume, setMaxVolume] = useState('100');
  const [volumeStep] = useState('0.01');

  // Confirmations
  const [confirmStopOpen, setConfirmStopOpen] = useState(false);
  const [deleteRouteId, setDeleteRouteId] = useState<number | null>(null);
  const [busyConfirm, setBusyConfirm] = useState(false);

  const accountName = (id: number) =>
    accounts.find((a) => a.id === id)?.customName ?? `#${id}`;

  const routeAccountSummary = useMemo(() => {
    const masterIds = new Set(routes.map((r) => r.masterAccountId));
    const slaveIds = new Set(routes.map((r) => r.slaveAccountId));
    return accounts.map((acc) => {
      const role =
        masterIds.has(acc.id) && slaveIds.has(acc.id)
          ? 'MASTER / SLAVE'
          : masterIds.has(acc.id)
            ? 'MASTER'
            : slaveIds.has(acc.id)
              ? 'SLAVE'
              : null;
      const openCount = trades.filter((tr) => tr.accountId === acc.id && tr.status === 'OPEN').length;
      const syncedCount = trades.filter(
        (tr) => tr.accountId === acc.id && tr.copyStatus === 'COPIED',
      ).length;
      const rp = riskProfiles.find((r) => r.accountId === acc.id);
      const linkedRoutes = routes.filter(
        (r) => r.masterAccountId === acc.id || r.slaveAccountId === acc.id,
      );
      return {acc, role, openCount, syncedCount, rp, linkedRoutes};
    });
  }, [accounts, routes, trades, riskProfiles]);

  const handleCreateRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiFetch('/api/copier/routes', {
        method: 'POST',
        body: JSON.stringify({
          name,
          groupName,
          masterAccountId: Number(masterId),
          slaveAccountId: Number(slaveId),
          lotMode,
          lotValue: Number(lotValue),
          directionFilter,
          symbolFilter,
          strategyFilter,
        }),
      });
      setName('');
      setSymbolFilter('');
      setStrategyFilter('');
      setShowNewRoute(false);
      await onRefresh();
      onNotify?.(tc.savedToast);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error creating route');
    }
  };

  const handleSwapDirection = async (route: CopierRoute) => {
    setError('');
    try {
      await apiFetch(`/api/copier/routes/${route.id}`, {
        method: 'PATCH',
        body: JSON.stringify({swapDirection: true}),
      });
      await onRefresh();
      onNotify?.(tc.savedToast);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not swap direction');
    }
  };

  const handleToggleRoutePause = async (route: CopierRoute) => {
    await apiFetch(`/api/copier/routes/${route.id}`, {
      method: 'PATCH',
      body: JSON.stringify({isPaused: !route.isPaused}),
    });
    await onRefresh();
    onNotify?.(tc.savedToast);
  };

  const handleDeleteRoute = async (id: number) => {
    await apiFetch(`/api/copier/routes/${id}`, {method: 'DELETE'});
    await onRefresh();
    onNotify?.(tc.savedToast);
  };

  const handleCreateMapping = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiFetch('/api/symbols', {
        method: 'POST',
        body: JSON.stringify({
          accountId: mapAccountId ? Number(mapAccountId) : null,
          canonicalSymbol,
          brokerSymbol,
          contractSize: Number(contractSize),
          digits: Number(digits),
          tickValue: Number(tickValue),
          minVolume: Number(minVolume),
          maxVolume: Number(maxVolume),
          volumeStep: Number(volumeStep),
        }),
      });
      setCanonicalSymbol('');
      setBrokerSymbol('');
      setShowNewMapping(false);
      await onRefresh();
      onNotify?.(tc.savedToast);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error saving mapping');
    }
  };

  const handleDeleteMapping = async (id: number) => {
    await apiFetch(`/api/symbols/${id}`, {method: 'DELETE'});
    await onRefresh();
    onNotify?.(tc.savedToast);
  };

  const copierStateLabel = copierGlobal.emergencyStopped
    ? lang === 'es'
      ? 'Parada de Emergencia'
      : 'Emergency Stopped'
    : copierGlobal.isPaused
      ? lang === 'es'
        ? 'Pausado'
        : 'Paused'
      : lang === 'es'
        ? 'Activo'
        : 'Active';

  const copierTone = copierGlobal.emergencyStopped
    ? 'negative'
    : copierGlobal.isPaused
      ? 'warning'
      : 'positive';

  const hasDisconnectedRoute = routes.some((r) => {
    if (!r.isActive || r.isPaused) return false;
    const m = accounts.find((a) => a.id === r.masterAccountId);
    const s = accounts.find((a) => a.id === r.slaveAccountId);
    return m?.connectionStatus !== 'CONNECTED' || s?.connectionStatus !== 'CONNECTED';
  });

  return (
    <div className="space-y-5 tcc-panel-enter">
      <PageHeader
        eyebrow={lang === 'es' ? 'Enrutamiento Master → Slave' : 'Master → Slave Routing'}
        title={t.title}
        subtitle={t.subtitle}
        actions={
          <>
            <StatusIndicator tone={copierTone} label={copierStateLabel} />
            {copierGlobal.isPaused || copierGlobal.emergencyStopped ? (
              <button
                onClick={() => onCopierAction('RESUME')}
                className="tcc-btn-gradient inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs whitespace-nowrap"
              >
                <Play className="h-3.5 w-3.5" />
                {t.resumeAll}
              </button>
            ) : (
              <button
                onClick={() => onCopierAction('PAUSE')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#FBBF24]/50 bg-[#FBBF24]/10 px-3 py-1.5 text-xs font-semibold text-[#92400E] hover:bg-[#FBBF24]/20 dark:text-[#FBBF24] transition-colors whitespace-nowrap"
              >
                <Pause className="h-3.5 w-3.5" />
                {t.pauseCopier}
              </button>
            )}
            <button
              onClick={() => setConfirmStopOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#DC2626] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#B91C1C] dark:bg-[#F87171] dark:text-[#090B12] dark:hover:bg-[#FCA5A5] transition-colors whitespace-nowrap"
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              {t.emergencyStop}
            </button>
          </>
        }
      />

      {/* Multi-Account Executive Copier Matrix (up to 10 accounts) */}
      {accounts.length > 0 && (
        <div className="tcc-panel overflow-hidden rounded-2xl">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/75 px-5 py-3.5 dark:border-white/[0.07]">
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                {lang === 'es' ? 'Matriz Multicuenta Master / Slave' : 'Multi-Account Master / Slave Matrix'}
              </h2>
              <p className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                {lang === 'es'
                  ? 'Estado consolidado de hasta 10 cuentas MT5, dirección, conexión y riesgo independiente.'
                  : 'Consolidated status across up to 10 MT5 accounts, routing direction, connection, and independent risk.'}
              </p>
            </div>
            <span className="font-mono text-[11px] text-[#4F46E5] dark:text-[#A5B4FC] tabular-nums">
              {accounts.filter((a) => a.connectionStatus === 'CONNECTED').length}/{accounts.length}{' '}
              {lang === 'es' ? 'conectadas' : 'connected'}
            </span>
          </div>

          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200/75 text-[10px] font-semibold uppercase tracking-wider text-[#64748B] dark:border-white/[0.07] dark:text-[#9CA3AF]">
                  <th className="px-4 py-2.5">{lang === 'es' ? 'Cuenta' : 'Account'}</th>
                  <th className="px-3 py-2.5">{lang === 'es' ? 'Rol' : 'Role'}</th>
                  <th className="px-3 py-2.5">
                    {lang === 'es' ? 'Bróker / Servidor' : 'Broker / Server'}
                  </th>
                  <th className="px-3 py-2.5 text-right">
                    {lang === 'es' ? 'Balance / Equidad' : 'Balance / Equity'}
                  </th>
                  <th className="px-3 py-2.5">{lang === 'es' ? 'Conexión' : 'Connection'}</th>
                  <th className="px-3 py-2.5">{lang === 'es' ? 'Copiador' : 'Copier'}</th>
                  <th className="px-3 py-2.5 text-right">{lang === 'es' ? 'Ab. / Cop.' : 'Open / Copied'}</th>
                  <th className="px-3 py-2.5">{lang === 'es' ? 'Dirección' : 'Direction'}</th>
                  <th className="px-4 py-2.5 text-right">{lang === 'es' ? 'Riesgo' : 'Risk'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/60 dark:divide-white/[0.06]">
                {routeAccountSummary.map(({acc, role, openCount, syncedCount, rp, linkedRoutes}) => {
                  const isConnected = acc.connectionStatus === 'CONNECTED';
                  const dirs = Array.from(new Set(linkedRoutes.map((r) => r.directionFilter)));
                  const dirLabel = dirs.length === 0 ? '—' : dirs.join(', ');
                  const copierAcctTone = copierGlobal.emergencyStopped || rp?.isLocked
                    ? 'negative'
                    : copierGlobal.isPaused || linkedRoutes.every((r) => r.isPaused)
                      ? 'warning'
                      : linkedRoutes.length > 0
                        ? 'positive'
                        : 'neutral';
                  const copierAcctLabel = copierGlobal.emergencyStopped
                    ? lang === 'es'
                      ? 'DETENIDO'
                      : 'STOP'
                    : rp?.isLocked
                      ? lang === 'es'
                        ? 'BLOQUEADA'
                        : 'LOCKED'
                      : copierGlobal.isPaused
                        ? lang === 'es'
                          ? 'PAUSADO'
                          : 'PAUSED'
                        : linkedRoutes.some((r) => r.isActive && !r.isPaused)
                          ? lang === 'es'
                            ? 'ACTIVO'
                            : 'ACTIVE'
                          : linkedRoutes.length > 0
                            ? lang === 'es'
                              ? 'PAUSADO'
                              : 'PAUSED'
                            : lang === 'es'
                              ? 'INACTIVO'
                              : 'IDLE';
                  return (
                    <tr
                      key={acc.id}
                      className="hover:bg-slate-50/70 dark:hover:bg-[#202A40]/35 transition-colors"
                    >
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                          {acc.customName}
                        </div>
                        <div className="font-mono text-[10px] text-[#64748B] dark:text-[#9CA3AF]">
                          #{acc.accountNumber} · {acc.accountType}
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        {role ? (
                          <span
                            className={`font-mono text-[10px] font-semibold ${
                              role.includes('MASTER')
                                ? 'text-[#4F46E5] dark:text-[#A5B4FC]'
                                : 'text-[#2563EB] dark:text-[#60A5FA]'
                            }`}
                          >
                            {role}
                          </span>
                        ) : (
                          <span className="font-mono text-[10px] text-[#64748B] dark:text-[#9CA3AF]">
                            {lang === 'es' ? 'SIN ASIGNAR' : 'UNASSIGNED'}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        <div className="text-[#0F172A] dark:text-[#E5E7EB]">{acc.broker}</div>
                        <div className="font-mono text-[10px] text-[#64748B] dark:text-[#9CA3AF] truncate max-w-[140px]">
                          {acc.server}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums">
                        <div className="font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                          ${acc.balance.toLocaleString('en-US', {maximumFractionDigits: 0})}
                        </div>
                        <div className="text-[10px] text-[#64748B] dark:text-[#9CA3AF]">
                          Eq ${acc.equity.toLocaleString('en-US', {maximumFractionDigits: 0})}
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <StatusIndicator
                          tone={isConnected ? 'positive' : 'neutral'}
                          label={
                            isConnected
                              ? `${acc.latencyMs ?? 0}ms`
                              : lang === 'es'
                                ? 'Sin conexión'
                                : 'Offline'
                          }
                        />
                      </td>
                      <td className="px-3 py-3">
                        <StatusIndicator tone={copierAcctTone} label={copierAcctLabel} />
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-[#0F172A] dark:text-[#E5E7EB]">
                        {openCount} / {syncedCount}
                      </td>
                      <td className="px-3 py-3 font-mono text-[10px] text-[#64748B] dark:text-[#9CA3AF]">
                        {dirLabel}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-[11px] text-[#4F46E5] dark:text-[#A5B4FC] tabular-nums">
                        {rp
                          ? rp.riskMode === 'PERCENT'
                            ? `${rp.riskPercent}% ${rp.calcBasis}`
                            : rp.riskMode === 'FIXED_MONEY'
                              ? `$${rp.fixedRiskAmount}`
                              : `${rp.lotMultiplier}x`
                          : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="divide-y divide-slate-200/75 dark:divide-white/[0.06] md:hidden">
            {routeAccountSummary.map(({acc, role, openCount, syncedCount, rp}) => (
              <div key={acc.id} className="p-4 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                      {acc.customName}{' '}
                      {role && (
                        <span className="font-mono text-[10px] text-[#4F46E5] dark:text-[#A5B4FC]">
                          · {role}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                      {acc.broker} · {acc.server}
                    </div>
                  </div>
                  <StatusIndicator
                    tone={acc.connectionStatus === 'CONNECTED' ? 'positive' : 'neutral'}
                    label={acc.connectionStatus === 'CONNECTED' ? `${acc.latencyMs ?? 0}ms` : 'Offline'}
                  />
                </div>
                <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                  <span>
                    Bal ${acc.balance.toFixed(0)} · Eq ${acc.equity.toFixed(0)}
                  </span>
                  <span>
                    {openCount}/{syncedCount} ·{' '}
                    {rp ? (rp.riskMode === 'PERCENT' ? `${rp.riskPercent}%` : `$${rp.fixedRiskAmount}`) : '—'}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Preflight Endpoint Bar & Alerts */}
      <div className="tcc-panel rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
              {t.backendUrlTitle}
            </div>
            <p className="mt-0.5 text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
              {t.backendUrlHint}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <code className="rounded-lg border border-slate-200/80 bg-slate-50 px-2.5 py-1 font-mono text-xs text-[#4F46E5] dark:border-white/[0.08] dark:bg-[#090B12] dark:text-[#A5B4FC]">
              {backendUrl}
            </code>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(backendUrl);
                setUrlCopied(true);
                window.setTimeout(() => setUrlCopied(false), 2000);
              }}
              className="tcc-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs whitespace-nowrap"
            >
              {urlCopied ? (
                <Check className="h-3.5 w-3.5 text-[#34D399]" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {urlCopied ? t.copiedUrl : t.copyUrl}
            </button>
          </div>
        </div>

        {hasDisconnectedRoute && (
          <div className="rounded-xl border border-[#FBBF24]/45 bg-[#FBBF24]/10 px-3 py-2 text-xs text-[#92400E] dark:text-[#FBBF24]">
            {t.diagWarningDisconnected}
          </div>
        )}
        {typeof window !== 'undefined' && window.location.hostname.includes('ais-dev-') && (
          <div className="rounded-xl border border-[#FBBF24]/45 bg-[#FBBF24]/10 px-3 py-2 text-xs text-[#92400E] dark:text-[#FBBF24]">
            {t.aisDevProxyWarning}
          </div>
        )}
        <p className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">{t.diagWarningEaUpdate}</p>
      </div>

      {error && (
        <div className="rounded-xl border border-[#F87171]/45 bg-[#F87171]/10 px-4 py-2.5 text-xs text-[#DC2626] dark:text-[#F87171]">
          {error}
        </div>
      )}

      {/* Workbench Tabs + Primary Drawer Action */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedTabs
          value={tab}
          onChange={setTab}
          size="md"
          options={[
            {
              value: 'ROUTES',
              label: lang === 'es' ? 'Rutas activas' : 'Active routes',
              icon: <GitBranch className="h-3.5 w-3.5" />,
              badge: routes.length,
            },
            {
              value: 'SYMBOLS',
              label: lang === 'es' ? 'Símbolos' : 'Symbol mapping',
              icon: <Layers className="h-3.5 w-3.5" />,
              badge: symbolMappings.length,
            },
            {
              value: 'DIAGNOSTICS',
              label: lang === 'es' ? 'Diagnóstico y guía' : 'Diagnostics & guide',
              icon: <Activity className="h-3.5 w-3.5" />,
              badge: executionEvents.length,
            },
          ]}
        />

        <div className="flex items-center gap-2">
          {tab === 'ROUTES' && (
            <button
              type="button"
              onClick={() => setShowNewRoute(true)}
              className="tcc-btn-gradient inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              {t.newRoute}
            </button>
          )}
          {tab === 'SYMBOLS' && (
            <button
              type="button"
              onClick={() => setShowNewMapping(true)}
              className="tcc-btn-gradient inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              {t.addMapping}
            </button>
          )}
        </div>
      </div>

      {/* TAB 1: Active Routes Ledger */}
      {tab === 'ROUTES' && (
        <div className="tcc-panel rounded-2xl p-5">
          <SectionHeader
            title={`${t.routesTitle} (${routes.length})`}
            right={
              <button
                type="button"
                onClick={() => setShowNewRoute(true)}
                className="tcc-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs"
              >
                <Plus className="h-3.5 w-3.5 text-[#4F46E5] dark:text-[#A5B4FC]" />
                {t.createRoute}
              </button>
            }
          />
          {routes.length === 0 ? (
            <EmptyState
              icon={<GitBranch className="h-5 w-5" />}
              title={t.noRoutes}
              action={
                <button
                  type="button"
                  onClick={() => setShowNewRoute(true)}
                  className="tcc-btn-gradient inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {t.newRoute}
                </button>
              }
            />
          ) : (
            <>
              <div className="mt-3 hidden overflow-x-auto md:block">
                <table className="w-full min-w-[780px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200/80 text-[11px] uppercase tracking-wider text-[#64748B] dark:border-white/[0.07] dark:text-[#9CA3AF]">
                      <th className="py-2 pr-4 font-medium">{t.colRoute}</th>
                      <th className="py-2 px-3 font-medium">{t.colMasterSlave}</th>
                      <th className="py-2 px-3 font-medium">{t.colLotMode}</th>
                      <th className="py-2 px-3 font-medium">{t.colFilters}</th>
                      <th className="py-2 px-3 font-medium">{t.colState}</th>
                      <th className="py-2 pl-3 text-right font-medium">{t.colActions}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                    {routes.map((r) => (
                      <tr
                        key={r.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-[#202A40]/45 transition-colors"
                      >
                        <td className="py-3 pr-4">
                          <div className="font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                            {r.name}
                          </div>
                          <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                            {r.groupName}
                          </div>
                        </td>
                        <td className="py-3 px-3 font-medium text-[#0F172A] dark:text-[#E5E7EB]">
                          <span>{accountName(r.masterAccountId)}</span>
                          <span className="mx-2 font-mono text-[#4F46E5] dark:text-[#A5B4FC]">
                            →
                          </span>
                          <span>{accountName(r.slaveAccountId)}</span>
                        </td>
                        <td className="py-3 px-3 font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                          {r.lotMode} ({r.lotValue})
                        </td>
                        <td className="py-3 px-3 text-[#64748B] dark:text-[#9CA3AF]">
                          {r.directionFilter}
                          {r.symbolFilter ? ` · ${r.symbolFilter}` : ''}
                        </td>
                        <td className="py-3 px-3">
                          <StatusIndicator
                            tone={r.isPaused || copierGlobal.isPaused ? 'warning' : 'positive'}
                            label={r.isPaused || copierGlobal.isPaused ? t.paused : t.active}
                          />
                        </td>
                        <td className="py-3 pl-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              onClick={() => handleSwapDirection(r)}
                              title={t.swapTitle}
                              className="tcc-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs"
                            >
                              <ArrowLeftRight className="h-3 w-3 text-[#4F46E5] dark:text-[#A5B4FC]" />
                              {t.swap}
                            </button>
                            <button
                              onClick={() => handleToggleRoutePause(r)}
                              className="tcc-btn-secondary rounded-lg px-2.5 py-1 text-xs"
                            >
                              {r.isPaused ? t.resume : t.pause}
                            </button>
                            <button
                              onClick={() => setDeleteRouteId(r.id)}
                              aria-label={t.remove}
                              className="rounded-lg border border-[#F87171]/35 p-1.5 text-[#DC2626] hover:bg-[#F87171]/15 dark:text-[#F87171] transition-colors"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile Routes Cards */}
              <div className="mt-3 divide-y divide-slate-200/75 dark:divide-white/[0.06] md:hidden">
                {routes.map((r) => (
                  <div key={r.id} className="py-3 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                        {r.name}
                      </span>
                      <StatusIndicator
                        tone={r.isPaused || copierGlobal.isPaused ? 'warning' : 'positive'}
                        label={r.isPaused || copierGlobal.isPaused ? t.paused : t.active}
                      />
                    </div>
                    <div className="text-[#0F172A] dark:text-[#E5E7EB]">
                      {accountName(r.masterAccountId)} → {accountName(r.slaveAccountId)}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <span className="font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                        {r.lotMode} ({r.lotValue})
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => handleSwapDirection(r)}
                          className="tcc-btn-secondary rounded-lg px-2 py-1 text-[11px]"
                        >
                          {t.swap}
                        </button>
                        <button
                          onClick={() => handleToggleRoutePause(r)}
                          className="tcc-btn-secondary rounded-lg px-2 py-1 text-[11px]"
                        >
                          {r.isPaused ? t.resume : t.pause}
                        </button>
                        <button
                          onClick={() => setDeleteRouteId(r.id)}
                          aria-label={t.remove}
                          className="rounded-lg border border-[#F87171]/35 p-1 text-[#DC2626] dark:text-[#F87171]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 2: Symbol Mapping Table */}
      {tab === 'SYMBOLS' && (
        <div className="tcc-panel rounded-2xl p-5">
          <SectionHeader
            title={t.symbolTitle}
            subtitle={t.symbolSubtitle}
            right={
              <button
                type="button"
                onClick={() => setShowNewMapping(true)}
                className="tcc-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs"
              >
                <Plus className="h-3.5 w-3.5 text-[#4F46E5] dark:text-[#A5B4FC]" />
                {t.addMapping}
              </button>
            }
          />
          {symbolMappings.length === 0 ? (
            <EmptyState
              icon={<Layers className="h-5 w-5" />}
              title={lang === 'es' ? 'Sin mapeos configurados' : 'No symbol mappings yet'}
              description={t.symbolSubtitle}
              action={
                <button
                  type="button"
                  onClick={() => setShowNewMapping(true)}
                  className="tcc-btn-gradient inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {t.addMapping}
                </button>
              }
            />
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[700px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200/80 text-[11px] uppercase tracking-wider text-[#64748B] dark:border-white/[0.07] dark:text-[#9CA3AF]">
                    <th className="py-2 pr-3 font-medium">{t.colCanonical}</th>
                    <th className="py-2 px-3 font-medium">{t.colBrokerSym}</th>
                    <th className="py-2 px-3 font-medium">{t.colAccount}</th>
                    <th className="py-2 px-3 text-right font-medium">{t.colContract}</th>
                    <th className="py-2 px-3 text-right font-medium">{t.colDigits}</th>
                    <th className="py-2 px-3 text-right font-medium">{t.colTick}</th>
                    <th className="py-2 px-3 text-right font-medium">{t.colMinMaxStep}</th>
                    <th className="py-2 pl-3 text-right font-medium">{t.colAction}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                  {symbolMappings.map((m) => (
                    <tr key={m.id}>
                      <td className="py-2.5 pr-3 font-mono font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                        {m.canonicalSymbol}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[#4F46E5] dark:text-[#A5B4FC]">
                        {m.brokerSymbol}
                      </td>
                      <td className="py-2.5 px-3 text-[#64748B] dark:text-[#9CA3AF]">
                        {m.accountId ? accountName(m.accountId) : t.globalLabel}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {m.contractSize}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{m.digits}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {m.tickValue}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {m.minVolume} / {m.maxVolume} / {m.volumeStep || volumeStep}
                      </td>
                      <td className="py-2.5 pl-3 text-right">
                        <button
                          onClick={() => handleDeleteMapping(m.id)}
                          className="text-[#DC2626] hover:underline dark:text-[#F87171]"
                        >
                          {t.remove}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Diagnostics & Setup Guide */}
      {tab === 'DIAGNOSTICS' && (
        <div className="space-y-4">
          <CopierSetupGuide
            lang={lang}
            accounts={accounts}
            routes={routes}
            symbolMappings={symbolMappings}
            copierGlobal={copierGlobal}
            onNavigate={onNavigate}
            defaultOpen={true}
          />

          <div className="tcc-panel rounded-2xl p-5">
            <SectionHeader title={t.diagnosticsTitle} />
            {executionEvents.length === 0 ? (
              <p className="mt-3 text-xs text-[#64748B] dark:text-[#9CA3AF]">
                {t.noDiagnostics}
              </p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[720px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200/80 text-[11px] uppercase tracking-wider text-[#64748B] dark:border-white/[0.07] dark:text-[#9CA3AF]">
                      <th className="py-2 pr-3 font-medium">{t.diagEvent}</th>
                      <th className="py-2 px-3 font-medium">{t.diagMasterSlave}</th>
                      <th className="py-2 px-3 font-medium">{t.diagStatus}</th>
                      <th className="py-2 px-3 font-medium">{t.diagDetail}</th>
                      <th className="py-2 pl-3 text-right font-medium">{t.diagTime}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                    {executionEvents.slice(0, 20).map((evt) => {
                      const tone =
                        evt.status === 'ACCEPTED' || evt.status === 'DISPATCHED'
                          ? 'positive'
                          : evt.status === 'BLOCKED'
                            ? 'warning'
                            : 'negative';
                      return (
                        <tr key={evt.id}>
                          <td className="py-2.5 pr-3 font-mono font-medium text-[#0F172A] dark:text-[#E5E7EB]">
                            {evt.eventType}
                          </td>
                          <td className="py-2.5 px-3 text-[#64748B] dark:text-[#9CA3AF]">
                            {evt.sourceAccountId ? accountName(evt.sourceAccountId) : '—'} →{' '}
                            {evt.targetAccountId ? accountName(evt.targetAccountId) : '—'}
                          </td>
                          <td className="py-2.5 px-3">
                            <StatusIndicator tone={tone} label={evt.status} />
                          </td>
                          <td className="py-2.5 px-3 text-[#64748B] dark:text-[#9CA3AF]">
                            {evt.errorMessage || evt.details || evt.originTradeUid || '—'}
                          </td>
                          <td className="py-2.5 pl-3 text-right font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                            {new Date(evt.createdAt).toLocaleTimeString()}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Slide-Over New Route Drawer */}
      <SlideDrawer
        open={showNewRoute}
        onClose={() => setShowNewRoute(false)}
        title={t.newRoute}
      >
        <form onSubmit={handleCreateRoute} className="space-y-4">
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div>
              <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                {t.colRoute}
              </label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t.routeNamePh}
                className="tcc-input mt-1"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                {t.groupPh}
              </label>
              <input
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder={t.groupPh}
                className="tcc-input mt-1"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                Master
              </label>
              <select
                required
                value={masterId}
                onChange={(e) => setMasterId(e.target.value)}
                className="tcc-input mt-1"
              >
                <option value="">{t.selectMaster}</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.customName} ({a.broker})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                Slave
              </label>
              <select
                required
                value={slaveId}
                onChange={(e) => setSlaveId(e.target.value)}
                className="tcc-input mt-1"
              >
                <option value="">{t.selectSlave}</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.customName} ({a.broker})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                {t.colLotMode}
              </label>
              <select
                value={lotMode}
                onChange={(e) => setLotMode(e.target.value as CopierRoute['lotMode'])}
                className="tcc-input mt-1"
              >
                <option value="RISK_PERCENT">{t.lotRiskPct}</option>
                <option value="SAME">{t.lotSame}</option>
                <option value="MULTIPLIER">{t.lotMultiplier}</option>
                <option value="BALANCE_PROPORTIONAL">{t.lotBalance}</option>
                <option value="EQUITY_PROPORTIONAL">{t.lotEquity}</option>
                <option value="FIXED_LOT">{t.lotFixed}</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                {t.lotValuePh}
              </label>
              <input
                type="number"
                step="0.01"
                value={lotValue}
                onChange={(e) => setLotValue(e.target.value)}
                className="tcc-input mt-1 font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                {t.colFilters}
              </label>
              <select
                value={directionFilter}
                onChange={(e) =>
                  setDirectionFilter(e.target.value as CopierRoute['directionFilter'])
                }
                className="tcc-input mt-1"
              >
                <option value="BOTH">{t.dirBoth}</option>
                <option value="BUY_ONLY">{t.dirBuy}</option>
                <option value="SELL_ONLY">{t.dirSell}</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                {t.symbolFilterPh}
              </label>
              <input
                value={symbolFilter}
                onChange={(e) => setSymbolFilter(e.target.value)}
                placeholder="XAUUSD, EURUSD"
                className="tcc-input mt-1"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                {t.strategyFilterPh}
              </label>
              <input
                value={strategyFilter}
                onChange={(e) => setStrategyFilter(e.target.value)}
                className="tcc-input mt-1"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 border-t border-slate-200/80 pt-4 dark:border-white/[0.07]">
            <button
              type="button"
              onClick={() => setShowNewRoute(false)}
              className="tcc-btn-secondary rounded-lg px-4 py-2 text-xs"
            >
              {tc.confirmCancel}
            </button>
            <button type="submit" className="tcc-btn-gradient rounded-lg px-4 py-2 text-xs">
              {t.createRoute}
            </button>
          </div>
        </form>
      </SlideDrawer>

      {/* Slide-Over Symbol Mapping Drawer */}
      <SlideDrawer
        open={showNewMapping}
        onClose={() => setShowNewMapping(false)}
        title={t.addMapping}
        subtitle={t.symbolSubtitle}
      >
        <form onSubmit={handleCreateMapping} className="space-y-4">
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div>
              <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                {t.colCanonical}
              </label>
              <input
                required
                value={canonicalSymbol}
                onChange={(e) => setCanonicalSymbol(e.target.value)}
                placeholder={t.canonicalPh}
                className="tcc-input mt-1 font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                {t.colBrokerSym}
              </label>
              <input
                required
                value={brokerSymbol}
                onChange={(e) => setBrokerSymbol(e.target.value)}
                placeholder={t.brokerSymPh}
                className="tcc-input mt-1 font-mono"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                {t.colAccount}
              </label>
              <select
                value={mapAccountId}
                onChange={(e) => setMapAccountId(e.target.value)}
                className="tcc-input mt-1"
              >
                <option value="">{t.globalAll}</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.customName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                {t.colContract}
              </label>
              <input
                type="number"
                step="0.01"
                value={contractSize}
                onChange={(e) => setContractSize(e.target.value)}
                className="tcc-input mt-1 font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                {t.colDigits}
              </label>
              <input
                type="number"
                value={digits}
                onChange={(e) => setDigits(e.target.value)}
                className="tcc-input mt-1 font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                {t.colTick}
              </label>
              <input
                type="number"
                step="0.01"
                value={tickValue}
                onChange={(e) => setTickValue(e.target.value)}
                className="tcc-input mt-1 font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                Min / Max Lot
              </label>
              <div className="mt-1 flex gap-2">
                <input
                  type="number"
                  step="0.01"
                  value={minVolume}
                  onChange={(e) => setMinVolume(e.target.value)}
                  className="tcc-input w-1/2 font-mono"
                />
                <input
                  type="number"
                  step="0.01"
                  value={maxVolume}
                  onChange={(e) => setMaxVolume(e.target.value)}
                  className="tcc-input w-1/2 font-mono"
                />
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 border-t border-slate-200/80 pt-4 dark:border-white/[0.07]">
            <button
              type="button"
              onClick={() => setShowNewMapping(false)}
              className="tcc-btn-secondary rounded-lg px-4 py-2 text-xs"
            >
              {tc.confirmCancel}
            </button>
            <button type="submit" className="tcc-btn-gradient rounded-lg px-4 py-2 text-xs">
              {t.addMapping}
            </button>
          </div>
        </form>
      </SlideDrawer>

      <ConfirmModal
        open={confirmStopOpen}
        title={tc.confirmStopTitle}
        description={tc.confirmStopDesc}
        confirmLabel={tc.confirmStopAction}
        cancelLabel={tc.confirmCancel}
        tone="danger"
        busy={busyConfirm}
        onCancel={() => setConfirmStopOpen(false)}
        onConfirm={async () => {
          setBusyConfirm(true);
          try {
            await onCopierAction('EMERGENCY_STOP');
            setConfirmStopOpen(false);
          } finally {
            setBusyConfirm(false);
          }
        }}
      />

      <ConfirmModal
        open={deleteRouteId !== null}
        title={tc.confirmDeleteRouteTitle}
        description={tc.confirmDeleteRouteDesc}
        confirmLabel={tc.confirmDelete}
        cancelLabel={tc.confirmCancel}
        tone="danger"
        busy={busyConfirm}
        onCancel={() => setDeleteRouteId(null)}
        onConfirm={async () => {
          if (deleteRouteId === null) return;
          setBusyConfirm(true);
          try {
            await handleDeleteRoute(deleteRouteId);
            setDeleteRouteId(null);
          } finally {
            setBusyConfirm(false);
          }
        }}
      />
    </div>
  );
};
