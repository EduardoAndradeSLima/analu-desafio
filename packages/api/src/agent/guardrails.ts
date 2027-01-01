import {
  formatShortDatePtBr,
  formatTimeInZone,
  getZonedParts,
  type Conversation,
  type TurnMutationReceipt,
} from "@analu/core";

export function isSilencedAfterHandoff(conversation: Pick<Conversation, "status">): boolean {
  return conversation.status === "handoff_human";
}

export interface GuardrailCheckResult {
  safeReply: string;
  blockedHallucination: boolean;
  reason: string | null;
}

const MUTATION_CLAIMS = [
  {
    kind: "BOOK" as const,
    pattern: /\b(consulta\s+(marcada|agendada|confirmada|reservada)|agendamento\s+confirmado|ficou\s+(marcada|agendada|reservada)|marquei\s+|agendei\s+|reservei\s+|coloquei\s+na\s+agenda|horario\s+reservado)\b/i,
  },
  {
    kind: "RESCHEDULE" as const,
    pattern: /\b(remarcada\s+com\s+sucesso|consulta\s+remarcada|horario\s+(alterado|remarcado)|remarquei\s+|reagendei\s+|mudei\s+sua\s+consulta)\b/i,
  },
  {
    kind: "CANCEL" as const,
    pattern: /\b(consulta\s+cancelada|cancelamento\s+concluido|cancelei\s+|desmarquei\s+)\b/i,
  },
  {
    kind: "HANDOFF" as const,
    pattern: /\b(transferi(?:d[oa])?\s+para|foi\s+transferid[oa]|encaminh(?:ei|ad[oa])\s+para|foi\s+encaminhad[oa]|continua\s+com\s+(?:a\s+)?(?:nossa\s+)?recepcao|recepcao\s+humana|atendente\s+humano\s+acionado|recepcao\s+acionada)\b/i,
  },
];

