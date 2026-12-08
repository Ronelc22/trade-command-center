import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import {and, desc, eq, inArray, or} from 'drizzle-orm';
import {createServer as createViteServerFn} from 'vite';
import {WebSocket, WebSocketServer} from 'ws';
import {db} from './src/db/index.ts';
import {
  auditLogs,
  authorizedDevices,
  capitalMovements,
  copierCommands,
  copierGlobalState,
  copierRoutes,
  dataBackups,
  emotionalLogs,
  executionEvents,
  executionLeases,
  mt5Accounts,
  notificationPreferences,
  notifications,
  riskProfiles,
  symbolMappings,
  trades,
  tradingStrategies,
  userPreferences,
  vpsAccountBindings,
  vpsLogs,
  vpsNodes,
  vpsScheduleExceptions,
  vpsSchedules,
  vpsTelemetrySamples,
} from './src/db/schema.ts';
import {adminAuth} from './src/lib/firebase-admin.ts';
import {
  type AgentRequest,
  type AuthRequest,
  generateAgentToken,
  requireAgentAuth,
  requireAuth,
} from './src/middleware/auth.ts';
import {createVpsRouter, runVpsHeartbeatWatchdog, sanitizeVpsNode} from './src/routes/vpsRoutes.ts';
import {type AnalysisMode, runAiCoachChat, runAiTradingAnalysis} from './src/services/aiAnalyst.ts';
import {computeDeterministicAnalytics} from './src/services/analyticsEngine.ts';
import {processMasterTradeEvent, wouldCreateCycle} from './src/services/copierEngine.ts';
import {ensureLeaseForAccount, transferExecutionEnv} from './src/services/executionManager.ts';
import {simulateRiskScenarios} from './src/services/riskEngine.ts';

const DEFAULT_WIDGET_ORDER = [
  'total_portfolio',
  'account_performance',
  'profit_loss',
  'account_overview',
  'risk_monitor',
  'trading_activity',
  'performance_ranking',
  'setup_guide',
];

function sanitizeAttachmentUrl(raw: unknown): string {
  const val = String(raw ?? '').trim();
  if (!val) return '';
  if (val.startsWith('https://') || val.startsWith('http://')) return val.slice(0, 2000);
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(val) && val.length <= 2_500_000) {
    return val;
  }
  return '';
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const PORT = 3000;
const MAX_ACCOUNTS_PER_USER = 10;

const COMPANION_ALLOWLIST: Record<string, string> = {
  'TradeCommandCenterEA.mq5': 'companion/mt5/TradeCommandCenterEA.mq5',
  'trade_command_desktop.py': 'companion/desktop/trade_command_desktop.py',
  'vps_agent.py': 'companion/vps/vps_agent.py',
  'copy_engine.py': 'companion/vps/copy_engine.py',
  'install_windows_service.ps1': 'companion/vps/install_windows_service.ps1',
  'README_VPS_MANAGER.md': 'companion/vps/README_VPS_MANAGER.md',
  'docker-compose.yml': 'companion/infrastructure/docker-compose.yml',
  'README_DEPLOYMENT.md': 'companion/documentation/README_DEPLOYMENT.md',
};

function sanitizeAccount<T extends {agentTokenHash?: string}>(acc: T) {
  const {agentTokenHash: _omit, ...safe} = acc;
  return safe;
}

const wsClients = new Map<number, Set<WebSocket>>();

