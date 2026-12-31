import {
  addDaysToYmd,
  getDayOfWeekFromYmd,
  getZonedParts,
  localDateTimeToUtcMs,
} from "./timezone.js";
import type {
  Appointment,
  Clinic,
  Professional,
  ScheduleBlock,
  Service,
  SlotExplanation,
  SlotViolation,
} from "./types.js";

const ACTIVE_OCCUPYING_STATUSES = new Set(["awaiting_confirmation", "confirmed"]);
const MINUTE_MS = 60_000;

export function rangesOverlap(
  aStartMs: number,
  aEndMs: number,
  bStartMs: number,
  bEndMs: number,
): boolean {
  return aStartMs < bEndMs && bStartMs < aEndMs;
}

export interface ExplainSlotInput {
  clinic: Clinic;
  professional: Professional;
  service: Service;
  startsAtMs: number;
  nowMs: number;
  blocks: ScheduleBlock[];
  appointments: Appointment[];
  ignoreAppointmentId?: string;
}

export function explainSlot(input: ExplainSlotInput): SlotExplanation {
  const {
    clinic,
    professional,
    service,
    startsAtMs,
    nowMs,
    blocks,
    appointments,
    ignoreAppointmentId,
  } = input;

  const durationMs = service.durationMin * MINUTE_MS;
  const endsAtMs = startsAtMs + durationMs;
  const violations: SlotViolation[] = [];

  if (service.durationMin <= 0 || !Number.isFinite(durationMs)) {
    violations.push({
      code: "INVALID_DURATION",
      message: "Duração do serviço inválida.",
    });
    return { startsAtMs, endsAtMs, available: false, violations };
  }

  if (startsAtMs <= nowMs) {
    violations.push({
      code: "PAST_TIME",
      message: "Horário já passou em relação ao momento atual.",
    });
  } else if (startsAtMs < nowMs + clinic.minNoticeMin * MINUTE_MS) {
    violations.push({
      code: "BEFORE_MIN_NOTICE",
      message: `Exige antecedência mínima de ${clinic.minNoticeMin} minutos.`,
    });
  }

  const todayYmd = getZonedParts(nowMs, clinic.timeZone).ymd;
  const maxYmd = addDaysToYmd(todayYmd, clinic.horizonDays);
  const startLocal = getZonedParts(startsAtMs, clinic.timeZone);
  if (startLocal.ymd > maxYmd) {
    violations.push({
      code: "BEYOND_HORIZON",
      message: `Fora do horizonte máximo de ${clinic.horizonDays} dias.`,
    });
  }

  const endLocal = getZonedParts(endsAtMs, clinic.timeZone);
  const crossesMidnight =
    startLocal.ymd !== endLocal.ymd && endLocal.minuteOfDay > 0;
  const endMinuteSameDay =
    startLocal.ymd !== endLocal.ymd && endLocal.minuteOfDay === 0
      ? 1440
      : endLocal.minuteOfDay;

  const fitsRule =
    !crossesMidnight &&
    professional.workingHours.some(
      (rule) =>
        rule.dayOfWeek === startLocal.dayOfWeek &&
        startLocal.minuteOfDay >= rule.startMinute &&
        endMinuteSameDay <= rule.endMinute,
    );

  if (!fitsRule) {
    violations.push({
      code: "OUTSIDE_WORKING_HOURS",
      message: "Consulta excede ou fica fora do expediente do profissional.",
    });
  }

  for (const block of blocks) {
    if (block.professionalId !== professional.id) continue;
    if (rangesOverlap(startsAtMs, endsAtMs, block.startsAtMs, block.endsAtMs)) {
      violations.push({
        code: block.isFullDay ? "BLOCKED_FULL_DAY" : "BLOCKED_PARTIAL",
        message: block.isFullDay
          ? `Dia bloqueado: ${block.reason}.`
          : `Bloqueio parcial de agenda: ${block.reason}.`,
      });
      break;
    }
  }

  const conflict = appointments.find(
    (appt) =>
      appt.professionalId === professional.id &&
      appt.id !== ignoreAppointmentId &&
      ACTIVE_OCCUPYING_STATUSES.has(appt.status) &&
      rangesOverlap(startsAtMs, endsAtMs, appt.startsAtMs, appt.endsAtMs),
  );

  if (conflict) {
    violations.push({
      code: "SLOT_CONFLICT",
      message: `Conflito com consulta ${conflict.code} no mesmo intervalo.`,
    });
  }

  return {
    startsAtMs,
    endsAtMs,
    available: violations.length === 0,
    violations,
  };
}

export interface ListAvailableSlotsInput {
  clinic: Clinic;
  professional: Professional;
  service: Service;
  dateYmd: string;
  nowMs: number;
  blocks: ScheduleBlock[];
  appointments: Appointment[];
  ignoreAppointmentId?: string;
}

export function listAvailableSlots(input: ListAvailableSlotsInput): SlotExplanation[] {
  const { clinic, professional, service, dateYmd } = input;
  const dayOfWeek = getDayOfWeekFromYmd(dateYmd);
  const rules = professional.workingHours.filter((r) => r.dayOfWeek === dayOfWeek);
  const step = Math.max(5, clinic.slotStepMin);
  const slots: SlotExplanation[] = [];

  for (const rule of rules) {
    for (
      let minute = rule.startMinute;
      minute + service.durationMin <= rule.endMinute;
      minute += step
    ) {
      const hour = Math.floor(minute / 60);
      const min = minute % 60;
      const startsAtMs = localDateTimeToUtcMs(dateYmd, hour, min, clinic.timeZone);
      const explanation = explainSlot({
        clinic,
        professional,
        service,
        startsAtMs,
        nowMs: input.nowMs,
        blocks: input.blocks,
        appointments: input.appointments,
        ignoreAppointmentId: input.ignoreAppointmentId,
      });
      if (explanation.available) {
        slots.push(explanation);
      }
    }
  }

  return slots;
}

export function listNextAvailableDays(
  clinic: Clinic,
  professional: Professional,
  service: Service,
  fromDateYmd: string,
  daysCount: number,
  nowMs: number,
  blocks: ScheduleBlock[],
  appointments: Appointment[],
): { dateYmd: string; slots: SlotExplanation[] }[] {
  const results: { dateYmd: string; slots: SlotExplanation[] }[] = [];
  for (let i = 0; i < daysCount; i += 1) {
    const dateYmd = addDaysToYmd(fromDateYmd, i);
    const slots = listAvailableSlots({
      clinic,
      professional,
      service,
      dateYmd,
      nowMs,
      blocks,
      appointments,
    });
    results.push({ dateYmd, slots });
  }
  return results;
}
