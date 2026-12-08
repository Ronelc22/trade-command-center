export type EffectiveCopyMode = 'RUNNING' | 'PAUSED_NEW' | 'STOPPED';

export interface ScheduleRuleInput {
  id?: number;
  name: string;
  timezone: string;
  daysOfWeekJson: string;
  startTime: string;
  endTime: string;
  isActive: boolean;
  closePositionsOnEnd: boolean;
}

export interface ScheduleExceptionInput {
  id?: number;
  exceptionDate: string; // YYYY-MM-DD
  exceptionType: 'HOLIDAY_BLOCK' | 'CUSTOM_WINDOW';
  startTime: string;
  endTime: string;
  note: string;
}

export interface ScheduleEvaluation {
  mode: 'AUTO' | 'MANUAL';
  effectiveState: EffectiveCopyMode;
  allowNewCopies: boolean;
  allowLifecycleSync: boolean; // SL/TP modify, partial close, full close, cancel pending
  shouldCloseOnSessionEnd: boolean;
  activeRuleName: string | null;
  timezone: string;
  localDate: string;
  localTime: string;
  localWeekday: number; // 0=Sun..6=Sat
  reason: string;
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function parseTimeToMinutes(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (!m) return -1;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return -1;
  return h * 60 + min;
}

export function getZonedParts(date: Date, timeZone: string): {
  localDate: string;
  localTime: string;
  minutesOfDay: number;
  weekday: number;
  prevLocalDate: string;
  prevWeekday: number;
} {
  let safeTz = timeZone || 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', {timeZone: safeTz}).format(date);
  } catch {
    safeTz = 'UTC';
  }

  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: safeTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  });

  const parts = fmt.formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const year = get('year');
  const month = get('month');
  const day = get('day');
  const hour = Number(get('hour')) % 24;
  const minute = Number(get('minute'));
  const weekdayStr = get('weekday');
  const weekday = WEEKDAY_MAP[weekdayStr] ?? 0;

  // Previous calendar day in the same IANA timezone (handles DST cleanly)
  const prevInstant = new Date(date.getTime() - 24 * 3600_000);
  const prevParts = fmt.formatToParts(prevInstant);
  const getPrev = (type: string) => prevParts.find((p) => p.type === type)?.value ?? '';
  const prevLocalDate = `${getPrev('year')}-${getPrev('month')}-${getPrev('day')}`;
  const prevWeekday = WEEKDAY_MAP[getPrev('weekday')] ?? ((weekday + 6) % 7);

  return {
    localDate: `${year}-${month}-${day}`,
    localTime: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
    minutesOfDay: hour * 60 + minute,
    weekday,
    prevLocalDate,
    prevWeekday,
  };
}

function isWithinTimeWindow(
  minutesOfDay: number,
  weekday: number,
  prevWeekday: number,
  allowedDays: number[],
  startTime: string,
  endTime: string,
): boolean {
  const startMin = parseTimeToMinutes(startTime);
  const endMin = parseTimeToMinutes(endTime);
  if (startMin < 0 || endMin < 0) return false;

  if (startMin === endMin) {
    // 24h window on allowedDays
    return allowedDays.includes(weekday);
  }

  if (startMin < endMin) {
    return allowedDays.includes(weekday) && minutesOfDay >= startMin && minutesOfDay < endMin;
  }

  // Overnight session (e.g. 22:00 -> 06:00)
  const inLatePart = allowedDays.includes(weekday) && minutesOfDay >= startMin;
  const inMorningCarryover = allowedDays.includes(prevWeekday) && minutesOfDay < endMin;
  return inLatePart || inMorningCarryover;
}

