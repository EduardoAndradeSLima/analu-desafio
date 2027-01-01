import { DomainError, type AnaluStore, type TurnMutationReceipt } from "@analu/core";
import { Hono, type Context } from "hono";
import { z } from "zod";
import { runAgentTurn } from "../agent/loop.js";

const SyncSnapshotSchema = z.object({
  clinicId: z.string().min(1),
  patientId: z.string().min(1),
  status: z.enum(["active", "handoff_human", "resolved"]).optional(),
  messages: z.array(z.object({
    id: z.string().min(1),
    role: z.enum(["user", "assistant", "staff", "system"]),
    content: z.string(),
    receiptsJson: z.string().nullable().optional(),
    createdAtMs: z.number(),
  })).max(80).optional(),
});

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
  sync: SyncSnapshotSchema.optional(),
});

const HandoffSchema = z.object({
  reason: z.string().min(2).max(240).default("Pausada pela recepção"),
  sync: SyncSnapshotSchema.optional(),
});

function parseReceipts(messages: ReturnType<AnaluStore["getMessages"]>): TurnMutationReceipt[] {
  const all: TurnMutationReceipt[] = [];
  for (const m of messages) {
    if (m.role !== "assistant" || !m.receiptsJson) continue;
    try {
      const parsed = JSON.parse(m.receiptsJson) as TurnMutationReceipt[];
      if (Array.isArray(parsed)) all.push(...parsed);
    } catch {
      // Ignore malformed historical receipt
    }
  }
  return all;
}

function hydrateIfProvided(store: AnaluStore, id: string, sync?: z.infer<typeof SyncSnapshotSchema>): void {
  if (!sync) return;
  store.syncConversationSnapshot({ id, ...sync });
}

function computeAwaitingHumanReply(
  conv: { status: string; handoffAtMs: number | null },
  messages: ReturnType<AnaluStore["getMessages"]>,
): boolean {
  if (conv.status !== "handoff_human") return false;
  let lastStaffIdx = -1;
  let lastStaffTs = -1;
  let lastUserIdx = -1;
  let lastHandoffSystemIdx = -1;
  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i]!;
    if (m.role === "staff") {
      lastStaffIdx = i;
      lastStaffTs = m.createdAtMs;
    } else if (m.role === "user") {
      lastUserIdx = i;
    } else if (m.role === "system" && /transferida|encaminhado|pausada/i.test(m.content)) {
      lastHandoffSystemIdx = i;
    }
  }
  if (lastStaffIdx === -1) return true;
  if (lastUserIdx > lastStaffIdx || lastHandoffSystemIdx > lastStaffIdx) return true;
  return conv.handoffAtMs !== null && lastStaffTs < conv.handoffAtMs;
}

function pickPreviewMessage(messages: ReturnType<AnaluStore["getMessages"]>) {
  const conversational = messages.filter((m) => m.role !== "tool" && m.role !== "system");
  const last = conversational.slice(-1)[0] ?? messages.filter((m) => m.role !== "tool").slice(-1)[0] ?? null;
  return last ? { role: last.role, content: last.content, createdAtMs: last.createdAtMs } : null;
}

function enrichConversation(store: AnaluStore, convId: string) {
  const conv = store.getConversation(convId)!;
  const pat = store.getPatients(conv.clinicId).find((p) => p.id === conv.patientId);
  const messages = store.getMessages(convId);
  return {
    conversation: {
      ...conv,
      patientName: pat?.name ?? conv.patientId,
      patientPhone: pat?.phone ?? "",
      awaitingHumanReply: computeAwaitingHumanReply(conv, messages),
      lastMessage: pickPreviewMessage(messages),
    },
    messages,
  };
}

