import {
  BookOpen,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Image as ImageIcon,
  Search,
  Table,
  Upload,
} from 'lucide-react';
import React, {useMemo, useState} from 'react';
import {
  EmptyState,
  PageHeader,
  SectionHeader,
  SegmentedTabs,
  SlideDrawer,
} from '../components/ui/WorkspacePrimitives';
import {Lang, translations} from '../i18n/translations';
import {apiFetch} from '../lib/api';
import {Mt5Account, TradeItem, TradingStrategy} from '../types/trading';

interface HistoryViewProps {
  lang: Lang;
  accounts: Mt5Account[];
  trades: TradeItem[];
  strategies: TradingStrategy[];
  onRefresh: () => Promise<void>;
  onNotify?: (msg: string, kind?: 'success' | 'error') => void;
}

const EMOTION_STATES = [
  '',
  'CALM',
  'FOCUSED',
  'CONFIDENT',
  'ANXIOUS',
  'FOMO',
  'REVENGE',
  'FRUSTRATED',
  'TIRED',
  'NEUTRAL',
];

function computeDurationMinutes(tr: TradeItem): number {
  if (tr.durationMinutes !== null && tr.durationMinutes !== undefined) {
    return tr.durationMinutes;
  }
  const openMs = new Date(tr.openedAt).getTime();
  const closeMs = tr.closedAt ? new Date(tr.closedAt).getTime() : Date.now();
  return Math.max(0, Math.round((closeMs - openMs) / 60_000));
}

