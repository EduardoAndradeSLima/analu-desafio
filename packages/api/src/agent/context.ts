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
      const top = slots
        .slice(0, 5)
        .map((s) => s.label ?? formatTimeInZone(s.startsAtMs, timeZone));
      const suffix = slots.length > 5 ? ` (+${slots.length - 5} opcoes)` : "";
      return `[listar_horarios] ${String(parsed.dateYmd ?? "")}: ${top.join(", ") || "sem vagas"}${suffix}`;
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

export function buildStaticPrefix(
  clinic: Clinic,
  professionals: Professional[],
  services: Service[],
): string {
  const proLines = professionals.map(
    (p) => `- ${p.id}: ${p.name} (${p.specialty}, ${p.registryCode})`,
  );
  const svcLines = services.map(
    (s) => `- ${s.id}: ${s.name} (${s.durationMin} min, R$ ${s.priceBrl})`,
  );
  return [
    `SISTEMA: Assistente virtual de recepcao da ${clinic.name} (${clinic.city}).`,
    `FUSO_CLINICA: ${clinic.timeZone}`,
    `ENDERECO: ${clinic.address} | Tel: ${clinic.phone}`,
    `POLITICAS: cancelamento ate ${clinic.policies.cancellationHours}h antes; tolerancia ${clinic.policies.lateToleranceMin} min; convenios: ${clinic.policies.acceptedInsurance.join(", ")}; particular R$ ${clinic.policies.privateConsultationPriceBrl}.`,
    `URGENCIA: ${clinic.policies.emergencyGuidance}`,
    `REGRAS: Nunca invente horarios ou confirmacoes. Toda mutacao exige receipt ok:true da tool.`,
    `PROFISSIONAIS:`,
    ...proLines,
    `SERVICOS:`,
    ...svcLines,
  ].join("\n");
}

export function buildRelativeDateTable(nowMs: number, timeZone: string, days = 7): string {
  const todayYmd = getZonedParts(nowMs, timeZone).ymd;
  const rows: string[] = [];
  for (let i = 0; i < days; i += 1) {
    const ymd = addDaysToYmd(todayYmd, i);
    const wd = formatWeekdayFullPtBr(getDayOfWeekFromYmd(ymd));
    const alias = i === 0 ? "hoje" : i === 1 ? "amanha" : i === 2 ? "depois de amanha" : wd;
    rows.push(`${alias}: ${ymd} (${formatShortDatePtBr(ymd)}, ${wd})`);
  }
  return rows.join("\n");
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

  const maxAppts = budget.maxAppointments ?? 5;
  const activeAppts = appointments
    .filter((a) => a.status !== "cancelled" || a.startsAtMs >= nowMs - 86_400_000)
    .slice(0, maxAppts);
  const apptSummary = activeAppts.map((a) => {
    const local = getZonedParts(a.startsAtMs, clinic.timeZone);
    const dep = a.beneficiaryName ? ` [dep:${a.beneficiaryName}]` : "";
    return `- ${a.code} ${formatShortDatePtBr(local.ymd)} ${local.hm} ${a.status}${dep}`;
  });

  const dynamicBlock = [
    `CONVERSA: ${conversation.id} | status=${conversation.status}`,
    `AGORA_CLINICA: ${getZonedParts(nowMs, clinic.timeZone).ymd} ${formatTimeInZone(nowMs, clinic.timeZone)} (${clinic.timeZone})`,
    `DATAS_RELATIVAS:`,
    buildRelativeDateTable(nowMs, clinic.timeZone, 5),
    `CONSULTAS_DO_PACIENTE:`,
    apptSummary.length > 0 ? apptSummary.join("\n") : "- nenhuma consulta ativa",
  ].join("\n");

  // Cut conversation history after any pause > 24 hours
  let cutStartIdx = 0;
  for (let i = 1; i < messages.length; i += 1) {
    const prev = messages[i - 1]!;
    const curr = messages[i]!;
    if (curr.createdAtMs - prev.createdAtMs > PAUSE_CUT_MS) {
      cutStartIdx = i;
    }
  }
  const droppedByPause = cutStartIdx;
  const sessionSlice = messages.slice(cutStartIdx);

  let compressedToolMessages = 0;
  const mapped = sessionSlice
    .filter((m) => m.role !== "system")
    .map((m) => {
      if (m.role === "tool") {
        compressedToolMessages += 1;
        return {
          role: "tool" as const,
          content: summarizeToolPayload(m.toolName, m.toolPayloadJson, clinic.timeZone),
          createdAtMs: m.createdAtMs,
        };
      }
      const trimmed = m.content.length > 360 ? `${m.content.slice(0, 357)}...` : m.content;
      return {
        role: m.role as "user" | "assistant",
        content: trimmed,
        createdAtMs: m.createdAtMs,
      };
    });

  const maxMsgs = budget.maxMessages ?? 12;
  let droppedByBudget = 0;
  let kept = mapped.slice(-maxMsgs);
  droppedByBudget += Math.max(0, mapped.length - kept.length);

  const countAll = (list: typeof kept) =>
    prefixTokens +
    estimateTokens(dynamicBlock) +
    list.reduce((sum, m) => sum + estimateTokens(m.content) + 4, 0);

  while (kept.length > 1 && countAll(kept) > budget.maxTokens) {
    kept = kept.slice(1);
    droppedByBudget += 1;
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
 * Intentionally unoptimized context dump used solely for real token/cost comparison in evals.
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
  const payload = {
    instructions:
      "Voce e uma assistente de agendamento medico. Leia todos os dados abaixo com muita atencao antes de responder.",
    nowIso: new Date(input.nowMs).toISOString(),
    clinic: input.clinic,
    professionals: input.professionals,
    services: input.services,
    conversation: input.conversation,
    allAppointments: input.appointments,
    fullHistory: input.messages,
  };
  const rawText = JSON.stringify(payload, null, 2);
  return { rawText, estimatedTokens: estimateTokens(rawText) };
}