export function createConversationRoutes(store: AnaluStore, nowFn: () => number) {
  const router = new Hono();

  const listConvs = (c: Context) => {
    const clinicFilter = c.req.query("clinicId") || undefined;
    const convs = store.listConversations(clinicFilter);
    const patients = store.getPatients(clinicFilter);
    const patMap = new Map(patients.map((p) => [p.id, p]));
    const enriched = convs.map((cv) => {
      const pat = patMap.get(cv.patientId);
      const msgs = store.getMessages(cv.id);
      return {
        ...cv,
        patientName: pat?.name ?? cv.patientId,
        patientPhone: pat?.phone ?? "",
        awaitingHumanReply: computeAwaitingHumanReply(cv, msgs),
        lastMessage: pickPreviewMessage(msgs),
      };
    });
    return c.json({ conversations: enriched });
  };

  const createConv = async (c: Context) => {
    const raw = await c.req.json().catch(() => ({}));
    const body = CreateConversationSchema.parse(raw);
    const conv = store.createConversation(body);
    return c.json({ ...enrichConversation(store, conv.id), id: conv.id }, 201);
  };

  const getConv = (c: Context) => {
    const id = c.req.param("id") ?? "";
    if (!store.getConversation(id)) {
      throw new DomainError("CONVERSATION_NOT_FOUND", "Conversa não encontrada.", 404);
    }
    const { conversation, messages } = enrichConversation(store, id);
    return c.json({ conversation, messages, receipts: parseReceipts(messages) });
  };

  const postMessage = async (c: Context) => {
    const id = c.req.param("id") ?? "";
    const envelope = c.req.query("envelope") === "1";
    const body = PostMessageSchema.parse(await c.req.json());
    const text = (body.content ?? body.text ?? "").trim();
    if (!text) return c.json({ error: "EMPTY_MESSAGE", message: "Mensagem vazia." }, 400);

    hydrateIfProvided(store, id, body.sync);
    if (!store.getConversation(id)) {
      throw new DomainError("CONVERSATION_NOT_FOUND", "Conversa não encontrada.", 404);
    }

    if (body.webhookId && !store.claimWebhookId(body.webhookId)) {
      return c.body(null, 204);
    }

    const existingMsgs = store.getMessages(id);
    const lastTs = existingMsgs.reduce((max, m) => Math.max(max, m.createdAtMs), 0);
    const turnNowMs = Math.max(nowFn(), lastTs + 1);
    const result = await runAgentTurn({ store, conversationId: id, userText: text, nowMs: turnNowMs });

    if (result.silenced || result.httpStatus === 204) {
      if (!envelope) return c.body(null, 204);
      const { conversation, messages } = enrichConversation(store, id);
      return c.json({
        conversationId: id,
        conversationStatus: conversation.status,
        silenced: true,
        reply: null,
        toolsCalled: [],
        receipts: [],
        conversation,
        messages,
      });
    }

    const { conversation, messages } = enrichConversation(store, id);
    return c.json({
      conversationId: id,
      conversationStatus: conversation.status,
      silenced: false,
      reply: result.reply,
      toolsCalled: result.toolsCalled,
      receipts: result.receipts,
      stepsUsed: result.stepsUsed,
      blockedHallucination: result.blockedHallucination,
      modelName: result.modelName,
      llmFallbackError: result.llmFallbackError ?? null,
      contextStats: result.contextStats,
      conversation,
      messages,
    });
  };

  const postStaffMessage = async (c: Context) => {
    const id = c.req.param("id") ?? "";
    const body = PostMessageSchema.parse(await c.req.json());
    hydrateIfProvided(store, id, body.sync);
    const conv = store.getConversation(id);
    if (!conv) throw new DomainError("CONVERSATION_NOT_FOUND", "Conversa não encontrada.", 404);
    if (conv.status !== "handoff_human") {
      throw new DomainError("CONVERSATION_NOT_CLAIMED", "Pause a IA e assuma a conversa antes de responder pela recepção.", 409);
    }
    const text = (body.content ?? body.text ?? "").trim();
    if (!text) return c.json({ error: "EMPTY_MESSAGE", message: "Mensagem vazia." }, 400);
    const existingMsgs = store.getMessages(id);
    const lastTs = existingMsgs.reduce((max, m) => Math.max(max, m.createdAtMs), 0);
    const message = store.addMessage({ conversationId: id, role: "staff", content: text, createdAtMs: Math.max(nowFn(), lastTs + 1) });
    return c.json({ message, ...enrichConversation(store, id) }, 201);
  };

  const handoffConv = async (c: Context) => {
    const id = c.req.param("id") ?? "";
    const raw = await c.req.json().catch(() => ({}));
    const body = HandoffSchema.parse(raw);
    hydrateIfProvided(store, id, body.sync);
    store.setConversationStatus(id, "handoff_human", body.reason);
    store.addMessage({ conversationId: id, role: "system", content: "IA pausada. Atendimento manual pela recepção.", createdAtMs: nowFn() });
    return c.json(enrichConversation(store, id));
  };

  const returnToAi = async (c: Context) => {
    const id = c.req.param("id") ?? "";
    const raw = await c.req.json().catch(() => ({}));
    const body = z.object({ sync: SyncSnapshotSchema.optional() }).parse(raw);
    hydrateIfProvided(store, id, body.sync);
    store.setConversationStatus(id, "active", null);
    store.addMessage({ conversationId: id, role: "system", content: "IA ativada para responder automaticamente.", createdAtMs: nowFn() });
    return c.json(enrichConversation(store, id));
  };

  const getOutcome = (c: Context) => {
    const id = c.req.param("id") ?? "";
    const conv = store.getConversation(id);
    if (!conv) throw new DomainError("CONVERSATION_NOT_FOUND", "Conversa não encontrada.", 404);
    const messages = store.getMessages(id);
    return c.json({
      conversationId: id,
      status: conv.status,
      handoffReason: conv.handoffReason,
      silencedForAi: conv.status === "handoff_human",
      toolsCalled: messages.filter((m) => m.role === "tool").map((m) => m.toolName),
      receipts: parseReceipts(messages),
      appointments: store.getAppointments({ clinicId: conv.clinicId, patientId: conv.patientId }),
    });
  };

  for (const prefix of ["/api/conversations", "/conversations"]) {
    router.get(prefix, listConvs);
    router.post(prefix, createConv);
    router.get(`${prefix}/:id`, getConv);
    router.post(`${prefix}/:id/messages`, postMessage);
    router.post(`${prefix}/:id/staff-messages`, postStaffMessage);
    router.post(`${prefix}/:id/handoff`, handoffConv);
    router.post(`${prefix}/:id/return-to-ai`, returnToAi);
    router.get(`${prefix}/:id/outcome`, getOutcome);
  }

  return router;
}
