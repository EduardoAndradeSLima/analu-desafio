import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AnaluStore, localDateTimeToUtcMs } from "@analu/core";
import {
  analyzeTurn,
  buildContext,
  buildNaiveContext,
  extractPendingState,
  runAgentTurn,
  verifyReplyAgainstReceipts,
  type AgentModel,
} from "../dist/index.js";

describe("buildContext optimization & NLP intent & guardrails", () => {
  it("cuts messages before >24h pause, compresses verbose slots, keeps static prefix stable, and enforces budget", () => {
    const nowMs = localDateTimeToUtcMs("2026-06-15", 10, 0, "America/Sao_Paulo");
    const store = new AnaluStore({ dbPath: ":memory:", now: () => nowMs });
    const clinic = store.getClinic("clinic-sp");
    const pros = store.getProfessionals("clinic-sp");
    const services = store.getServices("clinic-sp");
    const conv = store.createConversation({ clinicId: "clinic-sp", patientId: "pat-01" });

    // Old session (48h ago)
    store.addMessage({
      conversationId: conv.id,
      role: "user",
      content: "Mensagem antiga de dois dias atras sobre estacionamento.",
      createdAtMs: nowMs - 48 * 3_600_000,
    });
    // New session (after >24h pause) with verbose tool payload
    const slots = Array.from({ length: 28 }, (_, i) => ({
      startsAtMs: nowMs + (i + 2) * 900_000,
      endsAtMs: nowMs + (i + 4) * 900_000,
      label: `${String(8 + Math.floor(i / 4)).padStart(2, "0")}:${String((i % 4) * 15).padStart(2, "0")}`,
    }));
    store.addMessage({
      conversationId: conv.id,
      role: "user",
      content: "Quero horarios livres amanha com Dra. Camila.",
      createdAtMs: nowMs - 20_000,
    });
    store.addMessage({
      conversationId: conv.id,
      role: "tool",
      content: "slots",
      toolName: "listar_horarios",
      toolPayload: { dateYmd: "2026-06-16", slots },
      createdAtMs: nowMs - 10_000,
    });

    const messages = store.getMessages(conv.id);
    const ctx1 = buildContext({
      clinic,
      conversation: conv,
      appointments: store.getAppointments({ clinicId: "clinic-sp", patientId: "pat-01" }),
      nowMs,
      budget: { maxTokens: 900 },
      messages,
      professionals: pros,
      services,
    });
    const ctx2 = buildContext({
      clinic,
      conversation: conv,
      appointments: store.getAppointments({ clinicId: "clinic-sp", patientId: "pat-01" }),
      nowMs: nowMs + 3_600_000,
      budget: { maxTokens: 900 },
      messages,
      professionals: pros,
      services,
    });
    const naive = buildNaiveContext({
      clinic,
      conversation: conv,
      appointments: store.getAppointments({ clinicId: "clinic-sp" }),
      nowMs,
      messages,
      professionals: pros,
      services,
    });

    assert.equal(ctx1.staticPrefix, ctx2.staticPrefix, "Prefixo estatico deve ser identico e cacheavel");
    assert.equal(ctx1.droppedByPause, 1);
    assert.equal(ctx1.compressedToolMessages, 1);
    assert.ok(ctx1.estimatedTokens <= 900);
    assert.ok(ctx1.estimatedTokens < naive.estimatedTokens);
    store.close();
  });

  it("distinguishes vocative from beneficiary, isolates purpose clause, and detects adversative override", () => {
    const nowMs = localDateTimeToUtcMs("2026-06-15", 8, 0, "America/Sao_Paulo");

    const voc = analyzeTurn("Oi, tudo bem, minha filha?", nowMs, "America/Sao_Paulo");
    assert.equal(voc.entities.isVocativeOnly, true);
    assert.equal(voc.entities.beneficiaryName, null);

    const dep = analyzeTurn(
      "Quero marcar retorno para minha filha Mariana amanha as 10h para mostrar meus exames",
      nowMs,
      "America/Sao_Paulo",
    );
    assert.equal(dep.entities.isVocativeOnly, false);
    assert.equal(dep.entities.beneficiaryName, "Mariana");
    assert.ok(dep.entities.purposeClause?.includes("mostrar meus exames"));
    assert.equal(dep.entities.serviceHint, "retorno");

    const adv = analyzeTurn("Sim, mas prefiro as 14h", nowMs, "America/Sao_Paulo");
    assert.ok(adv.acts.adversativeOverride > 0.9);
    assert.equal(adv.entities.timeHm, "14:00");

    // Year rollover on DD/MM across New Year boundary (Dec 31 -> Jan 07)
    const dec31 = localDateTimeToUtcMs("2026-12-31", 10, 0, "America/Sao_Paulo");
    const rolled = analyzeTurn("Quero marcar no dia 07/01 as 10h", dec31, "America/Sao_Paulo");
    assert.equal(rolled.entities.dateYmd, "2027-01-07");

    // Impossible date rejected & counter noun not mistaken for time
    const invalidDate = analyzeTurn("Quero marcar dia 31/02", nowMs, "America/Sao_Paulo");
    assert.equal(invalidDate.entities.dateYmd, null);
    const counter = analyzeTurn("Quero ver as 2 consultas que tenho", nowMs, "America/Sao_Paulo");
    assert.equal(counter.entities.timeHm, null);

    // Negated emergency & dynamic professional match
    const negEmerg = analyzeTurn("Nao tenho dor no peito nem falta de ar", nowMs, "America/Sao_Paulo");
    assert.equal(negEmerg.acts.emergency, 0);
    const negCancel = analyzeTurn("Mudei de ideia, nao cancela", nowMs, "America/Sao_Paulo");
    assert.equal(negCancel.acts.cancel, 0);
    const dynPro = analyzeTurn("Marcar com Dra. Ana Clara", nowMs, "America/Sao_Paulo", [
      { id: "pro-custom", clinicId: "clinic-sp", name: "Dra. Ana Clara", specialty: "Dermato", registryCode: "CRM 1", workingHours: [] },
    ]);
    assert.equal(dynPro.entities.professionalHint, "pro-custom");

    // Imperative/colloquial WhatsApp PT-BR intents & specialty matching
    const pros = [
      { id: "pro-camila", clinicId: "clinic-sp", name: "Dra. Camila Duarte", specialty: "Clínica Geral", registryCode: "CRM 1", workingHours: [] },
      { id: "pro-rafael", clinicId: "clinic-sp", name: "Dr. Rafael Mendes", specialty: "Cardiologia Preventiva", registryCode: "CRM 2", workingHours: [] },
    ];
    assert.ok(analyzeTurn("MARCA", nowMs, "America/Sao_Paulo", pros).acts.book >= 0.9);
    assert.ok(analyzeTurn("DIAS", nowMs, "America/Sao_Paulo", pros).acts.askDays >= 0.9);
    assert.ok(analyzeTurn("quais profissionais", nowMs, "America/Sao_Paulo", pros).acts.askProfessionals >= 0.9);
    assert.ok(analyzeTurn("pode", nowMs, "America/Sao_Paulo", pros).acts.ackShort >= 0.85);
    assert.equal(analyzeTurn("Tem cardiologista na segunda?", nowMs, "America/Sao_Paulo", pros).entities.professionalHint, "pro-rafael");
    assert.ok(analyzeTurn("Tem cardiologista na segunda?", nowMs, "America/Sao_Paulo", pros).acts.listSlots >= 0.9);
    assert.equal(analyzeTurn("o primeiro horario", nowMs, "America/Sao_Paulo", pros).entities.slotOrdinal, "first");
    assert.ok(analyzeTurn("Perfeito, obrigado!", nowMs, "America/Sao_Paulo", pros).acts.thanksOrClose >= 0.85);
    assert.ok(analyzeTurn("Posso tomar meu anticoagulante antes?", nowMs, "America/Sao_Paulo", pros).acts.clinicalQuestion >= 0.95);
    assert.equal(analyzeTurn("Quero marcar retorno para mostrar meus exames", nowMs, "America/Sao_Paulo", pros).acts.clinicalQuestion, 0);

    // Serverless state reconstruction from user + assistant messages ONLY (no tool messages)
    const reconstructed = extractPendingState(
      {
        staticPrefix: "",
        dynamicBlock: "",
        messages: [
          { role: "user", content: "quero marcar com Dr. Rafael amanha", createdAtMs: nowMs - 20_000 },
          {
            role: "assistant",
            content: "Não há horários livres para Consulta Clínica com Dr. Rafael Mendes em 02/01. Próximas datas livres com Dr. Rafael Mendes: seg 04/01 (09:00, 09:15, 09:30). Qual dia e horário você prefere?",
            createdAtMs: nowMs - 10_000,
          },
        ],
        estimatedTokens: 100,
        prefixTokens: 10,
        droppedByPause: 0,
        droppedByBudget: 0,
        compressedToolMessages: 0,
      },
      "America/Sao_Paulo",
      pros,
    );
    assert.equal(reconstructed.lastAssistantAct, "NO_SLOTS_OFFERED_NEXT");
    assert.equal(reconstructed.lastProId, "pro-rafael");
    assert.equal(reconstructed.nextSuggestedDateYmd, "2027-01-04");

    // Hardcore relative dates: "quinta" vs "quinta que vem", "depois de amanha de manha", "dia 3" on day 28
    const monJune15 = localDateTimeToUtcMs("2026-06-15", 8, 0, "America/Sao_Paulo");
    assert.equal(analyzeTurn("Quero horario na quinta", monJune15, "America/Sao_Paulo").entities.dateYmd, "2026-06-18");
    assert.equal(analyzeTurn("Prefiro na quinta que vem", monJune15, "America/Sao_Paulo").entities.dateYmd, "2026-06-25");
    assert.equal(analyzeTurn("na quinta da semana que vem", monJune15, "America/Sao_Paulo").entities.dateYmd, "2026-06-25");
    const afterTomorrow = analyzeTurn("Tem horario depois de amanha de manha?", monJune15, "America/Sao_Paulo");
    assert.equal(afterTomorrow.entities.dateYmd, "2026-06-17");
    assert.equal(afterTomorrow.entities.period, "morning");

    const day28June = localDateTimeToUtcMs("2026-06-28", 10, 0, "America/Sao_Paulo");
    assert.equal(analyzeTurn("Quero marcar dia 3", day28June, "America/Sao_Paulo").entities.dateYmd, "2026-07-03");
    assert.equal(analyzeTurn("Quero marcar dia 31", day28June, "America/Sao_Paulo").entities.dateYmd, null);
    const day28Dec = localDateTimeToUtcMs("2026-12-28", 10, 0, "America/Sao_Paulo");
    assert.equal(analyzeTurn("Quero marcar dia 3", day28Dec, "America/Sao_Paulo").entities.dateYmd, "2027-01-03");
  });

  it("blocks a hallucinated model claiming booking succeeded without TurnMutationReceipt ok:true", async () => {
    const nowMs = localDateTimeToUtcMs("2026-06-15", 8, 0, "America/Sao_Paulo");
    const store = new AnaluStore({ dbPath: ":memory:", now: () => nowMs });
    const conv = store.createConversation({ clinicId: "clinic-sp", patientId: "pat-halluc" });

    const hallucinatingModel: AgentModel = {
      name: "bad-mock-llm",
      generate: () => ({
        reply: "Pronto! Sua consulta marcada com sucesso para amanha as 10h.",
      }),
    };

    const result = await runAgentTurn({
      store,
      conversationId: conv.id,
      userText: "Marca amanha as 10h",
      nowMs,
      model: hallucinatingModel,
    });

    assert.equal(result.blockedHallucination, true);
    assert.ok(result.reply?.includes("Ainda não concluí"));

    const directCheck = verifyReplyAgainstReceipts("Consulta confirmada para amanhã!", []);
    assert.equal(directCheck.blockedHallucination, true);
    const codeMismatch = verifyReplyAgainstReceipts("Consulta marcada #AP-999 às 10:00", [
      { action: "BOOK", ok: true, appointmentCode: "AP-500", startsAtMs: nowMs, message: "Consulta #AP-500 marcada." },
    ]);
    assert.equal(codeMismatch.blockedHallucination, true);

    // Second HH:mm or wrong DD/MM date must also be caught
    const slotMs = localDateTimeToUtcMs("2026-06-22", 10, 0, "America/Sao_Paulo");
    const secondTimeMismatch = verifyReplyAgainstReceipts("Consulta marcada #AP-500 para 22/06 às 10:00 (ou 14:30)", [
      { action: "BOOK", ok: true, appointmentCode: "AP-500", startsAtMs: slotMs, message: "Consulta #AP-500 marcada para 22/06 às 10:00." },
    ], "America/Sao_Paulo");
    assert.equal(secondTimeMismatch.blockedHallucination, true);

    const dateMismatch = verifyReplyAgainstReceipts("Consulta marcada #AP-500 para 23/06 às 10:00", [
      { action: "BOOK", ok: true, appointmentCode: "AP-500", startsAtMs: slotMs, message: "Consulta #AP-500 marcada para 22/06 às 10:00." },
    ], "America/Sao_Paulo");
    assert.equal(dateMismatch.blockedHallucination, true);

    // Block phantom passive/continuous handoff claims when no HANDOFF receipt exists
    const phantomHandoff1 = verifyReplyAgainstReceipts(
      "Sua conversa já foi transferida para nossa recepção humana. Em breve um atendente irá continuar.",
      [],
    );
    assert.equal(phantomHandoff1.blockedHallucination, true);
    assert.ok(phantomHandoff1.safeReply.includes("atendimento automático ativo"));

    const phantomHandoff2 = verifyReplyAgainstReceipts(
      "Sua conversa continua com a nossa recepção humana. Em breve alguém vai te responder por aqui!",
      [],
    );
    assert.equal(phantomHandoff2.blockedHallucination, true);

    // Allow describing existing appointments returned by listar_minhas_consultas when codes match
    const verifiedList = verifyReplyAgainstReceipts(
      "Você tem uma consulta confirmada: #AP-103 com Dra. Camila.",
      [{ action: "QUERY", ok: true, message: "1 consulta(s) ativa(s) encontrada(s)." }],
      "America/Sao_Paulo",
      new Set(["AP-103"]),
    );
    assert.equal(verifiedList.blockedHallucination, false);

    // Still block if cited #AP code does NOT exist in the query results
    const fakeList = verifyReplyAgainstReceipts(
      "Você tem uma consulta confirmada: #AP-999 com Dra. Camila.",
      [{ action: "QUERY", ok: true, message: "1 consulta(s) ativa(s) encontrada(s)." }],
      "America/Sao_Paulo",
      new Set(["AP-103"]),
    );
    assert.equal(fakeList.blockedHallucination, true);
    store.close();
  });

  it("cuts pre-reactivation handoff context and filters stale human-handoff assistant bubbles while active", () => {
    const nowMs = localDateTimeToUtcMs("2027-01-01", 11, 22, "America/Sao_Paulo");
    const store = new AnaluStore({ dbPath: ":memory:", now: () => nowMs });
    const clinic = store.getClinic("clinic-sp");
    const pros = store.getProfessionals("clinic-sp");
    const services = store.getServices("clinic-sp");
    const conv = store.createConversation({ clinicId: "clinic-sp", patientId: "pat-reactivate" });

    store.addMessage({
      conversationId: conv.id,
      role: "user",
      content: "Posso continuar tomando meu anticoagulante antes da avaliação?",
      createdAtMs: nowMs - 60_000,
    });
    store.addMessage({
      conversationId: conv.id,
      role: "assistant",
      content: "Sua conversa foi transferida para nossa recepção humana.",
      createdAtMs: nowMs - 55_000,
    });
    store.addMessage({
      conversationId: conv.id,
      role: "system",
      content: "IA ativada para responder automaticamente.",
      createdAtMs: nowMs - 30_000,
    });
    store.addMessage({
      conversationId: conv.id,
      role: "user",
      content: "oi",
      createdAtMs: nowMs - 20_000,
    });
    store.addMessage({
      conversationId: conv.id,
      role: "assistant",
      content: "Sua conversa continua com a nossa recepção humana. Em breve alguém vai te responder por aqui!",
      createdAtMs: nowMs - 10_000,
    });
    store.addMessage({
      conversationId: conv.id,
      role: "user",
      content: "oii",
      createdAtMs: nowMs,
    });

    const ctx = buildContext({
      clinic,
      conversation: conv,
      appointments: [],
      nowMs,
      budget: { maxTokens: 1400 },
      messages: store.getMessages(conv.id),
      professionals: pros,
      services,
    });

    assert.equal(ctx.droppedByPause, 3);
    assert.ok(!ctx.messages.some((m) => m.content.includes("anticoagulante")));
    assert.ok(!ctx.messages.some((m) => m.content.includes("recepção humana")));
    assert.deepEqual(
      ctx.messages.map((m) => ({ role: m.role, content: m.content })),
      [
        { role: "user", content: "oi" },
        { role: "user", content: "oii" },
      ],
    );
    store.close();
  });
});
