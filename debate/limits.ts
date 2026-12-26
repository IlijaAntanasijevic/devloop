import type { Limits, Window } from './types.ts';

type EventWindow = { status?: string; utilization?: number; resetsAt?: number };
export type LimitInfo = EventWindow & { rateLimitType?: string; unifiedWindows?: Record<string, EventWindow> };

const toWindow = (w: EventWindow): Window | undefined =>
  w.resetsAt === undefined || (w.utilization === undefined && w.status !== 'rejected')
    ? undefined
    : { percent: w.status === 'rejected' ? 100 : Math.round(100 * w.utilization!), resetsAt: w.resetsAt * 1000, rejected: w.status === 'rejected' };

// The CLI's rate_limit_event is not fully documented: whatever is missing keeps the last known value.
export function readLimits(info: LimitInfo, last: Limits): Limits {
  const own = toWindow(info);
  return {
    fiveHour: (info.rateLimitType === 'five_hour' && own?.rejected && own) || toWindow(info.unifiedWindows?.five_hour ?? {}) || last.fiveHour,
    // seven_day_opus and the like are weekly limits too, seen only when they reject.
    weekly: (info.rateLimitType?.startsWith('seven_day') && own?.rejected && own) || toWindow(info.unifiedWindows?.seven_day ?? {}) || last.weekly,
  };
}

const LIMIT_TEXT = /hit your .*limit/i;
export const isLimitText = (text: string) => LIMIT_TEXT.test(text);

// Without a limit event the error text is all there is: "You've hit your 5-hour limit · resets 2:30pm (Europe/Paris)", in the machine's own time zone.
export function limitsFromText(text: string, now = Date.now()): Limits {
  const m = /resets (\d{1,2})(?::(\d{2}))?(am|pm)/i.exec(text);
  if (!isLimitText(text) || /week/i.test(text) || !m) return {};
  const at = new Date(now);
  at.setHours((Number(m[1]) % 12) + (m[3].toLowerCase() === 'pm' ? 12 : 0), Number(m[2] ?? 0), 0, 0);
  if (at.getTime() <= now) at.setDate(at.getDate() + 1);
  return { fiveHour: { percent: 100, resetsAt: at.getTime(), rejected: true } };
}

const pad = (n: number) => String(n).padStart(2, '0');
export const clock = (ms: number) => `${pad(new Date(ms).getHours())}:${pad(new Date(ms).getMinutes())}`;
export const dateTime = (ms: number) => `${new Date(ms).getFullYear()}-${pad(new Date(ms).getMonth() + 1)}-${pad(new Date(ms).getDate())} ${clock(ms)}`;

// For the status line; a window whose reset has passed says nothing about now.
export function limitsText(l: Limits, now = Date.now()): string {
  const parts = [];
  if (l.fiveHour && l.fiveHour.resetsAt > now) parts.push(`5h limit ${l.fiveHour.percent}%, resets ${clock(l.fiveHour.resetsAt)}`);
  if (l.weekly && l.weekly.resetsAt > now) parts.push(`week ${l.weekly.percent}%`);
  return parts.join(' · ');
}
