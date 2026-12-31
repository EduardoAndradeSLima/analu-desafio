export interface ZonedDateParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number; // 0-23
  minute: number; // 0-59
  second: number; // 0-59
  dayOfWeek: number; // 0 = Sunday .. 6 = Saturday
  ymd: string; // YYYY-MM-DD
  hm: string; // HH:mm
  minuteOfDay: number;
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

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = formatterCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      weekday: "short",
      hourCycle: "h23",
    });
    formatterCache.set(timeZone, fmt);
  }
  return fmt;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function getZonedParts(utcMs: number, timeZone: string): ZonedDateParts {
  const parts = getFormatter(timeZone).formatToParts(new Date(utcMs));
  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== "literal") map[part.type] = part.value;
  }
  const year = Number(map.year);
  const month = Number(map.month);
  const day = Number(map.day);
  const rawHour = Number(map.hour);
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(map.minute);
  const second = Number(map.second);
  const dayOfWeek = WEEKDAY_MAP[map.weekday ?? "Sun"] ?? 0;

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    dayOfWeek,
    ymd: `${year}-${pad2(month)}-${pad2(day)}`,
    hm: `${pad2(hour)}:${pad2(minute)}`,
    minuteOfDay: hour * 60 + minute,
  };
}

export function getTimeZoneOffsetMs(utcMs: number, timeZone: string): number {
  const p = getZonedParts(utcMs, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const truncatedUtc = Math.floor(utcMs / 1000) * 1000;
  return asUtc - truncatedUtc;
}

export function parseYmd(ymd: string): { year: number; month: number; day: number } {
  const [y, m, d] = ymd.split("-").map(Number);
  if (!y || !m || !d) {
    throw new Error(`Data invalida: ${ymd}`);
  }
  return { year: y, month: m, day: d };
}

/**
 * Converts a wall-clock date/time in an IANA timezone to UTC milliseconds.
 * Performs two-pass offset adjustment to stay exact across DST transitions.
 */
export function localDateTimeToUtcMs(
  ymd: string,
  hour: number,
  minute: number,
  timeZone: string,
): number {
  const { year, month, day } = parseYmd(ymd);
  const naiveUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const offset1 = getTimeZoneOffsetMs(naiveUtc, timeZone);
  let candidate = naiveUtc - offset1;
  const offset2 = getTimeZoneOffsetMs(candidate, timeZone);
  if (offset2 !== offset1) {
    candidate = naiveUtc - offset2;
  }
  return candidate;
}

export function addDaysToYmd(ymd: string, days: number): string {
  const { year, month, day } = parseYmd(ymd);
  const d = new Date(Date.UTC(year, month - 1, day + days));
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

export function getDayBoundsUtcMs(
  ymd: string,
  timeZone: string,
): { startMs: number; endMs: number } {
  const startMs = localDateTimeToUtcMs(ymd, 0, 0, timeZone);
  const nextYmd = addDaysToYmd(ymd, 1);
  const endMs = localDateTimeToUtcMs(nextYmd, 0, 0, timeZone);
  return { startMs, endMs };
}

export function getDayOfWeekFromYmd(ymd: string): number {
  const { year, month, day } = parseYmd(ymd);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export function isSpringForwardGap(
  ymd: string,
  hour: number,
  minute: number,
  timeZone: string,
): boolean {
  const utcMs = localDateTimeToUtcMs(ymd, hour, minute, timeZone);
  const resolved = getZonedParts(utcMs, timeZone);
  return resolved.ymd !== ymd || resolved.hour !== hour || resolved.minute !== minute;
}

export function formatShortDatePtBr(ymd: string): string {
  const { month, day } = parseYmd(ymd);
  return `${pad2(day)}/${pad2(month)}`;
}

export function formatWeekdayShortPtBr(dayOfWeek: number): string {
  const labels = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
  return labels[dayOfWeek] ?? "Dom";
}

export function formatWeekdayFullPtBr(dayOfWeek: number): string {
  const labels = [
    "domingo",
    "segunda-feira",
    "terça-feira",
    "quarta-feira",
    "quinta-feira",
    "sexta-feira",
    "sábado",
  ];
  return labels[dayOfWeek] ?? "domingo";
}

export function formatTimeInZone(utcMs: number, timeZone: string): string {
  return getZonedParts(utcMs, timeZone).hm;
}

export function formatDateTimeInZone(utcMs: number, timeZone: string): string {
  const p = getZonedParts(utcMs, timeZone);
  return `${pad2(p.day)}/${pad2(p.month)}/${p.year} ${p.hm}`;
}

export function getTimeZoneLabel(timeZone: string): string {
  if (timeZone === "America/Sao_Paulo") return "BRT (SP)";
  if (timeZone === "America/Manaus") return "AMT (Manaus)";
  if (timeZone === "America/New_York") return "ET (NY)";
  if (timeZone === "UTC") return "UTC";
  return timeZone;
}
