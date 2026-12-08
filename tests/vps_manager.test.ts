import assert from 'node:assert/strict';
import test from 'node:test';
import {
  decryptSecret,
  encryptSecret,
  generateVpsAgentToken,
  hashVpsAgentToken,
} from '../src/lib/cryptoVault.ts';
import {evaluateRiskGuards} from '../src/services/riskEngine.ts';
import {
  buildGlobalEventId,
  calculateProportionalPartialClose,
  evaluateSafeRetryEligibility,
  resolveBidirectionalTargets,
  resolveTargetBrokerSymbol,
  type BindingNode,
} from '../src/services/vpsBidirectionalCopier.ts';
import {evaluateVpsSchedule} from '../src/services/vpsScheduler.ts';

function makeBinding(partial: Partial<BindingNode> & {accountId: number}): BindingNode {
  return {
    accountId: partial.accountId,
    vpsRole: partial.vpsRole ?? 'MASTER_FOLLOWER',
    allowedTargets: partial.allowedTargets ?? [],
    symbolPrefix: partial.symbolPrefix ?? '',
    symbolSuffix: partial.symbolSuffix ?? '',
    lotMode: partial.lotMode ?? 'RISK_PERCENT',
    lotValue: partial.lotValue ?? 1,
    riskPercent: partial.riskPercent ?? 1,
    maxDailyLossPct: partial.maxDailyLossPct ?? 3,
    maxDrawdownPct: partial.maxDrawdownPct ?? 8,
    maxLot: partial.maxLot ?? 25,
    minLot: partial.minLot ?? 0.01,
    maxExposurePct: partial.maxExposurePct ?? 5,
    maxSimultaneousTrades: partial.maxSimultaneousTrades ?? 5,
    isRiskLocked: partial.isRiskLocked ?? false,
    riskLockReason: partial.riskLockReason ?? '',
  };
}

test('CryptoVault encrypts and decrypts VPS credentials with AES-256-GCM and verifies agent tokens', () => {
  const payload = JSON.stringify({username: 'Administrator', password: 'SuperSecretVpsPassword!23'});
  const sealed = encryptSecret(payload);
  assert.ok(!sealed.includes('SuperSecretVpsPassword!23'));
  const parsed = JSON.parse(sealed);
  assert.equal(parsed.v, 1);

  const opened = decryptSecret(sealed);
  assert.equal(opened, payload);

  const token = generateVpsAgentToken();
  assert.ok(token.raw.startsWith('tcc_vps_'));
  assert.equal(hashVpsAgentToken(token.raw), token.hash);
  assert.equal(token.prefix, token.raw.slice(0, 14));
});

test('5-account Bidirectional Copier routes A <-> B cleanly and blocks anti-loop re-broadcasting', () => {
  const bindings: BindingNode[] = [
    makeBinding({accountId: 1, vpsRole: 'MASTER_FOLLOWER', allowedTargets: [2, 3]}),
    makeBinding({accountId: 2, vpsRole: 'MASTER_FOLLOWER', allowedTargets: [1, 4]}),
    makeBinding({accountId: 3, vpsRole: 'FOLLOWER', allowedTargets: []}),
    makeBinding({accountId: 4, vpsRole: 'FOLLOWER', allowedTargets: []}),
    makeBinding({accountId: 5, vpsRole: 'DISABLED', allowedTargets: [1, 2]}),
  ];

  // Originating from Account 1 reaches 2 and 3, never 1 or 5
  const from1 = resolveBidirectionalTargets({
    sourceAccountId: 1,
    bindings,
    isCopiedOrigin: false,
  });
  assert.equal(from1.allowed, true);
  assert.deepEqual(
    from1.targets.map((t) => t.accountId),
    [2, 3],
  );

  // Originating from Account 2 reaches 1 and 4 (bidirectional with 1)
  const from2 = resolveBidirectionalTargets({
    sourceAccountId: 2,
    bindings,
    isCopiedOrigin: false,
  });
  assert.equal(from2.allowed, true);
  assert.deepEqual(
    from2.targets.map((t) => t.accountId),
    [1, 4],
  );

  // Anti-loop protection blocks a replicated trade on Account 2 from firing back to Account 1 or 4
  const loopBlocked = resolveBidirectionalTargets({
    sourceAccountId: 2,
    bindings,
    isCopiedOrigin: true,
  });
  assert.equal(loopBlocked.allowed, false);
  assert.ok(loopBlocked.blockedReason?.includes('ANTI_LOOP_BLOCKED'));
  assert.equal(loopBlocked.targets.length, 0);

  // Follower-only Account 3 cannot originate copies
  const followerOrigin = resolveBidirectionalTargets({
    sourceAccountId: 3,
    bindings,
    isCopiedOrigin: false,
  });
  assert.equal(followerOrigin.allowed, false);
  assert.ok(followerOrigin.blockedReason?.includes('ROLE_BLOCKED'));

  // Disabled Account 5 cannot originate copies
  const disabledOrigin = resolveBidirectionalTargets({
    sourceAccountId: 5,
    bindings,
    isCopiedOrigin: false,
  });
  assert.equal(disabledOrigin.allowed, false);
});

