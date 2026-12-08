import crypto from 'crypto';
import {and, eq, or} from 'drizzle-orm';
import {db} from '../db/index.ts';
import {
  copierCommands,
  copierGlobalState,
  copierRoutes,
  executionEvents,
  mt5Accounts,
  notifications,
  riskProfiles,
  symbolMappings,
  trades,
} from '../db/schema.ts';
import {assertLeaseAuthority} from './executionManager.ts';
import {calculatePositionVolume, evaluateRiskGuards} from './riskEngine.ts';

export interface RouteEdge {
  masterAccountId: number;
  slaveAccountId: number;
  isActive: boolean;
}

/**
 * Prevents cyclic copy loops (e.g. A -> B -> A or A -> B -> C -> A).
 */
export function wouldCreateCycle(
  existingRoutes: RouteEdge[],
  newMasterId: number,
  newSlaveId: number,
): boolean {
  if (newMasterId === newSlaveId) return true;

  const adj = new Map<number, number[]>();
  for (const r of existingRoutes) {
    if (!r.isActive) continue;
    const list = adj.get(r.masterAccountId) ?? [];
    list.push(r.slaveAccountId);
    adj.set(r.masterAccountId, list);
  }
  const masterList = adj.get(newMasterId) ?? [];
  masterList.push(newSlaveId);
  adj.set(newMasterId, masterList);

  // Check if newMasterId is reachable from newSlaveId
  const visited = new Set<number>();
  const queue = [newSlaveId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current === newMasterId) return true;
    if (visited.has(current)) continue;
    visited.add(current);
    for (const next of adj.get(current) ?? []) {
      if (!visited.has(next)) queue.push(next);
    }
  }
  return false;
}

