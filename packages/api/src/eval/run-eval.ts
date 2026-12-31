import { AnaluStore, localDateTimeToUtcMs } from "@analu/core";
import { runScenarioSuite } from "./scenarios.js";

const COST_PER_1K_INPUT_USD = 0.0025; // Referencia publica GPT-4o-mini/equivalente para comparativo

async function main() {
  const nowMs = localDateTimeToUtcMs("2026-06-15", 8, 0, "America/Sao_Paulo");
  const store = new AnaluStore({ dbPath: ":memory:", now: () => nowMs });
  const outcomes = await runScenarioSuite(store, nowMs);
  store.close();

  const passed = outcomes.filter((o) => o.ok).length;
  const totalOpt = outcomes.reduce((s, o) => s + o.optimizedTokens, 0);
  const totalNaive = outcomes.reduce((s, o) => s + o.naiveTokens, 0);
  const avgReduction = totalNaive > 0 ? ((totalNaive - totalOpt) / totalNaive) * 100 : 0;
  const avgLatency = outcomes.reduce((s, o) => s + o.latencyMs, 0) / outcomes.length;
  const estCostOptUsd = (totalOpt / 1000) * COST_PER_1K_INPUT_USD;
  const estCostNaiveUsd = (totalNaive / 1000) * COST_PER_1K_INPUT_USD;

  console.log("=== EVAL AGENTE ANALU (20 CENARIOS) ===");
  for (const o of outcomes) {
    const tag = o.ok ? "PASS" : "FAIL";
    console.log(
      `[${tag}] ${o.id} ${o.title} | opt=${o.optimizedTokens} naive=${o.naiveTokens} (-${o.reductionPct}%) | ${o.latencyMs}ms`,
    );
    if (!o.ok) {
      console.log(`       Detalhe: ${o.detail}`);
    }
  }
  console.log("---------------------------------------");
  console.log(`Resultado: ${passed}/${outcomes.length} cenarios aprovados`);
  console.log(`Tokens totais: buildContext=${totalOpt} vs naive=${totalNaive} (${avgReduction.toFixed(1)}% de reducao)`);
  console.log(`Latencia media por cenario: ${avgLatency.toFixed(2)}ms`);
  console.log(
    `Custo estimado (20 cenarios @ $${COST_PER_1K_INPUT_USD}/1k tok): $${estCostOptUsd.toFixed(5)} vs $${estCostNaiveUsd.toFixed(5)}`,
  );

  if (passed !== outcomes.length) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
