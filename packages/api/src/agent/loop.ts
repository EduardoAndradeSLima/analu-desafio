import type { AnaluStore, TurnMutationReceipt } from "@analu/core";
import { buildContext, buildNaiveContext, type BuiltContext } from "./context.js";
import { DeterministicClinicModel, type AgentModel } from "./deterministic-model.js";
import { isSilencedAfterHandoff, verifyReplyAgainstReceipts } from "./guardrails.js";
import { OpenAiCompatModel } from "./openai-compat-model.js";
import { executeTool, type ToolExecutionResult } from "./tools.js";

export interface ProviderUsageStats {
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  totalTokens: number;
  llmCalls: number;
}

export interface AgentTurnResult {
  silenced: boolean;
  httpStatus: 200 | 204;
  reply: string | null;
  toolsCalled: string[];
  receipts: TurnMutationReceipt[];
  stepsUsed: number;
  blockedHallucination: boolean;
  modelName: string;
  llmFallbackError?: string | null;
  providerUsage?: ProviderUsageStats | null;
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
  strictLlm?: boolean;
  contextBudgetTokens?: number;
  includeBaselineStats?: boolean;
}

export function resolveConfiguredModel(): AgentModel {
  const apiKey = (
    process.env.LLM_API_KEY ??
    process.env.GEMINI_API_KEY ??
    process.env.GOOGLE_API_KEY
  )?.trim();
  if (apiKey) {
    return new OpenAiCompatModel({
      apiKey,
      baseUrl: process.env.LLM_BASE_URL?.trim() || undefined,
      model: process.env.LLM_MODEL?.trim() || undefined,
    });
  }
  return new DeterministicClinicModel();
}

function sanitizeErrorMessage(err: unknown, apiKey?: string): string {
  const raw = err instanceof Error ? err.message : String(err);
  const redacted = apiKey && apiKey.length >= 6 ? raw.split(apiKey).join("[REDACTED]") : raw;
  return redacted.slice(0, 260);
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
  let activeModel: AgentModel = model;
  let llmFallbackError: string | null = null;
  let providerUsage: ProviderUsageStats | null = null;
  let rawReply = "";
  let stepsUsed = 0;

  for (let step = 0; step < maxSteps; step += 1) {
    stepsUsed = step + 1;
    const stepBuilt = step === 0 ? built : buildContext({
      clinic, conversation: conv, appointments: store.getAppointments({ clinicId: conv.clinicId, patientId: conv.patientId }),
      nowMs, budget: { maxTokens: input.contextBudgetTokens ?? 1400 },
      messages: store.getMessages(conversationId), professionals: pros, services,
    });
    const genInput = {
      clinic, professionals: pros, services, built: stepBuilt, userText, nowMs, step, toolResults,
    };
    let out;
    try {
      out = await activeModel.generate(genInput);
    } catch (err) {
      // Explicit injected models and strictLlm eval mode propagate errors; production degrades gracefully.
      if (input.model || input.strictLlm) throw err;
      const envKey = (
        process.env.LLM_API_KEY ??
        process.env.GEMINI_API_KEY ??
        process.env.GOOGLE_API_KEY
      )?.trim();
      llmFallbackError = sanitizeErrorMessage(err, envKey);
      console.warn(`[analu-agent] Fallback para deterministic-clinic-v3: ${llmFallbackError}`);
      activeModel = new DeterministicClinicModel();
      out = await activeModel.generate(genInput);
    }

    if (out.usage) {
      if (!providerUsage) {
        providerUsage = { promptTokens: 0, completionTokens: 0, cachedTokens: 0, totalTokens: 0, llmCalls: 0 };
      }
      providerUsage.promptTokens += out.usage.promptTokens;
      providerUsage.completionTokens += out.usage.completionTokens;
      providerUsage.cachedTokens += out.usage.cachedTokens;
      providerUsage.totalTokens += out.usage.totalTokens;
      providerUsage.llmCalls += 1;
    }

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
  const existingQueryCodes = new Set<string>();
  for (const tr of toolResults) {
    if (tr.name !== "listar_minhas_consultas" || !tr.ok) continue;
    const list = tr.data.appointments as Array<{ code?: string }> | undefined;
    if (Array.isArray(list)) {
      for (const item of list) {
        if (item?.code) existingQueryCodes.add(item.code.toUpperCase());
      }
    }
  }
  const verified = verifyReplyAgainstReceipts(rawReply, receipts, clinic.timeZone, existingQueryCodes);
  store.addMessage({ conversationId, role: "assistant", content: verified.safeReply, receipts, createdAtMs: nowMs + stepsUsed + 1 });
  if (receipts.some((r) => r.action === "HANDOFF" && r.ok)) {
    store.addMessage({
      conversationId,
      role: "system",
      content: "Conversa transferida para a equipe.",
      createdAtMs: nowMs + stepsUsed + 2,
    });
  }

  return {
    silenced: false, httpStatus: 200, reply: verified.safeReply, toolsCalled, receipts,
    stepsUsed, blockedHallucination: verified.blockedHallucination, modelName: activeModel.name,
    llmFallbackError, providerUsage, contextStats,
  };
}
