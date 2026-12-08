import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAccountPerformanceCurves,
  computePortfolioTotals,
} from '../src/lib/portfolioMath.ts';
import {computeDeterministicAnalytics} from '../src/services/analyticsEngine.ts';
import {wouldCreateCycle} from '../src/services/copierEngine.ts';
import {
  calculatePositionVolume,
  evaluateRiskGuards,
  simulateRiskScenarios,
} from '../src/services/riskEngine.ts';

test('Trade Copier cycle detection prevents infinite copy loops', () => {
  const routes = [
    {masterAccountId: 1, slaveAccountId: 2, isActive: true},
    {masterAccountId: 2, slaveAccountId: 3, isActive: true},
  ];
  assert.equal(wouldCreateCycle(routes, 3, 1), true);
  assert.equal(wouldCreateCycle(routes, 1, 1), true);
  assert.equal(wouldCreateCycle(routes, 1, 4), false);
});

test('Risk Engine calculates deterministic lot sizing from equity and SL distance', () => {
  const res = calculatePositionVolume({
    account: {
      id: 1,
      customName: 'FTMO 100K',
      balance: 100000,
      equity: 100000,
      marginUsed: 0,
      marginFree: 100000,
      dailyPnl: 0,
      currentDrawdownPct: 0,
      openPositionsCount: 0,
    },
    riskProfile: {
      riskMode: 'PERCENT',
      riskPercent: 1.0,
      fixedRiskAmount: 500,
      lotMultiplier: 1,
      calcBasis: 'EQUITY',
      maxDailyLossPct: 4,
      maxWeeklyLossPct: 8,
      maxMonthlyLossPct: 12,
      maxTotalDrawdownPct: 10,
      maxOpenRiskPct: 5,
      maxSimultaneousTrades: 5,
      maxTradesPerDay: 10,
      maxLot: 50,
      minLot: 0.01,
      requireStopLoss: true,
      marginProtection: true,
      lockMode: 'SOFT_LOCK',
      isLocked: false,
      lockReason: '',
    },
    symbolSpec: {
      contractSize: 100000,
      digits: 5,
      tickValue: 1,
      minVolume: 0.01,
      maxVolume: 50,
      volumeStep: 0.01,
    },
    entryPrice: 1.10000,
    stopLossPrice: 1.09500, // 500 points -> 500 * $1 = $500 risk/lot -> $1000 / $500 = 2.00 lots
    masterLot: 1.0,
    routeLotMode: 'RISK_PERCENT',
    routeLotValue: 1.0,
  });

  assert.equal(res.volume, 2.0);
  assert.equal(res.riskAmount, 1000);
});

test('Risk Engine triggers Soft/Hard Lock on daily loss breach and enforces mandatory SL', () => {
  const guard = evaluateRiskGuards({
    account: {
      id: 1,
      customName: 'Account A',
      balance: 10000,
      equity: 9650,
      marginUsed: 0,
      marginFree: 9650,
      dailyPnl: -350, // 3.5% daily loss
      currentDrawdownPct: 3.5,
      openPositionsCount: 0,
    },
    riskProfile: {
      riskMode: 'PERCENT',
      riskPercent: 1,
      fixedRiskAmount: 100,
      lotMultiplier: 1,
      calcBasis: 'EQUITY',
      maxDailyLossPct: 3.0,
      maxWeeklyLossPct: 6,
      maxMonthlyLossPct: 10,
      maxTotalDrawdownPct: 10,
      maxOpenRiskPct: 4,
      maxSimultaneousTrades: 5,
      maxTradesPerDay: 10,
      maxLot: 10,
      minLot: 0.01,
      requireStopLoss: true,
      marginProtection: true,
      lockMode: 'HARD_LOCK',
      isLocked: false,
      lockReason: '',
    },
    openTrades: [],
    todayTradesCount: 1,
    weeklyPnl: -350,
    monthlyPnl: -350,
    candidateSymbol: 'EURUSD',
    candidateVolume: 0.5,
    candidateStopLoss: 1.095,
    candidateOpenPrice: 1.1,
  });

  assert.equal(guard.allowed, false);
  assert.equal(guard.lockTriggered, 'HARD_LOCK');
});

