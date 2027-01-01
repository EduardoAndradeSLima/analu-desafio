import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { AnaluStore, localDateTimeToUtcMs } from "@analu/core";
import { OpenAiCompatModel, buildContext, resolveEndpointAndModel } from "../dist/index.js";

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

  it("normalizes Gemini endpoint/model, strips null/empty optional args, and accepts dateYmd + timeHm", async () => {
    const r1 = resolveEndpointAndModel({ apiKey: "AIzaFakeKey123" });
    assert.equal(r1.endpoint, "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
    assert.equal(r1.model, "gemini-3.5-flash-lite");

    const r2 = resolveEndpointAndModel({
      apiKey: "AIzaFakeKey123",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      model: "models/gemini-2.5-flash",
    });
    assert.equal(r2.endpoint, "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
    assert.equal(r2.model, "gemini-3.5-flash-lite");

    let calledUrl = "";
    globalThis.fetch = async (url) => {
      calledUrl = String(url);
      return new Response(
        JSON.stringify({
          choices: [{
            message: {
              tool_calls: [{
                function: {
                  name: "marcar_consulta",
                  arguments: JSON.stringify({
                    professionalId: "pro-camila",
                    serviceId: "svc-consulta",
                    dateYmd: "2027-01-04",
                    timeHm: "09:30",
                    beneficiaryName: null,
                    notes: "",
                  }),
                },
              }],
            },
          }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const model = new OpenAiCompatModel({ apiKey: "AIzaFakeKey123" });
    const out = await model.generate(makeInput());
    assert.equal(calledUrl, "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
    assert.equal(out.toolCalls?.[0]?.name, "marcar_consulta");
    assert.equal(out.toolCalls?.[0]?.args.dateYmd, "2027-01-04");
    assert.equal(out.toolCalls?.[0]?.args.timeHm, "09:30");
    assert.equal("beneficiaryName" in (out.toolCalls?.[0]?.args ?? {}), false);
    assert.equal("notes" in (out.toolCalls?.[0]?.args ?? {}), false);
  });

  it("sends a single leading system message and ends with role=user on multi-step tool results", async () => {
    let sentMessages: Array<{ role: string; content: string }> = [];
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { messages: Array<{ role: string; content: string }> };
      sentMessages = body.messages;
      return new Response(
        JSON.stringify({ choices: [{ message: { content: "Temos vagas às 09:00 e 09:30." } }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const model = new OpenAiCompatModel({ apiKey: "AIzaFakeKey123" });
    const input = makeInput();
    const out = await model.generate({
      ...input,
      step: 1,
      toolResults: [{
        name: "listar_horarios",
        ok: true,
        data: { dateYmd: "2026-06-16", slots: [{ label: "09:00" }, { label: "09:30" }] },
        receipt: { action: "QUERY", ok: true, message: "2 horários livres" },
      }],
    });
    assert.equal(out.reply, "Temos vagas às 09:00 e 09:30.");
    assert.equal(sentMessages.filter((m) => m.role === "system").length, 1);
    assert.equal(sentMessages[0]?.role, "system");
    assert.equal(sentMessages[sentMessages.length - 1]?.role, "user");
    assert.ok(sentMessages[sentMessages.length - 1]?.content.includes("RESULTADOS_DAS_TOOLS_NO_TURNO"));
  });
});
