import crypto from 'crypto';
import {and, desc, eq, or} from 'drizzle-orm';
import {db} from '../db/index.ts';
import {
  copierCommands,
  copyExecutionJobs,
  mt5Accounts,
  notifications,
  riskProfiles,
  symbolMappings,
  trades,
  vpsAccountBindings,
  vpsLogs,
  vpsNodes,
  vpsScheduleExceptions,
  vpsSchedules,
} from '../db/schema.ts';
import {calculatePositionVolume, evaluateRiskGuards} from './riskEngine.ts';
import {
  type BindingNode,
  buildGlobalEventId,
  calculateProportionalPartialClose,
  type CopyEventKind,
  type OrderKind,
  parseAllowedTargets,
  resolveBidirectionalTargets,
  resolveTargetBrokerSymbol,
  type VpsRole,
} from './vpsBidirectionalCopier.ts';
import {evaluateVpsSchedule} from './vpsScheduler.ts';

export type VpsAlertCode =
  | 'VPS_DISCONNECTED'
  | 'MT5_DISCONNECTED'
  | 'ACCOUNT_UNAUTHENTICATED'
  | 'COPY_ENGINE_STOPPED'
  | 'OPERATION_FAILED'
  | 'DUPLICATE_OPERATION'
  | 'SYNC_ERROR'
  | 'RISK_LIMIT_REACHED'
  | 'SCHEDULE_STARTED'
  | 'SCHEDULE_ENDED'
  | 'INSUFFICIENT_VPS_RESOURCES';

export type BroadcastFn = (userId: number, event: string, payload: unknown) => void;

export async function emitVpsAlertAndLog(params: {
  userId: number;
  vpsNodeId: number;
  category: 'VPS' | 'MT5' | 'COPY_ENGINE' | 'SCHEDULER' | 'RISK' | 'RECOVERY' | 'SECURITY';
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  eventCode: VpsAlertCode | string;
  title: string;
  message: string;
  metadata?: Record<string, unknown>;
  createNotification?: boolean;
  broadcast?: BroadcastFn;
}) {
  const [logRow] = await db
    .insert(vpsLogs)
    .values({
      userId: params.userId,
      vpsNodeId: params.vpsNodeId,
      category: params.category,
      severity: params.severity,
      eventCode: params.eventCode,
      message: params.message,
      metadataJson: JSON.stringify(params.metadata ?? {}),
    })
    .returning();

  params.broadcast?.(params.userId, 'vps:log', logRow);

  if (params.createNotification !== false) {
    const [notif] = await db
      .insert(notifications)
      .values({
        userId: params.userId,
        category: params.category,
        severity: params.severity,
        title: params.title,
        message: params.message,
        channels: 'IN_APP,PUSH',
      })
      .returning();
    params.broadcast?.(params.userId, 'notification:created', notif);
    params.broadcast?.(params.userId, 'vps:alert', {log: logRow, notification: notif});
  }

  return logRow;
}

