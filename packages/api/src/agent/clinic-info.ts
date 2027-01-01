import {
  addDaysToYmd,
  formatShortDatePtBr,
  formatTimeInZone,
  getDayOfWeekFromYmd,
  listAvailableSlots,
  type Appointment,
  type Clinic,
  type Professional,
  type ScheduleBlock,
  type Service,
} from "@analu/core";

export interface NextAvailableDay {
  dateYmd: string;
  dateLabel: string;
  weekdayLabel: string;
  sampleSlots: string[];
  totalSlots: number;
}

export interface AlternativeProAvailability {
  professionalId: string;
  professionalName: string;
  specialty: string;
  dateYmd: string;
  dateLabel: string;
  weekdayLabel: string;
  sampleSlots: string[];
}

const WEEKDAY_SHORT = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

function minToHm(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

export function formatWeekdayShortPtBr(ymd: string): string {
  return WEEKDAY_SHORT[getDayOfWeekFromYmd(ymd)] ?? "";
}

export function formatProfessionalSchedulePtBr(pro: Professional): string {
  if (pro.workingHours.length === 0) return "sob consulta";
  const sorted = [...pro.workingHours].sort((a, b) => {
    const da = a.dayOfWeek === 0 ? 7 : a.dayOfWeek;
    const db = b.dayOfWeek === 0 ? 7 : b.dayOfWeek;
    return da - db;
  });

  const groups: Array<{ startDay: number; endDay: number; startMin: number; endMin: number }> = [];
  for (const rule of sorted) {
    const prev = groups[groups.length - 1];
    const isConsecutive =
      prev &&
      prev.startMin === rule.startMinute &&
      prev.endMin === rule.endMinute &&
      rule.dayOfWeek !== 0 &&
      prev.endDay + 1 === rule.dayOfWeek;
    if (isConsecutive) {
      prev.endDay = rule.dayOfWeek;
    } else {
      groups.push({
        startDay: rule.dayOfWeek,
        endDay: rule.dayOfWeek,
        startMin: rule.startMinute,
        endMin: rule.endMinute,
      });
    }
  }

  return groups
    .map((g) => {
      const dayTxt =
        g.startDay === g.endDay
          ? WEEKDAY_SHORT[g.startDay]
          : `${WEEKDAY_SHORT[g.startDay]} a ${WEEKDAY_SHORT[g.endDay]}`;
      return `${dayTxt} das ${minToHm(g.startMin)} às ${minToHm(g.endMin)}`;
    })
    .join(", ");
}

export function pickNearestWorkingDate(
  pro: Professional,
  startYmd: string,
  maxDaysAhead = 14,
): string {
  const workDays = new Set(pro.workingHours.map((r) => r.dayOfWeek));
  if (workDays.size === 0) return startYmd;
  for (let i = 0; i <= maxDaysAhead; i += 1) {
    const candidate = addDaysToYmd(startYmd, i);
    if (workDays.has(getDayOfWeekFromYmd(candidate))) return candidate;
  }
  return startYmd;
}

export function scanNextAvailableDays(params: {
  clinic: Clinic;
  professional: Professional;
  service: Service;
  afterYmd: string;
  nowMs: number;
  blocks: ScheduleBlock[];
  appointments: Appointment[];
  maxResults?: number;
  maxScanDays?: number;
  includeStart?: boolean;
}): NextAvailableDay[] {
  const maxResults = params.maxResults ?? 3;
  const maxScanDays = params.maxScanDays ?? 10;
  const startOffset = params.includeStart ? 0 : 1;
  const found: NextAvailableDay[] = [];

  for (let i = startOffset; i <= maxScanDays && found.length < maxResults; i += 1) {
    const dateYmd = addDaysToYmd(params.afterYmd, i);
    const slots = listAvailableSlots({
      clinic: params.clinic,
      professional: params.professional,
      service: params.service,
      dateYmd,
      nowMs: params.nowMs,
      blocks: params.blocks,
      appointments: params.appointments,
    });
    if (slots.length === 0) continue;
    found.push({
      dateYmd,
      dateLabel: formatShortDatePtBr(dateYmd),
      weekdayLabel: formatWeekdayShortPtBr(dateYmd),
      sampleSlots: slots.slice(0, 3).map((s) => formatTimeInZone(s.startsAtMs, params.clinic.timeZone)),
      totalSlots: slots.length,
    });
  }
  return found;
}

export function renderProfessionalsReply(
  clinic: Clinic,
  professionals: Professional[],
  services: Service[],
): string {
  const proLines = professionals.map(
    (p) => `${p.name} (${p.specialty}, ${p.registryCode}) — ${formatProfessionalSchedulePtBr(p)}`,
  );
  const svcSummary = services.map((s) => `${s.name} (${s.durationMin} min, R$ ${s.priceBrl})`).join("; ");
  return `Na ${clinic.name}, atendem: ${proLines.join(" | ")}. Atendimentos disponíveis: ${svcSummary}. Com qual profissional você gostaria de ver horários?`;
}

export function renderServicesReply(clinic: Clinic, services: Service[]): string {
  const list = services.map((s) => `${s.name} (${s.durationMin} min, R$ ${s.priceBrl})`).join("; ");
  return `Na ${clinic.name}, oferecemos: ${list}. Aceitamos ${clinic.policies.acceptedInsurance.join(", ")}. Quer ver horários para algum desses atendimentos?`;
}

export function renderWorkingDaysSummary(params: {
  clinic: Clinic;
  upcomingByPro: Array<{
    pro: Professional;
    nextDays: Array<{ dateYmd: string; dateLabel: string; weekdayLabel: string; sampleSlots: string[] }>;
  }>;
}): string {
  const parts = params.upcomingByPro.map(({ pro, nextDays }) => {
    const sched = formatProfessionalSchedulePtBr(pro);
    if (nextDays.length === 0) return `${pro.name} (${pro.specialty}): ${sched}`;
    const daysTxt = nextDays
      .slice(0, 2)
      .map((d) => `${d.weekdayLabel} ${d.dateLabel} (${d.sampleSlots.slice(0, 3).join(", ")})`)
      .join(" e ");
    return `${pro.name} (${pro.specialty}): atende ${sched}; próximas vagas em ${daysTxt}`;
  });
  return `Atendimentos da ${params.clinic.name}: ${parts.join(" | ")}. Qual profissional e dia você prefere?`;
}
