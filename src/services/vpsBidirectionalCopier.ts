import crypto from 'crypto';
import {roundToStep} from './riskEngine.ts';

export type VpsRole = 'MASTER' | 'FOLLOWER' | 'MASTER_FOLLOWER' | 'DISABLED';

export type CopyEventKind =
  | 'OPEN'
  | 'PENDING_OPEN'
  | 'MODIFY_SLTP'
  | 'PARTIAL_CLOSE'
  | 'FULL_CLOSE'
  | 'CANCEL_PENDING';

export type OrderKind =
  | 'MARKET'
  | 'BUY_LIMIT'
  | 'SELL_LIMIT'
  | 'BUY_STOP'
  | 'SELL_STOP';

export interface BindingNode {
  accountId: number;
  vpsRole: VpsRole;
  allowedTargets: number[];
  symbolPrefix: string;
  symbolSuffix: string;
  lotMode: string;
  lotValue: number;
  riskPercent: number;
  maxDailyLossPct: number;
  maxDrawdownPct: number;
  maxLot: number;
  minLot: number;
  maxExposurePct: number;
  maxSimultaneousTrades: number;
  isRiskLocked: boolean;
  riskLockReason: string;
}

export interface SymbolMapEntry {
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

export function parseAllowedTargets(jsonStr: string | null | undefined): number[] {
  if (!jsonStr) return [];
  try {
    const arr = JSON.parse(jsonStr);
    if (!Array.isArray(arr)) return [];
    return arr.map(Number).filter((n) => Number.isInteger(n) && n > 0);
  } catch {
    return [];
  }
}

export function canAccountOriginate(role: VpsRole): boolean {
  return role === 'MASTER' || role === 'MASTER_FOLLOWER';
}

export function canAccountReceive(role: VpsRole): boolean {
  return role === 'FOLLOWER' || role === 'MASTER_FOLLOWER';
}

/**
 * Resolves bidirectional targets for a source account among up to 5 VPS-managed accounts.
 * Even when A <-> B are both MASTER_FOLLOWER, anti-loop checks prevent replicated trades
 * from re-triggering outbound copies.
 */
export function resolveBidirectionalTargets(params: {
  sourceAccountId: number;
  bindings: BindingNode[];
  isCopiedOrigin: boolean;
  existingCopiedOnSource?: boolean;
}): {
  allowed: boolean;
  blockedReason?: string;
  targets: BindingNode[];
} {
  const {sourceAccountId, bindings, isCopiedOrigin, existingCopiedOnSource} = params;

  if (isCopiedOrigin || existingCopiedOnSource) {
    return {
      allowed: false,
      blockedReason:
        'ANTI_LOOP_BLOCKED: La operación es una copia replicada y no puede originar nuevas copias.',
      targets: [],
    };
  }

  const source = bindings.find((b) => b.accountId === sourceAccountId);
  if (!source) {
    return {
      allowed: false,
      blockedReason: 'SOURCE_NOT_BOUND_TO_VPS',
      targets: [],
    };
  }

  if (!canAccountOriginate(source.vpsRole)) {
    return {
      allowed: false,
      blockedReason: `ROLE_BLOCKED: Cuenta origen #${sourceAccountId} tiene rol ${source.vpsRole}.`,
      targets: [],
    };
  }

  const explicitSet = new Set(source.allowedTargets);
  const targets = bindings.filter((candidate) => {
    if (candidate.accountId === sourceAccountId) return false;
    if (!canAccountReceive(candidate.vpsRole)) return false;
    if (explicitSet.size > 0) {
      return explicitSet.has(candidate.accountId);
    }
    return false;
  });

  return {
    allowed: true,
    targets,
  };
}

/**
 * Strips source broker prefix/suffix and resolves target broker symbol cleanly
 * (e.g. XAUUSD.raw -> GOLD or XAUUSDm).
 */
export function resolveTargetBrokerSymbol(params: {
  sourceSymbol: string;
  sourceBinding?: Pick<BindingNode, 'accountId' | 'symbolPrefix' | 'symbolSuffix'>;
  targetBinding: Pick<BindingNode, 'accountId' | 'symbolPrefix' | 'symbolSuffix'>;
  mappings: SymbolMapEntry[];
}): {
  canonicalSymbol: string;
  targetSymbol: string;
  spec: {
    contractSize: number;
    digits: number;
    tickValue: number;
    minVolume: number;
    maxVolume: number;
    volumeStep: number;
  };
} {
  const raw = String(params.sourceSymbol || '').trim();
  let stripped = raw;
  const srcPrefix = params.sourceBinding?.symbolPrefix || '';
  const srcSuffix = params.sourceBinding?.symbolSuffix || '';

  if (srcPrefix && stripped.startsWith(srcPrefix)) {
    stripped = stripped.slice(srcPrefix.length);
  }
  if (srcSuffix && stripped.endsWith(srcSuffix)) {
    stripped = stripped.slice(0, stripped.length - srcSuffix.length);
  }

  const strippedUpper = stripped.toUpperCase();
  const rawUpper = raw.toUpperCase();

  // First check explicit canonical/broker mapping for source to find canonical name
  const sourceMap = params.mappings.find(
    (m) =>
      (m.accountId === params.sourceBinding?.accountId || m.accountId === null) &&
      (m.brokerSymbol.toUpperCase() === rawUpper ||
        m.brokerSymbol.toUpperCase() === strippedUpper ||
        m.canonicalSymbol.toUpperCase() === strippedUpper),
  );

  const canonical = sourceMap ? sourceMap.canonicalSymbol.toUpperCase() : strippedUpper;

  // Resolve target account-specific mapping or global mapping
  const targetMap =
    params.mappings.find(
      (m) =>
        m.accountId === params.targetBinding.accountId &&
        (m.canonicalSymbol.toUpperCase() === canonical ||
          m.canonicalSymbol.toUpperCase() === rawUpper),
    ) ??
    params.mappings.find(
      (m) =>
        m.accountId === null &&
        (m.canonicalSymbol.toUpperCase() === canonical ||
          m.canonicalSymbol.toUpperCase() === rawUpper),
    );

  const targetSymbol = targetMap
    ? targetMap.brokerSymbol
    : `${params.targetBinding.symbolPrefix || ''}${stripped}${params.targetBinding.symbolSuffix || ''}`;

  return {
    canonicalSymbol: canonical,
    targetSymbol,
    spec: {
      contractSize: targetMap?.contractSize ?? 100000,
      digits: targetMap?.digits ?? (canonical.includes('JPY') ? 3 : canonical.includes('XAU') ? 2 : 5),
      tickValue: targetMap?.tickValue ?? 1.0,
      minVolume: targetMap?.minVolume ?? 0.01,
      maxVolume: targetMap?.maxVolume ?? 100.0,
      volumeStep: targetMap?.volumeStep ?? 0.01,
    },
  };
}

/**
 * Computes proportional partial close volume for a Follower trade when the Master
 * closes part of a position (or reports remaining volume).
 */
export function calculateProportionalPartialClose(params: {
  sourceVolumeBefore: number;
  sourceRemainingVolume: number;
  targetCurrentVolume: number;
  minVolume: number;
  maxVolume: number;
  volumeStep: number;
}): {
  closeVolume: number;
  expectedRemainingVolume: number;
  isFullCloseFallback: boolean;
} {
  const {
    sourceVolumeBefore,
    sourceRemainingVolume,
    targetCurrentVolume,
    minVolume,
    maxVolume,
    volumeStep,
  } = params;

  if (sourceVolumeBefore <= 0 || sourceRemainingVolume <= 0) {
    return {
      closeVolume: targetCurrentVolume,
      expectedRemainingVolume: 0,
      isFullCloseFallback: true,
    };
  }

  const closedSource = Math.max(0, sourceVolumeBefore - sourceRemainingVolume);
  const ratio = Math.min(1, Math.max(0, closedSource / sourceVolumeBefore));
  if (ratio >= 0.999) {
    return {
      closeVolume: targetCurrentVolume,
      expectedRemainingVolume: 0,
      isFullCloseFallback: true,
    };
  }

  const rawClose = targetCurrentVolume * ratio;
  const closeVolume = roundToStep(
    rawClose,
    volumeStep,
    minVolume,
    Math.min(maxVolume, targetCurrentVolume),
  );
  const remaining = Number(Math.max(0, targetCurrentVolume - closeVolume).toFixed(4));

  if (remaining < minVolume) {
    return {
      closeVolume: targetCurrentVolume,
      expectedRemainingVolume: 0,
      isFullCloseFallback: true,
    };
  }

  return {
    closeVolume,
    expectedRemainingVolume: remaining,
    isFullCloseFallback: false,
  };
}

export function buildGlobalEventId(
  sourceAccountId: number,
  originTradeUid: string,
  eventType: CopyEventKind,
  sequenceKey?: string,
): string {
  const raw = `${sourceAccountId}:${originTradeUid}:${eventType}:${sequenceKey || Date.now()}`;
  return `evt_${crypto.createHash('sha1').update(raw).digest('hex').slice(0, 14)}`;
}

export interface RetryEligibilityResult {
  canRetry: boolean;
  reason: string;
}

/**
 * Ensures safe idempotent retry: never re-send an OPEN order if broker execution
 * was already confirmed or is still processing with an open ticket.
 */
export function evaluateSafeRetryEligibility(job: {
  status: string;
  eventType: string;
  brokerTicket: string;
  existingActiveBrokerTicket?: string;
}): RetryEligibilityResult {
  if (job.status === 'EXECUTED' || job.status === 'RECONCILED') {
    return {
      canRetry: false,
      reason: 'Operación ya confirmada por el broker; reintento bloqueado para evitar duplicados.',
    };
  }
  if (job.status === 'PROCESSING') {
    return {
      canRetry: false,
      reason: 'Operación en curso en el VPS; espera confirmación del broker antes de reintentar.',
    };
  }
  if (
    (job.eventType === 'OPEN' || job.eventType === 'PENDING_OPEN') &&
    (job.brokerTicket.trim().length > 0 || (job.existingActiveBrokerTicket || '').trim().length > 0)
  ) {
    return {
      canRetry: false,
      reason: `Ticket ya confirmado en broker (${job.brokerTicket || job.existingActiveBrokerTicket}); marcada como existente sin duplicar.`,
    };
  }
  return {
    canRetry: true,
    reason: 'Reintento seguro habilitado tras verificación de idempotencia.',
  };
}
