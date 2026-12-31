import type { AnaluStore, TurnMutationReceipt } from "@analu/core";
import { buildContext, buildNaiveContext, type BuiltContext } from "./context.js";
import { DeterministicClinicModel, type AgentModel } from "./deterministic-model.js";
import { isSilencedAfterHandoff, verifyReplyAgainstReceipts } from "./guardrails.js";
import { OpenAiCompatModel } from "./openai-compat-model.js";
import { executeTool, type ToolExecutionResult } from "./tools.js";

export interface AgentTurnResult {
  silenced: boolean;
  httpStatus: 200 | 204;
  reply: string | null;
  toolsCalled: string[];
  receipts: TurnMutationReceipt[];
  stepsUsed: number;
  blockedHallucination: boolean;
  modelName: string;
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
  includeBaselineStats?: boolean;
}

export function resolveConfiguredModel(): AgentModel {
  const apiKey = process.env.LLM_API_KEY?.trim();
  if (apiKey) {
    return new OpenAiCompatModel({
      apiKey,
      baseUrl: process.env.LLM_BASE_URL,
      model: process.env.LLM_MODEL,
    });
  }
  return new DeterministicClinicModel();
}

export async function runAgentTurn(input: RunAgentTurnInput): Promise<AgentTurnResult> {
  const { store, conversationId, userText } = input;
  const nowMs = input.nowMs ?? Date.now();
  const maxSteps = input.maxSteps ?? 5;
  const model = input.model ?? resolveConfiguredModel();
  const conv = store.getConversation(conversationId);
  if (!conv) throw new Error(`Conversa não encontrada: ${conversationId}`);

  const clinic = store.getClinic(conv.clinicId);
  const pros = store.getProfessionals(conv.clinicId);
  const services = store.getServices(conv.clinicId);
  const patient = store.getPatients(conv.clinicId).find((p) => p.id === conv.patientId);
  const patientName = patient?.name ?? "Paciente WhatsApp";

  store.addMessage({ conversationId, role: "user", content: userText, createdAtMs: nowMs });

  // Both optimized and naive baselines receive the exact same patient-scoped appointments
  const patientAppts = store.getAppointments({ clinicId: conv.clinicId, patientId: conv.patientId });
  const historyNow = store.getMessages(conversationId);
  const built: BuiltContext = buildContext({
    clinic, conversation: conv, appointments: patientAppts, nowMs,
    budget: { maxTokens: input.contextBudgetTokens ?? 1400 },
    messages: historyNow, professionals: pros, services,
  });
  const naive = input.includeBaselineStats
    ? buildNaiveContext({
        clinic, conversation: conv, appointments: patientAppts, nowMs,
        messages: historyNow, professionals: pros, services,
      })
    : null;

  const naiveTokens = naive?.estimatedTokens ?? 0;
  const reductionPct = naiveTokens > 0
    ? Number((((naiveTokens - built.estimatedTokens) / naiveTokens) * 100).toFixed(1))
    : 0;

  const contextStats = {
    optimizedTokens: built.estimatedTokens,
    naiveTokens,
    reductionPct,
    prefixTokens: built.prefixTokens,
    droppedByPause: built.droppedByPause,
    droppedByBudget: built.droppedByBudget,
    compressedToolMessages: built.compressedToolMessages,
  };

  if (isSilencedAfterHandoff(conv)) {
    return {
      silenced: true, httpStatus: 204, reply: null, toolsCalled: [], receipts: [],
      stepsUsed: 0, blockedHallucination: false, modelName: model.name, contextStats,
    };
  }

  const toolsCalled: string[] = [];
  const receipts: TurnMutationReceipt[] = [];
  const toolResults: ToolExecutionResult[] = [];
  let rawReply = "";
  let stepsUsed = 0;

  for (let step = 0; step < maxSteps; step += 1) {
    stepsUsed = step + 1;
    const stepBuilt = step === 0 ? built : buildContext({
      clinic, conversation: conv, appointments: store.getAppointments({ clinicId: conv.clinicId, patientId: conv.patientId }),
      nowMs, budget: { maxTokens: input.contextBudgetTokens ?? 1400 },
      messages: store.getMessages(conversationId), professionals: pros, services,
    });
    const out = await model.generate({
      clinic, professionals: pros, services, built: stepBuilt, userText, nowMs, step, toolResults,
    });

    if (out.toolCalls && out.toolCalls.length > 0) {
      for (const call of out.toolCalls) {
        const res = executeTool(call, { store, clinicId: conv.clinicId, conversationId, patientId: conv.patientId, patientName, nowMs });
        toolsCalled.push(call.name);
        toolResults.push(res);
        if (res.receipt) receipts.push(res.receipt);
        store.addMessage({
          conversationId, role: "tool",
          content: res.receipt?.message ?? `${call.name} executado`,
          toolName: call.name, toolPayload: res.data,
          receipts: res.receipt ? [res.receipt] : [],
          createdAtMs: nowMs + step + 1,
        });
      }
      continue;
    }

    rawReply = out.reply ?? "";
    break;
  }

  if (!rawReply) rawReply = receipts[receipts.length - 1]?.message ?? "Como posso ajudar com seu agendamento?";
  const verified = verifyReplyAgainstReceipts(rawReply, receipts, clinic.timeZone);
  store.addMessage({ conversationId, role: "assistant", content: verified.safeReply, receipts, createdAtMs: nowMs + stepsUsed + 1 });

  return {
    silenced: false, httpStatus: 200, reply: verified.safeReply, toolsCalled, receipts,
    stepsUsed, blockedHallucination: verified.blockedHallucination, modelName: model.name, contextStats,
  };
}
