import type { AnaluStore, TurnMutationReceipt } from "@analu/core";
import { buildContext, buildNaiveContext, type BuiltContext } from "./context.js";
import { DeterministicClinicModel, type AgentModel } from "./deterministic-model.js";
import { isSilencedAfterHandoff, verifyReplyAgainstReceipts } from "./guardrails.js";
import { executeTool, type ToolExecutionResult } from "./tools.js";

export interface AgentTurnResult {
  silenced: boolean;
  httpStatus: 200 | 204;
  reply: string | null;
  toolsCalled: string[];
  receipts: TurnMutationReceipt[];
  stepsUsed: number;
  blockedHallucination: boolean;
  contextStats: {
    optimizedTokens: number;
    naiveTokens: number;
    reductionPct: number;
    prefixTokens: number;
    droppedByPause: number;
    droppedByBudget: number;
    compressedToolMessages: number;
  };
}

export interface RunAgentTurnInput {
  store: AnaluStore;
  conversationId: string;
  userText: string;
  nowMs?: number;
  maxSteps?: number;
  model?: AgentModel;
  contextBudgetTokens?: number;
}

export function resolveConfiguredModel(): AgentModel {
  // Optional LLM provider hook via env vars; offline runtime always uses DeterministicClinicModel.
  return new DeterministicClinicModel();
}

export async function runAgentTurn(input: RunAgentTurnInput): Promise<AgentTurnResult> {
  const { store, conversationId, userText } = input;
  const nowMs = input.nowMs ?? Date.now();
  const maxSteps = input.maxSteps ?? 5;
  const model = input.model ?? resolveConfiguredModel();
  const conv = store.getConversation(conversationId);
  if (!conv) {
    throw new Error(`Conversa nao encontrada: ${conversationId}`);
  }

  const clinic = store.getClinic(conv.clinicId);
  const pros = store.getProfessionals(conv.clinicId);
  const services = store.getServices(conv.clinicId);
  const patient = store.getPatients(conv.clinicId).find((p) => p.id === conv.patientId);
  const patientName = patient?.name ?? "Paciente WhatsApp";

  // Persist user message before handoff silence check so human operators see incoming messages.
  store.addMessage({
    conversationId,
    role: "user",
    content: userText,
    createdAtMs: nowMs,
  });

  const allAppts = store.getAppointments({ clinicId: conv.clinicId, patientId: conv.patientId });
  const historyBefore = store.getMessages(conversationId);

  const built: BuiltContext = buildContext({
    clinic,
    conversation: conv,
    appointments: allAppts,
    nowMs,
    budget: { maxTokens: input.contextBudgetTokens ?? 1400 },
    messages: historyBefore,
    professionals: pros,
    services,
  });

  const naive = buildNaiveContext({
    clinic,
    conversation: conv,
    appointments: store.getAppointments({ clinicId: conv.clinicId }),
    nowMs,
    messages: historyBefore,
    professionals: pros,
    services,
  });

  const reductionPct =
    naive.estimatedTokens > 0
      ? Number((((naive.estimatedTokens - built.estimatedTokens) / naive.estimatedTokens) * 100).toFixed(1))
      : 0;

  const contextStats = {
    optimizedTokens: built.estimatedTokens,
    naiveTokens: naive.estimatedTokens,
    reductionPct,
    prefixTokens: built.prefixTokens,
    droppedByPause: built.droppedByPause,
    droppedByBudget: built.droppedByBudget,
    compressedToolMessages: built.compressedToolMessages,
  };

  // Invariant 1: Pre-model silence gate after handoff -> HTTP 204
  if (isSilencedAfterHandoff(conv)) {
    return {
      silenced: true,
      httpStatus: 204,
      reply: null,
      toolsCalled: [],
      receipts: [],
      stepsUsed: 0,
      blockedHallucination: false,
      contextStats,
    };
  }

  const toolsCalled: string[] = [];
  const receipts: TurnMutationReceipt[] = [];
  const toolResults: ToolExecutionResult[] = [];
  let rawReply = "";
  let stepsUsed = 0;

  for (let step = 0; step < maxSteps; step += 1) {
    stepsUsed = step + 1;
    const out = await model.generate({
      clinic,
      professionals: pros,
      services,
      history: store.getMessages(conversationId),
      userText,
      nowMs,
      step,
      toolResults,
    });

    if (out.toolCalls && out.toolCalls.length > 0) {
      for (const call of out.toolCalls) {
        const res = executeTool(call, {
          store,
          clinicId: conv.clinicId,
          conversationId,
          patientId: conv.patientId,
          patientName,
          nowMs,
        });
        toolsCalled.push(call.name);
        toolResults.push(res);
        if (res.receipt) receipts.push(res.receipt);
        store.addMessage({
          conversationId,
          role: "tool",
          content: res.receipt?.message ?? `${call.name} executado`,
          toolName: call.name,
          toolPayload: res.data,
          receipts: res.receipt ? [res.receipt] : [],
          createdAtMs: nowMs + step + 1,
        });
      }
      continue;
    }

    rawReply = out.reply ?? "";
    break;
  }

  if (!rawReply) {
    const lastReceipt = receipts[receipts.length - 1];
    rawReply = lastReceipt?.message ?? "Como posso ajudar com seu agendamento?";
  }

  // Invariant 2: Post-response receipt verification
  const verified = verifyReplyAgainstReceipts(rawReply, receipts);
  store.addMessage({
    conversationId,
    role: "assistant",
    content: verified.safeReply,
    receipts,
    createdAtMs: nowMs + stepsUsed + 1,
  });

  return {
    silenced: false,
    httpStatus: 200,
    reply: verified.safeReply,
    toolsCalled,
    receipts,
    stepsUsed,
    blockedHallucination: verified.blockedHallucination,
    contextStats,
  };
}