function broadcastToUser(userId: number, event: string, payload: unknown) {
  const sockets = wsClients.get(userId);
  if (!sockets) return;
  const message = JSON.stringify({event, payload, timestamp: new Date().toISOString()});
  for (const ws of sockets) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(message);
    }
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({limit: '4mb'}));

  const server = http.createServer(app);
  const wss = new WebSocketServer({noServer: true});

  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    if (url.pathname === '/ws') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    }
  });

  wss.on('connection', async (ws, req) => {
    let authedUserId: number | null = null;
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const token = url.searchParams.get('token');
      if (token) {
        const decoded = await adminAuth.verifyIdToken(token);
        const {getOrCreateUser} = await import('./src/db/users.ts');
        const user = await getOrCreateUser(decoded.uid, decoded.email || `${decoded.uid}@user.local`);
        authedUserId = user.id;
        if (!wsClients.has(user.id)) wsClients.set(user.id, new Set());
        wsClients.get(user.id)!.add(ws);
        ws.send(JSON.stringify({event: 'ws:connected', payload: {userId: user.id}}));
      } else {
        ws.close(1008, 'Missing auth token');
        return;
      }
    } catch {
      ws.close(1008, 'Invalid auth token');
      return;
    }

    ws.on('close', () => {
      if (authedUserId !== null) {
        wsClients.get(authedUserId)?.delete(ws);
      }
    });
  });

  app.get('/api/health', (_req, res) => {
    res.json({ok: true, service: 'trade-command-center-mt5'});
  });

  // ---------------------------------------------------------------------------
  // BOOTSTRAP
  // ---------------------------------------------------------------------------
  app.get('/api/bootstrap', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const [
        accountsList,
        movementsList,
        riskList,
        globalList,
        routesList,
        symbolsList,
        leasesList,
        tradesList,
        eventsList,
        notifList,
        notifPrefList,
        auditList,
        devicesList,
        strategiesList,
        emotionsList,
        prefsList,
        backupsList,
        vpsNodesList,
        vpsBindingsList,
        vpsSchedulesList,
        vpsExceptionsList,
        vpsTelemetryList,
        vpsLogsList,
      ] = await Promise.all([
        db
          .select()
          .from(mt5Accounts)
          .where(eq(mt5Accounts.userId, userId))
          .orderBy(mt5Accounts.displayOrder, mt5Accounts.id),
        db
          .select()
          .from(capitalMovements)
          .where(eq(capitalMovements.userId, userId))
          .orderBy(desc(capitalMovements.occurredAt)),
        db.select().from(riskProfiles).where(eq(riskProfiles.userId, userId)),
        db.select().from(copierGlobalState).where(eq(copierGlobalState.userId, userId)),
        db.select().from(copierRoutes).where(eq(copierRoutes.userId, userId)),
        db.select().from(symbolMappings).where(eq(symbolMappings.userId, userId)),
        db.select().from(executionLeases).where(eq(executionLeases.userId, userId)),
        db
          .select()
          .from(trades)
          .where(eq(trades.userId, userId))
          .orderBy(desc(trades.openedAt))
          .limit(500),
        db
          .select()
          .from(executionEvents)
          .where(eq(executionEvents.userId, userId))
          .orderBy(desc(executionEvents.createdAt))
          .limit(200),
        db
          .select()
          .from(notifications)
          .where(eq(notifications.userId, userId))
          .orderBy(desc(notifications.createdAt))
          .limit(100),
        db
          .select()
          .from(notificationPreferences)
          .where(eq(notificationPreferences.userId, userId)),
        db
          .select()
          .from(auditLogs)
          .where(eq(auditLogs.userId, userId))
          .orderBy(desc(auditLogs.createdAt))
          .limit(150),
        db
          .select()
          .from(authorizedDevices)
          .where(eq(authorizedDevices.userId, userId))
          .orderBy(desc(authorizedDevices.lastSeenAt)),
        db
          .select()
          .from(tradingStrategies)
          .where(eq(tradingStrategies.userId, userId))
          .orderBy(desc(tradingStrategies.createdAt)),
        db
          .select()
          .from(emotionalLogs)
          .where(eq(emotionalLogs.userId, userId))
          .orderBy(desc(emotionalLogs.loggedAt))
          .limit(200),
        db.select().from(userPreferences).where(eq(userPreferences.userId, userId)),
        db
          .select({
            id: dataBackups.id,
            label: dataBackups.label,
            summaryJson: dataBackups.summaryJson,
            createdAt: dataBackups.createdAt,
          })
          .from(dataBackups)
          .where(eq(dataBackups.userId, userId))
          .orderBy(desc(dataBackups.createdAt))
          .limit(30),
        db.select().from(vpsNodes).where(eq(vpsNodes.userId, userId)).orderBy(vpsNodes.id),
        db
          .select()
          .from(vpsAccountBindings)
          .where(eq(vpsAccountBindings.userId, userId))
          .orderBy(vpsAccountBindings.terminalSlot),
        db
          .select()
          .from(vpsSchedules)
          .where(eq(vpsSchedules.userId, userId))
          .orderBy(vpsSchedules.id),
        db
          .select()
          .from(vpsScheduleExceptions)
          .where(eq(vpsScheduleExceptions.userId, userId))
          .orderBy(desc(vpsScheduleExceptions.exceptionDate)),
        db
          .select()
          .from(vpsTelemetrySamples)
          .where(eq(vpsTelemetrySamples.userId, userId))
          .orderBy(desc(vpsTelemetrySamples.recordedAt))
          .limit(120),
        db
          .select()
          .from(vpsLogs)
          .where(eq(vpsLogs.userId, userId))
          .orderBy(desc(vpsLogs.createdAt))
          .limit(120),
      ]);

      const rawPref = prefsList[0];
      const parsedLayout = safeJsonParse<Record<string, unknown> | string[]>(
        rawPref?.dashboardLayoutJson,
        {},
      );
      const widgetOrder = Array.isArray(parsedLayout)
        ? parsedLayout
        : Array.isArray((parsedLayout as {widgetOrder?: unknown}).widgetOrder)
          ? ((parsedLayout as {widgetOrder: string[]}).widgetOrder)
          : DEFAULT_WIDGET_ORDER;
      const hiddenKpis =
        !Array.isArray(parsedLayout) && Array.isArray((parsedLayout as {hiddenKpis?: unknown}).hiddenKpis)
          ? ((parsedLayout as {hiddenKpis: string[]}).hiddenKpis)
          : [];
      const viewPreset =
        !Array.isArray(parsedLayout) &&
        typeof (parsedLayout as {viewPreset?: unknown}).viewPreset === 'string'
          ? (parsedLayout as {viewPreset: string}).viewPreset
          : 'OVERVIEW';
      const widgetSizes =
        !Array.isArray(parsedLayout) &&
        parsedLayout &&
        typeof (parsedLayout as {widgetSizes?: unknown}).widgetSizes === 'object' &&
        (parsedLayout as {widgetSizes?: unknown}).widgetSizes !== null
          ? ((parsedLayout as {widgetSizes: Record<string, string>}).widgetSizes)
          : {};
      const selectedAccountIds =
        !Array.isArray(parsedLayout) &&
        Array.isArray((parsedLayout as {selectedAccountIds?: unknown}).selectedAccountIds)
          ? ((parsedLayout as {selectedAccountIds: unknown[]}).selectedAccountIds
              .map((id) => Number(id))
              .filter((id) => Number.isFinite(id)))
          : [];
      const hiddenWidgets = safeJsonParse<string[]>(rawPref?.hiddenWidgetsJson, []);

      res.json({
        user: req.dbUser,
        accounts: accountsList.map(sanitizeAccount),
        capitalMovements: movementsList,
        riskProfiles: riskList,
        copierGlobal: globalList[0] ?? {isPaused: false, emergencyStopped: false},
        copierRoutes: routesList,
        symbolMappings: symbolsList,
        executionLeases: leasesList,
        trades: tradesList,
        strategies: strategiesList,
        emotionalLogs: emotionsList,
        dashboardPreferences: {
          widgetOrder,
          hiddenWidgets,
          hiddenKpis,
          viewPreset,
          widgetSizes,
          selectedAccountIds,
        },
        backups: backupsList,
        executionEvents: eventsList,
        notifications: notifList,
        notificationPreferences: notifPrefList,
        auditLogs: auditList,
        authorizedDevices: devicesList,
        vpsNodes: vpsNodesList.map(sanitizeVpsNode),
        vpsAccountBindings: vpsBindingsList,
        vpsSchedules: vpsSchedulesList,
        vpsScheduleExceptions: vpsExceptionsList,
        vpsTelemetrySamples: vpsTelemetryList.reverse(),
        vpsLogs: vpsLogsList,
      });
    } catch (error) {
      console.error('Bootstrap error:', error);
      res.status(500).json({error: 'No se pudo cargar el estado desde PostgreSQL.'});
    }
  });

  // ---------------------------------------------------------------------------
  // MT5 ACCOUNTS (max 10)
  // ---------------------------------------------------------------------------
  app.post('/api/accounts', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const existing = await db
        .select()
        .from(mt5Accounts)
        .where(eq(mt5Accounts.userId, userId));

      if (existing.length >= MAX_ACCOUNTS_PER_USER) {
        return res.status(400).json({
          error: `Límite inicial de ${MAX_ACCOUNTS_PER_USER} cuentas MT5 alcanzado.`,
        });
      }

      const {
        customName,
        broker,
        accountNumber,
        server,
        accountType = 'DEMO',
        marginMode = 'HEDGING',
        currency = 'USD',
        executionEnv = 'PC',
        initialBalance = 0,
      } = req.body ?? {};

      if (!customName || !broker || !accountNumber || !server) {
        return res.status(400).json({
          error: 'Nombre personalizado, broker, número de cuenta y servidor son obligatorios.',
        });
      }

      const tokenPair = generateAgentToken();
      const bal = Number(initialBalance) || 0;

      const [account] = await db
        .insert(mt5Accounts)
        .values({
          userId,
          customName: String(customName).trim(),
          broker: String(broker).trim(),
          accountNumber: String(accountNumber).trim(),
          server: String(server).trim(),
          accountType: ['REAL', 'DEMO', 'FUNDED'].includes(accountType) ? accountType : 'DEMO',
          marginMode: ['HEDGING', 'NETTING'].includes(marginMode) ? marginMode : 'HEDGING',
          currency: String(currency || 'USD').toUpperCase(),
          balance: bal,
          equity: bal,
          marginFree: bal,
          executionEnv: executionEnv === 'VPS' ? 'VPS' : 'PC',
          connectionStatus: 'DISCONNECTED',
          displayOrder: existing.length,
          agentTokenHash: tokenPair.hash,
          agentTokenPrefix: tokenPair.prefix,
        })
        .returning();

      const [risk] = await db
        .insert(riskProfiles)
        .values({
          userId,
          accountId: account.id,
        })
        .returning();

      const lease = await ensureLeaseForAccount(
        userId,
        account.id,
        executionEnv === 'VPS' ? 'VPS' : 'PC',
      );

      await db.insert(auditLogs).values({
        userId,
        actorEmail: req.dbUser!.email,
        deviceLabel: String(req.headers['x-device-label'] || 'Web Console'),
        action: 'CREATE_MT5_ACCOUNT',
        resourceType: 'MT5_ACCOUNT',
        resourceId: String(account.id),
        newState: JSON.stringify({
          customName: account.customName,
          broker: account.broker,
          accountNumber: account.accountNumber,
          executionEnv: account.executionEnv,
        }),
      });

      const safe = sanitizeAccount(account);
      broadcastToUser(userId, 'account:created', {account: safe, risk, lease});

      res.status(201).json({
        account: safe,
        riskProfile: risk,
        executionLease: lease,
        agentToken: tokenPair.raw,
      });
    } catch (error) {
      console.error('Create account error:', error);
      res.status(500).json({error: 'No se pudo registrar la cuenta MT5.'});
    }
  });

  app.patch('/api/accounts/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const accountId = Number(req.params.id);
      const [current] = await db
        .select()
        .from(mt5Accounts)
        .where(and(eq(mt5Accounts.id, accountId), eq(mt5Accounts.userId, userId)));

      if (!current) return res.status(404).json({error: 'Cuenta no encontrada.'});

      const {
        customName,
        broker,
        server,
        accountType,
        marginMode,
        isActive,
        displayOrder,
        rotateToken,
      } = req.body ?? {};

      const updates: Partial<typeof mt5Accounts.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (customName !== undefined) updates.customName = String(customName).trim();
      if (broker !== undefined) updates.broker = String(broker).trim();
      if (server !== undefined) updates.server = String(server).trim();
      if (accountType && ['REAL', 'DEMO', 'FUNDED'].includes(accountType)) {
        updates.accountType = accountType;
      }
      if (marginMode && ['HEDGING', 'NETTING'].includes(marginMode)) {
        updates.marginMode = marginMode;
      }
      if (typeof isActive === 'boolean') updates.isActive = isActive;
      if (typeof displayOrder === 'number') updates.displayOrder = displayOrder;

      let newRawToken: string | undefined;
      if (rotateToken === true) {
        const pair = generateAgentToken();
        updates.agentTokenHash = pair.hash;
        updates.agentTokenPrefix = pair.prefix;
        newRawToken = pair.raw;
      }

      const [updated] = await db
        .update(mt5Accounts)
        .set(updates)
        .where(eq(mt5Accounts.id, accountId))
        .returning();

      await db.insert(auditLogs).values({
        userId,
        actorEmail: req.dbUser!.email,
        deviceLabel: String(req.headers['x-device-label'] || 'Web Console'),
        action: rotateToken ? 'ROTATE_AGENT_TOKEN' : 'UPDATE_MT5_ACCOUNT',
        resourceType: 'MT5_ACCOUNT',
        resourceId: String(accountId),
        previousState: JSON.stringify({
          customName: current.customName,
          isActive: current.isActive,
        }),
        newState: JSON.stringify({
          customName: updated.customName,
          isActive: updated.isActive,
        }),
      });

      const safe = sanitizeAccount(updated);
      broadcastToUser(userId, 'account:updated', safe);
      res.json({account: safe, newAgentToken: newRawToken});
    } catch (error) {
      console.error('Update account error:', error);
      res.status(500).json({error: 'Error al actualizar cuenta MT5.'});
    }
  });

  app.delete('/api/accounts/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const accountId = Number(req.params.id);
      const [current] = await db
        .select()
        .from(mt5Accounts)
        .where(and(eq(mt5Accounts.id, accountId), eq(mt5Accounts.userId, userId)));

      if (!current) return res.status(404).json({error: 'Cuenta no encontrada.'});

      await db.delete(mt5Accounts).where(eq(mt5Accounts.id, accountId));
      await db.insert(auditLogs).values({
        userId,
        actorEmail: req.dbUser!.email,
        deviceLabel: String(req.headers['x-device-label'] || 'Web Console'),
        action: 'DELETE_MT5_ACCOUNT',
        resourceType: 'MT5_ACCOUNT',
        resourceId: String(accountId),
        previousState: JSON.stringify({customName: current.customName}),
      });

      broadcastToUser(userId, 'account:deleted', {accountId});
      res.json({ok: true});
    } catch (error) {
      console.error('Delete account error:', error);
      res.status(500).json({error: 'Error al eliminar cuenta.'});
    }
  });

  app.post('/api/accounts/:id/capital', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const accountId = Number(req.params.id);
      const {type, amount, note = ''} = req.body ?? {};
      const numAmount = Number(amount);

      if (!['DEPOSIT', 'WITHDRAWAL'].includes(type) || !Number.isFinite(numAmount) || numAmount <= 0) {
        return res.status(400).json({error: 'Tipo o monto inválido.'});
      }

      const [account] = await db
        .select()
        .from(mt5Accounts)
        .where(and(eq(mt5Accounts.id, accountId), eq(mt5Accounts.userId, userId)));

      if (!account) return res.status(404).json({error: 'Cuenta no encontrada.'});

      const delta = type === 'DEPOSIT' ? numAmount : -numAmount;
      const nextBalance = Math.max(0, account.balance + delta);
      const nextEquity = Math.max(0, account.equity + delta);

      const [movement] = await db
        .insert(capitalMovements)
        .values({
          userId,
          accountId,
          type,
          amount: numAmount,
          note: String(note),
        })
        .returning();

      const [updated] = await db
        .update(mt5Accounts)
        .set({
          balance: nextBalance,
          equity: nextEquity,
          marginFree: Math.max(0, account.marginFree + delta),
          updatedAt: new Date(),
        })
        .where(eq(mt5Accounts.id, accountId))
        .returning();

      await db.insert(auditLogs).values({
        userId,
        actorEmail: req.dbUser!.email,
        deviceLabel: String(req.headers['x-device-label'] || 'Web Console'),
        action: `CAPITAL_${type}`,
        resourceType: 'MT5_ACCOUNT',
        resourceId: String(accountId),
        newState: JSON.stringify({amount: numAmount, note}),
      });

      broadcastToUser(userId, 'account:updated', sanitizeAccount(updated));
      res.status(201).json({movement, account: sanitizeAccount(updated)});
    } catch (error) {
      console.error('Capital movement error:', error);
      res.status(500).json({error: 'No se pudo registrar el movimiento de capital.'});
    }
  });

  // ---------------------------------------------------------------------------
  // TRADE COPIER ROUTES & GLOBAL CONTROLS
  // ---------------------------------------------------------------------------
  app.post('/api/copier/routes', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const {
        name,
        groupName = 'Principal',
        masterAccountId,
        slaveAccountId,
        lotMode = 'RISK_PERCENT',
        lotValue = 1.0,
        directionFilter = 'BOTH',
        symbolFilter = '',
        strategyFilter = '',
      } = req.body ?? {};

      const masterId = Number(masterAccountId);
      const slaveId = Number(slaveAccountId);

      if (!name || !masterId || !slaveId) {
        return res.status(400).json({error: 'Nombre, cuenta Master y cuenta Slave requeridos.'});
      }

      const userAccounts = await db
        .select()
        .from(mt5Accounts)
        .where(eq(mt5Accounts.userId, userId));
      const validIds = new Set(userAccounts.map((a) => a.id));
      if (!validIds.has(masterId) || !validIds.has(slaveId)) {
        return res.status(403).json({error: 'Cuentas inválidas para esta ruta.'});
      }

      const existingRoutes = await db
        .select()
        .from(copierRoutes)
        .where(eq(copierRoutes.userId, userId));

      if (wouldCreateCycle(existingRoutes, masterId, slaveId)) {
        return res.status(400).json({
          error:
            'Ruta rechazada: crearía un ciclo de copiado entre Master y Slave (riesgo de duplicación infinita).',
        });
      }

      const [route] = await db
        .insert(copierRoutes)
        .values({
          userId,
          name: String(name).trim(),
          groupName: String(groupName).trim() || 'Principal',
          masterAccountId: masterId,
          slaveAccountId: slaveId,
          lotMode,
          lotValue: Number(lotValue) || 1.0,
          directionFilter,
          symbolFilter: String(symbolFilter),
          strategyFilter: String(strategyFilter),
        })
        .returning();

      await db.insert(auditLogs).values({
        userId,
        actorEmail: req.dbUser!.email,
        deviceLabel: String(req.headers['x-device-label'] || 'Web Console'),
        action: 'CREATE_COPIER_ROUTE',
        resourceType: 'COPIER_ROUTE',
        resourceId: String(route.id),
        newState: JSON.stringify({masterId, slaveId, lotMode, lotValue}),
      });

      broadcastToUser(userId, 'copier:route_created', route);
      res.status(201).json({route});
    } catch (error) {
      console.error('Create copier route error:', error);
      res.status(500).json({error: 'No se pudo crear la ruta de copiado.'});
    }
  });

  app.patch('/api/copier/routes/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const routeId = Number(req.params.id);
      const [current] = await db
        .select()
        .from(copierRoutes)
        .where(and(eq(copierRoutes.id, routeId), eq(copierRoutes.userId, userId)));

      if (!current) return res.status(404).json({error: 'Ruta no encontrada.'});

      const {
        isActive,
        isPaused,
        lotMode,
        lotValue,
        directionFilter,
        symbolFilter,
        strategyFilter,
        groupName,
        swapDirection,
      } = req.body ?? {};

      let nextMaster = current.masterAccountId;
      let nextSlave = current.slaveAccountId;
      if (swapDirection === true) {
        nextMaster = current.slaveAccountId;
        nextSlave = current.masterAccountId;
      }

      const otherRoutes = (
        await db.select().from(copierRoutes).where(eq(copierRoutes.userId, userId))
      ).filter((r) => r.id !== routeId);

      const targetActive = typeof isActive === 'boolean' ? isActive : current.isActive;
      if (targetActive && wouldCreateCycle(otherRoutes, nextMaster, nextSlave)) {
        return res.status(400).json({
          error: 'Cambio rechazado: generaría un ciclo de copiado.',
        });
      }

      const [updated] = await db
        .update(copierRoutes)
        .set({
          masterAccountId: nextMaster,
          slaveAccountId: nextSlave,
          isActive: targetActive,
          isPaused: typeof isPaused === 'boolean' ? isPaused : current.isPaused,
          lotMode: lotMode ?? current.lotMode,
          lotValue: lotValue !== undefined ? Number(lotValue) : current.lotValue,
          directionFilter: directionFilter ?? current.directionFilter,
          symbolFilter: symbolFilter !== undefined ? String(symbolFilter) : current.symbolFilter,
          strategyFilter:
            strategyFilter !== undefined ? String(strategyFilter) : current.strategyFilter,
          groupName: groupName !== undefined ? String(groupName) : current.groupName,
        })
        .where(eq(copierRoutes.id, routeId))
        .returning();

      await db.insert(auditLogs).values({
        userId,
        actorEmail: req.dbUser!.email,
        deviceLabel: String(req.headers['x-device-label'] || 'Web Console'),
        action: swapDirection ? 'SWAP_COPIER_DIRECTION' : 'UPDATE_COPIER_ROUTE',
        resourceType: 'COPIER_ROUTE',
        resourceId: String(routeId),
        previousState: JSON.stringify(current),
        newState: JSON.stringify(updated),
      });

      broadcastToUser(userId, 'copier:route_updated', updated);
      res.json({route: updated});
    } catch (error) {
      console.error('Update route error:', error);
      res.status(500).json({error: 'Error al actualizar la ruta.'});
    }
  });

  app.delete('/api/copier/routes/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const routeId = Number(req.params.id);
      const [current] = await db
        .select()
        .from(copierRoutes)
        .where(and(eq(copierRoutes.id, routeId), eq(copierRoutes.userId, userId)));
      if (!current) return res.status(404).json({error: 'Ruta no encontrada.'});

      await db.delete(copierRoutes).where(eq(copierRoutes.id, routeId));
      await db.insert(auditLogs).values({
        userId,
        actorEmail: req.dbUser!.email,
        deviceLabel: String(req.headers['x-device-label'] || 'Web Console'),
        action: 'DELETE_COPIER_ROUTE',
        resourceType: 'COPIER_ROUTE',
        resourceId: String(routeId),
      });

      broadcastToUser(userId, 'copier:route_deleted', {routeId});
      res.json({ok: true});
    } catch (error) {
      console.error('Delete route error:', error);
      res.status(500).json({error: 'No se pudo eliminar la ruta.'});
    }
  });

  app.post('/api/copier/global', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const {action} = req.body ?? {}; // PAUSE | RESUME | EMERGENCY_STOP | CLEAR_EMERGENCY

      const [current] = await db
        .select()
        .from(copierGlobalState)
        .where(eq(copierGlobalState.userId, userId));

      let nextPaused = current?.isPaused ?? false;
      let nextEmergency = current?.emergencyStopped ?? false;

      if (action === 'PAUSE') nextPaused = true;
      else if (action === 'RESUME') {
        nextPaused = false;
        nextEmergency = false;
      } else if (action === 'EMERGENCY_STOP') {
        nextPaused = true;
        nextEmergency = true;
      } else if (action === 'CLEAR_EMERGENCY') {
        nextEmergency = false;
      } else {
        return res.status(400).json({error: 'Acción inválida.'});
      }

      const [updated] = await db
        .update(copierGlobalState)
        .set({
          isPaused: nextPaused,
          emergencyStopped: nextEmergency,
          updatedAt: new Date(),
        })
        .where(eq(copierGlobalState.userId, userId))
        .returning();

      if (action === 'EMERGENCY_STOP') {
        await db
          .update(copierRoutes)
          .set({isPaused: true})
          .where(eq(copierRoutes.userId, userId));

        await db.insert(notifications).values({
          userId,
          category: 'COPIER',
          severity: 'CRITICAL',
          title: 'Parada de Emergencia Activada',
          message: 'Todas las rutas del Trade Copier fueron pausadas de inmediato.',
          channels: 'IN_APP,PUSH',
        });
      }

      await db.insert(auditLogs).values({
        userId,
        actorEmail: req.dbUser!.email,
        deviceLabel: String(req.headers['x-device-label'] || 'Web Console'),
        action: `COPIER_${action}`,
        resourceType: 'COPIER_GLOBAL',
        resourceId: String(userId),
        newState: JSON.stringify(updated),
      });

      broadcastToUser(userId, 'copier:status', updated);
      res.json({copierGlobal: updated});
    } catch (error) {
      console.error('Global copier control error:', error);
      res.status(500).json({error: 'Error al actualizar estado global del copiador.'});
    }
  });

  // ---------------------------------------------------------------------------
  // SYMBOL MAPPING
  // ---------------------------------------------------------------------------
  app.post('/api/symbols', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const {
        accountId = null,
        canonicalSymbol,
        brokerSymbol,
        contractSize = 100,
        digits = 2,
        tickValue = 1,
        minVolume = 0.01,
        maxVolume = 100,
        volumeStep = 0.01,
      } = req.body ?? {};

      if (!canonicalSymbol || !brokerSymbol) {
        return res.status(400).json({error: 'Símbolo canónico y símbolo del broker requeridos.'});
      }

      const [mapping] = await db
        .insert(symbolMappings)
        .values({
          userId,
          accountId: accountId ? Number(accountId) : null,
          canonicalSymbol: String(canonicalSymbol).trim().toUpperCase(),
          brokerSymbol: String(brokerSymbol).trim(),
          contractSize: Number(contractSize) || 100,
          digits: Number(digits) || 2,
          tickValue: Number(tickValue) || 1,
          minVolume: Number(minVolume) || 0.01,
          maxVolume: Number(maxVolume) || 100,
          volumeStep: Number(volumeStep) || 0.01,
        })
        .returning();

      res.status(201).json({mapping});
    } catch (error) {
      console.error('Create symbol mapping error:', error);
      res.status(500).json({error: 'Error al crear mapeo de instrumento.'});
    }
  });

  app.delete('/api/symbols/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const id = Number(req.params.id);
      await db
        .delete(symbolMappings)
        .where(and(eq(symbolMappings.id, id), eq(symbolMappings.userId, userId)));
      res.json({ok: true});
    } catch (error) {
      console.error('Delete symbol mapping error:', error);
      res.status(500).json({error: 'Error al eliminar mapeo.'});
    }
  });

  // ---------------------------------------------------------------------------
  // RISK MANAGEMENT ENGINE & SCENARIO SIMULATOR
  // ---------------------------------------------------------------------------
  app.put('/api/risk/:accountId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const accountId = Number(req.params.accountId);
      const [existing] = await db
        .select()
        .from(riskProfiles)
        .where(and(eq(riskProfiles.accountId, accountId), eq(riskProfiles.userId, userId)));

      if (!existing) return res.status(404).json({error: 'Perfil de riesgo no encontrado.'});

      const b = req.body ?? {};
      const [updated] = await db
        .update(riskProfiles)
        .set({
          riskMode: b.riskMode ?? existing.riskMode,
          riskPercent: b.riskPercent !== undefined ? Number(b.riskPercent) : existing.riskPercent,
          fixedRiskAmount:
            b.fixedRiskAmount !== undefined ? Number(b.fixedRiskAmount) : existing.fixedRiskAmount,
          lotMultiplier:
            b.lotMultiplier !== undefined ? Number(b.lotMultiplier) : existing.lotMultiplier,
          calcBasis: b.calcBasis ?? existing.calcBasis,
          maxDailyLossPct:
            b.maxDailyLossPct !== undefined ? Number(b.maxDailyLossPct) : existing.maxDailyLossPct,
          maxWeeklyLossPct:
            b.maxWeeklyLossPct !== undefined
              ? Number(b.maxWeeklyLossPct)
              : existing.maxWeeklyLossPct,
          maxMonthlyLossPct:
            b.maxMonthlyLossPct !== undefined
              ? Number(b.maxMonthlyLossPct)
              : existing.maxMonthlyLossPct,
          maxTotalDrawdownPct:
            b.maxTotalDrawdownPct !== undefined
              ? Number(b.maxTotalDrawdownPct)
              : existing.maxTotalDrawdownPct,
          maxOpenRiskPct:
            b.maxOpenRiskPct !== undefined ? Number(b.maxOpenRiskPct) : existing.maxOpenRiskPct,
          maxSimultaneousTrades:
            b.maxSimultaneousTrades !== undefined
              ? Number(b.maxSimultaneousTrades)
              : existing.maxSimultaneousTrades,
          maxTradesPerDay:
            b.maxTradesPerDay !== undefined ? Number(b.maxTradesPerDay) : existing.maxTradesPerDay,
          maxLot: b.maxLot !== undefined ? Number(b.maxLot) : existing.maxLot,
          minLot: b.minLot !== undefined ? Number(b.minLot) : existing.minLot,
          requireStopLoss:
            typeof b.requireStopLoss === 'boolean' ? b.requireStopLoss : existing.requireStopLoss,
          marginProtection:
            typeof b.marginProtection === 'boolean'
              ? b.marginProtection
              : existing.marginProtection,
          lockMode: b.lockMode ?? existing.lockMode,
          updatedAt: new Date(),
        })
        .where(eq(riskProfiles.id, existing.id))
        .returning();

      await db.insert(auditLogs).values({
        userId,
        actorEmail: req.dbUser!.email,
        deviceLabel: String(req.headers['x-device-label'] || 'Web Console'),
        action: 'UPDATE_RISK_PROFILE',
        resourceType: 'RISK_PROFILE',
        resourceId: String(accountId),
        previousState: JSON.stringify({
          riskPercent: existing.riskPercent,
          maxDailyLossPct: existing.maxDailyLossPct,
          lockMode: existing.lockMode,
        }),
        newState: JSON.stringify({
          riskPercent: updated.riskPercent,
          maxDailyLossPct: updated.maxDailyLossPct,
          lockMode: updated.lockMode,
        }),
      });

      broadcastToUser(userId, 'risk:updated', updated);
      res.json({riskProfile: updated});
    } catch (error) {
      console.error('Update risk profile error:', error);
      res.status(500).json({error: 'No se pudo actualizar la configuración de riesgo.'});
    }
  });

  app.post('/api/risk/:accountId/unlock', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const accountId = Number(req.params.accountId);
      const [updated] = await db
        .update(riskProfiles)
        .set({isLocked: false, lockReason: '', updatedAt: new Date()})
        .where(and(eq(riskProfiles.accountId, accountId), eq(riskProfiles.userId, userId)))
        .returning();

      if (!updated) return res.status(404).json({error: 'Perfil no encontrado.'});

      await db.insert(auditLogs).values({
        userId,
        actorEmail: req.dbUser!.email,
        deviceLabel: String(req.headers['x-device-label'] || 'Web Console'),
        action: 'UNLOCK_RISK_LOCK',
        resourceType: 'RISK_PROFILE',
        resourceId: String(accountId),
      });

      broadcastToUser(userId, 'risk:updated', updated);
      res.json({riskProfile: updated});
    } catch (error) {
      console.error('Unlock risk error:', error);
      res.status(500).json({error: 'No se pudo desbloquear la cuenta.'});
    }
  });

  app.post('/api/risk/simulate', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const {
        accountId,
        percentages = [0.25, 0.5, 1.0, 1.5, 2.0],
        startingCapital,
        dailyLossCapPct = 3.0,
      } = req.body ?? {};

      const tradeRows = accountId
        ? await db
            .select()
            .from(trades)
            .where(
              and(
                eq(trades.userId, userId),
                eq(trades.accountId, Number(accountId)),
                eq(trades.status, 'CLOSED'),
              ),
            )
        : await db
            .select()
            .from(trades)
            .where(and(eq(trades.userId, userId), eq(trades.status, 'CLOSED')));

      const accountsList = await db
        .select()
        .from(mt5Accounts)
        .where(eq(mt5Accounts.userId, userId));

      const defaultCapital = accountId
        ? accountsList.find((a) => a.id === Number(accountId))?.balance ?? 10000
        : accountsList.reduce((acc, a) => acc + a.balance, 0) || 10000;

      const cap = Number(startingCapital) > 0 ? Number(startingCapital) : defaultCapital;
      const cleanPcts = (Array.isArray(percentages) ? percentages : [0.5, 1, 2])
        .map((n) => Number(n))
        .filter((n) => Number.isFinite(n) && n > 0 && n <= 20);

      const scenarios = simulateRiskScenarios(
        tradeRows,
        cap,
        cleanPcts,
        Number(dailyLossCapPct) || 3.0,
      );

      res.json({
        isSimulated: true,
        tradesAnalyzed: tradeRows.length,
        startingCapital: cap,
        scenarios,
      });
    } catch (error) {
      console.error('Simulation error:', error);
      res.status(500).json({error: 'Error al ejecutar simulación de escenarios.'});
    }
  });

  // ---------------------------------------------------------------------------
  // EXECUTION MANAGER (PC <-> VPS)
  // ---------------------------------------------------------------------------
  app.post('/api/execution/:accountId/transfer', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const accountId = Number(req.params.accountId);
      const {targetEnv} = req.body ?? {};
      if (!['PC', 'VPS'].includes(targetEnv)) {
        return res.status(400).json({error: 'Entorno destino inválido (PC o VPS).'});
      }

      const [account] = await db
        .select()
        .from(mt5Accounts)
        .where(and(eq(mt5Accounts.id, accountId), eq(mt5Accounts.userId, userId)));
      if (!account) return res.status(404).json({error: 'Cuenta no encontrada.'});

      const lease = await transferExecutionEnv({
        userId,
        accountId,
        targetEnv,
        actorEmail: req.dbUser!.email,
        deviceLabel: String(req.headers['x-device-label'] || 'Web Console'),
      });

      broadcastToUser(userId, 'lease:changed', lease);
      res.json({executionLease: lease});
    } catch (error) {
      console.error('Transfer execution error:', error);
      res.status(500).json({error: 'Error al transferir entorno de ejecución.'});
    }
  });

  // ---------------------------------------------------------------------------
  // TRADES, JOURNAL & MT5 STATEMENT IMPORT
  // ---------------------------------------------------------------------------
  app.patch('/api/trades/:id/journal', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const tradeId = Number(req.params.id);
      const {
        strategyTag,
        sessionTag,
        journalNotes,
        journalTags,
        chartAttachmentUrl,
        timeframe,
        riskMoney,
        riskPct,
        emotionBefore,
        emotionAfter,
        confidenceLevel,
        focusLevel,
        stressLevel,
        impulsivityLevel,
        entryReason,
        exitReason,
        tradeRating,
        ruleFollowed,
      } = req.body ?? {};

      const safeAttachment =
        chartAttachmentUrl !== undefined ? sanitizeAttachmentUrl(chartAttachmentUrl) : undefined;

      const [updated] = await db
        .update(trades)
        .set({
          strategyTag: strategyTag !== undefined ? String(strategyTag).slice(0, 80) : undefined,
          sessionTag: sessionTag !== undefined ? String(sessionTag).slice(0, 60) : undefined,
          journalNotes: journalNotes !== undefined ? String(journalNotes).slice(0, 4000) : undefined,
          journalTags: journalTags !== undefined ? String(journalTags).slice(0, 240) : undefined,
          chartAttachmentUrl: safeAttachment,
          timeframe: timeframe !== undefined ? String(timeframe).slice(0, 20) : undefined,
          riskMoney:
            riskMoney !== undefined && riskMoney !== null && riskMoney !== ''
              ? Number(riskMoney)
              : riskMoney === null
                ? null
                : undefined,
          riskPct:
            riskPct !== undefined && riskPct !== null && riskPct !== ''
              ? Number(riskPct)
              : riskPct === null
                ? null
                : undefined,
          emotionBefore:
            emotionBefore !== undefined ? String(emotionBefore).slice(0, 40) : undefined,
          emotionAfter:
            emotionAfter !== undefined ? String(emotionAfter).slice(0, 40) : undefined,
          confidenceLevel:
            confidenceLevel !== undefined && confidenceLevel !== null
              ? Math.max(1, Math.min(10, Number(confidenceLevel)))
              : undefined,
          focusLevel:
            focusLevel !== undefined && focusLevel !== null
              ? Math.max(1, Math.min(10, Number(focusLevel)))
              : undefined,
          stressLevel:
            stressLevel !== undefined && stressLevel !== null
              ? Math.max(1, Math.min(10, Number(stressLevel)))
              : undefined,
          impulsivityLevel:
            impulsivityLevel !== undefined && impulsivityLevel !== null
              ? Math.max(1, Math.min(10, Number(impulsivityLevel)))
              : undefined,
          entryReason: entryReason !== undefined ? String(entryReason).slice(0, 300) : undefined,
          exitReason: exitReason !== undefined ? String(exitReason).slice(0, 300) : undefined,
          tradeRating: tradeRating !== undefined ? String(tradeRating).slice(0, 16) : undefined,
          ruleFollowed: ruleFollowed !== undefined ? Boolean(ruleFollowed) : undefined,
          updatedAt: new Date(),
        })
        .where(and(eq(trades.id, tradeId), eq(trades.userId, userId)))
        .returning();

      if (!updated) return res.status(404).json({error: 'Operación no encontrada.'});
      broadcastToUser(userId, 'trade:updated', updated);
      res.json({trade: updated});
    } catch (error) {
      console.error('Update journal error:', error);
      res.status(500).json({error: 'No se pudo actualizar el Trade Journal.'});
    }
  });

  app.post('/api/trades/import', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const {accountId, rows} = req.body ?? {};
      const accId = Number(accountId);
      const [account] = await db
        .select()
        .from(mt5Accounts)
        .where(and(eq(mt5Accounts.id, accId), eq(mt5Accounts.userId, userId)));
      if (!account) return res.status(404).json({error: 'Cuenta MT5 no encontrada.'});
      if (!Array.isArray(rows) || rows.length === 0) {
        return res.status(400).json({error: 'No hay filas de historial para importar.'});
      }

      let imported = 0;
      let skippedDuplicates = 0;

      for (const row of rows.slice(0, 500)) {
        const ticket = String(row.brokerTicket || row.ticket || '').trim();
        if (!ticket || !row.symbol || !row.direction) continue;

        const existing = await db
          .select()
          .from(trades)
          .where(and(eq(trades.accountId, accId), eq(trades.brokerTicket, ticket)));
        if (existing.length > 0) {
          skippedDuplicates += 1;
          continue;
        }

        const openedAt = row.openedAt ? new Date(row.openedAt) : new Date();
        const closedAt = row.closedAt ? new Date(row.closedAt) : new Date();
        const durationMinutes = Math.max(
          0,
          Math.round((closedAt.getTime() - openedAt.getTime()) / 60_000),
        );

        await db.insert(trades).values({
          userId,
          accountId: accId,
          originTradeUid: String(row.originTradeUid || `mt5_${accId}_${ticket}`),
          brokerTicket: ticket,
          symbol: String(row.symbol).trim().toUpperCase(),
          direction: String(row.direction).toUpperCase() === 'SELL' ? 'SELL' : 'BUY',
          volume: Number(row.volume) || 0.01,
          openPrice: Number(row.openPrice) || 0,
          closePrice: row.closePrice !== undefined ? Number(row.closePrice) : null,
          stopLoss: row.stopLoss ? Number(row.stopLoss) : null,
          takeProfit: row.takeProfit ? Number(row.takeProfit) : null,
          commission: Number(row.commission) || 0,
          swap: Number(row.swap) || 0,
          slippagePips: Number(row.slippagePips) || 0,
          profit: Number(row.profit) || 0,
          status: row.status === 'OPEN' ? 'OPEN' : 'CLOSED',
          copyStatus: row.copyStatus === 'COPIED' ? 'COPIED' : 'ORIGIN',
          strategyTag: String(row.strategyTag || ''),
          sessionTag: String(row.sessionTag || ''),
          timeframe: String(row.timeframe || ''),
          durationMinutes,
          openedAt,
          closedAt,
        });
        imported += 1;
      }

      await db.insert(auditLogs).values({
        userId,
        actorEmail: req.dbUser!.email,
        deviceLabel: String(req.headers['x-device-label'] || 'Web Console'),
        action: 'IMPORT_MT5_HISTORY',
        resourceType: 'TRADES',
        resourceId: String(accId),
        newState: JSON.stringify({imported, skippedDuplicates}),
      });

      res.status(201).json({imported, skippedDuplicates});
    } catch (error) {
      console.error('Import trades error:', error);
      res.status(500).json({error: 'Error al importar historial MT5.'});
    }
  });

  // ---------------------------------------------------------------------------
  // DETERMINISTIC ANALYTICS
  // ---------------------------------------------------------------------------
  app.get('/api/analytics', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const {accountId, symbol, direction, strategy, session, timeframe, from, to} = req.query;

      const allAccounts = await db
        .select()
        .from(mt5Accounts)
        .where(eq(mt5Accounts.userId, userId));

      let userTrades = await db
        .select()
        .from(trades)
        .where(eq(trades.userId, userId));

      if (accountId && accountId !== 'ALL') {
        userTrades = userTrades.filter((t) => t.accountId === Number(accountId));
      }
      if (symbol && symbol !== 'ALL') {
        userTrades = userTrades.filter((t) => t.symbol === String(symbol));
      }
      if (direction && direction !== 'ALL') {
        userTrades = userTrades.filter((t) => t.direction === String(direction));
      }
      if (strategy && strategy !== 'ALL') {
        userTrades = userTrades.filter((t) => t.strategyTag === String(strategy));
      }
      if (session && session !== 'ALL') {
        userTrades = userTrades.filter((t) => t.sessionTag === String(session));
      }
      if (timeframe && timeframe !== 'ALL') {
        userTrades = userTrades.filter((t) => t.timeframe === String(timeframe));
      }
      if (from) {
        const fromMs = new Date(String(from)).getTime();
        userTrades = userTrades.filter(
          (t) => new Date(t.closedAt ?? t.openedAt).getTime() >= fromMs,
        );
      }
      if (to) {
        const toMs = new Date(String(to)).getTime() + 86_400_000;
        userTrades = userTrades.filter(
          (t) => new Date(t.closedAt ?? t.openedAt).getTime() <= toMs,
        );
      }

      const startBalance =
        accountId && accountId !== 'ALL'
          ? allAccounts.find((a) => a.id === Number(accountId))?.balance ?? 0
          : allAccounts.reduce((acc, a) => acc + a.balance, 0);

      const closedNet = userTrades
        .filter((t) => t.status === 'CLOSED')
        .reduce((acc, t) => acc + t.profit + t.commission + t.swap, 0);

      const summary = computeDeterministicAnalytics(
        userTrades,
        Math.max(0, startBalance - closedNet),
      );

      res.json({analytics: summary});
    } catch (error) {
      console.error('Analytics error:', error);
      res.status(500).json({error: 'Error al calcular estadísticas.'});
    }
  });

  // ---------------------------------------------------------------------------
  // AI TRADING ANALYST & INTERACTIVE AI COACH (GEMINI SERVER-SIDE, READ-ONLY)
  // ---------------------------------------------------------------------------
  async function buildAiContext(
    userId: number,
    accountId: unknown,
    periodDays: number,
    language: 'es' | 'en',
  ) {
    const [accountsList, allTrades, events, strategiesList, emotionsList] = await Promise.all([
      db.select().from(mt5Accounts).where(eq(mt5Accounts.userId, userId)),
      db.select().from(trades).where(eq(trades.userId, userId)).orderBy(desc(trades.openedAt)),
      db.select().from(executionEvents).where(eq(executionEvents.userId, userId)),
      db.select().from(tradingStrategies).where(eq(tradingStrategies.userId, userId)),
      db
        .select()
        .from(emotionalLogs)
        .where(eq(emotionalLogs.userId, userId))
        .orderBy(desc(emotionalLogs.loggedAt))
        .limit(40),
    ]);

    const cutoff = Date.now() - Number(periodDays) * 86_400_000;
    let tradesList = allTrades.filter((t) => new Date(t.openedAt).getTime() >= cutoff);
    if (accountId && accountId !== 'ALL') {
      tradesList = tradesList.filter((t) => t.accountId === Number(accountId));
    }

    const riskBreaches = events.filter((e) => e.eventType === 'RISK_LOCK').length;
    const analytics = computeDeterministicAnalytics(tradesList, 0);

    return {
      tradesCount: tradesList.length,
      context: {
        periodLabel:
          language === 'en' ? `Last ${periodDays} days` : `Últimos ${periodDays} días`,
        language,
        accounts: accountsList.map((a) => ({
          id: a.id,
          customName: a.customName,
          broker: a.broker,
          accountType: a.accountType,
          balance: a.balance,
          equity: a.equity,
          dailyPnl: a.dailyPnl,
          currentDrawdownPct: a.currentDrawdownPct,
        })),
        analytics,
        strategies: strategiesList.map((s) => ({
          name: s.name,
          targetRiskReward: s.targetRiskReward,
          preferredSymbols: s.preferredSymbols,
          preferredTimeframes: s.preferredTimeframes,
        })),
        emotionalLogs: emotionsList.slice(0, 20).map((em) => ({
          emotionBefore: em.emotionBefore,
          emotionAfter: em.emotionAfter,
          confidenceLevel: em.confidenceLevel,
          focusLevel: em.focusLevel,
          stressLevel: em.stressLevel,
          impulsivityLevel: em.impulsivityLevel,
          entryReason: em.entryReason,
          loggedAt: new Date(em.loggedAt).toISOString(),
        })),
        riskEventsCount: riskBreaches,
        sampleTrades: tradesList.slice(0, 75).map((t) => ({
          originTradeUid: t.originTradeUid,
          brokerTicket: t.brokerTicket,
          accountId: t.accountId,
          symbol: t.symbol,
          direction: t.direction,
          volume: t.volume,
          profit: t.profit,
          copyStatus: t.copyStatus,
          strategyTag: t.strategyTag,
          timeframe: t.timeframe,
          riskMoney: t.riskMoney,
          riskPct: t.riskPct,
          durationMinutes: t.durationMinutes,
          emotionBefore: t.emotionBefore,
          emotionAfter: t.emotionAfter,
          ruleFollowed: t.ruleFollowed,
          openedAt: new Date(t.openedAt).toISOString(),
          closedAt: t.closedAt ? new Date(t.closedAt).toISOString() : null,
        })),
      },
    };
  }

  app.post('/api/ai/analyze', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const {
        mode = 'DAILY_REVIEW',
        question,
        accountId = 'ALL',
        periodDays = 30,
        language = 'es',
      } = req.body ?? {};

      const lang: 'es' | 'en' = language === 'en' ? 'en' : 'es';
      const {tradesCount, context} = await buildAiContext(
        userId,
        accountId,
        Number(periodDays) || 30,
        lang,
      );

      const report = await runAiTradingAnalysis({
        mode: mode as AnalysisMode,
        question: question ? String(question) : undefined,
        context,
      });

      res.json({
        report,
        periodLabel: context.periodLabel,
        tradesEvaluated: tradesCount,
        generatedAt: new Date().toISOString(),
      });
    } catch (error) {
      console.error('AI Analyst error:', error);
      res.status(500).json({
        error:
          error instanceof Error
            ? `Error en AI Trading Analyst: ${error.message}`
            : 'Error al consultar el modelo Gemini.',
      });
    }
  });

  app.post('/api/ai/coach', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const {
        message,
        horizon = 'WEEKLY',
        history = [],
        accountId = 'ALL',
        periodDays = 30,
        language = 'es',
      } = req.body ?? {};

      if (!message || !String(message).trim()) {
        return res.status(400).json({error: 'El mensaje para AI Coach es obligatorio.'});
      }

      const lang: 'es' | 'en' = language === 'en' ? 'en' : 'es';
      const safeHorizon: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'SESSION' =
        horizon === 'DAILY' || horizon === 'MONTHLY' || horizon === 'SESSION'
          ? horizon
          : 'WEEKLY';

      const {tradesCount, context} = await buildAiContext(
        userId,
        accountId,
        Number(periodDays) || 30,
        lang,
      );

      const cleanHistory = Array.isArray(history)
        ? history
            .filter(
              (h) =>
                h &&
                (h.role === 'user' || h.role === 'coach') &&
                typeof h.text === 'string',
            )
            .slice(-10)
            .map((h) => ({role: h.role as 'user' | 'coach', text: h.text.slice(0, 2000)}))
        : [];

      const reply = await runAiCoachChat({
        message: String(message).trim().slice(0, 2000),
        horizon: safeHorizon,
        history: cleanHistory,
        context,
      });

      res.json({
        reply,
        tradesEvaluated: tradesCount,
        generatedAt: new Date().toISOString(),
      });
    } catch (error) {
      console.error('AI Coach error:', error);
      res.status(500).json({
        error:
          error instanceof Error
            ? `Error en AI Coach: ${error.message}`
            : 'Error al consultar AI Coach.',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // STRATEGY ANALYZER CRUD & ASSIGNMENT
  // ---------------------------------------------------------------------------
  app.post('/api/strategies', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const {
        name,
        description = '',
        rules = '',
        preferredTimeframes = '',
        preferredSymbols = '',
        targetRiskReward = 2.0,
      } = req.body ?? {};

      const cleanName = String(name || '').trim().slice(0, 80);
      if (!cleanName) {
        return res.status(400).json({error: 'El nombre de la estrategia es obligatorio.'});
      }

      const [strategy] = await db
        .insert(tradingStrategies)
        .values({
          userId,
          name: cleanName,
          description: String(description).slice(0, 600),
          rules: String(rules).slice(0, 2000),
          preferredTimeframes: String(preferredTimeframes).slice(0, 120),
          preferredSymbols: String(preferredSymbols).slice(0, 200),
          targetRiskReward: Math.max(0.1, Number(targetRiskReward) || 2.0),
        })
        .returning();

      await db.insert(auditLogs).values({
        userId,
        actorEmail: req.dbUser!.email,
        deviceLabel: String(req.headers['x-device-label'] || 'Web Console'),
        action: 'CREATE_STRATEGY',
        resourceType: 'STRATEGY',
        resourceId: String(strategy.id),
        newState: JSON.stringify({name: strategy.name}),
      });

      res.status(201).json({strategy});
    } catch (error) {
      console.error('Create strategy error:', error);
      res.status(500).json({error: 'No se pudo crear la estrategia.'});
    }
  });

  app.put('/api/strategies/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const id = Number(req.params.id);
      const {
        name,
        description,
        rules,
        preferredTimeframes,
        preferredSymbols,
        targetRiskReward,
        isActive,
      } = req.body ?? {};

      const [updated] = await db
        .update(tradingStrategies)
        .set({
          name: name !== undefined ? String(name).trim().slice(0, 80) : undefined,
          description: description !== undefined ? String(description).slice(0, 600) : undefined,
          rules: rules !== undefined ? String(rules).slice(0, 2000) : undefined,
          preferredTimeframes:
            preferredTimeframes !== undefined ? String(preferredTimeframes).slice(0, 120) : undefined,
          preferredSymbols:
            preferredSymbols !== undefined ? String(preferredSymbols).slice(0, 200) : undefined,
          targetRiskReward:
            targetRiskReward !== undefined ? Math.max(0.1, Number(targetRiskReward) || 2.0) : undefined,
          isActive: isActive !== undefined ? Boolean(isActive) : undefined,
          updatedAt: new Date(),
        })
        .where(and(eq(tradingStrategies.id, id), eq(tradingStrategies.userId, userId)))
        .returning();

      if (!updated) return res.status(404).json({error: 'Estrategia no encontrada.'});
      res.json({strategy: updated});
    } catch (error) {
      console.error('Update strategy error:', error);
      res.status(500).json({error: 'No se pudo actualizar la estrategia.'});
    }
  });

  app.delete('/api/strategies/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const id = Number(req.params.id);
      await db
        .delete(tradingStrategies)
        .where(and(eq(tradingStrategies.id, id), eq(tradingStrategies.userId, userId)));
      res.json({ok: true});
    } catch (error) {
      console.error('Delete strategy error:', error);
      res.status(500).json({error: 'No se pudo eliminar la estrategia.'});
    }
  });

  app.post('/api/strategies/assign-trades', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const {strategyName, tradeIds, timeframe} = req.body ?? {};
      const cleanStrategy = String(strategyName || '').trim().slice(0, 80);
      if (!cleanStrategy || !Array.isArray(tradeIds) || tradeIds.length === 0) {
        return res.status(400).json({error: 'Estrategia y operaciones son obligatorias.'});
      }

      const ids = tradeIds.map(Number).filter((n) => Number.isFinite(n) && n > 0);
      if (ids.length === 0) return res.status(400).json({error: 'IDs inválidos.'});

      const updated = await db
        .update(trades)
        .set({
          strategyTag: cleanStrategy,
          timeframe: timeframe ? String(timeframe).slice(0, 20) : undefined,
          updatedAt: new Date(),
        })
        .where(and(eq(trades.userId, userId), inArray(trades.id, ids)))
        .returning();

      res.json({updatedCount: updated.length});
    } catch (error) {
      console.error('Assign strategy error:', error);
      res.status(500).json({error: 'No se pudieron asignar las operaciones.'});
    }
  });

  // ---------------------------------------------------------------------------
  // EMOTIONAL JOURNAL CRUD
  // ---------------------------------------------------------------------------
  app.post('/api/emotions', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const {
        accountId,
        tradeId,
        emotionBefore = 'CALM',
        emotionAfter = 'NEUTRAL',
        confidenceLevel = 7,
        focusLevel = 7,
        stressLevel = 3,
        impulsivityLevel = 2,
        entryReason = '',
        exitReason = '',
        notes = '',
        loggedAt,
      } = req.body ?? {};

      const cleanAccountId = accountId ? Number(accountId) : null;
      const cleanTradeId = tradeId ? Number(tradeId) : null;

      if (cleanAccountId) {
        const [acc] = await db
          .select()
          .from(mt5Accounts)
          .where(and(eq(mt5Accounts.id, cleanAccountId), eq(mt5Accounts.userId, userId)));
        if (!acc) return res.status(404).json({error: 'Cuenta no encontrada.'});
      }

      if (cleanTradeId) {
        const [tr] = await db
          .select()
          .from(trades)
          .where(and(eq(trades.id, cleanTradeId), eq(trades.userId, userId)));
        if (!tr) return res.status(404).json({error: 'Operación no encontrada.'});

        await db
          .update(trades)
          .set({
            emotionBefore: String(emotionBefore).slice(0, 40),
            emotionAfter: String(emotionAfter).slice(0, 40),
            confidenceLevel: Math.max(1, Math.min(10, Number(confidenceLevel) || 7)),
            focusLevel: Math.max(1, Math.min(10, Number(focusLevel) || 7)),
            stressLevel: Math.max(1, Math.min(10, Number(stressLevel) || 3)),
            impulsivityLevel: Math.max(1, Math.min(10, Number(impulsivityLevel) || 2)),
            entryReason: String(entryReason).slice(0, 300),
            exitReason: String(exitReason).slice(0, 300),
            updatedAt: new Date(),
          })
          .where(and(eq(trades.id, cleanTradeId), eq(trades.userId, userId)));
      }

      const [log] = await db
        .insert(emotionalLogs)
        .values({
          userId,
          accountId: cleanAccountId,
          tradeId: cleanTradeId,
          emotionBefore: String(emotionBefore).slice(0, 40),
          emotionAfter: String(emotionAfter).slice(0, 40),
          confidenceLevel: Math.max(1, Math.min(10, Number(confidenceLevel) || 7)),
          focusLevel: Math.max(1, Math.min(10, Number(focusLevel) || 7)),
          stressLevel: Math.max(1, Math.min(10, Number(stressLevel) || 3)),
          impulsivityLevel: Math.max(1, Math.min(10, Number(impulsivityLevel) || 2)),
          entryReason: String(entryReason).slice(0, 300),
          exitReason: String(exitReason).slice(0, 300),
          notes: String(notes).slice(0, 1000),
          loggedAt: loggedAt ? new Date(loggedAt) : new Date(),
        })
        .returning();

      res.status(201).json({log});
    } catch (error) {
      console.error('Create emotion log error:', error);
      res.status(500).json({error: 'No se pudo guardar el registro emocional.'});
    }
  });

  app.delete('/api/emotions/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const id = Number(req.params.id);
      await db
        .delete(emotionalLogs)
        .where(and(eq(emotionalLogs.id, id), eq(emotionalLogs.userId, userId)));
      res.json({ok: true});
    } catch (error) {
      console.error('Delete emotion log error:', error);
      res.status(500).json({error: 'No se pudo eliminar el registro emocional.'});
    }
  });

  // ---------------------------------------------------------------------------
  // DYNAMIC DASHBOARD PREFERENCES
  // ---------------------------------------------------------------------------
  app.put('/api/preferences/dashboard', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const {
        widgetOrder = DEFAULT_WIDGET_ORDER,
        hiddenWidgets = [],
        hiddenKpis = [],
        viewPreset = 'OVERVIEW',
        widgetSizes = {},
        selectedAccountIds = [],
      } = req.body ?? {};

      const cleanOrder = Array.isArray(widgetOrder) ? widgetOrder.map(String) : DEFAULT_WIDGET_ORDER;
      const cleanHiddenWidgets = Array.isArray(hiddenWidgets) ? hiddenWidgets.map(String) : [];
      const cleanHiddenKpis = Array.isArray(hiddenKpis) ? hiddenKpis.map(String) : [];
      const cleanPreset =
        viewPreset === 'EXECUTION' || viewPreset === 'PERFORMANCE' ? viewPreset : 'OVERVIEW';
      const cleanSizes: Record<string, 'compact' | 'standard' | 'wide'> = {};
      if (widgetSizes && typeof widgetSizes === 'object' && !Array.isArray(widgetSizes)) {
        for (const [k, v] of Object.entries(widgetSizes as Record<string, unknown>)) {
          if (v === 'compact' || v === 'standard' || v === 'wide') {
            cleanSizes[k] = v;
          }
        }
      }
      const cleanSelectedIds = Array.isArray(selectedAccountIds)
        ? selectedAccountIds.map((id) => Number(id)).filter((id) => Number.isFinite(id))
        : [];

      const layoutPayload = JSON.stringify({
        widgetOrder: cleanOrder,
        hiddenKpis: cleanHiddenKpis,
        viewPreset: cleanPreset,
        widgetSizes: cleanSizes,
        selectedAccountIds: cleanSelectedIds,
      });
      const hiddenPayload = JSON.stringify(cleanHiddenWidgets);

      const existing = await db
        .select()
        .from(userPreferences)
        .where(eq(userPreferences.userId, userId));

      if (existing.length > 0) {
        await db
          .update(userPreferences)
          .set({
            dashboardLayoutJson: layoutPayload,
            hiddenWidgetsJson: hiddenPayload,
            updatedAt: new Date(),
          })
          .where(eq(userPreferences.userId, userId));
      } else {
        await db.insert(userPreferences).values({
          userId,
          dashboardLayoutJson: layoutPayload,
          hiddenWidgetsJson: hiddenPayload,
        });
      }

      res.json({
        dashboardPreferences: {
          widgetOrder: cleanOrder,
          hiddenWidgets: cleanHiddenWidgets,
          hiddenKpis: cleanHiddenKpis,
          viewPreset: cleanPreset,
          widgetSizes: cleanSizes,
          selectedAccountIds: cleanSelectedIds,
        },
      });
    } catch (error) {
      console.error('Save dashboard prefs error:', error);
      res.status(500).json({error: 'No se pudo guardar la personalización del dashboard.'});
    }
  });

  // ---------------------------------------------------------------------------
  // AUTOMATED REPORTS (DAILY, WEEKLY, MONTHLY, ANNUAL · ACCOUNT OR CONSOLIDATED)
  // ---------------------------------------------------------------------------
  app.get('/api/reports/generate', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const period = String(req.query.period || 'MONTHLY').toUpperCase();
      const accountId = String(req.query.accountId || 'ALL');
      const refDateStr = String(req.query.date || new Date().toISOString().slice(0, 10));
      const refDate = new Date(`${refDateStr}T23:59:59.999Z`);
      const refMs = Number.isNaN(refDate.getTime()) ? Date.now() : refDate.getTime();

      const d = new Date(refMs);
      let fromMs = 0;
      let toMs = refMs;
      let periodLabel = refDateStr;

      if (period === 'DAILY') {
        const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0));
        fromMs = start.getTime();
        toMs = fromMs + 86_400_000 - 1;
        periodLabel = start.toISOString().slice(0, 10);
      } else if (period === 'WEEKLY') {
        const day = d.getUTCDay();
        const diffToMon = (day + 6) % 7;
        const start = new Date(
          Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diffToMon, 0, 0, 0),
        );
        fromMs = start.getTime();
        toMs = fromMs + 7 * 86_400_000 - 1;
        periodLabel = `${start.toISOString().slice(0, 10)} → ${new Date(toMs).toISOString().slice(0, 10)}`;
      } else if (period === 'ANNUAL') {
        const start = new Date(Date.UTC(d.getUTCFullYear(), 0, 1, 0, 0, 0));
        const end = new Date(Date.UTC(d.getUTCFullYear(), 11, 31, 23, 59, 59, 999));
        fromMs = start.getTime();
        toMs = end.getTime();
        periodLabel = String(d.getUTCFullYear());
      } else {
        const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1, 0, 0, 0));
        const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0, 23, 59, 59, 999));
        fromMs = start.getTime();
        toMs = end.getTime();
        periodLabel = start.toISOString().slice(0, 7);
      }

      const [accountsList, allTrades] = await Promise.all([
        db.select().from(mt5Accounts).where(eq(mt5Accounts.userId, userId)),
        db
          .select()
          .from(trades)
          .where(eq(trades.userId, userId))
          .orderBy(desc(trades.closedAt)),
      ]);

      const filteredTrades = allTrades.filter((t) => {
        if (accountId !== 'ALL' && t.accountId !== Number(accountId)) return false;
        const ts = new Date(t.closedAt ?? t.openedAt).getTime();
        return ts >= fromMs && ts <= toMs;
      });

      const targetAccounts =
        accountId === 'ALL'
          ? accountsList
          : accountsList.filter((a) => a.id === Number(accountId));
      const baseBal = targetAccounts.reduce((acc, a) => acc + a.balance, 0);
      const closedNet = filteredTrades
        .filter((t) => t.status === 'CLOSED')
        .reduce((acc, t) => acc + t.profit + t.commission + t.swap, 0);

      const analytics = computeDeterministicAnalytics(
        filteredTrades,
        Math.max(0, baseBal - closedNet),
      );

      res.json({
        report: {
          period,
          periodLabel,
          scopeLabel:
            accountId === 'ALL'
              ? 'Consolidado (Todas las cuentas)'
              : targetAccounts[0]?.customName || `Cuenta #${accountId}`,
          generatedAt: new Date().toISOString(),
          analytics,
          trades: filteredTrades.map((tr) => ({
            ...tr,
            accountName:
              accountsList.find((a) => a.id === tr.accountId)?.customName || `#${tr.accountId}`,
          })),
        },
      });
    } catch (error) {
      console.error('Generate report error:', error);
      res.status(500).json({error: 'No se pudo generar el reporte.'});
    }
  });

  // ---------------------------------------------------------------------------
  // DATA BACKUPS (SNAPSHOTS & EXPORT)
  // ---------------------------------------------------------------------------
  app.post('/api/backups/create', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const label =
        String(req.body?.label || '').trim().slice(0, 80) ||
        `Snapshot ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`;

      const [
        accountsList,
        riskList,
        routesList,
        tradesList,
        strategiesList,
        emotionsList,
      ] = await Promise.all([
        db.select().from(mt5Accounts).where(eq(mt5Accounts.userId, userId)),
        db.select().from(riskProfiles).where(eq(riskProfiles.userId, userId)),
        db.select().from(copierRoutes).where(eq(copierRoutes.userId, userId)),
        db.select().from(trades).where(eq(trades.userId, userId)),
        db.select().from(tradingStrategies).where(eq(tradingStrategies.userId, userId)),
        db.select().from(emotionalLogs).where(eq(emotionalLogs.userId, userId)),
      ]);

      const summary = {
        accounts: accountsList.length,
        trades: tradesList.length,
        strategies: strategiesList.length,
        emotionalLogs: emotionsList.length,
        routes: routesList.length,
      };

      const payload = {
        exportedAt: new Date().toISOString(),
        userEmail: req.dbUser!.email,
        accounts: accountsList.map(sanitizeAccount),
        riskProfiles: riskList,
        copierRoutes: routesList,
        strategies: strategiesList,
        emotionalLogs: emotionsList,
        trades: tradesList,
      };

      const [backup] = await db
        .insert(dataBackups)
        .values({
          userId,
          label,
          summaryJson: JSON.stringify(summary),
          payloadJson: JSON.stringify(payload),
        })
        .returning({
          id: dataBackups.id,
          label: dataBackups.label,
          summaryJson: dataBackups.summaryJson,
          createdAt: dataBackups.createdAt,
        });

      await db.insert(auditLogs).values({
        userId,
        actorEmail: req.dbUser!.email,
        deviceLabel: String(req.headers['x-device-label'] || 'Web Console'),
        action: 'CREATE_DATA_BACKUP',
        resourceType: 'DATA_BACKUP',
        resourceId: String(backup.id),
        newState: JSON.stringify(summary),
      });

      res.status(201).json({backup});
    } catch (error) {
      console.error('Create backup error:', error);
      res.status(500).json({error: 'No se pudo crear la copia de seguridad.'});
    }
  });

  app.get('/api/backups/:id/download', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const id = Number(req.params.id);
      const [backup] = await db
        .select()
        .from(dataBackups)
        .where(and(eq(dataBackups.id, id), eq(dataBackups.userId, userId)));
      if (!backup) return res.status(404).json({error: 'Copia de seguridad no encontrada.'});
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename="tcc-backup-${id}.json"`);
      res.send(backup.payloadJson);
    } catch (error) {
      console.error('Download backup error:', error);
      res.status(500).json({error: 'No se pudo descargar la copia de seguridad.'});
    }
  });

  app.delete('/api/backups/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const id = Number(req.params.id);
      await db
        .delete(dataBackups)
        .where(and(eq(dataBackups.id, id), eq(dataBackups.userId, userId)));
      res.json({ok: true});
    } catch (error) {
      console.error('Delete backup error:', error);
      res.status(500).json({error: 'No se pudo eliminar la copia de seguridad.'});
    }
  });

  // ---------------------------------------------------------------------------
  // NOTIFICATIONS, SECURITY & DEVICES
  // ---------------------------------------------------------------------------
  app.post('/api/notifications/read', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const {ids} = req.body ?? {};
      if (Array.isArray(ids) && ids.length > 0) {
        await db
          .update(notifications)
          .set({isRead: true})
          .where(and(eq(notifications.userId, userId), inArray(notifications.id, ids.map(Number))));
      } else {
        await db
          .update(notifications)
          .set({isRead: true})
          .where(eq(notifications.userId, userId));
      }
      res.json({ok: true});
    } catch (error) {
      console.error('Mark notifications error:', error);
      res.status(500).json({error: 'Error al marcar notificaciones.'});
    }
  });

  app.put('/api/notifications/preferences', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const {id, inAppEnabled, pushEnabled, emailEnabled} = req.body ?? {};
      const [updated] = await db
        .update(notificationPreferences)
        .set({
          inAppEnabled: Boolean(inAppEnabled),
          pushEnabled: Boolean(pushEnabled),
          emailEnabled: Boolean(emailEnabled),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(notificationPreferences.id, Number(id)),
            eq(notificationPreferences.userId, userId),
          ),
        )
        .returning();
      res.json({preference: updated});
    } catch (error) {
      console.error('Notification pref error:', error);
      res.status(500).json({error: 'Error al guardar preferencia.'});
    }
  });

  app.post('/api/devices/register', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const {deviceName, platform = 'WEB_PWA'} = req.body ?? {};
      const cleanName = String(deviceName || 'Navegador Web').slice(0, 80);

      const existing = await db
        .select()
        .from(authorizedDevices)
        .where(and(eq(authorizedDevices.userId, userId), eq(authorizedDevices.deviceName, cleanName)));

      if (existing.length > 0) {
        const [updated] = await db
          .update(authorizedDevices)
          .set({lastSeenAt: new Date()})
          .where(eq(authorizedDevices.id, existing[0].id))
          .returning();
        return res.json({device: updated});
      }

      const [device] = await db
        .insert(authorizedDevices)
        .values({
          userId,
          deviceName: cleanName,
          platform: String(platform),
        })
        .returning();

      res.status(201).json({device});
    } catch (error) {
      console.error('Device register error:', error);
      res.status(500).json({error: 'Error al registrar dispositivo.'});
    }
  });

  app.post('/api/devices/:id/revoke', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const id = Number(req.params.id);
      const [updated] = await db
        .update(authorizedDevices)
        .set({isRevoked: true, canMutateRisk: false, canEmergencyStop: false})
        .where(and(eq(authorizedDevices.id, id), eq(authorizedDevices.userId, userId)))
        .returning();

      await db.insert(auditLogs).values({
        userId,
        actorEmail: req.dbUser!.email,
        deviceLabel: String(req.headers['x-device-label'] || 'Web Console'),
        action: 'REVOKE_DEVICE',
        resourceType: 'AUTHORIZED_DEVICE',
        resourceId: String(id),
      });

      res.json({device: updated});
    } catch (error) {
      console.error('Device revoke error:', error);
      res.status(500).json({error: 'Error al revocar dispositivo.'});
    }
  });

  // ---------------------------------------------------------------------------
  // COMPANION SOURCE DOWNLOADS (MQL5 EA, PySide6 Desktop, VPS Docker)
  // ---------------------------------------------------------------------------
  app.get('/api/companion/:file', requireAuth, (req, res) => {
    const fileKey = String(req.params.file || '');
    const relPath = COMPANION_ALLOWLIST[fileKey];
    if (!relPath) {
      return res.status(404).json({error: 'Archivo companion no encontrado.'});
    }
    const baseDir = path.resolve(process.cwd(), 'companion');
    const resolved = path.resolve(process.cwd(), relPath);
    if (!resolved.startsWith(baseDir + path.sep) || !fs.existsSync(resolved)) {
      return res.status(404).json({error: 'Archivo no disponible.'});
    }
    res.type('text/plain').send(fs.readFileSync(resolved, 'utf8'));
  });

  // ---------------------------------------------------------------------------
  // MQL5 / PC / VPS REAL AGENT BRIDGE API
  // ---------------------------------------------------------------------------
  app.post('/api/agent/heartbeat', requireAgentAuth, async (req: AgentRequest, res) => {
    try {
      const account = req.agentAccount!;
      const {
        balance,
        equity,
        marginUsed = 0,
        marginFree = 0,
        marginLevel = 0,
        floatingPnl = 0,
        dailyPnl = 0,
        openPositionsCount = 0,
        openPositions,
        latencyMs = 0,
        env = 'PC',
      } = req.body ?? {};

      const nextBalance = balance !== undefined ? Number(balance) : account.balance;
      const nextEquity = equity !== undefined ? Number(equity) : account.equity;
      const ddPct =
        nextBalance > 0 && nextEquity < nextBalance
          ? Number((((nextBalance - nextEquity) / nextBalance) * 100).toFixed(2))
          : 0;

      const masterRoutes = await db
        .select()
        .from(copierRoutes)
        .where(
          and(
            eq(copierRoutes.userId, account.userId),
            eq(copierRoutes.masterAccountId, account.id),
            eq(copierRoutes.isActive, true),
            eq(copierRoutes.isPaused, false),
          ),
        );
      const isActiveMaster = account.isActive && masterRoutes.length > 0;

      if (Array.isArray(openPositions)) {
        const liveTickets = new Set<string>();
        const liveUids = new Set<string>();

        const currentAccountOpenBefore = await db
          .select()
          .from(trades)
          .where(and(eq(trades.accountId, account.id), eq(trades.status, 'OPEN')));

        for (const pos of openPositions) {
          const ticket = String(pos.brokerTicket || pos.ticket || '').trim();
          if (!ticket) continue;
          const originUid = String(
            pos.originTradeUid || `mt5_${account.accountNumber}_${ticket}`,
          );
          liveTickets.add(ticket);
          liveUids.add(originUid);

          const posSl = pos.stopLoss && Number(pos.stopLoss) > 0 ? Number(pos.stopLoss) : null;
          const posTp = pos.takeProfit && Number(pos.takeProfit) > 0 ? Number(pos.takeProfit) : null;
          const posSymbol = String(pos.symbol || '').toUpperCase();
          const posDirection: 'BUY' | 'SELL' =
            String(pos.direction).toUpperCase() === 'SELL' ? 'SELL' : 'BUY';
          const posVolume = Number(pos.volume) || 0.01;
          const posOpenPrice = Number(pos.openPrice) || 0;
          const posProfit = Number(pos.profit) || 0;
          const posSwap = Number(pos.swap) || 0;
          const posComm = Number(pos.commission) || 0;
          const isCopied = Boolean(pos.isCopied);

          const existing = await db
            .select()
            .from(trades)
            .where(
              and(
                eq(trades.accountId, account.id),
                or(
                  eq(trades.brokerTicket, ticket),
                  eq(trades.originTradeUid, originUid),
                ),
              ),
            );

          if (existing.length > 0) {
            const row = existing[0];
            if (!isCopied && isActiveMaster && row.copyStatus === 'ORIGIN') {
              if (posSl !== row.stopLoss) {
                await processMasterTradeEvent({
                  userId: account.userId,
                  sourceAccount: account,
                  eventType: 'MODIFY_SL',
                  originTradeUid: row.originTradeUid,
                  brokerTicket: ticket,
                  symbol: posSymbol || row.symbol,
                  direction: posDirection,
                  volume: posVolume,
                  openPrice: posOpenPrice || row.openPrice,
                  stopLoss: posSl,
                  takeProfit: posTp,
                  broadcast: broadcastToUser,
                });
              }
              if (posTp !== row.takeProfit) {
                await processMasterTradeEvent({
                  userId: account.userId,
                  sourceAccount: account,
                  eventType: 'MODIFY_TP',
                  originTradeUid: row.originTradeUid,
                  brokerTicket: ticket,
                  symbol: posSymbol || row.symbol,
                  direction: posDirection,
                  volume: posVolume,
                  openPrice: posOpenPrice || row.openPrice,
                  stopLoss: posSl,
                  takeProfit: posTp,
                  broadcast: broadcastToUser,
                });
              }
            }

            await db
              .update(trades)
              .set({
                brokerTicket: ticket,
                profit: posProfit,
                stopLoss: posSl,
                takeProfit: posTp,
                volume: posVolume,
                swap: posSwap,
                commission: posComm,
                status: 'OPEN',
                updatedAt: new Date(),
              })
              .where(eq(trades.id, row.id));
          } else {
            if (!isCopied && isActiveMaster) {
              await processMasterTradeEvent({
                userId: account.userId,
                sourceAccount: account,
                eventType: 'ORDER_OPEN',
                originTradeUid: originUid,
                brokerTicket: ticket,
                symbol: posSymbol,
                direction: posDirection,
                volume: posVolume,
                openPrice: posOpenPrice,
                stopLoss: posSl,
                takeProfit: posTp,
                profit: posProfit,
                commission: posComm,
                swap: posSwap,
                isCopiedOrigin: false,
                broadcast: broadcastToUser,
              });
            } else {
              await db.insert(trades).values({
                userId: account.userId,
                accountId: account.id,
                originTradeUid: originUid,
                brokerTicket: ticket,
                symbol: posSymbol,
                direction: posDirection,
                volume: posVolume,
                openPrice: posOpenPrice,
                stopLoss: posSl,
                takeProfit: posTp,
                profit: posProfit,
                swap: posSwap,
                commission: posComm,
                status: 'OPEN',
                copyStatus: isCopied ? 'COPIED' : 'ORIGIN',
              });
            }
          }
        }

        for (const openRow of currentAccountOpenBefore) {
          if (!liveTickets.has(openRow.brokerTicket) && !liveUids.has(openRow.originTradeUid)) {
            if (isActiveMaster && openRow.copyStatus === 'ORIGIN') {
              await processMasterTradeEvent({
                userId: account.userId,
                sourceAccount: account,
                eventType: 'ORDER_CLOSE',
                originTradeUid: openRow.originTradeUid,
                brokerTicket: openRow.brokerTicket,
                symbol: openRow.symbol,
                direction: openRow.direction === 'SELL' ? 'SELL' : 'BUY',
                volume: openRow.volume,
                openPrice: openRow.openPrice,
                profit: openRow.profit,
                commission: openRow.commission,
                swap: openRow.swap,
                broadcast: broadcastToUser,
              });
            } else {
              const closedNow = new Date();
              const durMin = Math.max(
                0,
                Math.round((closedNow.getTime() - new Date(openRow.openedAt).getTime()) / 60_000),
              );
              await db
                .update(trades)
                .set({
                  status: 'CLOSED',
                  closedAt: closedNow,
                  durationMinutes: durMin,
                  updatedAt: closedNow,
                })
                .where(eq(trades.id, openRow.id));
            }
          }
        }

        const updatedOpenTrades = await db
          .select()
          .from(trades)
          .where(and(eq(trades.accountId, account.id), eq(trades.status, 'OPEN')));

        broadcastToUser(account.userId, 'positions:live', {
          accountId: account.id,
          positions: updatedOpenTrades,
        });
      }

      const [updatedAccount] = await db
        .update(mt5Accounts)
        .set({
          balance: nextBalance,
          equity: nextEquity,
          marginUsed: Number(marginUsed),
          marginFree: Number(marginFree),
          marginLevel: Number(marginLevel),
          floatingPnl: Number(floatingPnl),
          dailyPnl: Number(dailyPnl),
          currentDrawdownPct: ddPct,
          openPositionsCount: Array.isArray(openPositions)
            ? openPositions.length
            : Number(openPositionsCount),
          connectionStatus: 'CONNECTED',
          lastHeartbeatAt: new Date(),
          latencyMs: Number(latencyMs),
          updatedAt: new Date(),
        })
        .where(eq(mt5Accounts.id, account.id))
        .returning();

      const lease = await ensureLeaseForAccount(
        account.userId,
        account.id,
        env === 'VPS' ? 'VPS' : 'PC',
      );

      await db
        .update(executionLeases)
        .set({
          pcStatus: env === 'PC' ? 'ONLINE' : lease.pcStatus,
          vpsStatus: env === 'VPS' ? 'ONLINE' : lease.vpsStatus,
          pcLatencyMs: env === 'PC' ? Number(latencyMs) : lease.pcLatencyMs,
          vpsLatencyMs: env === 'VPS' ? Number(latencyMs) : lease.vpsLatencyMs,
          lastSyncAt: new Date(),
          leaseExpiresAt: new Date(Date.now() + 90_000),
          updatedAt: new Date(),
        })
        .where(eq(executionLeases.id, lease.id));

      const pendingRows = account.isActive
        ? await db
            .select()
            .from(copierCommands)
            .where(
              and(
                eq(copierCommands.accountId, account.id),
                eq(copierCommands.status, 'PENDING'),
              ),
            )
        : [];

      const pendingInstructions = pendingRows.map((cmd) => ({
        id: cmd.tradeId,
        commandId: cmd.id,
        tradeId: cmd.tradeId,
        action: cmd.action,
        originTradeUid: cmd.originTradeUid,
        targetTicket: cmd.targetTicket,
        symbol: cmd.symbol,
        direction: cmd.direction,
        volume: cmd.volume,
        stopLoss: cmd.stopLoss ?? 0,
        takeProfit: cmd.takeProfit ?? 0,
      }));

      broadcastToUser(account.userId, 'account:updated', sanitizeAccount(updatedAccount));

      res.json({
        ok: true,
        activeEnv: lease.activeEnv,
        fencingToken: lease.fencingToken,
        authorizedToExecute: lease.activeEnv === env,
        pendingInstructions,
      });
    } catch (error) {
      console.error('Agent heartbeat error:', error);
      res.status(500).json({error: 'Heartbeat processing failed.'});
    }
  });

  app.post('/api/agent/event', requireAgentAuth, async (req: AgentRequest, res) => {
    try {
      const account = req.agentAccount!;
      const b = req.body ?? {};
      const result = await processMasterTradeEvent({
        userId: account.userId,
        sourceAccount: account,
        eventType: b.eventType,
        originTradeUid: String(b.originTradeUid || ''),
        brokerTicket: String(b.brokerTicket || ''),
        symbol: String(b.symbol || ''),
        direction: b.direction === 'SELL' ? 'SELL' : 'BUY',
        volume: Number(b.volume) || 0,
        openPrice: Number(b.openPrice) || 0,
        closePrice: b.closePrice !== undefined ? Number(b.closePrice) : null,
        stopLoss: b.stopLoss !== undefined ? Number(b.stopLoss) : null,
        takeProfit: b.takeProfit !== undefined ? Number(b.takeProfit) : null,
        profit: Number(b.profit) || 0,
        commission: Number(b.commission) || 0,
        swap: Number(b.swap) || 0,
        strategyTag: String(b.strategyTag || ''),
        isCopiedOrigin: Boolean(b.isCopiedOrigin),
        claimedEnv: b.env,
        fencingToken: b.fencingToken !== undefined ? Number(b.fencingToken) : undefined,
        broadcast: broadcastToUser,
      });
      res.json(result);
    } catch (error) {
      console.error('Agent event error:', error);
      res.status(500).json({error: 'Agent event processing failed.'});
    }
  });

  app.post('/api/agent/ack', requireAgentAuth, async (req: AgentRequest, res) => {
    try {
      const account = req.agentAccount!;
      const {
        commandId,
        tradeId,
        action = 'OPEN',
        brokerTicket,
        status,
        slippagePips = 0,
        errorMessage = '',
      } = req.body ?? {};

      const isFailed = status === 'FAILED';

      if (commandId) {
        await db
          .update(copierCommands)
          .set({
            status: isFailed ? 'FAILED' : 'ACKED',
            errorMessage: String(errorMessage),
            ackedAt: new Date(),
          })
          .where(
            and(
              eq(copierCommands.id, Number(commandId)),
              eq(copierCommands.accountId, account.id),
            ),
          );
      } else if (tradeId) {
        await db
          .update(copierCommands)
          .set({
            status: isFailed ? 'FAILED' : 'ACKED',
            errorMessage: String(errorMessage),
            ackedAt: new Date(),
          })
          .where(
            and(
              eq(copierCommands.tradeId, Number(tradeId)),
              eq(copierCommands.accountId, account.id),
              eq(copierCommands.status, 'PENDING'),
            ),
          );
      }

      const tradeUpdate: Partial<typeof trades.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (action === 'OPEN') {
        if (brokerTicket) tradeUpdate.brokerTicket = String(brokerTicket);
        tradeUpdate.status = isFailed ? 'CANCELLED' : 'OPEN';
        tradeUpdate.copyStatus = isFailed ? 'FAILED' : 'COPIED';
        tradeUpdate.slippagePips = Number(slippagePips) || 0;
      } else if (action === 'CLOSE') {
        tradeUpdate.status = 'CLOSED';
        tradeUpdate.closedAt = new Date();
      }

      let updatedTrade;
      if (tradeId) {
        const [row] = await db
          .update(trades)
          .set(tradeUpdate)
          .where(and(eq(trades.id, Number(tradeId)), eq(trades.accountId, account.id)))
          .returning();
        updatedTrade = row;
      }

      const [evt] = await db
        .insert(executionEvents)
        .values({
          userId: account.userId,
          traceId: `ack_${commandId || tradeId || Date.now()}`,
          eventType: `ORDER_${String(action).toUpperCase()}`,
          targetAccountId: account.id,
          originTradeUid: updatedTrade?.originTradeUid ?? '',
          status: isFailed ? 'FAILED' : 'ACCEPTED',
          errorMessage: String(errorMessage),
        })
        .returning();

      if (updatedTrade) broadcastToUser(account.userId, 'trade:updated', updatedTrade);
      broadcastToUser(account.userId, 'execution:event', evt);
      res.json({ok: true, trade: updatedTrade});
    } catch (error) {
      console.error('Agent ack error:', error);
      res.status(500).json({error: 'Ack failed.'});
    }
  });

  // ---------------------------------------------------------------------------
  // REMOTE VPS MANAGER ROUTER & HEARTBEAT WATCHDOG
  // ---------------------------------------------------------------------------
  app.use('/api/vps', createVpsRouter(broadcastToUser));
  const vpsWatchdogTimer = setInterval(() => {
    void runVpsHeartbeatWatchdog(broadcastToUser);
  }, 15_000);
  vpsWatchdogTimer.unref();

  // Vite Dev or Production Static Serving
  if (process.env.NODE_ENV !== 'production') {
    process.env.DISABLE_HMR = 'true';
    const vite = await createViteServerFn({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: {
          server,
          path: '/__vite_ws',
        },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Trade Command Center MT5 listening on port ${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
