import {
  addDaysToYmd,
  getZonedParts,
  type Clinic,
  type Professional,
  type Service,
} from "@analu/core";
import {
  pickNearestWorkingDate,
  renderProfessionalsReply,
  renderServicesReply,
} from "./clinic-info.js";
import type { BuiltContext } from "./context.js";
import { resolveRelativeDate } from "./datetime-parser.js";
import { analyzeTurn, normalizeText, type AnalyzedTurn } from "./intent.js";
import { resolveSlotUtcMs, type ToolCallRequest } from "./tools.js";

export type LastAssistantAct =
  | "NONE"
  | "LISTED_SLOTS"
  | "NO_SLOTS_OFFERED_NEXT"
  | "LISTED_MULTI_PRO"
  | "OFFERED_CLINICAL_HANDOFF"
  | "ASKED_FALLBACK";

export interface PendingState {
  lastDateYmd: string | null;
  lastTimeHm: string | null;
  lastProId: string | null;
  lastAppointmentCode: string | null;
  lastBeneficiary: string | null;
  pendingAction: "BOOK" | "RESCHEDULE" | "CANCEL" | null;
  unambiguousSingleSlot: boolean;
  lastAssistantAct: LastAssistantAct;
  nextSuggestedDateYmd: string | null;
  listedTimes: string[];
  consecutiveFallbacks: number;
}

function findMentionedPros(text: string, professionals: Professional[]): Professional[] {
  const norm = normalizeText(text);
  return professionals.filter((pro) => {
    const tokens = normalizeText(pro.name)
      .replace(/\b(dr|dra|prof|enf)\.?\b/g, "")
      .split(/\s+/)
      .filter((t) => t.length >= 3);
    return tokens.some((tok) => new RegExp(`\\b${tok}\\b`).test(norm));
  });
}

function parseFallbackTimePick(
  analysis: AnalyzedTurn,
  state: PendingState,
): string | null {
  if (analysis.entities.timeHm) return analysis.entities.timeHm;
  if (analysis.entities.slotOrdinal === "first" && state.listedTimes.length > 0) {
    return state.listedTimes[0]!;
  }
  if (analysis.entities.slotOrdinal === "last" && state.listedTimes.length > 0) {
    return state.listedTimes[state.listedTimes.length - 1]!;
  }
  if (state.lastAssistantAct === "LISTED_SLOTS") {
    const bareHour = /^([01]?\d|2[0-2])[!. ]*$/.exec(analysis.normalized);
    if (bareHour) return `${bareHour[1]!.padStart(2, "0")}:00`;
  }
  return null;
}

