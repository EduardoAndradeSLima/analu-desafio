import {
  formatShortDatePtBr,
  formatTimeInZone,
  type Conversation,
  type TurnMutationReceipt,
} from "@analu/core";

/**
 * Invariant 1: Pre-model silence gate after human handoff.
 * Returns true if the conversation is handed off and the model must NOT run.
 */
export function isSilencedAfterHandoff(conversation: Pick<Conversation, "status">): boolean {
  return conversation.status === "handoff_human";
}

/**
 * Invariant 2: Post-response receipt verification.
 * Never allow the assistant to claim a booking/reschedule/cancel/handoff succeeded
 * unless a matching TurnMutationReceipt with ok === true exists from the DB tool call.
 */
export interface GuardrailCheckResult {
  safeReply: string;
  blockedHallucination: boolean;
  reason: string | null;
}

const MUTATION_CLAIMS = [
  { kind: "BOOK" as const, pattern: /\b(consulta\s+(marcada|agendada|confirmada)|agendamento\s+confirmado|ficou\s+marcada|marquei\s+sua\s+consulta)\b/i },
  { kind: "RESCHEDULE" as const, pattern: /\b(remarcada\s+com\s+sucesso|consulta\s+remarcada|horario\s+alterado|remarquei)\b/i },
  { kind: "CANCEL" as const, pattern: /\b(consulta\s+cancelada|cancelamento\s+concluido|cancelei\s+sua\s+consulta)\b/i },
  { kind: "HANDOFF" as const, pattern: /\b(transferi\s+para\s+(a\s+)?recepcao|atendente\s+humano\s+acionado|transferido\s+para\s+humano)\b/i },
];

export function verifyReplyAgainstReceipts(
  reply: string,
  receipts: TurnMutationReceipt[],
): GuardrailCheckResult {
  for (const claim of MUTATION_CLAIMS) {
    if (claim.pattern.test(reply)) {
      const verified = receipts.some((r) => r.action === claim.kind && r.ok);
      if (!verified) {
        const failed = receipts.find((r) => r.action === claim.kind && !r.ok);
        return {
          safeReply: failed
            ? `Nao foi possivel concluir a operacao: ${failed.message}`
            : "Ainda nao concluí essa alteracao na agenda. Informe o profissional, o dia e o horario desejados para confirmar com seguranca.",
          blockedHallucination: true,
          reason: `Afirmacao de ${claim.kind} sem TurnMutationReceipt ok:true.`,
        };
      }
    }
  }
  return { safeReply: reply, blockedHallucination: false, reason: null };
}

/**
 * Invariant 3: Temporal and slot truth rendered strictly from real tool data in clinic timezone.
 */
export function renderSlotListTruth(params: {
  dateYmd: string;
  professionalName: string;
  serviceName: string;
  slots: Array<{ startsAtMs: number; label: string }>;
  timeZone: string;
}): string {
  const dateLabel = formatShortDatePtBr(params.dateYmd);
  if (params.slots.length === 0) {
    return `Nao ha horarios livres para ${params.serviceName} com ${params.professionalName} em ${dateLabel}. Posso verificar outro dia ou profissional.`;
  }
  const labels = params.slots.slice(0, 6).map((s) => formatTimeInZone(s.startsAtMs, params.timeZone));
  const extra = params.slots.length > 6 ? ` (mais ${params.slots.length - 6} opcoes)` : "";
  return `Horarios livres em ${dateLabel} com ${params.professionalName} (${params.serviceName}): ${labels.join(", ")}${extra}. Qual horario prefere?`;
}
