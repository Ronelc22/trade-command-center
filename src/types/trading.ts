export type NavSection =
  | 'dashboard'
  | 'accounts'
  | 'copier'
  | 'vps'
  | 'risk'
  | 'positions'
  | 'history'
  | 'emotions'
  | 'strategies'
  | 'analytics'
  | 'ai'
  | 'reports'
  | 'notifications'
  | 'settings';

export type DashboardWidgetId =
  | 'total_portfolio'
  | 'account_performance'
  | 'profit_loss'
  | 'account_overview'
  | 'risk_monitor'
  | 'trading_activity'
  | 'performance_ranking'
  | 'setup_guide';

export type DashboardWidgetSize = 'compact' | 'standard' | 'wide';

export type DashboardKpiId =
  | 'balance'
  | 'equity'
  | 'daily_pnl'
  | 'terminals'
  | 'win_rate'
  | 'profit_factor';

export interface DashboardPreferences {
  widgetOrder: DashboardWidgetId[];
  hiddenWidgets: DashboardWidgetId[];
  hiddenKpis: DashboardKpiId[];
  viewPreset: 'OVERVIEW' | 'EXECUTION' | 'PERFORMANCE';
  widgetSizes?: Partial<Record<DashboardWidgetId, DashboardWidgetSize>>;
  selectedAccountIds?: number[];
}

export interface Mt5Account {
  id: number;
  userId: number;
  customName: string;
  broker: string;
  accountNumber: string;
  server: string;
  accountType: 'REAL' | 'DEMO' | 'FUNDED';
  marginMode: 'HEDGING' | 'NETTING';
  currency: string;
  balance: number;
  equity: number;
  marginUsed: number;
  marginFree: number;
  marginLevel: number;
  floatingPnl: number;
  dailyPnl: number;
  cumulativePnl: number;
  currentDrawdownPct: number;
  openPositionsCount: number;
  connectionStatus: 'CONNECTED' | 'DISCONNECTED' | 'RECONNECTING';
  executionEnv: 'PC' | 'VPS';
  isActive: boolean;
  displayOrder: number;
  agentTokenPrefix: string;
  lastHeartbeatAt: string | null;
  latencyMs: number | null;
  createdAt: string;
}

export interface CapitalMovement {
  id: number;
  accountId: number;
  type: 'DEPOSIT' | 'WITHDRAWAL';
  amount: number;
  note: string;
  occurredAt: string;
}

export interface RiskProfile {
  id: number;
  accountId: number;
  riskMode: 'PERCENT' | 'FIXED_MONEY' | 'LOT_MULTIPLIER';
  riskPercent: number;
  fixedRiskAmount: number;
  lotMultiplier: number;
  calcBasis: 'BALANCE' | 'EQUITY';
  maxDailyLossPct: number;
  maxWeeklyLossPct: number;
  maxMonthlyLossPct: number;
  maxTotalDrawdownPct: number;
  maxOpenRiskPct: number;
  maxSimultaneousTrades: number;
  maxTradesPerDay: number;
  maxLot: number;
  minLot: number;
  requireStopLoss: boolean;
  marginProtection: boolean;
  lockMode: 'SOFT_LOCK' | 'HARD_LOCK';
  isLocked: boolean;
  lockReason: string;
  updatedAt: string;
}

export interface CopierGlobalState {
  isPaused: boolean;
  emergencyStopped: boolean;
  updatedAt?: string;
}

export interface CopierRoute {
  id: number;
  name: string;
  groupName: string;
  masterAccountId: number;
  slaveAccountId: number;
  lotMode:
    | 'SAME'
    | 'MULTIPLIER'
    | 'BALANCE_PROPORTIONAL'
    | 'EQUITY_PROPORTIONAL'
    | 'RISK_PERCENT'
    | 'FIXED_LOT';
  lotValue: number;
  directionFilter: 'BOTH' | 'BUY_ONLY' | 'SELL_ONLY';
  symbolFilter: string;
  strategyFilter: string;
  isActive: boolean;
  isPaused: boolean;
}

export interface SymbolMapping {
  id: number;
  accountId: number | null;
  canonicalSymbol: string;
  brokerSymbol: string;
  contractSize: number;
  digits: number;
  tickValue: number;
  minVolume: number;
  maxVolume: number;
  volumeStep: number;
}