test('Deterministic Analytics and Risk Scenario Simulator match closed trade math', () => {
  const closed = [
    {
      id: 1,
      accountId: 1,
      originTradeUid: 'u1',
      symbol: 'XAUUSD',
      direction: 'BUY',
      volume: 1,
      openPrice: 2600,
      closePrice: 2620,
      stopLoss: 2590,
      commission: -5,
      swap: 0,
      slippagePips: 0.2,
      profit: 205,
      status: 'CLOSED',
      copyStatus: 'ORIGIN',
      strategyTag: 'Trend',
      sessionTag: 'NY',
      openedAt: new Date('2026-12-01T13:00:00Z'),
      closedAt: new Date('2026-12-01T15:00:00Z'),
    },
    {
      id: 2,
      accountId: 1,
      originTradeUid: 'u2',
      symbol: 'XAUUSD',
      direction: 'SELL',
      volume: 1,
      openPrice: 2620,
      closePrice: 2630,
      stopLoss: 2630,
      commission: -5,
      swap: 0,
      slippagePips: 0.1,
      profit: -95,
      status: 'CLOSED',
      copyStatus: 'ORIGIN',
      strategyTag: 'Trend',
      sessionTag: 'NY',
      openedAt: new Date('2026-12-02T13:00:00Z'),
      closedAt: new Date('2026-12-02T15:00:00Z'),
    },
  ];

  const stats = computeDeterministicAnalytics(closed, 10000);
  assert.equal(stats.totalTrades, 2);
  assert.equal(stats.winRate, 50);
  assert.equal(stats.netProfit, 100);
  assert.equal(stats.profitFactor, 2);
  assert.equal(stats.averageHoldingMinutes, 120);
  assert.equal(stats.riskRewardRatio, 2);
  assert.equal(stats.byStrategy[0]?.strategy, 'Trend');
  assert.equal(stats.byMonth[0]?.month, '2026-12');

  const sims = simulateRiskScenarios(closed, 10000, [0.5, 1.0]);
  assert.equal(sims.length, 2);
  assert.ok(sims[1].finalBalance > sims[0].finalBalance);
});

test('Behavioral diagnostics and emotional correlation detect post-loss lot escalation and process vs outcome', () => {
  const behavioralTrades = [
    {
      id: 10,
      accountId: 1,
      originTradeUid: 'b1',
      symbol: 'EURUSD',
      direction: 'BUY',
      volume: 1.0,
      openPrice: 1.1,
      closePrice: 1.095,
      stopLoss: 1.095,
      commission: 0,
      swap: 0,
      slippagePips: 0,
      profit: -100,
      status: 'CLOSED',
      copyStatus: 'ORIGIN',
      strategyTag: 'London Breakout',
      sessionTag: 'LDN',
      timeframe: 'M15',
      emotionBefore: 'CALM',
      stressLevel: 3,
      impulsivityLevel: 2,
      ruleFollowed: true,
      openedAt: new Date('2026-12-03T08:00:00Z'),
      closedAt: new Date('2026-12-03T08:45:00Z'),
    },
    {
      id: 11,
      accountId: 1,
      originTradeUid: 'b2',
      symbol: 'EURUSD',
      direction: 'BUY',
      volume: 2.0, // >1.25x after loss
      openPrice: 1.095,
      closePrice: 1.098,
      stopLoss: 1.092,
      commission: 0,
      swap: 0,
      slippagePips: 0,
      profit: 180,
      status: 'CLOSED',
      copyStatus: 'ORIGIN',
      strategyTag: '',
      sessionTag: 'NY',
      timeframe: 'M5',
      emotionBefore: 'REVENGE',
      stressLevel: 8,
      impulsivityLevel: 9,
      ruleFollowed: false,
      openedAt: new Date('2026-12-03T13:00:00Z'),
      closedAt: new Date('2026-12-03T13:30:00Z'),
    },
  ];

  const summary = computeDeterministicAnalytics(behavioralTrades, 10000);
  assert.equal(summary.behavioralDiagnostics.lotEscalationAfterLossCount, 1);
  assert.equal(summary.behavioralDiagnostics.outOfStrategyCount, 1);
  assert.equal(summary.behavioralDiagnostics.goodProcessLossCount, 1);
  assert.equal(summary.behavioralDiagnostics.badProcessWinCount, 1);
  assert.equal(summary.emotionalCorrelation.ruleFollowed.trades, 1);
  assert.equal(summary.emotionalCorrelation.ruleBroken.trades, 1);
  assert.equal(summary.byTimeframe.length, 2);
});

