import {
  addDaysToYmd,
  getZonedParts,
  type Clinic,
  type Professional,
  type Service,
} from "@analu/core";
import type { BuiltContext } from "./context.js";
import { analyzeTurn, type AnalyzedTurn } from "./intent.js";
import { resolveSlotUtcMs, type ToolCallRequest } from "./tools.js";

export interface PendingState {
  lastDateYmd: string | null;
  lastTimeHm: string | null;
  lastProId: string | null;
  lastAppointmentCode: string | null;
  lastBeneficiary: string | null;
  pendingAction: "BOOK" | "RESCHEDULE" | "CANCEL" | null;
  unambiguousSingleSlot: boolean;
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
  };

  for (const msg of built.messages) {
    if (msg.role === "tool") {
      // Summarized format: [listar_horarios] 2026-06-22: 09:00, 09:30 (+4 opções)
      const listMatch = /^\[listar_horarios\]\s+(\d{4}-\d{2}-\d{2}):\s*(.+)$/.exec(msg.content);
      if (listMatch) {
        state.lastDateYmd = listMatch[1]!;
        const body = listMatch[2]!;
        const times = body.match(/\b\d{2}:\d{2}\b/g) ?? [];
        const hasMore = body.includes("(+");
        // Only treat as unambiguous confirmation target when exactly 1 slot was offered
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
  const pro =
    professionals.find((p) => p.id === (analysis.entities.professionalHint ?? state.lastProId)) ??
    professionals[0]!;
  const svc =
    analysis.entities.serviceHint === "retorno"
      ? services.find((s) => s.durationMin === 15) ?? services[0]!
      : analysis.entities.serviceHint === "avaliacao"
        ? services.find((s) => s.durationMin === 60) ?? services[0]!
        : services.find((s) => s.durationMin === 30) ?? services[0]!;
  const dateYmd = analysis.entities.dateYmd ?? state.lastDateYmd ?? addDaysToYmd(todayYmd, 1);
  const beneficiaryName = analysis.entities.beneficiaryName ?? state.lastBeneficiary;

  if (analysis.acts.emergency >= 1.0) {
    return { toolCalls: [{ name: "transferir_para_humano", args: { reason: "Possível sinal de urgência clínica relatado pelo paciente" } }] };
  }
  if (analysis.acts.handoff >= 0.9 || analysis.acts.frustration >= 0.9) {
    return {
      toolCalls: [{
        name: "transferir_para_humano",
        args: { reason: analysis.acts.frustration >= 0.9 ? "Paciente demonstrou insatisfação e requer atenção humana" : "Paciente solicitou atendimento humano" },
      }],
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
  if (analysis.acts.ackShort >= 0.85 || analysis.acts.confirmAck >= 0.8) {
    // Only auto-book when user chose a specific time OR exactly 1 unambiguous slot was offered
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
    return { reply: "Perfeito. Se quiser consultar horários, marcar ou remarcar uma consulta, informe o dia e o profissional." };
  }
  if (analysis.acts.book >= 0.7 || analysis.acts.listSlots >= 0.85) {
    return { toolCalls: [{ name: "listar_horarios", args: { dateYmd, professionalId: pro.id, serviceId: svc.id, period: analysis.entities.period ?? undefined } }] };
  }
  // Natural explicit slot pick after listar_horarios (e.g., "quero as 10h", "pode ser 10h", "às 10h", "fico com 10:00")
  if (state.pendingAction === "BOOK" && analysis.entities.timeHm && state.lastDateYmd) {
    return {
      toolCalls: [{
        name: "marcar_consulta",
        args: {
          professionalId: pro.id,
          serviceId: svc.id,
          startsAtMs: resolveSlotUtcMs(dateYmd, analysis.entities.timeHm, clinic.timeZone),
          beneficiaryName: beneficiaryName ?? null,
        },
      }],
    };
  }
  if (analysis.acts.greeting > 0 && analysis.entities.isVocativeOnly) {
    return { reply: `Olá! Tudo bem por aqui na ${clinic.name}. Posso consultar horários, agendar, remarcar ou cancelar consultas.` };
  }
  if (analysis.acts.greeting > 0) {
    return { reply: `Olá! Sou o atendimento da ${clinic.name}. Você deseja ver horários livres, marcar consulta ou consultar um agendamento?` };
  }
  return { reply: `Posso ajudar com horários livres, marcação, remarcação, cancelamento ou dúvidas sobre convênios e endereço da ${clinic.name}. Qual dia e profissional você prefere?` };
}
