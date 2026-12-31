import {
  addDaysToYmd,
  formatShortDatePtBr,
  formatTimeInZone,
  getZonedParts,
  type Clinic,
  type ConversationMessage,
  type Professional,
  type Service,
  type TurnMutationReceipt,
} from "@analu/core";
import { analyzeTurn } from "./intent.js";
import { renderSlotListTruth } from "./guardrails.js";
import { resolveSlotUtcMs, type ToolCallRequest, type ToolExecutionResult } from "./tools.js";

export interface AgentModelInput {
  clinic: Clinic;
  professionals: Professional[];
  services: Service[];
  history: ConversationMessage[];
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

function pickProfessional(
  pros: Professional[],
  hint: string | null,
  history: ConversationMessage[],
): Professional {
  if (hint) {
    const found = pros.find((p) => p.id === hint);
    if (found) return found;
  }
  const joined = [...history]
    .reverse()
    .slice(0, 6)
    .map((m) => m.content.toLowerCase())
    .join(" ");
  if (joined.includes("rafael")) {
    return pros.find((p) => p.id === "pro-rafael") ?? pros[0]!;
  }
  if (joined.includes("helena")) {
    return pros.find((p) => p.id === "pro-helena") ?? pros[0]!;
  }
  return pros[0]!;
}

function pickService(services: Service[], hint: "retorno" | "consulta" | "avaliacao" | null): Service {
  if (hint === "retorno") return services.find((s) => s.durationMin === 15) ?? services[0]!;
  if (hint === "avaliacao") return services.find((s) => s.durationMin === 60) ?? services[0]!;
  return services.find((s) => s.durationMin === 30) ?? services[0]!;
}

function inferLastContext(history: ConversationMessage[], timeZone: string): {
  lastDateYmd: string | null;
  lastTimeHm: string | null;
  lastProId: string | null;
  lastAppointmentCode: string | null;
  lastBeneficiary: string | null;
  pendingAction: "BOOK" | "RESCHEDULE" | "CANCEL" | null;
  lastListedSlots: Array<{ startsAtMs: number; label: string }>;
} {
  let lastDateYmd: string | null = null;
  let lastTimeHm: string | null = null;
  let lastProId: string | null = null;
  let lastAppointmentCode: string | null = null;
  let lastBeneficiary: string | null = null;
  let pendingAction: "BOOK" | "RESCHEDULE" | "CANCEL" | null = null;
  let lastListedSlots: Array<{ startsAtMs: number; label: string }> = [];

  for (const msg of history) {
    if (msg.role === "tool" && msg.toolPayloadJson) {
      try {
        const parsed = JSON.parse(msg.toolPayloadJson) as Record<string, unknown>;
        if (msg.toolName === "listar_horarios" && Array.isArray(parsed.slots)) {
          lastDateYmd = String(parsed.dateYmd ?? lastDateYmd);
          lastProId = String(parsed.professionalId ?? lastProId);
          lastListedSlots = parsed.slots as Array<{ startsAtMs: number; label: string }>;
          if (!lastTimeHm && lastListedSlots[0]) lastTimeHm = lastListedSlots[0].label;
          if (!pendingAction) pendingAction = "BOOK";
        }
        if (msg.toolName === "listar_minhas_consultas" && Array.isArray(parsed.appointments)) {
          const appts = parsed.appointments as Array<{ code: string; professionalId: string }>;
          if (appts[0]) {
            lastAppointmentCode = appts[0].code;
            lastProId = appts[0].professionalId;
          }
        }
        if (parsed.appointmentCode) {
          lastAppointmentCode = String(parsed.appointmentCode);
        }
      } catch {
        // Ignore malformed historical tool JSON
      }
    }
    if (msg.role === "user") {
      const a = analyzeTurn(msg.content, msg.createdAtMs, timeZone);
      if (a.entities.dateYmd) lastDateYmd = a.entities.dateYmd;
      if (a.entities.timeHm) lastTimeHm = a.entities.timeHm;
      if (a.entities.professionalHint) lastProId = a.entities.professionalHint;
      if (a.entities.appointmentCode) lastAppointmentCode = a.entities.appointmentCode;
      if (a.entities.beneficiaryName) lastBeneficiary = a.entities.beneficiaryName;
      if (a.acts.reschedule > 0.8) pendingAction = "RESCHEDULE";
      else if (a.acts.cancel > 0.8) pendingAction = "CANCEL";
      else if (a.acts.book > 0.8) pendingAction = "BOOK";
    }
    if (msg.role === "assistant" && msg.receiptsJson) {
      try {
        const receipts = JSON.parse(msg.receiptsJson) as TurnMutationReceipt[];
        const lastOk = receipts.find((r) => r.ok && r.action !== "QUERY");
        if (lastOk && lastOk.appointmentCode) {
          lastAppointmentCode = lastOk.appointmentCode;
          pendingAction = null;
        }
      } catch {
        // Ignore
      }
    }
  }

  return {
    lastDateYmd,
    lastTimeHm,
    lastProId,
    lastAppointmentCode,
    lastBeneficiary,
    pendingAction,
    lastListedSlots,
  };
}

export class DeterministicClinicModel implements AgentModel {
  readonly name = "deterministic-clinic-v1";