export interface ExecutionLease {
  id: number;
  accountId: number;
  activeEnv: 'PC' | 'VPS';
  executorId: string;
  fencingToken: number;
  leaseExpiresAt: string;
  lastSyncAt: string | null;
  pcStatus: string;
  vpsStatus: string;
  pcLatencyMs: number | null;
  vpsLatencyMs: number | null;
  pendingReconciliations: number;
}

export interface TradeItem {
  id: number;
  accountId: number;
  originTradeUid: string;
  parentTradeId: number | null;
  brokerTicket: string;
  symbol: string;
  direction: 'BUY' | 'SELL';
  volume: number;
  openPrice: number;
  closePrice: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  commission: number;
  swap: number;
  slippagePips: number;
  profit: number;
  status: 'OPEN' | 'CLOSED' | 'PENDING' | 'CANCELLED';
  copyStatus: 'ORIGIN' | 'COPIED' | 'FAILED' | 'SKIPPED_RISK' | 'RECONCILED';
  strategyTag: string;
  sessionTag: string;
  journalNotes: string;
  journalTags: string;
  chartAttachmentUrl: string;
  timeframe: string;
  riskMoney: number | null;
  riskPct: number | null;
  durationMinutes: number | null;
  emotionBefore: string;
  emotionAfter: string;
  confidenceLevel: number | null;
  focusLevel: number | null;
  stressLevel: number | null;
  impulsivityLevel: number | null;
  entryReason: string;
  exitReason: string;
  tradeRating: string;
  ruleFollowed: boolean;
  openedAt: string;
  closedAt: string | null;
}

