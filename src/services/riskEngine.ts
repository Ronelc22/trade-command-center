export interface AccountSnapshot {
  id: number;
  customName: string;
  balance: number;
  equity: number;
  marginUsed: number;
  marginFree: number;
  dailyPnl: number;
  currentDrawdownPct: number;
  openPositionsCount: number;
}

export interface RiskProfileConfig {
  riskMode: string;
  riskPercent: number;
  fixedRiskAmount: number;
  lotMultiplier: number;
  calcBasis: string;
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
  lockMode: string;
  isLocked: boolean;
  lockReason: string;
}

export interface SymbolSpec {
  contractSize: number;
  digits: number;
  tickValue: number;
  minVolume: number;
  maxVolume: number;
  volumeStep: number;
}

export interface TradeRecord {
  id: number;
  accountId: number;
  symbol: string;
  direction: string;
  volume: number;
  openPrice: number;
  stopLoss: number | null;
  profit: number;
  status: string;
  openedAt: Date;
  closedAt: Date | null;
}

const CORRELATION_GROUPS: Record<string, string[]> = {
  USD_MAJORS_EUR_GBP: ['EURUSD', 'GBPUSD', 'AUDUSD', 'NZDUSD'],
  USD_CHF_JPY: ['USDCHF', 'USDJPY', 'USDCAD'],
  PRECIOUS_METALS: ['XAUUSD', 'GOLD', 'XAGUSD', 'SILVER'],
  US_INDICES: ['NAS100', 'USTEC', 'US30', 'DJ30', 'SPX500', 'US500'],
};

export function findCorrelationGroup(symbol: string): string | null {
  const upper = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
  for (const [group, members] of Object.entries(CORRELATION_GROUPS)) {
    if (members.some((m) => upper.includes(m))) {
      return group;
    }
  }
  return null;
}

export function roundToStep(value: number, step: number, min: number, max: number): number {
  const safeStep = step > 0 ? step : 0.01;
  const stepped = Math.floor(value / safeStep + 1e-9) * safeStep;
  const clamped = Math.max(min, Math.min(max, stepped));
  return Number(clamped.toFixed(4));
}

export function calculatePositionVolume(params: {
  account: AccountSnapshot;
  riskProfile: RiskProfileConfig;
  symbolSpec: SymbolSpec;
  entryPrice: number;
  stopLossPrice: number | null;
  masterLot: number;
  masterBalance?: number;
  masterEquity?: number;
  routeLotMode: string;
  routeLotValue: number;
}): {volume: number; riskAmount: number; warning?: string} {
  const {
    account,
    riskProfile,
    symbolSpec,
    entryPrice,
    stopLossPrice,
    masterLot,
    masterBalance,
    masterEquity,
    routeLotMode,
    routeLotValue,
  } = params;

  const capital =
    riskProfile.calcBasis === 'BALANCE' ? account.balance : account.equity;
  const effectiveMin = Math.max(riskProfile.minLot, symbolSpec.minVolume);
  const effectiveMax = Math.min(riskProfile.maxLot, symbolSpec.maxVolume);

  if (routeLotMode === 'SAME') {
    return {
      volume: roundToStep(masterLot, symbolSpec.volumeStep, effectiveMin, effectiveMax),
      riskAmount: 0,
    };
  }

  if (routeLotMode === 'FIXED_LOT') {
    return {
      volume: roundToStep(routeLotValue, symbolSpec.volumeStep, effectiveMin, effectiveMax),
      riskAmount: 0,
    };
  }

  if (routeLotMode === 'MULTIPLIER') {
    const mult = routeLotValue > 0 ? routeLotValue : riskProfile.lotMultiplier;
    return {
      volume: roundToStep(masterLot * mult, symbolSpec.volumeStep, effectiveMin, effectiveMax),
      riskAmount: 0,
    };
  }

  if (routeLotMode === 'BALANCE_PROPORTIONAL') {
    const ratio = masterBalance && masterBalance > 0 ? account.balance / masterBalance : 1;
    return {
      volume: roundToStep(masterLot * ratio, symbolSpec.volumeStep, effectiveMin, effectiveMax),
      riskAmount: 0,
    };
  }

  if (routeLotMode === 'EQUITY_PROPORTIONAL') {
    const ratio = masterEquity && masterEquity > 0 ? account.equity / masterEquity : 1;
    return {
      volume: roundToStep(masterLot * ratio, symbolSpec.volumeStep, effectiveMin, effectiveMax),
      riskAmount: 0,
    };
  }

  // RISK_PERCENT or account riskProfile mode
  let riskAmount =
    riskProfile.riskMode === 'FIXED_MONEY'
      ? riskProfile.fixedRiskAmount
      : (capital * riskProfile.riskPercent) / 100;

  if (!stopLossPrice || Math.abs(entryPrice - stopLossPrice) <= 0) {
    return {
      volume: roundToStep(effectiveMin, symbolSpec.volumeStep, effectiveMin, effectiveMax),
      riskAmount,
      warning: 'Sin Stop Loss válido para cálculo proporcional; aplicado lote mínimo.',
    };
  }

  const slDistance = Math.abs(entryPrice - stopLossPrice);
  const pointValue = Math.pow(10, -symbolSpec.digits);
  const slPoints = slDistance / pointValue;
  const riskPerLot = slPoints * symbolSpec.tickValue;

  if (riskPerLot <= 0) {
    return {
      volume: roundToStep(effectiveMin, symbolSpec.volumeStep, effectiveMin, effectiveMax),
      riskAmount,
      warning: 'Valor de tick inválido; aplicado lote mínimo.',
    };
  }

  const rawVolume = riskAmount / riskPerLot;
  return {
    volume: roundToStep(rawVolume, symbolSpec.volumeStep, effectiveMin, effectiveMax),
    riskAmount: Number(riskAmount.toFixed(2)),
  };
}