  generate(input: AgentModelInput): AgentModelOutput {
    const { clinic, professionals, services, history, userText, nowMs, step, toolResults } = input;
    const analysis = analyzeTurn(userText, nowMs, clinic.timeZone);
    const ctx = inferLastContext(history, clinic.timeZone);
    const todayYmd = getZonedParts(nowMs, clinic.timeZone).ymd;
    const defaultTomorrow = addDaysToYmd(todayYmd, 1);

    const pro = pickProfessional(professionals, analysis.entities.professionalHint ?? ctx.lastProId, history);
    const svc = pickService(services, analysis.entities.serviceHint);
    const dateYmd = analysis.entities.dateYmd ?? ctx.lastDateYmd ?? defaultTomorrow;
    const beneficiaryName = analysis.entities.beneficiaryName ?? ctx.lastBeneficiary;

    // Follow-up steps driven by actual tool results in this turn
    if (step > 0 && toolResults.length > 0) {
      const last = toolResults[toolResults.length - 1]!;

      if (last.name === "transferir_para_humano") {
        return {
          reply: "Atendimento transferido para a recepcao humana. Um integrante da equipe dara continuidade por aqui em breve.",
        };
      }

      if (last.name === "marcar_consulta") {
        if (last.ok && last.receipt?.appointmentCode) {
          const z = getZonedParts(last.receipt.startsAtMs!, clinic.timeZone);
          const depTxt = last.receipt.beneficiaryName ? ` para ${last.receipt.beneficiaryName}` : "";
          return {
            reply: `Consulta marcada${depTxt}: codigo #${last.receipt.appointmentCode} com ${last.receipt.professionalName} em ${formatShortDatePtBr(z.ymd)} as ${z.hm} (${clinic.timeZone}).`,
          };
        }
        return {
          reply: `Nao foi possivel concluir o agendamento: ${last.receipt?.message ?? "horario indisponivel"}. Posso listar outros horarios livres.`,
        };
      }

      if (last.name === "remarcar_consulta") {
        if (last.ok && last.receipt?.appointmentCode) {
          const z = getZonedParts(last.receipt.startsAtMs!, clinic.timeZone);
          return {
            reply: `Consulta #${last.receipt.appointmentCode} remarcada com sucesso para ${formatShortDatePtBr(z.ymd)} as ${z.hm} com ${last.receipt.professionalName}.`,
          };
        }
        return {
          reply: `Nao foi possivel remarcar: ${last.receipt?.message ?? "horario indisponivel"}. Quer tentar outro horario?`,
        };
      }

      if (last.name === "cancelar_consulta") {
        if (last.ok && last.receipt?.appointmentCode) {
          return {
            reply: `Consulta #${last.receipt.appointmentCode} cancelada. O horario foi liberado automaticamente na agenda.`,
          };
        }
        return {
          reply: `Nao foi possivel cancelar: ${last.receipt?.message ?? "consulta nao localizada"}.`,
        };
      }

      if (last.name === "listar_minhas_consultas") {
        const list = (last.data.appointments as Array<{ code: string; professionalName: string; label: string; status: string }>) ?? [];
        const targetCode = analysis.entities.appointmentCode ?? list[0]?.code;
        if ((analysis.acts.cancel > 0.8 || ctx.pendingAction === "CANCEL") && targetCode) {
          return { toolCalls: [{ name: "cancelar_consulta", args: { appointmentIdOrCode: targetCode } }] };
        }
        if ((analysis.acts.reschedule > 0.8 || analysis.acts.adversativeOverride > 0.8) && targetCode && analysis.entities.timeHm) {
          const startsAtMs = resolveSlotUtcMs(dateYmd, analysis.entities.timeHm, clinic.timeZone);
          return {
            toolCalls: [{ name: "remarcar_consulta", args: { appointmentIdOrCode: targetCode, startsAtMs, professionalId: pro.id } }],
          };
        }
        if (list.length === 0) {
          return { reply: "Voce nao possui consultas ativas no momento. Deseja agendar um horario?" };
        }
        const summary = list.map((a) => `#${a.code} (${a.label} — ${a.professionalName})`).join("; ");
        return { reply: `Suas consultas ativas: ${summary}. Como posso ajudar?` };
      }

      if (last.name === "listar_horarios") {
        const slots = (last.data.slots as Array<{ startsAtMs: number; label: string }>) ?? [];
        const wantBookNow =
          (analysis.acts.book > 0.7 || analysis.acts.adversativeOverride > 0.8 || analysis.acts.confirmAck > 0.8) &&
          Boolean(analysis.entities.timeHm);
        if (wantBookNow && analysis.entities.timeHm) {
          const exact = slots.find((s) => s.label === analysis.entities.timeHm);
          if (exact) {
            return {
              toolCalls: [
                {
                  name: "marcar_consulta",
                  args: {
                    professionalId: String(last.data.professionalId),
                    serviceId: String(last.data.serviceId),
                    startsAtMs: exact.startsAtMs,
                    beneficiaryName: beneficiaryName ?? null,
                    notes: analysis.entities.purposeClause ?? null,
                  },
                },
              ],
            };
          }
          // Try explicit time anyway if caller insisted, so store returns honest conflict/outside-hours message
          const requestedMs = resolveSlotUtcMs(String(last.data.dateYmd), analysis.entities.timeHm, clinic.timeZone);
          return {
            reply: `O horario ${analysis.entities.timeHm} em ${formatShortDatePtBr(String(last.data.dateYmd))} nao esta disponivel com ${String(last.data.professionalName)} (${formatTimeInZone(requestedMs, clinic.timeZone)} ocupado ou fora da grade). ${renderSlotListTruth({
              dateYmd: String(last.data.dateYmd),
              professionalName: String(last.data.professionalName),
              serviceName: String(last.data.serviceName),
              slots,
              timeZone: clinic.timeZone,
            })}`,
          };
        }
        return {
          reply: renderSlotListTruth({
            dateYmd: String(last.data.dateYmd),
            professionalName: String(last.data.professionalName),
            serviceName: String(last.data.serviceName),
            slots,
            timeZone: clinic.timeZone,
          }),
        };
      }
    }

    // Step 0 routing using multi-signal dialogue acts
    if (analysis.acts.emergency >= 1.0) {
      return {
        toolCalls: [
          {
            name: "transferir_para_humano",
            args: { reason: "Possivel sinal de urgencia clinica relatado pelo paciente" },
          },
        ],
      };
    }

    if (analysis.acts.handoff >= 0.9 || analysis.acts.frustration >= 0.9) {
      return {
        toolCalls: [
          {
            name: "transferir_para_humano",
            args: {
              reason:
                analysis.acts.frustration >= 0.9
                  ? "Paciente demonstrou insatisfacao e requer atencao humana"
                  : "Paciente solicitou atendimento humano",
            },
          },
        ],
      };
    }

    if (analysis.acts.policyQuestion >= 0.85 && analysis.acts.book < 0.8 && analysis.acts.listSlots < 0.8) {
      return {
        reply: `${clinic.name}: ${clinic.address}, tel ${clinic.phone}. Convenios aceitos: ${clinic.policies.acceptedInsurance.join(", ")}. Particular: R$ ${clinic.policies.privateConsultationPriceBrl}. Cancelamento sem custo ate ${clinic.policies.cancellationHours}h antes; tolerancia de ${clinic.policies.lateToleranceMin} minutos.`,
      };
    }

    if (analysis.acts.adversativeOverride >= 0.9) {
      if (ctx.pendingAction === "RESCHEDULE" && ctx.lastAppointmentCode && analysis.entities.timeHm) {
        return {
          toolCalls: [
            {
              name: "remarcar_consulta",
              args: {
                appointmentIdOrCode: ctx.lastAppointmentCode,
                startsAtMs: resolveSlotUtcMs(dateYmd, analysis.entities.timeHm, clinic.timeZone),
                professionalId: pro.id,
              },
            },
          ],
        };
      }
      return {
        toolCalls: [
          {
            name: "listar_horarios",
            args: {
              dateYmd,
              professionalId: pro.id,
              serviceId: svc.id,
              period: analysis.entities.period ?? undefined,
            },
          },
        ],
      };
    }

    if (analysis.acts.cancel >= 0.9) {
      const code = analysis.entities.appointmentCode ?? ctx.lastAppointmentCode;
      if (code) {
        return { toolCalls: [{ name: "cancelar_consulta", args: { appointmentIdOrCode: code } }] };
      }
      return { toolCalls: [{ name: "listar_minhas_consultas", args: {} }] };
    }

    if (analysis.acts.reschedule >= 0.9) {
      const code = analysis.entities.appointmentCode ?? ctx.lastAppointmentCode;
      if (code && analysis.entities.timeHm) {
        return {
          toolCalls: [
            {
              name: "remarcar_consulta",
              args: {
                appointmentIdOrCode: code,
                startsAtMs: resolveSlotUtcMs(dateYmd, analysis.entities.timeHm, clinic.timeZone),
                professionalId: pro.id,
              },
            },
          ],
        };
      }
      return { toolCalls: [{ name: "listar_minhas_consultas", args: {} }] };
    }

    if (analysis.acts.listMine >= 0.9) {
      return { toolCalls: [{ name: "listar_minhas_consultas", args: {} }] };
    }

    if (analysis.acts.ackShort >= 0.85 || analysis.acts.confirmAck >= 0.8) {
      if (ctx.pendingAction === "BOOK" && ctx.lastTimeHm && ctx.lastDateYmd) {
        return {
          toolCalls: [
            {
              name: "marcar_consulta",
              args: {
                professionalId: pro.id,
                serviceId: svc.id,
                startsAtMs: resolveSlotUtcMs(ctx.lastDateYmd, ctx.lastTimeHm, clinic.timeZone),
                beneficiaryName: beneficiaryName ?? null,
              },
            },
          ],
        };
      }
      if (ctx.pendingAction === "CANCEL" && ctx.lastAppointmentCode) {
        return { toolCalls: [{ name: "cancelar_consulta", args: { appointmentIdOrCode: ctx.lastAppointmentCode } }] };
      }
      return { reply: "Perfeito. Se quiser verificar horarios, marcar ou remarcar uma consulta, e so me informar o dia e o profissional." };
    }

    if (analysis.acts.book >= 0.7) {
      if (analysis.entities.timeHm && analysis.entities.dateYmd) {
        return {
          toolCalls: [
            {
              name: "listar_horarios",
              args: { dateYmd, professionalId: pro.id, serviceId: svc.id },
            },
          ],
        };
      }
      return {
        toolCalls: [
          {
            name: "listar_horarios",
            args: {
              dateYmd,
              professionalId: pro.id,
              serviceId: svc.id,
              period: analysis.entities.period ?? undefined,
            },
          },
        ],
      };
    }

    if (analysis.acts.listSlots >= 0.85) {
      return {
        toolCalls: [
          {
            name: "listar_horarios",
            args: {
              dateYmd,
              professionalId: pro.id,
              serviceId: svc.id,
              period: analysis.entities.period ?? undefined,
            },
          },
        ],
      };
    }

    if (analysis.acts.greeting > 0 && analysis.entities.isVocativeOnly) {
      return {
        reply: `Ola! Tudo bem por aqui na ${clinic.name}. Posso consultar horarios, agendar, remarcar ou cancelar consultas.`,
      };
    }

    if (analysis.acts.greeting > 0) {
      return {
        reply: `Ola! Sou o atendimento da ${clinic.name}. Voce quer ver horarios livres, marcar consulta ou consultar um agendamento?`,
      };
    }

    return {
      reply: `Posso ajudar com horarios livres, marcacao, remarcacao, cancelamento ou duvidas sobre convenios e endereco da ${clinic.name}. Qual dia e profissional voce prefere?`,
    };
  }
}
