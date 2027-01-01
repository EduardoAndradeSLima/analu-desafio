import {
  addDaysToYmd,
  formatShortDatePtBr,
  formatTimeInZone,
  getZonedParts,
  type Clinic,
  type Professional,
  type Service,
} from "@analu/core";
import {
  formatWeekdayShortPtBr,
  pickNearestWorkingDate,
  renderWorkingDaysSummary,
  type AlternativeProAvailability,
  type NextAvailableDay,
} from "./clinic-info.js";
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

export interface ProviderTokenUsage {
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  totalTokens: number;
}

export interface AgentModelOutput {
  toolCalls?: ToolCallRequest[];
  reply?: string;
  usage?: ProviderTokenUsage;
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
  readonly name = "deterministic-clinic-v3";

  generate(input: AgentModelInput): AgentModelOutput {
    const { clinic, professionals, services, built, userText, nowMs, step, toolResults } = input;
    const analysis = analyzeTurn(userText, nowMs, clinic.timeZone, professionals);
    const state = extractPendingState(built, clinic.timeZone, professionals);
    const pro =
      professionals.find((p) => p.id === (analysis.entities.professionalHint ?? state.lastProId)) ??
      professionals[0]!;
    const todayYmd = getZonedParts(nowMs, clinic.timeZone).ymd;
    const dateYmd =
      analysis.entities.dateYmd ??
      state.lastDateYmd ??
      pickNearestWorkingDate(pro, addDaysToYmd(todayYmd, 1));
    const beneficiaryName = analysis.entities.beneficiaryName ?? state.lastBeneficiary;

    if (step > 0 && toolResults.length > 0) {
      const listResults = toolResults.filter((r) => r.name === "listar_horarios");
      if (listResults.length > 1) {
        // If user picked a specific time after multi-pro overview (e.g., "Quero as 10h"),
        // book with the first professional who actually has that exact slot free!
        if (analysis.entities.timeHm && analysis.acts.askDays < 0.9) {
          for (const res of listResults) {
            const slots = (res.data.slots as Array<{ startsAtMs: number; label: string }>) ?? [];
            const exact = slots.find((s) => s.label === analysis.entities.timeHm);
            if (exact) {
              return {
                toolCalls: [{
                  name: "marcar_consulta",
                  args: {
                    professionalId: String(res.data.professionalId),
                    serviceId: String(res.data.serviceId),
                    startsAtMs: exact.startsAtMs,
                    beneficiaryName: beneficiaryName ?? null,
                    notes: analysis.entities.purposeClause ?? null,
                  },
                }],
              };
            }
          }
        }
        const upcomingByPro = listResults.map((res) => {
          const p = professionals.find((x) => x.id === String(res.data.professionalId)) ?? professionals[0]!;
          const slots = (res.data.slots as Array<{ label: string }>) ?? [];
          const nextDays = (res.data.nextAvailableDays as NextAvailableDay[] | undefined) ?? [];
          const resYmd = String(res.data.dateYmd);
          const days =
            slots.length > 0
              ? [
                  {
                    dateYmd: resYmd,
                    dateLabel: formatShortDatePtBr(resYmd),
                    weekdayLabel: formatWeekdayShortPtBr(resYmd),
                    sampleSlots: slots.slice(0, 3).map((s) => s.label),
                  },
                ]
              : nextDays;
          return { pro: p, nextDays: days };
        });

        if (analysis.acts.askDays >= 0.9) {
          return { reply: renderWorkingDaysSummary({ clinic, upcomingByPro }) };
        }
        const summary = upcomingByPro
          .map(({ pro: p, nextDays }) => {
            if (nextDays.length === 0) return `${p.name} (${p.specialty}) sem vagas nos próximos dias`;
            const d = nextDays[0]!;
            return `${p.name} (${p.specialty}) — ${d.weekdayLabel} ${d.dateLabel} (${d.sampleSlots.slice(0, 3).join(", ")})`;
          })
          .join(" | ");
        if (analysis.entities.timeHm && analysis.acts.askDays < 0.9) {
          const reqDate = formatShortDatePtBr(String(listResults[0]!.data.dateYmd));
          return {
            reply: `O horário ${analysis.entities.timeHm} em ${reqDate} não está disponível com nenhum profissional. Horários livres mais próximos: ${summary}. Qual profissional e horário você prefere?`,
          };
        }
        return {
          reply: `Claro! Na ${clinic.name}, os próximos horários livres são: ${summary}. Qual profissional e horário você prefere?`,
        };
      }

      const last = toolResults[toolResults.length - 1]!;
      if (last.name === "transferir_para_humano") {
        if (analysis.acts.clinicalQuestion >= 0.95) {
          return { reply: "Não posso orientar sobre medicamentos ou condutas clínicas por aqui. Encaminhei sua conversa para nossa equipe dar continuidade com segurança." };
        }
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
        const nextAvailableDays = (last.data.nextAvailableDays as NextAvailableDay[] | undefined) ?? [];
        const alternativeProfessionals = (last.data.alternativeProfessionals as AlternativeProAvailability[] | undefined) ?? [];
        if (analysis.acts.askDays >= 0.9 && !analysis.entities.dateYmd) {
          const p = professionals.find((x) => x.id === String(last.data.professionalId)) ?? pro;
          const resYmd = String(last.data.dateYmd);
          const days =
            slots.length > 0
              ? [{ dateYmd: resYmd, dateLabel: formatShortDatePtBr(resYmd), weekdayLabel: formatWeekdayShortPtBr(resYmd), sampleSlots: slots.slice(0, 3).map((s) => s.label) }]
              : nextAvailableDays;
          return { reply: renderWorkingDaysSummary({ clinic, upcomingByPro: [{ pro: p, nextDays: days }] }) };
        }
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
            reply: `O horário ${analysis.entities.timeHm} em ${formatShortDatePtBr(String(last.data.dateYmd))} não está disponível com ${String(last.data.professionalName)} (${formatTimeInZone(reqMs, clinic.timeZone)} ocupado ou fora da grade). ${renderSlotListTruth({ dateYmd: String(last.data.dateYmd), professionalName: String(last.data.professionalName), serviceName: String(last.data.serviceName), slots, timeZone: clinic.timeZone, nextAvailableDays, alternativeProfessionals })}`,
          };
        }
        return {
          reply: renderSlotListTruth({
            dateYmd: String(last.data.dateYmd),
            professionalName: String(last.data.professionalName),
            serviceName: String(last.data.serviceName),
            slots,
            timeZone: clinic.timeZone,
            nextAvailableDays,
            alternativeProfessionals,
          }),
        };
      }
    }

    return planStepZero({ clinic, professionals, services, analysis, state, nowMs });
  }
}