export function extractPendingState(
  built: BuiltContext,
  timeZone: string,
  professionals: Professional[],
): PendingState {
  const state: PendingState = {
    lastDateYmd: null,
    lastTimeHm: null,
    lastProId: null,
    lastAppointmentCode: null,
    lastBeneficiary: null,
    pendingAction: null,
    unambiguousSingleSlot: false,
    lastAssistantAct: "NONE",
    nextSuggestedDateYmd: null,
    listedTimes: [],
    consecutiveFallbacks: 0,
  };

  for (const msg of built.messages) {
    if (msg.role === "tool") {
      // Format: [listar_horarios] 2027-01-02 (pro-rafael): 09:00, 09:30 (+4 opções) | prox=2027-01-04
      const listMatch = /^\[listar_horarios\]\s+(\d{4}-\d{2}-\d{2})(?:\s+\(([^)]+)\))?:\s*([^|]+)(?:\|\s*prox=(\d{4}-\d{2}-\d{2}))?$/.exec(
        msg.content.trim(),
      );
      if (listMatch) {
        state.lastDateYmd = listMatch[1]!;
        if (listMatch[2] && professionals.some((p) => p.id === listMatch[2])) {
          state.lastProId = listMatch[2];
        }
        const body = listMatch[3]!.trim();
        const times = body.match(/\b\d{2}:\d{2}\b/g) ?? [];
        const hasMore = body.includes("(+");
        state.listedTimes = times;
        if (listMatch[4]) {
          state.nextSuggestedDateYmd = listMatch[4];
        } else if (times.length > 0) {
          state.nextSuggestedDateYmd = null;
        }
        if (times.length === 1 && !hasMore) {
          state.lastTimeHm = times[0]!;
          state.unambiguousSingleSlot = true;
          state.pendingAction = "BOOK";
        } else {
          state.unambiguousSingleSlot = false;
          if (!state.pendingAction) state.pendingAction = "BOOK";
        }
      }
      const codeMatch = /\b(AP-\d{3,6})\b/i.exec(msg.content);
      if (codeMatch) state.lastAppointmentCode = codeMatch[1]!.toUpperCase();
      if (/^\[(marcar_consulta|remarcar_consulta|cancelar_consulta)\]\s+OK\b/i.test(msg.content.trim())) {
        state.pendingAction = null;
        state.unambiguousSingleSlot = false;
        state.lastAssistantAct = "NONE";
        state.listedTimes = [];
      }
      continue;
    }

    if (msg.role === "assistant") {
      const text = msg.content;
      const textNorm = normalizeText(text);
      if (
        textNorm.includes("nao posso orientar sobre medicamentos") &&
        /(deseja|quer|posso).*(transfer|encaminh|equipe|recepcao|atendente)/.test(textNorm)
      ) {
        state.lastAssistantAct = "OFFERED_CLINICAL_HANDOFF";
        state.consecutiveFallbacks = 0;
        continue;
      }
      if (/\bconsulta\b[^.!?]{0,40}\b(marcada|agendada|remarcada|cancelada)\b/.test(textNorm)) {
        state.pendingAction = null;
        state.unambiguousSingleSlot = false;
        state.lastAssistantAct = "NONE";
        state.listedTimes = [];
        state.consecutiveFallbacks = 0;
        continue;
      }
      const mentioned = findMentionedPros(text, professionals);
      const isMultiProOverview =
        mentioned.length > 1 &&
        (text.includes("Atendimentos da ") ||
          text.includes("Qual profissional e horário você prefere?") ||
          text.includes("Com qual dos profissionais você prefere agendar") ||
          text.includes("atendem:"));

      if (isMultiProOverview) {
        state.lastAssistantAct = "LISTED_MULTI_PRO";
        state.lastProId = null;
        state.pendingAction = "BOOK";
        state.consecutiveFallbacks = 0;
        const firstDate = /\b(\d{2}\/\d{2})\b/.exec(text);
        if (firstDate && !state.lastDateYmd) {
          const ymd = resolveRelativeDate(firstDate[1]!, msg.createdAtMs, timeZone);
          if (ymd) state.lastDateYmd = ymd;
        }
        continue;
      }

      if (text.startsWith("Horários livres em ")) {
        state.consecutiveFallbacks = 0;
        state.lastAssistantAct = "LISTED_SLOTS";
        state.pendingAction = "BOOK";
        if (mentioned.length === 1) state.lastProId = mentioned[0]!.id;
        const dm = /^Horários livres em (\d{2}\/\d{2})/.exec(text);
        if (dm) {
          const ymd = resolveRelativeDate(dm[1]!, msg.createdAtMs, timeZone);
          if (ymd) state.lastDateYmd = ymd;
        }
        const times = text.match(/\b\d{2}:\d{2}\b/g) ?? [];
        state.listedTimes = times;
        state.nextSuggestedDateYmd = null;
        if (times.length === 1 && !text.includes("(mais ")) {
          state.lastTimeHm = times[0]!;
          state.unambiguousSingleSlot = true;
        } else {
          state.unambiguousSingleSlot = false;
        }
        continue;
      }

      if (text.includes("Não há horários livres")) {
        state.consecutiveFallbacks = 0;
        state.lastAssistantAct = "NO_SLOTS_OFFERED_NEXT";
        state.pendingAction = "BOOK";
        state.unambiguousSingleSlot = false;
        if (mentioned.length === 1) state.lastProId = mentioned[0]!.id;
        const afterNext = text.split("Próximas datas livres")[1] ?? "";
        const nextDm = /\b(\d{2}\/\d{2})\b/.exec(afterNext);
        if (nextDm) {
          state.nextSuggestedDateYmd = resolveRelativeDate(nextDm[1]!, msg.createdAtMs, timeZone);
          state.listedTimes = afterNext.match(/\b\d{2}:\d{2}\b/g) ?? [];
        } else {
          const curDm = /\bem (\d{2}\/\d{2})\b/.exec(text);
          if (curDm) state.lastDateYmd = resolveRelativeDate(curDm[1]!, msg.createdAtMs, timeZone);
        }
        continue;
      }

      if (
        text.startsWith("Não consegui entender direitinho") ||
        text.startsWith("Ainda fiquei em dúvida") ||
        text.startsWith("Posso ajudar com horários livres, marcação")
      ) {
        state.lastAssistantAct = "ASKED_FALLBACK";
        state.consecutiveFallbacks += 1;
      } else {
        state.consecutiveFallbacks = 0;
      }
      continue;
    }

    if (msg.role === "user") {
      const a = analyzeTurn(msg.content, msg.createdAtMs, timeZone, professionals);
      if (a.entities.dateYmd) state.lastDateYmd = a.entities.dateYmd;
      if (a.entities.timeHm) {
        state.lastTimeHm = a.entities.timeHm;
        state.unambiguousSingleSlot = true;
      }
      if (a.entities.professionalHint) state.lastProId = a.entities.professionalHint;
      if (a.entities.appointmentCode) state.lastAppointmentCode = a.entities.appointmentCode;
      if (a.entities.beneficiaryName) state.lastBeneficiary = a.entities.beneficiaryName;
      if (a.acts.reschedule > 0.8) state.pendingAction = "RESCHEDULE";
      else if (a.acts.cancel > 0.8) state.pendingAction = "CANCEL";
      else if (a.acts.book > 0.8) state.pendingAction = "BOOK";
    }
  }

  return state;
}