export function evaluateRiskGuards(params: {
  account: AccountSnapshot;
  riskProfile: RiskProfileConfig;
  openTrades: TradeRecord[];
  todayTradesCount: number;
  weeklyPnl: number;
  monthlyPnl: number;
  candidateSymbol: string;
  candidateVolume: number;
  candidateStopLoss: number | null;
  candidateOpenPrice: number;
}): {
  allowed: boolean;
  reason?: string;
  lockTriggered?: 'SOFT_LOCK' | 'HARD_LOCK';
  correlatedExposureCount: number;
} {
  const {
    account,
    riskProfile,
    openTrades,
    todayTradesCount,
    weeklyPnl,
    monthlyPnl,
    candidateSymbol,
    candidateVolume,
    candidateStopLoss,
  } = params;

  const baseCapital = Math.max(account.balance, 1);

  if (riskProfile.isLocked) {
    return {
      allowed: false,
      reason: riskProfile.lockReason || 'Cuenta bloqueada por Risk Management Engine.',
      correlatedExposureCount: 0,
    };
  }

  if (riskProfile.requireStopLoss && (!candidateStopLoss || candidateStopLoss <= 0)) {
    return {
      allowed: false,
      reason: 'Stop Loss obligatorio activo en el perfil de riesgo.',
      correlatedExposureCount: 0,
    };
  }

  if (candidateVolume < riskProfile.minLot || candidateVolume > riskProfile.maxLot) {
    return {
      allowed: false,
      reason: `Volumen ${candidateVolume} fuera de rango permitido [${riskProfile.minLot}, ${riskProfile.maxLot}].`,
      correlatedExposureCount: 0,
    };
  }

  if (openTrades.length >= riskProfile.maxSimultaneousTrades) {
    return {
      allowed: false,
      reason: `Máximo de operaciones simultáneas alcanzado (${riskProfile.maxSimultaneousTrades}).`,
      correlatedExposureCount: 0,
    };
  }

  if (todayTradesCount >= riskProfile.maxTradesPerDay) {
    return {
      allowed: false,
      reason: `Límite diario de operaciones alcanzado (${riskProfile.maxTradesPerDay}).`,
      correlatedExposureCount: 0,
    };
  }

  const dailyLossPct = account.dailyPnl < 0 ? (Math.abs(account.dailyPnl) / baseCapital) * 100 : 0;
  if (dailyLossPct >= riskProfile.maxDailyLossPct) {
    return {
      allowed: false,
      reason: `Pérdida diaria (${dailyLossPct.toFixed(2)}%) alcanzó el límite (${riskProfile.maxDailyLossPct}%).`,
      lockTriggered: riskProfile.lockMode === 'HARD_LOCK' ? 'HARD_LOCK' : 'SOFT_LOCK',
      correlatedExposureCount: 0,
    };
  }

  const weeklyLossPct = weeklyPnl < 0 ? (Math.abs(weeklyPnl) / baseCapital) * 100 : 0;
  if (weeklyLossPct >= riskProfile.maxWeeklyLossPct) {
    return {
      allowed: false,
      reason: `Pérdida semanal (${weeklyLossPct.toFixed(2)}%) alcanzó el límite (${riskProfile.maxWeeklyLossPct}%).`,
      lockTriggered: riskProfile.lockMode === 'HARD_LOCK' ? 'HARD_LOCK' : 'SOFT_LOCK',
      correlatedExposureCount: 0,
    };
  }

  const monthlyLossPct = monthlyPnl < 0 ? (Math.abs(monthlyPnl) / baseCapital) * 100 : 0;
  if (monthlyLossPct >= riskProfile.maxMonthlyLossPct) {
    return {
      allowed: false,
      reason: `Pérdida mensual (${monthlyLossPct.toFixed(2)}%) alcanzó el límite (${riskProfile.maxMonthlyLossPct}%).`,
      lockTriggered: riskProfile.lockMode === 'HARD_LOCK' ? 'HARD_LOCK' : 'SOFT_LOCK',
      correlatedExposureCount: 0,
    };
  }

  if (account.currentDrawdownPct >= riskProfile.maxTotalDrawdownPct) {
    return {
      allowed: false,
      reason: `Drawdown actual (${account.currentDrawdownPct.toFixed(2)}%) alcanzó el máximo (${riskProfile.maxTotalDrawdownPct}%).`,
      lockTriggered: riskProfile.lockMode === 'HARD_LOCK' ? 'HARD_LOCK' : 'SOFT_LOCK',
      correlatedExposureCount: 0,
    };
  }

  if (riskProfile.marginProtection && account.marginFree <= 0 && account.balance > 0) {
    return {
      allowed: false,
      reason: 'Protección de margen insuficiente activada.',
      correlatedExposureCount: 0,
    };
  }

  const group = findCorrelationGroup(candidateSymbol);
  const correlatedOpen = group
    ? openTrades.filter((t) => findCorrelationGroup(t.symbol) === group).length
    : 0;

  const estimatedOpenRiskPct = (openTrades.length + 1) * riskProfile.riskPercent;
  if (estimatedOpenRiskPct > riskProfile.maxOpenRiskPct) {
    return {
      allowed: false,
      reason: `Riesgo abierto estimado (${estimatedOpenRiskPct.toFixed(2)}%) excede el límite (${riskProfile.maxOpenRiskPct}%).`,
      correlatedExposureCount: correlatedOpen,
    };
  }

  return {
    allowed: true,
    correlatedExposureCount: correlatedOpen,
  };
}

