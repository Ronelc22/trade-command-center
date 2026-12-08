import express from 'express';
import net from 'net';
import {and, desc, eq} from 'drizzle-orm';
import {db} from '../db/index.ts';
import {
  auditLogs,
  copyExecutionJobs,
  mt5Accounts,
  symbolMappings,
  trades,
  vpsAccountBindings,
  vpsControlCommands,
  vpsLogs,
  vpsNodes,
  vpsScheduleExceptions,
  vpsSchedules,
  vpsTelemetrySamples,
} from '../db/schema.ts';
import {encryptSecret, generateVpsAgentToken} from '../lib/cryptoVault.ts';
import {
  type AuthRequest,
  requireAuth,
  requireVpsAgentAuth,
  type VpsAgentRequest,
} from '../middleware/auth.ts';
import {evaluateSafeRetryEligibility} from '../services/vpsBidirectionalCopier.ts';
import {type BroadcastFn, emitVpsAlertAndLog, processVpsCopyEvent} from '../services/vpsCoordinator.ts';
import {evaluateVpsSchedule} from '../services/vpsScheduler.ts';

const MAX_MT5_ACCOUNTS_PER_VPS = 5;
const ALLOWED_CONTROL_COMMANDS = new Set([
  'SYNC_CONFIG',
  'START_COPIER',
  'PAUSE_NEW_COPIES',
  'RESUME_COPIER',
  'STOP_COPIER',
  'RESTART_COPIER',
  'RESTART_MT5_TERMINAL',
  'RECONCILE_POSITIONS',
  'RETRY_COPY_JOB',
]);

export function sanitizeVpsNode<
  T extends {encryptedCredentials?: string; agentTokenHash?: string},
>(node: T) {
  const {encryptedCredentials, agentTokenHash: _h, ...rest} = node;
  return {
    ...rest,
    hasStoredCredentials: Boolean(encryptedCredentials && encryptedCredentials.length > 0),
  };
}

function isBlockedTargetHost(host: string): boolean {
  const h = host.trim().toLowerCase();
  if (!h) return true;
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.startsWith('169.254.')) {
    return true;
  }
  return false;
}

function probeTcpReachability(host: string, port: number, timeoutMs = 2500): Promise<{reachable: boolean; latencyMs: number; error?: string}> {
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = new net.Socket();
    let settled = false;
    const finish = (reachable: boolean, error?: string) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({reachable, latencyMs: Date.now() - start, error});
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false, 'Timeout TCP al conectar'));
    socket.once('error', (err) => finish(false, err.message));
    socket.connect(port, host);
  });
}