function formatDuration(mins: number): string {
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h}h ${m}m`;
}

export const HistoryView: React.FC<HistoryViewProps> = ({
  lang,
  accounts,
  trades,
  strategies,
  onRefresh,
  onNotify,
}) => {
  const t = translations[lang].history;
  const tc = translations[lang].common;

  const [viewMode, setViewMode] = useState<'TABLE' | 'CALENDAR'>('TABLE');
  const [calendarMonth, setCalendarMonth] = useState<string>(
    new Date().toISOString().slice(0, 7),
  );
  const [selectedDay, setSelectedDay] = useState<string>('');

  const [search, setSearch] = useState('');
  const [accountFilter, setAccountFilter] = useState('ALL');
  const [strategyFilter, setStrategyFilter] = useState('ALL');

  const [editingTrade, setEditingTrade] = useState<TradeItem | null>(null);
  const [strategyTag, setStrategyTag] = useState('');
  const [sessionTag, setSessionTag] = useState('');
  const [timeframe, setTimeframe] = useState('');
  const [riskMoney, setRiskMoney] = useState('');
  const [riskPct, setRiskPct] = useState('');
  const [journalNotes, setJournalNotes] = useState('');
  const [journalTags, setJournalTags] = useState('');
  const [chartUrl, setChartUrl] = useState('');
  const [emotionBefore, setEmotionBefore] = useState('');
  const [emotionAfter, setEmotionAfter] = useState('');
  const [entryReason, setEntryReason] = useState('');
  const [exitReason, setExitReason] = useState('');
  const [tradeRating, setTradeRating] = useState('');
  const [ruleFollowed, setRuleFollowed] = useState(true);

  const [showImport, setShowImport] = useState(false);
  const [importAccountId, setImportAccountId] = useState(String(accounts[0]?.id || ''));
  const [csvText, setCsvText] = useState('');
  const [importMsg, setImportMsg] = useState('');

  const accountName = (id: number) =>
    accounts.find((a) => a.id === id)?.customName ?? `#${id}`;
  const accountBalance = (id: number) =>
    accounts.find((a) => a.id === id)?.balance ?? 0;

  const filteredTrades = useMemo(() => {
    const q = search.trim().toLowerCase();
    return trades.filter((tr) => {
      if (accountFilter !== 'ALL' && tr.accountId !== Number(accountFilter)) return false;
      if (strategyFilter !== 'ALL' && tr.strategyTag !== strategyFilter) return false;
      if (selectedDay) {
        const dtKey = new Date(tr.closedAt ?? tr.openedAt).toISOString().slice(0, 10);
        if (dtKey !== selectedDay) return false;
      }
      if (!q) return true;
      return (
        tr.symbol.toLowerCase().includes(q) ||
        tr.originTradeUid.toLowerCase().includes(q) ||
        tr.brokerTicket.toLowerCase().includes(q) ||
        tr.strategyTag.toLowerCase().includes(q) ||
        tr.journalNotes.toLowerCase().includes(q) ||
        tr.journalTags.toLowerCase().includes(q)
      );
    });
  }, [trades, search, accountFilter, strategyFilter, selectedDay]);

  const journalStats = useMemo(() => {
    const closed = filteredTrades.filter((tr) => tr.status === 'CLOSED');
    const net = closed.reduce((s, tr) => s + tr.profit + tr.commission + tr.swap, 0);
    const wins = closed.filter((tr) => tr.profit + tr.commission + tr.swap > 0).length;
    const winRate = closed.length > 0 ? Math.round((wins / closed.length) * 100) : 0;
    const avgMins =
      closed.length > 0
        ? Math.round(closed.reduce((s, tr) => s + computeDurationMinutes(tr), 0) / closed.length)
        : 0;
    return {count: filteredTrades.length, net, winRate, avgMins};
  }, [filteredTrades]);

  const calendarCells = useMemo(() => {
    const [yearStr, monthStr] = calendarMonth.split('-');
    const year = Number(yearStr);
    const monthIdx = Number(monthStr) - 1;
    const firstDay = new Date(Date.UTC(year, monthIdx, 1));
    const daysInMonth = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
    const startOffset = firstDay.getUTCDay();

    const dayTotals = new Map<string, {pnl: number; count: number}>();
    for (const tr of trades) {
      if (accountFilter !== 'ALL' && tr.accountId !== Number(accountFilter)) continue;
      if (strategyFilter !== 'ALL' && tr.strategyTag !== strategyFilter) continue;
      const key = new Date(tr.closedAt ?? tr.openedAt).toISOString().slice(0, 10);
      if (!key.startsWith(calendarMonth)) continue;
      const cur = dayTotals.get(key) ?? {pnl: 0, count: 0};
      cur.pnl += tr.profit + tr.commission + tr.swap;
      cur.count += 1;
      dayTotals.set(key, cur);
    }

    const cells: Array<{dateKey: string | null; dayNum: number | null; pnl: number; count: number}> =
      [];
    for (let i = 0; i < startOffset; i++) {
      cells.push({dateKey: null, dayNum: null, pnl: 0, count: 0});
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const dateKey = `${calendarMonth}-${String(d).padStart(2, '0')}`;
      const info = dayTotals.get(dateKey) ?? {pnl: 0, count: 0};
      cells.push({dateKey, dayNum: d, pnl: info.pnl, count: info.count});
    }
    return cells;
  }, [calendarMonth, trades, accountFilter, strategyFilter]);

  const shiftMonth = (delta: number) => {
    const [y, m] = calendarMonth.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1 + delta, 1));
    setCalendarMonth(dt.toISOString().slice(0, 7));
  };

  const openJournal = (tr: TradeItem) => {
    setEditingTrade(tr);
    setStrategyTag(tr.strategyTag);
    setSessionTag(tr.sessionTag);
    setTimeframe(tr.timeframe || '');
    setRiskMoney(tr.riskMoney !== null && tr.riskMoney !== undefined ? String(tr.riskMoney) : '');
    setRiskPct(tr.riskPct !== null && tr.riskPct !== undefined ? String(tr.riskPct) : '');
    setJournalNotes(tr.journalNotes);
    setJournalTags(tr.journalTags);
    setChartUrl(tr.chartAttachmentUrl);
    setEmotionBefore(tr.emotionBefore || '');
    setEmotionAfter(tr.emotionAfter || '');
    setEntryReason(tr.entryReason || '');
    setExitReason(tr.exitReason || '');
    setTradeRating(tr.tradeRating || '');
    setRuleFollowed(tr.ruleFollowed !== false);
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1_500_000) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setChartUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const saveJournal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTrade) return;
    try {
      await apiFetch(`/api/trades/${editingTrade.id}/journal`, {
        method: 'PATCH',
        body: JSON.stringify({
          strategyTag,
          sessionTag,
          timeframe,
          riskMoney: riskMoney !== '' ? Number(riskMoney) : null,
          riskPct: riskPct !== '' ? Number(riskPct) : null,
          journalNotes,
          journalTags,
          chartAttachmentUrl: chartUrl,
          emotionBefore,
          emotionAfter,
          entryReason,
          exitReason,
          tradeRating,
          ruleFollowed,
        }),
      });
      setEditingTrade(null);
      await onRefresh();
      onNotify?.(tc.savedToast);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : tc.errorToast, 'error');
    }
  };

  const handleImportCsv = async (e: React.FormEvent) => {
    e.preventDefault();
    setImportMsg('');
    const targetId = Number(importAccountId || accounts[0]?.id);
    if (!targetId) {
      setImportMsg(t.selectValidAccount);
      return;
    }

    const lines = csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    const parsed = lines
      .map((line, index) => {
        const parts = line.split(/[,;\t]/).map((p) => p.trim());
        if (parts.length < 6) return null;
        if (index === 0 && isNaN(Number(parts[3]))) return null;
        const [
          ticket,
          symbol,
          direction,
          volume,
          openPrice,
          profit,
          closePrice,
          commission,
          swap,
          openedAt,
          closedAt,
        ] = parts;
        return {
          brokerTicket: ticket,
          symbol,
          direction: direction.toUpperCase(),
          volume: Number(volume),
          openPrice: Number(openPrice),
          profit: Number(profit),
          closePrice: closePrice ? Number(closePrice) : Number(openPrice),
          commission: commission ? Number(commission) : 0,
          swap: swap ? Number(swap) : 0,
          openedAt: openedAt || new Date().toISOString(),
          closedAt: closedAt || new Date().toISOString(),
          status: 'CLOSED',
        };
      })
      .filter(Boolean);

    if (parsed.length === 0) {
      setImportMsg(t.badFormat);
      return;
    }

    try {
      const res = await apiFetch<{imported: number; skippedDuplicates: number}>(
        '/api/trades/import',
        {
          method: 'POST',
          body: JSON.stringify({accountId: targetId, rows: parsed}),
        },
      );
      const msg = t.importedMsg(res.imported, res.skippedDuplicates);
      setImportMsg(msg);
      setCsvText('');
      await onRefresh();
      onNotify?.(msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error importing';
      setImportMsg(msg);
      onNotify?.(msg, 'error');
    }
  };

  const uniqueStrategyNames = Array.from(
    new Set([
      ...strategies.map((s) => s.name),
      ...trades.map((tr) => tr.strategyTag).filter(Boolean),
    ]),
  );

  const weekdayLabels =
    lang === 'es'
      ? ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']
      : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  return (
    <div className="space-y-5 tcc-panel-enter">
      <PageHeader
        eyebrow={lang === 'es' ? 'Registro y bitácora' : 'Automated Trade Ledger'}
        title={t.title}
        subtitle={t.subtitle}
        actions={
          <>
            <SegmentedTabs
              value={viewMode}
              onChange={setViewMode}
              options={[
                {value: 'TABLE', label: t.tabTable, icon: <Table className="h-3.5 w-3.5" />},
                {value: 'CALENDAR', label: t.tabCalendar, icon: <Calendar className="h-3.5 w-3.5" />},
              ]}
            />
            <button
              onClick={() => setShowImport(true)}
              className="tcc-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs whitespace-nowrap"
            >
              <Upload className="h-3.5 w-3.5 text-[#4F46E5] dark:text-[#A5B4FC]" />
              {t.importCsv}
            </button>
          </>
        }
      />

      {/* Journal Summary Strip */}
      <div className="tcc-panel overflow-hidden rounded-2xl">
        <div className="grid grid-cols-2 divide-x divide-y divide-slate-200/75 dark:divide-white/[0.06] sm:grid-cols-4 sm:divide-y-0">
          <div className="p-4">
            <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
              {lang === 'es' ? 'Operaciones filtradas' : 'Filtered trades'}
            </div>
            <div className="mt-1 font-mono text-lg font-bold text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
              {journalStats.count}
            </div>
          </div>
          <div className="p-4">
            <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
              {lang === 'es' ? 'PnL Neto' : 'Net PnL'}
            </div>
            <div
              className={`mt-1 font-mono text-lg font-bold tabular-nums ${
                journalStats.net >= 0
                  ? 'text-[#059669] dark:text-[#34D399]'
                  : 'text-[#DC2626] dark:text-[#F87171]'
              }`}
            >
              {journalStats.net >= 0 ? '+' : '-'}${Math.abs(journalStats.net).toFixed(2)}
            </div>
          </div>
          <div className="p-4">
            <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">Win Rate</div>
            <div className="mt-1 font-mono text-lg font-bold text-[#4F46E5] dark:text-[#A5B4FC] tabular-nums">
              {journalStats.winRate}%
            </div>
          </div>
          <div className="p-4">
            <div className="text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
              {t.duration}
            </div>
            <div className="mt-1 font-mono text-lg font-bold text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
              {formatDuration(journalStats.avgMins)}
            </div>
          </div>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#64748B] dark:text-[#9CA3AF]" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.searchPh}
            className="tcc-input pl-9"
          />
        </div>
        <select
          value={accountFilter}
          onChange={(e) => setAccountFilter(e.target.value)}
          className="tcc-input !w-auto min-w-[160px]"
        >
          <option value="ALL">{t.allAccounts}</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.customName}
            </option>
          ))}
        </select>
        <select
          value={strategyFilter}
          onChange={(e) => setStrategyFilter(e.target.value)}
          className="tcc-input !w-auto min-w-[160px]"
        >
          <option value="ALL">{t.allStrategies}</option>
          {uniqueStrategyNames.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
        {selectedDay && (
          <button
            type="button"
            onClick={() => setSelectedDay('')}
            className="rounded-lg border border-[#4F46E5]/50 bg-[#4F46E5]/12 px-3 py-1.5 text-xs font-medium text-[#4F46E5] dark:text-[#A5B4FC]"
          >
            {selectedDay} · {t.clearDayFilter}
          </button>
        )}
      </div>

      {/* Calendar View */}
      {viewMode === 'CALENDAR' && (
        <div className="tcc-panel rounded-2xl p-5">
          <div className="mb-4 flex items-center justify-between">
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              className="tcc-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              {t.prevMonth}
            </button>
            <div className="font-mono text-sm font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
              {calendarMonth}
            </div>
            <button
              type="button"
              onClick={() => shiftMonth(1)}
              className="tcc-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs"
            >
              {t.nextMonth}
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-medium text-[#64748B] dark:text-[#9CA3AF]">
            {weekdayLabels.map((d) => (
              <div key={d} className="py-1">
                {d}
              </div>
            ))}
          </div>

          <div className="mt-1 grid grid-cols-7 gap-1.5">
            {calendarCells.map((cell, idx) => {
              if (!cell.dateKey) {
                return <div key={`empty-${idx}`} className="h-20 rounded-xl bg-transparent" />;
              }
              const isSelected = selectedDay === cell.dateKey;
              return (
                <button
                  key={cell.dateKey}
                  type="button"
                  onClick={() => {
                    setSelectedDay(isSelected ? '' : cell.dateKey!);
                    setViewMode('TABLE');
                  }}
                  className={`flex h-20 flex-col justify-between rounded-xl border p-2 text-left transition-colors ${
                    isSelected
                      ? 'border-[#4F46E5] bg-[#4F46E5]/12'
                      : 'border-slate-200/80 bg-slate-50/70 hover:border-[#4F46E5]/45 dark:border-white/[0.07] dark:bg-[#101421] dark:hover:border-[#A5B4FC]/45'
                  }`}
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-mono text-[#64748B] dark:text-[#9CA3AF]">
                      {cell.dayNum}
                    </span>
                    {cell.count > 0 && (
                      <span className="font-mono text-[10px] text-[#64748B] dark:text-[#9CA3AF]">
                        {cell.count} {t.dayTradesCount}
                      </span>
                    )}
                  </div>
                  {cell.count > 0 && (
                    <div
                      className={`font-mono text-xs font-semibold tabular-nums ${
                        cell.pnl >= 0
                          ? 'text-[#059669] dark:text-[#34D399]'
                          : 'text-[#DC2626] dark:text-[#F87171]'
                      }`}
                    >
                      {cell.pnl >= 0 ? '+' : '-'}${Math.abs(cell.pnl).toFixed(2)}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Trades Ledger */}
      <div className="tcc-panel rounded-2xl p-5">
        {filteredTrades.length === 0 ? (
          <EmptyState icon={<BookOpen className="h-5 w-5" />} title={t.empty} />
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[1040px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200/80 text-[11px] uppercase tracking-wider text-[#64748B] dark:border-white/[0.07] dark:text-[#9CA3AF]">
                    <th className="py-2 pr-3 font-medium">{t.colAccountUid}</th>
                    <th className="py-2 px-3 font-medium">{t.colSymbol}</th>
                    <th className="py-2 px-3 text-right font-medium">{t.colLots}</th>
                    <th className="py-2 px-3 text-right font-medium">{t.colPrices}</th>
                    <th className="py-2 px-3 text-right font-medium">{t.slTp}</th>
                    <th className="py-2 px-3 text-right font-medium">{t.duration}</th>
                    <th className="py-2 px-3 text-right font-medium">{t.colCost}</th>
                    <th className="py-2 px-3 text-right font-medium">{t.colResult}</th>
                    <th className="py-2 px-3 font-medium">{t.colCopyStrat}</th>
                    <th className="py-2 pl-3 text-right font-medium">{t.colJournal}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                  {filteredTrades.map((tr) => {
                    const dur = computeDurationMinutes(tr);
                    const net = tr.profit + tr.commission + tr.swap;
                    return (
                      <tr
                        key={tr.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-[#202A40]/45 transition-colors"
                      >
                        <td className="py-2.5 pr-3">
                          <div className="font-medium text-[#0F172A] dark:text-[#E5E7EB]">
                            {accountName(tr.accountId)}
                          </div>
                          <div className="font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                            #{tr.brokerTicket} · {new Date(tr.openedAt).toLocaleString()}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                          {tr.symbol}{' '}
                          <span
                            className={
                              tr.direction === 'BUY'
                                ? 'text-[#059669] dark:text-[#34D399]'
                                : 'text-[#DC2626] dark:text-[#F87171]'
                            }
                          >
                            {tr.direction}
                          </span>
                          {tr.timeframe && (
                            <span className="ml-1.5 text-[11px] font-normal text-[#64748B] dark:text-[#9CA3AF]">
                              {tr.timeframe}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {tr.volume}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                          {tr.openPrice} → {tr.closePrice ?? '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                          {tr.stopLoss ?? '—'} / {tr.takeProfit ?? '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                          {formatDuration(dur)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                          {tr.commission.toFixed(2)} / {tr.swap.toFixed(2)}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono font-semibold tabular-nums ${
                            net >= 0
                              ? 'text-[#059669] dark:text-[#34D399]'
                              : 'text-[#DC2626] dark:text-[#F87171]'
                          }`}
                        >
                          {net >= 0 ? '+' : ''}
                          {net.toFixed(2)}
                        </td>
                        <td className="py-2.5 px-3 text-[#64748B] dark:text-[#9CA3AF]">
                          <div>{tr.strategyTag || tr.copyStatus}</div>
                          {tr.emotionBefore && (
                            <div className="font-mono text-[10px] opacity-80">
                              {tr.emotionBefore}
                              {tr.tradeRating ? ` · ${tr.tradeRating}` : ''}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 pl-3 text-right">
                          <button
                            onClick={() => openJournal(tr)}
                            className="tcc-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs whitespace-nowrap"
                          >
                            <BookOpen className="h-3 w-3 text-[#4F46E5] dark:text-[#A5B4FC]" />
                            {tr.journalNotes || tr.strategyTag ? t.editNote : t.annotate}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Trade Journal Rows */}
            <div className="divide-y divide-slate-200/75 dark:divide-white/[0.06] md:hidden">
              {filteredTrades.map((tr) => {
                const net = tr.profit + tr.commission + tr.swap;
                return (
                  <div key={tr.id} className="py-3 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                        {tr.symbol} {tr.direction} · {tr.volume}
                      </span>
                      <span
                        className={`font-mono font-semibold tabular-nums ${
                          net >= 0
                            ? 'text-[#059669] dark:text-[#34D399]'
                            : 'text-[#DC2626] dark:text-[#F87171]'
                        }`}
                      >
                        {net >= 0 ? '+' : ''}
                        {net.toFixed(2)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                      <span>
                        {accountName(tr.accountId)} · #{tr.brokerTicket}
                      </span>
                      <button
                        onClick={() => openJournal(tr)}
                        className="font-medium text-[#4F46E5] dark:text-[#A5B4FC]"
                      >
                        {tr.journalNotes || tr.strategyTag ? t.editNote : t.annotate}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Slide-Over CSV Import Drawer */}
      <SlideDrawer
        open={showImport}
        onClose={() => setShowImport(false)}
        title={t.importTitle}
        subtitle={t.formatHint}
      >
        <form onSubmit={handleImportCsv} className="space-y-4">
          <div>
            <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
              {t.allAccounts}
            </label>
            <select
              value={importAccountId || String(accounts[0]?.id || '')}
              onChange={(e) => setImportAccountId(e.target.value)}
              className="tcc-input mt-1"
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.customName}
                </option>
              ))}
            </select>
          </div>
          <code className="block overflow-x-auto rounded-lg border border-slate-200/80 bg-slate-50 px-3 py-2 font-mono text-[11px] text-[#0F172A] dark:border-white/[0.08] dark:bg-[#090B12] dark:text-[#A5B4FC]">
            ticket,symbol,BUY|SELL,volume,openPrice,profit,closePrice,commission,swap,openedAt,closedAt
          </code>
          <textarea
            rows={8}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            placeholder="1048821,XAUUSD,BUY,0.50,2640.50,415.00,2648.80,-3.50,0,2026-12-01T14:00:00Z,2026-12-01T16:15:00Z"
            className="tcc-input font-mono"
          />
          {importMsg && (
            <p className="text-xs text-[#059669] dark:text-[#34D399]">{importMsg}</p>
          )}
          <div className="flex justify-end gap-2 border-t border-slate-200/80 pt-4 dark:border-white/[0.07]">
            <button
              type="button"
              onClick={() => setShowImport(false)}
              className="tcc-btn-secondary rounded-lg px-4 py-2 text-xs"
            >
              {t.close}
            </button>
            <button type="submit" className="tcc-btn-gradient rounded-lg px-4 py-2 text-xs">
              {t.importRows}
            </button>
          </div>
        </form>
      </SlideDrawer>

      {/* Split-Pane Trade Dossier Slide-Over Drawer */}
      <SlideDrawer
        open={editingTrade !== null}
        onClose={() => setEditingTrade(null)}
        title={
          editingTrade
            ? `${t.dossierTitle} · ${editingTrade.symbol} ${editingTrade.direction} (#${editingTrade.brokerTicket})`
            : t.dossierTitle
        }
        subtitle={
          editingTrade
            ? `${accountName(editingTrade.accountId)} · ${new Date(
                editingTrade.openedAt,
              ).toLocaleString()} · ${formatDuration(computeDurationMinutes(editingTrade))}`
            : undefined
        }
        widthClass="max-w-3xl"
      >
        {editingTrade && (
          <form onSubmit={saveJournal} className="space-y-5">
            {/* Execution Metrics Summary Strip */}
            <div className="grid grid-cols-2 divide-x divide-y divide-slate-200/75 rounded-xl border border-slate-200/80 dark:divide-white/[0.06] dark:border-white/[0.08] sm:grid-cols-4 sm:divide-y-0">
              <div className="p-3">
                <span className="text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                  {t.colLots}
                </span>
                <div className="mt-0.5 font-mono text-xs font-semibold text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                  {editingTrade.volume}
                </div>
              </div>
              <div className="p-3">
                <span className="text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                  {t.colPrices}
                </span>
                <div className="mt-0.5 font-mono text-xs font-semibold text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                  {editingTrade.openPrice} → {editingTrade.closePrice ?? '—'}
                </div>
              </div>
              <div className="p-3">
                <span className="text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                  {t.slTp}
                </span>
                <div className="mt-0.5 font-mono text-xs font-semibold text-[#0F172A] dark:text-[#E5E7EB] tabular-nums">
                  {editingTrade.stopLoss ?? '—'} / {editingTrade.takeProfit ?? '—'}
                </div>
              </div>
              <div className="p-3">
                <span className="text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#9CA3AF]">
                  {t.colResult}
                </span>
                <div
                  className={`mt-0.5 font-mono text-xs font-semibold tabular-nums ${
                    editingTrade.profit + editingTrade.commission + editingTrade.swap >= 0
                      ? 'text-[#059669] dark:text-[#34D399]'
                      : 'text-[#DC2626] dark:text-[#F87171]'
                  }`}
                >
                  ${(editingTrade.profit + editingTrade.commission + editingTrade.swap).toFixed(2)}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              {/* Left Pane: Classification, Risk & Psychology */}
              <div className="space-y-3.5">
                <SectionHeader
                  title={lang === 'es' ? 'Clasificación y Riesgo' : 'Setup & Risk'}
                />
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                      {t.strategy}
                    </label>
                    <input
                      list="tcc-strategies-list"
                      value={strategyTag}
                      onChange={(e) => setStrategyTag(e.target.value)}
                      placeholder="London Breakout"
                      className="tcc-input mt-1"
                    />
                    <datalist id="tcc-strategies-list">
                      {strategies.map((s) => (
                        <option key={s.id} value={s.name} />
                      ))}
                    </datalist>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                      {t.timeframe}
                    </label>
                    <input
                      value={timeframe}
                      onChange={(e) => setTimeframe(e.target.value)}
                      placeholder="M15"
                      className="tcc-input mt-1 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                      {t.session}
                    </label>
                    <input
                      value={sessionTag}
                      onChange={(e) => setSessionTag(e.target.value)}
                      placeholder="New York AM"
                      className="tcc-input mt-1"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                      {t.rating}
                    </label>
                    <select
                      value={tradeRating}
                      onChange={(e) => setTradeRating(e.target.value)}
                      className="tcc-input mt-1"
                    >
                      <option value="">—</option>
                      {['A+', 'A', 'B', 'C', 'F'].map((g) => (
                        <option key={g} value={g}>
                          {g}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                      {t.riskMoney}
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={riskMoney}
                      onChange={(e) => {
                        const val = e.target.value;
                        setRiskMoney(val);
                        const bal = accountBalance(editingTrade.accountId);
                        if (bal > 0 && val !== '' && !Number.isNaN(Number(val))) {
                          setRiskPct(((Number(val) / bal) * 100).toFixed(2));
                        }
                      }}
                      placeholder="100.00"
                      className="tcc-input mt-1 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                      {t.riskPct}
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={riskPct}
                      onChange={(e) => setRiskPct(e.target.value)}
                      placeholder="1.00"
                      className="tcc-input mt-1 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                      {t.emotionBefore}
                    </label>
                    <select
                      value={emotionBefore}
                      onChange={(e) => setEmotionBefore(e.target.value)}
                      className="tcc-input mt-1"
                    >
                      {EMOTION_STATES.map((st) => (
                        <option key={st || 'none'} value={st}>
                          {st || '—'}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                      {t.emotionAfter}
                    </label>
                    <select
                      value={emotionAfter}
                      onChange={(e) => setEmotionAfter(e.target.value)}
                      className="tcc-input mt-1"
                    >
                      {EMOTION_STATES.map((st) => (
                        <option key={st || 'none'} value={st}>
                          {st || '—'}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                    {t.tags}
                  </label>
                  <input
                    value={journalTags}
                    onChange={(e) => setJournalTags(e.target.value)}
                    placeholder="A+, news, liquidity"
                    className="tcc-input mt-1"
                  />
                </div>

                <label className="flex cursor-pointer items-center gap-2 pt-1 text-xs text-[#0F172A] dark:text-[#E5E7EB]">
                  <input
                    type="checkbox"
                    checked={ruleFollowed}
                    onChange={(e) => setRuleFollowed(e.target.checked)}
                    className="accent-[#4F46E5]"
                  />
                  {t.ruleFollowed}
                </label>
              </div>

              {/* Right Pane: Screenshot Stage, Reasons & Notes */}
              <div className="space-y-3.5">
                <SectionHeader
                  title={lang === 'es' ? 'Gráfico y Bitácora' : 'Chart & Notes'}
                />
                <div>
                  <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                    {t.chartUrl}
                  </label>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <input
                      value={chartUrl.startsWith('data:') ? '[Imagen cargada]' : chartUrl}
                      onChange={(e) => setChartUrl(e.target.value)}
                      placeholder="https://..."
                      className="tcc-input flex-1 min-w-[160px]"
                    />
                    <label className="tcc-btn-secondary inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs">
                      <ImageIcon className="h-3.5 w-3.5 text-[#4F46E5] dark:text-[#A5B4FC]" />
                      {t.uploadScreenshot}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={handleImageUpload}
                        className="hidden"
                      />
                    </label>
                    {chartUrl && (
                      <button
                        type="button"
                        onClick={() => setChartUrl('')}
                        className="text-xs text-[#DC2626] dark:text-[#F87171] hover:underline"
                      >
                        {t.removeScreenshot}
                      </button>
                    )}
                  </div>
                  {chartUrl &&
                    (chartUrl.startsWith('https://') ||
                      chartUrl.startsWith('http://') ||
                      chartUrl.startsWith('data:image/')) && (
                      <img
                        src={chartUrl}
                        alt="Trade chart screenshot"
                        className="mt-2 max-h-44 w-full rounded-xl border border-slate-200/80 object-contain bg-black/20 dark:border-white/[0.08]"
                      />
                    )}
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                      {t.entryReason}
                    </label>
                    <input
                      value={entryReason}
                      onChange={(e) => setEntryReason(e.target.value)}
                      className="tcc-input mt-1"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                      {t.exitReason}
                    </label>
                    <input
                      value={exitReason}
                      onChange={(e) => setExitReason(e.target.value)}
                      className="tcc-input mt-1"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                    {t.notes}
                  </label>
                  <textarea
                    rows={4}
                    value={journalNotes}
                    onChange={(e) => setJournalNotes(e.target.value)}
                    className="tcc-input mt-1"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200/80 pt-4 dark:border-white/[0.07]">
              <button
                type="button"
                onClick={() => setEditingTrade(null)}
                className="tcc-btn-secondary rounded-lg px-4 py-2 text-xs"
              >
                {t.cancel}
              </button>
              <button type="submit" className="tcc-btn-gradient rounded-lg px-4 py-2 text-xs">
                {t.saveJournal}
              </button>
            </div>
          </form>
        )}
      </SlideDrawer>
    </div>
  );
};
