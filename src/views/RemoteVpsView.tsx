import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  CalendarClock,
  Check,
  Clock,
  Code2,
  Copy,
  Cpu,
  Download,
  HardDrive,
  History,
  KeyRound,
  Monitor,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Server,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Square,
  Terminal,
  Trash2,
  TrendingUp,
  Unlock,
  Wifi,
  WifiOff,
} from 'lucide-react';
import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {ConfirmModal} from '../components/ConfirmModal';
import {
  EmptyState,
  PageHeader,
  SectionHeader,
  SlideDrawer,
  StatusIndicator,
} from '../components/ui/WorkspacePrimitives';
import {Lang} from '../i18n/translations';
import {apiFetch} from '../lib/api';
import {
  CopyExecutionJob,
  Mt5Account,
  TradeItem,
  VpsAccountBinding,
  VpsAccountRole,
  VpsControlCommand,
  VpsLogItem,
  VpsNodeItem,
  VpsScheduleException,
  VpsScheduleRule,
  VpsTelemetrySample,
} from '../types/trading';

type VpsSubSection =
  | 'OVERVIEW'
  | 'CONNECTION'
  | 'ACCOUNTS'
  | 'COPY_TRADING'
  | 'SCHEDULE'
  | 'RISK'
  | 'PERFORMANCE'
  | 'LOGS'
  | 'SETTINGS';

interface ScheduleEvalSummary {
  mode: 'AUTO' | 'MANUAL';
  effectiveState: 'RUNNING' | 'PAUSED_NEW' | 'STOPPED';
  allowNewCopies: boolean;
  allowLifecycleSync: boolean;
  shouldCloseOnSessionEnd: boolean;
  activeRuleName: string | null;
  timezone: string;
  localDate: string;
  localTime: string;
  reason: string;
}

interface VpsOverviewResponse {
  vpsNodes: VpsNodeItem[];
  vpsAccountBindings: VpsAccountBinding[];
  vpsSchedules: VpsScheduleRule[];
  vpsScheduleExceptions: VpsScheduleException[];
  copyExecutionJobs: CopyExecutionJob[];
  vpsTelemetrySamples: VpsTelemetrySample[];
  vpsControlCommands: VpsControlCommand[];
  vpsLogs: VpsLogItem[];
  scheduleEvaluations: Record<number, ScheduleEvalSummary>;
}

interface RemoteVpsViewProps {
  lang: Lang;
  accounts: Mt5Account[];
  trades: TradeItem[];
  onRefreshBootstrap: () => Promise<void>;
  onNotify?: (msg: string, kind?: 'success' | 'error') => void;
}

const WEEKDAYS_ES = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const WEEKDAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const TIMEZONES = [
  'America/New_York',
  'Europe/London',
  'UTC',
  'America/Chicago',
  'America/Santo_Domingo',
  'America/Mexico_City',
  'Europe/Madrid',
  'Asia/Tokyo',
];