export function createVpsRouter(broadcast: BroadcastFn) {
  const router = express.Router();

  // ---------------------------------------------------------------------------
  // USER CONSOLE ENDPOINTS (Authenticated Firebase Session)
  // ---------------------------------------------------------------------------
  router.get('/overview', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const [nodes, bindings, schedules, exceptions, jobs, samples, commands, logs] =
        await Promise.all([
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
            .from(copyExecutionJobs)
            .where(eq(copyExecutionJobs.userId, userId))
            .orderBy(desc(copyExecutionJobs.createdAt))
            .limit(200),
          db
            .select()
            .from(vpsTelemetrySamples)
            .where(eq(vpsTelemetrySamples.userId, userId))
            .orderBy(desc(vpsTelemetrySamples.recordedAt))
            .limit(120),
          db
            .select()
            .from(vpsControlCommands)
            .where(eq(vpsControlCommands.userId, userId))
            .orderBy(desc(vpsControlCommands.createdAt))
            .limit(60),
          db
            .select()
            .from(vpsLogs)
            .where(eq(vpsLogs.userId, userId))
            .orderBy(desc(vpsLogs.createdAt))
            .limit(150),
        ]);

      const scheduleEvaluations: Record<number, ReturnType<typeof evaluateVpsSchedule>> = {};
      for (const node of nodes) {
        scheduleEvaluations[node.id] = evaluateVpsSchedule({
          scheduleMode: node.scheduleMode === 'MANUAL' ? 'MANUAL' : 'AUTO',
          manualCopyState:
            node.manualCopyState === 'PAUSED_NEW' || node.manualCopyState === 'STOPPED'
              ? node.manualCopyState
              : 'ACTIVE',
          closeOnSessionEnd: node.closeOnSessionEnd,
          rules: schedules.filter((s) => s.vpsNodeId === node.id),
          exceptions: exceptions
            .filter((e) => e.vpsNodeId === node.id)
            .map((e) => ({
              ...e,
              exceptionType: e.exceptionType === 'CUSTOM_WINDOW' ? 'CUSTOM_WINDOW' : 'HOLIDAY_BLOCK',
            })),
        });
      }

      res.json({
        vpsNodes: nodes.map(sanitizeVpsNode),
        vpsAccountBindings: bindings,
        vpsSchedules: schedules,
        vpsScheduleExceptions: exceptions,
        copyExecutionJobs: jobs,
        vpsTelemetrySamples: samples.reverse(),
        vpsControlCommands: commands,
        vpsLogs: logs,
        scheduleEvaluations,
      });
    } catch (error) {
      console.error('VPS overview error:', error);
      res.status(500).json({error: 'No se pudo cargar la configuración del Remote VPS Manager.'});
    }
  });

  router.post('/nodes', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const {
        name,
        host,
        port = 3389,
        rdpMode = 'TUNNEL_TAILSCALE',
        rdpEndpoint = '',
        username = 'Administrator',
        password = '',
        autoReconnect = true,
        heartbeatIntervalSec = 2,
      } = req.body ?? {};

      const cleanName = String(name || '').trim().slice(0, 80);
      const cleanHost = String(host || '').trim().slice(0, 120);
      if (!cleanName || !cleanHost) {
        return res.status(400).json({error: 'Nombre e IP/hostname del VPS son obligatorios.'});
      }

      const tokenPair = generateVpsAgentToken();
      const encryptedCreds = password ? encryptSecret(String(password)) : '';
      const validRdpMode = ['TUNNEL_TAILSCALE', 'TUNNEL_WIREGUARD', 'TUNNEL_SSH', 'DIRECT_RESTRICTED'].includes(rdpMode)
        ? rdpMode
        : 'TUNNEL_TAILSCALE';

      const [created] = await db
        .insert(vpsNodes)
        .values({
          userId,
          name: cleanName,
          host: cleanHost,
          port: Math.max(1, Math.min(65535, Number(port) || 3389)),
          rdpMode: validRdpMode,
          rdpEndpoint: String(rdpEndpoint || '').trim().slice(0, 160),
          username: String(username || 'Administrator').trim().slice(0, 80),
          encryptedCredentials: encryptedCreds,
          agentTokenHash: tokenPair.hash,
          agentTokenPrefix: tokenPair.prefix,
          autoReconnect: Boolean(autoReconnect),
          maxMt5Accounts: MAX_MT5_ACCOUNTS_PER_VPS,
          heartbeatIntervalSec: Math.max(1, Math.min(30, Number(heartbeatIntervalSec) || 2)),
        })
        .returning();

      await db.insert(auditLogs).values({
        userId,
        actorEmail: req.dbUser!.email,
        deviceLabel: String(req.headers['x-device-label'] || 'Web Console'),
        action: 'CREATE_VPS_NODE',
        resourceType: 'VPS_NODE',
        resourceId: String(created.id),
        newState: JSON.stringify({name: created.name, host: created.host, rdpMode: created.rdpMode}),
      });

      const safe = sanitizeVpsNode(created);
      broadcast(userId, 'vps:node', safe);
      res.status(201).json({vpsNode: safe, agentToken: tokenPair.raw});
    } catch (error) {
      console.error('Create VPS node error:', error);
      res.status(500).json({error: 'No se pudo registrar el VPS.'});
    }
  });

  router.patch('/nodes/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const nodeId = Number(req.params.id);
      const [current] = await db
        .select()
        .from(vpsNodes)
        .where(and(eq(vpsNodes.id, nodeId), eq(vpsNodes.userId, userId)));
      if (!current) return res.status(404).json({error: 'VPS no encontrado.'});

      const b = req.body ?? {};
      const updates: Partial<typeof vpsNodes.$inferInsert> = {updatedAt: new Date()};
      if (b.name !== undefined) updates.name = String(b.name).trim().slice(0, 80);
      if (b.host !== undefined) updates.host = String(b.host).trim().slice(0, 120);
      if (b.port !== undefined) updates.port = Math.max(1, Math.min(65535, Number(b.port) || 3389));
      if (b.rdpMode && ['TUNNEL_TAILSCALE', 'TUNNEL_WIREGUARD', 'TUNNEL_SSH', 'DIRECT_RESTRICTED'].includes(b.rdpMode)) {
        updates.rdpMode = b.rdpMode;
      }
      if (b.rdpEndpoint !== undefined) updates.rdpEndpoint = String(b.rdpEndpoint).trim().slice(0, 160);
      if (b.username !== undefined) updates.username = String(b.username).trim().slice(0, 80);
      if (typeof b.password === 'string' && b.password.length > 0) {
        updates.encryptedCredentials = encryptSecret(b.password);
      }
      if (typeof b.autoReconnect === 'boolean') updates.autoReconnect = b.autoReconnect;
      if (typeof b.closeOnSessionEnd === 'boolean') updates.closeOnSessionEnd = b.closeOnSessionEnd;
      if (b.heartbeatIntervalSec !== undefined) {
        updates.heartbeatIntervalSec = Math.max(1, Math.min(30, Number(b.heartbeatIntervalSec) || 2));
      }

      let newRawToken: string | undefined;
      if (b.rotateToken === true) {
        const pair = generateVpsAgentToken();
        updates.agentTokenHash = pair.hash;
        updates.agentTokenPrefix = pair.prefix;
        newRawToken = pair.raw;
      }

      const [updated] = await db
        .update(vpsNodes)
        .set(updates)
        .where(eq(vpsNodes.id, nodeId))
        .returning();

      await db.insert(auditLogs).values({
        userId,
        actorEmail: req.dbUser!.email,
        deviceLabel: String(req.headers['x-device-label'] || 'Web Console'),
        action: b.rotateToken ? 'ROTATE_VPS_TOKEN' : 'UPDATE_VPS_NODE',
        resourceType: 'VPS_NODE',
        resourceId: String(nodeId),
      });

      const safe = sanitizeVpsNode(updated);
      broadcast(userId, 'vps:node', safe);
      res.json({vpsNode: safe, newAgentToken: newRawToken});
    } catch (error) {
      console.error('Update VPS node error:', error);
      res.status(500).json({error: 'No se pudo actualizar el VPS.'});
    }
  });

  router.delete('/nodes/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const nodeId = Number(req.params.id);
      const [current] = await db
        .select()
        .from(vpsNodes)
        .where(and(eq(vpsNodes.id, nodeId), eq(vpsNodes.userId, userId)));
      if (!current) return res.status(404).json({error: 'VPS no encontrado.'});

      await db.delete(vpsNodes).where(eq(vpsNodes.id, nodeId));
      await db.insert(auditLogs).values({
        userId,
        actorEmail: req.dbUser!.email,
        deviceLabel: String(req.headers['x-device-label'] || 'Web Console'),
        action: 'DELETE_VPS_NODE',
        resourceType: 'VPS_NODE',
        resourceId: String(nodeId),
      });

      res.json({ok: true});
    } catch (error) {
      console.error('Delete VPS node error:', error);
      res.status(500).json({error: 'No se pudo eliminar el VPS.'});
    }
  });

  router.post('/nodes/:id/test-connection', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const nodeId = Number(req.params.id);
      const [node] = await db
        .select()
        .from(vpsNodes)
        .where(and(eq(vpsNodes.id, nodeId), eq(vpsNodes.userId, userId)));
      if (!node) return res.status(404).json({error: 'VPS no encontrado.'});

      const targetHost = (node.rdpEndpoint || node.host).split(':')[0].trim();
      const targetPort = Number(node.port) || 3389;
      const heartbeatAgeSec = node.lastHeartbeatAt
        ? Math.round((Date.now() - new Date(node.lastHeartbeatAt).getTime()) / 1000)
        : null;
      const agentAlive = heartbeatAgeSec !== null && heartbeatAgeSec <= 30;

      if (isBlockedTargetHost(targetHost)) {
        return res.json({
          agentAlive,
          heartbeatAgeSec,
          tcpReachable: false,
          message:
            'Destino loopback o reservado bloqueado para sondeo TCP directo; utiliza la conexión saliente del Remote VPS Agent.',
        });
      }

      const probe = await probeTcpReachability(targetHost, targetPort, 2200);
      res.json({
        agentAlive,
        heartbeatAgeSec,
        tcpReachable: probe.reachable,
        tcpLatencyMs: probe.latencyMs,
        message: agentAlive
          ? `Remote VPS Agent activo (último pulso hace ${heartbeatAgeSec}s).`
          : probe.reachable
            ? `Puerto ${targetPort} accesible (${probe.latencyMs}ms), pero Remote VPS Agent aún no reporta telemetría.`
            : `Sin enlace activo del agente y puerto ${targetPort} no responde desde la nube (${probe.error ?? 'timeout'}). Instala y ejecuta vps_agent.py en el VPS.`,
      });
    } catch (error) {
      console.error('Test VPS connection error:', error);
      res.status(500).json({error: 'Error al probar conexión con el VPS.'});
    }
  });

  router.post('/nodes/:id/rdp-file', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const nodeId = Number(req.params.id);
      const [node] = await db
        .select()
        .from(vpsNodes)
        .where(and(eq(vpsNodes.id, nodeId), eq(vpsNodes.userId, userId)));
      if (!node) return res.status(404).json({error: 'VPS no encontrado.'});

      const fullAddress = node.rdpEndpoint?.trim() || `${node.host}:${node.port}`;
      const rdpContent = [
        `full address:s:${fullAddress}`,
        `username:s:${node.username || 'Administrator'}`,
        'prompt for credentials:i:1',
        'authentication level:i:2',
        'enablecredsspsupport:i:1',
        'redirectclipboard:i:1',
        'session bpp:i:32',
      ].join('\r\n');

      res.setHeader('Content-Type', 'application/x-rdp; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="tcc-vps-${node.name.replace(/[^a-zA-Z0-9_-]/g, '_')}.rdp"`,
      );
      res.send(rdpContent);
    } catch (error) {
      console.error('RDP export error:', error);
      res.status(500).json({error: 'No se pudo generar el acceso RDP.'});
    }
  });

  router.post('/nodes/:id/command', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const nodeId = Number(req.params.id);
      const {commandType, payload = {}} = req.body ?? {};
      const cmd = String(commandType || '').toUpperCase();
      if (!ALLOWED_CONTROL_COMMANDS.has(cmd)) {
        return res.status(400).json({error: `Comando remoto no permitido: ${cmd}`});
      }

      const [node] = await db
        .select()
        .from(vpsNodes)
        .where(and(eq(vpsNodes.id, nodeId), eq(vpsNodes.userId, userId)));
      if (!node) return res.status(404).json({error: 'VPS no encontrado.'});

      const [queued] = await db
        .insert(vpsControlCommands)
        .values({
          userId,
          vpsNodeId: nodeId,
          commandType: cmd,
          payloadJson: JSON.stringify(payload && typeof payload === 'object' ? payload : {}),
          status: 'PENDING',
        })
        .returning();

      const nodeUpdates: Partial<typeof vpsNodes.$inferInsert> = {updatedAt: new Date()};
      if (cmd === 'START_COPIER') {
        nodeUpdates.scheduleMode = 'MANUAL';
        nodeUpdates.manualCopyState = 'ACTIVE';
        nodeUpdates.copyEngineStatus = 'RUNNING';
      } else if (cmd === 'PAUSE_NEW_COPIES') {
        nodeUpdates.scheduleMode = 'MANUAL';
        nodeUpdates.manualCopyState = 'PAUSED_NEW';
        nodeUpdates.copyEngineStatus = 'PAUSED_NEW';
      } else if (cmd === 'RESUME_COPIER') {
        nodeUpdates.manualCopyState = 'ACTIVE';
        nodeUpdates.copyEngineStatus = 'RUNNING';
      } else if (cmd === 'STOP_COPIER') {
        nodeUpdates.scheduleMode = 'MANUAL';
        nodeUpdates.manualCopyState = 'STOPPED';
        nodeUpdates.copyEngineStatus = 'STOPPED';
      }

      const [updatedNode] = await db
        .update(vpsNodes)
        .set(nodeUpdates)
        .where(eq(vpsNodes.id, nodeId))
        .returning();

      if (cmd === 'STOP_COPIER') {
        await emitVpsAlertAndLog({
          userId,
          vpsNodeId: nodeId,
          category: 'COPY_ENGINE',
          severity: 'WARNING',
          eventCode: 'COPY_ENGINE_STOPPED',
          title: `Motor de copiado detenido en ${node.name}`,
          message: 'El motor de copy trading del VPS fue detenido manualmente desde Trade Command Center.',
          broadcast,
        });
      } else {
        await emitVpsAlertAndLog({
          userId,
          vpsNodeId: nodeId,
          category: 'SECURITY',
          severity: 'INFO',
          eventCode: cmd,
          title: cmd,
          message: `Comando ${cmd} enviado al Remote VPS Agent (${node.name}).`,
          createNotification: false,
          broadcast,
        });
      }

      await db.insert(auditLogs).values({
        userId,
        actorEmail: req.dbUser!.email,
        deviceLabel: String(req.headers['x-device-label'] || 'Web Console'),
        action: `VPS_CMD_${cmd}`,
        resourceType: 'VPS_NODE',
        resourceId: String(nodeId),
        newState: JSON.stringify(payload),
      });

      const safe = sanitizeVpsNode(updatedNode);
      broadcast(userId, 'vps:node', safe);
      res.status(201).json({command: queued, vpsNode: safe});
    } catch (error) {
      console.error('VPS command error:', error);
      res.status(500).json({error: 'No se pudo enviar el comando al VPS.'});
    }
  });

  // ---------------------------------------------------------------------------
  // VPS TRADING ACCOUNTS BINDING (Strict Max 5 MT5 Accounts per VPS)
  // ---------------------------------------------------------------------------
  router.post('/nodes/:id/accounts', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const nodeId = Number(req.params.id);
      const [node] = await db
        .select()
        .from(vpsNodes)
        .where(and(eq(vpsNodes.id, nodeId), eq(vpsNodes.userId, userId)));
      if (!node) return res.status(404).json({error: 'VPS no encontrado.'});

      const currentBindings = await db
        .select()
        .from(vpsAccountBindings)
        .where(eq(vpsAccountBindings.vpsNodeId, nodeId));

      if (currentBindings.length >= MAX_MT5_ACCOUNTS_PER_VPS) {
        return res.status(400).json({
          error: `Límite máximo de ${MAX_MT5_ACCOUNTS_PER_VPS} cuentas MT5 en este VPS alcanzado.`,
        });
      }

      const b = req.body ?? {};
      const accountId = Number(b.accountId);
      const [acc] = await db
        .select()
        .from(mt5Accounts)
        .where(and(eq(mt5Accounts.id, accountId), eq(mt5Accounts.userId, userId)));
      if (!acc) return res.status(404).json({error: 'Cuenta MT5 no encontrada.'});

      if (currentBindings.some((x) => x.accountId === accountId)) {
        return res.status(400).json({error: 'Esta cuenta ya está vinculada a este VPS.'});
      }

      const usedSlots = new Set(currentBindings.map((x) => x.terminalSlot));
      const freeSlot = [1, 2, 3, 4, 5].find((s) => !usedSlots.has(s)) ?? currentBindings.length + 1;

      const [binding] = await db
        .insert(vpsAccountBindings)
        .values({
          userId,
          vpsNodeId: nodeId,
          accountId,
          terminalSlot: freeSlot,
          terminalPath:
            String(b.terminalPath || '').trim() ||
            `C:\\MT5_Terminals\\Terminal${freeSlot}\\terminal64.exe`,
          vpsRole: ['MASTER', 'FOLLOWER', 'MASTER_FOLLOWER', 'DISABLED'].includes(b.vpsRole)
            ? b.vpsRole
            : 'FOLLOWER',
          lotMode: b.lotMode || 'RISK_PERCENT',
          lotValue: Number(b.lotValue) || 1.0,
          riskPercent: Number(b.riskPercent) || 1.0,
          maxDailyLossPct: Number(b.maxDailyLossPct) || 3.0,
          maxDrawdownPct: Number(b.maxDrawdownPct) || 10.0,
          maxLot: Number(b.maxLot) || 10.0,
          minLot: Number(b.minLot) || 0.01,
          maxExposurePct: Number(b.maxExposurePct) || 5.0,
          maxSimultaneousTrades: Math.max(1, Number(b.maxSimultaneousTrades) || 5),
          allowedTargetsJson: JSON.stringify(
            Array.isArray(b.allowedTargets) ? b.allowedTargets.map(Number) : [],
          ),
          symbolPrefix: String(b.symbolPrefix || ''),
          symbolSuffix: String(b.symbolSuffix || ''),
          syncStatus: b.vpsRole === 'DISABLED' ? 'DISABLED' : 'SYNCING',
        })
        .returning();

      await db
        .update(mt5Accounts)
        .set({executionEnv: 'VPS', updatedAt: new Date()})
        .where(eq(mt5Accounts.id, accountId));

      broadcast(userId, 'vps:binding', binding);
      res.status(201).json({binding});
    } catch (error) {
      console.error('Bind VPS account error:', error);
      res.status(500).json({error: 'No se pudo vincular la cuenta al VPS.'});
    }
  });

  router.patch('/accounts/:bindingId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const bindingId = Number(req.params.bindingId);
      const [current] = await db
        .select()
        .from(vpsAccountBindings)
        .where(and(eq(vpsAccountBindings.id, bindingId), eq(vpsAccountBindings.userId, userId)));
      if (!current) return res.status(404).json({error: 'Vinculación VPS no encontrada.'});

      const b = req.body ?? {};
      const updates: Partial<typeof vpsAccountBindings.$inferInsert> = {updatedAt: new Date()};
      if (b.terminalPath !== undefined) updates.terminalPath = String(b.terminalPath).trim();
      if (b.vpsRole && ['MASTER', 'FOLLOWER', 'MASTER_FOLLOWER', 'DISABLED'].includes(b.vpsRole)) {
        updates.vpsRole = b.vpsRole;
        if (b.vpsRole === 'DISABLED') updates.syncStatus = 'DISABLED';
      }
      if (b.lotMode !== undefined) updates.lotMode = String(b.lotMode);
      if (b.lotValue !== undefined) updates.lotValue = Number(b.lotValue) || 1.0;
      if (b.riskPercent !== undefined) updates.riskPercent = Number(b.riskPercent) || 1.0;
      if (b.maxDailyLossPct !== undefined) updates.maxDailyLossPct = Number(b.maxDailyLossPct) || 3.0;
      if (b.maxDrawdownPct !== undefined) updates.maxDrawdownPct = Number(b.maxDrawdownPct) || 10.0;
      if (b.maxLot !== undefined) updates.maxLot = Number(b.maxLot) || 10.0;
      if (b.minLot !== undefined) updates.minLot = Number(b.minLot) || 0.01;
      if (b.maxExposurePct !== undefined) updates.maxExposurePct = Number(b.maxExposurePct) || 5.0;
      if (b.maxSimultaneousTrades !== undefined) {
        updates.maxSimultaneousTrades = Math.max(1, Number(b.maxSimultaneousTrades) || 5);
      }
      if (Array.isArray(b.allowedTargets)) {
        updates.allowedTargetsJson = JSON.stringify(
          b.allowedTargets.map(Number).filter((id: number) => id !== current.accountId),
        );
      }
      if (b.symbolPrefix !== undefined) updates.symbolPrefix = String(b.symbolPrefix);
      if (b.symbolSuffix !== undefined) updates.symbolSuffix = String(b.symbolSuffix);
      if (b.unlockRisk === true) {
        updates.isRiskLocked = false;
        updates.riskLockReason = '';
      }

      const [updated] = await db
        .update(vpsAccountBindings)
        .set(updates)
        .where(eq(vpsAccountBindings.id, bindingId))
        .returning();

      // Queue SYNC_CONFIG command for VPS agent
      await db.insert(vpsControlCommands).values({
        userId,
        vpsNodeId: current.vpsNodeId,
        commandType: 'SYNC_CONFIG',
        payloadJson: JSON.stringify({bindingId}),
      });

      broadcast(userId, 'vps:binding', updated);
      res.json({binding: updated});
    } catch (error) {
      console.error('Update VPS binding error:', error);
      res.status(500).json({error: 'No se pudo actualizar la cuenta del VPS.'});
    }
  });

  router.delete('/accounts/:bindingId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const bindingId = Number(req.params.bindingId);
      await db
        .delete(vpsAccountBindings)
        .where(and(eq(vpsAccountBindings.id, bindingId), eq(vpsAccountBindings.userId, userId)));
      res.json({ok: true});
    } catch (error) {
      console.error('Delete VPS binding error:', error);
      res.status(500).json({error: 'No se pudo desvincular la cuenta del VPS.'});
    }
  });

  // ---------------------------------------------------------------------------
  // SCHEDULE & EXCEPTIONS (AUTO DST + MANUAL CONTROL)
  // ---------------------------------------------------------------------------
  router.patch('/nodes/:id/schedule-mode', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const nodeId = Number(req.params.id);
      const {scheduleMode, manualCopyState, closeOnSessionEnd} = req.body ?? {};
      const [current] = await db
        .select()
        .from(vpsNodes)
        .where(and(eq(vpsNodes.id, nodeId), eq(vpsNodes.userId, userId)));
      if (!current) return res.status(404).json({error: 'VPS no encontrado.'});

      const nextMode =
        scheduleMode === 'AUTO' || scheduleMode === 'MANUAL' ? scheduleMode : current.scheduleMode;
      const nextManual =
        manualCopyState === 'ACTIVE' ||
        manualCopyState === 'PAUSED_NEW' ||
        manualCopyState === 'STOPPED'
          ? manualCopyState
          : current.manualCopyState;

      const [updated] = await db
        .update(vpsNodes)
        .set({
          scheduleMode: nextMode,
          manualCopyState: nextManual,
          closeOnSessionEnd:
            typeof closeOnSessionEnd === 'boolean' ? closeOnSessionEnd : current.closeOnSessionEnd,
          copyEngineStatus:
            nextMode === 'MANUAL'
              ? nextManual === 'ACTIVE'
                ? 'RUNNING'
                : nextManual === 'PAUSED_NEW'
                  ? 'PAUSED_NEW'
                  : 'STOPPED'
              : current.copyEngineStatus,
          updatedAt: new Date(),
        })
        .where(eq(vpsNodes.id, nodeId))
        .returning();

      await db.insert(vpsControlCommands).values({
        userId,
        vpsNodeId: nodeId,
        commandType: 'SYNC_CONFIG',
        payloadJson: JSON.stringify({scheduleMode: nextMode, manualCopyState: nextManual}),
      });

      const safe = sanitizeVpsNode(updated);
      broadcast(userId, 'vps:node', safe);
      res.json({vpsNode: safe});
    } catch (error) {
      console.error('Schedule mode error:', error);
      res.status(500).json({error: 'No se pudo cambiar el modo de horario.'});
    }
  });

  router.post('/nodes/:id/schedules', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const nodeId = Number(req.params.id);
      const {
        name,
        timezone = 'America/New_York',
        daysOfWeek = [1, 2, 3, 4, 5],
        startTime = '08:00',
        endTime = '17:00',
        closePositionsOnEnd = false,
      } = req.body ?? {};

      if (!name) return res.status(400).json({error: 'Nombre de sesión requerido.'});

      const [rule] = await db
        .insert(vpsSchedules)
        .values({
          userId,
          vpsNodeId: nodeId,
          name: String(name).trim().slice(0, 80),
          timezone: String(timezone),
          daysOfWeekJson: JSON.stringify(
            Array.isArray(daysOfWeek) ? daysOfWeek.map(Number) : [1, 2, 3, 4, 5],
          ),
          startTime: String(startTime),
          endTime: String(endTime),
          closePositionsOnEnd: Boolean(closePositionsOnEnd),
        })
        .returning();

      res.status(201).json({schedule: rule});
    } catch (error) {
      console.error('Create schedule error:', error);
      res.status(500).json({error: 'No se pudo guardar la regla de horario.'});
    }
  });

  router.patch('/schedules/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const id = Number(req.params.id);
      const b = req.body ?? {};
      const [updated] = await db
        .update(vpsSchedules)
        .set({
          isActive: typeof b.isActive === 'boolean' ? b.isActive : undefined,
          closePositionsOnEnd:
            typeof b.closePositionsOnEnd === 'boolean' ? b.closePositionsOnEnd : undefined,
          startTime: b.startTime !== undefined ? String(b.startTime) : undefined,
          endTime: b.endTime !== undefined ? String(b.endTime) : undefined,
          timezone: b.timezone !== undefined ? String(b.timezone) : undefined,
          daysOfWeekJson: Array.isArray(b.daysOfWeek)
            ? JSON.stringify(b.daysOfWeek.map(Number))
            : undefined,
          updatedAt: new Date(),
        })
        .where(and(eq(vpsSchedules.id, id), eq(vpsSchedules.userId, userId)))
        .returning();
      if (!updated) return res.status(404).json({error: 'Horario no encontrado.'});
      res.json({schedule: updated});
    } catch (error) {
      console.error('Update schedule error:', error);
      res.status(500).json({error: 'No se pudo actualizar el horario.'});
    }
  });

  router.delete('/schedules/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      await db
        .delete(vpsSchedules)
        .where(and(eq(vpsSchedules.id, Number(req.params.id)), eq(vpsSchedules.userId, userId)));
      res.json({ok: true});
    } catch (error) {
      res.status(500).json({error: 'Error al eliminar horario.'});
    }
  });

  router.post('/nodes/:id/exceptions', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const nodeId = Number(req.params.id);
      const {
        exceptionDate,
        exceptionType = 'HOLIDAY_BLOCK',
        startTime = '00:00',
        endTime = '00:00',
        note = '',
      } = req.body ?? {};
      if (!exceptionDate) return res.status(400).json({error: 'Fecha requerida (YYYY-MM-DD).'});

      const [exc] = await db
        .insert(vpsScheduleExceptions)
        .values({
          userId,
          vpsNodeId: nodeId,
          exceptionDate: String(exceptionDate).slice(0, 10),
          exceptionType: exceptionType === 'CUSTOM_WINDOW' ? 'CUSTOM_WINDOW' : 'HOLIDAY_BLOCK',
          startTime: String(startTime),
          endTime: String(endTime),
          note: String(note).slice(0, 120),
        })
        .returning();
      res.status(201).json({exception: exc});
    } catch (error) {
      res.status(500).json({error: 'No se pudo crear la excepción de horario.'});
    }
  });

  router.delete('/exceptions/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      await db
        .delete(vpsScheduleExceptions)
        .where(
          and(
            eq(vpsScheduleExceptions.id, Number(req.params.id)),
            eq(vpsScheduleExceptions.userId, userId),
          ),
        );
      res.json({ok: true});
    } catch (error) {
      res.status(500).json({error: 'Error al eliminar excepción.'});
    }
  });

  // Safe Idempotent Retry for Copy Execution Monitor
  router.post('/jobs/:jobId/retry', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const jobId = Number(req.params.jobId);
      const [job] = await db
        .select()
        .from(copyExecutionJobs)
        .where(and(eq(copyExecutionJobs.id, jobId), eq(copyExecutionJobs.userId, userId)));
      if (!job) return res.status(404).json({error: 'Operación de copia no encontrada.'});

      const existingBroker = await db
        .select()
        .from(trades)
        .where(
          and(
            eq(trades.accountId, job.targetAccountId),
            eq(trades.originTradeUid, job.originTradeUid),
            eq(trades.status, 'OPEN'),
          ),
        );
      const activeTicket =
        existingBroker.find((t) => !t.brokerTicket.startsWith('PENDING_'))?.brokerTicket ?? '';

      const eligibility = evaluateSafeRetryEligibility({
        status: job.status,
        eventType: job.eventType,
        brokerTicket: job.brokerTicket,
        existingActiveBrokerTicket: activeTicket,
      });

      if (!eligibility.canRetry) {
        if (activeTicket && job.status === 'FAILED') {
          const [reconciled] = await db
            .update(copyExecutionJobs)
            .set({
              status: 'RECONCILED',
              brokerTicket: activeTicket,
              resultMessage: eligibility.reason,
              updatedAt: new Date(),
            })
            .where(eq(copyExecutionJobs.id, job.id))
            .returning();
          broadcast(userId, 'vps:job', reconciled);
          return res.json({job: reconciled, reconciled: true});
        }
        return res.status(400).json({error: eligibility.reason});
      }

      const [binding] = await db
        .select()
        .from(vpsAccountBindings)
        .where(eq(vpsAccountBindings.accountId, job.targetAccountId));

      const history = (() => {
        try {
          return JSON.parse(job.historyJson) as Array<Record<string, unknown>>;
        } catch {
          return [];
        }
      })();
      history.push({
        at: new Date().toISOString(),
        status: 'PENDING',
        note: `Reintento manual #${job.retryCount + 1}`,
      });

      const [updatedJob] = await db
        .update(copyExecutionJobs)
        .set({
          status: 'PENDING',
          retryCount: job.retryCount + 1,
          errorMessage: '',
          resultMessage: 'Reencolada para verificación y ejecución segura',
          historyJson: JSON.stringify(history),
          updatedAt: new Date(),
        })
        .where(eq(copyExecutionJobs.id, job.id))
        .returning();

      await db.insert(vpsControlCommands).values({
        userId,
        vpsNodeId: job.vpsNodeId,
        commandType: 'RETRY_COPY_JOB',
        payloadJson: JSON.stringify({
          jobId: job.id,
          terminalPath: binding?.terminalPath ?? '',
          action:
            job.eventType === 'FULL_CLOSE' || job.eventType === 'CANCEL_PENDING'
              ? 'CLOSE'
              : job.eventType === 'PARTIAL_CLOSE'
                ? 'PARTIAL_CLOSE'
                : job.eventType === 'MODIFY_SLTP'
                  ? 'MODIFY'
                  : 'OPEN',
          symbol: job.symbol,
          targetSymbol: job.targetSymbol,
          direction: job.direction,
          orderKind: job.orderKind,
          originTradeUid: job.originTradeUid,
          targetTicket: job.brokerTicket,
          volume: job.executedVolume || job.originalVolume,
          price: job.price,
          stopLoss: job.stopLoss,
          takeProfit: job.takeProfit,
        }),
      });

      broadcast(userId, 'vps:job', updatedJob);
      res.json({job: updatedJob});
    } catch (error) {
      console.error('Retry copy job error:', error);
      res.status(500).json({error: 'No se pudo reintentar la operación.'});
    }
  });

  // ---------------------------------------------------------------------------
  // OUTBOUND-INITIATED REMOTE VPS AGENT ENDPOINTS (X-VPS-Token Auth)
  // ---------------------------------------------------------------------------
  router.post('/agent/heartbeat', requireVpsAgentAuth, async (req: VpsAgentRequest, res) => {
    try {
      const node = req.vpsNode!;
      const b = req.body ?? {};
      const cpu = Number(b.cpuUsagePct ?? 0);
      const ram = Number(b.ramUsagePct ?? 0);
      const disk = Number(b.diskUsagePct ?? 0);
      const ramUsedMb = Number(b.ramUsedMb ?? 0);
      const ramTotalMb = Number(b.ramTotalMb ?? 0);
      const uptimeSeconds = Math.max(0, Math.round(Number(b.uptimeSeconds ?? 0)));
      const latencyMs = Math.max(0, Math.round(Number(b.latencyMs ?? 0)));
      const activeMt5Count = Math.max(0, Math.round(Number(b.activeMt5Count ?? 0)));
      const copyEngineStatus = String(b.copyEngineStatus || node.copyEngineStatus || 'RUNNING');

      const [updatedNode] = await db
        .update(vpsNodes)
        .set({
          windowsVersion: b.windowsVersion
            ? String(b.windowsVersion).slice(0, 120)
            : node.windowsVersion,
          connectionStatus: 'CONNECTED',
          cpuUsagePct: cpu,
          ramUsagePct: ram,
          ramUsedMb,
          ramTotalMb,
          diskUsagePct: disk,
          uptimeSeconds,
          latencyMs,
          activeMt5Count,
          copyEngineStatus,
          watchdogRestartCount:
            b.watchdogRestartCount !== undefined
              ? Number(b.watchdogRestartCount)
              : node.watchdogRestartCount,
          lastHeartbeatAt: new Date(),
          lastSyncAt: new Date(),
          lastError: '',
          updatedAt: new Date(),
        })
        .where(eq(vpsNodes.id, node.id))
        .returning();

      const [sample] = await db
        .insert(vpsTelemetrySamples)
        .values({
          userId: node.userId,
          vpsNodeId: node.id,
          cpuUsagePct: cpu,
          ramUsagePct: ram,
          ramUsedMb,
          ramTotalMb,
          diskUsagePct: disk,
          latencyMs,
          activeMt5Count,
          copyEngineStatus,
        })
        .returning();

      if (cpu >= 92 || ram >= 92 || disk >= 95) {
        await emitVpsAlertAndLog({
          userId: node.userId,
          vpsNodeId: node.id,
          category: 'VPS',
          severity: 'CRITICAL',
          eventCode: 'INSUFFICIENT_VPS_RESOURCES',
          title: `Recursos críticos en VPS ${node.name}`,
          message: `CPU ${cpu}% · RAM ${ram}% · Disco ${disk}%. Riesgo de degradación en terminales MT5.`,
          broadcast,
        });
      }

      if (Array.isArray(b.terminalStatuses)) {
        for (const ts of b.terminalStatuses) {
          const accId = Number(ts.accountId);
          const tStatus = String(ts.terminalStatus || 'STOPPED');
          await db
            .update(vpsAccountBindings)
            .set({
              terminalStatus: tStatus,
              syncStatus: tStatus === 'RUNNING' ? 'SYNCED' : 'ERROR',
              lastAccountSyncAt: new Date(),
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(vpsAccountBindings.vpsNodeId, node.id),
                eq(vpsAccountBindings.accountId, accId),
              ),
            );

          if (tStatus === 'DISCONNECTED' || tStatus === 'FROZEN') {
            await emitVpsAlertAndLog({
              userId: node.userId,
              vpsNodeId: node.id,
              category: 'MT5',
              severity: 'CRITICAL',
              eventCode: 'MT5_DISCONNECTED',
              title: `Terminal MT5 desconectada en ${node.name}`,
              message: `Cuenta #${accId} reportó estado ${tStatus}. El watchdog intentará recuperarla.`,
              broadcast,
            });
          }
        }
      }

      const [bindings, schedules, exceptions, mappings, pendingCmds, pendingJobs] =
        await Promise.all([
          db.select().from(vpsAccountBindings).where(eq(vpsAccountBindings.vpsNodeId, node.id)),
          db.select().from(vpsSchedules).where(eq(vpsSchedules.vpsNodeId, node.id)),
          db
            .select()
            .from(vpsScheduleExceptions)
            .where(eq(vpsScheduleExceptions.vpsNodeId, node.id)),
          db.select().from(symbolMappings).where(eq(symbolMappings.userId, node.userId)),
          db
            .select()
            .from(vpsControlCommands)
            .where(
              and(
                eq(vpsControlCommands.vpsNodeId, node.id),
                eq(vpsControlCommands.status, 'PENDING'),
              ),
            ),
          db
            .select()
            .from(copyExecutionJobs)
            .where(
              and(
                eq(copyExecutionJobs.vpsNodeId, node.id),
                eq(copyExecutionJobs.status, 'PENDING'),
              ),
            ),
        ]);

      const enrichedJobs = pendingJobs.map((j) => {
        const bnd = bindings.find((x) => x.accountId === j.targetAccountId);
        return {
          ...j,
          terminalPath: bnd?.terminalPath ?? '',
          action:
            j.eventType === 'FULL_CLOSE' || j.eventType === 'CANCEL_PENDING'
              ? 'CLOSE'
              : j.eventType === 'PARTIAL_CLOSE'
                ? 'PARTIAL_CLOSE'
                : j.eventType === 'MODIFY_SLTP'
                  ? 'MODIFY'
                  : 'OPEN',
          volume: j.executedVolume || j.originalVolume,
        };
      });

      const safe = sanitizeVpsNode(updatedNode);
      broadcast(node.userId, 'vps:telemetry', {node: safe, sample});

      res.json({
        ok: true,
        nodeConfig: {
          scheduleMode: updatedNode.scheduleMode,
          manualCopyState: updatedNode.manualCopyState,
          closeOnSessionEnd: updatedNode.closeOnSessionEnd,
          bindings,
          schedules,
          scheduleExceptions: exceptions,
          symbolMappings: mappings,
        },
        pendingCommands: pendingCmds,
        pendingCopyJobs: enrichedJobs,
      });
    } catch (error) {
      console.error('VPS Agent heartbeat error:', error);
      res.status(500).json({error: 'VPS heartbeat processing failed.'});
    }
  });

  router.post('/agent/copy-event', requireVpsAgentAuth, async (req: VpsAgentRequest, res) => {
    try {
      const node = req.vpsNode!;
      const b = req.body ?? {};
      const result = await processVpsCopyEvent({
        userId: node.userId,
        vpsNode: node,
        sourceAccountId: Number(b.sourceAccountId),
        eventType: b.eventType,
        orderKind: b.orderKind || 'MARKET',
        originTradeUid: String(b.originTradeUid || ''),
        originTicket: String(b.originTicket || ''),
        symbol: String(b.symbol || ''),
        direction: b.direction === 'SELL' ? 'SELL' : 'BUY',
        volume: Number(b.volume) || 0,
        previousVolume: b.previousVolume !== undefined ? Number(b.previousVolume) : undefined,
        openPrice: Number(b.openPrice) || 0,
        closePrice: b.closePrice !== undefined ? Number(b.closePrice) : null,
        stopLoss: b.stopLoss !== undefined ? Number(b.stopLoss) : null,
        takeProfit: b.takeProfit !== undefined ? Number(b.takeProfit) : null,
        profit: Number(b.profit) || 0,
        commission: Number(b.commission) || 0,
        swap: Number(b.swap) || 0,
        isCopiedOrigin: Boolean(b.isCopiedOrigin),
        broadcast,
      });
      res.json(result);
    } catch (error) {
      console.error('VPS copy-event error:', error);
      res.status(500).json({error: 'Copy event processing failed.'});
    }
  });

  router.post('/agent/copy-ack', requireVpsAgentAuth, async (req: VpsAgentRequest, res) => {
    try {
      const node = req.vpsNode!;
      const {jobId, status, brokerTicket = '', executionTimeMs = 0, errorMessage = ''} = req.body ?? {};
      const [job] = await db
        .select()
        .from(copyExecutionJobs)
        .where(
          and(eq(copyExecutionJobs.id, Number(jobId)), eq(copyExecutionJobs.vpsNodeId, node.id)),
        );
      if (!job) return res.status(404).json({error: 'Copy job not found.'});

      const nextStatus =
        status === 'EXECUTED' ||
        status === 'PARTIALLY_EXECUTED' ||
        status === 'FAILED' ||
        status === 'RECONCILED'
          ? status
          : 'FAILED';

      const history = (() => {
        try {
          return JSON.parse(job.historyJson) as Array<Record<string, unknown>>;
        } catch {
          return [];
        }
      })();
      history.push({
        at: new Date().toISOString(),
        status: nextStatus,
        ticket: brokerTicket,
        note: errorMessage || `Confirmado en ${executionTimeMs}ms`,
      });

      const [updatedJob] = await db
        .update(copyExecutionJobs)
        .set({
          status: nextStatus,
          brokerTicket: brokerTicket ? String(brokerTicket) : job.brokerTicket,
          executionTimeMs: Number(executionTimeMs) || null,
          errorMessage: String(errorMessage),
          resultMessage:
            nextStatus === 'FAILED'
              ? String(errorMessage)
              : `Ticket ${brokerTicket || job.brokerTicket} (${executionTimeMs}ms)`,
          historyJson: JSON.stringify(history),
          updatedAt: new Date(),
        })
        .where(eq(copyExecutionJobs.id, job.id))
        .returning();

      if (job.eventType === 'OPEN' || job.eventType === 'PENDING_OPEN') {
        await db
          .update(trades)
          .set({
            brokerTicket: brokerTicket ? String(brokerTicket) : undefined,
            status: nextStatus === 'FAILED' ? 'CANCELLED' : job.eventType === 'PENDING_OPEN' ? 'PENDING' : 'OPEN',
            copyStatus: nextStatus === 'FAILED' ? 'FAILED' : 'COPIED',
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(trades.accountId, job.targetAccountId),
              eq(trades.originTradeUid, job.originTradeUid),
            ),
          );
      }

      if (nextStatus === 'FAILED') {
        await emitVpsAlertAndLog({
          userId: node.userId,
          vpsNodeId: node.id,
          category: 'COPY_ENGINE',
          severity: 'CRITICAL',
          eventCode: 'OPERATION_FAILED',
          title: `Error al copiar ${job.targetSymbol}`,
          message: `${job.direction} ${job.executedVolume} falló en cuenta #${job.targetAccountId}: ${errorMessage}`,
          broadcast,
        });
      }

      broadcast(node.userId, 'vps:job', updatedJob);
      res.json({ok: true, job: updatedJob});
    } catch (error) {
      console.error('VPS copy-ack error:', error);
      res.status(500).json({error: 'Copy ack failed.'});
    }
  });

  router.post('/agent/command-ack', requireVpsAgentAuth, async (req: VpsAgentRequest, res) => {
    try {
      const node = req.vpsNode!;
      const {commandId, status = 'ACKED', resultMessage = ''} = req.body ?? {};
      const [updated] = await db
        .update(vpsControlCommands)
        .set({
          status: ['ACKED', 'FAILED', 'REJECTED'].includes(status) ? status : 'ACKED',
          resultMessage: String(resultMessage).slice(0, 500),
          ackedAt: new Date(),
        })
        .where(
          and(
            eq(vpsControlCommands.id, Number(commandId)),
            eq(vpsControlCommands.vpsNodeId, node.id),
          ),
        )
        .returning();
      res.json({ok: true, command: updated});
    } catch (error) {
      res.status(500).json({error: 'Command ack failed.'});
    }
  });

  router.post('/agent/report-alert', requireVpsAgentAuth, async (req: VpsAgentRequest, res) => {
    try {
      const node = req.vpsNode!;
      const {category = 'VPS', severity = 'WARNING', eventCode = 'SYNC_ERROR', title, message} =
        req.body ?? {};
      const log = await emitVpsAlertAndLog({
        userId: node.userId,
        vpsNodeId: node.id,
        category,
        severity,
        eventCode,
        title: String(title || eventCode),
        message: String(message || 'Alerta reportada por Remote VPS Agent.'),
        broadcast,
      });
      res.status(201).json({log});
    } catch (error) {
      res.status(500).json({error: 'Report alert failed.'});
    }
  });

  return router;
}

