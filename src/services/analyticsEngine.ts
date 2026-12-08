export interface ClosedTradeInput {
  id: number;
  accountId: number;
  originTradeUid: string;
  symbol: string;
  direction: string;
  volume: number;
  openPrice: number;
  closePrice: number | null;
  stopLoss: number | null;
  commission: number;
  swap: number;
  slippagePips: number;
  profit: number;
  status: string;
  copyStatus: string;
  strategyTag: string;
  sessionTag: string;
  timeframe?: string;
  riskMoney?: number | null;
  riskPct?: number | null;
  durationMinutes?: number | null;
  emotionBefore?: string;
  emotionAfter?: string;
  confidenceLevel?: number | null;
  focusLevel?: number | null;
  stressLevel?: number | null;
  impulsivityLevel?: number | null;
  tradeRating?: string;
  ruleFollowed?: boolean;
  openedAt: Date;
  closedAt: Date | null;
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
  byMonth: Array<{month: string; trades: number; winRate: number; netProfit: number; grossProfit: number; grossLoss: number}>;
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

const WEEKDAYS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

function computeMiniGroupStats(items: Array<{net: number; durationMin: number}>) {
  let wins = 0;
  let gp = 0;
  let gl = 0;
  let running = 0;
  let peak = 0;
  let maxDd = 0;
  let durSum = 0;

  for (const item of items) {
    durSum += item.durationMin;
    if (item.net >= 0) {
      wins += 1;
      gp += item.net;
    } else {
      gl += Math.abs(item.net);
    }
    running += item.net;
    if (running > peak) peak = running;
    const dd = peak - running;
    if (dd > maxDd) maxDd = dd;
  }
  const total = items.length;
  const losses = total - wins;
  const winRate = total > 0 ? (wins / total) * 100 : 0;
  const avgWin = wins > 0 ? gp / wins : 0;
  const avgLoss = losses > 0 ? gl / losses : 0;
  const profitFactor = gl > 0 ? gp / gl : gp > 0 ? 99 : 0;
  const expectancy = total > 0 ? (winRate / 100) * avgWin - (losses / total) * avgLoss : 0;

  return {
    trades: total,
    wins,
    losses,
    winRate: Number(winRate.toFixed(1)),
    profitFactor: Number(profitFactor.toFixed(2)),
    expectancy: Number(expectancy.toFixed(2)),
    maxDrawdown: Number(maxDd.toFixed(2)),
    netProfit: Number((gp - gl).toFixed(2)),
    avgHoldingMinutes: total > 0 ? Math.round(durSum / total) : 0,
  };
}

export function computeDeterministicAnalytics(
  tradesInput: ClosedTradeInput[],
  startingBalance = 0,
): AnalyticsSummary {
  const closed = tradesInput
    .filter((t) => t.status === 'CLOSED')
    .sort(
      (a, b) =>
        new Date(a.closedAt ?? a.openedAt).getTime() -
        new Date(b.closedAt ?? b.openedAt).getTime(),
    );

  const totalTrades = closed.length;
  if (totalTrades === 0) {
    return {
      totalTrades: 0,
      winningTrades: 0,
      losingTrades: 0,
      winRate: 0,
      profitFactor: 0,
      expectancy: 0,
      averageWin: 0,
      averageLoss: 0,
      riskRewardRatio: 0,
      averageR: 0,
      maxDrawdown: 0,
      maxDrawdownPct: 0,
      recoveryFactor: 0,
      sharpeRatio: 0,
      sortinoRatio: 0,
      netProfit: 0,
      grossProfit: 0,
      grossLoss: 0,
      commissions: 0,
      swaps: 0,
      avgSlippagePips: 0,
      averageHoldingMinutes: 0,
      equityCurve: [],
      dailyProfits: [],
      bySymbol: [],
      byWeekday: WEEKDAYS.map((day) => ({day, trades: 0, netProfit: 0, winRate: 0})),
      byHour: [],
      byStrategy: [],
      byTimeframe: [],
      byMonth: [],
      byYear: [],
      emotionalCorrelation: {
        byEmotionBefore: [],
        ruleFollowed: {trades: 0, winRate: 0, netProfit: 0},
        ruleBroken: {trades: 0, winRate: 0, netProfit: 0},
      },
      behavioralDiagnostics: {
        overtradingDays: [],
        lotEscalationAfterLossCount: 0,
        outOfStrategyCount: 0,
        goodProcessLossCount: 0,
        badProcessWinCount: 0,
        consistencyScore: 0,
      },
      masterVsSlave: [],
    };
  }

  let grossProfit = 0;
  let grossLoss = 0;
  let commissions = 0;
  let swaps = 0;
  let slippageSum = 0;
  let winningTrades = 0;
  let losingTrades = 0;
  let rSum = 0;
  let durationSum = 0;
  let durationCount = 0;

  let runningBalance = startingBalance;
  let peak = startingBalance;
  let maxDrawdown = 0;
  let maxDrawdownPct = 0;

  const equityCurve: Array<{time: string; balance: number; drawdownPct: number}> = [];
  const dailyMap = new Map<string, {profit: number; trades: number}>();
  const symbolMap = new Map<string, {trades: number; wins: number; netProfit: number}>();
  const weekdayMap = new Map<number, {trades: number; wins: number; netProfit: number}>();
  const hourMap = new Map<number, {trades: number; wins: number; netProfit: number}>();
  const timeframeMap = new Map<string, {trades: number; wins: number; netProfit: number}>();
  const monthMap = new Map<
    string,
    {trades: number; wins: number; gp: number; gl: number; netProfit: number}
  >();
  const yearMap = new Map<string, {trades: number; wins: number; netProfit: number}>();
  const strategyMap = new Map<
    string,
    Array<{net: number; durationMin: number; symbol: string; timeframe: string}>
  >();
  const emotionMap = new Map<
    string,
    {trades: number; wins: number; netProfit: number; stressSum: number; stressCnt: number; impSum: number; impCnt: number}
  >();
  const originGroup = new Map<
    string,
    {symbol: string; masters: ClosedTradeInput[]; slaves: ClosedTradeInput[]}
  >();

  let ruleFollowedTrades = 0;
  let ruleFollowedWins = 0;
  let ruleFollowedNet = 0;
  let ruleBrokenTrades = 0;
  let ruleBrokenWins = 0;
  let ruleBrokenNet = 0;

  let outOfStrategyCount = 0;
  let goodProcessLossCount = 0;
  let badProcessWinCount = 0;
  let lotEscalationAfterLossCount = 0;

  const prevTradeByAccount = new Map<number, {net: number; volume: number}>();
  const returns: number[] = [];

  for (const t of closed) {
    const net = t.profit + t.commission + t.swap;
    commissions += t.commission;
    swaps += t.swap;
    slippageSum += Math.abs(t.slippagePips);

    const openMs = new Date(t.openedAt).getTime();
    const closeMs = t.closedAt ? new Date(t.closedAt).getTime() : openMs;
    const computedDuration =
      t.durationMinutes !== undefined && t.durationMinutes !== null
        ? Math.max(0, t.durationMinutes)
        : Math.max(0, Math.round((closeMs - openMs) / 60_000));
    durationSum += computedDuration;
    durationCount += 1;

    if (net >= 0) {
      winningTrades += 1;
      grossProfit += net;
    } else {
      losingTrades += 1;
      grossLoss += Math.abs(net);
    }

    const prevBase = Math.max(runningBalance, 1);
    returns.push(net / prevBase);

    runningBalance += net;
    if (runningBalance > peak) peak = runningBalance;
    const dd = peak - runningBalance;
    const ddPct = peak > 0 ? (dd / peak) * 100 : 0;
    if (dd > maxDrawdown) maxDrawdown = dd;
    if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;

    const dt = new Date(t.closedAt ?? t.openedAt);
    const dateKey = dt.toISOString().slice(0, 10);
    const monthKey = dt.toISOString().slice(0, 7);
    const yearKey = dt.toISOString().slice(0, 4);

    equityCurve.push({
      time: dateKey,
      balance: Number(runningBalance.toFixed(2)),
      drawdownPct: Number(ddPct.toFixed(2)),
    });

    const dEntry = dailyMap.get(dateKey) ?? {profit: 0, trades: 0};
    dEntry.profit += net;
    dEntry.trades += 1;
    dailyMap.set(dateKey, dEntry);

    const sEntry = symbolMap.get(t.symbol) ?? {trades: 0, wins: 0, netProfit: 0};
    sEntry.trades += 1;
    if (net >= 0) sEntry.wins += 1;
    sEntry.netProfit += net;
    symbolMap.set(t.symbol, sEntry);

    const wd = dt.getUTCDay();
    const wEntry = weekdayMap.get(wd) ?? {trades: 0, wins: 0, netProfit: 0};
    wEntry.trades += 1;
    if (net >= 0) wEntry.wins += 1;
    wEntry.netProfit += net;
    weekdayMap.set(wd, wEntry);

    const hr = dt.getUTCHours();
    const hEntry = hourMap.get(hr) ?? {trades: 0, wins: 0, netProfit: 0};
    hEntry.trades += 1;
    if (net >= 0) hEntry.wins += 1;
    hEntry.netProfit += net;
    hourMap.set(hr, hEntry);

    const tfKey = (t.timeframe || '').trim() || 'Sin definir';
    const tfEntry = timeframeMap.get(tfKey) ?? {trades: 0, wins: 0, netProfit: 0};
    tfEntry.trades += 1;
    if (net >= 0) tfEntry.wins += 1;
    tfEntry.netProfit += net;
    timeframeMap.set(tfKey, tfEntry);

    const mEntry = monthMap.get(monthKey) ?? {trades: 0, wins: 0, gp: 0, gl: 0, netProfit: 0};
    mEntry.trades += 1;
    if (net >= 0) {
      mEntry.wins += 1;
      mEntry.gp += net;
    } else {
      mEntry.gl += Math.abs(net);
    }
    mEntry.netProfit += net;
    monthMap.set(monthKey, mEntry);

    const yEntry = yearMap.get(yearKey) ?? {trades: 0, wins: 0, netProfit: 0};
    yEntry.trades += 1;
    if (net >= 0) yEntry.wins += 1;
    yEntry.netProfit += net;
    yearMap.set(yearKey, yEntry);

    const stratKey = (t.strategyTag || '').trim() || 'Sin estrategia';
    if (!t.strategyTag || !t.strategyTag.trim()) outOfStrategyCount += 1;
    const stratItems = strategyMap.get(stratKey) ?? [];
    stratItems.push({
      net,
      durationMin: computedDuration,
      symbol: t.symbol,
      timeframe: tfKey,
    });
    strategyMap.set(stratKey, stratItems);

    const ruleOk = t.ruleFollowed !== false;
    if (ruleOk) {
      ruleFollowedTrades += 1;
      if (net >= 0) ruleFollowedWins += 1;
      ruleFollowedNet += net;
      if (net < 0 && t.stopLoss !== null) goodProcessLossCount += 1;
    } else {
      ruleBrokenTrades += 1;
      if (net >= 0) {
        ruleBrokenWins += 1;
        badProcessWinCount += 1;
      }
      ruleBrokenNet += net;
    }

    const emotionKey = (t.emotionBefore || '').trim();
    if (emotionKey) {
      const eEntry = emotionMap.get(emotionKey) ?? {
        trades: 0,
        wins: 0,
        netProfit: 0,
        stressSum: 0,
        stressCnt: 0,
        impSum: 0,
        impCnt: 0,
      };
      eEntry.trades += 1;
      if (net >= 0) eEntry.wins += 1;
      eEntry.netProfit += net;
      if (typeof t.stressLevel === 'number') {
        eEntry.stressSum += t.stressLevel;
        eEntry.stressCnt += 1;
      }
      if (typeof t.impulsivityLevel === 'number') {
        eEntry.impSum += t.impulsivityLevel;
        eEntry.impCnt += 1;
      }
      emotionMap.set(emotionKey, eEntry);
    }

    const prevAcc = prevTradeByAccount.get(t.accountId);
    if (prevAcc && prevAcc.net < 0 && t.volume > prevAcc.volume * 1.25) {
      lotEscalationAfterLossCount += 1;
    }
    prevTradeByAccount.set(t.accountId, {net, volume: t.volume});

    if (t.stopLoss && Math.abs(t.openPrice - t.stopLoss) > 0) {
      const unitRisk = Math.abs(t.openPrice - t.stopLoss);
      const reward =
        t.closePrice !== null
          ? t.direction === 'BUY'
            ? t.closePrice - t.openPrice
            : t.openPrice - t.closePrice
          : 0;
      rSum += reward / unitRisk;
    }

    const og = originGroup.get(t.originTradeUid) ?? {
      symbol: t.symbol,
      masters: [],
      slaves: [],
    };
    if (t.copyStatus === 'ORIGIN') og.masters.push(t);
    else og.slaves.push(t);
    originGroup.set(t.originTradeUid, og);
  }

  const netProfit = grossProfit - grossLoss;
  const winRate = (winningTrades / totalTrades) * 100;
  const averageWin = winningTrades > 0 ? grossProfit / winningTrades : 0;
  const averageLoss = losingTrades > 0 ? grossLoss / losingTrades : 0;
  const riskRewardRatio = averageLoss > 0 ? averageWin / averageLoss : averageWin > 0 ? 99 : 0;
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 99 : 0;
  const lossRate = losingTrades / totalTrades;
  const expectancy = (winRate / 100) * averageWin - lossRate * averageLoss;
  const recoveryFactor = maxDrawdown > 0 ? netProfit / maxDrawdown : 0;

  const meanReturn = returns.reduce((a, b) => a + b, 0) / returns.length;
  const variance =
    returns.reduce((acc, r) => acc + Math.pow(r - meanReturn, 2), 0) / returns.length;
  const stdDev = Math.sqrt(variance);
  const downsideVariance =
    returns.reduce((acc, r) => acc + (r < 0 ? Math.pow(r, 2) : 0), 0) / returns.length;
  const downsideDev = Math.sqrt(downsideVariance);

  const sharpeRatio = stdDev > 0 ? (meanReturn / stdDev) * Math.sqrt(252) : 0;
  const sortinoRatio = downsideDev > 0 ? (meanReturn / downsideDev) * Math.sqrt(252) : 0;

  const byStrategy: StrategyBreakdown[] = Array.from(strategyMap.entries())
    .map(([strategy, items]) => {
      const mini = computeMiniGroupStats(items);
      const symMap = new Map<string, {trades: number; wins: number; net: number}>();
      const tfMap = new Map<string, {trades: number; wins: number; net: number}>();
      for (const it of items) {
        const s = symMap.get(it.symbol) ?? {trades: 0, wins: 0, net: 0};
        s.trades += 1;
        if (it.net >= 0) s.wins += 1;
        s.net += it.net;
        symMap.set(it.symbol, s);

        const tf = tfMap.get(it.timeframe) ?? {trades: 0, wins: 0, net: 0};
        tf.trades += 1;
        if (it.net >= 0) tf.wins += 1;
        tf.net += it.net;
        tfMap.set(it.timeframe, tf);
      }

      return {
        strategy,
        trades: mini.trades,
        wins: mini.wins,
        losses: mini.losses,
        winRate: mini.winRate,
        profitFactor: mini.profitFactor,
        expectancy: mini.expectancy,
        maxDrawdown: mini.maxDrawdown,
        netProfit: mini.netProfit,
        avgHoldingMinutes: mini.avgHoldingMinutes,
        bySymbol: Array.from(symMap.entries())
          .map(([symbol, v]) => ({
            symbol,
            trades: v.trades,
            winRate: Number(((v.wins / v.trades) * 100).toFixed(1)),
            netProfit: Number(v.net.toFixed(2)),
          }))
          .sort((a, b) => b.netProfit - a.netProfit),
        byTimeframe: Array.from(tfMap.entries())
          .map(([timeframe, v]) => ({
            timeframe,
            trades: v.trades,
            winRate: Number(((v.wins / v.trades) * 100).toFixed(1)),
            netProfit: Number(v.net.toFixed(2)),
          }))
          .sort((a, b) => b.netProfit - a.netProfit),
      };
    })
    .sort((a, b) => b.netProfit - a.netProfit);

  const dailyList = Array.from(dailyMap.entries()).map(([date, val]) => ({
    date,
    profit: Number(val.profit.toFixed(2)),
    trades: val.trades,
  }));

  const avgTradesPerDay =
    dailyList.length > 0
      ? dailyList.reduce((acc, d) => acc + d.trades, 0) / dailyList.length
      : 0;
  const overtradingThreshold = Math.max(6, Math.ceil(avgTradesPerDay * 2));
  const overtradingDays = dailyList
    .filter((d) => d.trades >= overtradingThreshold)
    .map((d) => ({date: d.date, trades: d.trades, netProfit: d.profit}));

  const positiveDays = dailyList.filter((d) => d.profit > 0).length;
  const dayConsistency = dailyList.length > 0 ? (positiveDays / dailyList.length) * 50 : 0;
  const ruleRatio = totalTrades > 0 ? (ruleFollowedTrades / totalTrades) * 50 : 0;
  const consistencyScore = Number(Math.min(100, dayConsistency + ruleRatio).toFixed(1));

  const masterVsSlave = Array.from(originGroup.entries())
    .filter(([, g]) => g.masters.length > 0 && g.slaves.length > 0)
    .slice(-15)
    .map(([uid, g]) => {
      const m = g.masters[0];
      const slaveAvgProfit =
        g.slaves.reduce((a, b) => a + b.profit, 0) / g.slaves.length;
      const slaveAvgSlippage =
        g.slaves.reduce((a, b) => a + b.slippagePips, 0) / g.slaves.length;
      const slaveAvgCommission =
        g.slaves.reduce((a, b) => a + b.commission, 0) / g.slaves.length;

      return {
        originTradeUid: uid,
        symbol: g.symbol,
        masterProfit: Number(m.profit.toFixed(2)),
        slaveAvgProfit: Number(slaveAvgProfit.toFixed(2)),
        slippageDelta: Number((slaveAvgSlippage - m.slippagePips).toFixed(2)),
        commissionDelta: Number((slaveAvgCommission - m.commission).toFixed(2)),
      };
    });

  return {
    totalTrades,
    winningTrades,
    losingTrades,
    winRate: Number(winRate.toFixed(2)),
    profitFactor: Number(profitFactor.toFixed(2)),
    expectancy: Number(expectancy.toFixed(2)),
    averageWin: Number(averageWin.toFixed(2)),
    averageLoss: Number(averageLoss.toFixed(2)),
    riskRewardRatio: Number(riskRewardRatio.toFixed(2)),
    averageR: Number((rSum / totalTrades).toFixed(2)),
    maxDrawdown: Number(maxDrawdown.toFixed(2)),
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
    recoveryFactor: Number(recoveryFactor.toFixed(2)),
    sharpeRatio: Number(sharpeRatio.toFixed(2)),
    sortinoRatio: Number(sortinoRatio.toFixed(2)),
    netProfit: Number(netProfit.toFixed(2)),
    grossProfit: Number(grossProfit.toFixed(2)),
    grossLoss: Number(grossLoss.toFixed(2)),
    commissions: Number(commissions.toFixed(2)),
    swaps: Number(swaps.toFixed(2)),
    avgSlippagePips: Number((slippageSum / totalTrades).toFixed(2)),
    averageHoldingMinutes: durationCount > 0 ? Math.round(durationSum / durationCount) : 0,
    equityCurve,
    dailyProfits: dailyList,
    bySymbol: Array.from(symbolMap.entries())
      .map(([symbol, val]) => ({
        symbol,
        trades: val.trades,
        winRate: Number(((val.wins / val.trades) * 100).toFixed(1)),
        netProfit: Number(val.netProfit.toFixed(2)),
      }))
      .sort((a, b) => b.netProfit - a.netProfit),
    byWeekday: WEEKDAYS.map((day, idx) => {
      const val = weekdayMap.get(idx) ?? {trades: 0, wins: 0, netProfit: 0};
      return {
        day,
        trades: val.trades,
        winRate: val.trades > 0 ? Number(((val.wins / val.trades) * 100).toFixed(1)) : 0,
        netProfit: Number(val.netProfit.toFixed(2)),
      };
    }),
    byHour: Array.from(hourMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([hr, val]) => ({
        hour: `${String(hr).padStart(2, '0')}:00 UTC`,
        trades: val.trades,
        winRate: val.trades > 0 ? Number(((val.wins / val.trades) * 100).toFixed(1)) : 0,
        netProfit: Number(val.netProfit.toFixed(2)),
      })),
    byStrategy,
    byTimeframe: Array.from(timeframeMap.entries())
      .map(([timeframe, val]) => ({
        timeframe,
        trades: val.trades,
        winRate: Number(((val.wins / val.trades) * 100).toFixed(1)),
        netProfit: Number(val.netProfit.toFixed(2)),
      }))
      .sort((a, b) => b.netProfit - a.netProfit),
    byMonth: Array.from(monthMap.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([month, val]) => ({
        month,
        trades: val.trades,
        winRate: Number(((val.wins / val.trades) * 100).toFixed(1)),
        netProfit: Number(val.netProfit.toFixed(2)),
        grossProfit: Number(val.gp.toFixed(2)),
        grossLoss: Number(val.gl.toFixed(2)),
      })),
    byYear: Array.from(yearMap.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([year, val]) => ({
        year,
        trades: val.trades,
        winRate: Number(((val.wins / val.trades) * 100).toFixed(1)),
        netProfit: Number(val.netProfit.toFixed(2)),
      })),
    emotionalCorrelation: {
      byEmotionBefore: Array.from(emotionMap.entries())
        .map(([emotion, val]) => ({
          emotion,
          trades: val.trades,
          winRate: Number(((val.wins / val.trades) * 100).toFixed(1)),
          netProfit: Number(val.netProfit.toFixed(2)),
          avgProfit: Number((val.netProfit / val.trades).toFixed(2)),
          avgStress: val.stressCnt > 0 ? Number((val.stressSum / val.stressCnt).toFixed(1)) : 0,
          avgImpulsivity: val.impCnt > 0 ? Number((val.impSum / val.impCnt).toFixed(1)) : 0,
        }))
        .sort((a, b) => b.netProfit - a.netProfit),
      ruleFollowed: {
        trades: ruleFollowedTrades,
        winRate: ruleFollowedTrades > 0 ? Number(((ruleFollowedWins / ruleFollowedTrades) * 100).toFixed(1)) : 0,
        netProfit: Number(ruleFollowedNet.toFixed(2)),
      },
      ruleBroken: {
        trades: ruleBrokenTrades,
        winRate: ruleBrokenTrades > 0 ? Number(((ruleBrokenWins / ruleBrokenTrades) * 100).toFixed(1)) : 0,
        netProfit: Number(ruleBrokenNet.toFixed(2)),
      },
    },
    behavioralDiagnostics: {
      overtradingDays,
      lotEscalationAfterLossCount,
      outOfStrategyCount,
      goodProcessLossCount,
      badProcessWinCount,
      consistencyScore,
    },
    masterVsSlave,
  };
}