export async function processMasterTradeEvent(params: {
  userId: number;
  sourceAccount: typeof mt5Accounts.$inferSelect;
  eventType:
    | 'ORDER_OPEN'
    | 'ORDER_CLOSE'
    | 'MODIFY_SL'
    | 'MODIFY_TP'
    | 'PARTIAL_CLOSE'
    | 'PENDING_MODIFY'
    | 'PENDING_CANCEL';
  originTradeUid: string;
  brokerTicket: string;
  symbol: string;
  direction: 'BUY' | 'SELL';
  volume: number;
  openPrice: number;
  closePrice?: number | null;
  stopLoss?: number | null;
  takeProfit?: number | null;
  profit?: number;
  commission?: number;
  swap?: number;
  strategyTag?: string;
  isCopiedOrigin?: boolean;
  claimedEnv?: 'PC' | 'VPS';
  fencingToken?: number;
  broadcast?: (userId: number, event: string, payload: unknown) => void;
}) {
  const traceId = `tr_${crypto.randomUUID().slice(0, 12)}`;
  const {
    userId,
    sourceAccount,
    eventType,
    originTradeUid,
    brokerTicket,
    symbol,
    direction,
    volume,
    openPrice,
    closePrice,
    stopLoss,
    takeProfit,
    profit = 0,
    commission = 0,
    swap = 0,
    strategyTag = '',
    isCopiedOrigin = false,
    claimedEnv,
    fencingToken,
    broadcast,
  } = params;

  const normalizedSl = stopLoss !== undefined && stopLoss !== null && Number(stopLoss) > 0
    ? Number(stopLoss)
    : null;
  const normalizedTp = takeProfit !== undefined && takeProfit !== null && Number(takeProfit) > 0
    ? Number(takeProfit)
    : null;

  // Anti-loop protection: a replicated trade can NEVER trigger outbound copying
  if (isCopiedOrigin) {
    const [evt] = await db
      .insert(executionEvents)
      .values({
        userId,
        traceId,
        eventType: 'DUPLICATE_BLOCKED',
        sourceAccountId: sourceAccount.id,
        originTradeUid,
        status: 'BLOCKED',
        details: 'Ciclo evitado: la operación marcada como replicada no puede originar nuevas copias.',
      })
      .returning();
    broadcast?.(userId, 'execution:event', evt);
    return {traceId, replicatedCount: 0, blockedReason: 'COPY_LOOP_PREVENTED'};
  }

  // Verify Single Active Executor lease if agent provided environment & fencing token
  if (claimedEnv && typeof fencingToken === 'number') {
    const authCheck = await assertLeaseAuthority(
      sourceAccount.id,
      claimedEnv,
      fencingToken,
    );
    if (!authCheck.authorized) {
      const [evt] = await db
        .insert(executionEvents)
        .values({
          userId,
          traceId,
          eventType,
          sourceAccountId: sourceAccount.id,
          originTradeUid,
          status: 'BLOCKED',
          errorMessage: authCheck.reason,
        })
        .returning();
      broadcast?.(userId, 'execution:event', evt);
      return {traceId, replicatedCount: 0, blockedReason: authCheck.reason};
    }
  }

  // Find or create Master trade row (also matches brokerTicket in case heartbeat registered it first)
  const existingMaster = await db
    .select()
    .from(trades)
    .where(
      and(
        eq(trades.accountId, sourceAccount.id),
        or(
          eq(trades.originTradeUid, originTradeUid),
          eq(trades.brokerTicket, brokerTicket),
        ),
      ),
    );

  let masterTradeId: number;

  if (eventType === 'ORDER_OPEN') {
    if (existingMaster.length > 0) {
      masterTradeId = existingMaster[0].id;
      await db
        .update(trades)
        .set({
          originTradeUid,
          brokerTicket: brokerTicket || existingMaster[0].brokerTicket,
          stopLoss: normalizedSl ?? existingMaster[0].stopLoss,
          takeProfit: normalizedTp ?? existingMaster[0].takeProfit,
          updatedAt: new Date(),
        })
        .where(eq(trades.id, masterTradeId));
    } else {
      const inserted = await db
        .insert(trades)
        .values({
          userId,
          accountId: sourceAccount.id,
          originTradeUid,
          brokerTicket,
          symbol,
          direction,
          volume,
          openPrice,
          stopLoss: normalizedSl,
          takeProfit: normalizedTp,
          commission,
          swap,
          profit,
          status: 'OPEN',
          copyStatus: 'ORIGIN',
          strategyTag,
        })
        .returning();

      masterTradeId = inserted[0].id;
      broadcast?.(userId, 'trade:created', inserted[0]);
    }
  } else {
    if (existingMaster.length === 0) {
      const inserted = await db
        .insert(trades)
        .values({
          userId,
          accountId: sourceAccount.id,
          originTradeUid,
          brokerTicket,
          symbol,
          direction,
          volume,
          openPrice,
          closePrice: closePrice ?? null,
          stopLoss: normalizedSl,
          takeProfit: normalizedTp,
          commission,
          swap,
          profit,
          status: eventType === 'ORDER_CLOSE' ? 'CLOSED' : 'OPEN',
          copyStatus: 'ORIGIN',
          strategyTag,
          closedAt: eventType === 'ORDER_CLOSE' ? new Date() : null,
        })
        .returning();
      masterTradeId = inserted[0].id;
    } else {
      masterTradeId = existingMaster[0].id;
      const updates: Partial<typeof trades.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (eventType === 'ORDER_CLOSE') {
        updates.status = 'CLOSED';
        updates.closePrice = closePrice ?? openPrice;
        updates.profit = profit;
        updates.commission = commission;
        updates.swap = swap;
        updates.closedAt = new Date();
      } else if (eventType === 'MODIFY_SL') {
        updates.stopLoss = normalizedSl;
      } else if (eventType === 'MODIFY_TP') {
        updates.takeProfit = normalizedTp;
      } else if (eventType === 'PARTIAL_CLOSE') {
        updates.volume = volume;
        updates.profit = profit;
      } else if (eventType === 'PENDING_CANCEL') {
        updates.status = 'CANCELLED';
        updates.closedAt = new Date();
      }
      const [updated] = await db
        .update(trades)
        .set(updates)
        .where(eq(trades.id, masterTradeId))
        .returning();
      broadcast?.(userId, 'trade:updated', updated);
    }
  }

  // Check global copier pause / emergency stop
  const [globalState] = await db
    .select()
    .from(copierGlobalState)
    .where(eq(copierGlobalState.userId, userId));

  if (globalState?.isPaused || globalState?.emergencyStopped) {
    const [evt] = await db
      .insert(executionEvents)
      .values({
        userId,
        traceId,
        eventType,
        sourceAccountId: sourceAccount.id,
        originTradeUid,
        status: 'BLOCKED',
        details: globalState.emergencyStopped
          ? 'Copiador detenido por botón de emergencia.'
          : 'Copiador pausado globalmente.',
      })
      .returning();
    broadcast?.(userId, 'execution:event', evt);
    return {traceId, replicatedCount: 0, blockedReason: 'COPIER_PAUSED'};
  }

  // Fetch active routes for this Master
  const routes = await db
    .select()
    .from(copierRoutes)
    .where(
      and(
        eq(copierRoutes.userId, userId),
        eq(copierRoutes.masterAccountId, sourceAccount.id),
        eq(copierRoutes.isActive, true),
        eq(copierRoutes.isPaused, false),
      ),
    );

  const mappings = await db
    .select()
    .from(symbolMappings)
    .where(eq(symbolMappings.userId, userId));

  let replicatedCount = 0;

  for (const route of routes) {
    if (route.directionFilter === 'BUY_ONLY' && direction !== 'BUY') continue;
    if (route.directionFilter === 'SELL_ONLY' && direction !== 'SELL') continue;
    if (
      route.symbolFilter.trim() &&
      !route.symbolFilter
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .includes(symbol.toUpperCase())
    ) {
      continue;
    }
    if (route.strategyFilter.trim() && route.strategyFilter !== strategyTag) {
      continue;
    }

    const [slave] = await db
      .select()
      .from(mt5Accounts)
      .where(eq(mt5Accounts.id, route.slaveAccountId));

    if (!slave || !slave.isActive) continue;

    // Resolve Symbol Mapping for Slave
    const slaveMapping =
      mappings.find(
        (m) =>
          m.accountId === slave.id &&
          (m.canonicalSymbol.toUpperCase() === symbol.toUpperCase() ||
            m.brokerSymbol.toUpperCase() === symbol.toUpperCase()),
      ) ??
      mappings.find(
        (m) =>
          m.accountId === null &&
          (m.canonicalSymbol.toUpperCase() === symbol.toUpperCase() ||
            m.brokerSymbol.toUpperCase() === symbol.toUpperCase()),
      );

    const targetSymbol = slaveMapping ? slaveMapping.brokerSymbol : symbol;
    const spec = {
      contractSize: slaveMapping?.contractSize ?? 100000,
      digits: slaveMapping?.digits ?? 5,
      tickValue: slaveMapping?.tickValue ?? 1.0,
      minVolume: slaveMapping?.minVolume ?? 0.01,
      maxVolume: slaveMapping?.maxVolume ?? 100,
      volumeStep: slaveMapping?.volumeStep ?? 0.01,
    };

    const [slaveRisk] = await db
      .select()
      .from(riskProfiles)
      .where(eq(riskProfiles.accountId, slave.id));

    if (eventType === 'ORDER_OPEN') {
      // Idempotency guard per slave (prevents duplicate execution even if heartbeat + event both fire)
      const existingSlave = await db
        .select()
        .from(trades)
        .where(
          and(
            eq(trades.accountId, slave.id),
            eq(trades.originTradeUid, originTradeUid),
          ),
        );
      if (existingSlave.length > 0) continue;

      const calc = slaveRisk
        ? calculatePositionVolume({
            account: slave,
            riskProfile: slaveRisk,
            symbolSpec: spec,
            entryPrice: openPrice,
            stopLossPrice: normalizedSl,
            masterLot: volume,
            masterBalance: sourceAccount.balance,
            masterEquity: sourceAccount.equity,
            routeLotMode: route.lotMode,
            routeLotValue: route.lotValue,
          })
        : {volume, riskAmount: 0};

      if (slaveRisk) {
        const slaveOpenTrades = await db
          .select()
          .from(trades)
          .where(and(eq(trades.accountId, slave.id), eq(trades.status, 'OPEN')));

        const todayStart = new Date();
        todayStart.setHours(0, 0, 0, 0);
        const allSlaveTrades = await db
          .select()
          .from(trades)
          .where(eq(trades.accountId, slave.id));
        const todayCount = allSlaveTrades.filter(
          (t) => new Date(t.openedAt) >= todayStart,
        ).length;

        const guard = evaluateRiskGuards({
          account: slave,
          riskProfile: slaveRisk,
          openTrades: slaveOpenTrades,
          todayTradesCount: todayCount,
          weeklyPnl: slave.dailyPnl,
          monthlyPnl: slave.cumulativePnl,
          candidateSymbol: targetSymbol,
          candidateVolume: calc.volume,
          candidateStopLoss: normalizedSl,
          candidateOpenPrice: openPrice,
        });

        if (!guard.allowed) {
          if (guard.lockTriggered) {
            await db
              .update(riskProfiles)
              .set({
                isLocked: true,
                lockReason: guard.reason ?? 'Límite de riesgo alcanzado',
                updatedAt: new Date(),
              })
              .where(eq(riskProfiles.id, slaveRisk.id));
          }

          const [evt] = await db
            .insert(executionEvents)
            .values({
              userId,
              traceId,
              eventType: 'RISK_LOCK',
              sourceAccountId: sourceAccount.id,
              targetAccountId: slave.id,
              originTradeUid,
              status: 'BLOCKED',
              errorMessage: guard.reason ?? 'Bloqueado por Risk Engine',
            })
            .returning();

          const [notif] = await db
            .insert(notifications)
            .values({
              userId,
              category: 'RISK',
              severity: 'CRITICAL',
              title: `Copia bloqueada en ${slave.customName}`,
              message: guard.reason ?? 'Límite de riesgo excedido.',
              channels: 'IN_APP,PUSH',
            })
            .returning();

          broadcast?.(userId, 'execution:event', evt);
          broadcast?.(userId, 'notification:created', notif);
          continue;
        }
      }

      const [copiedTrade] = await db
        .insert(trades)
        .values({
          userId,
          accountId: slave.id,
          originTradeUid,
          parentTradeId: masterTradeId,
          brokerTicket: `PENDING_AGENT_${traceId}`,
          symbol: targetSymbol,
          direction,
          volume: calc.volume,
          openPrice,
          stopLoss: normalizedSl,
          takeProfit: normalizedTp,
          status: 'PENDING',
          copyStatus: 'COPIED',
          strategyTag,
        })
        .returning();

      await db.insert(copierCommands).values({
        userId,
        accountId: slave.id,
        tradeId: copiedTrade.id,
        action: 'OPEN',
        originTradeUid,
        targetTicket: '',
        symbol: targetSymbol,
        direction,
        volume: calc.volume,
        stopLoss: normalizedSl,
        takeProfit: normalizedTp,
        status: 'PENDING',
      });

      const [evt] = await db
        .insert(executionEvents)
        .values({
          userId,
          traceId,
          eventType: 'ORDER_OPEN',
          sourceAccountId: sourceAccount.id,
          targetAccountId: slave.id,
          originTradeUid,
          status: 'DISPATCHED',
          details: `Instrucción ${direction} ${calc.volume} ${targetSymbol} encolada para agente ${slave.executionEnv}.`,
        })
        .returning();

      broadcast?.(userId, 'trade:created', copiedTrade);
      broadcast?.(userId, 'execution:event', evt);
      replicatedCount += 1;
    } else {
      // Propagate close / SL / TP / partial close / cancel to slave copied trades
      const slaveTrades = await db
        .select()
        .from(trades)
        .where(
          and(
            eq(trades.accountId, slave.id),
            eq(trades.originTradeUid, originTradeUid),
          ),
        );

      for (const st of slaveTrades) {
        if (st.status === 'CLOSED' || st.status === 'CANCELLED') continue;

        const updates: Partial<typeof trades.$inferInsert> = {
          updatedAt: new Date(),
        };
        let commandAction: 'CLOSE' | 'PARTIAL_CLOSE' | 'MODIFY' | null = null;
        let commandVolume = st.volume;
        let commandSl = st.stopLoss;
        let commandTp = st.takeProfit;

        if (eventType === 'ORDER_CLOSE' || eventType === 'PENDING_CANCEL') {
          updates.status = eventType === 'PENDING_CANCEL' ? 'CANCELLED' : 'CLOSED';
          updates.closePrice = closePrice ?? openPrice;
          updates.closedAt = new Date();
          commandAction = 'CLOSE';
        } else if (eventType === 'MODIFY_SL') {
          updates.stopLoss = normalizedSl;
          commandSl = normalizedSl;
          commandAction = 'MODIFY';
        } else if (eventType === 'MODIFY_TP') {
          updates.takeProfit = normalizedTp;
          commandTp = normalizedTp;
          commandAction = 'MODIFY';
        } else if (eventType === 'PARTIAL_CLOSE') {
          const delta = Math.max(0.01, Number((st.volume - volume).toFixed(4)));
          updates.volume = volume;
          commandVolume = delta;
          commandAction = 'PARTIAL_CLOSE';
        }

        const [updatedSlave] = await db
          .update(trades)
          .set(updates)
          .where(eq(trades.id, st.id))
          .returning();

        if (commandAction) {
          // If original OPEN command wasn't even picked up yet and master closed/cancelled it, cancel OPEN command too
          if (commandAction === 'CLOSE' && st.status === 'PENDING') {
            await db
              .update(copierCommands)
              .set({status: 'ACKED', ackedAt: new Date(), errorMessage: 'Cancelled before execution'})
              .where(
                and(
                  eq(copierCommands.tradeId, st.id),
                  eq(copierCommands.action, 'OPEN'),
                  eq(copierCommands.status, 'PENDING'),
                ),
              );
          } else {
            await db.insert(copierCommands).values({
              userId,
              accountId: slave.id,
              tradeId: st.id,
              action: commandAction,
              originTradeUid,
              targetTicket: st.brokerTicket.startsWith('PENDING_AGENT_') ? '' : st.brokerTicket,
              symbol: st.symbol,
              direction: st.direction,
              volume: commandVolume,
              stopLoss: commandSl,
              takeProfit: commandTp,
              status: 'PENDING',
            });
          }
        }

        const [evt] = await db
          .insert(executionEvents)
          .values({
            userId,
            traceId,
            eventType,
            sourceAccountId: sourceAccount.id,
            targetAccountId: slave.id,
            originTradeUid,
            status: 'DISPATCHED',
            details: `Sincronización ${eventType} enviada a ${slave.customName}.`,
          })
          .returning();

        broadcast?.(userId, 'trade:updated', updatedSlave);
        broadcast?.(userId, 'execution:event', evt);
        replicatedCount += 1;
      }
    }
  }

  return {traceId, replicatedCount};
}
