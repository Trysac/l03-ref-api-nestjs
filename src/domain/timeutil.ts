/** Wire timestamps: UTC RFC 3339 ending in `Z` (spec 3.8). */

const RFC3339 = /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(\.\d+)?([Zz]|([+-])(\d{2}):(\d{2}))$/;

export function parseTimestamp(value: string): Date {
  const m = RFC3339.exec(value);
  if (!m) throw new Error(`not an RFC 3339 timestamp: ${value}`);
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6]);
  const offHour = m[10] ? Number(m[10]) : 0;
  const offMinute = m[11] ? Number(m[11]) : 0;
  if (hour > 23 || minute > 59 || second > 59 || offHour > 23 || offMinute > 59) {
    throw new Error(`invalid time: ${value}`);
  }
  const probe = new Date(Date.UTC(year, month - 1, day));
  probe.setUTCFullYear(year);
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
    throw new Error(`invalid date: ${value}`);
  }
  const fraction = m[7] ? Math.floor(Number(`0${m[7]}`) * 1000) : 0;
  const date = new Date(Date.UTC(2000, month - 1, day, hour, minute, second, fraction));
  date.setUTCFullYear(year);
  let ms = date.getTime();
  if (m[9]) {
    const offset = (offHour * 60 + offMinute) * 60_000;
    ms += m[9] === '+' ? -offset : offset;
  }
  return new Date(ms);
}

const pad = (n: number, width = 2): string => String(n).padStart(width, '0');

export function formatTimestamp(value: Date): string {
  const base = `${pad(value.getUTCFullYear(), 4)}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())}T${pad(value.getUTCHours())}:${pad(value.getUTCMinutes())}:${pad(value.getUTCSeconds())}`;
  const ms = value.getUTCMilliseconds();
  return ms ? `${base}.${pad(ms, 3)}Z` : `${base}Z`;
}

export function isRfc3339(value: string): boolean {
  try {
    parseTimestamp(value);
    return true;
  } catch {
    return false;
  }
}
