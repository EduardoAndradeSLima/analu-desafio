import { addDaysToYmd, getDayOfWeekFromYmd, getZonedParts } from "@analu/core";

export function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

const isoDow = (d: number) => (d === 0 ? 7 : d);

export function resolveRelativeDate(normalized: string, nowMs: number, timeZone: string): string | null {
  const { ymd: today, year: nowYear, month: nowMonth, day: nowDay, dayOfWeek: todayDow } = getZonedParts(nowMs, timeZone);
  if (normalized.includes("depois de amanha")) return addDaysToYmd(today, 2);
  if (normalized.includes("amanha")) return addDaysToYmd(today, 1);
  if (normalized.includes("hoje")) return today;

  // Explicit DD/MM with year rollover
  const dm = /\b(\d{1,2})\/(\d{1,2})\b/.exec(normalized);
  if (dm) {
    const day = Number(dm[1]);
    const month = Number(dm[2]);
    if (isValidCalendarDate(nowYear, month, day)) {
      let ymd = `${nowYear}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      if (ymd < today) {
        if (!isValidCalendarDate(nowYear + 1, month, day)) return null;
        ymd = `${nowYear + 1}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      }
      return ymd;
    }
    return null;
  }

  // Day-of-month only (e.g., "dia 3" when today is day 28 -> next month/year)
  const dayOnly = /\bdia\s+(\d{1,2})\b(?!\s*\/)/.exec(normalized);
  if (dayOnly) {
    const dayNum = Number(dayOnly[1]);
    if (dayNum < 1 || dayNum > 31) return null;
    if (dayNum >= nowDay) {
      if (!isValidCalendarDate(nowYear, nowMonth, dayNum)) return null;
      return `${nowYear}-${String(nowMonth).padStart(2, "0")}-${String(dayNum).padStart(2, "0")}`;
    }
    const nextMonth = nowMonth === 12 ? 1 : nowMonth + 1;
    const nextYear = nowMonth === 12 ? nowYear + 1 : nowYear;
    if (!isValidCalendarDate(nextYear, nextMonth, dayNum)) return null;
    return `${nextYear}-${String(nextMonth).padStart(2, "0")}-${String(dayNum).padStart(2, "0")}`;
  }

  const weekdays: Array<[string, number]> = [
    ["domingo", 0],
    ["dom", 0],
    ["segunda", 1],
    ["seg", 1],
    ["terca", 2],
    ["ter", 2],
    ["quarta", 3],
    ["qua", 3],
    ["quinta", 4],
    ["qui", 4],
    ["sexta", 5],
    ["sex", 5],
    ["sabado", 6],
    ["sab", 6],
  ];

  const daysToNextMonday = 8 - isoDow(todayDow);

  for (const [token, targetDow] of weekdays) {
    const nextWeekRe = new RegExp(
      `\\b(?:${token}(?:-feira)?\\s+(?:que\\s+vem|da\\s+semana\\s+que\\s+vem|da\\s+proxima\\s+semana)|proxim[oa]\\s+${token}(?:-feira)?)\\b`,
    );
    if (nextWeekRe.test(normalized)) {
      return addDaysToYmd(today, daysToNextMonday + isoDow(targetDow) - 1);
    }
  }

  for (const [token, targetDow] of weekdays) {
    if (new RegExp(`\\b${token}(?:-feira)?\\b`).test(normalized)) {
      for (let i = 1; i <= 7; i += 1) {
        const candidate = addDaysToYmd(today, i);
        if (getDayOfWeekFromYmd(candidate) === targetDow) return candidate;
      }
    }
  }
  return null;
}

const COUNTER_NOUNS =
  "(?:consultas?|vezes?|pessoas?|dias?|semanas?|meses?|exames?|minutos?|criancas?|filhos?|dependentes?|opcoes?|horarios?|vagas?|reais?)";

export function extractTimeHm(normalized: string): string | null {
  const colon = /\b([01]?\d|2[0-3]):([0-5]\d)\b/.exec(normalized);
  if (colon) return `${colon[1]!.padStart(2, "0")}:${colon[2]}`;

  const halfHour = /\b([01]?\d|2[0-3])\s+e\s+meia\b/.exec(normalized);
  if (halfHour) return `${halfHour[1]!.padStart(2, "0")}:30`;

  const hFormat = /\b([01]?\d|2[0-3])\s*(?:h|horas?)\s*([0-5]\d)?\b/.exec(normalized);
  if (hFormat) return `${hFormat[1]!.padStart(2, "0")}:${(hFormat[2] ?? "00").padStart(2, "0")}`;

  const asNumRe = new RegExp(`\\bas\\s+([01]?\\d|2[0-3])\\b(?!\\s+${COUNTER_NOUNS}\\b)`);
  const asNum = asNumRe.exec(normalized);
  if (asNum) {
    const hour = Number(asNum[1]);
    if (hour >= 7 && hour <= 22) return `${String(hour).padStart(2, "0")}:00`;
  }
  return null;
}
