import { AnaluStore, addDaysToYmd, getZonedParts, localDateTimeToUtcMs, type ConversationMessage } from "@analu/core";
import { Hono } from "hono";
import { z } from "zod";
import { buildContext, buildNaiveContext } from "../agent/context.js";
import { runScenarioSuite } from "../eval/scenarios.js";

const EvalRunBodySchema = z.object({
  scenarioIds: z.array(z.string().min(1)).max(40).optional(),
  strictLlm: z.boolean().optional(),
});

// Referência pública Gemini Flash-Lite / GPT-4o-mini equiv.
const EVAL_PRICING_USD_PER_1K = {
  input: 0.00015,
  output: 0.0006,
};

function buildRepresentativeSample(clinicId: string, nowMs: number, timeZone: string) {
  const sampleDateYmd = addDaysToYmd(getZonedParts(nowMs, timeZone).ymd, 1);
  const sampleSlots = Array.from({ length: 24 }, (_, idx) => ({
    startsAtMs: nowMs + (idx + 2) * 900_000,
    endsAtMs: nowMs + (idx + 4) * 900_000,
    label: `${String(8 + Math.floor(idx / 4)).padStart(2, "0")}:${String((idx % 4) * 15).padStart(2, "0")}`,
  }));
  const messages: ConversationMessage[] = [
    {
      id: "s1",
      conversationId: "sample-diff",
      role: "user",
      content: "Olá, semana passada perguntei sobre estacionamento e exames de rotina na clínica.",
      toolName: null,
      toolPayloadJson: null,
      receiptsJson: null,
      createdAtMs: nowMs - 86_400_000 * 2,
    },
    {
      id: "s2",
      conversationId: "sample-diff",
      role: "assistant",
      content: "Claro! Quando quiser retornar é só informar o dia e horário desejados.",
      toolName: null,
      toolPayloadJson: null,
      receiptsJson: null,
      createdAtMs: nowMs - 86_400_000 * 2 + 5_000,
    },
    {
      id: "s3",
      conversationId: "sample-diff",
      role: "user",
      content: "Quais horários livres para consulta amanhã?",
      toolName: null,
      toolPayloadJson: null,
      receiptsJson: null,
      createdAtMs: nowMs - 10_000,
    },
    {
      id: "s4",
      conversationId: "sample-diff",
      role: "tool",
      content: "24 horários encontrados",
      toolName: "listar_horarios",
      toolPayloadJson: JSON.stringify({ dateYmd: sampleDateYmd, slots: sampleSlots }),
      receiptsJson: null,
      createdAtMs: nowMs - 5_000,
    },
  ];
  return {
    conv: {
      id: "sample-diff",
      clinicId,
      patientId: "pat-01",
      channel: "whatsapp",
      status: "active" as const,
      handoffReason: null,
      handoffAtMs: null,
      createdAtMs: nowMs - 86_400_000 * 3,
      updatedAtMs: nowMs,
    },
    messages,
  };
}

export function createEvalRoutes(store: AnaluStore, nowFn: () => number) {
  const router = new Hono();

  router.get("/api/eval/context-diff", (c) => {
    const convId = c.req.query("conversationId");
    const clinicId = c.req.query("clinicId") ?? "clinic-sp";
    const clinic = store.getClinic(clinicId);
    const pros = store.getProfessionals(clinicId);
    const services = store.getServices(clinicId);
    const nowMs = nowFn();

    const realConv = convId ? store.getConversation(convId) : null;
    const realMsgs = realConv ? store.getMessages(realConv.id) : [];
    const source =
      realConv && realMsgs.length > 0
        ? { conv: realConv, messages: realMsgs }
        : buildRepresentativeSample(clinicId, nowMs, clinic.timeZone);

    // Identical patient-scoped appointments passed to both builders for an honest comparison
    const patientAppts = store.getAppointments({ clinicId, patientId: source.conv.patientId });
    const optimized = buildContext({
      clinic,
      conversation: source.conv,
      appointments: patientAppts,
      nowMs,
      budget: { maxTokens: 1200 },
      messages: source.messages,
      professionals: pros,
      services,
    });
    const naive = buildNaiveContext({
      clinic,
      conversation: source.conv,
      appointments: patientAppts,
      nowMs,
      messages: source.messages,
      professionals: pros,
      services,
    });

    const reductionPct =
      naive.estimatedTokens > 0
        ? Number((((naive.estimatedTokens - optimized.estimatedTokens) / naive.estimatedTokens) * 100).toFixed(1))
        : 0;

    return c.json({
      conversationId: source.conv.id,
      naiveTokens: naive.estimatedTokens,
      optimizedTokens: optimized.estimatedTokens,
      reductionPct,
      prefixTokens: optimized.prefixTokens,
      droppedByPause: optimized.droppedByPause,
      droppedByBudget: optimized.droppedByBudget,
      compressedToolMessages: optimized.compressedToolMessages,
      optimizedPreview: `${optimized.staticPrefix}\n\n${optimized.dynamicBlock}\n\n${optimized.messages.map((m) => `${m.role}: ${m.content}`).join("\n")}`,
    });
  });

  router.post("/api/eval/run", async (c) => {
    const raw = await c.req.json().catch(() => ({}));
    const body = EvalRunBodySchema.parse(raw);
    const evalNowMs = localDateTimeToUtcMs("2026-06-15", 8, 0, "America/Sao_Paulo");
    const isolatedStore = new AnaluStore({ dbPath: ":memory:", now: () => evalNowMs });
    try {
      const outcomes = await runScenarioSuite(isolatedStore, evalNowMs, {
        strictLlm: body.strictLlm ?? true,
        scenarioIds: body.scenarioIds,
      });
      const passed = outcomes.filter((o) => o.ok).length;
      const totalPromptTokens = outcomes.reduce((s, o) => s + o.providerPromptTokens, 0);
      const totalCompletionTokens = outcomes.reduce((s, o) => s + o.providerCompletionTokens, 0);
      const totalCachedTokens = outcomes.reduce((s, o) => s + o.providerCachedTokens, 0);
      const totalLlmCalls = outcomes.reduce((s, o) => s + o.providerLlmCalls, 0);
      const totalLatencyMs = outcomes.reduce((s, o) => s + o.latencyMs, 0);
      const totalCostUsd =
        (totalPromptTokens / 1000) * EVAL_PRICING_USD_PER_1K.input +
        (totalCompletionTokens / 1000) * EVAL_PRICING_USD_PER_1K.output;
      return c.json({
        passed,
        total: outcomes.length,
        totalLlmCalls,
        totalPromptTokens,
        totalCompletionTokens,
        totalCachedTokens,
        totalCostUsd: Number(totalCostUsd.toFixed(6)),
        avgCostPerScenarioUsd: outcomes.length > 0 ? Number((totalCostUsd / outcomes.length).toFixed(6)) : 0,
        avgLatencyMs: outcomes.length > 0 ? Number((totalLatencyMs / outcomes.length).toFixed(1)) : 0,
        outcomes,
      });
    } finally {
      isolatedStore.close();
    }
  });

  return router;
}
