import {
  addDaysToYmd,
  formatShortDatePtBr,
  formatTimeInZone,
  formatWeekdayFullPtBr,
  getDayOfWeekFromYmd,
  getZonedParts,
  type Appointment,
  type Clinic,
  type Conversation,
  type ConversationMessage,
  type Professional,
  type Service,
} from "@analu/core";

export const PAUSE_CUT_MS = 24 * 60 * 60 * 1000;

export interface ContextBudget {
  maxTokens: number;
  maxMessages?: number;
  maxAppointments?: number;
}

export interface BuiltContext {
  staticPrefix: string;
  dynamicBlock: string;
  messages: Array<{ role: "user" | "assistant" | "tool"; content: string; createdAtMs: number }>;
  estimatedTokens: number;
  prefixTokens: number;
  droppedByPause: number;
  droppedByBudget: number;
  compressedToolMessages: number;
}

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function summarizeToolPayload(toolName: string | null, rawJson: string | null, timeZone: string): string {
  if (!rawJson) return `[tool:${toolName ?? "unknown"}] ok`;
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    if (toolName === "listar_horarios" && Array.isArray(parsed.slots)) {
      const slots = parsed.slots as Array<{ startsAtMs: number; label?: string }>;
      const top = slots.slice(0, 5).map((s) => s.label ?? formatTimeInZone(s.startsAtMs, timeZone));
      const suffix = slots.length > 5 ? ` (+${slots.length - 5} opções)` : "";
      const proTag = parsed.professionalId ? ` (${String(parsed.professionalId)})` : "";
      const nextDays = Array.isArray(parsed.nextAvailableDays)
        ? (parsed.nextAvailableDays as Array<{ dateYmd?: string }>)
        : [];
      const proxTag = slots.length === 0 && nextDays[0]?.dateYmd ? ` | prox=${nextDays[0].dateYmd}` : "";
      return `[listar_horarios] ${String(parsed.dateYmd ?? "")}${proTag}: ${top.join(", ") || "sem vagas"}${suffix}${proxTag}`;
    }
    if (toolName === "listar_minhas_consultas" && Array.isArray(parsed.appointments)) {
      const items = parsed.appointments as Array<{ code: string; status: string; label?: string }>;
      const concise = items.slice(0, 4).map((a) => `${a.code} (${a.status}${a.label ? `, ${a.label}` : ""})`);
      return `[listar_minhas_consultas] ${concise.join("; ") || "nenhuma"}`;
    }
    if (parsed.appointmentCode) {
      return `[${toolName}] ${parsed.ok ? "OK" : "ERRO"} ${String(parsed.appointmentCode)} ${String(parsed.message ?? "")}`.slice(0, 140);
    }
    return `[${toolName ?? "tool"}] ${String(parsed.message ?? "ok")}`.slice(0, 120);
  } catch {
    return `[${toolName ?? "tool"}] ${rawJson.slice(0, 100)}`;
  }
}

export function buildStaticPrefix(clinic: Clinic, professionals: Professional[], services: Service[]): string {
  const proLines = professionals.map((p) => `- ${p.id}: ${p.name} (${p.specialty}, ${p.registryCode})`);
  const svcLines = services.map((s) => `- ${s.id}: ${s.name} (${s.durationMin} min, R$ ${s.priceBrl})`);
  return [
    `SISTEMA: Assistente virtual de recepção da ${clinic.name} (${clinic.city}).`,
    `FUSO_CLÍNICA: ${clinic.timeZone}`,
    `ENDEREÇO: ${clinic.address} | Tel: ${clinic.phone}`,
    `POLÍTICAS: cancelamento até ${clinic.policies.cancellationHours}h antes; tolerância ${clinic.policies.lateToleranceMin} min; convênios: ${clinic.policies.acceptedInsurance.join(", ")}; particular R$ ${clinic.policies.privateConsultationPriceBrl}.`,
    `URGÊNCIA: ${clinic.policies.emergencyGuidance}`,
    `REGRAS: Nunca invente horários ou confirmações. Toda mutação exige receipt ok:true da tool.`,
    `PROFISSIONAIS:`,
    ...proLines,
    `SERVIÇOS:`,
    ...svcLines,
  ].join("\n");
}

export function buildRelativeDateTable(nowMs: number, timeZone: string, days = 14): string {
  const { ymd: todayYmd, dayOfWeek: todayDow } = getZonedParts(nowMs, timeZone);
  const todayIso = todayDow === 0 ? 7 : todayDow;
  const daysToNextMonday = 8 - todayIso;
  return Array.from({ length: days }, (_, i) => {
    const ymd = addDaysToYmd(todayYmd, i);
    const wd = formatWeekdayFullPtBr(getDayOfWeekFromYmd(ymd));
    const wdShort = wd.split("-")[0]!;
    const isNextWeek = i >= daysToNextMonday && i <= daysToNextMonday + 6;
    const tag =
      i === 0
        ? "hoje"
        : i === 1
          ? "amanhã"
          : i === 2
            ? "depois de amanhã"
            : isNextWeek
              ? `${wdShort} que vem`
              : wdShort;
    return `${tag}:${ymd}`;
  }).join(" | ");
}

function prioritizeAppointments(appointments: Appointment[], nowMs: number, maxAppts: number): Appointment[] {
  const rank = (a: Appointment) => {
    if ((a.status === "awaiting_confirmation" || a.status === "confirmed") && a.startsAtMs >= nowMs) return 0;
    if (a.status === "awaiting_confirmation" || a.status === "confirmed") return 1;
    if (a.status === "completed") return 2;
    return 3;
  };
  return [...appointments]
    .filter((a) => a.status !== "cancelled" || a.startsAtMs >= nowMs - 86_400_000)
    .sort((a, b) => rank(a) - rank(b) || a.startsAtMs - b.startsAtMs)
    .slice(0, maxAppts);
}