test('Broker symbol mapping strips prefixes/suffixes and maps account-specific tickers', () => {
  const res = resolveTargetBrokerSymbol({
    sourceSymbol: 'XAUUSD.raw',
    sourceBinding: {accountId: 1, symbolPrefix: '', symbolSuffix: '.raw'},
    targetBinding: {accountId: 2, symbolPrefix: '', symbolSuffix: 'm'},
    mappings: [
      {
        accountId: 2,
        canonicalSymbol: 'XAUUSD',
        brokerSymbol: 'GOLD',
        contractSize: 100,
        digits: 2,
        tickValue: 1,
        minVolume: 0.01,
        maxVolume: 50,
        volumeStep: 0.01,
      },
    ],
  });
  assert.equal(res.canonicalSymbol, 'XAUUSD');
  assert.equal(res.targetSymbol, 'GOLD');

  // Fallback prefix/suffix translation when no explicit mapping exists
  const fallbackRes = resolveTargetBrokerSymbol({
    sourceSymbol: 'pro.EURUSD.raw',
    sourceBinding: {accountId: 1, symbolPrefix: 'pro.', symbolSuffix: '.raw'},
    targetBinding: {accountId: 3, symbolPrefix: '', symbolSuffix: '_m'},
    mappings: [],
  });
  assert.equal(fallbackRes.canonicalSymbol, 'EURUSD');
  assert.equal(fallbackRes.targetSymbol, 'EURUSD_m');
});

test('Proportional Partial Close scales follower close volume and triggers full close below minVolume', () => {
  // Master had 2.00 lots, closed 1.00 lot (1.00 remaining = 50% closed); follower has 0.60 lots -> close 0.30 lots
  const half = calculateProportionalPartialClose({
    sourceVolumeBefore: 2.0,
    sourceRemainingVolume: 1.0,
    targetCurrentVolume: 0.6,
    minVolume: 0.01,
    maxVolume: 50,
    volumeStep: 0.01,
  });
  assert.equal(half.isFullCloseFallback, false);
  assert.equal(half.closeVolume, 0.3);
  assert.equal(half.expectedRemainingVolume, 0.3);

  // If remaining follower volume drops below broker minVolume (0.01), fallback to full close
  const tiny = calculateProportionalPartialClose({
    sourceVolumeBefore: 1.0,
    sourceRemainingVolume: 0.5,
    targetCurrentVolume: 0.01,
    minVolume: 0.01,
    maxVolume: 50,
    volumeStep: 0.01,
  });
  assert.equal(tiny.isFullCloseFallback, true);
  assert.equal(tiny.closeVolume, 0.01);
  assert.equal(tiny.expectedRemainingVolume, 0);
});

test('Safe idempotent retry prevents duplicate OPEN execution when brokerTicket already exists', () => {
  const alreadyOpen = evaluateSafeRetryEligibility({
    status: 'FAILED',
    eventType: 'OPEN',
    brokerTicket: '8829103',
  });
  assert.equal(alreadyOpen.canRetry, false);

  const duplicateInTarget = evaluateSafeRetryEligibility({
    status: 'TIMED_OUT',
    eventType: 'PENDING_OPEN',
    brokerTicket: '',
    existingActiveBrokerTicket: '9912311',
  });
  assert.equal(duplicateInTarget.canRetry, false);

  const processing = evaluateSafeRetryEligibility({
    status: 'PROCESSING',
    eventType: 'OPEN',
    brokerTicket: '',
  });
  assert.equal(processing.canRetry, false);

  const safeRetry = evaluateSafeRetryEligibility({
    status: 'FAILED',
    eventType: 'OPEN',
    brokerTicket: '',
  });
  assert.equal(safeRetry.canRetry, true);

  const eventIdA = buildGlobalEventId(1, 'uid_123', 'OPEN', 'seq1');
  const eventIdB = buildGlobalEventId(1, 'uid_123', 'OPEN', 'seq1');
  assert.equal(eventIdA, eventIdB);
  assert.ok(eventIdA.startsWith('evt_'));
});

