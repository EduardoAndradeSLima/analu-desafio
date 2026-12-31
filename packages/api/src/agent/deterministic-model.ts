import {
  addDaysToYmd,
  formatShortDatePtBr,
  formatTimeInZone,
  getZonedParts,
  type Clinic,
  type Professional,
  type Service,
} from "@analu/core";
import type { BuiltContext } from "./context.js";
import { extractPendingState, planStepZero } from "./deterministic-planner.js";
import { renderSlotListTruth } from "./guardrails.js";
import { analyzeTurn } from "./intent.js";
import { resolveSlotUtcMs, type ToolCallRequest, type ToolExecutionResult } from "./tools.js";

export interface AgentModelInput {
  clinic: Clinic;
  professionals: Professional[];
  services: Service[];
  built: BuiltContext;
  userText: string;
  nowMs: number;
  step: number;
  toolResults: ToolExecutionResult[];
}

export interface AgentModelOutput {
  toolCalls?: ToolCallRequest[];
  reply?: string;
}

export interface AgentModel {
  readonly name: string;
  generate(input: AgentModelInput): Promise<AgentModelOutput> | AgentModelOutput;
}

export function humanizeClinicTimeZone(timeZone: string): string {
  if (timeZone === "America/Sao_Paulo") return "horário de Brasília";
  if (timeZone === "America/Manaus") return "horário de Manaus";
  if (timeZone === "America/New_York") return "horário de Nova York";
  return timeZone;
}

export class DeterministicClinicModel implements AgentModel {
  readonly name = "deterministic-clinic-v2";

  generate(input: AgentModelInput): AgentModelOutput {
    const { clinic, professionals, services, built, userText, nowMs, step, toolResults } = input;
    const analysis = analyzeTurn(userText, nowMs, clinic.timeZone, professionals);
    const state = extractPendingState(built, clinic.timeZone, professionals);
    const pro =
      professionals.find((p) => p.id === (analysis.entities.professionalHint ?? state.lastProId)) ??
      professionals[0]!;
    const todayYmd = getZonedParts(nowMs, clinic.timeZone).ymd;
    const dateYmd = analysis.entities.dateYmd ?? state.lastDateYmd ?? addDaysToYmd(todayYmd, 1);
    const beneficiaryName = analysis.entities.beneficiaryName ?? state.lastBeneficiary;

    if (step > 0 && toolResults.length > 0) {
      const last = toolResults[toolResults.length - 1]!;
      if (last.name === "transferir_para_humano") {
        return { reply: "Atendimento transferido para a recepção humana. Nossa equipe dará continuidade por aqui em breve." };
      }
      if (last.name === "marcar_consulta") {
        if (last.ok && last.receipt?.appointmentCode && last.receipt.startsAtMs) {
          const z = getZonedParts(last.receipt.startsAtMs, clinic.timeZone);
          const depTxt = last.receipt.beneficiaryName ? ` para ${last.receipt.beneficiaryName}` : "";
          return { reply: `Consulta marcada${depTxt}: código #${last.receipt.appointmentCode} com ${last.receipt.professionalName} em ${formatShortDatePtBr(z.ymd)} às ${z.hm} (${humanizeClinicTimeZone(clinic.timeZone)}).` };
        }
        return { reply: `Não foi possível concluir o agendamento: ${last.receipt?.message ?? "horário indisponível"}. Posso listar outros horários livres.` };
      }
      if (last.name === "remarcar_consulta") {
        if (last.ok && last.receipt?.appointmentCode && last.receipt.startsAtMs) {
          const z = getZonedParts(last.receipt.startsAtMs, clinic.timeZone);
          return { reply: `Consulta #${last.receipt.appointmentCode} remarcada com sucesso para ${formatShortDatePtBr(z.ymd)} às ${z.hm} com ${last.receipt.professionalName}.` };
        }
        return { reply: `Não foi possível remarcar: ${last.receipt?.message ?? "horário indisponível"}. Deseja tentar outro horário?` };
      }
      if (last.name === "cancelar_consulta") {
        return last.ok && last.receipt?.appointmentCode
          ? { reply: `Consulta #${last.receipt.appointmentCode} cancelada. O horário foi liberado automaticamente na agenda.` }
          : { reply: `Não foi possível cancelar: ${last.receipt?.message ?? "consulta não localizada"}.` };
      }
      if (last.name === "listar_minhas_consultas") {
        const list = (last.data.appointments as Array<{ code: string; professionalName: string; label: string }>) ?? [];
        const targetCode = analysis.entities.appointmentCode ?? list[0]?.code;
        if ((analysis.acts.cancel > 0.8 || state.pendingAction === "CANCEL") && targetCode) {
          return { toolCalls: [{ name: "cancelar_consulta", args: { appointmentIdOrCode: targetCode } }] };
        }
        if ((analysis.acts.reschedule > 0.8 || analysis.acts.adversativeOverride > 0.8) && targetCode && analysis.entities.timeHm) {
          return { toolCalls: [{ name: "remarcar_consulta", args: { appointmentIdOrCode: targetCode, startsAtMs: resolveSlotUtcMs(dateYmd, analysis.entities.timeHm, clinic.timeZone), professionalId: pro.id } }] };
        }
        if (list.length === 0) return { reply: "Você não possui consultas ativas no momento. Deseja agendar um horário?" };
        return { reply: `Suas consultas ativas: ${list.map((a) => `#${a.code} (${a.label} — ${a.professionalName})`).join("; ")}. Como posso ajudar?` };
      }
      if (last.name === "listar_horarios") {
        const slots = (last.data.slots as Array<{ startsAtMs: number; label: string }>) ?? [];
        const wantBook = (analysis.acts.book > 0.7 || analysis.acts.adversativeOverride > 0.8 || analysis.acts.confirmAck > 0.8) && Boolean(analysis.entities.timeHm);
        if (wantBook && analysis.entities.timeHm) {
          const exact = slots.find((s) => s.label === analysis.entities.timeHm);
          if (exact) {
            return {
              toolCalls: [{
                name: "marcar_consulta",
                args: { professionalId: String(last.data.professionalId), serviceId: String(last.data.serviceId), startsAtMs: exact.startsAtMs, beneficiaryName: beneficiaryName ?? null, notes: analysis.entities.purposeClause ?? null },
              }],
            };
          }
          const reqMs = resolveSlotUtcMs(String(last.data.dateYmd), analysis.entities.timeHm, clinic.timeZone);
          return {
            reply: `O horário ${analysis.entities.timeHm} em ${formatShortDatePtBr(String(last.data.dateYmd))} não está disponível com ${String(last.data.professionalName)} (${formatTimeInZone(reqMs, clinic.timeZone)} ocupado ou fora da grade). ${renderSlotListTruth({ dateYmd: String(last.data.dateYmd), professionalName: String(last.data.professionalName), serviceName: String(last.data.serviceName), slots, timeZone: clinic.timeZone })}`,
          };
        }
        return {
          reply: renderSlotListTruth({
            dateYmd: String(last.data.dateYmd), professionalName: String(last.data.professionalName),
            serviceName: String(last.data.serviceName), slots, timeZone: clinic.timeZone,
          }),
        };
      }
    }

    return planStepZero({ clinic, professionals, services, analysis, state, nowMs });
  }
}