export interface RiskSimulationPoint {
  tradeIndex: number;
  date: string;
  equity: number;
  drawdownPct: number;
}

export interface RiskSimulationResult {
  riskPct: number;
  finalBalance: number;
  netReturnPct: number;
  maxDrawdownPct: number;
  maxConsecutiveLosses: number;
  dailyLimitHits: number;
  curve: RiskSimulationPoint[];
}

export function simulateRiskScenarios(
  closedTrades: TradeRecord[],
  startingCapital: number,
  riskPercentages: number[],
  dailyLossCapPct = 3.0,
): RiskSimulationResult[] {
  const ordered = [...closedTrades].sort(
    (a, b) => new Date(a.closedAt ?? a.openedAt).getTime() - new Date(b.closedAt ?? b.openedAt).getTime(),
  );

  const safeStart = startingCapital > 0 ? startingCapital : 10000;

  return riskPercentages.map((riskPct) => {
    let equity = safeStart;
    let peak = safeStart;
    let maxDrawdownPct = 0;
    let streak = 0;
    let maxConsecutiveLosses = 0;
    let dailyLimitHits = 0;
    let currentDay = '';
    let dayStartEquity = safeStart;

    const curve: RiskSimulationPoint[] = ordered.map((t, index) => {
      const closedDate = new Date(t.closedAt ?? t.openedAt);
      const dayKey = closedDate.toISOString().slice(0, 10);
      if (dayKey !== currentDay) {
        currentDay = dayKey;
        dayStartEquity = equity;
      }

      // Compute historical R multiple when SL is present, otherwise normalize by 1% reference
      const referenceRisk = safeStart * 0.01;
      const rMultiple = referenceRisk > 0 ? t.profit / referenceRisk : 0;
      const clampedR = Math.max(-5, Math.min(10, rMultiple));

      const dayLossPct =
        equity < dayStartEquity
          ? ((dayStartEquity - equity) / dayStartEquity) * 100
          : 0;

      if (dayLossPct >= dailyLossCapPct) {
        dailyLimitHits += 1;
      } else {
        const tradePnl = equity * (riskPct / 100) * clampedR;
        equity = Math.max(0, equity + tradePnl);
        if (tradePnl < 0) {
          streak += 1;
          if (streak > maxConsecutiveLosses) maxConsecutiveLosses = streak;
        } else {
          streak = 0;
        }
      }

      if (equity > peak) peak = equity;
      const dd = peak > 0 ? ((peak - equity) / peak) * 100 : 0;
      if (dd > maxDrawdownPct) maxDrawdownPct = dd;

      return {
        tradeIndex: index + 1,
        date: dayKey,
        equity: Number(equity.toFixed(2)),
        drawdownPct: Number(dd.toFixed(2)),
      };
    });

    const netReturnPct = ((equity - safeStart) / safeStart) * 100;
    return {
      riskPct,
      finalBalance: Number(equity.toFixed(2)),
      netReturnPct: Number(netReturnPct.toFixed(2)),
      maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
      maxConsecutiveLosses,
      dailyLimitHits,
      curve,
    };
  });
}
