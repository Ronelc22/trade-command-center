import {
  boolean,
  doublePrecision,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  twoFactorEnabled: boolean('two_factor_enabled').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const mt5Accounts = pgTable('mt5_accounts', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, {onDelete: 'cascade'})
    .notNull(),
  customName: text('custom_name').notNull(),
  broker: text('broker').notNull(),
  accountNumber: text('account_number').notNull(),
  server: text('server').notNull(),
  accountType: text('account_type').notNull().default('DEMO'), // REAL | DEMO | FUNDED
  marginMode: text('margin_mode').notNull().default('HEDGING'), // HEDGING | NETTING
  currency: text('currency').notNull().default('USD'),
  balance: doublePrecision('balance').notNull().default(0),
  equity: doublePrecision('equity').notNull().default(0),
  marginUsed: doublePrecision('margin_used').notNull().default(0),
  marginFree: doublePrecision('margin_free').notNull().default(0),
  marginLevel: doublePrecision('margin_level').notNull().default(0),
  floatingPnl: doublePrecision('floating_pnl').notNull().default(0),
  dailyPnl: doublePrecision('daily_pnl').notNull().default(0),
  cumulativePnl: doublePrecision('cumulative_pnl').notNull().default(0),
  currentDrawdownPct: doublePrecision('current_drawdown_pct').notNull().default(0),
  openPositionsCount: integer('open_positions_count').notNull().default(0),
  connectionStatus: text('connection_status').notNull().default('DISCONNECTED'), // CONNECTED | DISCONNECTED | RECONNECTING
  executionEnv: text('execution_env').notNull().default('PC'), // PC | VPS
  isActive: boolean('is_active').notNull().default(true),
  displayOrder: integer('display_order').notNull().default(0),
  agentTokenHash: text('agent_token_hash').notNull(),
  agentTokenPrefix: text('agent_token_prefix').notNull(),
  lastHeartbeatAt: timestamp('last_heartbeat_at'),
  latencyMs: integer('latency_ms'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const capitalMovements = pgTable('capital_movements', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, {onDelete: 'cascade'})
    .notNull(),
  accountId: integer('account_id')
    .references(() => mt5Accounts.id, {onDelete: 'cascade'})
    .notNull(),
  type: text('type').notNull(), // DEPOSIT | WITHDRAWAL
  amount: doublePrecision('amount').notNull(),
  note: text('note').notNull().default(''),
  occurredAt: timestamp('occurred_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const riskProfiles = pgTable('risk_profiles', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, {onDelete: 'cascade'})
    .notNull(),
  accountId: integer('account_id')
    .references(() => mt5Accounts.id, {onDelete: 'cascade'})
    .notNull()
    .unique(),
  riskMode: text('risk_mode').notNull().default('PERCENT'), // PERCENT | FIXED_MONEY | LOT_MULTIPLIER
  riskPercent: doublePrecision('risk_percent').notNull().default(1.0),
  fixedRiskAmount: doublePrecision('fixed_risk_amount').notNull().default(100),
  lotMultiplier: doublePrecision('lot_multiplier').notNull().default(1.0),
  calcBasis: text('calc_basis').notNull().default('EQUITY'), // BALANCE | EQUITY
  maxDailyLossPct: doublePrecision('max_daily_loss_pct').notNull().default(3.0),
  maxWeeklyLossPct: doublePrecision('max_weekly_loss_pct').notNull().default(6.0),
  maxMonthlyLossPct: doublePrecision('max_monthly_loss_pct').notNull().default(10.0),
  maxTotalDrawdownPct: doublePrecision('max_total_drawdown_pct').notNull().default(10.0),
  maxOpenRiskPct: doublePrecision('max_open_risk_pct').notNull().default(4.0),
  maxSimultaneousTrades: integer('max_simultaneous_trades').notNull().default(5),
  maxTradesPerDay: integer('max_trades_per_day').notNull().default(12),
  maxLot: doublePrecision('max_lot').notNull().default(10.0),
  minLot: doublePrecision('min_lot').notNull().default(0.01),
  requireStopLoss: boolean('require_stop_loss').notNull().default(false),
  marginProtection: boolean('margin_protection').notNull().default(true),
  lockMode: text('lock_mode').notNull().default('SOFT_LOCK'), // SOFT_LOCK | HARD_LOCK
  isLocked: boolean('is_locked').notNull().default(false),
  lockReason: text('lock_reason').notNull().default(''),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const copierGlobalState = pgTable('copier_global_state', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, {onDelete: 'cascade'})
    .notNull()
    .unique(),
  isPaused: boolean('is_paused').notNull().default(false),
  emergencyStopped: boolean('emergency_stopped').notNull().default(false),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const copierRoutes = pgTable('copier_routes', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, {onDelete: 'cascade'})
    .notNull(),
  name: text('name').notNull(),
  groupName: text('group_name').notNull().default('Principal'),
  masterAccountId: integer('master_account_id')
    .references(() => mt5Accounts.id, {onDelete: 'cascade'})
    .notNull(),
  slaveAccountId: integer('slave_account_id')
    .references(() => mt5Accounts.id, {onDelete: 'cascade'})
    .notNull(),
  lotMode: text('lot_mode').notNull().default('RISK_PERCENT'), // SAME | MULTIPLIER | BALANCE_PROPORTIONAL | EQUITY_PROPORTIONAL | RISK_PERCENT | FIXED_LOT
  lotValue: doublePrecision('lot_value').notNull().default(1.0),
  directionFilter: text('direction_filter').notNull().default('BOTH'), // BOTH | BUY_ONLY | SELL_ONLY
  symbolFilter: text('symbol_filter').notNull().default(''),
  strategyFilter: text('strategy_filter').notNull().default(''),
  isActive: boolean('is_active').notNull().default(true),
  isPaused: boolean('is_paused').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const symbolMappings = pgTable('symbol_mappings', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, {onDelete: 'cascade'})
    .notNull(),
  accountId: integer('account_id').references(() => mt5Accounts.id, {onDelete: 'cascade'}),
  canonicalSymbol: text('canonical_symbol').notNull(),
  brokerSymbol: text('broker_symbol').notNull(),
  contractSize: doublePrecision('contract_size').notNull().default(100),
  digits: integer('digits').notNull().default(2),
  tickValue: doublePrecision('tick_value').notNull().default(1.0),
  minVolume: doublePrecision('min_volume').notNull().default(0.01),
  maxVolume: doublePrecision('max_volume').notNull().default(100.0),
  volumeStep: doublePrecision('volume_step').notNull().default(0.01),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const executionLeases = pgTable('execution_leases', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, {onDelete: 'cascade'})
    .notNull(),
  accountId: integer('account_id')
    .references(() => mt5Accounts.id, {onDelete: 'cascade'})
    .notNull()
    .unique(),
  activeEnv: text('active_env').notNull().default('PC'), // PC | VPS
  executorId: text('executor_id').notNull(),
  fencingToken: integer('fencing_token').notNull().default(1),
  leaseExpiresAt: timestamp('lease_expires_at').notNull(),
  lastSyncAt: timestamp('last_sync_at'),
  pcStatus: text('pc_status').notNull().default('OFFLINE'), // ONLINE | OFFLINE | STANDBY
  vpsStatus: text('vps_status').notNull().default('OFFLINE'),
  pcLatencyMs: integer('pc_latency_ms'),
  vpsLatencyMs: integer('vps_latency_ms'),
  pendingReconciliations: integer('pending_reconciliations').notNull().default(0),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const trades = pgTable('trades', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, {onDelete: 'cascade'})
    .notNull(),
  accountId: integer('account_id')
    .references(() => mt5Accounts.id, {onDelete: 'cascade'})
    .notNull(),
  originTradeUid: text('origin_trade_uid').notNull(),
  parentTradeId: integer('parent_trade_id'),
  brokerTicket: text('broker_ticket').notNull(),
  symbol: text('symbol').notNull(),
  direction: text('direction').notNull(), // BUY | SELL
  volume: doublePrecision('volume').notNull(),
  openPrice: doublePrecision('open_price').notNull(),
  closePrice: doublePrecision('close_price'),
  stopLoss: doublePrecision('stop_loss'),
  takeProfit: doublePrecision('take_profit'),
  commission: doublePrecision('commission').notNull().default(0),
  swap: doublePrecision('swap').notNull().default(0),
  slippagePips: doublePrecision('slippage_pips').notNull().default(0),
  profit: doublePrecision('profit').notNull().default(0),
  status: text('status').notNull().default('OPEN'), // OPEN | CLOSED | PENDING | CANCELLED
  copyStatus: text('copy_status').notNull().default('ORIGIN'), // ORIGIN | COPIED | FAILED | SKIPPED_RISK | RECONCILED
  strategyTag: text('strategy_tag').notNull().default(''),
  sessionTag: text('session_tag').notNull().default(''),
  journalNotes: text('journal_notes').notNull().default(''),
  journalTags: text('journal_tags').notNull().default(''),
  chartAttachmentUrl: text('chart_attachment_url').notNull().default(''),
  timeframe: text('timeframe').notNull().default(''),
  riskMoney: doublePrecision('risk_money'),
  riskPct: doublePrecision('risk_pct'),
  durationMinutes: integer('duration_minutes'),
  emotionBefore: text('emotion_before').notNull().default(''),
  emotionAfter: text('emotion_after').notNull().default(''),
  confidenceLevel: integer('confidence_level'),
  focusLevel: integer('focus_level'),
  stressLevel: integer('stress_level'),
  impulsivityLevel: integer('impulsivity_level'),
  entryReason: text('entry_reason').notNull().default(''),
  exitReason: text('exit_reason').notNull().default(''),
  tradeRating: text('trade_rating').notNull().default(''),
  ruleFollowed: boolean('rule_followed').notNull().default(true),
  openedAt: timestamp('opened_at').defaultNow().notNull(),
  closedAt: timestamp('closed_at'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const executionEvents = pgTable('execution_events', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, {onDelete: 'cascade'})
    .notNull(),
  traceId: text('trace_id').notNull(),
  eventType: text('event_type').notNull(),
  sourceAccountId: integer('source_account_id'),
  targetAccountId: integer('target_account_id'),
  originTradeUid: text('origin_trade_uid').notNull().default(''),
  status: text('status').notNull(), // RECEIVED | DISPATCHED | ACCEPTED | FAILED | BLOCKED
  latencyMs: integer('latency_ms'),
  details: text('details').notNull().default(''),
  errorMessage: text('error_message').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const copierCommands = pgTable('copier_commands', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, {onDelete: 'cascade'})
    .notNull(),
  accountId: integer('account_id')
    .references(() => mt5Accounts.id, {onDelete: 'cascade'})
    .notNull(),
  tradeId: integer('trade_id')
    .references(() => trades.id, {onDelete: 'cascade'})
    .notNull(),
  action: text('action').notNull(), // OPEN | CLOSE | PARTIAL_CLOSE | MODIFY
  originTradeUid: text('origin_trade_uid').notNull(),
  targetTicket: text('target_ticket').notNull().default(''),
  symbol: text('symbol').notNull(),
  direction: text('direction').notNull(), // BUY | SELL
  volume: doublePrecision('volume').notNull(),
  stopLoss: doublePrecision('stop_loss'),
  takeProfit: doublePrecision('take_profit'),
  status: text('status').notNull().default('PENDING'), // PENDING | ACKED | FAILED
  errorMessage: text('error_message').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  ackedAt: timestamp('acked_at'),
});

export const notifications = pgTable('notifications', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, {onDelete: 'cascade'})
    .notNull(),
  category: text('category').notNull(),
  severity: text('severity').notNull().default('INFO'), // INFO | WARNING | CRITICAL
  title: text('title').notNull(),
  message: text('message').notNull(),
  channels: text('channels').notNull().default('IN_APP'),
  isRead: boolean('is_read').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const notificationPreferences = pgTable('notification_preferences', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, {onDelete: 'cascade'})
    .notNull(),
  alertType: text('alert_type').notNull(),
  inAppEnabled: boolean('in_app_enabled').notNull().default(true),
  pushEnabled: boolean('push_enabled').notNull().default(true),
  emailEnabled: boolean('email_enabled').notNull().default(false),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, {onDelete: 'cascade'})
    .notNull(),
  actorEmail: text('actor_email').notNull(),
  deviceLabel: text('device_label').notNull().default('Web Console'),
  action: text('action').notNull(),
  resourceType: text('resource_type').notNull(),
  resourceId: text('resource_id').notNull().default(''),
  previousState: text('previous_state').notNull().default(''),
  newState: text('new_state').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const authorizedDevices = pgTable('authorized_devices', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, {onDelete: 'cascade'})
    .notNull(),
  deviceName: text('device_name').notNull(),
  platform: text('platform').notNull().default('WEB_PWA'),
  lastSeenAt: timestamp('last_seen_at').defaultNow().notNull(),
  isRevoked: boolean('is_revoked').notNull().default(false),
  canMutateRisk: boolean('can_mutate_risk').notNull().default(true),
  canEmergencyStop: boolean('can_emergency_stop').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const tradingStrategies = pgTable('trading_strategies', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, {onDelete: 'cascade'})
    .notNull(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  rules: text('rules').notNull().default(''),
  preferredTimeframes: text('preferred_timeframes').notNull().default(''),
  preferredSymbols: text('preferred_symbols').notNull().default(''),
  targetRiskReward: doublePrecision('target_risk_reward').notNull().default(2.0),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const emotionalLogs = pgTable('emotional_logs', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, {onDelete: 'cascade'})
    .notNull(),
  accountId: integer('account_id').references(() => mt5Accounts.id, {onDelete: 'set null'}),
  tradeId: integer('trade_id').references(() => trades.id, {onDelete: 'set null'}),
  emotionBefore: text('emotion_before').notNull().default('CALM'),
  emotionAfter: text('emotion_after').notNull().default('NEUTRAL'),
  confidenceLevel: integer('confidence_level').notNull().default(7),
  focusLevel: integer('focus_level').notNull().default(7),
  stressLevel: integer('stress_level').notNull().default(3),
  impulsivityLevel: integer('impulsivity_level').notNull().default(2),
  entryReason: text('entry_reason').notNull().default(''),
  exitReason: text('exit_reason').notNull().default(''),
  notes: text('notes').notNull().default(''),
  loggedAt: timestamp('logged_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const userPreferences = pgTable('user_preferences', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, {onDelete: 'cascade'})
    .notNull()
    .unique(),
  dashboardLayoutJson: text('dashboard_layout_json').notNull().default('[]'),
  hiddenWidgetsJson: text('hidden_widgets_json').notNull().default('[]'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const dataBackups = pgTable('data_backups', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, {onDelete: 'cascade'})
    .notNull(),
  label: text('label').notNull(),
  summaryJson: text('summary_json').notNull().default('{}'),
  payloadJson: text('payload_json').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// REMOTE VPS MANAGER TABLES
// ---------------------------------------------------------------------------

export const vpsNodes = pgTable('vps_nodes', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, {onDelete: 'cascade'})
    .notNull(),
  name: text('name').notNull(),
  host: text('host').notNull(),
  port: integer('port').notNull().default(3389),
  rdpMode: text('rdp_mode').notNull().default('TUNNEL_TAILSCALE'), // TUNNEL_TAILSCALE | TUNNEL_WIREGUARD | TUNNEL_SSH | DIRECT_RESTRICTED
  rdpEndpoint: text('rdp_endpoint').notNull().default(''),
  username: text('username').notNull().default('Administrator'),
  encryptedCredentials: text('encrypted_credentials').notNull().default(''),
  windowsVersion: text('windows_version').notNull().default(''),
  connectionStatus: text('connection_status').notNull().default('DISCONNECTED'), // CONNECTED | DISCONNECTED | RECONNECTING | ERROR
  agentTokenHash: text('agent_token_hash').notNull(),
  agentTokenPrefix: text('agent_token_prefix').notNull(),
  autoReconnect: boolean('auto_reconnect').notNull().default(true),
  copyEngineStatus: text('copy_engine_status').notNull().default('STOPPED'), // RUNNING | PAUSED_NEW | STOPPED | ERROR
  scheduleMode: text('schedule_mode').notNull().default('AUTO'), // AUTO | MANUAL
  manualCopyState: text('manual_copy_state').notNull().default('ACTIVE'), // ACTIVE | PAUSED_NEW | STOPPED
  closeOnSessionEnd: boolean('close_on_session_end').notNull().default(false),
  cpuUsagePct: doublePrecision('cpu_usage_pct'),
  ramUsagePct: doublePrecision('ram_usage_pct'),
  ramUsedMb: doublePrecision('ram_used_mb'),
  ramTotalMb: doublePrecision('ram_total_mb'),
  diskUsagePct: doublePrecision('disk_usage_pct'),
  uptimeSeconds: integer('uptime_seconds'),
  latencyMs: integer('latency_ms'),
  activeMt5Count: integer('active_mt5_count').notNull().default(0),
  maxMt5Accounts: integer('max_mt5_accounts').notNull().default(5),
  heartbeatIntervalSec: integer('heartbeat_interval_sec').notNull().default(2),
  watchdogRestartCount: integer('watchdog_restart_count').notNull().default(0),
  lastHeartbeatAt: timestamp('last_heartbeat_at'),
  lastSyncAt: timestamp('last_sync_at'),
  lastError: text('last_error').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const vpsTelemetrySamples = pgTable('vps_telemetry_samples', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, {onDelete: 'cascade'})
    .notNull(),
  vpsNodeId: integer('vps_node_id')
    .references(() => vpsNodes.id, {onDelete: 'cascade'})
    .notNull(),
  cpuUsagePct: doublePrecision('cpu_usage_pct').notNull(),
  ramUsagePct: doublePrecision('ram_usage_pct').notNull(),
  ramUsedMb: doublePrecision('ram_used_mb').notNull().default(0),
  ramTotalMb: doublePrecision('ram_total_mb').notNull().default(0),
  diskUsagePct: doublePrecision('disk_usage_pct').notNull(),
  latencyMs: integer('latency_ms').notNull().default(0),
  activeMt5Count: integer('active_mt5_count').notNull().default(0),
  copyEngineStatus: text('copy_engine_status').notNull().default('STOPPED'),
  recordedAt: timestamp('recorded_at').defaultNow().notNull(),
});

export const vpsAccountBindings = pgTable('vps_account_bindings', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, {onDelete: 'cascade'})
    .notNull(),
  vpsNodeId: integer('vps_node_id')
    .references(() => vpsNodes.id, {onDelete: 'cascade'})
    .notNull(),
  accountId: integer('account_id')
    .references(() => mt5Accounts.id, {onDelete: 'cascade'})
    .notNull()
    .unique(),
  terminalSlot: integer('terminal_slot').notNull().default(1), // 1..5
  terminalPath: text('terminal_path').notNull().default('C:\\MT5_Terminals\\Terminal1\\terminal64.exe'),
  vpsRole: text('vps_role').notNull().default('FOLLOWER'), // MASTER | FOLLOWER | MASTER_FOLLOWER | DISABLED
  lotMode: text('lot_mode').notNull().default('RISK_PERCENT'), // SAME | MULTIPLIER | BALANCE_PROPORTIONAL | EQUITY_PROPORTIONAL | RISK_PERCENT | FIXED_LOT
  lotValue: doublePrecision('lot_value').notNull().default(1.0),
  riskPercent: doublePrecision('risk_percent').notNull().default(1.0),
  maxDailyLossPct: doublePrecision('max_daily_loss_pct').notNull().default(3.0),
  maxDrawdownPct: doublePrecision('max_drawdown_pct').notNull().default(10.0),
  maxLot: doublePrecision('max_lot').notNull().default(10.0),
  minLot: doublePrecision('min_lot').notNull().default(0.01),
  maxExposurePct: doublePrecision('max_exposure_pct').notNull().default(5.0),
  maxSimultaneousTrades: integer('max_simultaneous_trades').notNull().default(5),
  allowedTargetsJson: text('allowed_targets_json').notNull().default('[]'),
  symbolPrefix: text('symbol_prefix').notNull().default(''),
  symbolSuffix: text('symbol_suffix').notNull().default(''),
  terminalStatus: text('terminal_status').notNull().default('STOPPED'), // RUNNING | STOPPED | FROZEN | DISCONNECTED
  syncStatus: text('sync_status').notNull().default('DISABLED'), // SYNCED | SYNCING | ERROR | DISABLED
  isRiskLocked: boolean('is_risk_locked').notNull().default(false),
  riskLockReason: text('risk_lock_reason').notNull().default(''),
  lastAccountSyncAt: timestamp('last_account_sync_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const vpsSchedules = pgTable('vps_schedules', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, {onDelete: 'cascade'})
    .notNull(),
  vpsNodeId: integer('vps_node_id')
    .references(() => vpsNodes.id, {onDelete: 'cascade'})
    .notNull(),
  name: text('name').notNull(),
  timezone: text('timezone').notNull().default('America/New_York'),
  daysOfWeekJson: text('days_of_week_json').notNull().default('[1,2,3,4,5]'), // 0=Sun..6=Sat
  startTime: text('start_time').notNull().default('08:00'),
  endTime: text('end_time').notNull().default('17:00'),
  isActive: boolean('is_active').notNull().default(true),
  closePositionsOnEnd: boolean('close_positions_on_end').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const vpsScheduleExceptions = pgTable('vps_schedule_exceptions', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, {onDelete: 'cascade'})
    .notNull(),
  vpsNodeId: integer('vps_node_id')
    .references(() => vpsNodes.id, {onDelete: 'cascade'})
    .notNull(),
  exceptionDate: text('exception_date').notNull(), // YYYY-MM-DD
  exceptionType: text('exception_type').notNull().default('HOLIDAY_BLOCK'), // HOLIDAY_BLOCK | CUSTOM_WINDOW
  startTime: text('start_time').notNull().default('00:00'),
  endTime: text('end_time').notNull().default('00:00'),
  note: text('note').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const copyExecutionJobs = pgTable('copy_execution_jobs', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, {onDelete: 'cascade'})
    .notNull(),
  vpsNodeId: integer('vps_node_id')
    .references(() => vpsNodes.id, {onDelete: 'cascade'})
    .notNull(),
  globalEventId: text('global_event_id').notNull(),
  originTradeUid: text('origin_trade_uid').notNull(),
  parentTradeId: integer('parent_trade_id'),
  sourceAccountId: integer('source_account_id').notNull(),
  originTicket: text('origin_ticket').notNull(),
  targetAccountId: integer('target_account_id').notNull(),
  brokerTicket: text('broker_ticket').notNull().default(''),
  symbol: text('symbol').notNull(),
  targetSymbol: text('target_symbol').notNull(),
  direction: text('direction').notNull(), // BUY | SELL
  orderKind: text('order_kind').notNull().default('MARKET'), // MARKET | BUY_LIMIT | SELL_LIMIT | BUY_STOP | SELL_STOP
  eventType: text('event_type').notNull(), // OPEN | PENDING_OPEN | MODIFY_SLTP | PARTIAL_CLOSE | FULL_CLOSE | CANCEL_PENDING
  originalVolume: doublePrecision('original_volume').notNull(),
  executedVolume: doublePrecision('executed_volume').notNull().default(0),
  price: doublePrecision('price').notNull().default(0),
  stopLoss: doublePrecision('stop_loss'),
  takeProfit: doublePrecision('take_profit'),
  status: text('status').notNull().default('PENDING'), // PENDING | PROCESSING | EXECUTED | PARTIALLY_EXECUTED | FAILED | REJECTED | RECONCILED
  executionTimeMs: integer('execution_time_ms'),
  retryCount: integer('retry_count').notNull().default(0),
  resultMessage: text('result_message').notNull().default(''),
  errorMessage: text('error_message').notNull().default(''),
  historyJson: text('history_json').notNull().default('[]'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const vpsControlCommands = pgTable('vps_control_commands', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, {onDelete: 'cascade'})
    .notNull(),
  vpsNodeId: integer('vps_node_id')
    .references(() => vpsNodes.id, {onDelete: 'cascade'})
    .notNull(),
  commandType: text('command_type').notNull(),
  payloadJson: text('payload_json').notNull().default('{}'),
  status: text('status').notNull().default('PENDING'), // PENDING | DISPATCHED | ACKED | FAILED | REJECTED
  resultMessage: text('result_message').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  ackedAt: timestamp('acked_at'),
});

export const vpsLogs = pgTable('vps_logs', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, {onDelete: 'cascade'})
    .notNull(),
  vpsNodeId: integer('vps_node_id')
    .references(() => vpsNodes.id, {onDelete: 'cascade'})
    .notNull(),
  category: text('category').notNull(), // VPS | MT5 | COPY_ENGINE | SCHEDULER | RISK | RECOVERY | SECURITY
  severity: text('severity').notNull().default('INFO'), // INFO | WARNING | CRITICAL
  eventCode: text('event_code').notNull(),
  message: text('message').notNull(),
  metadataJson: text('metadata_json').notNull().default('{}'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});