export interface TradingStrategy {
  id: number;
  name: string;
  description: string;
  rules: string;
  preferredTimeframes: string;
  preferredSymbols: string;
  targetRiskReward: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface EmotionalLogItem {
  id: number;
  accountId: number | null;
  tradeId: number | null;
  emotionBefore: string;
  emotionAfter: string;
  confidenceLevel: number;
  focusLevel: number;
  stressLevel: number;
  impulsivityLevel: number;
  entryReason: string;
  exitReason: string;
  notes: string;
  loggedAt: string;
}

export interface DataBackupMeta {
  id: number;
  label: string;
  summaryJson: string;
  createdAt: string;
}

export interface ExecutionEventItem {
  id: number;
  traceId: string;
  eventType: string;
  sourceAccountId: number | null;
  targetAccountId: number | null;
  originTradeUid: string;
  status: string;
  latencyMs: number | null;
  details: string;
  errorMessage: string;
  createdAt: string;
}

export interface NotificationItem {
  id: number;
  category: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  title: string;
  message: string;
  channels: string;
  isRead: boolean;
  createdAt: string;
}

export interface NotificationPreference {
  id: number;
  alertType: string;
  inAppEnabled: boolean;
  pushEnabled: boolean;
  emailEnabled: boolean;
}

export interface AuditLogItem {
  id: number;
  actorEmail: string;
  deviceLabel: string;
  action: string;
  resourceType: string;
  resourceId: string;
  previousState: string;
  newState: string;
  createdAt: string;
}

export interface AuthorizedDevice {
  id: number;
  deviceName: string;
  platform: string;
  lastSeenAt: string;
  isRevoked: boolean;
  canMutateRisk: boolean;
  canEmergencyStop: boolean;
}

export interface VpsNodeItem {
  id: number;
  name: string;
  host: string;
  port: number;
  rdpMode: 'TUNNEL_TAILSCALE' | 'TUNNEL_WIREGUARD' | 'TUNNEL_SSH' | 'DIRECT_RESTRICTED';
  rdpEndpoint: string;
  username: string;
  windowsVersion: string;
  connectionStatus: 'CONNECTED' | 'DISCONNECTED' | 'RECONNECTING' | 'ERROR';
  agentTokenPrefix: string;
  autoReconnect: boolean;
  copyEngineStatus: 'RUNNING' | 'PAUSED_NEW' | 'STOPPED' | 'ERROR';
  scheduleMode: 'AUTO' | 'MANUAL';
  manualCopyState: 'ACTIVE' | 'PAUSED_NEW' | 'STOPPED';
  closeOnSessionEnd: boolean;
  cpuUsagePct: number | null;
  ramUsagePct: number | null;
  ramUsedMb: number | null;
  ramTotalMb: number | null;
  diskUsagePct: number | null;
  uptimeSeconds: number | null;
  latencyMs: number | null;
  activeMt5Count: number;
  maxMt5Accounts: number;
  heartbeatIntervalSec: number;
  watchdogRestartCount: number;
  lastHeartbeatAt: string | null;
  lastSyncAt: string | null;
  lastError: string;
  createdAt: string;
  updatedAt: string;
}

export interface VpsTelemetrySample {
  id: number;
  vpsNodeId: number;
  cpuUsagePct: number;
  ramUsagePct: number;
  ramUsedMb: number;
  ramTotalMb: number;
  diskUsagePct: number;
  latencyMs: number;
  activeMt5Count: number;
  copyEngineStatus: string;
  recordedAt: string;
}

export type VpsAccountRole = 'MASTER' | 'FOLLOWER' | 'MASTER_FOLLOWER' | 'DISABLED';

export interface VpsAccountBinding {
  id: number;
  vpsNodeId: number;
  accountId: number;
  terminalSlot: number;
  terminalPath: string;
  vpsRole: VpsAccountRole;
  lotMode:
    | 'SAME'
    | 'MULTIPLIER'
    | 'BALANCE_PROPORTIONAL'
    | 'EQUITY_PROPORTIONAL'
    | 'RISK_PERCENT'
    | 'FIXED_LOT';
  lotValue: number;
  riskPercent: number;
  maxDailyLossPct: number;
  maxDrawdownPct: number;
  maxLot: number;
  minLot: number;
  maxExposurePct: number;
  maxSimultaneousTrades: number;
  allowedTargetsJson: string;
  symbolPrefix: string;
  symbolSuffix: string;
  terminalStatus: 'RUNNING' | 'STOPPED' | 'FROZEN' | 'DISCONNECTED';
  syncStatus: 'SYNCED' | 'SYNCING' | 'ERROR' | 'DISABLED';
  isRiskLocked: boolean;
  riskLockReason: string;
  lastAccountSyncAt: string | null;
}

export interface VpsScheduleRule {
  id: number;
  vpsNodeId: number;
  name: string;
  timezone: string;
  daysOfWeekJson: string;
  startTime: string;
  endTime: string;
  isActive: boolean;
  closePositionsOnEnd: boolean;
}

export interface VpsScheduleException {
  id: number;
  vpsNodeId: number;
  exceptionDate: string;
  exceptionType: 'HOLIDAY_BLOCK' | 'CUSTOM_WINDOW';
  startTime: string;
  endTime: string;
  note: string;
}

export type CopyJobStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'EXECUTED'
  | 'PARTIALLY_EXECUTED'
  | 'FAILED'
  | 'REJECTED'
  | 'RECONCILED';

export interface CopyExecutionJob {
  id: number;
  vpsNodeId: number;
  globalEventId: string;
  originTradeUid: string;
  parentTradeId: number | null;
  sourceAccountId: number;
  originTicket: string;
  targetAccountId: number;
  brokerTicket: string;
  symbol: string;
  targetSymbol: string;
  direction: 'BUY' | 'SELL';
  orderKind: 'MARKET' | 'BUY_LIMIT' | 'SELL_LIMIT' | 'BUY_STOP' | 'SELL_STOP';
  eventType:
    | 'OPEN'
    | 'PENDING_OPEN'
    | 'MODIFY_SLTP'
    | 'PARTIAL_CLOSE'
    | 'FULL_CLOSE'
    | 'CANCEL_PENDING';
  originalVolume: number;
  executedVolume: number;
  price: number;
  stopLoss: number | null;
  takeProfit: number | null;
  status: CopyJobStatus;
  executionTimeMs: number | null;
  retryCount: number;
  resultMessage: string;
  errorMessage: string;
  historyJson: string;
  createdAt: string;
  updatedAt: string;
}

export interface VpsControlCommand {
  id: number;
  vpsNodeId: number;
  commandType: string;
  payloadJson: string;
  status: 'PENDING' | 'DISPATCHED' | 'ACKED' | 'FAILED' | 'REJECTED';
  resultMessage: string;
  createdAt: string;
  ackedAt: string | null;
}

export interface VpsLogItem {
  id: number;
  vpsNodeId: number;
  category: 'VPS' | 'MT5' | 'COPY_ENGINE' | 'SCHEDULER' | 'RISK' | 'RECOVERY' | 'SECURITY';
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  eventCode: string;
  message: string;
  metadataJson: string;
  createdAt: string;
}

export interface BootstrapPayload {
  user: {
    id: number;
    uid: string;
    email: string;
    twoFactorEnabled: boolean;
  };
  accounts: Mt5Account[];
  capitalMovements: CapitalMovement[];
  riskProfiles: RiskProfile[];
  copierGlobal: CopierGlobalState;
  copierRoutes: CopierRoute[];
  symbolMappings: SymbolMapping[];
  executionLeases: ExecutionLease[];
  trades: TradeItem[];
  strategies: TradingStrategy[];
  emotionalLogs: EmotionalLogItem[];
  dashboardPreferences: DashboardPreferences;
  backups: DataBackupMeta[];
  executionEvents: ExecutionEventItem[];
  notifications: NotificationItem[];
  notificationPreferences: NotificationPreference[];
  auditLogs: AuditLogItem[];
  authorizedDevices: AuthorizedDevice[];
  vpsNodes?: VpsNodeItem[];
  vpsAccountBindings?: VpsAccountBinding[];
  vpsSchedules?: VpsScheduleRule[];
  vpsScheduleExceptions?: VpsScheduleException[];
  copyExecutionJobs?: CopyExecutionJob[];
  vpsTelemetrySamples?: VpsTelemetrySample[];
  vpsLogs?: VpsLogItem[];
}

export interface StrategyBreakdown {
  strategy: string;
  trades: number;
  wins: number;
  losses: number;
  winRate: number;
  profitFactor: number;
  expectancy: number;
  maxDrawdown: number;
  netProfit: number;
  avgHoldingMinutes: number;
  bySymbol: Array<{symbol: string; trades: number; winRate: number; netProfit: number}>;
  byTimeframe: Array<{timeframe: string; trades: number; winRate: number; netProfit: number}>;
}

export interface EmotionOutcomeStat {
  emotion: string;
  trades: number;
  winRate: number;
  netProfit: number;
  avgProfit: number;
  avgStress: number;
  avgImpulsivity: number;
}

export interface AnalyticsSummary {
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRate: number;
  profitFactor: number;
  expectancy: number;
  averageWin: number;
  averageLoss: number;
  riskRewardRatio: number;
  averageR: number;
  maxDrawdown: number;
  maxDrawdownPct: number;
  recoveryFactor: number;
  sharpeRatio: number;
  sortinoRatio: number;
  netProfit: number;
  grossProfit: number;
  grossLoss: number;
  commissions: number;
  swaps: number;
  avgSlippagePips: number;
  averageHoldingMinutes: number;
  equityCurve: Array<{time: string; balance: number; drawdownPct: number}>;
  dailyProfits: Array<{date: string; profit: number; trades: number}>;
  bySymbol: Array<{symbol: string; trades: number; winRate: number; netProfit: number}>;
  byWeekday: Array<{day: string; trades: number; netProfit: number; winRate: number}>;
  byHour: Array<{hour: string; trades: number; netProfit: number; winRate: number}>;
  byStrategy: StrategyBreakdown[];
  byTimeframe: Array<{timeframe: string; trades: number; winRate: number; netProfit: number}>;
  byMonth: Array<{
    month: string;
    trades: number;
    winRate: number;
    netProfit: number;
    grossProfit: number;
    grossLoss: number;
  }>;
  byYear: Array<{year: string; trades: number; winRate: number; netProfit: number}>;
  emotionalCorrelation: {
    byEmotionBefore: EmotionOutcomeStat[];
    ruleFollowed: {trades: number; winRate: number; netProfit: number};
    ruleBroken: {trades: number; winRate: number; netProfit: number};
  };
  behavioralDiagnostics: {
    overtradingDays: Array<{date: string; trades: number; netProfit: number}>;
    lotEscalationAfterLossCount: number;
    outOfStrategyCount: number;
    goodProcessLossCount: number;
    badProcessWinCount: number;
    consistencyScore: number;
  };
  masterVsSlave: Array<{
    originTradeUid: string;
    symbol: string;
    masterProfit: number;
    slaveAvgProfit: number;
    slippageDelta: number;
    commissionDelta: number;
  }>;
}