export function buildContext(input: {
  clinic: Clinic;
  conversation: Conversation;
  appointments: Appointment[];
  nowMs: number;
  budget: ContextBudget;
  messages: ConversationMessage[];
  professionals: Professional[];
  services: Service[];
}): BuiltContext {
  const { clinic, conversation, appointments, nowMs, budget, messages, professionals, services } = input;
  const staticPrefix = buildStaticPrefix(clinic, professionals, services);
  const prefixTokens = estimateTokens(staticPrefix);

  const prioritized = prioritizeAppointments(appointments, nowMs, budget.maxAppointments ?? 5);
  const apptSummary = prioritized.map((a) => {
    const local = getZonedParts(a.startsAtMs, clinic.timeZone);
    const dep = a.beneficiaryName ? ` [dep:${a.beneficiaryName}]` : "";
    return `- ${a.code} ${formatShortDatePtBr(local.ymd)} ${local.hm} ${a.status}${dep}`;
  });

  const dynamicBlock = [
    `CONVERSA: ${conversation.id} | status=${conversation.status}`,
    `AGORA_CLÍNICA: ${getZonedParts(nowMs, clinic.timeZone).ymd} ${formatTimeInZone(nowMs, clinic.timeZone)} (${clinic.timeZone})`,
    `DATAS_RELATIVAS:`,
    buildRelativeDateTable(nowMs, clinic.timeZone, 14),
    `CONSULTAS_DO_PACIENTE:`,
    apptSummary.length > 0 ? apptSummary.join("\n") : "- nenhuma consulta ativa",
  ].join("\n");

  let cutStartIdx = 0;
  for (let i = 0; i < messages.length; i += 1) {
    const cur = messages[i]!;
    if (i > 0 && cur.createdAtMs - messages[i - 1]!.createdAtMs > PAUSE_CUT_MS) {
      cutStartIdx = i;
    }
    if (cur.role === "system" && /ia ativada/i.test(cur.content)) {
      cutStartIdx = i + 1;
    }
  }
  const droppedByPause = cutStartIdx;
  const sessionSlice = messages.slice(cutStartIdx);

  const staleHandoffRe = /\b(foi transferid[oa]|ja foi transferid[oa]|continua com (?:a )?(?:nossa )?recepcao|recepcao humana)\b/i;
  let compressedToolMessages = 0;
  const mapped = sessionSlice
    .filter((m) => {
      if (m.role === "system") return false;
      if (conversation.status === "active" && m.role === "assistant") {
        const norm = m.content.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
        if (staleHandoffRe.test(norm)) return false;
      }
      return true;
    })
    .map((m) => {
      if (m.role === "tool") {
        compressedToolMessages += 1;
        return { role: "tool" as const, content: summarizeToolPayload(m.toolName, m.toolPayloadJson, clinic.timeZone), createdAtMs: m.createdAtMs };
      }
      if (m.role === "staff") {
        const trimmed = m.content.length > 360 ? `${m.content.slice(0, 357)}...` : m.content;
        return { role: "assistant" as const, content: `[Recepção] ${trimmed}`, createdAtMs: m.createdAtMs };
      }
      const trimmed = m.content.length > 360 ? `${m.content.slice(0, 357)}...` : m.content;
      return { role: m.role as "user" | "assistant", content: trimmed, createdAtMs: m.createdAtMs };
    });

  let droppedByBudget = Math.max(0, mapped.length - (budget.maxMessages ?? 12));
  let kept = mapped.slice(-(budget.maxMessages ?? 12));
  const countAll = (list: typeof kept) =>
    prefixTokens + estimateTokens(dynamicBlock) + list.reduce((sum, m) => sum + estimateTokens(m.content) + 4, 0);

  while (kept.length > 1 && countAll(kept) > budget.maxTokens) {
    kept = kept.slice(1);
    droppedByBudget += 1;
  }

  // Enforce strict token budget even on a single oversized message
  if (kept.length === 1 && countAll(kept) > budget.maxTokens) {
    const overhead = prefixTokens + estimateTokens(dynamicBlock) + 4;
    const allowedChars = Math.max(16, (budget.maxTokens - overhead) * 4);
    const only = kept[0]!;
    kept = [{ ...only, content: `${only.content.slice(0, Math.max(12, allowedChars - 3))}...` }];
  }

  return {
    staticPrefix,
    dynamicBlock,
    messages: kept,
    estimatedTokens: countAll(kept),
    prefixTokens,
    droppedByPause,
    droppedByBudget,
    compressedToolMessages,
  };
}

/**
 * Realistic unoptimized baseline using compact JSON and the exact same patient-scoped appointments.
 */
export function buildNaiveContext(input: {
  clinic: Clinic;
  conversation: Conversation;
  appointments: Appointment[];
  nowMs: number;
  messages: ConversationMessage[];
  professionals: Professional[];
  services: Service[];
}): { rawText: string; estimatedTokens: number } {
  const rawText = JSON.stringify({
    instructions: "Você é uma assistente de agendamento médico. Considere todos os dados abaixo antes de responder.",
    nowIso: new Date(input.nowMs).toISOString(),
    clinic: input.clinic,
    professionals: input.professionals,
    services: input.services,
    conversation: input.conversation,
    appointments: input.appointments,
    history: input.messages,
  });
  return { rawText, estimatedTokens: estimateTokens(rawText) };
}