test('DST-aware Trading Schedule enforces windows, holidays, manual overrides, and preserves SL/TP lifecycle sync', () => {
  const rules = [
    {
      name: 'Sesión NY',
      timezone: 'America/New_York',
      daysOfWeekJson: '[1,2,3,4,5]',
      startTime: '08:00',
      endTime: '16:00',
      isActive: true,
      closePositionsOnEnd: false,
    },
  ];

  // Winter EST (UTC-5): 13:30 UTC = 08:30 America/New_York (Monday Dec 7, 2026) -> RUNNING
  const winterInside = evaluateVpsSchedule({
    scheduleMode: 'AUTO',
    manualCopyState: 'ACTIVE',
    closeOnSessionEnd: false,
    rules,
    exceptions: [],
    now: new Date('2026-12-07T13:30:00Z'),
  });
  assert.equal(winterInside.effectiveState, 'RUNNING');
  assert.equal(winterInside.allowNewCopies, true);
  assert.equal(winterInside.allowLifecycleSync, true);

  // Winter EST outside hours: 22:00 UTC = 17:00 America/New_York -> PAUSED_NEW (new copies blocked, SL/TP & closes preserved)
  const winterOutside = evaluateVpsSchedule({
    scheduleMode: 'AUTO',
    manualCopyState: 'ACTIVE',
    closeOnSessionEnd: false,
    rules,
    exceptions: [],
    now: new Date('2026-12-07T22:00:00Z'),
  });
  assert.equal(winterOutside.effectiveState, 'PAUSED_NEW');
  assert.equal(winterOutside.allowNewCopies, false);
  assert.equal(winterOutside.allowLifecycleSync, true);
  assert.equal(winterOutside.shouldCloseOnSessionEnd, false);

  // Summer EDT (UTC-4): 12:30 UTC = 08:30 America/New_York (Monday Jul 6, 2026) -> RUNNING automatically via DST
  const summerInside = evaluateVpsSchedule({
    scheduleMode: 'AUTO',
    manualCopyState: 'ACTIVE',
    closeOnSessionEnd: false,
    rules,
    exceptions: [],
    now: new Date('2026-07-06T12:30:00Z'),
  });
  assert.equal(summerInside.effectiveState, 'RUNNING');
  assert.equal(summerInside.allowNewCopies, true);
  assert.equal(summerInside.localTime, '08:30');

  // Holiday block overrides weekly rule while still allowing SL/TP/close lifecycle sync
  const holiday = evaluateVpsSchedule({
    scheduleMode: 'AUTO',
    manualCopyState: 'ACTIVE',
    closeOnSessionEnd: false,
    rules,
    exceptions: [
      {
        exceptionDate: '2026-12-07',
        exceptionType: 'HOLIDAY_BLOCK',
        startTime: '00:00',
        endTime: '23:59',
        note: 'Bank Holiday',
      },
    ],
    now: new Date('2026-12-07T14:00:00Z'),
  });
  assert.equal(holiday.effectiveState, 'PAUSED_NEW');
  assert.equal(holiday.allowNewCopies, false);
  assert.equal(holiday.allowLifecycleSync, true);

  // Custom special window inside holiday/after-hours
  const customWin = evaluateVpsSchedule({
    scheduleMode: 'AUTO',
    manualCopyState: 'ACTIVE',
    closeOnSessionEnd: false,
    rules,
    exceptions: [
      {
        exceptionDate: '2026-12-07',
        exceptionType: 'CUSTOM_WINDOW',
        startTime: '18:00',
        endTime: '20:00',
        note: 'FOMC Special',
      },
    ],
    now: new Date('2026-12-07T23:30:00Z'), // 18:30 NY
  });
  assert.equal(customWin.effectiveState, 'RUNNING');
  assert.equal(customWin.allowNewCopies, true);

  // Overnight wrap (22:00 -> 06:00) carried into Saturday 02:00 from Friday 22:00
  const overnight = evaluateVpsSchedule({
    scheduleMode: 'AUTO',
    manualCopyState: 'ACTIVE',
    closeOnSessionEnd: false,
    rules: [
      {
        name: 'Asia Overnight',
        timezone: 'UTC',
        daysOfWeekJson: '[5]',
        startTime: '22:00',
        endTime: '06:00',
        isActive: true,
        closePositionsOnEnd: false,
      },
    ],
    exceptions: [],
    now: new Date('2026-12-05T02:00:00Z'), // Saturday 02:00 UTC
  });
  assert.equal(overnight.effectiveState, 'RUNNING');
  assert.equal(overnight.allowNewCopies, true);

  // Manual overrides: PAUSED_NEW keeps lifecycle sync, STOPPED stops everything
  const manualPause = evaluateVpsSchedule({
    scheduleMode: 'MANUAL',
    manualCopyState: 'PAUSED_NEW',
    closeOnSessionEnd: false,
    rules,
    exceptions: [],
  });
  assert.equal(manualPause.effectiveState, 'PAUSED_NEW');
  assert.equal(manualPause.allowNewCopies, false);
  assert.equal(manualPause.allowLifecycleSync, true);

  const manualStop = evaluateVpsSchedule({
    scheduleMode: 'MANUAL',
    manualCopyState: 'STOPPED',
    closeOnSessionEnd: false,
    rules,
    exceptions: [],
  });
  assert.equal(manualStop.effectiveState, 'STOPPED');
  assert.equal(manualStop.allowNewCopies, false);
  assert.equal(manualStop.allowLifecycleSync, false);
});