test('Portfolio Math isolates deposits and withdrawals from trading profit and return %', () => {
  const now = new Date('2026-12-07T12:00:00Z');
  const accounts = [
    {
      id: 1,
      userId: 1,
      customName: 'FTMO Alpha',
      broker: 'FTMO',
      accountNumber: '10001',
      server: 'FTMO-Demo',
      accountType: 'FUNDED' as const,
      marginMode: 'HEDGING' as const,
      currency: 'USD',
      balance: 15500, // 10000 initial + 5000 deposit + 500 trading profit
      equity: 15500,
      marginUsed: 0,
      marginFree: 15500,
      marginLevel: 0,
      floatingPnl: 0,
      dailyPnl: 500,
      cumulativePnl: 500,
      currentDrawdownPct: 0,
      openPositionsCount: 0,
      connectionStatus: 'CONNECTED' as const,
      executionEnv: 'VPS' as const,
      isActive: true,
      displayOrder: 0,
      agentTokenPrefix: 'abc',
      lastHeartbeatAt: null,
      latencyMs: 12,
      createdAt: '2026-12-01T00:00:00Z',
    },
    {
      id: 2,
      userId: 1,
      customName: 'Empty Acct',
      broker: 'IC',
      accountNumber: '10002',
      server: 'IC-Live',
      accountType: 'REAL' as const,
      marginMode: 'HEDGING' as const,
      currency: 'USD',
      balance: 1000,
      equity: 1000,
      marginUsed: 0,
      marginFree: 1000,
      marginLevel: 0,
      floatingPnl: 0,
      dailyPnl: 0,
      cumulativePnl: 0,
      currentDrawdownPct: 0,
      openPositionsCount: 0,
      connectionStatus: 'DISCONNECTED' as const,
      executionEnv: 'PC' as const,
      isActive: true,
      displayOrder: 1,
      agentTokenPrefix: 'def',
      lastHeartbeatAt: null,
      latencyMs: null,
      createdAt: '2026-12-01T00:00:00Z',
    },
  ];

  const trades = [
    {
      id: 1,
      accountId: 1,
      originTradeUid: 't1',
      parentTradeId: null,
      brokerTicket: '111',
      symbol: 'XAUUSD',
      direction: 'BUY' as const,
      volume: 1,
      openPrice: 2600,
      closePrice: 2605,
      stopLoss: 2595,
      takeProfit: 2610,
      commission: 0,
      swap: 0,
      slippagePips: 0,
      profit: 500,
      status: 'CLOSED' as const,
      copyStatus: 'ORIGIN' as const,
      strategyTag: 'Breakout',
      sessionTag: 'NY',
      journalNotes: '',
      journalTags: '',
      chartAttachmentUrl: '',
      timeframe: 'M15',
      riskMoney: 500,
      riskPct: 1,
      durationMinutes: 30,
      emotionBefore: 'CALM',
      emotionAfter: 'NEUTRAL',
      confidenceLevel: 8,
      focusLevel: 8,
      stressLevel: 2,
      impulsivityLevel: 1,
      entryReason: '',
      exitReason: '',
      tradeRating: '',
      ruleFollowed: true,
      openedAt: '2026-12-05T14:00:00Z',
      closedAt: '2026-12-05T14:30:00Z',
    },
  ];

  const movements = [
    {
      id: 1,
      accountId: 1,
      type: 'DEPOSIT' as const,
      amount: 5000,
      note: 'Top-up',
      occurredAt: '2026-12-04T10:00:00Z',
    },
  ];

  const totals = computePortfolioTotals([accounts[0]], trades, movements);
  assert.equal(totals.netTradingProfit, 500);
  assert.equal(totals.totalDeposits, 5000);
  // Return % must be based on trading profit ($500), NOT the $5,000 deposit!
  assert.ok(totals.returnPct < 5, `Expected pure trading return < 5%, got ${totals.returnPct}`);

  const curves = buildAccountPerformanceCurves(
    accounts,
    trades,
    movements,
    '30D',
    undefined,
    undefined,
    undefined,
    now,
  );
  assert.equal(curves[0].periodNetProfit, 500);
  assert.equal(curves[0].periodDeposits, 5000);
  assert.equal(curves[0].hasSufficientHistory, true);
  // Empty account must honestly report insufficient history without inventing fake points
  assert.equal(curves[1].hasSufficientHistory, false);
  assert.equal(curves[1].points.length, 0);
});