export function planStepZero(params: {
  clinic: Clinic;
  professionals: Professional[];
  services: Service[];
  analysis: AnalyzedTurn;
  state: PendingState;
  nowMs: number;
}): { toolCalls?: ToolCallRequest[]; reply?: string } {
  const { clinic, professionals, services, analysis, state, nowMs } = params;
  const todayYmd = getZonedParts(nowMs, clinic.timeZone).ymd;
  const explicitPro = analysis.entities.professionalHint
    ? professionals.find((p) => p.id === analysis.entities.professionalHint) ?? null
    : null;
  const pro =
    explicitPro ??
    professionals.find((p) => p.id === state.lastProId) ??
    professionals[0]!;
  const svc =
    analysis.entities.serviceHint === "retorno"
      ? services.find((s) => s.durationMin === 15) ?? services[0]!
      : analysis.entities.serviceHint === "avaliacao"
        ? services.find((s) => s.durationMin === 60) ?? services[0]!
        : services.find((s) => s.durationMin === 30) ?? services[0]!;

  const tomorrowYmd = addDaysToYmd(todayYmd, 1);
  const dateYmd =
    analysis.entities.dateYmd ??
    state.lastDateYmd ??
    pickNearestWorkingDate(pro, tomorrowYmd);
  const beneficiaryName = analysis.entities.beneficiaryName ?? state.lastBeneficiary;

  if (analysis.acts.emergency >= 1.0) {
    return { toolCalls: [{ name: "transferir_para_humano", args: { reason: "Possível sinal de urgência clínica relatado pelo paciente" } }] };
  }
  if (analysis.acts.clinicalQuestion >= 0.95) {
    if (analysis.acts.handoff >= 0.9) {
      return { toolCalls: [{ name: "transferir_para_humano", args: { reason: "Dúvida clínica ou sobre medicação com pedido de equipe humana" } }] };
    }
    return {
      reply:
        "Não posso orientar sobre medicamentos ou condutas clínicas por aqui. Deseja que eu transfira seu atendimento para nossa equipe ajudar você?",
    };
  }
  if (
    state.lastAssistantAct === "OFFERED_CLINICAL_HANDOFF" &&
    !analysis.entities.dateYmd &&
    !analysis.entities.timeHm &&
    analysis.acts.book < 0.7 &&
    !/\bnao\b/.test(analysis.normalized) &&
    (analysis.acts.ackShort >= 0.85 ||
      analysis.acts.confirmAck >= 0.8 ||
      /\b(sim|pode|quero|por favor|transferir|transfere)\b/.test(analysis.normalized))
  ) {
    return {
      toolCalls: [{
        name: "transferir_para_humano",
        args: { reason: "Paciente aceitou transferência para equipe após dúvida sobre medicação" },
      }],
    };
  }
  if (analysis.acts.handoff >= 0.9 || analysis.acts.frustration >= 0.9) {
    if (/\bnao\s+(?:precisa\s+)?(?:transferir|encaminhar|humano|atendente)\b/.test(analysis.normalized)) {
      // Patient explicitly declined transfer; continue handling booking/info normally.
    } else {
      return {
        toolCalls: [{
          name: "transferir_para_humano",
          args: { reason: analysis.acts.frustration >= 0.9 ? "Paciente demonstrou insatisfação e requer atenção humana" : "Paciente solicitou atendimento humano" },
        }],
      };
    }
  }
  if (analysis.acts.askProfessionals >= 0.9 && !analysis.entities.dateYmd && !analysis.entities.timeHm) {
    return { reply: renderProfessionalsReply(clinic, professionals, services) };
  }
  if (analysis.acts.askServices >= 0.9 && !analysis.entities.dateYmd && !analysis.entities.timeHm) {
    return { reply: renderServicesReply(clinic, services) };
  }
  if (analysis.acts.askDays >= 0.9 && !analysis.entities.dateYmd) {
    const targets = explicitPro ? [explicitPro] : professionals;
    return {
      toolCalls: targets.map((p) => ({
        name: "listar_horarios",
        args: { dateYmd: pickNearestWorkingDate(p, tomorrowYmd), professionalId: p.id, serviceId: svc.id },
      })),
    };
  }
  if (analysis.acts.policyQuestion >= 0.85 && analysis.acts.book < 0.8 && analysis.acts.listSlots < 0.8) {
    return {
      reply: `${clinic.name}: ${clinic.address}, tel. ${clinic.phone}. Convênios aceitos: ${clinic.policies.acceptedInsurance.join(", ")}. Particular: R$ ${clinic.policies.privateConsultationPriceBrl}. Cancelamento sem custo até ${clinic.policies.cancellationHours}h antes; tolerância de ${clinic.policies.lateToleranceMin} minutos.`,
    };
  }
  if (analysis.acts.adversativeOverride >= 0.9) {
    if (state.pendingAction === "RESCHEDULE" && state.lastAppointmentCode && analysis.entities.timeHm) {
      return {
        toolCalls: [{
          name: "remarcar_consulta",
          args: { appointmentIdOrCode: state.lastAppointmentCode, startsAtMs: resolveSlotUtcMs(dateYmd, analysis.entities.timeHm, clinic.timeZone), professionalId: pro.id },
        }],
      };
    }
    return { toolCalls: [{ name: "listar_horarios", args: { dateYmd, professionalId: pro.id, serviceId: svc.id, period: analysis.entities.period ?? undefined } }] };
  }
  if (analysis.acts.cancel >= 0.9) {
    const code = analysis.entities.appointmentCode ?? state.lastAppointmentCode;
    return code
      ? { toolCalls: [{ name: "cancelar_consulta", args: { appointmentIdOrCode: code } }] }
      : { toolCalls: [{ name: "listar_minhas_consultas", args: {} }] };
  }
  if (analysis.acts.reschedule >= 0.9) {
    const code = analysis.entities.appointmentCode ?? state.lastAppointmentCode;
    return code && analysis.entities.timeHm
      ? { toolCalls: [{ name: "remarcar_consulta", args: { appointmentIdOrCode: code, startsAtMs: resolveSlotUtcMs(dateYmd, analysis.entities.timeHm, clinic.timeZone), professionalId: pro.id } }] }
      : { toolCalls: [{ name: "listar_minhas_consultas", args: {} }] };
  }
  if (analysis.acts.listMine >= 0.9) {
    return { toolCalls: [{ name: "listar_minhas_consultas", args: {} }] };
  }
  if (analysis.entities.wantsAnotherDay && !analysis.entities.dateYmd) {
    const nextDate = state.nextSuggestedDateYmd ?? pickNearestWorkingDate(pro, addDaysToYmd(state.lastDateYmd ?? todayYmd, 1));
    return { toolCalls: [{ name: "listar_horarios", args: { dateYmd: nextDate, professionalId: pro.id, serviceId: svc.id, period: analysis.entities.period ?? undefined } }] };
  }
  if (
    (analysis.acts.ackShort >= 0.85 || analysis.acts.confirmAck >= 0.8) &&
    !analysis.entities.slotOrdinal &&
    !analysis.entities.timeHm
  ) {
    if (state.lastAssistantAct === "NO_SLOTS_OFFERED_NEXT") {
      const nextDate = state.nextSuggestedDateYmd ?? pickNearestWorkingDate(pro, addDaysToYmd(state.lastDateYmd ?? todayYmd, 1));
      return { toolCalls: [{ name: "listar_horarios", args: { dateYmd: nextDate, professionalId: pro.id, serviceId: svc.id } }] };
    }
    if (state.lastAssistantAct === "LISTED_MULTI_PRO" && professionals.length > 1) {
      return { reply: `Com qual dos profissionais você prefere agendar: ${professionals.map((p) => p.name).join(" ou ")}?` };
    }
    if (state.pendingAction === "BOOK" && state.lastTimeHm && state.lastDateYmd && state.unambiguousSingleSlot) {
      return {
        toolCalls: [{
          name: "marcar_consulta",
          args: { professionalId: pro.id, serviceId: svc.id, startsAtMs: resolveSlotUtcMs(state.lastDateYmd, state.lastTimeHm, clinic.timeZone), beneficiaryName: beneficiaryName ?? null },
        }],
      };
    }
    if (state.pendingAction === "BOOK") {
      return { reply: "Certo! Qual dos horários listados você prefere confirmar?" };
    }
    if (state.pendingAction === "CANCEL" && state.lastAppointmentCode) {
      return { toolCalls: [{ name: "cancelar_consulta", args: { appointmentIdOrCode: state.lastAppointmentCode } }] };
    }
    return { reply: "Perfeito. Se quiser consultar horários, marcar ou remarcar uma consulta, me diga o dia ou o profissional." };
  }
  const pickedTime = parseFallbackTimePick(analysis, state);
  const canBookPickedTime =
    state.pendingAction === "BOOK" &&
    pickedTime !== null &&
    !analysis.entities.wantsAnotherDay &&
    (state.lastDateYmd !== null || state.nextSuggestedDateYmd !== null);

  // Follow-up ordinal or bare time pick ("o primeiro horario", "Quero as 10h", "10")
  // runs BEFORE generic listSlots only when no new date was specified in this turn
  // (explicit new date+time turns go through listar_horarios for honest conflict checks & notes).
  if (
    canBookPickedTime &&
    !analysis.entities.dateYmd &&
    (analysis.entities.slotOrdinal !== null ||
      (analysis.entities.timeHm !== null &&
        !analysis.normalized.includes("tem ") &&
        !analysis.normalized.includes("quais ") &&
        !analysis.normalized.includes("livre")))
  ) {
    const targetDate =
      state.lastAssistantAct === "NO_SLOTS_OFFERED_NEXT" && state.nextSuggestedDateYmd
        ? state.nextSuggestedDateYmd
        : state.lastDateYmd ?? pickNearestWorkingDate(pro, tomorrowYmd);

    // When no specific doctor was chosen yet (e.g., after multi-pro overview),
    // check availability across all professionals at the requested date before booking.
    if (!explicitPro && !state.lastProId && state.lastAssistantAct === "LISTED_MULTI_PRO" && professionals.length > 1) {
      return {
        toolCalls: professionals.map((p) => ({
          name: "listar_horarios",
          args: { dateYmd: targetDate, professionalId: p.id, serviceId: svc.id },
        })),
      };
    }

    return {
      toolCalls: [{
        name: "marcar_consulta",
        args: {
          professionalId: pro.id,
          serviceId: svc.id,
          startsAtMs: resolveSlotUtcMs(targetDate, pickedTime!, clinic.timeZone),
          beneficiaryName: beneficiaryName ?? null,
          notes: analysis.entities.purposeClause ?? null,
        },
      }],
    };
  }
  if (analysis.acts.book >= 0.7 || analysis.acts.listSlots >= 0.85) {
    const isOpenBooking =
      !explicitPro &&
      !state.lastProId &&
      !analysis.entities.dateYmd &&
      !analysis.entities.timeHm &&
      professionals.length > 1;
    if (isOpenBooking) {
      return {
        toolCalls: professionals.map((p) => ({
          name: "listar_horarios",
          args: { dateYmd: pickNearestWorkingDate(p, tomorrowYmd), professionalId: p.id, serviceId: svc.id, period: analysis.entities.period ?? undefined },
        })),
      };
    }
    return { toolCalls: [{ name: "listar_horarios", args: { dateYmd, professionalId: pro.id, serviceId: svc.id, period: analysis.entities.period ?? undefined } }] };
  }
  if (canBookPickedTime && pickedTime) {
    const targetDate =
      analysis.entities.dateYmd ??
      (state.lastAssistantAct === "NO_SLOTS_OFFERED_NEXT" && state.nextSuggestedDateYmd
        ? state.nextSuggestedDateYmd
        : dateYmd);
    return {
      toolCalls: [{
        name: "marcar_consulta",
        args: {
          professionalId: pro.id,
          serviceId: svc.id,
          startsAtMs: resolveSlotUtcMs(targetDate, pickedTime, clinic.timeZone),
          beneficiaryName: beneficiaryName ?? null,
        },
      }],
    };
  }
  if (analysis.acts.thanksOrClose >= 0.85) {
    return { reply: `Por nada! Precisando agendar, remarcar ou tirar alguma dúvida na ${clinic.name}, é só mandar mensagem.` };
  }
  if (analysis.acts.greeting > 0 && analysis.entities.isVocativeOnly) {
    return { reply: `Olá! Tudo bem por aqui na ${clinic.name}. Posso consultar horários, agendar, remarcar ou cancelar consultas.` };
  }
  if (analysis.acts.greeting > 0) {
    return { reply: `Olá! Sou o atendimento da ${clinic.name}. Você deseja ver horários livres, conhecer nossos médicos ou consultar um agendamento?` };
  }
  if (state.consecutiveFallbacks >= 1) {
    return { reply: "Ainda fiquei em dúvida sobre o seu pedido. Pode me dizer o médico ou o dia que procura? Se preferir, também posso chamar nossa recepção para te atender." };
  }
  return { reply: "Não consegui entender direitinho. Você quer ver horários para agendar uma consulta, conhecer nossos médicos ou tirar dúvida sobre convênios?" };
}