export function evaluateVpsSchedule(params: {
  scheduleMode: 'AUTO' | 'MANUAL';
  manualCopyState: 'ACTIVE' | 'PAUSED_NEW' | 'STOPPED';
  closeOnSessionEnd: boolean;
  rules: ScheduleRuleInput[];
  exceptions: ScheduleExceptionInput[];
  now?: Date;
}): ScheduleEvaluation {
  const now = params.now ?? new Date();
  const primaryTz =
    params.rules.find((r) => r.isActive)?.timezone ||
    params.rules[0]?.timezone ||
    'America/New_York';
  const zoned = getZonedParts(now, primaryTz);

  if (params.scheduleMode === 'MANUAL') {
    if (params.manualCopyState === 'ACTIVE') {
      return {
        mode: 'MANUAL',
        effectiveState: 'RUNNING',
        allowNewCopies: true,
        allowLifecycleSync: true,
        shouldCloseOnSessionEnd: false,
        activeRuleName: null,
        timezone: primaryTz,
        localDate: zoned.localDate,
        localTime: zoned.localTime,
        localWeekday: zoned.weekday,
        reason: 'Modo manual activo (START COPYING).',
      };
    }

    if (params.manualCopyState === 'PAUSED_NEW') {
      return {
        mode: 'MANUAL',
        effectiveState: 'PAUSED_NEW',
        allowNewCopies: false,
        allowLifecycleSync: true, // Always continue SL/TP and closes for existing trades
        shouldCloseOnSessionEnd: false,
        activeRuleName: null,
        timezone: primaryTz,
        localDate: zoned.localDate,
        localTime: zoned.localTime,
        localWeekday: zoned.weekday,
        reason: 'Nuevas copias pausadas manualmente; gestión de SL/TP y cierres activa.',
      };
    }

    return {
      mode: 'MANUAL',
      effectiveState: 'STOPPED',
      allowNewCopies: false,
      allowLifecycleSync: false,
      shouldCloseOnSessionEnd: false,
      activeRuleName: null,
      timezone: primaryTz,
      localDate: zoned.localDate,
      localTime: zoned.localTime,
      localWeekday: zoned.weekday,
      reason: 'Copiador detenido manualmente (STOP COPYING).',
    };
  }

  // AUTO schedule mode
  // 1. Check date exceptions / holidays in primary or rule timezone
  const blockException = params.exceptions.find(
    (ex) => ex.exceptionDate === zoned.localDate && ex.exceptionType === 'HOLIDAY_BLOCK',
  );
  if (blockException) {
    return {
      mode: 'AUTO',
      effectiveState: 'PAUSED_NEW',
      allowNewCopies: false,
      allowLifecycleSync: true,
      shouldCloseOnSessionEnd: params.closeOnSessionEnd,
      activeRuleName: blockException.note || 'Día festivo / Bloqueo',
      timezone: primaryTz,
      localDate: zoned.localDate,
      localTime: zoned.localTime,
      localWeekday: zoned.weekday,
      reason: `Excepción de calendario activa (${blockException.exceptionDate}): ${blockException.note || 'Festivo'}.`,
    };
  }

  const customWindow = params.exceptions.find(
    (ex) => ex.exceptionDate === zoned.localDate && ex.exceptionType === 'CUSTOM_WINDOW',
  );
  if (customWindow) {
    const startMin = parseTimeToMinutes(customWindow.startTime);
    const endMin = parseTimeToMinutes(customWindow.endTime);
    const inCustom =
      startMin >= 0 &&
      endMin >= 0 &&
      (startMin < endMin
        ? zoned.minutesOfDay >= startMin && zoned.minutesOfDay < endMin
        : zoned.minutesOfDay >= startMin || zoned.minutesOfDay < endMin);

    if (inCustom) {
      return {
        mode: 'AUTO',
        effectiveState: 'RUNNING',
        allowNewCopies: true,
        allowLifecycleSync: true,
        shouldCloseOnSessionEnd: params.closeOnSessionEnd,
        activeRuleName: customWindow.note || `Ventana especial ${customWindow.exceptionDate}`,
        timezone: primaryTz,
        localDate: zoned.localDate,
        localTime: zoned.localTime,
        localWeekday: zoned.weekday,
        reason: `Sesión especial activa (${customWindow.startTime}–${customWindow.endTime} ${primaryTz}).`,
      };
    }

    return {
      mode: 'AUTO',
      effectiveState: 'PAUSED_NEW',
      allowNewCopies: false,
      allowLifecycleSync: true,
      shouldCloseOnSessionEnd: params.closeOnSessionEnd,
      activeRuleName: customWindow.note || customWindow.exceptionDate,
      timezone: primaryTz,
      localDate: zoned.localDate,
      localTime: zoned.localTime,
      localWeekday: zoned.weekday,
      reason: `Fuera de ventana especial (${customWindow.startTime}–${customWindow.endTime} ${primaryTz}).`,
    };
  }

  // 2. Evaluate weekly rules (supports multiple sessions and per-rule IANA timezone + DST)
  const activeRules = params.rules.filter((r) => r.isActive);
  if (activeRules.length === 0) {
    // No active schedule rules configured -> allow execution unless stopped manually
    return {
      mode: 'AUTO',
      effectiveState: 'RUNNING',
      allowNewCopies: true,
      allowLifecycleSync: true,
      shouldCloseOnSessionEnd: false,
      activeRuleName: null,
      timezone: primaryTz,
      localDate: zoned.localDate,
      localTime: zoned.localTime,
      localWeekday: zoned.weekday,
      reason: 'Sin restricciones horarias configuradas (24/7).',
    };
  }

  for (const rule of activeRules) {
    let days: number[] = [1, 2, 3, 4, 5];
    try {
      const parsed = JSON.parse(rule.daysOfWeekJson);
      if (Array.isArray(parsed)) {
        days = parsed.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
      }
    } catch {
      days = [1, 2, 3, 4, 5];
    }

    const rZoned = getZonedParts(now, rule.timezone || primaryTz);
    const matches = isWithinTimeWindow(
      rZoned.minutesOfDay,
      rZoned.weekday,
      rZoned.prevWeekday,
      days,
      rule.startTime,
      rule.endTime,
    );

    if (matches) {
      return {
        mode: 'AUTO',
        effectiveState: 'RUNNING',
        allowNewCopies: true,
        allowLifecycleSync: true,
        shouldCloseOnSessionEnd: rule.closePositionsOnEnd || params.closeOnSessionEnd,
        activeRuleName: rule.name,
        timezone: rule.timezone || primaryTz,
        localDate: rZoned.localDate,
        localTime: rZoned.localTime,
        localWeekday: rZoned.weekday,
        reason: `Sesión programada activa: ${rule.name} (${rule.startTime}–${rule.endTime} ${rule.timezone}).`,
      };
    }
  }

  // Outside all scheduled windows:
  // CRITICAL requirement: stop accepting NEW operations, NEVER block SL/TP/close propagation!
  return {
    mode: 'AUTO',
    effectiveState: 'PAUSED_NEW',
    allowNewCopies: false,
    allowLifecycleSync: true,
    shouldCloseOnSessionEnd:
      params.closeOnSessionEnd || activeRules.some((r) => r.closePositionsOnEnd),
    activeRuleName: null,
    timezone: primaryTz,
    localDate: zoned.localDate,
    localTime: zoned.localTime,
    localWeekday: zoned.weekday,
    reason: 'Fuera de horario programado: nuevas copias bloqueadas; sincronización de SL/TP y cierres activa.',
  };
}
