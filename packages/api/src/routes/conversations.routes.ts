import { DomainError, type AnaluStore, type TurnMutationReceipt } from "@analu/core";
import { Hono, type Context } from "hono";
import { z } from "zod";
import { runAgentTurn } from "../agent/loop.js";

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
  reason: z.string().min(2).max(240).default("Transferência manual pela recepção"),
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
      const last = msgs.filter((m) => m.role !== "tool").slice(-1)[0] ?? null;
      return {
        ...cv,
        patientName: pat?.name ?? cv.patientId,
        patientPhone: pat?.phone ?? "",
        lastMessage: last ? { role: last.role, content: last.content, createdAtMs: last.createdAtMs } : null,
      };
    });
    return c.json({ conversations: enriched });
  };

  const createConv = async (c: Context) => {
    const raw = await c.req.json().catch(() => ({}));
    const body = CreateConversationSchema.parse(raw);
    const conv = store.createConversation(body);
    return c.json({ conversation: conv, id: conv.id }, 201);
  };

  const getConv = (c: Context) => {
    const id = c.req.param("id") ?? "";
    const conv = store.getConversation(id);
    if (!conv) throw new DomainError("CONVERSATION_NOT_FOUND", "Conversa não encontrada.", 404);
    const messages = store.getMessages(id);
    return c.json({ conversation: conv, messages, receipts: parseReceipts(messages) });
  };

  const postMessage = async (c: Context) => {
    const id = c.req.param("id") ?? "";
    const body = PostMessageSchema.parse(await c.req.json());
    const text = (body.content ?? body.text ?? "").trim();
    if (!text) return c.json({ error: "EMPTY_MESSAGE", message: "Mensagem vazia." }, 400);

    // Check conversation existence BEFORE claiming webhookId for idempotency
    if (!store.getConversation(id)) {
      throw new DomainError("CONVERSATION_NOT_FOUND", "Conversa não encontrada.", 404);
    }

    if (body.webhookId && !store.claimWebhookId(body.webhookId)) {
      return c.body(null, 204);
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
      modelName: result.modelName,
      contextStats: result.contextStats,
    });
  };

  const postStaffMessage = async (c: Context) => {
    const id = c.req.param("id") ?? "";
    const conv = store.getConversation(id);
    if (!conv) throw new DomainError("CONVERSATION_NOT_FOUND", "Conversa não encontrada.", 404);
    if (conv.status !== "handoff_human") {
      throw new DomainError(
        "CONVERSATION_NOT_CLAIMED",
        "Assuma a conversa antes de responder pela recepção.",
        409,
      );
    }
    const body = PostMessageSchema.parse(await c.req.json());
    const text = (body.content ?? body.text ?? "").trim();
    if (!text) return c.json({ error: "EMPTY_MESSAGE", message: "Mensagem vazia." }, 400);
    const message = store.addMessage({
      conversationId: id,
      role: "staff",
      content: text,
      createdAtMs: nowFn(),
    });
    return c.json({ message, conversation: store.getConversation(id)! }, 201);
  };

  const handoffConv = async (c: Context) => {
    const id = c.req.param("id") ?? "";
    const raw = await c.req.json().catch(() => ({}));
    const body = HandoffSchema.parse(raw);
    const conv = store.setConversationStatus(id, "handoff_human", body.reason);
    store.addMessage({
      conversationId: id,
      role: "system",
      content: "Atendimento assumido pela recepção.",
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
      content: "Atendimento devolvido para a assistente.",
      createdAtMs: nowFn(),
    });
    return c.json({ conversation: conv });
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
