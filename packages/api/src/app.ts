import {
  AnaluStore,
  AppointmentStatusSchema,
  CreateAppointmentInputSchema,
  DomainError,
  UpdateAppointmentInputSchema,
  formatTimeInZone,
  getAppointmentMenuActions,
  getZonedParts,
  listAvailableSlots,
  type AppointmentStatus,
  type TurnMutationReceipt,
} from "@analu/core";
import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";
import { buildContext, buildNaiveContext } from "./agent/context.js";
import { runAgentTurn } from "./agent/loop.js";
import { buildOpenApiSpec } from "./openapi.js";

export interface CreateAppOptions {
  store?: AnaluStore;
  now?: () => number;
}

function normalizeSearch(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function parseReceiptsFromMessages(messages: ReturnType<AnaluStore["getMessages"]>): TurnMutationReceipt[] {
  const all: TurnMutationReceipt[] = [];
  for (const m of messages) {
    if (m.role !== "assistant" || !m.receiptsJson) continue;
    try {
      const parsed = JSON.parse(m.receiptsJson) as TurnMutationReceipt[];
      if (Array.isArray(parsed)) all.push(...parsed);
    } catch {
      // Ignore malformed JSON
    }
  }
  return all;
}

function shouldSimulateFailure(c: Context): boolean {
  const hdr = c.req.header("x-simulate-failure");
  const q = c.req.query("simulateFail");
  return hdr === "1" || hdr === "true" || q === "1" || q === "true";
}

const CreateConversationSchema = z.object({
  id: z.string().min(1).optional(),
  clinicId: z.string().min(1).optional(),
  patientId: z.string().min(1).default("pat-01"),
  channel: z.string().min(1).optional(),
});

const PostMessageSchema = z.object({
  content: z.string().min(1).max(2000).optional(),
  text: z.string().min(1).max(2000).optional(),
  webhookId: z.string().min(1).optional(),
});

const HandoffSchema = z.object({
  reason: z.string().min(2).max(240).default("Transferencia manual pela recepcao"),
});

export function createApp(options: CreateAppOptions = {}) {
  const nowFn = options.now ?? (() => Date.now());
  const store = options.store ?? new AnaluStore({ dbPath: process.env.ANALU_DB_PATH ?? ":memory:", now: nowFn });

  const app = new Hono();
  app.use("*", cors());

  app.onError((err, c) => {
    if (err instanceof DomainError) {
      return c.json(
        { error: err.code, message: err.message, violations: err.violations },
        err.status as 400 | 404 | 409 | 422,
      );
    }
    if (err instanceof z.ZodError) {
      return c.json(
        { error: "VALIDATION_ERROR", message: "Dados invalidos.", issues: err.issues },
        400,
      );
    }
    console.error("[analu-api]", err);
    return c.json({ error: "INTERNAL_ERROR", message: "Erro interno inesperado." }, 500);
  });

  app.get("/api/health", (c) =>
    c.json({ ok: true, driver: store.driver, dbPath: store.resolvedPath, nowMs: nowFn() }),
  );

  app.get("/api/openapi.json", (c) => c.json(buildOpenApiSpec()));

  app.get("/api/docs", (c) =>
    c.html(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Clinica Analu API</title>
<style>body{font-family:system-ui,sans-serif;background:#F6F4EE;color:#16211B;max-width:780px;margin:40px auto;padding:0 20px;line-height:1.5}
code{font-family:ui-monospace,monospace;background:#EAE5DA;padding:2px 6px;border-radius:4px}
a{color:#1D6B52}</style></head><body>
<h1>Clinica Analu API</h1><p>Especificacao completa em <a href="/api/openapi.json">/api/openapi.json</a>.</p>
<ul><li><code>GET /api/clinic</code></li><li><code>GET /api/availability</code></li><li><code>GET/POST /api/appointments</code></li>
<li><code>PATCH/DELETE /api/appointments/:id</code></li><li><code>GET /api/eval/context-diff</code></li>
<li><code>POST /conversations</code>, <code>POST /conversations/:id/messages</code> (204 pos-handoff), <code>GET /conversations/:id/outcome</code></li></ul>
</body></html>`),
  );

  app.get("/api/clinic", (c) => {
    const clinicId = c.req.query("clinicId") ?? "clinic-sp";
    return c.json({ clinic: store.getClinic(clinicId), clinics: store.getClinics() });
  });

  app.get("/api/professionals", (c) =>
    c.json({ professionals: store.getProfessionals(c.req.query("clinicId") || undefined) }),
  );

  app.get("/api/services", (c) =>
    c.json({ services: store.getServices(c.req.query("clinicId") || undefined) }),
  );

  app.get("/api/blocks", (c) =>
    c.json({ blocks: store.getBlocks(c.req.query("clinicId") || undefined) }),
  );

  app.get("/api/patients", (c) =>
    c.json({ patients: store.getPatients(c.req.query("clinicId") || undefined) }),
  );

  app.get("/api/override-logs", (c) =>
    c.json({ logs: store.getOverrideAuditLogs(c.req.query("appointmentId") || undefined) }),
  );

  app.get("/api/availability", (c) => {
    const clinicId = c.req.query("clinicId") ?? "clinic-sp";
    const professionalId = c.req.query("professionalId");
    const serviceId = c.req.query("serviceId");
    const dateYmd = c.req.query("dateYmd") ?? getZonedParts(nowFn(), store.getClinic(clinicId).timeZone).ymd;
    const ignoreAppointmentId = c.req.query("ignoreAppointmentId") || undefined;

    const clinic = store.getClinic(clinicId);
    const professional = professionalId
      ? store.getProfessional(professionalId)
      : store.getProfessionals(clinicId)[0]!;
    const service = serviceId
      ? store.getService(serviceId)
      : store.getServices(clinicId).find((s) => s.durationMin === 30) ?? store.getServices(clinicId)[0]!;

    const slots = listAvailableSlots({
      clinic,
      professional,
      service,
      dateYmd,
      nowMs: nowFn(),
      blocks: store.getBlocks(clinicId),
      appointments: store.getAppointments({ clinicId, professionalId: professional.id }),
      ignoreAppointmentId,
    }).map((s) => ({
      startsAtMs: s.startsAtMs,
      endsAtMs: s.endsAtMs,
      label: formatTimeInZone(s.startsAtMs, clinic.timeZone),
    }));

    return c.json({ clinicId, professionalId: professional.id, serviceId: service.id, dateYmd, timeZone: clinic.timeZone, slots });
  });

  app.get("/api/appointments", (c) => {
    const clinicId = c.req.query("clinicId") || undefined;
    const professionalId = c.req.query("professionalId") || undefined;
    const statusRaw = c.req.query("status");
    const status = statusRaw && statusRaw !== "all" ? (AppointmentStatusSchema.parse(statusRaw) as AppointmentStatus) : undefined;
    const fromMs = c.req.query("fromMs") ? Number(c.req.query("fromMs")) : undefined;
    const toMs = c.req.query("toMs") ? Number(c.req.query("toMs")) : undefined;
    const q = c.req.query("q")?.trim() ?? "";

    let items = store.getAppointments({ clinicId, professionalId, status, fromMs, toMs });
    if (q) {
      const norm = normalizeSearch(q);
      items = items.filter(
        (a) =>
          normalizeSearch(a.patientName).includes(norm) ||
          normalizeSearch(a.code).includes(norm) ||
          (a.beneficiaryName ? normalizeSearch(a.beneficiaryName).includes(norm) : false),
      );
    }

    const nowMs = nowFn();
    const enriched = items.map((a) => ({
      ...a,
      menuActions: getAppointmentMenuActions(a, nowMs),
    }));

    return c.json({ appointments: enriched, nowMs });
  });

  app.get("/api/appointments/:id/menu", (c) => {
    const appt = store.getAppointment(c.req.param("id"));
    if (!appt) throw new DomainError("APPOINTMENT_NOT_FOUND", "Consulta nao encontrada.", 404);
    return c.json({ actions: getAppointmentMenuActions(appt, nowFn()) });
  });

  app.post("/api/appointments", async (c) => {
    if (shouldSimulateFailure(c)) {
      return c.json(
        { error: "SIMULATED_FAILURE", message: "Falha simulada de rede (15%) — operacao revertida." },
        503,
      );
    }
    const body = CreateAppointmentInputSchema.parse(await c.req.json());
    const created = store.createAppointment(body);
    return c.json({ appointment: { ...created, menuActions: getAppointmentMenuActions(created, nowFn()) } }, 201);
  });

  app.patch("/api/appointments/:id", async (c) => {
    if (shouldSimulateFailure(c)) {
      return c.json(
        { error: "SIMULATED_FAILURE", message: "Falha simulada de rede — alteracao revertida." },
        503,
      );
    }
    const patch = UpdateAppointmentInputSchema.parse(await c.req.json());
    const updated = store.updateAppointment(c.req.param("id"), patch);
    return c.json({ appointment: { ...updated, menuActions: getAppointmentMenuActions(updated, nowFn()) } });
  });

  app.delete("/api/appointments/:id", (c) => {
    if (shouldSimulateFailure(c)) {
      return c.json(
        { error: "SIMULATED_FAILURE", message: "Falha simulada de rede — cancelamento revertido." },
        503,
      );
    }
    const cancelled = store.deleteAppointment(c.req.param("id"));
    return c.json({ appointment: { ...cancelled, menuActions: getAppointmentMenuActions(cancelled, nowFn()) } });
  });

  app.get("/api/eval/context-diff", (c) => {
    const convId = c.req.query("conversationId");
    const clinicId = c.req.query("clinicId") ?? "clinic-sp";
    const clinic = store.getClinic(clinicId);
    const pros = store.getProfessionals(clinicId);
    const services = store.getServices(clinicId);
    const nowMs = nowFn();

    let conv = convId ? store.getConversation(convId) : null;
    let messages = conv ? store.getMessages(conv.id) : [];

    if (!conv || messages.length === 0) {
      // Synthetic representative conversation with verbose tool payload + >24h pause
      const fakeConv = {
        id: "sample-diff",
        clinicId,
        patientId: "pat-01",
        channel: "whatsapp",
        status: "active" as const,
        handoffReason: null,
        handoffAtMs: null,
        createdAtMs: nowMs - 86_400_000 * 3,
        updatedAtMs: nowMs,
      };
      conv = fakeConv;
      const sampleSlots = Array.from({ length: 24 }, (_, idx) => ({
        startsAtMs: nowMs + (idx + 2) * 900_000,
        endsAtMs: nowMs + (idx + 4) * 900_000,
        label: `${String(8 + Math.floor(idx / 4)).padStart(2, "0")}:${String((idx % 4) * 15).padStart(2, "0")}`,
      }));
      messages = [
        {
          id: "s1",
          conversationId: "sample-diff",
          role: "user",
          content: "Ola, semana passada perguntei sobre exames de rotina.",
          toolName: null,
          toolPayloadJson: null,
          receiptsJson: null,
          createdAtMs: nowMs - 86_400_000 * 2,
        },
        {
          id: "s2",
          conversationId: "sample-diff",
          role: "assistant",
          content: "Claro! Quando quiser retornar e so avisar o dia e horario.",
          toolName: null,
          toolPayloadJson: null,
          receiptsJson: null,
          createdAtMs: nowMs - 86_400_000 * 2 + 5_000,
        },
        {
          id: "s3",
          conversationId: "sample-diff",
          role: "user",
          content: "Quero horarios livres com Dra. Camila amanha.",
          toolName: null,
          toolPayloadJson: null,
          receiptsJson: null,
          createdAtMs: nowMs - 10_000,
        },
        {
          id: "s4",
          conversationId: "sample-diff",
          role: "tool",
          content: "24 horarios encontrados",
          toolName: "listar_horarios",
          toolPayloadJson: JSON.stringify({ dateYmd: "2026-06-16", slots: sampleSlots }),
          receiptsJson: null,
          createdAtMs: nowMs - 5_000,
        },
      ];
    }

    const optimized = buildContext({
      clinic,
      conversation: conv,
      appointments: store.getAppointments({ clinicId, patientId: conv.patientId }),
      nowMs,
      budget: { maxTokens: 1200 },
      messages,
      professionals: pros,
      services,
    });
    const naive = buildNaiveContext({
      clinic,
      conversation: conv,
      appointments: store.getAppointments({ clinicId }),
      nowMs,
      messages,
      professionals: pros,
      services,
    });

    const reductionPct =
      naive.estimatedTokens > 0
        ? Number((((naive.estimatedTokens - optimized.estimatedTokens) / naive.estimatedTokens) * 100).toFixed(1))
        : 0;

    return c.json({
      conversationId: conv.id,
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

  // Conversation handlers mounted under both /api/conversations and root /conversations (analu-bench)
  const listConvs = (c: Context) =>
    c.json({ conversations: store.listConversations(c.req.query("clinicId") || undefined) });

  const createConv = async (c: Context) => {
    const raw = await c.req.json().catch(() => ({}));
    const body = CreateConversationSchema.parse(raw);
    const conv = store.createConversation(body);
    return c.json({ conversation: conv, id: conv.id }, 201);
  };

  const getConv = (c: Context) => {
    const id = c.req.param("id") ?? "";
    const conv = store.getConversation(id);
    if (!conv) throw new DomainError("CONVERSATION_NOT_FOUND", "Conversa nao encontrada.", 404);
    const messages = store.getMessages(id);
    return c.json({ conversation: conv, messages, receipts: parseReceiptsFromMessages(messages) });
  };

  const postMessage = async (c: Context) => {
    const id = c.req.param("id") ?? "";
    const body = PostMessageSchema.parse(await c.req.json());
    const text = (body.content ?? body.text ?? "").trim();
    if (!text) return c.json({ error: "EMPTY_MESSAGE", message: "Mensagem vazia." }, 400);

    if (body.webhookId && !store.claimWebhookId(body.webhookId)) {
      return c.body(null, 204);
    }

    if (!store.getConversation(id)) {
      throw new DomainError("CONVERSATION_NOT_FOUND", "Conversa nao encontrada.", 404);
    }

    const result = await runAgentTurn({
      store,
      conversationId: id,
      userText: text,
      nowMs: nowFn(),
    });

    if (result.silenced || result.httpStatus === 204) {
      return c.body(null, 204);
    }

    const conv = store.getConversation(id)!;
    return c.json({
      conversationId: id,
      conversationStatus: conv.status,
      reply: result.reply,
      toolsCalled: result.toolsCalled,
      receipts: result.receipts,
      stepsUsed: result.stepsUsed,
      blockedHallucination: result.blockedHallucination,
      contextStats: result.contextStats,
    });
  };

  const handoffConv = async (c: Context) => {
    const id = c.req.param("id") ?? "";
    const raw = await c.req.json().catch(() => ({}));
    const body = HandoffSchema.parse(raw);
    const conv = store.setConversationStatus(id, "handoff_human", body.reason);
    store.addMessage({
      conversationId: id,
      role: "system",
      content: `Handoff humano ativado: ${body.reason}`,
      createdAtMs: nowFn(),
    });
    return c.json({ conversation: conv });
  };

  const returnToAi = (c: Context) => {
    const id = c.req.param("id") ?? "";
    const conv = store.setConversationStatus(id, "active", null);
    store.addMessage({
      conversationId: id,
      role: "system",
      content: "Atendimento devolvido para a IA.",
      createdAtMs: nowFn(),
    });
    return c.json({ conversation: conv });
  };

  const getOutcome = (c: Context) => {
    const id = c.req.param("id") ?? "";
    const conv = store.getConversation(id);
    if (!conv) throw new DomainError("CONVERSATION_NOT_FOUND", "Conversa nao encontrada.", 404);
    const messages = store.getMessages(id);
    const receipts = parseReceiptsFromMessages(messages);
    const appts = store.getAppointments({ clinicId: conv.clinicId, patientId: conv.patientId });
    return c.json({
      conversationId: id,
      status: conv.status,
      handoffReason: conv.handoffReason,
      silencedForAi: conv.status === "handoff_human",
      toolsCalled: messages.filter((m) => m.role === "tool").map((m) => m.toolName),
      receipts,
      appointments: appts,
    });
  };

  for (const prefix of ["/api/conversations", "/conversations"]) {
    app.get(prefix, listConvs);
    app.post(prefix, createConv);
    app.get(`${prefix}/:id`, getConv);
    app.post(`${prefix}/:id/messages`, postMessage);
    app.post(`${prefix}/:id/handoff`, handoffConv);
    app.post(`${prefix}/:id/return-to-ai`, returnToAi);
    app.get(`${prefix}/:id/outcome`, getOutcome);
  }

  return app;
}

const defaultApp = createApp();
export type AppType = typeof defaultApp;
export { defaultApp };