function formatUptime(seconds: number | null): string {
  if (!seconds || seconds <= 0) return '—';
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function parseJsonArr<T>(raw: string | null | undefined): T[] {
  if (!raw) return [];
  try {
    const p = JSON.parse(raw);
    return Array.isArray(p) ? (p as T[]) : [];
  } catch {
    return [];
  }
}

export const RemoteVpsView: React.FC<RemoteVpsViewProps> = ({
  lang,
  accounts,
  trades,
  onRefreshBootstrap,
  onNotify,
}) => {
  const es = lang === 'es';
  const backendUrl = typeof window !== 'undefined' ? window.location.origin : '';

  const [section, setSection] = useState<VpsSubSection>('OVERVIEW');
  const [overview, setOverview] = useState<VpsOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedNodeId, setSelectedNodeId] = useState<number | null>(null);

  // Add/Edit VPS Drawer
  const [vpsDrawerOpen, setVpsDrawerOpen] = useState(false);
  const [editingNode, setEditingNode] = useState<VpsNodeItem | null>(null);
  const [vpsName, setVpsName] = useState('VPS Trading NYC');
  const [vpsHost, setVpsHost] = useState('');
  const [vpsPort, setVpsPort] = useState('3389');
  const [vpsRdpMode, setVpsRdpMode] = useState<VpsNodeItem['rdpMode']>('TUNNEL_TAILSCALE');
  const [vpsRdpEndpoint, setVpsRdpEndpoint] = useState('');
  const [vpsUser, setVpsUser] = useState('Administrator');
  const [vpsPass, setVpsPass] = useState('');
  const [vpsAutoReconnect, setVpsAutoReconnect] = useState(true);
  const [vpsHeartbeatSec, setVpsHeartbeatSec] = useState('2');
  const [issuedTokenBanner, setIssuedTokenBanner] = useState<string>('');
  const [tokenCopied, setTokenCopied] = useState(false);
  const [urlCopied, setUrlCopied] = useState(false);
  const [testResult, setTestResult] = useState<{
    agentAlive: boolean;
    tcpReachable: boolean;
    message: string;
  } | null>(null);

  // Bind Account Drawer (max 5)
  const [bindDrawerOpen, setBindDrawerOpen] = useState(false);
  const [bindAccountId, setBindAccountId] = useState('');
  const [bindTerminalPath, setBindTerminalPath] = useState('C:\\MT5_Terminals\\Terminal1\\terminal64.exe');
  const [bindRole, setBindRole] = useState<VpsAccountRole>('FOLLOWER');
  const [bindLotMode, setBindLotMode] = useState<VpsAccountBinding['lotMode']>('RISK_PERCENT');
  const [bindLotValue, setBindLotValue] = useState('1.0');
  const [bindRiskPct, setBindRiskPct] = useState('1.0');
  const [bindPrefix, setBindPrefix] = useState('');
  const [bindSuffix, setBindSuffix] = useState('');

  // Schedule Form
  const [schedName, setSchedName] = useState('Sesión NY + Londres');
  const [schedTz, setSchedTz] = useState('America/New_York');
  const [schedDays, setSchedDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [schedStart, setSchedStart] = useState('08:00');
  const [schedEnd, setSchedEnd] = useState('17:00');

  // Exception Form
  const [excDate, setExcDate] = useState('');
  const [excType, setExcType] = useState<'HOLIDAY_BLOCK' | 'CUSTOM_WINDOW'>('HOLIDAY_BLOCK');
  const [excStart, setExcStart] = useState('09:00');
  const [excEnd, setExcEnd] = useState('13:00');
  const [excNote, setExcNote] = useState('');

  // Filters & Inspectors
  const [jobStatusFilter, setJobStatusFilter] = useState<string>('ALL');
  const [jobAccountFilter, setJobAccountFilter] = useState<string>('ALL');
  const [selectedJob, setSelectedJob] = useState<CopyExecutionJob | null>(null);
  const [logCategoryFilter, setLogCategoryFilter] = useState<string>('ALL');
  const [logSeverityFilter, setLogSeverityFilter] = useState<string>('ALL');
  const [previewCompanion, setPreviewCompanion] = useState<{name: string; content: string} | null>(null);
  const [confirmDeleteNode, setConfirmDeleteNode] = useState<VpsNodeItem | null>(null);

  const loadOverview = useCallback(async () => {
    try {
      const data = await apiFetch<VpsOverviewResponse>('/api/vps/overview');
      setOverview(data);
      if (data.vpsNodes.length > 0 && (!selectedNodeId || !data.vpsNodes.some((n) => n.id === selectedNodeId))) {
        setSelectedNodeId(data.vpsNodes[0].id);
      }
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Error cargando VPS Manager', 'error');
    } finally {
      setLoading(false);
    }
  }, [onNotify, selectedNodeId]);

  useEffect(() => {
    void loadOverview();
    const timer = window.setInterval(() => {
      void loadOverview();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [loadOverview]);

  const nodes = overview?.vpsNodes ?? [];
  const activeNode = nodes.find((n) => n.id === selectedNodeId) ?? nodes[0] ?? null;
  const nodeBindings = useMemo(
    () => (overview?.vpsAccountBindings ?? []).filter((b) => b.vpsNodeId === activeNode?.id),
    [overview, activeNode?.id],
  );
  const nodeSchedules = useMemo(
    () => (overview?.vpsSchedules ?? []).filter((s) => s.vpsNodeId === activeNode?.id),
    [overview, activeNode?.id],
  );
  const nodeExceptions = useMemo(
    () => (overview?.vpsScheduleExceptions ?? []).filter((e) => e.vpsNodeId === activeNode?.id),
    [overview, activeNode?.id],
  );
  const nodeJobs = useMemo(
    () => (overview?.copyExecutionJobs ?? []).filter((j) => j.vpsNodeId === activeNode?.id),
    [overview, activeNode?.id],
  );
  const nodeSamples = useMemo(
    () => (overview?.vpsTelemetrySamples ?? []).filter((s) => s.vpsNodeId === activeNode?.id),
    [overview, activeNode?.id],
  );
  const nodeLogs = useMemo(
    () => (overview?.vpsLogs ?? []).filter((l) => l.vpsNodeId === activeNode?.id),
    [overview, activeNode?.id],
  );
  const activeEval = activeNode ? overview?.scheduleEvaluations?.[activeNode.id] : undefined;

  const accountById = useCallback(
    (id: number) => accounts.find((a) => a.id === id),
    [accounts],
  );

  // Metrics calculated strictly from real copy jobs
  const copyMetrics = useMemo(() => {
    const todayPrefix = new Date().toISOString().slice(0, 10);
    const todayJobs = nodeJobs.filter((j) => j.createdAt.slice(0, 10) === todayPrefix);
    const executed = nodeJobs.filter((j) => j.status === 'EXECUTED' || j.status === 'RECONCILED');
    const failed = nodeJobs.filter((j) => j.status === 'FAILED');
    const rejected = nodeJobs.filter((j) => j.status === 'REJECTED');
    const latencies = executed
      .map((j) => j.executionTimeMs)
      .filter((n): n is number => typeof n === 'number' && n >= 0);
    const avgMs =
      latencies.length > 0
        ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
        : null;
    const totalDecided = executed.length + failed.length;
    const successRate = totalDecided > 0 ? Math.round((executed.length / totalDecided) * 100) : null;
    return {
      todayCount: todayJobs.length,
      executedCount: executed.length,
      failedCount: failed.length,
      rejectedCount: rejected.length,
      avgMs,
      successRate,
    };
  }, [nodeJobs]);

  const handleSaveVpsNode = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingNode) {
        await apiFetch(`/api/vps/nodes/${editingNode.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name: vpsName,
            host: vpsHost,
            port: Number(vpsPort),
            rdpMode: vpsRdpMode,
            rdpEndpoint: vpsRdpEndpoint,
            username: vpsUser,
            password: vpsPass || undefined,
            autoReconnect: vpsAutoReconnect,
            heartbeatIntervalSec: Number(vpsHeartbeatSec),
          }),
        });
      } else {
        const res = await apiFetch<{vpsNode: VpsNodeItem; agentToken: string}>('/api/vps/nodes', {
          method: 'POST',
          body: JSON.stringify({
            name: vpsName,
            host: vpsHost,
            port: Number(vpsPort),
            rdpMode: vpsRdpMode,
            rdpEndpoint: vpsRdpEndpoint,
            username: vpsUser,
            password: vpsPass,
            autoReconnect: vpsAutoReconnect,
            heartbeatIntervalSec: Number(vpsHeartbeatSec),
          }),
        });
        setIssuedTokenBanner(res.agentToken);
        setSelectedNodeId(res.vpsNode.id);
      }
      setVpsPass('');
      setVpsDrawerOpen(false);
      setEditingNode(null);
      await loadOverview();
      onNotify?.(es ? 'VPS guardado correctamente.' : 'VPS saved.');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Error guardando VPS', 'error');
    }
  };

  const handleRotateToken = async (node: VpsNodeItem) => {
    try {
      const res = await apiFetch<{newAgentToken?: string}>(`/api/vps/nodes/${node.id}`, {
        method: 'PATCH',
        body: JSON.stringify({rotateToken: true}),
      });
      if (res.newAgentToken) setIssuedTokenBanner(res.newAgentToken);
      await loadOverview();
      onNotify?.(es ? 'Token de VPS rotado.' : 'VPS token rotated.');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Error rotando token', 'error');
    }
  };

  const handleTestConnection = async (node: VpsNodeItem) => {
    try {
      const res = await apiFetch<{agentAlive: boolean; tcpReachable: boolean; message: string}>(
        `/api/vps/nodes/${node.id}/test-connection`,
        {method: 'POST'},
      );
      setTestResult(res);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Error al probar conexión', 'error');
    }
  };

  const handleDownloadRdp = async (node: VpsNodeItem) => {
    try {
      const content = await apiFetch<string>(`/api/vps/nodes/${node.id}/rdp-file`, {method: 'POST'});
      const blob = new Blob([content], {type: 'application/x-rdp'});
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `tcc-vps-${node.name.replace(/[^a-zA-Z0-9_-]/g, '_')}.rdp`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Error generando archivo RDP', 'error');
    }
  };

  const handleSendCommand = async (
    nodeId: number,
    commandType: string,
    payload: Record<string, unknown> = {},
  ) => {
    try {
      await apiFetch(`/api/vps/nodes/${nodeId}/command`, {
        method: 'POST',
        body: JSON.stringify({commandType, payload}),
      });
      await loadOverview();
      onNotify?.(es ? `Comando ${commandType} enviado.` : `Command ${commandType} queued.`);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Error enviando comando', 'error');
    }
  };

  const handleBindAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeNode) return;
    try {
      await apiFetch(`/api/vps/nodes/${activeNode.id}/accounts`, {
        method: 'POST',
        body: JSON.stringify({
          accountId: Number(bindAccountId),
          terminalPath: bindTerminalPath,
          vpsRole: bindRole,
          lotMode: bindLotMode,
          lotValue: Number(bindLotValue),
          riskPercent: Number(bindRiskPct),
          symbolPrefix: bindPrefix,
          symbolSuffix: bindSuffix,
          allowedTargets: [],
        }),
      });
      setBindDrawerOpen(false);
      setBindAccountId('');
      await Promise.all([loadOverview(), onRefreshBootstrap()]);
      onNotify?.(es ? 'Cuenta vinculada al VPS.' : 'Account bound to VPS.');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Error vinculando cuenta', 'error');
    }
  };

  const handlePatchBinding = async (bindingId: number, patch: Record<string, unknown>) => {
    try {
      await apiFetch(`/api/vps/accounts/${bindingId}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      await loadOverview();
      onNotify?.(es ? 'Configuración actualizada.' : 'Binding updated.');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Error actualizando cuenta', 'error');
    }
  };

  const handleToggleBidirectionalTarget = async (
    sourceBinding: VpsAccountBinding,
    targetAccountId: number,
  ) => {
    const current = parseJsonArr<number>(sourceBinding.allowedTargetsJson);
    const exists = current.includes(targetAccountId);
    const next = exists
      ? current.filter((id) => id !== targetAccountId)
      : [...current, targetAccountId];
    await handlePatchBinding(sourceBinding.id, {allowedTargets: next});
  };

  const handleScheduleMode = async (
    patch: Partial<{scheduleMode: 'AUTO' | 'MANUAL'; manualCopyState: 'ACTIVE' | 'PAUSED_NEW' | 'STOPPED'; closeOnSessionEnd: boolean}>,
  ) => {
    if (!activeNode) return;
    try {
      await apiFetch(`/api/vps/nodes/${activeNode.id}/schedule-mode`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      await loadOverview();
      onNotify?.(es ? 'Control de horario actualizado.' : 'Schedule state updated.');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Error actualizando horario', 'error');
    }
  };

  const handleCreateSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeNode) return;
    try {
      await apiFetch(`/api/vps/nodes/${activeNode.id}/schedules`, {
        method: 'POST',
        body: JSON.stringify({
          name: schedName,
          timezone: schedTz,
          daysOfWeek: schedDays,
          startTime: schedStart,
          endTime: schedEnd,
          closePositionsOnEnd: false,
        }),
      });
      await loadOverview();
      onNotify?.(es ? 'Sesión horaria agregada.' : 'Schedule rule added.');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Error creando horario', 'error');
    }
  };

  const handleCreateException = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeNode || !excDate) return;
    try {
      await apiFetch(`/api/vps/nodes/${activeNode.id}/exceptions`, {
        method: 'POST',
        body: JSON.stringify({
          exceptionDate: excDate,
          exceptionType: excType,
          startTime: excStart,
          endTime: excEnd,
          note: excNote,
        }),
      });
      setExcDate('');
      setExcNote('');
      await loadOverview();
      onNotify?.(es ? 'Excepción guardada.' : 'Exception saved.');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Error guardando excepción', 'error');
    }
  };

  const handleRetryJob = async (jobId: number) => {
    try {
      await apiFetch(`/api/vps/jobs/${jobId}/retry`, {method: 'POST'});
      await loadOverview();
      onNotify?.(es ? 'Reintento seguro encolado.' : 'Safe retry queued.');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'No se pudo reintentar', 'error');
    }
  };

  const handleDownloadCompanion = async (fileKey: string) => {
    const content = await apiFetch<string>(`/api/companion/${fileKey}`);
    const blob = new Blob([content], {type: 'text/plain;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileKey;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleInspectCompanion = async (fileKey: string) => {
    const content = await apiFetch<string>(`/api/companion/${fileKey}`);
    setPreviewCompanion({name: fileKey, content});
  };

  const navTabs: Array<{id: VpsSubSection; label: string; icon: React.ReactNode; badge?: number}> = [
    {id: 'OVERVIEW', label: es ? 'Resumen' : 'Overview', icon: <Monitor className="h-3.5 w-3.5" />},
    {id: 'CONNECTION', label: es ? 'Conexión VPS' : 'VPS Connection', icon: <Wifi className="h-3.5 w-3.5" />},
    {
      id: 'ACCOUNTS',
      label: es ? 'Cuentas MT5' : 'Trading Accounts',
      icon: <Terminal className="h-3.5 w-3.5" />,
      badge: nodeBindings.length,
    },
    {
      id: 'COPY_TRADING',
      label: es ? 'Copy Trading' : 'Copy Trading',
      icon: <ArrowLeftRight className="h-3.5 w-3.5" />,
      badge: nodeJobs.filter((j) => j.status === 'FAILED').length || undefined,
    },
    {id: 'SCHEDULE', label: es ? 'Horarios' : 'Schedule', icon: <CalendarClock className="h-3.5 w-3.5" />},
    {id: 'RISK', label: es ? 'Riesgo VPS' : 'Risk Management', icon: <ShieldAlert className="h-3.5 w-3.5" />},
    {id: 'PERFORMANCE', label: es ? 'Rendimiento' : 'Performance', icon: <TrendingUp className="h-3.5 w-3.5" />},
    {
      id: 'LOGS',
      label: es ? 'Logs y Alertas' : 'Logs & Alerts',
      icon: <AlertTriangle className="h-3.5 w-3.5" />,
      badge: nodeLogs.filter((l) => l.severity === 'CRITICAL').length || undefined,
    },
    {id: 'SETTINGS', label: es ? 'Agente y Config' : 'Settings', icon: <Settings className="h-3.5 w-3.5" />},
  ];

  const unboundAccounts = useMemo(() => {
    const boundIds = new Set((overview?.vpsAccountBindings ?? []).map((b) => b.accountId));
    return accounts.filter((a) => !boundIds.has(a.id));
  }, [accounts, overview?.vpsAccountBindings]);

  const filteredJobs = useMemo(
    () =>
      nodeJobs.filter((j) => {
        if (jobStatusFilter !== 'ALL' && j.status !== jobStatusFilter) return false;
        if (
          jobAccountFilter !== 'ALL' &&
          j.sourceAccountId !== Number(jobAccountFilter) &&
          j.targetAccountId !== Number(jobAccountFilter)
        ) {
          return false;
        }
        return true;
      }),
    [nodeJobs, jobStatusFilter, jobAccountFilter],
  );

  const filteredLogs = useMemo(
    () =>
      nodeLogs.filter((l) => {
        if (logCategoryFilter !== 'ALL' && l.category !== logCategoryFilter) return false;
        if (logSeverityFilter !== 'ALL' && l.severity !== logSeverityFilter) return false;
        return true;
      }),
    [nodeLogs, logCategoryFilter, logSeverityFilter],
  );

  const openNewVpsDrawer = () => {
    setEditingNode(null);
    setVpsName('VPS Windows Trading');
    setVpsHost('');
    setVpsPort('3389');
    setVpsRdpMode('TUNNEL_TAILSCALE');
    setVpsRdpEndpoint('');
    setVpsUser('Administrator');
    setVpsPass('');
    setVpsAutoReconnect(true);
    setVpsHeartbeatSec('2');
    setVpsDrawerOpen(true);
  };

  const openEditVpsDrawer = (node: VpsNodeItem) => {
    setEditingNode(node);
    setVpsName(node.name);
    setVpsHost(node.host);
    setVpsPort(String(node.port));
    setVpsRdpMode(node.rdpMode);
    setVpsRdpEndpoint(node.rdpEndpoint);
    setVpsUser(node.username);
    setVpsPass('');
    setVpsAutoReconnect(node.autoReconnect);
    setVpsHeartbeatSec(String(node.heartbeatIntervalSec));
    setVpsDrawerOpen(true);
  };

  const connTone =
    activeNode?.connectionStatus === 'CONNECTED'
      ? 'positive'
      : activeNode?.connectionStatus === 'RECONNECTING'
        ? 'warning'
        : 'negative';

  return (
    <div className="space-y-5 tcc-panel-enter">
      <PageHeader
        eyebrow={es ? 'Infraestructura Windows 24/7' : '24/7 Autonomous Infrastructure'}
        title="Remote VPS Manager"
        subtitle={
          es
            ? 'Supervisa tu VPS Windows externo, hasta 5 terminales MetaTrader 5, copy trading bidireccional y horarios automáticos sin depender de tu PC.'
            : 'Control your external Windows VPS, up to 5 MetaTrader 5 terminals, bidirectional copy trading, and DST schedules autonomously 24/7.'
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {nodes.length > 0 && (
              <select
                value={activeNode?.id ?? ''}
                onChange={(e) => setSelectedNodeId(Number(e.target.value))}
                className="tcc-input !w-auto min-w-[180px]"
              >
                {nodes.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name} ({n.host})
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={openNewVpsDrawer}
              className="tcc-btn-gradient inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              {es ? 'Conectar VPS Windows' : 'Connect Windows VPS'}
            </button>
          </div>
        }
      />

      {issuedTokenBanner && (
        <div className="tcc-panel rounded-2xl border-[#34D399]/40 bg-[#10B981]/10 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold text-[#059669] dark:text-[#34D399]">
                {es
                  ? 'VPS Agent Token generado (guárdalo ahora, no se volverá a mostrar)'
                  : 'VPS Agent Token issued (save now, shown once)'}
              </div>
              <code className="mt-1 block font-mono text-xs text-[#0F172A] dark:text-[#E5E7EB]">
                {issuedTokenBanner}
              </code>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(issuedTokenBanner);
                  setTokenCopied(true);
                  window.setTimeout(() => setTokenCopied(false), 2000);
                }}
                className="tcc-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs"
              >
                {tokenCopied ? <Check className="h-3.5 w-3.5 text-[#34D399]" /> : <Copy className="h-3.5 w-3.5" />}
                {tokenCopied ? (es ? 'Copiado' : 'Copied') : (es ? 'Copiar Token' : 'Copy Token')}
              </button>
              <button
                type="button"
                onClick={() => setIssuedTokenBanner('')}
                className="tcc-btn-secondary rounded-xl px-3 py-1.5 text-xs"
              >
                {es ? 'Ocultar' : 'Dismiss'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 9-Subsection Horizontal Navigation Strip */}
      <div className="flex items-center gap-1 overflow-x-auto rounded-2xl border border-slate-200/90 bg-slate-100/80 p-1 dark:border-white/[0.08] dark:bg-[#101421]">
        {navTabs.map((t) => {
          const active = section === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSection(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-all ${
                active
                  ? 'bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED] text-white shadow-sm'
                  : 'text-[#64748B] hover:text-[#0F172A] dark:text-[#9CA3AF] dark:hover:text-[#E5E7EB]'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
              {t.badge !== undefined && t.badge > 0 && (
                <span className="font-mono text-[10px] tabular-nums opacity-85">{t.badge}</span>
              )}
            </button>
          );
        })}
      </div>

      {loading && !overview ? (
        <div className="tcc-panel h-48 animate-pulse rounded-2xl" />
      ) : !activeNode ? (
        <section className="tcc-panel rounded-2xl p-6">
          <EmptyState
            icon={<Server className="h-6 w-6" />}
            title={es ? 'Ningún VPS Windows conectado todavía' : 'No Windows VPS connected yet'}
            description={
              es
                ? 'Registra tu VPS externo (Windows Server 2019/2022/2025), descarga el Remote VPS Agent y conéctalo de forma segura para ejecutar hasta 5 cuentas MT5 24/7.'
                : 'Register your external Windows VPS, download the Remote VPS Agent, and link up to 5 MT5 terminals 24/7.'
            }
            action={
              <button
                type="button"
                onClick={openNewVpsDrawer}
                className="tcc-btn-gradient inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs"
              >
                <Plus className="h-3.5 w-3.5" />
                {es ? 'Registrar mi VPS Windows' : 'Register Windows VPS'}
              </button>
            }
          />
        </section>
      ) : (
        <>
          {/* 1. OVERVIEW */}
          {section === 'OVERVIEW' && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="tcc-panel rounded-2xl p-4 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-medium text-[#64748B] dark:text-[#9CA3AF]">
                    <span>{es ? 'Estado del VPS' : 'VPS Connection'}</span>
                    {activeNode.connectionStatus === 'CONNECTED' ? (
                      <Wifi className="h-3.5 w-3.5 text-[#34D399]" />
                    ) : (
                      <WifiOff className="h-3.5 w-3.5 text-[#F87171]" />
                    )}
                  </div>
                  <div className="flex items-center justify-between">
                    <StatusIndicator tone={connTone} label={activeNode.connectionStatus} />
                    <span className="font-mono text-xs text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                      {activeNode.latencyMs !== null ? `${activeNode.latencyMs} ms` : '—'}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF] truncate">
                    {activeNode.host} · Uptime {formatUptime(activeNode.uptimeSeconds)}
                  </div>
                </div>

                <div className="tcc-panel rounded-2xl p-4 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-medium text-[#64748B] dark:text-[#9CA3AF]">
                    <span>{es ? 'Recursos Reales (CPU / RAM / Disco)' : 'Real Resources'}</span>
                    <Cpu className="h-3.5 w-3.5 text-[#A5B4FC]" />
                  </div>
                  <div className="font-mono text-base font-semibold text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                    {activeNode.cpuUsagePct !== null ? `${activeNode.cpuUsagePct}%` : '—'}{' '}
                    <span className="text-xs font-normal text-[#64748B]">CPU</span> ·{' '}
                    {activeNode.ramUsagePct !== null ? `${activeNode.ramUsagePct}%` : '—'}{' '}
                    <span className="text-xs font-normal text-[#64748B]">RAM</span>
                  </div>
                  <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                    Disco: {activeNode.diskUsagePct !== null ? `${activeNode.diskUsagePct}%` : '—'} ·{' '}
                    {activeNode.ramTotalMb
                      ? `${Math.round(activeNode.ramUsedMb || 0)}/${Math.round(activeNode.ramTotalMb)} MB`
                      : es
                        ? 'Esperando agente'
                        : 'Awaiting agent'}
                  </div>
                </div>

                <div className="tcc-panel rounded-2xl p-4 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-medium text-[#64748B] dark:text-[#9CA3AF]">
                    <span>{es ? 'Motor de Copy & Horario' : 'Copy Engine & Schedule'}</span>
                    <Activity className="h-3.5 w-3.5 text-[#A5B4FC]" />
                  </div>
                  <div className="flex items-center justify-between">
                    <StatusIndicator
                      tone={
                        activeNode.copyEngineStatus === 'RUNNING'
                          ? 'positive'
                          : activeNode.copyEngineStatus === 'PAUSED_NEW'
                            ? 'warning'
                            : 'negative'
                      }
                      label={activeNode.copyEngineStatus}
                    />
                    <span className="font-mono text-[11px] font-semibold text-[#4F46E5] dark:text-[#A5B4FC]">
                      {activeNode.scheduleMode}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF] truncate">
                    {activeEval?.reason ?? '—'}
                  </div>
                </div>

                <div className="tcc-panel rounded-2xl p-4 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-medium text-[#64748B] dark:text-[#9CA3AF]">
                    <span>{es ? 'Terminales MT5 & Copias Hoy' : 'MT5 Terminals & Today'}</span>
                    <Terminal className="h-3.5 w-3.5 text-[#A5B4FC]" />
                  </div>
                  <div className="font-mono text-base font-semibold text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                    {activeNode.activeMt5Count} / {activeNode.maxMt5Accounts}{' '}
                    <span className="text-xs font-normal text-[#64748B]">MT5</span> ·{' '}
                    {copyMetrics.todayCount}{' '}
                    <span className="text-xs font-normal text-[#64748B]">ops</span>
                  </div>
                  <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                    {copyMetrics.successRate !== null
                      ? `${es ? 'Éxito' : 'Success'}: ${copyMetrics.successRate}% · ${copyMetrics.avgMs ?? 0}ms`
                      : es
                        ? 'Sin operaciones copiadas aún'
                        : 'No copy jobs yet'}
                  </div>
                </div>
              </div>

              {/* Real Telemetry History Chart + Quick Controls */}
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                <section className="tcc-panel rounded-2xl p-5 lg:col-span-8 space-y-4">
                  <SectionHeader
                    icon={<HardDrive className="h-4 w-4" />}
                    title={es ? 'Telemetría Histórica del VPS (Real)' : 'Historical VPS Telemetry'}
                    subtitle={
                      es
                        ? 'Muestras reales de CPU %, RAM % y latencia reportadas por Remote VPS Agent.'
                        : 'Real CPU %, RAM %, and latency samples reported by the Remote VPS Agent.'
                    }
                    right={
                      <span className="font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                        {nodeSamples.length} {es ? 'muestras' : 'samples'}
                      </span>
                    }
                  />
                  {nodeSamples.length < 2 ? (
                    <EmptyState
                      icon={<Cpu className="h-5 w-5" />}
                      title={es ? 'Esperando telemetría en tiempo real del VPS' : 'Awaiting live VPS telemetry'}
                      description={
                        es
                          ? 'Instala y ejecuta vps_agent.py en tu VPS Windows. Las métricas reales de CPU, RAM, disco y latencia aparecerán aquí automáticamente.'
                          : 'Run vps_agent.py on your Windows VPS to stream live CPU, RAM, disk, and latency samples.'
                      }
                      action={
                        <button
                          type="button"
                          onClick={() => setSection('SETTINGS')}
                          className="tcc-btn-secondary rounded-xl px-3.5 py-2 text-xs"
                        >
                          {es ? 'Ver guía e instalador del Agente' : 'Open Agent Setup'}
                        </button>
                      }
                    />
                  ) : (
                    <div className="space-y-3">
                      <svg viewBox="0 0 640 170" className="h-44 w-full overflow-visible">
                        {[25, 50, 75, 100].map((pct) => {
                          const y = 150 - pct * 1.3;
                          return (
                            <g key={pct}>
                              <line
                                x1="0"
                                y1={y}
                                x2="640"
                                y2={y}
                                stroke="currentColor"
                                className="text-slate-200 dark:text-white/[0.06]"
                                strokeDasharray="3 3"
                              />
                              <text
                                x="0"
                                y={y - 3}
                                className="fill-[#64748B] font-mono text-[9px] dark:fill-[#9CA3AF]"
                              >
                                {pct}%
                              </text>
                            </g>
                          );
                        })}
                        {(['cpuUsagePct', 'ramUsagePct'] as const).map((metric, idx) => {
                          const pts = nodeSamples
                            .map((s, i) => {
                              const x =
                                nodeSamples.length > 1
                                  ? (i / (nodeSamples.length - 1)) * 620 + 20
                                  : 20;
                              const val = Math.max(0, Math.min(100, s[metric]));
                              const y = 150 - val * 1.3;
                              return `${x.toFixed(1)},${y.toFixed(1)}`;
                            })
                            .join(' ');
                          return (
                            <polyline
                              key={metric}
                              fill="none"
                              stroke={idx === 0 ? '#4F46E5' : '#34D399'}
                              strokeWidth="2"
                              points={pts}
                            />
                          );
                        })}
                      </svg>
                      <div className="flex items-center gap-5 text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="h-2 w-2 rounded-full bg-[#4F46E5]" /> CPU %
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="h-2 w-2 rounded-full bg-[#34D399]" /> RAM %
                        </span>
                        <span className="ml-auto font-mono">
                          {es ? 'Última sincronización:' : 'Last sync:'}{' '}
                          {activeNode.lastSyncAt
                            ? new Date(activeNode.lastSyncAt).toLocaleTimeString()
                            : '—'}
                        </span>
                      </div>
                    </div>
                  )}
                </section>

                <section className="tcc-panel rounded-2xl p-5 lg:col-span-4 space-y-4">
                  <SectionHeader
                    icon={<ShieldCheck className="h-4 w-4" />}
                    title={es ? 'Control Inmediato del Copiador' : 'Immediate Copier Control'}
                  />
                  <div className="space-y-2 text-xs">
                    <button
                      type="button"
                      onClick={() => handleSendCommand(activeNode.id, 'START_COPIER')}
                      className="tcc-btn-gradient flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-xs"
                    >
                      <Play className="h-3.5 w-3.5" />
                      {es ? 'START COPYING (Manual)' : 'START COPYING'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSendCommand(activeNode.id, 'PAUSE_NEW_COPIES')}
                      className="tcc-btn-secondary flex w-full items-center justify-center gap-2 rounded-xl py-2 text-xs"
                    >
                      <Pause className="h-3.5 w-3.5 text-[#FBBF24]" />
                      {es ? 'PAUSE NEW COPIES (Mantiene SL/TP)' : 'PAUSE NEW COPIES'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSendCommand(activeNode.id, 'RESUME_COPIER')}
                      className="tcc-btn-secondary flex w-full items-center justify-center gap-2 rounded-xl py-2 text-xs"
                    >
                      <RefreshCw className="h-3.5 w-3.5 text-[#34D399]" />
                      {es ? 'RESUME COPYING' : 'RESUME COPYING'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSendCommand(activeNode.id, 'STOP_COPIER')}
                      className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#F87171]/40 bg-[#F87171]/10 py-2 text-xs font-semibold text-[#DC2626] dark:text-[#F87171]"
                    >
                      <Square className="h-3.5 w-3.5" />
                      {es ? 'STOP COPYING' : 'STOP COPYING'}
                    </button>
                    <div className="pt-2 border-t border-slate-200/70 dark:border-white/[0.07] text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                      {es
                        ? 'Autonomía 24/7: aunque cierres Trade Command Center o apagues tu PC, el VPS conserva este estado y sigue ejecutando el copiador.'
                        : '24/7 Autonomy: closing Trade Command Center or shutting down your PC leaves the VPS running autonomously.'}
                    </div>
                  </div>
                </section>
              </div>
            </div>
          )}

          {/* 2. VPS CONNECTION */}
          {section === 'CONNECTION' && (
            <section className="tcc-panel rounded-2xl p-5 space-y-5">
              <SectionHeader
                icon={<Server className="h-4 w-4" />}
                title={`${activeNode.name} (${activeNode.host})`}
                subtitle={
                  es
                    ? 'Credenciales cifradas AES-256-GCM en servidor. El agente inicia conexión saliente TLS sin exponer RDP público.'
                    : 'AES-256-GCM encrypted credentials. Agent initiates outbound TLS without public RDP exposure.'
                }
                right={
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleTestConnection(activeNode)}
                      className="tcc-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs"
                    >
                      <Wifi className="h-3.5 w-3.5 text-[#4F46E5] dark:text-[#A5B4FC]" />
                      {es ? 'Probar Conexión' : 'Test Connection'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadRdp(activeNode)}
                      className="tcc-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs"
                    >
                      <Download className="h-3.5 w-3.5" />
                      {es ? 'Acceso RDP (.rdp)' : 'RDP Launcher'}
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditVpsDrawer(activeNode)}
                      className="tcc-btn-gradient rounded-xl px-3 py-1.5 text-xs"
                    >
                      {es ? 'Editar VPS' : 'Edit VPS'}
                    </button>
                  </div>
                }
              />

              {testResult && (
                <div
                  className={`rounded-xl border px-4 py-3 text-xs ${
                    testResult.agentAlive
                      ? 'border-[#34D399]/40 bg-[#10B981]/10 text-[#059669] dark:text-[#34D399]'
                      : 'border-[#FBBF24]/40 bg-[#FBBF24]/10 text-[#D97706] dark:text-[#FBBF24]'
                  }`}
                >
                  {testResult.message}
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 md:grid-cols-3 text-xs">
                <div className="rounded-xl border border-slate-200/80 p-4 dark:border-white/[0.07] space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                    {es ? 'Red y Túnel RDP Seguro' : 'Network & Secure RDP'}
                  </div>
                  <div className="space-y-1 font-mono">
                    <div>Host: {activeNode.host}</div>
                    <div>Puerto: {activeNode.port}</div>
                    <div>Modo RDP: {activeNode.rdpMode}</div>
                    <div>Endpoint privado: {activeNode.rdpEndpoint || '—'}</div>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200/80 p-4 dark:border-white/[0.07] space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                    {es ? 'Sistema & Agente Windows' : 'System & Windows Agent'}
                  </div>
                  <div className="space-y-1 font-mono">
                    <div>OS: {activeNode.windowsVersion || (es ? 'Pendiente de handshake' : 'Pending handshake')}</div>
                    <div>Token: {activeNode.agentTokenPrefix}...</div>
                    <div>Auto-reconexión: {activeNode.autoReconnect ? 'ON' : 'OFF'}</div>
                    <div>Watchdog reinicios: {activeNode.watchdogRestartCount}</div>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200/80 p-4 dark:border-white/[0.07] space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                    {es ? 'Acciones de Control & Seguridad' : 'Control & Security Actions'}
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => handleSendCommand(activeNode.id, 'RESTART_COPIER')}
                      className="tcc-btn-secondary rounded-xl px-3 py-1.5 text-xs"
                    >
                      {es ? 'Reiniciar Copiador' : 'Restart Copier'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSendCommand(activeNode.id, 'RECONCILE_POSITIONS')}
                      className="tcc-btn-secondary rounded-xl px-3 py-1.5 text-xs"
                    >
                      {es ? 'Reconciliar Posiciones' : 'Reconcile Positions'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRotateToken(activeNode)}
                      className="tcc-btn-secondary inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs"
                    >
                      <KeyRound className="h-3 w-3" />
                      {es ? 'Rotar Token' : 'Rotate Token'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteNode(activeNode)}
                      className="rounded-xl border border-[#F87171]/40 px-3 py-1.5 text-xs text-[#DC2626] dark:text-[#F87171]"
                    >
                      {es ? 'Eliminar VPS' : 'Delete VPS'}
                    </button>
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* 3. TRADING ACCOUNTS (MAX 5 MT5) */}
          {section === 'ACCOUNTS' && (
            <section className="tcc-panel rounded-2xl overflow-hidden">
              <div className="px-5 pt-4 pb-3">
                <SectionHeader
                  icon={<Terminal className="h-4 w-4" />}
                  title={
                    es
                      ? `Cuentas MetaTrader 5 en VPS (${nodeBindings.length} / 5)`
                      : `VPS MetaTrader 5 Accounts (${nodeBindings.length} / 5)`
                  }
                  subtitle={
                    es
                      ? 'Cada cuenta usa su propia terminal MT5 aislada (/portable) y rol independiente.'
                      : 'Each account runs in an isolated MT5 /portable terminal with independent role & risk.'
                  }
                  right={
                    <button
                      type="button"
                      disabled={nodeBindings.length >= 5 || unboundAccounts.length === 0}
                      onClick={() => {
                        setBindAccountId(String(unboundAccounts[0]?.id ?? ''));
                        const nextSlot = nodeBindings.length + 1;
                        setBindTerminalPath(`C:\\MT5_Terminals\\Terminal${nextSlot}\\terminal64.exe`);
                        setBindDrawerOpen(true);
                      }}
                      className="tcc-btn-gradient inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs disabled:opacity-40"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      {es ? 'Vincular Cuenta (Máx 5)' : 'Bind Account (Max 5)'}
                    </button>
                  }
                />
              </div>

              {nodeBindings.length === 0 ? (
                <EmptyState
                  icon={<Terminal className="h-5 w-5" />}
                  title={es ? 'Sin cuentas MT5 asignadas a este VPS' : 'No MT5 accounts bound to this VPS'}
                  description={
                    unboundAccounts.length === 0
                      ? es
                        ? 'Primero crea tus cuentas MT5 en la pestaña Cuentas y luego vincúlalas aquí.'
                        : 'Register MT5 accounts in the Accounts tab first, then bind up to 5 here.'
                      : es
                        ? 'Vincula hasta 5 cuentas de distintos brokers con rutas independientes /portable.'
                        : 'Bind up to 5 multi-broker MT5 accounts with isolated /portable terminal paths.'
                  }
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[980px] border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-y border-slate-200/80 bg-slate-50/70 text-[10px] font-semibold uppercase tracking-[0.1em] text-[#64748B] dark:border-white/[0.07] dark:bg-[#101421]/60 dark:text-[#9CA3AF]">
                        <th className="py-2.5 pl-5 pr-3">Slot · {es ? 'Cuenta / Broker' : 'Account / Broker'}</th>
                        <th className="py-2.5 px-3">{es ? 'Tipo · Balance / Equity' : 'Type · Balance / Equity'}</th>
                        <th className="py-2.5 px-3">{es ? 'Terminal MT5 & Estado' : 'MT5 Terminal & Status'}</th>
                        <th className="py-2.5 px-3">{es ? 'Rol en Copiador' : 'VPS Role'}</th>
                        <th className="py-2.5 px-3">{es ? 'Lotaje / Prefijo-Sufijo' : 'Lot / Symbol Affix'}</th>
                        <th className="py-2.5 px-3">{es ? 'Sincronización' : 'Sync'}</th>
                        <th className="py-2.5 pl-3 pr-5 text-right">{es ? 'Acciones' : 'Actions'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                      {nodeBindings.map((b) => {
                        const acc = accountById(b.accountId);
                        return (
                          <tr key={b.id} className="hover:bg-slate-50/80 dark:hover:bg-[#202A40]/35">
                            <td className="py-3 pl-5 pr-3">
                              <div className="font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                                #{b.terminalSlot} · {acc?.customName ?? `Cuenta #${b.accountId}`}
                              </div>
                              <div className="font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                                {acc?.broker} · {acc?.accountNumber} · {acc?.server}
                              </div>
                            </td>
                            <td className="py-3 px-3 font-mono tabular-nums">
                              <div className="text-[#0F172A] dark:text-[#E5E7EB]">
                                ${Number(acc?.balance ?? 0).toLocaleString('en-US', {minimumFractionDigits: 2})} / $
                                {Number(acc?.equity ?? 0).toLocaleString('en-US', {minimumFractionDigits: 2})}
                              </div>
                              <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                                {acc?.accountType ?? 'DEMO'} · {acc?.connectionStatus ?? 'DISCONNECTED'}
                              </div>
                            </td>
                            <td className="py-3 px-3">
                              <StatusIndicator
                                tone={b.terminalStatus === 'RUNNING' ? 'positive' : b.terminalStatus === 'FROZEN' ? 'warning' : 'negative'}
                                label={b.terminalStatus}
                              />
                              <div className="mt-0.5 max-w-[210px] truncate font-mono text-[10px] text-[#64748B] dark:text-[#9CA3AF]">
                                {b.terminalPath}
                              </div>
                            </td>
                            <td className="py-3 px-3">
                              <select
                                value={b.vpsRole}
                                onChange={(e) => handlePatchBinding(b.id, {vpsRole: e.target.value})}
                                className="tcc-input !w-40 !py-1"
                              >
                                <option value="MASTER">MASTER</option>
                                <option value="FOLLOWER">FOLLOWER</option>
                                <option value="MASTER_FOLLOWER">MASTER + FOLLOWER</option>
                                <option value="DISABLED">DISABLED</option>
                              </select>
                            </td>
                            <td className="py-3 px-3 font-mono text-[11px] tabular-nums">
                              <div>
                                {b.lotMode} ({b.lotMode === 'RISK_PERCENT' ? `${b.riskPercent}%` : b.lotValue})
                              </div>
                              <div className="text-[#64748B] dark:text-[#9CA3AF]">
                                {b.symbolPrefix || b.symbolSuffix
                                  ? `${b.symbolPrefix}SYM${b.symbolSuffix}`
                                  : es
                                    ? 'Símbolo directo'
                                    : 'Direct symbol'}
                              </div>
                            </td>
                            <td className="py-3 px-3">
                              <StatusIndicator
                                tone={
                                  b.isRiskLocked || b.syncStatus === 'ERROR'
                                    ? 'negative'
                                    : b.syncStatus === 'SYNCED'
                                      ? 'positive'
                                      : 'warning'
                                }
                                label={b.isRiskLocked ? 'RISK LOCK' : b.syncStatus}
                              />
                            </td>
                            <td className="py-3 pl-3 pr-5 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  title={es ? 'Reiniciar Terminal MT5' : 'Restart MT5 Terminal'}
                                  onClick={() =>
                                    handleSendCommand(activeNode.id, 'RESTART_MT5_TERMINAL', {
                                      terminalPath: b.terminalPath,
                                      accountId: b.accountId,
                                    })
                                  }
                                  className="tcc-btn-secondary rounded-lg p-1.5"
                                >
                                  <RotateCcw className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await apiFetch(`/api/vps/accounts/${b.id}`, {method: 'DELETE'});
                                    await loadOverview();
                                  }}
                                  className="rounded-lg p-1.5 text-[#64748B] hover:text-[#F87171]"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {/* 4. COPY TRADING (Bidirectional Matrix + 14-Column Copy Trading Monitor) */}
          {section === 'COPY_TRADING' && (
            <div className="space-y-5">
              <section className="tcc-panel rounded-2xl p-5 space-y-4">
                <SectionHeader
                  icon={<ArrowLeftRight className="h-4 w-4" />}
                  title={es ? 'Matriz Bidireccional de Copy Trading (Anti-Bucle Activo)' : 'Bidirectional Copy Matrix (Anti-Loop Active)'}
                  subtitle={
                    es
                      ? 'Marca desde qué cuentas origen (fila) se copian operaciones hacia qué cuentas destino (columna). Las órdenes copiadas llevan marcador TCC_ y Magic 905001 para impedir re-originación.'
                      : 'Select which source accounts (rows) replicate to which destination accounts (columns). Copied trades never re-originate.'
                  }
                />
                {nodeBindings.length < 2 ? (
                  <EmptyState
                    icon={<ArrowLeftRight className="h-5 w-5" />}
                    title={es ? 'Vincula al menos 2 cuentas en Cuentas MT5' : 'Bind at least 2 accounts first'}
                  />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200/80 dark:border-white/[0.07]">
                          <th className="py-2 pr-3 text-left text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                            {es ? 'Origen → Destino' : 'Origin → Target'}
                          </th>
                          {nodeBindings.map((col) => (
                            <th key={col.accountId} className="px-3 py-2 text-center font-medium">
                              <div>{accountById(col.accountId)?.customName ?? `#${col.accountId}`}</div>
                              <div className="font-mono text-[10px] text-[#64748B] dark:text-[#9CA3AF]">
                                {col.vpsRole}
                              </div>
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                        {nodeBindings.map((row) => {
                          const canOrigin = row.vpsRole === 'MASTER' || row.vpsRole === 'MASTER_FOLLOWER';
                          const allowed = parseJsonArr<number>(row.allowedTargetsJson);
                          return (
                            <tr key={row.accountId}>
                              <td className="py-2.5 pr-3 font-medium">
                                <div>{accountById(row.accountId)?.customName ?? `#${row.accountId}`}</div>
                                <div className="font-mono text-[10px] text-[#4F46E5] dark:text-[#A5B4FC]">
                                  {row.vpsRole}
                                </div>
                              </td>
                              {nodeBindings.map((col) => {
                                const same = row.accountId === col.accountId;
                                const canRecv =
                                  col.vpsRole === 'FOLLOWER' || col.vpsRole === 'MASTER_FOLLOWER';
                                const enabled = !same && canOrigin && canRecv && allowed.includes(col.accountId);
                                return (
                                  <td key={col.accountId} className="px-3 py-2 text-center">
                                    {same ? (
                                      <span className="text-[#64748B]">—</span>
                                    ) : !canOrigin || !canRecv ? (
                                      <span className="font-mono text-[10px] text-[#64748B] opacity-50">
                                        {es ? 'Rol N/A' : 'Role N/A'}
                                      </span>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => handleToggleBidirectionalTarget(row, col.accountId)}
                                        className={`rounded-lg px-2.5 py-1 font-mono text-[11px] font-semibold transition-all ${
                                          enabled
                                            ? 'bg-[#10B981]/20 text-[#059669] border border-[#34D399]/40 dark:text-[#34D399]'
                                            : 'tcc-btn-secondary text-[#64748B]'
                                        }`}
                                      >
                                        {enabled ? (es ? 'ACTIVO' : 'ON') : (es ? 'OFF' : 'OFF')}
                                      </button>
                                    )}
                                  </td>
                                );
                              })}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {/* Copy Trading Monitor */}
              <section className="tcc-panel rounded-2xl overflow-hidden">
                <div className="px-5 pt-4 pb-3">
                  <SectionHeader
                    icon={<Activity className="h-4 w-4" />}
                    title="Copy Trading Monitor"
                    subtitle={
                      es
                        ? 'Supervisión en tiempo real de apertura, órdenes pendientes, SL/TP, cierres parciales, cierres totales y reintento seguro idempotente.'
                        : 'Real-time monitor for opens, pending orders, SL/TP updates, partial/full closes, and safe idempotent retries.'
                    }
                    right={
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={jobStatusFilter}
                          onChange={(e) => setJobStatusFilter(e.target.value)}
                          className="tcc-input !w-36 !py-1"
                        >
                          <option value="ALL">{es ? 'Todos los estados' : 'All statuses'}</option>
                          <option value="PENDING">PENDING</option>
                          <option value="PROCESSING">PROCESSING</option>
                          <option value="EXECUTED">EXECUTED</option>
                          <option value="PARTIALLY_EXECUTED">PARTIALLY_EXECUTED</option>
                          <option value="FAILED">FAILED</option>
                          <option value="REJECTED">REJECTED</option>
                          <option value="RECONCILED">RECONCILED</option>
                        </select>
                        <select
                          value={jobAccountFilter}
                          onChange={(e) => setJobAccountFilter(e.target.value)}
                          className="tcc-input !w-36 !py-1"
                        >
                          <option value="ALL">{es ? 'Todas las cuentas' : 'All accounts'}</option>
                          {nodeBindings.map((b) => (
                            <option key={b.accountId} value={b.accountId}>
                              {accountById(b.accountId)?.customName ?? `#${b.accountId}`}
                            </option>
                          ))}
                        </select>
                      </div>
                    }
                  />
                </div>

                {filteredJobs.length === 0 ? (
                  <EmptyState
                    icon={<Activity className="h-5 w-5" />}
                    title={es ? 'Sin operaciones de copy trading registradas en este VPS' : 'No copy jobs recorded yet'}
                  />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[1160px] border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-y border-slate-200/80 bg-slate-50/70 text-[10px] font-semibold uppercase tracking-[0.09em] text-[#64748B] dark:border-white/[0.07] dark:bg-[#101421]/60 dark:text-[#9CA3AF]">
                          <th className="py-2.5 pl-5 pr-2">{es ? 'Fecha / Evento' : 'Time / Event'}</th>
                          <th className="py-2.5 px-2">{es ? 'Origen (Ticket)' : 'Origin (Ticket)'}</th>
                          <th className="py-2.5 px-2">{es ? 'Destino (Ticket)' : 'Target (Ticket)'}</th>
                          <th className="py-2.5 px-2">{es ? 'Instrumento' : 'Symbol'}</th>
                          <th className="py-2.5 px-2">{es ? 'Tipo · Dir' : 'Type · Dir'}</th>
                          <th className="py-2.5 px-2 text-right">{es ? 'Lotaje Orig/Cop' : 'Vol Orig/Copy'}</th>
                          <th className="py-2.5 px-2 text-right">{es ? 'Precio · SL/TP' : 'Price · SL/TP'}</th>
                          <th className="py-2.5 px-2 text-right">ms</th>
                          <th className="py-2.5 px-2">{es ? 'Estado' : 'Status'}</th>
                          <th className="py-2.5 pl-2 pr-5 text-right">{es ? 'Acción' : 'Action'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                        {filteredJobs.map((job) => {
                          const srcName = accountById(job.sourceAccountId)?.customName ?? `#${job.sourceAccountId}`;
                          const tgtName = accountById(job.targetAccountId)?.customName ?? `#${job.targetAccountId}`;
                          const tone =
                            job.status === 'EXECUTED' || job.status === 'RECONCILED'
                              ? 'positive'
                              : job.status === 'FAILED' || job.status === 'REJECTED'
                                ? 'negative'
                                : 'warning';
                          return (
                            <tr key={job.id} className="hover:bg-slate-50/80 dark:hover:bg-[#202A40]/35">
                              <td className="py-2.5 pl-5 pr-2 font-mono text-[11px] tabular-nums">
                                <div>{new Date(job.createdAt).toLocaleTimeString()}</div>
                                <div className="text-[10px] text-[#64748B] dark:text-[#9CA3AF]">
                                  {job.eventType} · {job.globalEventId}
                                </div>
                              </td>
                              <td className="py-2.5 px-2">
                                <div className="font-medium">{srcName}</div>
                                <div className="font-mono text-[10px] text-[#64748B] dark:text-[#9CA3AF]">
                                  #{job.originTicket}
                                </div>
                              </td>
                              <td className="py-2.5 px-2">
                                <div className="font-medium">{tgtName}</div>
                                <div className="font-mono text-[10px] text-[#64748B] dark:text-[#9CA3AF]">
                                  {job.brokerTicket ? `#${job.brokerTicket}` : '—'}
                                </div>
                              </td>
                              <td className="py-2.5 px-2 font-mono">
                                {job.symbol === job.targetSymbol
                                  ? job.symbol
                                  : `${job.symbol} → ${job.targetSymbol}`}
                              </td>
                              <td className="py-2.5 px-2 font-mono text-[11px]">
                                <span
                                  className={
                                    job.direction === 'BUY'
                                      ? 'text-[#059669] dark:text-[#34D399]'
                                      : 'text-[#DC2626] dark:text-[#F87171]'
                                  }
                                >
                                  {job.direction}
                                </span>{' '}
                                · {job.orderKind}
                              </td>
                              <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                                {job.originalVolume} → {job.executedVolume}
                              </td>
                              <td className="py-2.5 px-2 text-right font-mono text-[11px] tabular-nums">
                                <div>{job.price}</div>
                                <div className="text-[10px] text-[#64748B]">
                                  SL {job.stopLoss ?? '—'} · TP {job.takeProfit ?? '—'}
                                </div>
                              </td>
                              <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                                {job.executionTimeMs !== null ? `${job.executionTimeMs}` : '—'}
                              </td>
                              <td className="py-2.5 px-2">
                                <StatusIndicator tone={tone} label={job.status} />
                                {job.errorMessage && (
                                  <div className="max-w-[160px] truncate text-[10px] text-[#DC2626] dark:text-[#F87171]">
                                    {job.errorMessage}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 pl-2 pr-5 text-right">
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setSelectedJob(job)}
                                    className="tcc-btn-secondary rounded-lg px-2 py-1 text-[11px]"
                                  >
                                    <History className="h-3 w-3" />
                                  </button>
                                  {(job.status === 'FAILED' || job.status === 'REJECTED') && (
                                    <button
                                      type="button"
                                      onClick={() => handleRetryJob(job.id)}
                                      className="tcc-btn-gradient rounded-lg px-2.5 py-1 text-[11px]"
                                    >
                                      {es ? 'Reintentar' : 'Retry'}
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )}

          {/* 5. TRADING SCHEDULE */}
          {section === 'SCHEDULE' && (
            <div className="space-y-5">
              <section className="tcc-panel rounded-2xl p-5 space-y-4">
                <SectionHeader
                  icon={<Clock className="h-4 w-4" />}
                  title="TRADING SCHEDULE · Control Automático y Manual"
                  subtitle={
                    activeEval?.reason ||
                    (es
                      ? 'Cuando termina el horario o se pausan nuevas copias, se siguen propagando SL/TP y cierres.'
                      : 'Outside active windows, new copies pause while SL/TP and closes continue syncing.')
                  }
                  right={
                    <div className="flex items-center gap-2">
                      <StatusIndicator
                        tone={
                          activeEval?.effectiveState === 'RUNNING'
                            ? 'positive'
                            : activeEval?.effectiveState === 'PAUSED_NEW'
                              ? 'warning'
                              : 'negative'
                        }
                        label={`${activeNode.scheduleMode} · ${activeEval?.effectiveState ?? activeNode.copyEngineStatus}`}
                      />
                    </div>
                  }
                />

                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 p-3.5 dark:border-white/[0.07]">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleScheduleMode({scheduleMode: 'AUTO'})}
                      className={`rounded-xl px-3.5 py-2 text-xs font-semibold ${
                        activeNode.scheduleMode === 'AUTO' ? 'tcc-btn-gradient' : 'tcc-btn-secondary'
                      }`}
                    >
                      {es ? 'Modo Automático (Horario)' : 'Automatic Schedule'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleScheduleMode({scheduleMode: 'MANUAL', manualCopyState: 'ACTIVE'})}
                      className={`rounded-xl px-3.5 py-2 text-xs font-semibold ${
                        activeNode.scheduleMode === 'MANUAL' && activeNode.manualCopyState === 'ACTIVE'
                          ? 'tcc-btn-gradient'
                          : 'tcc-btn-secondary'
                      }`}
                    >
                      START COPYING
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        handleScheduleMode({scheduleMode: 'MANUAL', manualCopyState: 'PAUSED_NEW'})
                      }
                      className="tcc-btn-secondary rounded-xl px-3.5 py-2 text-xs"
                    >
                      PAUSE NEW COPIES
                    </button>
                    <button
                      type="button"
                      onClick={() => handleScheduleMode({manualCopyState: 'ACTIVE'})}
                      className="tcc-btn-secondary rounded-xl px-3.5 py-2 text-xs"
                    >
                      RESUME COPYING
                    </button>
                    <button
                      type="button"
                      onClick={() => handleScheduleMode({scheduleMode: 'MANUAL', manualCopyState: 'STOPPED'})}
                      className="rounded-xl border border-[#F87171]/40 bg-[#F87171]/10 px-3.5 py-2 text-xs font-semibold text-[#DC2626] dark:text-[#F87171]"
                    >
                      STOP COPYING
                    </button>
                  </div>

                  <label className="flex items-center gap-2 text-xs text-[#64748B] dark:text-[#9CA3AF]">
                    <input
                      type="checkbox"
                      checked={activeNode.closeOnSessionEnd}
                      onChange={(e) => handleScheduleMode({closeOnSessionEnd: e.target.checked})}
                    />
                    <span>
                      {es
                        ? 'Cerrar posiciones al finalizar horario (Desactivado por defecto)'
                        : 'Close positions on session end (Off by default)'}
                    </span>
                  </label>
                </div>
              </section>

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                <section className="tcc-panel rounded-2xl p-5 lg:col-span-7 space-y-4">
                  <SectionHeader
                    icon={<CalendarClock className="h-4 w-4" />}
                    title={es ? 'Sesiones Semanales (con Ajuste DST)' : 'Weekly Sessions (DST Aware)'}
                  />
                  <form onSubmit={handleCreateSchedule} className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                    <input
                      value={schedName}
                      onChange={(e) => setSchedName(e.target.value)}
                      placeholder={es ? 'Nombre de sesión' : 'Session name'}
                      className="tcc-input sm:col-span-4"
                      required
                    />
                    <select
                      value={schedTz}
                      onChange={(e) => setSchedTz(e.target.value)}
                      className="tcc-input sm:col-span-4"
                    >
                      {TIMEZONES.map((tz) => (
                        <option key={tz} value={tz}>
                          {tz}
                        </option>
                      ))}
                    </select>
                    <input
                      type="time"
                      value={schedStart}
                      onChange={(e) => setSchedStart(e.target.value)}
                      className="tcc-input sm:col-span-2"
                    />
                    <input
                      type="time"
                      value={schedEnd}
                      onChange={(e) => setSchedEnd(e.target.value)}
                      className="tcc-input sm:col-span-2"
                    />
                    <div className="sm:col-span-9 flex flex-wrap items-center gap-1.5">
                      {(es ? WEEKDAYS_ES : WEEKDAYS_EN).map((lbl, idx) => {
                        const on = schedDays.includes(idx);
                        return (
                          <button
                            key={lbl}
                            type="button"
                            onClick={() =>
                              setSchedDays((prev) =>
                                on ? prev.filter((d) => d !== idx) : [...prev, idx].sort(),
                              )
                            }
                            className={`rounded-lg px-2.5 py-1 text-[11px] font-medium ${
                              on ? 'tcc-btn-gradient' : 'tcc-btn-secondary'
                            }`}
                          >
                            {lbl}
                          </button>
                        );
                      })}
                    </div>
                    <button
                      type="submit"
                      className="tcc-btn-gradient sm:col-span-3 rounded-xl py-2 text-xs"
                    >
                      {es ? 'Agregar Sesión' : 'Add Session'}
                    </button>
                  </form>

                  <div className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                    {nodeSchedules.length === 0 ? (
                      <div className="py-4 text-xs text-[#64748B] dark:text-[#9CA3AF]">
                        {es
                          ? 'Sin sesiones restringidas: en modo Automático operará 24/7 hasta agregar ventanas horarias.'
                          : 'No schedule rules: Automatic mode allows 24/7 until rules are added.'}
                      </div>
                    ) : (
                      nodeSchedules.map((s) => {
                        const days = parseJsonArr<number>(s.daysOfWeekJson);
                        const dayNames = days.map((d) => (es ? WEEKDAYS_ES[d] : WEEKDAYS_EN[d])).join(', ');
                        return (
                          <div key={s.id} className="flex items-center justify-between gap-3 py-3 text-xs">
                            <div>
                              <div className="font-semibold">
                                {s.name} · <span className="font-mono">{s.startTime}–{s.endTime}</span>
                              </div>
                              <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                                {s.timezone} · {dayNames}
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={async () => {
                                  await apiFetch(`/api/vps/schedules/${s.id}`, {
                                    method: 'PATCH',
                                    body: JSON.stringify({isActive: !s.isActive}),
                                  });
                                  await loadOverview();
                                }}
                                className="tcc-btn-secondary rounded-lg px-2.5 py-1 text-[11px]"
                              >
                                {s.isActive ? (es ? 'Activa' : 'Active') : (es ? 'Inactiva' : 'Off')}
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  await apiFetch(`/api/vps/schedules/${s.id}`, {method: 'DELETE'});
                                  await loadOverview();
                                }}
                                className="p-1 text-[#64748B] hover:text-[#F87171]"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </section>

                <section className="tcc-panel rounded-2xl p-5 lg:col-span-5 space-y-4">
                  <SectionHeader
                    icon={<CalendarClock className="h-4 w-4" />}
                    title={es ? 'Días Festivos y Excepciones' : 'Holidays & Exceptions'}
                  />
                  <form onSubmit={handleCreateException} className="space-y-2.5 text-xs">
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="date"
                        value={excDate}
                        onChange={(e) => setExcDate(e.target.value)}
                        className="tcc-input"
                        required
                      />
                      <select
                        value={excType}
                        onChange={(e) => setExcType(e.target.value as 'HOLIDAY_BLOCK' | 'CUSTOM_WINDOW')}
                        className="tcc-input"
                      >
                        <option value="HOLIDAY_BLOCK">{es ? 'Bloquear día (Festivo)' : 'Holiday Block'}</option>
                        <option value="CUSTOM_WINDOW">{es ? 'Horario especial' : 'Custom Window'}</option>
                      </select>
                    </div>
                    {excType === 'CUSTOM_WINDOW' && (
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="time"
                          value={excStart}
                          onChange={(e) => setExcStart(e.target.value)}
                          className="tcc-input"
                        />
                        <input
                          type="time"
                          value={excEnd}
                          onChange={(e) => setExcEnd(e.target.value)}
                          className="tcc-input"
                        />
                      </div>
                    )}
                    <div className="flex gap-2">
                      <input
                        value={excNote}
                        onChange={(e) => setExcNote(e.target.value)}
                        placeholder={es ? 'Nota (ej. Navidad / NFP)' : 'Note (e.g. Holiday)'}
                        className="tcc-input"
                      />
                      <button type="submit" className="tcc-btn-gradient rounded-xl px-3.5 py-2 whitespace-nowrap">
                        {es ? 'Guardar' : 'Save'}
                      </button>
                    </div>
                  </form>

                  <div className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                    {nodeExceptions.map((ex) => (
                      <div key={ex.id} className="flex items-center justify-between py-2.5 text-xs">
                        <div>
                          <div className="font-mono font-semibold">
                            {ex.exceptionDate} · {ex.exceptionType}
                          </div>
                          <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                            {ex.note || '—'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            await apiFetch(`/api/vps/exceptions/${ex.id}`, {method: 'DELETE'});
                            await loadOverview();
                          }}
                          className="p-1 text-[#64748B] hover:text-[#F87171]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              </div>
            </div>
          )}

          {/* 6. RISK MANAGEMENT */}
          {section === 'RISK' && (
            <section className="tcc-panel rounded-2xl p-5 space-y-4">
              <SectionHeader
                icon={<ShieldAlert className="h-4 w-4" />}
                title={es ? 'Gestión de Riesgo Independiente por Cuenta VPS' : 'Per-Account Independent VPS Risk'}
                subtitle={
                  es
                    ? 'Si una cuenta alcanza su límite diario o drawdown, solo esa cuenta se bloquea sin afectar al resto.'
                    : 'If one account hits a risk limit, only that account is locked; remaining accounts keep operating.'
                }
              />
              {nodeBindings.length === 0 ? (
                <EmptyState icon={<ShieldAlert className="h-5 w-5" />} title={es ? 'Sin cuentas vinculadas' : 'No bound accounts'} />
              ) : (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  {nodeBindings.map((b) => {
                    const acc = accountById(b.accountId);
                    return (
                      <div
                        key={b.id}
                        className="rounded-xl border border-slate-200/80 p-4 dark:border-white/[0.07] space-y-3 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <div className="font-semibold text-sm">
                              {acc?.customName ?? `#${b.accountId}`}
                            </div>
                            <div className="font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                              {acc?.broker} · {b.vpsRole}
                            </div>
                          </div>
                          {b.isRiskLocked ? (
                            <button
                              type="button"
                              onClick={() => handlePatchBinding(b.id, {unlockRisk: true})}
                              className="inline-flex items-center gap-1 rounded-xl border border-[#F87171]/40 bg-[#F87171]/10 px-2.5 py-1 text-xs font-semibold text-[#DC2626] dark:text-[#F87171]"
                            >
                              <Unlock className="h-3 w-3" />
                              {es ? 'Desbloquear' : 'Unlock'}
                            </button>
                          ) : (
                            <StatusIndicator tone="positive" label={es ? 'Operativa' : 'Active'} />
                          )}
                        </div>

                        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                          <label className="space-y-1">
                            <span className="text-[10px] uppercase text-[#64748B]">{es ? 'Modo Lotaje' : 'Lot Mode'}</span>
                            <select
                              value={b.lotMode}
                              onChange={(e) => handlePatchBinding(b.id, {lotMode: e.target.value})}
                              className="tcc-input !py-1"
                            >
                              <option value="RISK_PERCENT">RISK_PERCENT</option>
                              <option value="MULTIPLIER">MULTIPLIER</option>
                              <option value="FIXED_LOT">FIXED_LOT</option>
                              <option value="SAME">SAME</option>
                              <option value="BALANCE_PROPORTIONAL">BALANCE_PROP</option>
                              <option value="EQUITY_PROPORTIONAL">EQUITY_PROP</option>
                            </select>
                          </label>
                          <label className="space-y-1">
                            <span className="text-[10px] uppercase text-[#64748B]">{es ? 'Riesgo %' : 'Risk %'}</span>
                            <input
                              type="number"
                              step="0.1"
                              defaultValue={b.riskPercent}
                              onBlur={(e) => handlePatchBinding(b.id, {riskPercent: Number(e.target.value)})}
                              className="tcc-input !py-1 font-mono"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[10px] uppercase text-[#64748B]">{es ? 'Mult / Lote' : 'Mult / Lot'}</span>
                            <input
                              type="number"
                              step="0.01"
                              defaultValue={b.lotValue}
                              onBlur={(e) => handlePatchBinding(b.id, {lotValue: Number(e.target.value)})}
                              className="tcc-input !py-1 font-mono"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[10px] uppercase text-[#64748B]">{es ? 'Pérd. Diaria %' : 'Daily Loss %'}</span>
                            <input
                              type="number"
                              step="0.5"
                              defaultValue={b.maxDailyLossPct}
                              onBlur={(e) => handlePatchBinding(b.id, {maxDailyLossPct: Number(e.target.value)})}
                              className="tcc-input !py-1 font-mono"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[10px] uppercase text-[#64748B]">Max DD %</span>
                            <input
                              type="number"
                              step="0.5"
                              defaultValue={b.maxDrawdownPct}
                              onBlur={(e) => handlePatchBinding(b.id, {maxDrawdownPct: Number(e.target.value)})}
                              className="tcc-input !py-1 font-mono"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[10px] uppercase text-[#64748B]">Max Lot</span>
                            <input
                              type="number"
                              step="0.1"
                              defaultValue={b.maxLot}
                              onBlur={(e) => handlePatchBinding(b.id, {maxLot: Number(e.target.value)})}
                              className="tcc-input !py-1 font-mono"
                            />
                          </label>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* 7. PERFORMANCE */}
          {section === 'PERFORMANCE' && (
            <section className="tcc-panel rounded-2xl p-5 space-y-5">
              <SectionHeader
                icon={<TrendingUp className="h-4 w-4" />}
                title={es ? 'Rendimiento del Copiador y Cuentas VPS' : 'Copy Engine & Account Performance'}
              />
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-4 text-xs">
                <div className="rounded-xl border border-slate-200/80 p-4 dark:border-white/[0.07]">
                  <div className="text-[#64748B] dark:text-[#9CA3AF]">{es ? 'Operaciones Ejecutadas' : 'Executed Jobs'}</div>
                  <div className="mt-1 font-mono text-xl font-semibold tabular-nums">{copyMetrics.executedCount}</div>
                </div>
                <div className="rounded-xl border border-slate-200/80 p-4 dark:border-white/[0.07]">
                  <div className="text-[#64748B] dark:text-[#9CA3AF]">{es ? 'Tasa de Éxito' : 'Success Rate'}</div>
                  <div className="mt-1 font-mono text-xl font-semibold text-[#34D399] tabular-nums">
                    {copyMetrics.successRate !== null ? `${copyMetrics.successRate}%` : '—'}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200/80 p-4 dark:border-white/[0.07]">
                  <div className="text-[#64748B] dark:text-[#9CA3AF]">{es ? 'Tiempo Promedio' : 'Avg Execution'}</div>
                  <div className="mt-1 font-mono text-xl font-semibold tabular-nums">
                    {copyMetrics.avgMs !== null ? `${copyMetrics.avgMs} ms` : '—'}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200/80 p-4 dark:border-white/[0.07]">
                  <div className="text-[#64748B] dark:text-[#9CA3AF]">{es ? 'Fallidas / Rechazadas' : 'Failed / Rejected'}</div>
                  <div className="mt-1 font-mono text-xl font-semibold text-[#F87171] tabular-nums">
                    {copyMetrics.failedCount} / {copyMetrics.rejectedCount}
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-y border-slate-200/80 text-[10px] uppercase tracking-wider text-[#64748B] dark:border-white/[0.07] dark:text-[#9CA3AF]">
                      <th className="py-2 pr-3">{es ? 'Cuenta VPS' : 'VPS Account'}</th>
                      <th className="py-2 px-3 text-right">{es ? 'Balance' : 'Balance'}</th>
                      <th className="py-2 px-3 text-right">{es ? 'Trades Cerrados' : 'Closed Trades'}</th>
                      <th className="py-2 px-3 text-right">{es ? 'PnL Neto' : 'Net PnL'}</th>
                      <th className="py-2 pl-3 text-right">DD %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                    {nodeBindings.map((b) => {
                      const acc = accountById(b.accountId);
                      const closed = trades.filter((t) => t.accountId === b.accountId && t.status === 'CLOSED');
                      const net = closed.reduce((s, t) => s + t.profit + t.commission + t.swap, 0);
                      return (
                        <tr key={b.id}>
                          <td className="py-2.5 pr-3 font-medium">
                            {acc?.customName ?? `#${b.accountId}`} ({b.vpsRole})
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                            ${Number(acc?.balance ?? 0).toLocaleString('en-US', {minimumFractionDigits: 2})}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">{closed.length}</td>
                          <td
                            className={`py-2.5 px-3 text-right font-mono font-semibold tabular-nums ${
                              net >= 0 ? 'text-[#059669] dark:text-[#34D399]' : 'text-[#DC2626] dark:text-[#F87171]'
                            }`}
                          >
                            {net >= 0 ? '+' : ''}${net.toFixed(2)}
                          </td>
                          <td className="py-2.5 pl-3 text-right font-mono tabular-nums">
                            {(acc?.currentDrawdownPct ?? 0).toFixed(2)}%
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* 8. LOGS & ALERTS */}
          {section === 'LOGS' && (
            <section className="tcc-panel rounded-2xl p-5 space-y-4">
              <SectionHeader
                icon={<AlertTriangle className="h-4 w-4" />}
                title={es ? 'Logs y Alertas del Remote VPS Manager' : 'Remote VPS Logs & Alerts'}
                right={
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={logCategoryFilter}
                      onChange={(e) => setLogCategoryFilter(e.target.value)}
                      className="tcc-input !w-36 !py-1"
                    >
                      <option value="ALL">{es ? 'Todas categorías' : 'All categories'}</option>
                      <option value="VPS">VPS</option>
                      <option value="MT5">MT5</option>
                      <option value="COPY_ENGINE">COPY_ENGINE</option>
                      <option value="SCHEDULER">SCHEDULER</option>
                      <option value="RISK">RISK</option>
                      <option value="RECOVERY">RECOVERY</option>
                      <option value="SECURITY">SECURITY</option>
                    </select>
                    <select
                      value={logSeverityFilter}
                      onChange={(e) => setLogSeverityFilter(e.target.value)}
                      className="tcc-input !w-32 !py-1"
                    >
                      <option value="ALL">{es ? 'Severidad' : 'Severity'}</option>
                      <option value="INFO">INFO</option>
                      <option value="WARNING">WARNING</option>
                      <option value="CRITICAL">CRITICAL</option>
                    </select>
                  </div>
                }
              />

              {filteredLogs.length === 0 ? (
                <EmptyState
                  icon={<AlertTriangle className="h-5 w-5" />}
                  title={es ? 'Sin eventos registrados con ese filtro' : 'No logs matching filter'}
                />
              ) : (
                <div className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                  {filteredLogs.map((l) => (
                    <div key={l.id} className="py-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <StatusIndicator
                            tone={
                              l.severity === 'CRITICAL'
                                ? 'negative'
                                : l.severity === 'WARNING'
                                  ? 'warning'
                                  : 'neutral'
                            }
                            label={`${l.category} · ${l.eventCode}`}
                          />
                        </div>
                        <span className="font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                          {new Date(l.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <p className="mt-1 text-[#0F172A] dark:text-[#E5E7EB]">{l.message}</p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* 9. SETTINGS & AGENT INSTALLER */}
          {section === 'SETTINGS' && (
            <section className="tcc-panel rounded-2xl p-5 space-y-4">
              <SectionHeader
                icon={<Code2 className="h-4 w-4" />}
                title={es ? 'Instalador Remote VPS Agent & Seguridad' : 'Remote VPS Agent Installer & Security'}
                subtitle={
                  es
                    ? 'Descarga el servicio Windows oficial, el motor autónomo de copy trading y el instalador PowerShell.'
                    : 'Download the Windows Service agent, autonomous copy engine, and PowerShell installer.'
                }
              />

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-slate-50/70 px-4 py-3 dark:border-white/[0.07] dark:bg-[#101421]/80">
                <div className="min-w-0">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                    Backend URL (TCC_BACKEND_URL)
                  </div>
                  <code className="mt-1 block truncate font-mono text-xs text-[#4F46E5] dark:text-[#A5B4FC]">
                    {backendUrl}
                  </code>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(backendUrl);
                    setUrlCopied(true);
                    window.setTimeout(() => setUrlCopied(false), 2000);
                  }}
                  className="tcc-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs"
                >
                  {urlCopied ? <Check className="h-3.5 w-3.5 text-[#34D399]" /> : <Copy className="h-3.5 w-3.5" />}
                  {urlCopied ? (es ? 'Copiada' : 'Copied') : (es ? 'Copiar URL' : 'Copy URL')}
                </button>
              </div>

              <div className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                {[
                  {
                    key: 'vps_agent.py',
                    title: 'Remote VPS Agent (vps_agent.py)',
                    desc: es
                      ? 'Servicio Windows que supervisa hasta 5 terminales MT5, recolecta CPU/RAM/Disco reales y sincroniza con Trade Command Center.'
                      : 'Windows Service supervising up to 5 MT5 terminals with real CPU/RAM/Disk telemetry.',
                  },
                  {
                    key: 'copy_engine.py',
                    title: 'Autonomous Copy Engine (copy_engine.py)',
                    desc: es
                      ? 'Motor bidireccional con SQLite local para continuar copiando 24/7 incluso si se desconecta temporalmente tu PC o la consola.'
                      : 'Standalone bidirectional copy engine with SQLite persistence for 24/7 offline resilience.',
                  },
                  {
                    key: 'install_windows_service.ps1',
                    title: 'Windows Service Installer (install_windows_service.ps1)',
                    desc: es
                      ? 'Script PowerShell que instala dependencias, configura el servicio persistente y activa recuperación automática tras reinicios.'
                      : 'PowerShell script that registers the Windows service with automatic startup & crash recovery.',
                  },
                  {
                    key: 'README_VPS_MANAGER.md',
                    title: 'Guía de Despliegue VPS & Túnel RDP (README_VPS_MANAGER.md)',
                    desc: es
                      ? 'Instrucciones para configurar 5 terminales MT5 /portable y asegurar RDP vía Tailscale / WireGuard / SSH.'
                      : 'Deployment guide for 5 /portable MT5 terminals and secure Tailscale/WireGuard/SSH RDP.',
                  },
                ].map((f) => (
                  <div key={f.key} className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <div className="text-xs font-semibold">{f.title}</div>
                      <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#9CA3AF]">{f.desc}</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleInspectCompanion(f.key)}
                        className="tcc-btn-secondary rounded-xl px-3 py-1.5 text-xs"
                      >
                        {es ? 'Inspeccionar' : 'Inspect'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadCompanion(f.key)}
                        className="tcc-btn-gradient inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs"
                      >
                        <Download className="h-3.5 w-3.5" />
                        {es ? 'Descargar' : 'Download'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      )}

      {/* Drawer: Register / Edit Windows VPS */}
      <SlideDrawer
        open={vpsDrawerOpen}
        onClose={() => setVpsDrawerOpen(false)}
        title={editingNode ? (es ? 'Editar VPS Windows' : 'Edit Windows VPS') : (es ? 'Conectar VPS Windows Externo' : 'Connect External Windows VPS')}
        subtitle={
          es
            ? 'Las credenciales RDP se cifran con AES-256-GCM en PostgreSQL y nunca se envían de vuelta al navegador.'
            : 'Credentials are AES-256-GCM encrypted at rest and never returned to the browser.'
        }
      >
        <form onSubmit={handleSaveVpsNode} className="space-y-4 text-xs">
          <label className="block space-y-1">
            <span className="font-medium">{es ? 'Nombre del VPS' : 'VPS Name'}</span>
            <input value={vpsName} onChange={(e) => setVpsName(e.target.value)} className="tcc-input" required />
          </label>
          <div className="grid grid-cols-3 gap-3">
            <label className="col-span-2 block space-y-1">
              <span className="font-medium">{es ? 'IP Pública / Hostname' : 'Public IP / Hostname'}</span>
              <input value={vpsHost} onChange={(e) => setVpsHost(e.target.value)} placeholder="198.51.100.24" className="tcc-input font-mono" required />
            </label>
            <label className="block space-y-1">
              <span className="font-medium">{es ? 'Puerto' : 'Port'}</span>
              <input type="number" value={vpsPort} onChange={(e) => setVpsPort(e.target.value)} className="tcc-input font-mono" />
            </label>
          </div>
          <label className="block space-y-1">
            <span className="font-medium">{es ? 'Modo de Acceso RDP Seguro' : 'Secure RDP Mode'}</span>
            <select value={vpsRdpMode} onChange={(e) => setVpsRdpMode(e.target.value as VpsNodeItem['rdpMode'])} className="tcc-input">
              <option value="TUNNEL_TAILSCALE">Tailscale Private Tunnel (Recomendado)</option>
              <option value="TUNNEL_WIREGUARD">WireGuard VPN Tunnel</option>
              <option value="TUNNEL_SSH">SSH Local Port Forward</option>
              <option value="DIRECT_RESTRICTED">Directo con Firewall IP (No recomendado)</option>
            </select>
          </label>
          <label className="block space-y-1">
            <span className="font-medium">{es ? 'Endpoint Privado RDP (Opcional)' : 'Private RDP Endpoint'}</span>
            <input value={vpsRdpEndpoint} onChange={(e) => setVpsRdpEndpoint(e.target.value)} placeholder="100.64.0.12:3389" className="tcc-input font-mono" />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="font-medium">{es ? 'Usuario Windows' : 'Windows Username'}</span>
              <input value={vpsUser} onChange={(e) => setVpsUser(e.target.value)} className="tcc-input" />
            </label>
            <label className="block space-y-1">
              <span className="font-medium">
                {editingNode ? (es ? 'Nueva Contraseña (opcional)' : 'New Password (optional)') : (es ? 'Contraseña RDP' : 'RDP Password')}
              </span>
              <input type="password" value={vpsPass} onChange={(e) => setVpsPass(e.target.value)} className="tcc-input" />
            </label>
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={vpsAutoReconnect} onChange={(e) => setVpsAutoReconnect(e.target.checked)} />
              <span>{es ? 'Reconexión automática' : 'Auto-reconnect'}</span>
            </label>
            <label className="flex items-center gap-2">
              <span>Heartbeat (s)</span>
              <input type="number" min="1" max="30" value={vpsHeartbeatSec} onChange={(e) => setVpsHeartbeatSec(e.target.value)} className="tcc-input !w-16 font-mono" />
            </label>
          </div>
          <button type="submit" className="tcc-btn-gradient w-full rounded-xl py-2.5 text-xs">
            {editingNode ? (es ? 'Guardar Cambios' : 'Save Changes') : (es ? 'Registrar VPS y Generar Token' : 'Register VPS & Issue Token')}
          </button>
        </form>
      </SlideDrawer>

      {/* Drawer: Bind MT5 Account to VPS */}
      <SlideDrawer
        open={bindDrawerOpen}
        onClose={() => setBindDrawerOpen(false)}
        title={es ? 'Vincular Cuenta MT5 al VPS' : 'Bind MT5 Account to VPS'}
        subtitle={es ? 'Máximo 5 terminales MT5 independientes por VPS.' : 'Up to 5 independent MT5 terminals per VPS.'}
      >
        <form onSubmit={handleBindAccount} className="space-y-4 text-xs">
          <label className="block space-y-1">
            <span className="font-medium">{es ? 'Cuenta MT5' : 'MT5 Account'}</span>
            <select value={bindAccountId} onChange={(e) => setBindAccountId(e.target.value)} className="tcc-input" required>
              {unboundAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.customName} ({a.broker} · {a.accountNumber})
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="font-medium">{es ? 'Ruta terminal64.exe en el VPS' : 'VPS terminal64.exe Path'}</span>
            <input value={bindTerminalPath} onChange={(e) => setBindTerminalPath(e.target.value)} className="tcc-input font-mono" required />
          </label>
          <label className="block space-y-1">
            <span className="font-medium">{es ? 'Rol en Copy Trading' : 'Copy Trading Role'}</span>
            <select value={bindRole} onChange={(e) => setBindRole(e.target.value as VpsAccountRole)} className="tcc-input">
              <option value="MASTER">MASTER</option>
              <option value="FOLLOWER">FOLLOWER</option>
              <option value="MASTER_FOLLOWER">MASTER + FOLLOWER (Bidireccional)</option>
              <option value="DISABLED">DISABLED</option>
            </select>
          </label>
          <div className="grid grid-cols-3 gap-2.5">
            <label className="block space-y-1">
              <span className="font-medium">{es ? 'Modo Lotaje' : 'Lot Mode'}</span>
              <select value={bindLotMode} onChange={(e) => setBindLotMode(e.target.value as VpsAccountBinding['lotMode'])} className="tcc-input">
                <option value="RISK_PERCENT">RISK_PERCENT</option>
                <option value="MULTIPLIER">MULTIPLIER</option>
                <option value="FIXED_LOT">FIXED_LOT</option>
                <option value="SAME">SAME</option>
                <option value="BALANCE_PROPORTIONAL">BALANCE_PROP</option>
                <option value="EQUITY_PROPORTIONAL">EQUITY_PROP</option>
              </select>
            </label>
            <label className="block space-y-1">
              <span className="font-medium">{es ? 'Valor / Mult' : 'Value / Mult'}</span>
              <input type="number" step="0.01" value={bindLotValue} onChange={(e) => setBindLotValue(e.target.value)} className="tcc-input font-mono" />
            </label>
            <label className="block space-y-1">
              <span className="font-medium">{es ? 'Riesgo %' : 'Risk %'}</span>
              <input type="number" step="0.1" value={bindRiskPct} onChange={(e) => setBindRiskPct(e.target.value)} className="tcc-input font-mono" />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="font-medium">{es ? 'Prefijo Símbolo Broker' : 'Symbol Prefix'}</span>
              <input value={bindPrefix} onChange={(e) => setBindPrefix(e.target.value)} placeholder="ej. i." className="tcc-input font-mono" />
            </label>
            <label className="block space-y-1">
              <span className="font-medium">{es ? 'Sufijo Símbolo Broker' : 'Symbol Suffix'}</span>
              <input value={bindSuffix} onChange={(e) => setBindSuffix(e.target.value)} placeholder="ej. .raw o m" className="tcc-input font-mono" />
            </label>
          </div>
          <button type="submit" className="tcc-btn-gradient w-full rounded-xl py-2.5 text-xs">
            {es ? 'Guardar y Sincronizar con VPS' : 'Bind & Sync to VPS'}
          </button>
        </form>
      </SlideDrawer>

      {/* Drawer: Copy Job Audit History */}
      <SlideDrawer
        open={selectedJob !== null}
        onClose={() => setSelectedJob(null)}
        title={selectedJob ? `${selectedJob.symbol} → ${selectedJob.targetSymbol}` : ''}
        subtitle={selectedJob ? `Event ${selectedJob.globalEventId} · ${selectedJob.originTradeUid}` : ''}
      >
        {selectedJob && (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-slate-200/80 p-3.5 dark:border-white/[0.07] space-y-1 font-mono">
              <div>Status: {selectedJob.status}</div>
              <div>Origin Ticket: #{selectedJob.originTicket}</div>
              <div>Target Ticket: {selectedJob.brokerTicket || '—'}</div>
              <div>Retries: {selectedJob.retryCount}</div>
              {selectedJob.errorMessage && (
                <div className="text-[#DC2626] dark:text-[#F87171]">Error: {selectedJob.errorMessage}</div>
              )}
            </div>
            <div className="space-y-2">
              <div className="font-semibold">{es ? 'Historial de Estados' : 'State History'}</div>
              <div className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                {parseJsonArr<{at: string; status: string; note?: string}>(selectedJob.historyJson).map((h, i) => (
                  <div key={i} className="py-2">
                    <div className="flex justify-between font-mono text-[11px]">
                      <span className="font-semibold">{h.status}</span>
                      <span className="text-[#64748B]">{new Date(h.at).toLocaleString()}</span>
                    </div>
                    {h.note && <div className="mt-0.5 text-[#64748B] dark:text-[#9CA3AF]">{h.note}</div>}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </SlideDrawer>

      {/* Companion Preview Drawer */}
      <SlideDrawer
        open={previewCompanion !== null}
        onClose={() => setPreviewCompanion(null)}
        title={previewCompanion?.name ?? ''}
        widthClass="max-w-3xl"
      >
        {previewCompanion && (
          <pre className="overflow-auto rounded-xl border border-slate-200/80 bg-slate-50 p-4 font-mono text-[11px] leading-relaxed dark:border-white/[0.08] dark:bg-[#090B12]">
            {previewCompanion.content}
          </pre>
        )}
      </SlideDrawer>

      <ConfirmModal
        open={confirmDeleteNode !== null}
        title={es ? '¿Eliminar VPS del Control Center?' : 'Remove VPS node?'}
        description={
          es
            ? 'Se eliminará este registro del panel de control. Las posiciones abiertas en MT5 no se cerrarán.'
            : 'Removes this VPS record from the control center without closing open MT5 positions.'
        }
        confirmLabel={es ? 'Eliminar' : 'Delete'}
        cancelLabel={es ? 'Cancelar' : 'Cancel'}
        tone="danger"
        onCancel={() => setConfirmDeleteNode(null)}
        onConfirm={async () => {
          if (!confirmDeleteNode) return;
          await apiFetch(`/api/vps/nodes/${confirmDeleteNode.id}`, {method: 'DELETE'});
          setConfirmDeleteNode(null);
          setSelectedNodeId(null);
          await loadOverview();
        }}
      />
    </div>
  );
};
