import { AnaluStore, localDateTimeToUtcMs } from "@analu/core";
import { buildContext, buildNaiveContext } from "../agent/context.js";
import { runScenarioSuite } from "./scenarios.js";

// Referência pública GPT-4o-mini / Gemini Flash-Lite equiv.
const TOKEN_PRICING = {
  inputPer1kUsd: 0.00015,
  outputPer1kUsd: 0.0006,
};

function runLongConversationBenchmark(store: AnaluStore, nowMs: number) {
  const clinic = store.getClinic("clinic-sp");
  const pros = store.getProfessionals("clinic-sp");
  const services = store.getServices("clinic-sp");
  const conv = store.createConversation({ id: "eval-long-72", clinicId: "clinic-sp", patientId: "pat-01" });

  for (let i = 0; i < 48; i += 1) {
    store.addMessage({
      conversationId: conv.id,
      role: i % 2 === 0 ? "user" : "assistant",
      content: `Histórico antigo #${i + 1}: dúvida sobre preparo de exame laboratorial, jejum de 8 horas e estacionamento.`,
      createdAtMs: nowMs - 48 * 3_600_000 + i * 30_000,
    });
  }
  const slots = Array.from({ length: 28 }, (_, i) => ({
    startsAtMs: nowMs + (i + 2) * 900_000,
    endsAtMs: nowMs + (i + 4) * 900_000,
    label: `${String(8 + Math.floor(i / 4)).padStart(2, "0")}:${String((i % 4) * 15).padStart(2, "0")}`,
  }));
  for (let i = 0; i < 24; i += 1) {
    if (i % 6 === 3) {
      store.addMessage({
        conversationId: conv.id,
        role: "tool",
        content: "28 horários encontrados",
        toolName: "listar_horarios",
        toolPayload: { dateYmd: "2026-06-16", slots },
        createdAtMs: nowMs - (24 - i) * 15_000,
      });
    } else {
      store.addMessage({
        conversationId: conv.id,
        role: i % 2 === 0 ? "user" : "assistant",
        content: `Sessão atual #${i + 1}: verificando disponibilidade para consulta clínica com a equipe.`,
        createdAtMs: nowMs - (24 - i) * 15_000,
      });
    }
  }

  const msgs = store.getMessages(conv.id);
  const patientAppts = store.getAppointments({ clinicId: "clinic-sp", patientId: "pat-01" });
  const opt = buildContext({ clinic, conversation: conv, appointments: patientAppts, nowMs, budget: { maxTokens: 1400 }, messages: msgs, professionals: pros, services });
  const naive = buildNaiveContext({ clinic, conversation: conv, appointments: patientAppts, nowMs, messages: msgs, professionals: pros, services });
  const reductionPct = ((naive.estimatedTokens - opt.estimatedTokens) / naive.estimatedTokens) * 100;
  return { totalMessages: msgs.length, optTokens: opt.estimatedTokens, naiveTokens: naive.estimatedTokens, reductionPct, droppedByPause: opt.droppedByPause, compressedToolMessages: opt.compressedToolMessages };
}

async function main() {
  const hasLlmKey = Boolean(
    (process.env.LLM_API_KEY ?? process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY)?.trim(),
  );
  const nowMs = localDateTimeToUtcMs("2026-06-15", 8, 0, "America/Sao_Paulo");
  const store = new AnaluStore({ dbPath: ":memory:", now: () => nowMs });
  const outcomes = await runScenarioSuite(store, nowMs, { strictLlm: hasLlmKey });
  const longBench = runLongConversationBenchmark(store, nowMs);
  store.close();

  const passed = outcomes.filter((o) => o.ok).length;
  const totalOpt = outcomes.reduce((s, o) => s + o.optimizedTokens, 0);
  const totalNaive = outcomes.reduce((s, o) => s + o.naiveTokens, 0);
  const avgReduction = totalNaive > 0 ? ((totalNaive - totalOpt) / totalNaive) * 100 : 0;
  const avgLatency = outcomes.reduce((s, o) => s + o.latencyMs, 0) / outcomes.length;
  const estInOpt = (totalOpt / 1000) * TOKEN_PRICING.inputPer1kUsd;
  const estInNaive = (totalNaive / 1000) * TOKEN_PRICING.inputPer1kUsd;
  const estOut = ((outcomes.length * 60) / 1000) * TOKEN_PRICING.outputPer1kUsd;
  const totalProvIn = outcomes.reduce((s, o) => s + o.providerPromptTokens, 0);
  const totalProvOut = outcomes.reduce((s, o) => s + o.providerCompletionTokens, 0);
  const totalProvCalls = outcomes.reduce((s, o) => s + o.providerLlmCalls, 0);

  console.log(`=== EVAL AGENTE ANALU (${outcomes.length} CENÁRIOS | modo=${hasLlmKey ? "LLM REAL (strictLlm)" : "determinístico offline"}) ===`);
  for (const o of outcomes) {
    const provTag = o.providerLlmCalls > 0 ? ` | llm=${o.providerPromptTokens}in/${o.providerCompletionTokens}out` : "";
    console.log(`[${o.ok ? "PASS" : "FAIL"}] ${o.id} ${o.title} | opt=${o.optimizedTokens} naive=${o.naiveTokens} (${o.reductionPct >= 0 ? "-" : "+"}${Math.abs(o.reductionPct)}%)${provTag} | ${o.latencyMs}ms`);
    if (!o.ok) console.log(`       Detalhe: ${o.detail}`);
  }
  console.log("---------------------------------------");
  console.log(`Resultado: ${passed}/${outcomes.length} cenários aprovados`);
  console.log(`Escopo curto (${outcomes.length} cenários, JSON compacto + mesmo paciente): buildContext=${totalOpt} vs naive=${totalNaive} (${avgReduction.toFixed(1)}%)`);
  console.log(`Conversa longa (${longBench.totalMessages} msgs + pausa >24h + 4 tool dumps): buildContext=${longBench.optTokens} vs naive=${longBench.naiveTokens} (-${longBench.reductionPct.toFixed(1)}%, corte>24h=${longBench.droppedByPause} msgs, tools_comprimidas=${longBench.compressedToolMessages})`);
  console.log(`Latência média por cenário: ${avgLatency.toFixed(2)}ms`);
  if (totalProvCalls > 0) {
    const provCostUsd = (totalProvIn / 1000) * TOKEN_PRICING.inputPer1kUsd + (totalProvOut / 1000) * TOKEN_PRICING.outputPer1kUsd;
    console.log(`Uso REAL do provedor (${totalProvCalls} chamadas): prompt=${totalProvIn} completion=${totalProvOut} | custo=$${provCostUsd.toFixed(6)} ($${(provCostUsd / outcomes.length).toFixed(6)}/conversa)`);
  } else {
    console.log(`Custo estimado (input $${TOKEN_PRICING.inputPer1kUsd}/1k, output $${TOKEN_PRICING.outputPer1kUsd}/1k): opt=$${(estInOpt + estOut).toFixed(5)} vs naive=$${(estInNaive + estOut).toFixed(5)}`);
  }

  if (passed !== outcomes.length || longBench.reductionPct < 60) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