test('Independent per-account Risk Isolation locks only the breaching account without blocking others', () => {
  const baseProfile = {
    riskMode: 'PERCENT',
    riskPercent: 1,
    fixedRiskAmount: 100,
    lotMultiplier: 1,
    calcBasis: 'EQUITY',
    maxDailyLossPct: 3,
    maxWeeklyLossPct: 6,
    maxMonthlyLossPct: 10,
    maxTotalDrawdownPct: 8,
    maxOpenRiskPct: 5,
    maxSimultaneousTrades: 5,
    maxTradesPerDay: 20,
    maxLot: 25,
    minLot: 0.01,
    requireStopLoss: false,
    marginProtection: true,
    lockMode: 'HARD_LOCK',
    isLocked: false,
    lockReason: '',
  };

  // Account A breaches 3% daily loss
  const guardA = evaluateRiskGuards({
    account: {
      id: 1,
      customName: 'Account A',
      balance: 10000,
      equity: 9650,
      marginUsed: 0,
      marginFree: 9650,
      dailyPnl: -350,
      currentDrawdownPct: 3.5,
      openPositionsCount: 0,
    },
    riskProfile: baseProfile,
    openTrades: [],
    todayTradesCount: 2,
    weeklyPnl: -350,
    monthlyPnl: -350,
    candidateSymbol: 'EURUSD',
    candidateVolume: 0.2,
    candidateStopLoss: 1.095,
    candidateOpenPrice: 1.1,
  });

  // Account B remains healthy and unaffected
  const guardB = evaluateRiskGuards({
    account: {
      id: 2,
      customName: 'Account B',
      balance: 10000,
      equity: 10200,
      marginUsed: 0,
      marginFree: 10200,
      dailyPnl: 200,
      currentDrawdownPct: 0,
      openPositionsCount: 0,
    },
    riskProfile: baseProfile,
    openTrades: [],
    todayTradesCount: 1,
    weeklyPnl: 200,
    monthlyPnl: 200,
    candidateSymbol: 'EURUSD',
    candidateVolume: 0.2,
    candidateStopLoss: 1.095,
    candidateOpenPrice: 1.1,
  });

  assert.equal(guardA.allowed, false);
  assert.equal(guardA.lockTriggered, 'HARD_LOCK');
  assert.equal(guardB.allowed, true);
  assert.equal(guardB.lockTriggered, undefined);
});
