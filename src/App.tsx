import {onIdTokenChanged, signInWithPopup, signOut, User} from 'firebase/auth';
import {
  Activity,
  BarChart3,
  Bell,
  BookOpen,
  BrainCircuit,
  ChevronRight,
  CopyCheck,
  FileText,
  HeartPulse,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Server,
  Settings,
  ShieldAlert,
  Sun,
  Target,
  Wallet,
  X,
} from 'lucide-react';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {OfflineIndicator} from './components/OfflineIndicator';
import {PWAInstallButton} from './components/PWAInstallButton';
import {ToastBanner, ToastState} from './components/ToastBanner';
import {Lang, ThemeMode, translations} from './i18n/translations';
import {apiFetch, setAuthToken} from './lib/api';
import {auth, googleAuthProvider} from './lib/firebase';
import {
  AnalyticsSummary,
  BootstrapPayload,
  CopierGlobalState,
  CopierRoute,
  DashboardPreferences,
  ExecutionEventItem,
  ExecutionLease,
  Mt5Account,
  NavSection,
  NotificationItem,
  RiskProfile,
  TradeItem,
} from './types/trading';
import {AccountsView} from './views/AccountsView';
import {AiAnalystView} from './views/AiAnalystView';
import {AnalyticsView} from './views/AnalyticsView';
import {CopierView} from './views/CopierView';
import {DashboardView} from './views/DashboardView';
import {EmotionsView} from './views/EmotionsView';
import {HistoryView} from './views/HistoryView';
import {NotificationsView} from './views/NotificationsView';
import {PositionsView} from './views/PositionsView';
import {RemoteVpsView} from './views/RemoteVpsView';
import {ReportsView} from './views/ReportsView';
import {RiskView} from './views/RiskView';
import {SettingsView} from './views/SettingsView';
import {StrategiesView} from './views/StrategiesView';

interface NavDef {
  id: NavSection;
  icon: React.ComponentType<{className?: string}>;
}

const WORKSPACE_NAV: NavDef[] = [
  {id: 'dashboard', icon: LayoutDashboard},
  {id: 'copier', icon: CopyCheck},
  {id: 'vps', icon: Server},
  {id: 'accounts', icon: Wallet},
  {id: 'positions', icon: Activity},
];

const RISK_PERFORMANCE_NAV: NavDef[] = [
  {id: 'risk', icon: ShieldAlert},
  {id: 'analytics', icon: BarChart3},
  {id: 'history', icon: BookOpen},
  {id: 'strategies', icon: Target},
  {id: 'emotions', icon: HeartPulse},
  {id: 'reports', icon: FileText},
];

const INTELLIGENCE_NAV: NavDef[] = [{id: 'ai', icon: BrainCircuit}];

const SYSTEM_NAV: NavDef[] = [
  {id: 'notifications', icon: Bell},
  {id: 'settings', icon: Settings},
];

type NavGroupKey = 'workspace' | 'risk_perf' | 'intelligence' | 'system';

const ALL_NAV_GROUPS: Array<{key: NavGroupKey; items: NavDef[]}> = [
  {key: 'workspace', items: WORKSPACE_NAV},
  {key: 'risk_perf', items: RISK_PERFORMANCE_NAV},
  {key: 'intelligence', items: INTELLIGENCE_NAV},
  {key: 'system', items: SYSTEM_NAV},
];

const ALL_NAV_ITEMS: NavDef[] = [
  ...WORKSPACE_NAV,
  ...RISK_PERFORMANCE_NAV,
  ...INTELLIGENCE_NAV,
  ...SYSTEM_NAV,
];

function getInitialLang(): Lang {
  if (typeof window === 'undefined') return 'es';
  const saved = window.localStorage.getItem('tcc_lang');
  return saved === 'en' ? 'en' : 'es';
}

function getInitialTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'dark';
  const saved = window.localStorage.getItem('tcc_theme');
  return saved === 'light' ? 'light' : 'dark';
}