export async function processVpsCopyEvent(params: {
  userId: number;
  vpsNode: typeof vpsNodes.$inferSelect;
  sourceAccountId: number;
  eventType: CopyEventKind;
  orderKind?: OrderKind;
  originTradeUid: string;
  originTicket: string;
  symbol: string;
  direction: 'BUY' | 'SELL';
  volume: number;
  previousVolume?: number;
  openPrice: number;
  closePrice?: number | null;
  stopLoss?: number | null;
  takeProfit?: number | null;
  profit?: number;
  commission?: number;
  swap?: number;
  isCopiedOrigin?: boolean;
  broadcast?: BroadcastFn;
}) {
  const {
    userId,
    vpsNode,
    sourceAccountId,
    eventType,
    orderKind = 'MARKET',
    originTradeUid,
    originTicket,
    symbol,
    direction,
    volume,
    previousVolume,
    openPrice,
    closePrice,
    stopLoss,
    takeProfit,
    profit = 0,
    commission = 0,
    swap = 0,
    isCopiedOrigin = false,
    broadcast,
  } = params;

  const normalizedSl = stopLoss && Number(stopLoss) > 0 ? Number(stopLoss) : null;
  const normalizedTp = takeProfit && Number(takeProfit) > 0 ? Number(takeProfit) : null;
  const globalEventId = buildGlobalEventId(
    sourceAccountId,
    originTradeUid,
    eventType,
    `${volume}_${normalizedSl ?? 0}_${normalizedTp ?? 0}`,
  );

  // Check if source account has this originTradeUid recorded as a COPIED trade (belt + suspenders anti-loop)
  const existingSourceRows = await db
    .select()
    .from(trades)
    .where(
      and(
        eq(trades.accountId, sourceAccountId),
        or(eq(trades.originTradeUid, originTradeUid), eq(trades.brokerTicket, originTicket)),
      ),
    );

  const sourceAlreadyCopied = existingSourceRows.some((r) => r.copyStatus === 'COPIED');

  // Load VPS bindings, schedule rules, exceptions, accounts, mappings, risk profiles
  const [bindingRows, ruleRows, exceptionRows, userAccounts, mappingRows, riskRows] =
    await Promise.all([
      db.select().from(vpsAccountBindings).where(eq(vpsAccountBindings.vpsNodeId, vpsNode.id)),
      db.select().from(vpsSchedules).where(eq(vpsSchedules.vpsNodeId, vpsNode.id)),
      db.select().from(vpsScheduleExceptions).where(eq(vpsScheduleExceptions.vpsNodeId, vpsNode.id)),
      db.select().from(mt5Accounts).where(eq(mt5Accounts.userId, userId)),
      db.select().from(symbolMappings).where(eq(symbolMappings.userId, userId)),
      db.select().from(riskProfiles).where(eq(riskProfiles.userId, userId)),
    ]);

  const bindings: BindingNode[] = bindingRows.map((b) => ({
    accountId: b.accountId,
    vpsRole: (['MASTER', 'FOLLOWER', 'MASTER_FOLLOWER', 'DISABLED'].includes(b.vpsRole)
      ? b.vpsRole
      : 'DISABLED') as VpsRole,
    allowedTargets: parseAllowedTargets(b.allowedTargetsJson),
    symbolPrefix: b.symbolPrefix,
    symbolSuffix: b.symbolSuffix,
    lotMode: b.lotMode,
    lotValue: b.lotValue,
    riskPercent: b.riskPercent,
    maxDailyLossPct: b.maxDailyLossPct,
    maxDrawdownPct: b.maxDrawdownPct,
    maxLot: b.maxLot,
    minLot: b.minLot,
    maxExposurePct: b.maxExposurePct,
    maxSimultaneousTrades: b.maxSimultaneousTrades,
    isRiskLocked: b.isRiskLocked,
    riskLockReason: b.riskLockReason,
  }));

  const resolution = resolveBidirectionalTargets({
    sourceAccountId,
    bindings,
    isCopiedOrigin,
    existingCopiedOnSource: sourceAlreadyCopied,
  });

  if (!resolution.allowed) {
    if (isCopiedOrigin || sourceAlreadyCopied) {
      await emitVpsAlertAndLog({
        userId,
        vpsNodeId: vpsNode.id,
        category: 'COPY_ENGINE',
        severity: 'WARNING',
        eventCode: 'DUPLICATE_OPERATION',
        title: 'Bucle de copiado prevenido en VPS',
        message: `Operación ${originTradeUid} en cuenta #${sourceAccountId} bloqueada para evitar ciclo infinito.`,
        metadata: {originTradeUid, sourceAccountId, originTicket},
        createNotification: false,
        broadcast,
      });
    }
    return {globalEventId, jobsCreated: 0, blockedReason: resolution.blockedReason};
  }

  // Upsert source trade in Trading Journal / Ledger cleanly
  let sourceTradeId: number;
  if (existingSourceRows.length === 0) {
    const [inserted] = await db
      .insert(trades)
      .values({
        userId,
        accountId: sourceAccountId,
        originTradeUid,
        brokerTicket: originTicket,
        symbol: symbol.toUpperCase(),
        direction,
        volume,
        openPrice,
        closePrice: closePrice ?? null,
        stopLoss: normalizedSl,
        takeProfit: normalizedTp,
        commission,
        swap,
        profit,
        status:
          eventType === 'FULL_CLOSE'
            ? 'CLOSED'
            : eventType === 'CANCEL_PENDING'
              ? 'CANCELLED'
              : eventType === 'PENDING_OPEN'
                ? 'PENDING'
                : 'OPEN',
        copyStatus: 'ORIGIN',
        closedAt: eventType === 'FULL_CLOSE' || eventType === 'CANCEL_PENDING' ? new Date() : null,
      })
      .returning();
    sourceTradeId = inserted.id;
    broadcast?.(userId, 'trade:created', inserted);
  } else {
    sourceTradeId = existingSourceRows[0].id;
    const prevVolForPartial = existingSourceRows[0].volume;
    const updates: Partial<typeof trades.$inferInsert> = {updatedAt: new Date()};
    if (eventType === 'FULL_CLOSE') {
      updates.status = 'CLOSED';
      updates.closePrice = closePrice ?? openPrice;
      updates.profit = profit;
      updates.commission = commission;
      updates.swap = swap;
      updates.closedAt = new Date();
    } else if (eventType === 'CANCEL_PENDING') {
      updates.status = 'CANCELLED';
      updates.closedAt = new Date();
    } else if (eventType === 'MODIFY_SLTP') {
      updates.stopLoss = normalizedSl;
      updates.takeProfit = normalizedTp;
    } else if (eventType === 'PARTIAL_CLOSE') {
      updates.volume = volume;
      updates.profit = profit;
    } else if (eventType === 'OPEN') {
      updates.status = 'OPEN';
      updates.stopLoss = normalizedSl ?? existingSourceRows[0].stopLoss;
      updates.takeProfit = normalizedTp ?? existingSourceRows[0].takeProfit;
    }
    const [updated] = await db
      .update(trades)
      .set(updates)
      .where(eq(trades.id, sourceTradeId))
      .returning();
    broadcast?.(userId, 'trade:updated', updated);

    // Preserve previousVolume if caller didn't supply it
    if (eventType === 'PARTIAL_CLOSE' && !previousVolume) {
      params.previousVolume = prevVolForPartial;
    }
  }

  // Evaluate VPS Schedule (AUTO DST vs MANUAL override)
  const scheduleEval = evaluateVpsSchedule({
    scheduleMode: vpsNode.scheduleMode === 'MANUAL' ? 'MANUAL' : 'AUTO',
    manualCopyState:
      vpsNode.manualCopyState === 'PAUSED_NEW' || vpsNode.manualCopyState === 'STOPPED'
        ? vpsNode.manualCopyState
        : 'ACTIVE',
    closeOnSessionEnd: vpsNode.closeOnSessionEnd,
    rules: ruleRows,
    exceptions: exceptionRows.map((ex) => ({
      ...ex,
      exceptionType: ex.exceptionType === 'CUSTOM_WINDOW' ? 'CUSTOM_WINDOW' : 'HOLIDAY_BLOCK',
    })),
  });

  const isNewOpening = eventType === 'OPEN' || eventType === 'PENDING_OPEN';
  const schedulePermits = isNewOpening
    ? scheduleEval.allowNewCopies
    : scheduleEval.allowLifecycleSync;

  const sourceBinding = bindings.find((b) => b.accountId === sourceAccountId);
  let jobsCreated = 0;

  for (const targetBinding of resolution.targets) {
    const targetAcc = userAccounts.find((a) => a.id === targetBinding.accountId);
    if (!targetAcc || !targetAcc.isActive) continue;

    const symResolved = resolveTargetBrokerSymbol({
      sourceSymbol: symbol,
      sourceBinding,
      targetBinding,
      mappings: mappingRows,
    });

    if (!schedulePermits) {
      const [rejectedJob] = await db
        .insert(copyExecutionJobs)
        .values({
          userId,
          vpsNodeId: vpsNode.id,
          globalEventId,
          originTradeUid,
          parentTradeId: sourceTradeId,
          sourceAccountId,
          originTicket,
          targetAccountId: targetAcc.id,
          symbol: symbol.toUpperCase(),
          targetSymbol: symResolved.targetSymbol,
          direction,
          orderKind,
          eventType,
          originalVolume: volume,
          executedVolume: 0,
          price: openPrice,
          stopLoss: normalizedSl,
          takeProfit: normalizedTp,
          status: 'REJECTED',
          resultMessage: scheduleEval.reason,
          errorMessage: 'Bloqueado por horario / pausa de nuevas copias',
          historyJson: JSON.stringify([
            {at: new Date().toISOString(), status: 'REJECTED', note: scheduleEval.reason},
          ]),
        })
        .returning();
      broadcast?.(userId, 'vps:job', rejectedJob);
      continue;
    }

    if (isNewOpening) {
      // Idempotency: prevent duplicating same originTradeUid on same target account
      const dupTrade = await db
        .select()
        .from(trades)
        .where(
          and(eq(trades.accountId, targetAcc.id), eq(trades.originTradeUid, originTradeUid)),
        );
      if (dupTrade.length > 0) {
        await emitVpsAlertAndLog({
          userId,
          vpsNodeId: vpsNode.id,
          category: 'COPY_ENGINE',
          severity: 'WARNING',
          eventCode: 'DUPLICATE_OPERATION',
          title: `Duplicado evitado en ${targetAcc.customName}`,
          message: `La operación ${originTradeUid} ya existe en ${targetAcc.customName} (Ticket ${dupTrade[0].brokerTicket}).`,
          createNotification: false,
          broadcast,
        });
        continue;
      }

      const globalRisk = riskRows.find((r) => r.accountId === targetAcc.id);
      const effectiveRiskProfile = {
        riskMode: targetBinding.lotMode === 'FIXED_LOT' ? 'LOT_MULTIPLIER' : 'PERCENT',
        riskPercent: targetBinding.riskPercent,
        fixedRiskAmount: globalRisk?.fixedRiskAmount ?? 100,
        lotMultiplier: targetBinding.lotValue,
        calcBasis: globalRisk?.calcBasis ?? 'EQUITY',
        maxDailyLossPct: targetBinding.maxDailyLossPct,
        maxWeeklyLossPct: globalRisk?.maxWeeklyLossPct ?? 10,
        maxMonthlyLossPct: globalRisk?.maxMonthlyLossPct ?? 15,
        maxTotalDrawdownPct: targetBinding.maxDrawdownPct,
        maxOpenRiskPct: targetBinding.maxExposurePct,
        maxSimultaneousTrades: targetBinding.maxSimultaneousTrades,
        maxTradesPerDay: globalRisk?.maxTradesPerDay ?? 25,
        maxLot: targetBinding.maxLot,
        minLot: targetBinding.minLot,
        requireStopLoss: globalRisk?.requireStopLoss ?? false,
        marginProtection: globalRisk?.marginProtection ?? true,
        lockMode: globalRisk?.lockMode ?? 'SOFT_LOCK',
        isLocked: targetBinding.isRiskLocked || Boolean(globalRisk?.isLocked),
        lockReason: targetBinding.riskLockReason || globalRisk?.lockReason || '',
      };

      const srcAcc = userAccounts.find((a) => a.id === sourceAccountId);
      const sizing = calculatePositionVolume({
        account: targetAcc,
        riskProfile: effectiveRiskProfile,
        symbolSpec: symResolved.spec,
        entryPrice: openPrice,
        stopLossPrice: normalizedSl,
        masterLot: volume,
        masterBalance: srcAcc?.balance,
        masterEquity: srcAcc?.equity,
        routeLotMode: targetBinding.lotMode,
        routeLotValue: targetBinding.lotValue,
      });

      const targetOpenTrades = await db
        .select()
        .from(trades)
        .where(and(eq(trades.accountId, targetAcc.id), eq(trades.status, 'OPEN')));
      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);
      const allTargetTrades = await db
        .select()
        .from(trades)
        .where(eq(trades.accountId, targetAcc.id));
      const todayCount = allTargetTrades.filter((t) => new Date(t.openedAt) >= todayStart).length;

      const guard = evaluateRiskGuards({
        account: targetAcc,
        riskProfile: effectiveRiskProfile,
        openTrades: targetOpenTrades,
        todayTradesCount: todayCount,
        weeklyPnl: targetAcc.dailyPnl,
        monthlyPnl: targetAcc.cumulativePnl,
        candidateSymbol: symResolved.targetSymbol,
        candidateVolume: sizing.volume,
        candidateStopLoss: normalizedSl,
        candidateOpenPrice: openPrice,
      });

      if (!guard.allowed) {
        // Isolate risk failure to ONLY this account; never halt other follower accounts
        if (guard.lockTriggered) {
          await db
            .update(vpsAccountBindings)
            .set({
              isRiskLocked: true,
              riskLockReason: guard.reason ?? 'Límite de riesgo VPS alcanzado',
              updatedAt: new Date(),
            })
            .where(eq(vpsAccountBindings.accountId, targetAcc.id));
        }

        const [rejectedJob] = await db
          .insert(copyExecutionJobs)
          .values({
            userId,
            vpsNodeId: vpsNode.id,
            globalEventId,
            originTradeUid,
            parentTradeId: sourceTradeId,
            sourceAccountId,
            originTicket,
            targetAccountId: targetAcc.id,
            symbol: symbol.toUpperCase(),
            targetSymbol: symResolved.targetSymbol,
            direction,
            orderKind,
            eventType,
            originalVolume: volume,
            executedVolume: 0,
            price: openPrice,
            stopLoss: normalizedSl,
            takeProfit: normalizedTp,
            status: 'REJECTED',
            resultMessage: 'Bloqueado por riesgo independiente',
            errorMessage: guard.reason ?? 'Límite de riesgo excedido',
            historyJson: JSON.stringify([
              {at: new Date().toISOString(), status: 'REJECTED', note: guard.reason},
            ]),
          })
          .returning();

        await emitVpsAlertAndLog({
          userId,
          vpsNodeId: vpsNode.id,
          category: 'RISK',
          severity: 'CRITICAL',
          eventCode: 'RISK_LIMIT_REACHED',
          title: `Riesgo excedido en ${targetAcc.customName}`,
          message: guard.reason ?? 'Copia rechazada en esta cuenta; el resto sigue operando.',
          metadata: {accountId: targetAcc.id, originTradeUid},
          broadcast,
        });

        broadcast?.(userId, 'vps:job', rejectedJob);
        continue;
      }

      const [copiedTrade] = await db
        .insert(trades)
        .values({
          userId,
          accountId: targetAcc.id,
          originTradeUid,
          parentTradeId: sourceTradeId,
          brokerTicket: `PENDING_VPS_${crypto.randomBytes(4).toString('hex')}`,
          symbol: symResolved.targetSymbol,
          direction,
          volume: sizing.volume,
          openPrice,
          stopLoss: normalizedSl,
          takeProfit: normalizedTp,
          status: 'PENDING',
          copyStatus: 'COPIED',
        })
        .returning();

      await db.insert(copierCommands).values({
        userId,
        accountId: targetAcc.id,
        tradeId: copiedTrade.id,
        action: 'OPEN',
        originTradeUid,
        targetTicket: '',
        symbol: symResolved.targetSymbol,
        direction,
        volume: sizing.volume,
        stopLoss: normalizedSl,
        takeProfit: normalizedTp,
        status: 'PENDING',
      });

      const [job] = await db
        .insert(copyExecutionJobs)
        .values({
          userId,
          vpsNodeId: vpsNode.id,
          globalEventId,
          originTradeUid,
          parentTradeId: sourceTradeId,
          sourceAccountId,
          originTicket,
          targetAccountId: targetAcc.id,
          symbol: symbol.toUpperCase(),
          targetSymbol: symResolved.targetSymbol,
          direction,
          orderKind,
          eventType,
          originalVolume: volume,
          executedVolume: sizing.volume,
          price: openPrice,
          stopLoss: normalizedSl,
          takeProfit: normalizedTp,
          status: 'PENDING',
          resultMessage: `Encolada ${sizing.volume} lotes para VPS (${orderKind})`,
          historyJson: JSON.stringify([
            {
              at: new Date().toISOString(),
              status: 'PENDING',
              note: `Calculado ${sizing.volume} lotes (${targetBinding.lotMode})`,
            },
          ]),
        })
        .returning();

      broadcast?.(userId, 'trade:created', copiedTrade);
      broadcast?.(userId, 'vps:job', job);
      jobsCreated += 1;
    } else {
      // Lifecycle sync: MODIFY_SLTP, PARTIAL_CLOSE, FULL_CLOSE, CANCEL_PENDING
      const targetTrades = await db
        .select()
        .from(trades)
        .where(and(eq(trades.accountId, targetAcc.id), eq(trades.originTradeUid, originTradeUid)));

      for (const tt of targetTrades) {
        if (tt.status === 'CLOSED' || tt.status === 'CANCELLED') continue;

        let cmdAction: 'CLOSE' | 'PARTIAL_CLOSE' | 'MODIFY' = 'MODIFY';
        let cmdVol = tt.volume;
        const tradeUpdates: Partial<typeof trades.$inferInsert> = {updatedAt: new Date()};

        if (eventType === 'FULL_CLOSE' || eventType === 'CANCEL_PENDING') {
          cmdAction = 'CLOSE';
          tradeUpdates.status = eventType === 'CANCEL_PENDING' ? 'CANCELLED' : 'CLOSED';
          tradeUpdates.closePrice = closePrice ?? openPrice;
          tradeUpdates.closedAt = new Date();
        } else if (eventType === 'PARTIAL_CLOSE') {
          const partial = calculateProportionalPartialClose({
            sourceVolumeBefore: params.previousVolume || volume,
            sourceRemainingVolume: volume,
            targetCurrentVolume: tt.volume,
            minVolume: symResolved.spec.minVolume,
            maxVolume: symResolved.spec.maxVolume,
            volumeStep: symResolved.spec.volumeStep,
          });
          if (partial.isFullCloseFallback) {
            cmdAction = 'CLOSE';
            cmdVol = tt.volume;
            tradeUpdates.status = 'CLOSED';
            tradeUpdates.closePrice = closePrice ?? openPrice;
            tradeUpdates.closedAt = new Date();
          } else {
            cmdAction = 'PARTIAL_CLOSE';
            cmdVol = partial.closeVolume;
            tradeUpdates.volume = partial.expectedRemainingVolume;
          }
        } else {
          cmdAction = 'MODIFY';
          tradeUpdates.stopLoss = normalizedSl;
          tradeUpdates.takeProfit = normalizedTp;
        }

        const [updatedTarget] = await db
          .update(trades)
          .set(tradeUpdates)
          .where(eq(trades.id, tt.id))
          .returning();

        await db.insert(copierCommands).values({
          userId,
          accountId: targetAcc.id,
          tradeId: tt.id,
          action: cmdAction,
          originTradeUid,
          targetTicket: tt.brokerTicket.startsWith('PENDING_') ? '' : tt.brokerTicket,
          symbol: tt.symbol,
          direction: tt.direction,
          volume: cmdVol,
          stopLoss: normalizedSl,
          takeProfit: normalizedTp,
          status: 'PENDING',
        });

        const [job] = await db
          .insert(copyExecutionJobs)
          .values({
            userId,
            vpsNodeId: vpsNode.id,
            globalEventId,
            originTradeUid,
            parentTradeId: sourceTradeId,
            sourceAccountId,
            originTicket,
            targetAccountId: targetAcc.id,
            brokerTicket: tt.brokerTicket.startsWith('PENDING_') ? '' : tt.brokerTicket,
            symbol: symbol.toUpperCase(),
            targetSymbol: tt.symbol,
            direction,
            orderKind,
            eventType,
            originalVolume: volume,
            executedVolume: cmdVol,
            price: closePrice ?? openPrice,
            stopLoss: normalizedSl,
            takeProfit: normalizedTp,
            status: 'PENDING',
            resultMessage: `Sincronización ${eventType} enviada al VPS`,
            historyJson: JSON.stringify([
              {at: new Date().toISOString(), status: 'PENDING', note: eventType},
            ]),
          })
          .returning();

        broadcast?.(userId, 'trade:updated', updatedTarget);
        broadcast?.(userId, 'vps:job', job);
        jobsCreated += 1;
      }
    }
  }

  return {globalEventId, jobsCreated};
}

export async function getLatestVpsJobs(userId: number, vpsNodeId: number) {
  return db
    .select()
    .from(copyExecutionJobs)
    .where(and(eq(copyExecutionJobs.userId, userId), eq(copyExecutionJobs.vpsNodeId, vpsNodeId)))
    .orderBy(desc(copyExecutionJobs.createdAt))
    .limit(200);
}
