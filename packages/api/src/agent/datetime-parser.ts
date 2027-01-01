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

export function resolveRelativeDate(normalized: string, nowMs: number, timeZone: string): string | null {
  const today = getZonedParts(nowMs, timeZone).ymd;
  if (normalized.includes("depois de amanha")) return addDaysToYmd(today, 2);
  if (normalized.includes("amanha")) return addDaysToYmd(today, 1);
  if (normalized.includes("hoje")) return today;

  const dm = /\b(\d{1,2})\/(\d{1,2})\b/.exec(normalized);
  if (dm) {
    const day = Number(dm[1]);
    const month = Number(dm[2]);
    const nowYear = getZonedParts(nowMs, timeZone).year;
    if (isValidCalendarDate(nowYear, month, day)) {
      let ymd = `${nowYear}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      if (ymd < today) {
        if (!isValidCalendarDate(nowYear + 1, month, day)) return null;
        ymd = `${nowYear + 1}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      }
      return ymd;
    }
    // Reject impossible calendar dates like 31/02
    return null;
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
  for (const [token, targetDow] of weekdays) {
    if (new RegExp(`\\b${token}\\b`).test(normalized)) {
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

  // Reject counter phrases such as "as 2 consultas" or "as 3 vezes"
  const asNumRe = new RegExp(`\\bas\\s+([01]?\\d|2[0-3])\\b(?!\\s+${COUNTER_NOUNS}\\b)`);
  const asNum = asNumRe.exec(normalized);
  if (asNum) {
    const hour = Number(asNum[1]);
    if (hour >= 7 && hour <= 22) return `${String(hour).padStart(2, "0")}:00`;
  }
  return null;
}