export default function App() {
  const [lang, setLang] = useState<Lang>(getInitialLang);
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);

  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState('');
  const [activeNav, setActiveNav] = useState<NavSection>('dashboard');
  const [selectedRiskAccountId, setSelectedRiskAccountId] = useState<number | null>(null);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const [data, setData] = useState<BootstrapPayload | null>(null);
  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [loadingData, setLoadingData] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [wsConnected, setWsConnected] = useState(false);
  const [lastLiveSyncAt, setLastLiveSyncAt] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  const t = translations[lang];

  const notifyToast = useCallback((message: string, kind: 'success' | 'error' = 'success') => {
    setToast({id: Date.now(), kind, message});
  }, []);

  useEffect(() => {
    window.localStorage.setItem('tcc_lang', lang);
    document.documentElement.lang = lang;
  }, [lang]);

  useEffect(() => {
    window.localStorage.setItem('tcc_theme', theme);
    document.documentElement.classList.toggle('dark', theme === 'dark');
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'dark' ? '#090B12' : '#F6F8FC');
    }
  }, [theme]);

  const loadAll = useCallback(async () => {
    setLoadingData(true);
    setLoadError('');
    try {
      const [boot, anal] = await Promise.all([
        apiFetch<BootstrapPayload>('/api/bootstrap'),
        apiFetch<{analytics: AnalyticsSummary}>('/api/analytics'),
      ]);
      setData(boot);
      setAnalytics(anal.analytics);
      setLastLiveSyncAt(new Date().toISOString());
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Sync error');
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    const unsub = onIdTokenChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user) {
        const token = await user.getIdToken();
        setAuthToken(token);
        await loadAll();
        try {
          await apiFetch('/api/devices/register', {
            method: 'POST',
            body: JSON.stringify({
              deviceName: navigator.userAgent.includes('Mobile')
                ? 'Mobile PWA'
                : 'Web Desktop',
              platform: /iphone|ipad/i.test(navigator.userAgent)
                ? 'MOBILE_IOS'
                : /android/i.test(navigator.userAgent)
                  ? 'MOBILE_ANDROID'
                  : 'WEB_PWA',
            }),
          });
        } catch {
          // non-blocking device register
        }
      } else {
        setAuthToken(null);
        setData(null);
      }
      setAuthReady(true);
    });
    return () => unsub();
  }, [loadAll]);

  useEffect(() => {
    if (!firebaseUser) {
      wsRef.current?.close();
      wsRef.current = null;
      setWsConnected(false);
      return;
    }

    let cancelled = false;
    let reconnectTimer: number | undefined;

    const connectWs = async () => {
      try {
        const token = await firebaseUser.getIdToken();
        const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const ws = new WebSocket(`${proto}//${window.location.host}/ws?token=${encodeURIComponent(token)}`);
        wsRef.current = ws;

        ws.onopen = () => {
          if (!cancelled) setWsConnected(true);
        };

        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(ev.data) as {
              event?: string;
              payload?: unknown;
              timestamp?: string;
            };
            if (!msg.event) return;
            if (msg.event === 'ws:connected') {
              setWsConnected(true);
              return;
            }

            setLastLiveSyncAt(msg.timestamp || new Date().toISOString());

            setData((prev) => {
              if (!prev) return prev;

              switch (msg.event) {
                case 'positions:live': {
                  const p = msg.payload as {accountId: number; positions: TradeItem[]};
                  const others = prev.trades.filter(
                    (tr) => !(tr.accountId === p.accountId && tr.status === 'OPEN'),
                  );
                  const liveIds = new Set(p.positions.map((x) => x.id));
                  const dedupedOthers = others.filter((tr) => !liveIds.has(tr.id));
                  return {
                    ...prev,
                    trades: [...p.positions, ...dedupedOthers],
                  };
                }
                case 'account:created': {
                  const p = msg.payload as {
                    account: Mt5Account;
                    risk?: RiskProfile;
                    lease?: ExecutionLease;
                  };
                  return {
                    ...prev,
                    accounts: prev.accounts.some((a) => a.id === p.account.id)
                      ? prev.accounts
                      : [...prev.accounts, p.account],
                    riskProfiles: p.risk
                      ? [...prev.riskProfiles.filter((r) => r.id !== p.risk!.id), p.risk]
                      : prev.riskProfiles,
                    executionLeases: p.lease
                      ? [...prev.executionLeases.filter((l) => l.id !== p.lease!.id), p.lease]
                      : prev.executionLeases,
                  };
                }
                case 'account:updated': {
                  const acc = msg.payload as Mt5Account;
                  return {
                    ...prev,
                    accounts: prev.accounts.map((a) => (a.id === acc.id ? acc : a)),
                  };
                }
                case 'account:deleted': {
                  const p = msg.payload as {accountId: number};
                  return {
                    ...prev,
                    accounts: prev.accounts.filter((a) => a.id !== p.accountId),
                    trades: prev.trades.filter((tr) => tr.accountId !== p.accountId),
                    copierRoutes: prev.copierRoutes.filter(
                      (r) =>
                        r.masterAccountId !== p.accountId && r.slaveAccountId !== p.accountId,
                    ),
                    riskProfiles: prev.riskProfiles.filter((r) => r.accountId !== p.accountId),
                    executionLeases: prev.executionLeases.filter(
                      (l) => l.accountId !== p.accountId,
                    ),
                  };
                }
                case 'trade:created': {
                  const trade = msg.payload as TradeItem;
                  return {
                    ...prev,
                    trades: [trade, ...prev.trades.filter((tr) => tr.id !== trade.id)],
                  };
                }
                case 'trade:updated': {
                  const trade = msg.payload as TradeItem;
                  const exists = prev.trades.some((tr) => tr.id === trade.id);
                  return {
                    ...prev,
                    trades: exists
                      ? prev.trades.map((tr) => (tr.id === trade.id ? trade : tr))
                      : [trade, ...prev.trades],
                  };
                }
                case 'copier:status': {
                  const status = msg.payload as CopierGlobalState;
                  return {
                    ...prev,
                    copierGlobal: status,
                  };
                }
                case 'copier:route_created': {
                  const route = msg.payload as CopierRoute;
                  return {
                    ...prev,
                    copierRoutes: prev.copierRoutes.some((r) => r.id === route.id)
                      ? prev.copierRoutes
                      : [...prev.copierRoutes, route],
                  };
                }
                case 'copier:route_updated': {
                  const route = msg.payload as CopierRoute;
                  return {
                    ...prev,
                    copierRoutes: prev.copierRoutes.map((r) => (r.id === route.id ? route : r)),
                  };
                }
                case 'copier:route_deleted': {
                  const p = msg.payload as {routeId: number};
                  return {
                    ...prev,
                    copierRoutes: prev.copierRoutes.filter((r) => r.id !== p.routeId),
                  };
                }
                case 'risk:updated': {
                  const rp = msg.payload as RiskProfile;
                  return {
                    ...prev,
                    riskProfiles: prev.riskProfiles.map((r) => (r.id === rp.id ? rp : r)),
                  };
                }
                case 'lease:changed': {
                  const lease = msg.payload as ExecutionLease;
                  return {
                    ...prev,
                    executionLeases: prev.executionLeases.map((l) =>
                      l.accountId === lease.accountId ? lease : l,
                    ),
                  };
                }
                case 'execution:event': {
                  const evt = msg.payload as ExecutionEventItem;
                  return {
                    ...prev,
                    executionEvents: [
                      evt,
                      ...prev.executionEvents.filter((e) => e.id !== evt.id),
                    ].slice(0, 100),
                  };
                }
                case 'notification:created': {
                  const notif = msg.payload as NotificationItem;
                  return {
                    ...prev,
                    notifications: [
                      notif,
                      ...prev.notifications.filter((n) => n.id !== notif.id),
                    ].slice(0, 100),
                  };
                }
                default:
                  return prev;
              }
            });
          } catch {
            // ignore malformed ws payload
          }
        };

        ws.onclose = () => {
          setWsConnected(false);
          if (!cancelled) {
            reconnectTimer = window.setTimeout(connectWs, 2500);
          }
        };
      } catch {
        setWsConnected(false);
      }
    };

    connectWs();

    return () => {
      cancelled = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [firebaseUser]);

  const handleSignIn = async () => {
    setAuthError('');
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : t.auth.signInError);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setAuthToken(null);
    setData(null);
  };

  const handleCopierAction = async (action: 'PAUSE' | 'RESUME' | 'EMERGENCY_STOP') => {
    await apiFetch('/api/copier/global', {
      method: 'POST',
      body: JSON.stringify({action}),
    });
    await loadAll();
    notifyToast(t.common.savedToast);
  };

  const handleNavigate = (section: NavSection, accountId?: number) => {
    if (accountId !== undefined) setSelectedRiskAccountId(accountId);
    setActiveNav(section);
    setMobileDrawerOpen(false);
  };

  const groupLabels: Record<NavGroupKey, string> =
    lang === 'es'
      ? {
          workspace: 'Espacio de trabajo',
          risk_perf: 'Riesgo y Rendimiento',
          intelligence: 'Inteligencia IA',
          system: 'Sistema',
        }
      : {
          workspace: 'Workspace',
          risk_perf: 'Risk & Performance',
          intelligence: 'Intelligence',
          system: 'System',
        };

  const LangThemeControls = (
    <div className="flex items-center gap-1.5 shrink-0">
      <div
        role="group"
        aria-label="Language"
        className="inline-flex rounded-lg border border-slate-200/90 bg-slate-100/80 p-0.5 dark:border-white/[0.08] dark:bg-[#171D2D]"
      >
        {(['es', 'en'] as const).map((code) => (
          <button
            key={code}
            type="button"
            onClick={() => setLang(code)}
            className={`rounded-md px-2 py-1 text-[10px] font-semibold uppercase transition-all whitespace-nowrap ${
              lang === code
                ? 'bg-gradient-to-r from-[#2563EB] to-[#4F46E5] text-white shadow-xs'
                : 'text-[#64748B] hover:text-[#0F172A] dark:text-[#9CA3AF] dark:hover:text-[#E5E7EB]'
            }`}
          >
            {code}
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
        aria-label={theme === 'dark' ? t.header.lightMode : t.header.darkMode}
        title={theme === 'dark' ? t.header.lightMode : t.header.darkMode}
        className="tcc-btn-secondary flex h-7 w-7 items-center justify-center rounded-lg text-[#64748B] dark:text-[#9CA3AF] shrink-0"
      >
        {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
      </button>
    </div>
  );

  const BrandMark = (
    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-[#2563EB] via-[#4F46E5] to-[#7C3AED] text-white shadow-sm">
      <CopyCheck className="h-3.5 w-3.5" />
    </div>
  );

  if (!authReady) {
    return (
      <div className="tcc-app-canvas flex min-h-screen items-center justify-center text-xs text-[#64748B] dark:text-[#9CA3AF]">
        {t.auth.loading}
      </div>
    );
  }

  if (!firebaseUser) {
    return (
      <div className="tcc-app-canvas flex min-h-screen flex-col justify-between px-4 py-6 sm:px-8">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between">
          <div className="flex items-center gap-2.5">
            {BrandMark}
            <span className="font-display text-sm font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
              Trade Command Center{' '}
              <span className="font-mono text-[11px] font-medium text-[#4F46E5] dark:text-[#A5B4FC]">
                MT5
              </span>
            </span>
          </div>
          {LangThemeControls}
        </div>

        <div className="mx-auto my-auto grid w-full max-w-5xl grid-cols-1 items-center gap-10 py-10 lg:grid-cols-12">
          <div className="space-y-6 lg:col-span-7">
            <div className="inline-flex items-center gap-2 border-b border-[#4F46E5]/35 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#4F46E5] dark:text-[#A5B4FC]">
              {lang === 'es'
                ? 'Ejecución Institucional MT5 y Diario'
                : 'MT5 Institutional Execution & Journal'}
            </div>
            <h1 className="font-display text-3xl font-semibold tracking-tight text-[#0F172A] dark:text-[#E5E7EB] sm:text-4xl">
              {lang === 'es' ? 'Control unificado para tus cuentas ' : 'Unified control for '}
              <span className="bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED] bg-clip-text text-transparent">
                MetaTrader 5
              </span>
            </h1>
            <p className="max-w-xl text-sm leading-relaxed text-[#64748B] dark:text-[#9CA3AF]">
              {t.auth.subtitle}
            </p>
            <div className="divide-y divide-slate-200/80 border-y border-slate-200/80 dark:divide-white/[0.07] dark:border-white/[0.07]">
              {[t.auth.bullet1, t.auth.bullet2, t.auth.bullet3].map((bullet, idx) => (
                <div
                  key={bullet}
                  className="flex items-center gap-3 py-3 text-xs text-[#0F172A] dark:text-[#E5E7EB]"
                >
                  <span className="font-mono text-[11px] font-semibold text-[#4F46E5] dark:text-[#A5B4FC]">
                    0{idx + 1}
                  </span>
                  <span>{bullet}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="lg:col-span-5">
            <div className="tcc-panel rounded-2xl p-7 tcc-panel-enter">
              <div className="text-xs font-semibold uppercase tracking-[0.12em] text-[#64748B] dark:text-[#9CA3AF]">
                {lang === 'es' ? 'Acceso seguro' : 'Secure workspace'}
              </div>
              <h2 className="mt-2 font-display text-lg font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                {lang === 'es' ? 'Iniciar sesión en tu consola' : 'Sign in to your console'}
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-[#64748B] dark:text-[#9CA3AF]">
                {lang === 'es'
                  ? 'Sincroniza terminales MT5 PC/VPS, rutas de copia, límites de riesgo y análisis con IA.'
                  : 'Sync PC/VPS MT5 terminals, copier routes, risk guardrails, and AI analytics.'}
              </p>

              {authError && (
                <div className="mt-4 rounded-xl border border-[#F87171]/40 bg-[#F87171]/10 px-3 py-2 text-xs text-[#DC2626] dark:text-[#F87171]">
                  {authError}
                </div>
              )}

              <button
                onClick={handleSignIn}
                className="tcc-btn-gradient mt-6 flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-xs"
              >
                <span>{t.auth.signIn}</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>

        <div className="mx-auto w-full max-w-5xl text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
          Trade Command Center MT5
        </div>
        <OfflineIndicator lang={lang} />
      </div>
    );
  }

  const unreadCount = data?.notifications.filter((n) => !n.isRead).length ?? 0;
  const openCount = data?.trades.filter((tr) => tr.status === 'OPEN').length ?? 0;
  const activeNavLabel = t.nav[activeNav];
  const headerBalance = data?.accounts.reduce((sum, a) => sum + a.balance, 0) ?? 0;
  const headerEquity = data?.accounts.reduce((sum, a) => sum + a.equity, 0) ?? 0;
  const headerFloatPct =
    headerBalance > 0 ? ((headerEquity - headerBalance) / headerBalance) * 100 : 0;

  const userInitial = (firebaseUser.email?.[0] ?? 'T').toUpperCase();

  return (
    <div className="tcc-app-canvas flex min-h-screen text-[#0F172A] dark:text-[#E5E7EB]">
      {/* Categorized Linear-style Collapsible Sidebar */}
      <aside
        className={`tcc-chrome hidden shrink-0 flex-col border-r transition-all duration-200 md:flex ${
          sidebarCollapsed ? 'w-[64px]' : 'w-[232px]'
        }`}
      >
        <div className="flex h-13 items-center justify-between border-b border-slate-200/80 px-3 dark:border-white/[0.07]">
          {!sidebarCollapsed && (
            <div className="flex items-center gap-2.5 min-w-0">
              {BrandMark}
              <div className="min-w-0">
                <div className="font-display text-xs font-bold tracking-tight text-[#0F172A] dark:text-[#E5E7EB] truncate">
                  Trade Command
                </div>
                <div className="font-mono text-[10px] text-[#4F46E5] dark:text-[#A5B4FC]">
                  MT5 Terminal
                </div>
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[#64748B] hover:bg-slate-100 hover:text-[#0F172A] dark:text-[#9CA3AF] dark:hover:bg-[#202A40] dark:hover:text-[#E5E7EB] transition-colors"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="h-3.5 w-3.5" />
            ) : (
              <PanelLeftClose className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        <nav className="flex-1 space-y-5 overflow-y-auto px-2.5 py-4">
          {ALL_NAV_GROUPS.map((group) => (
            <div key={group.key}>
              {!sidebarCollapsed && (
                <div className="mb-1.5 px-2.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#64748B] dark:text-[#9CA3AF]/75">
                  {groupLabels[group.key]}
                </div>
              )}
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = activeNav === item.id;
                  const badge =
                    item.id === 'positions' && openCount > 0
                      ? openCount
                      : item.id === 'notifications' && unreadCount > 0
                        ? unreadCount
                        : null;
                  const badgeDanger = item.id === 'notifications';
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleNavigate(item.id)}
                      title={sidebarCollapsed ? t.nav[item.id] : undefined}
                      className={`group relative flex h-8 w-full items-center ${
                        sidebarCollapsed ? 'justify-center px-1.5' : 'justify-between px-2.5'
                      } rounded-lg text-xs transition-all whitespace-nowrap ${
                        active
                          ? 'bg-gradient-to-r from-[#2563EB]/14 via-[#4F46E5]/14 to-[#7C3AED]/10 font-semibold text-[#0F172A] dark:from-[#2563EB]/22 dark:via-[#4F46E5]/20 dark:to-[#7C3AED]/14 dark:text-[#E5E7EB]'
                          : 'font-medium text-[#64748B] hover:bg-slate-100/90 hover:text-[#0F172A] dark:text-[#9CA3AF] dark:hover:bg-[#202A40]/60 dark:hover:text-[#E5E7EB]'
                      }`}
                    >
                      {active && (
                        <span
                          aria-hidden="true"
                          className="absolute left-0 top-1.5 bottom-1.5 w-[2.5px] rounded-r-full bg-gradient-to-b from-[#2563EB] via-[#4F46E5] to-[#7C3AED]"
                        />
                      )}
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon
                          className={`h-3.5 w-3.5 shrink-0 transition-colors ${
                            active
                              ? 'text-[#4F46E5] dark:text-[#A5B4FC]'
                              : 'text-[#64748B] group-hover:text-[#0F172A] dark:text-[#9CA3AF] dark:group-hover:text-[#E5E7EB]'
                          }`}
                        />
                        {!sidebarCollapsed && <span className="truncate">{t.nav[item.id]}</span>}
                      </span>
                      {!sidebarCollapsed && badge !== null && (
                        <span
                          className={`font-mono text-[10px] font-semibold tabular-nums ${
                            badgeDanger
                              ? 'text-[#DC2626] dark:text-[#F87171]'
                              : 'text-[#4F46E5] dark:text-[#A5B4FC]'
                          }`}
                        >
                          {badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="border-t border-slate-200/80 p-2.5 dark:border-white/[0.07]">
          <div
            className={`flex items-center ${
              sidebarCollapsed ? 'justify-center' : 'justify-between gap-2'
            } rounded-lg px-2 py-1.5`}
          >
            {!sidebarCollapsed && (
              <div className="flex items-center gap-2 min-w-0">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[#4F46E5]/15 font-mono text-[11px] font-semibold text-[#4F46E5] dark:bg-[#202A40] dark:text-[#A5B4FC]">
                  {userInitial}
                </span>
                <span className="truncate text-[11px] font-medium text-[#64748B] dark:text-[#9CA3AF]">
                  {firebaseUser.email}
                </span>
              </div>
            )}
            <button
              onClick={handleSignOut}
              title={t.header.signOut}
              aria-label={t.header.signOut}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#64748B] hover:bg-slate-100 hover:text-[#DC2626] dark:text-[#9CA3AF] dark:hover:bg-[#202A40] dark:hover:text-[#F87171] transition-colors"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex min-w-0 flex-1 flex-col pb-20 md:pb-0">
        <header className="tcc-chrome sticky top-0 z-30 flex h-13 items-center justify-between gap-3 border-b px-4 md:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              onClick={() => setMobileDrawerOpen(true)}
              aria-label={t.header.openMenu}
              className="tcc-btn-secondary flex h-8 w-8 items-center justify-center rounded-lg md:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-2 truncate text-xs">
              <span className="hidden font-mono text-[11px] text-[#64748B] sm:inline dark:text-[#9CA3AF]">
                MT5
              </span>
              <span className="hidden text-[#64748B]/50 sm:inline dark:text-[#9CA3AF]/40">/</span>
              <span className="font-display text-sm font-semibold text-[#0F172A] dark:text-[#E5E7EB] truncate">
                {activeNavLabel}
              </span>
              {wsConnected && (
                <span className="hidden items-center gap-1.5 border-l border-slate-200 pl-2.5 font-mono text-[11px] text-[#059669] dark:border-white/[0.08] dark:text-[#34D399] sm:inline-flex">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#34D399]" />
                  {t.header.liveLabel}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {data && (
              <div className="hidden items-center divide-x divide-slate-200/80 rounded-lg border border-slate-200/90 bg-white/75 dark:divide-white/[0.08] dark:border-white/[0.08] dark:bg-[#171D2D]/85 lg:flex">
                <button
                  type="button"
                  onClick={() => handleNavigate('accounts')}
                  className="flex items-center gap-2 px-3 py-1 text-left hover:bg-slate-100/70 dark:hover:bg-[#202A40]/70 transition-colors rounded-l-lg"
                >
                  <span className="text-[10px] font-medium uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                    Balance
                  </span>
                  <span className="font-mono text-xs font-semibold text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                    ${headerBalance.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => handleNavigate('positions')}
                  className="flex items-center gap-2 px-3 py-1 text-left hover:bg-slate-100/70 dark:hover:bg-[#202A40]/70 transition-colors rounded-r-lg"
                >
                  <span className="text-[10px] font-medium uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                    {lang === 'es' ? 'Equidad' : 'Equity'}
                  </span>
                  <span className="font-mono text-xs font-semibold text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                    ${headerEquity.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}
                  </span>
                  <span
                    className={`font-mono text-[10px] font-semibold tabular-nums ${
                      headerFloatPct >= 0
                        ? 'text-[#059669] dark:text-[#34D399]'
                        : 'text-[#DC2626] dark:text-[#F87171]'
                    }`}
                  >
                    {headerFloatPct >= 0 ? '+' : ''}
                    {headerFloatPct.toFixed(1)}%
                  </span>
                </button>
              </div>
            )}

            {LangThemeControls}
            <PWAInstallButton lang={lang} />
            <button
              onClick={async () => {
                await loadAll();
                notifyToast(t.common.syncedToast);
              }}
              disabled={loadingData}
              className="tcc-btn-gradient inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-xs disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3 w-3 ${loadingData ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">
                {loadingData ? t.header.syncing : t.header.sync}
              </span>
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1460px] flex-1 px-4 py-5 md:px-6 md:py-6">
          {loadError && (
            <div className="mb-4 rounded-xl border border-[#F87171]/40 bg-[#F87171]/10 px-4 py-2.5 text-xs text-[#DC2626] dark:text-[#F87171]">
              {loadError}
            </div>
          )}

          {!data ? (
            <div className="space-y-4">
              <div className="tcc-panel h-24 animate-pulse rounded-2xl" />
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                <div className="tcc-panel h-80 animate-pulse rounded-2xl lg:col-span-8" />
                <div className="tcc-panel h-80 animate-pulse rounded-2xl lg:col-span-4" />
              </div>
            </div>
          ) : (
            <>
              {activeNav === 'dashboard' && (
                <DashboardView
                  lang={lang}
                  theme={theme}
                  accounts={data.accounts}
                  capitalMovements={data.capitalMovements}
                  riskProfiles={data.riskProfiles}
                  trades={data.trades}
                  routes={data.copierRoutes}
                  symbolMappings={data.symbolMappings}
                  analytics={analytics}
                  copierGlobal={data.copierGlobal}
                  leases={data.executionLeases}
                  notifications={data.notifications}
                  dashboardPreferences={data.dashboardPreferences}
                  lastLiveSyncAt={lastLiveSyncAt}
                  onCopierAction={handleCopierAction}
                  onNavigate={handleNavigate}
                  onPreferencesChange={(prefs: DashboardPreferences) =>
                    setData((prev) =>
                      prev ? {...prev, dashboardPreferences: prefs} : prev,
                    )
                  }
                />
              )}
              {activeNav === 'accounts' && (
                <AccountsView
                  lang={lang}
                  accounts={data.accounts}
                  capitalMovements={data.capitalMovements}
                  onRefresh={loadAll}
                  onNotify={notifyToast}
                />
              )}
              {activeNav === 'copier' && (
                <CopierView
                  lang={lang}
                  accounts={data.accounts}
                  routes={data.copierRoutes}
                  symbolMappings={data.symbolMappings}
                  executionEvents={data.executionEvents}
                  copierGlobal={data.copierGlobal}
                  trades={data.trades}
                  riskProfiles={data.riskProfiles}
                  onCopierAction={handleCopierAction}
                  onNavigate={handleNavigate}
                  onRefresh={loadAll}
                  onNotify={notifyToast}
                />
              )}
              {activeNav === 'vps' && (
                <RemoteVpsView
                  lang={lang}
                  accounts={data.accounts}
                  trades={data.trades}
                  onRefreshBootstrap={loadAll}
                  onNotify={notifyToast}
                />
              )}
              {activeNav === 'risk' && (
                <RiskView
                  lang={lang}
                  theme={theme}
                  accounts={data.accounts}
                  riskProfiles={data.riskProfiles}
                  trades={data.trades}
                  initialAccountId={selectedRiskAccountId}
                  onRefresh={loadAll}
                  onNotify={notifyToast}
                />
              )}
              {activeNav === 'positions' && (
                <PositionsView
                  lang={lang}
                  accounts={data.accounts}
                  trades={data.trades}
                  executionEvents={data.executionEvents}
                  lastLiveSyncAt={lastLiveSyncAt}
                />
              )}
              {activeNav === 'history' && (
                <HistoryView
                  lang={lang}
                  accounts={data.accounts}
                  trades={data.trades}
                  strategies={data.strategies}
                  onRefresh={loadAll}
                  onNotify={notifyToast}
                />
              )}
              {activeNav === 'emotions' && (
                <EmotionsView
                  lang={lang}
                  accounts={data.accounts}
                  trades={data.trades}
                  emotionalLogs={data.emotionalLogs}
                  onRefresh={loadAll}
                  onNotify={notifyToast}
                />
              )}
              {activeNav === 'strategies' && (
                <StrategiesView
                  lang={lang}
                  strategies={data.strategies}
                  trades={data.trades}
                  onRefresh={loadAll}
                  onNotify={notifyToast}
                />
              )}
              {activeNav === 'analytics' && (
                <AnalyticsView
                  lang={lang}
                  theme={theme}
                  accounts={data.accounts}
                  strategies={data.strategies}
                  trades={data.trades}
                  capitalMovements={data.capitalMovements}
                  riskProfiles={data.riskProfiles}
                />
              )}
              {activeNav === 'ai' && (
                <AiAnalystView
                  lang={lang}
                  accounts={data.accounts}
                  trades={data.trades}
                />
              )}
              {activeNav === 'reports' && (
                <ReportsView lang={lang} accounts={data.accounts} />
              )}
              {activeNav === 'notifications' && (
                <NotificationsView
                  lang={lang}
                  notifications={data.notifications}
                  preferences={data.notificationPreferences}
                  onRefresh={loadAll}
                  onNotify={notifyToast}
                />
              )}
              {activeNav === 'settings' && (
                <SettingsView
                  lang={lang}
                  accounts={data.accounts}
                  leases={data.executionLeases}
                  devices={data.authorizedDevices}
                  auditLogs={data.auditLogs}
                  backups={data.backups}
                  onRefresh={loadAll}
                  onNotify={notifyToast}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Mobile PWA Bottom Bar */}
      <nav className="tcc-chrome fixed bottom-0 left-0 right-0 z-40 grid h-15 grid-cols-5 border-t md:hidden">
        {(
          [
            ['dashboard', t.mobileNav.dashboard, LayoutDashboard],
            ['copier', t.mobileNav.copier, CopyCheck],
            ['positions', t.mobileNav.positions, Activity],
            ['accounts', t.mobileNav.accounts, Wallet],
            ['ai', t.mobileNav.ai, BrainCircuit],
          ] as const
        ).map(([id, label, Icon]) => {
          const active = activeNav === id;
          return (
            <button
              key={id}
              onClick={() => handleNavigate(id)}
              className={`flex min-h-[44px] flex-col items-center justify-center text-[10px] font-medium transition-colors ${
                active
                  ? 'text-[#4F46E5] dark:text-[#A5B4FC]'
                  : 'text-[#64748B] dark:text-[#9CA3AF]'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span className="mt-0.5 truncate max-w-[64px]">{label}</span>
            </button>
          );
        })}
      </nav>

      {/* Categorized Mobile Navigation Drawer */}
      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-50 flex bg-black/65 backdrop-blur-sm md:hidden">
          <div className="flex w-72 flex-col border-r border-slate-200/80 bg-white p-4 dark:border-white/[0.08] dark:bg-[#101421]">
            <div className="flex items-center justify-between border-b border-slate-200/80 pb-3 dark:border-white/[0.07]">
              <div className="flex items-center gap-2">
                {BrandMark}
                <span className="font-display text-sm font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                  Trade Command
                </span>
              </div>
              <button
                onClick={() => setMobileDrawerOpen(false)}
                aria-label={t.header.closeMenu}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-[#64748B] hover:bg-slate-100 dark:text-[#9CA3AF] dark:hover:bg-[#202A40]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-3 flex-1 space-y-4 overflow-y-auto">
              {ALL_NAV_GROUPS.map((group) => (
                <div key={group.key}>
                  <div className="mb-1 px-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#64748B] dark:text-[#9CA3AF]">
                    {groupLabels[group.key]}
                  </div>
                  <div className="space-y-0.5">
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const active = activeNav === item.id;
                      return (
                        <button
                          key={item.id}
                          onClick={() => handleNavigate(item.id)}
                          className={`flex min-h-[40px] w-full items-center gap-2.5 rounded-lg px-2.5 text-xs font-medium transition-colors ${
                            active
                              ? 'bg-[#4F46E5]/15 font-semibold text-[#4F46E5] dark:bg-[#202A40] dark:text-[#A5B4FC]'
                              : 'text-[#64748B] hover:bg-slate-100 dark:text-[#9CA3AF] dark:hover:bg-[#202A40]/60'
                          }`}
                        >
                          <Icon className="h-4 w-4 shrink-0" />
                          <span>{t.nav[item.id]}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
              {ALL_NAV_ITEMS.length === 0 && null}
            </div>
            <button
              onClick={handleSignOut}
              className="mt-3 flex min-h-[44px] items-center gap-2 border-t border-slate-200/80 pt-3 text-xs text-[#64748B] dark:border-white/[0.07] dark:text-[#9CA3AF]"
            >
              <LogOut className="h-4 w-4" />
              <span className="truncate">
                {t.header.signOut} ({firebaseUser.email})
              </span>
            </button>
          </div>
          <div className="flex-1" onClick={() => setMobileDrawerOpen(false)} />
        </div>
      )}

      <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
      <OfflineIndicator lang={lang} />
    </div>
  );
}
