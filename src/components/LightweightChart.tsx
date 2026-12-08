import {AreaSeries, ColorType, createChart, IChartApi, LineSeries, Time} from 'lightweight-charts';
import React, {useEffect, useRef} from 'react';
import {ThemeMode} from '../i18n/translations';

export interface SeriesDataset {
  name: string;
  color: string;
  data: Array<{time: string; value: number}>;
}

interface LightweightChartProps {
  series: SeriesDataset[];
  height?: number;
  theme?: ThemeMode;
  seriesType?: 'area' | 'line';
  valueSuffix?: string;
  showLegend?: boolean;
  emptyTitle?: string;
  emptySubtitle?: string;
}

export const LightweightChart: React.FC<LightweightChartProps> = ({
  series,
  height = 280,
  theme = 'dark',
  seriesType = 'area',
  valueSuffix = '',
  showLegend = true,
  emptyTitle = 'Sin historial cerrado para graficar',
  emptySubtitle = 'Conecta un terminal MT5 o importa un historial real para visualizar la curva.',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);

  const visibleSeries = series.filter((s) => s.data.length > 0);
  const hasPoints = visibleSeries.length > 0;
  const isDark = theme === 'dark';

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !hasPoints) return;

    const chart = createChart(el, {
      width: el.clientWidth,
      height,
      layout: {
        background: {type: ColorType.Solid, color: isDark ? '#090B12' : '#FFFFFF'},
        textColor: isDark ? '#9CA3AF' : '#64748B',
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: 11,
      },
      grid: {
        vertLines: {color: isDark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(15, 23, 42, 0.05)'},
        horzLines: {color: isDark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(15, 23, 42, 0.05)'},
      },
      rightPriceScale: {
        borderColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.09)',
      },
      timeScale: {
        borderColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.09)',
        timeVisible: true,
      },
      crosshair: {
        vertLine: {color: isDark ? '#A5B4FC' : '#4F46E5', labelBackgroundColor: '#4F46E5'},
        horzLine: {color: isDark ? '#A5B4FC' : '#4F46E5', labelBackgroundColor: '#4F46E5'},
      },
    });

    chartRef.current = chart;

    for (const ds of visibleSeries) {
      const dedup = new Map<string, number>();
      for (const pt of ds.data) {
        dedup.set(pt.time, pt.value);
      }
      const normalized = Array.from(dedup.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([time, value]) => ({time: time as Time, value}));

      const useLine = seriesType === 'line' || visibleSeries.length > 1;
      if (useLine) {
        const line = chart.addSeries(LineSeries, {
          color: ds.color,
          lineWidth: 2,
          title: ds.name,
          priceLineVisible: false,
          lastValueVisible: true,
        });
        line.setData(normalized);
      } else {
        const area = chart.addSeries(AreaSeries, {
          lineColor: ds.color,
          topColor: `${ds.color}3D`,
          bottomColor: `${ds.color}03`,
          lineWidth: 2,
          title: ds.name,
          priceLineVisible: false,
          lastValueVisible: true,
        });
        area.setData(normalized);
      }
    }

    chart.timeScale().fitContent();

    const observer = new ResizeObserver(() => {
      if (containerRef.current && chartRef.current) {
        chartRef.current.applyOptions({width: containerRef.current.clientWidth});
      }
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      chart.remove();
      chartRef.current = null;
    };
  }, [series, height, hasPoints, isDark, seriesType, visibleSeries.length]);

  if (!hasPoints) {
    return (
      <div
        style={{height}}
        className="flex flex-col items-center justify-center rounded-xl border border-slate-200/80 bg-slate-50/70 px-6 text-center dark:border-white/[0.07] dark:bg-[#090B12]/70"
      >
        <p className="text-xs font-semibold text-[#0F172A] dark:text-[#E5E7EB]">{emptyTitle}</p>
        <p className="mt-1 max-w-md text-xs text-[#64748B] dark:text-[#9CA3AF]">{emptySubtitle}</p>
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      {showLegend && visibleSeries.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px]">
          {visibleSeries.map((ds) => {
            const latest = ds.data[ds.data.length - 1]?.value ?? 0;
            return (
              <div key={ds.name} className="inline-flex items-center gap-1.5">
                <span
                  className="h-2 w-2 rounded-full shrink-0"
                  style={{backgroundColor: ds.color}}
                />
                <span className="font-medium text-[#64748B] dark:text-[#9CA3AF]">{ds.name}</span>
                <span className="font-mono font-semibold text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                  {valueSuffix === '%'
                    ? `${latest >= 0 ? '+' : ''}${latest.toFixed(2)}%`
                    : `$${latest.toLocaleString('en-US', {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}`}
                </span>
              </div>
            );
          })}
        </div>
      )}
      <div
        ref={containerRef}
        className="w-full overflow-hidden rounded-xl border border-slate-200/80 dark:border-white/[0.07]"
      />
    </div>
  );
};
