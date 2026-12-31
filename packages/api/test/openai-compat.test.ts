import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { AnaluStore, localDateTimeToUtcMs } from "@analu/core";
import { OpenAiCompatModel, buildContext } from "../dist/index.js";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeInput() {
  const nowMs = localDateTimeToUtcMs("2026-06-15", 8, 0, "America/Sao_Paulo");
  const store = new AnaluStore({ dbPath: ":memory:", now: () => nowMs });
  const clinic = store.getClinic("clinic-sp");
  const pros = store.getProfessionals("clinic-sp");
  const services = store.getServices("clinic-sp");
  const conv = store.createConversation({ clinicId: "clinic-sp", patientId: "pat-01" });
  store.addMessage({ conversationId: conv.id, role: "user", content: "Horários amanhã?", createdAtMs: nowMs });
  const built = buildContext({
    clinic,
    conversation: conv,
    appointments: [],
    nowMs,
    budget: { maxTokens: 1000 },
    messages: store.getMessages(conv.id),
    professionals: pros,
    services,
  });
  store.close();
  return { clinic, professionals: pros, services, built, userText: "Horários amanhã?", nowMs, step: 0, toolResults: [] };
}

describe("OpenAiCompatModel adapter", () => {
  it("parses valid tool_call with Zod validation", async () => {
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          choices: [{
            message: {
              tool_calls: [{ function: { name: "listar_horarios", arguments: JSON.stringify({ dateYmd: "2026-06-22" }) } }],
            },
          }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );

    const model = new OpenAiCompatModel({ apiKey: "sk-test-fake", model: "gpt-4o-mini" });
    const out = await model.generate(makeInput());
    assert.equal(out.toolCalls?.length, 1);
    assert.equal(out.toolCalls?.[0]?.name, "listar_horarios");
    assert.equal(out.toolCalls?.[0]?.args.dateYmd, "2026-06-22");
  });

  it("throws explicitly on HTTP 502 upstream error", async () => {
    globalThis.fetch = async () => new Response("Bad Gateway", { status: 502 });
    const model = new OpenAiCompatModel({ apiKey: "sk-test-fake" });
    await assert.rejects(() => model.generate(makeInput()), /HTTP 502/);
  });

  it("throws explicit PT-BR error on truncated/malformed JSON arguments", async () => {
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          choices: [{
            message: {
              tool_calls: [{ function: { name: "listar_horarios", arguments: "{\"dateYmd\":\"2026-06-" } }],
            },
          }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );

    const model = new OpenAiCompatModel({ apiKey: "sk-test-fake" });
    await assert.rejects(() => model.generate(makeInput()), /Argumentos JSON inválidos/);
  });

  it("throws explicit error when choices[0].message is missing", async () => {
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ choices: [] }), { status: 200, headers: { "content-type": "application/json" } });
    const model = new OpenAiCompatModel({ apiKey: "sk-test-fake" });
    await assert.rejects(() => model.generate(makeInput()), /choices\[0\]\.message ausente/);
  });
});