export function verifyReplyAgainstReceipts(
  reply: string,
  receipts: TurnMutationReceipt[],
  timeZone = "America/Sao_Paulo",
  existingQueryCodes?: Set<string>,
): GuardrailCheckResult {
  const normalized = reply.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

  for (const claim of MUTATION_CLAIMS) {
    if (!claim.pattern.test(normalized)) continue;
    const matching = receipts.filter((r) => r.action === claim.kind && r.ok);
    if (matching.length === 0) {
      // Allow describing existing appointments returned by listar_minhas_consultas in this turn
      // when only passive status labels ("consulta confirmada/agendada") are used and all #AP- codes match.
      if (claim.kind === "BOOK" && existingQueryCodes && existingQueryCodes.size > 0) {
        const activeBookClaim = /\b(consulta\s+(marcada|reservada)|agendamento\s+confirmado|ficou\s+(marcada|agendada|reservada)|marquei\s+|agendei\s+|reservei\s+|coloquei\s+na\s+agenda|horario\s+reservado)\b/i;
        const mentionedCodes = [...reply.matchAll(/#?(AP-\d{3,6})/gi)].map((m) => m[1]!.toUpperCase());
        const allCodesVerified = mentionedCodes.length > 0 && mentionedCodes.every((c) => existingQueryCodes.has(c));
        if (!activeBookClaim.test(normalized) && allCodesVerified) {
          continue;
        }
      }
      const failed = receipts.find((r) => r.action === claim.kind && !r.ok);
      if (claim.kind === "HANDOFF" && !failed) {
        return {
          safeReply:
            "Olá! Estou com o atendimento automático ativo por aqui. Posso consultar horários livres, informar nossos médicos ou agendar, remarcar e cancelar consultas. Como posso ajudar?",
          blockedHallucination: true,
          reason: "Afirmação de HANDOFF sem TurnMutationReceipt ok:true.",
        };
      }
      return {
        safeReply: failed
          ? `Não foi possível concluir a operação: ${failed.message}`
          : "Ainda não concluí essa alteração na agenda. Informe o profissional, o dia e o horário desejados para confirmar com segurança.",
        blockedHallucination: true,
        reason: `Afirmação de ${claim.kind} sem TurnMutationReceipt ok:true.`,
      };
    }

    const codeMatch = /#(AP-\d{3,6})/i.exec(reply);
    if (codeMatch) {
      const mentioned = codeMatch[1]!.toUpperCase();
      if (!matching.some((r) => r.appointmentCode?.toUpperCase() === mentioned)) {
        return {
          safeReply: matching[0]!.message,
          blockedHallucination: true,
          reason: `Código #${mentioned} divergente dos recibos reais do turno.`,
        };
      }
    }

    if (claim.kind === "BOOK" || claim.kind === "RESCHEDULE") {
      const validTimes = new Set(
        matching.filter((r) => r.startsAtMs).map((r) => formatTimeInZone(r.startsAtMs!, timeZone)),
      );
      const validDates = new Set(
        matching.filter((r) => r.startsAtMs).map((r) => formatShortDatePtBr(getZonedParts(r.startsAtMs!, timeZone).ymd)),
      );
      // Validate ALL HH:mm occurrences against turn mutation receipts
      for (const m of reply.matchAll(/\b([01]\d|2[0-3]):([0-5]\d)\b/g)) {
        if (validTimes.size > 0 && !validTimes.has(m[0])) {
          return {
            safeReply: matching[0]!.message,
            blockedHallucination: true,
            reason: `Horário citado (${m[0]}) diverge dos recibos reais.`,
          };
        }
      }
      // Validate ALL DD/MM dates against turn mutation receipts
      for (const d of reply.matchAll(/\b(\d{2}\/\d{2})\b/g)) {
        if (validDates.size > 0 && !validDates.has(d[1]!)) {
          return {
            safeReply: matching[0]!.message,
            blockedHallucination: true,
            reason: `Data citada (${d[1]}) diverge dos recibos reais.`,
          };
        }
      }
    }
  }

  return { safeReply: reply, blockedHallucination: false, reason: null };
}

export function renderSlotListTruth(params: {
  dateYmd: string;
  professionalName: string;
  serviceName: string;
  slots: Array<{ startsAtMs: number; label: string }>;
  timeZone: string;
  nextAvailableDays?: Array<{
    dateYmd: string;
    dateLabel: string;
    weekdayLabel: string;
    sampleSlots: string[];
  }>;
  alternativeProfessionals?: Array<{
    professionalId: string;
    professionalName: string;
    specialty: string;
    dateYmd: string;
    dateLabel: string;
    weekdayLabel: string;
    sampleSlots: string[];
  }>;
}): string {
  const dateLabel = formatShortDatePtBr(params.dateYmd);
  if (params.slots.length === 0) {
    const nextDays = params.nextAvailableDays ?? [];
    const alts = params.alternativeProfessionals ?? [];
    if (nextDays.length > 0 || alts.length > 0) {
      const nextTxt =
        nextDays.length > 0
          ? ` Próximas datas livres com ${params.professionalName}: ${nextDays
              .slice(0, 2)
              .map((d) => `${d.weekdayLabel} ${d.dateLabel} (${d.sampleSlots.slice(0, 3).join(", ")})`)
              .join(" e ")}.`
          : "";
      const altTxt =
        alts.length > 0
          ? ` Ou com ${alts[0]!.professionalName} (${alts[0]!.specialty}) em ${alts[0]!.weekdayLabel} ${alts[0]!.dateLabel} (${alts[0]!.sampleSlots.slice(0, 3).join(", ")}).`
          : "";
      return `Não há horários livres para ${params.serviceName} com ${params.professionalName} em ${dateLabel}.${nextTxt}${altTxt} Qual dia e horário você prefere?`;
    }
    return `Não há horários livres para ${params.serviceName} com ${params.professionalName} em ${dateLabel}. Posso verificar outro dia ou profissional.`;
  }
  const labels = params.slots.slice(0, 6).map((s) => formatTimeInZone(s.startsAtMs, params.timeZone));
  const extra = params.slots.length > 6 ? ` (mais ${params.slots.length - 6} opções)` : "";
  return `Horários livres em ${dateLabel} com ${params.professionalName} (${params.serviceName}): ${labels.join(", ")}${extra}. Qual horário você prefere?`;
}