export async function runVpsHeartbeatWatchdog(broadcast: BroadcastFn) {
  try {
    const connectedNodes = await db
      .select()
      .from(vpsNodes)
      .where(eq(vpsNodes.connectionStatus, 'CONNECTED'));

    const now = Date.now();
    for (const node of connectedNodes) {
      if (!node.lastHeartbeatAt) continue;
      const elapsedSec = (now - new Date(node.lastHeartbeatAt).getTime()) / 1000;
      if (elapsedSec > Math.max(30, node.heartbeatIntervalSec * 12)) {
        const nextStatus = node.autoReconnect ? 'RECONNECTING' : 'DISCONNECTED';
        const [updated] = await db
          .update(vpsNodes)
          .set({
            connectionStatus: nextStatus,
            lastError: `Sin heartbeat desde hace ${Math.round(elapsedSec)}s`,
            updatedAt: new Date(),
          })
          .where(eq(vpsNodes.id, node.id))
          .returning();

        await emitVpsAlertAndLog({
          userId: node.userId,
          vpsNodeId: node.id,
          category: 'VPS',
          severity: 'CRITICAL',
          eventCode: 'VPS_DISCONNECTED',
          title: `VPS ${node.name} sin respuesta`,
          message: `No se recibió señal del agente desde hace ${Math.round(elapsedSec)}s. Las posiciones abiertas permanecen protegidas.`,
          broadcast,
        });
        broadcast(node.userId, 'vps:node', sanitizeVpsNode(updated));
      }
    }
  } catch (err) {
    console.error('VPS watchdog tick error:', err);
  }
}
