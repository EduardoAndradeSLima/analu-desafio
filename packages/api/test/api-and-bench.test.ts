import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AnaluStore, localDateTimeToUtcMs } from "@analu/core";
import { createApp } from "../dist/index.js";

describe("REST API, OpenAPI 3.1 & analu-bench contract", () => {
  it("serves health, openapi 3.1, clinic, availability, appointments, and context-diff", async () => {
    const nowMs = localDateTimeToUtcMs("2026-06-15", 8, 0, "America/Sao_Paulo");
    const store = new AnaluStore({ dbPath: ":memory:", now: () => nowMs });
    const app = createApp({ store, now: () => nowMs });

    const health = await app.request("/api/health");
    assert.equal(health.status, 200);
    const hJson = (await health.json()) as { ok: boolean; driver: string };
    assert.equal(hJson.ok, true);

    const oapi = await app.request("/api/openapi.json");
    assert.equal(oapi.status, 200);
    const spec = (await oapi.json()) as { openapi: string; paths: Record<string, unknown> };
    assert.equal(spec.openapi, "3.1.0");
    assert.ok(spec.paths["/conversations/{id}/messages"]);

    const avail = await app.request(
      "/api/availability?clinicId=clinic-sp&professionalId=pro-camila&serviceId=svc-consulta&dateYmd=2026-06-22",
    );
    assert.equal(avail.status, 200);
    const aJson = (await avail.json()) as { slots: Array<{ label: string }> };
    assert.ok(aJson.slots.length > 10);

    // Accent-insensitive search
    const search = await app.request("/api/appointments?clinicId=clinic-sp&q=claudia");
    assert.equal(search.status, 200);
    const sJson = (await search.json()) as { appointments: Array<{ patientName: string }> };
    assert.ok(sJson.appointments.some((a) => a.patientName.includes("Cláudia")));

    // Simulated failure header returns 503
    const failRes = await app.request("/api/appointments", {
      method: "POST",
      headers: { "content-type": "application/json", "x-simulate-failure": "1" },
      body: JSON.stringify({}),
    });
    assert.equal(failRes.status, 503);

    // Check clinic-mismatch validation in availability
    const badPro = await app.request(
      "/api/availability?clinicId=clinic-sp&professionalId=pro-helena&serviceId=svc-consulta&dateYmd=2026-06-22",
    );
    assert.equal(badPro.status, 404);

    // Spec route: GET /professionals/:id/availability?from=...&to=... grouped by day
    const rangeRes = await app.request("/professionals/pro-camila/availability?from=2026-06-22&to=2026-06-24");
    assert.equal(rangeRes.status, 200);
    const rJson = (await rangeRes.json()) as {
      professionalId: string;
      days: Array<{ date: string; slots: Array<{ time: string }> }>;
      byDate: Record<string, Array<{ time: string }>>;
    };
    assert.equal(rJson.professionalId, "pro-camila");
    assert.equal(rJson.days.length, 3);
    assert.equal(rJson.days[0]?.date, "2026-06-22");
    assert.ok((rJson.byDate["2026-06-22"]?.length ?? 0) > 10);

    const badRange = await app.request("/professionals/pro-camila/availability?from=2026-06-25&to=2026-06-22");
    assert.equal(badRange.status, 400);
    const invalidDateRange = await app.request("/professionals/pro-camila/availability?from=2026-02-31&to=2026-03-01");
    assert.equal(invalidDateRange.status, 400);
    const missingProRange = await app.request("/professionals/pro-inexistente/availability?from=2026-06-22&to=2026-06-24");
    assert.equal(missingProRange.status, 404);

    // Check non-finite fromMs rejected with 400
    const badFrom = await app.request("/api/appointments?fromMs=abc");
    assert.equal(badFrom.status, 400);

    // Context diff endpoint reports honest token diff
    const diffRes = await app.request("/api/eval/context-diff?clinicId=clinic-sp");
    assert.equal(diffRes.status, 200);
    const dJson = (await diffRes.json()) as { naiveTokens: number; optimizedTokens: number; reductionPct: number };
    assert.ok(dJson.optimizedTokens < dJson.naiveTokens);
    assert.ok(dJson.reductionPct > 20);

    store.close();
  });

  it("enforces analu-bench HTTP 204 silence after handoff and allows return-to-ai", async () => {
    const nowMs = localDateTimeToUtcMs("2026-06-15", 8, 0, "America/Sao_Paulo");
    const store = new AnaluStore({ dbPath: ":memory:", now: () => nowMs });
    const app = createApp({ store, now: () => nowMs });

    const createRes = await app.request("/conversations", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ patientId: "pat-bench-01" }),
    });
    assert.equal(createRes.status, 201);
    const { id } = (await createRes.json()) as { id: string };

    // Turn 1: book appointment
    const t1 = await app.request(`/conversations/${id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "Quero marcar consulta com Dra. Camila no dia 22/06 as 10h", webhookId: "wh-1" }),
    });
    assert.equal(t1.status, 200);
    const j1 = (await t1.json()) as { receipts: Array<{ action: string; ok: boolean; appointmentCode: string }> };
    assert.ok(j1.receipts.some((r) => r.action === "BOOK" && r.ok));

    // Duplicate webhookId returns 204 idempotently
    const dup = await app.request(`/conversations/${id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "Duplicata", webhookId: "wh-1" }),
    });
    assert.equal(dup.status, 204);

    // Staff message rejected while AI owns the conversation (409)
    const staffBlocked = await app.request(`/conversations/${id}/staff-messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "Resposta antes de assumir" }),
    });
    assert.equal(staffBlocked.status, 409);

    // Handoff to human
    const ho = await app.request(`/conversations/${id}/handoff`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reason: "Solicitado pelo avaliador" }),
    });
    assert.equal(ho.status, 200);

    // Staff message succeeds once clinic owns the conversation (201)
    const staffOk = await app.request(`/conversations/${id}/staff-messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "Olá! Sou da recepção e vou te ajudar." }),
    });
    assert.equal(staffOk.status, 201);

    // Subsequent message MUST return 204 (silenced pre-model)
    const silenced = await app.request(`/conversations/${id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "Ainda esta ai?" }),
    });
    assert.equal(silenced.status, 204);

    const outcome = await app.request(`/conversations/${id}/outcome`);
    assert.equal(outcome.status, 200);
    const oJson = (await outcome.json()) as { status: string; silencedForAi: boolean };
    assert.equal(oJson.status, "handoff_human");
    assert.equal(oJson.silencedForAi, true);

    // Unknown conversation must return 404 BEFORE claiming webhookId
    const ghostRes = await app.request("/conversations/non-existent/messages", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "Oi", webhookId: "wh-ghost" }),
    });
    assert.equal(ghostRes.status, 404);

    // Return to AI reactivates replies
    const ret = await app.request(`/conversations/${id}/return-to-ai`, { method: "POST" });
    assert.equal(ret.status, 200);
    const activeAgain = await app.request(`/conversations/${id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "Quais convenios voces aceitam?" }),
    });
    assert.equal(activeAgain.status, 200);

    // Simulate two separate serverless SQLite instances sharing no /tmp state
    const storeB = new AnaluStore({ dbPath: ":memory:", now: () => nowMs });
    const appB = createApp({ store: storeB, now: () => nowMs });
    const syncPayload = {
      clinicId: "clinic-sp",
      patientId: "pat-01",
      status: "handoff_human",
      messages: [{ id: "m-sync-1", role: "user", content: "Oi, estou no container A", createdAtMs: nowMs - 1000 }],
    };
    const syncReturn = await appB.request("/api/conversations/conv-ephemeral-x/return-to-ai", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sync: syncPayload }),
    });
    assert.equal(syncReturn.status, 200);
    const srJson = (await syncReturn.json()) as { conversation: { status: string }; messages: Array<{ id: string }> };
    assert.equal(srJson.conversation.status, "active");
    assert.ok(srJson.messages.some((m) => m.id === "m-sync-1"));

    // Cross-container appointment hydration via syncAppointment on PATCH
    const startMs = localDateTimeToUtcMs("2026-06-29", 10, 0, "America/Sao_Paulo");
    const targetMs = localDateTimeToUtcMs("2026-06-29", 14, 0, "America/Sao_Paulo");
    const syncAppt = {
      id: "appt-ephemeral-1",
      code: "AP-991",
      clinicId: "clinic-sp",
      professionalId: "pro-camila",
      serviceId: "svc-consulta",
      patientId: "pat-01",
      patientName: "Paciente Container A",
      beneficiaryName: null,
      startsAtMs: startMs,
      endsAtMs: startMs + 30 * 60_000,
      status: "confirmed",
      notes: null,
      isOverride: false,
      overrideReason: null,
      createdAtMs: nowMs - 5000,
      updatedAtMs: nowMs - 5000,
    };
    const patchHydrated = await appB.request("/api/appointments/appt-ephemeral-1", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ startsAtMs: targetMs, syncAppointment: syncAppt }),
    });
    assert.equal(patchHydrated.status, 200);
    const phJson = (await patchHydrated.json()) as { appointment: { id: string; startsAtMs: number } };
    assert.equal(phJson.appointment.id, "appt-ephemeral-1");
    assert.equal(phJson.appointment.startsAtMs, targetMs);

    // AI-initiated handoff appends system message and sets awaitingHumanReply lifecycle
    const hoCreate = await app.request("/api/conversations", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ clinicId: "clinic-sp", patientId: "pat-03" }),
    });
    const hoConvId = ((await hoCreate.json()) as { id: string }).id;
    const hoTurn = await app.request(`/api/conversations/${hoConvId}/messages?envelope=1`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "Quero falar com uma atendente humana da recepção" }),
    });
    assert.equal(hoTurn.status, 200);
    const hoJson = (await hoTurn.json()) as {
      conversation: { status: string; awaitingHumanReply: boolean };
      messages: Array<{ role: string; content: string }>;
    };
    assert.equal(hoJson.conversation.status, "handoff_human");
    assert.equal(hoJson.conversation.awaitingHumanReply, true);
    const lastSys = hoJson.messages[hoJson.messages.length - 1];
    assert.equal(lastSys?.role, "system");
    assert.equal(lastSys?.content, "Conversa transferida para a equipe.");

    // Staff reply clears awaitingHumanReply dot
    const staffReply = await app.request(`/api/conversations/${hoConvId}/staff-messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "Oi! Já estou por aqui para te ajudar." }),
    });
    assert.equal(staffReply.status, 201);
    const srConv = ((await staffReply.json()) as { conversation: { awaitingHumanReply: boolean } }).conversation;
    assert.equal(srConv.awaitingHumanReply, false);

    // New patient message while in handoff_human lights awaitingHumanReply back up
    const followUp = await app.request(`/api/conversations/${hoConvId}/messages?envelope=1`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "Obrigado! Pode me confirmar o endereço?" }),
    });
    assert.equal(followUp.status, 200);
    const fuConv = ((await followUp.json()) as { conversation: { awaitingHumanReply: boolean } }).conversation;
    assert.equal(fuConv.awaitingHumanReply, true);

    storeB.close();
    store.close();
  });
});
