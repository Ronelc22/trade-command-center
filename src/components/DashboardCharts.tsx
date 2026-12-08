import React, {useMemo, useState} from 'react';
import {Lang} from '../i18n/translations';
import {TradeItem} from '../types/trading';

interface DailyPerformanceChartProps {
  lang: Lang;
  trades: TradeItem[];
}

export const DailyPerformanceChart: React.FC<DailyPerformanceChartProps> = ({lang, trades}) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const days = useMemo(() => {
    const map = new Map<string, {date: string; net: number; count: number}>();
    for (const tr of trades) {
      if (tr.status !== 'CLOSED') continue;
      const dt = new Date(tr.closedAt ?? tr.openedAt).toISOString().slice(0, 10);
      const cur = map.get(dt) ?? {date: dt, net: 0, count: 0};
      cur.net += tr.profit + tr.commission + tr.swap;
      cur.count += 1;
      map.set(dt, cur);
    }
    return Array.from(map.values())
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-14);
  }, [trades]);

  if (days.length === 0) {
    return (
      <div className="flex h-40 items-center justify-center rounded-xl border border-slate-200/75 bg-slate-50/70 px-4 text-center text-xs text-[#64748B] dark:border-white/[0.06] dark:bg-[#101421] dark:text-[#9CA3AF]">
        {lang === 'es'
          ? 'Sin días cerrados suficientes para rendimiento diario.'
          : 'No closed days yet for daily performance breakdown.'}
      </div>
    );
  }

  const maxAbs = Math.max(...days.map((d) => Math.abs(d.net)), 1);
  const activeIdx = hoveredIdx !== null ? hoveredIdx : days.length - 1;
  const activeDay = days[activeIdx];

  return (
    <div>
      <div className="mb-2.5 flex items-center justify-between text-xs">
        <span className="font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
          {activeDay.date} · {activeDay.count} {lang === 'es' ? 'ops' : 'trades'}
        </span>
        <span
          className={`font-mono text-xs font-semibold tabular-nums ${
            activeDay.net >= 0
              ? 'text-[#059669] dark:text-[#34D399]'
              : 'text-[#DC2626] dark:text-[#F87171]'
          }`}
        >
          {activeDay.net >= 0 ? '+' : '-'}${Math.abs(activeDay.net).toFixed(2)}
        </span>
      </div>

      <div className="flex h-36 items-end gap-1.5 rounded-xl border border-slate-200/75 bg-slate-50/70 px-3 py-3 dark:border-white/[0.06] dark:bg-[#101421]">
        {days.map((d, idx) => {
          const pct = Math.max(12, Math.round((Math.abs(d.net) / maxAbs) * 100));
          const isPositive = d.net >= 0;
          const isActive = activeIdx === idx;
          return (
            <button
              key={d.date}
              type="button"
              onMouseEnter={() => setHoveredIdx(idx)}
              onFocus={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              aria-label={`${d.date}: ${d.net.toFixed(2)}`}
              className="group flex h-full flex-1 flex-col items-center justify-end focus:outline-none"
            >
              <div className="flex w-full flex-1 items-end">
                <div
                  style={{
                    height: `${pct}%`,
                    background: isPositive
                      ? isActive
                        ? 'linear-gradient(180deg, #A5B4FC 0%, #4F46E5 55%, #2563EB 100%)'
                        : 'linear-gradient(180deg, rgba(124, 58, 237, 0.48) 0%, rgba(37, 99, 235, 0.16) 100%)'
                      : isActive
                        ? 'linear-gradient(180deg, #F87171 0%, rgba(220, 38, 38, 0.6) 100%)'
                        : 'linear-gradient(180deg, rgba(248, 113, 113, 0.45) 0%, rgba(248, 113, 113, 0.14) 100%)',
                  }}
                  className="w-full rounded-t-md transition-all duration-150"
                />
              </div>
              <span
                className={`mt-1.5 font-mono text-[9px] tabular-nums ${
                  isActive
                    ? 'font-semibold text-[#0F172A] dark:text-[#E5E7EB]'
                    : 'text-[#64748B] dark:text-[#9CA3AF]'
                }`}
              >
                {d.date.slice(8)}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};

interface ResultDistributionChartProps {
  lang: Lang;
  winningTrades: number;
  losingTrades: number;
  grossProfit: number;
  grossLoss: number;
  averageWin: number;
  averageLoss: number;
}

export const ResultDistributionChart: React.FC<ResultDistributionChartProps> = ({
  lang,
  winningTrades,
  losingTrades,
  grossProfit,
  grossLoss,
  averageWin,
  averageLoss,
}) => {
  const total = winningTrades + losingTrades;
  const winPct = total > 0 ? Math.round((winningTrades / total) * 100) : 0;
  const lossPct = total > 0 ? 100 - winPct : 0;
  const totalVolume = grossProfit + grossLoss;
  const profitSharePct = totalVolume > 0 ? Math.round((grossProfit / totalVolume) * 100) : 50;

  if (total === 0) {
    return (
      <div className="flex h-40 items-center justify-center rounded-xl border border-slate-200/75 bg-slate-50/70 px-4 text-center text-xs text-[#64748B] dark:border-white/[0.06] dark:bg-[#101421] dark:text-[#9CA3AF]">
        {lang === 'es'
          ? 'Sin operaciones cerradas para mostrar distribución de resultados.'
          : 'No closed trades yet to render result distribution.'}
      </div>
    );
  }

  return (
    <div className="space-y-3.5 rounded-xl border border-slate-200/75 bg-slate-50/70 p-4 dark:border-white/[0.06] dark:bg-[#101421]">
      <div>
        <div className="flex items-center justify-between text-xs">
          <span className="text-[#64748B] dark:text-[#9CA3AF]">
            {lang === 'es' ? 'Proporción de aciertos' : 'Trade outcome split'}
          </span>
          <span className="font-mono font-semibold text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
            {winningTrades}W ({winPct}%) · {losingTrades}L ({lossPct}%)
          </span>
        </div>
        <div className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-[#202A40]">
          <div
            style={{
              width: `${winPct}%`,
              background: 'linear-gradient(90deg, #7C3AED 0%, #4F46E5 50%, #2563EB 100%)',
            }}
            className="h-full transition-all duration-300"
          />
          <div
            style={{width: `${lossPct}%`}}
            className="h-full bg-[#F87171]/85 transition-all duration-300"
          />
        </div>
      </div>

      <div>
        <div className="flex items-center justify-between text-xs">
          <span className="text-[#64748B] dark:text-[#9CA3AF]">
            {lang === 'es' ? 'Ganancia bruta vs Pérdida bruta' : 'Gross profit vs Gross loss'}
          </span>
          <span className="font-mono text-[11px] text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
            +${grossProfit.toFixed(0)} / -${grossLoss.toFixed(0)}
          </span>
        </div>
        <div className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-[#202A40]">
          <div
            style={{
              width: `${profitSharePct}%`,
              background: 'linear-gradient(90deg, #4F46E5 0%, #2563EB 100%)',
            }}
            className="h-full transition-all duration-300"
          />
          <div
            style={{width: `${100 - profitSharePct}%`}}
            className="h-full bg-[#F87171]/85 transition-all duration-300"
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 border-t border-slate-200/80 pt-3 dark:border-white/[0.07]">
        <div>
          <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
            {lang === 'es' ? 'Ganancia media' : 'Average win'}
          </div>
          <div className="mt-0.5 font-mono text-sm font-semibold text-[#059669] dark:text-[#34D399] tabular-nums">
            +${averageWin.toFixed(2)}
          </div>
        </div>
        <div className="text-right">
          <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
            {lang === 'es' ? 'Pérdida media' : 'Average loss'}
          </div>
          <div className="mt-0.5 font-mono text-sm font-semibold text-[#DC2626] dark:text-[#F87171] tabular-nums">
            -${averageLoss.toFixed(2)}
          </div>
        </div>
      </div>
    </div>
  );
};
