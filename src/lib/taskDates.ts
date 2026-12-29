/** ローカルタイムゾーンの YYYY-MM-DD */
export function localDateString(from: number = Date.now()): string {
  const d = new Date(from);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function isDateString(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() + 1 === month && date.getUTCDate() === day;
}

export function isTimeString(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function dateInTimeZone(timeZone: string, from: number = Date.now()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(from);
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function timeInTimeZone(timeZone: string, from: number = Date.now()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(from);
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? '';
  return `${part('hour')}:${part('minute')}`;
}

export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

// Deadlines are wall-clock values. Keep them in the selected day, even outside the task time zone.
export function taskDeadlineLabel(date: string, time: string | undefined, language: 'ja' | 'en', today?: string, relative = true): string {
  const [year, month, day] = date.split('-');
  const sameYear = year === today?.slice(0, 4);
  const label = relative && date === today ? (language === 'en' ? 'Today' : '今日')
    : language === 'en' ? `${Number(month)}/${Number(day)}${sameYear ? '' : '/' + year}`
    : (sameYear ? date.slice(5) : date).replaceAll('-', '/');
  if (!time) return label;
  if (language === 'ja' || !isTimeString(time)) return `${label} ${time}`;
  const hour = Number(time.slice(0, 2));
  return `${label} ${hour % 12 || 12}:${time.slice(3)} ${hour < 12 ? 'AM' : 'PM'}`;
}
