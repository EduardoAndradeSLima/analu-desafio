import crypto from "node:crypto";
import type { SqliteDatabase } from "../sqlite-driver.js";
import type {
  Conversation,
  ConversationMessage,
  ConversationStatus,
  MessageRole,
} from "../types.js";
import { DomainError } from "./appointments.repo.js";
import { mapConversation, mapMessage } from "./mappers.js";

export interface ConversationsRepoDeps {
  db: SqliteDatabase;
  now: () => number;
}

export class ConversationsRepo {
  constructor(private readonly deps: ConversationsRepoDeps) {}

  create(input: {
    id?: string;
    clinicId?: string;
    patientId: string;
    channel?: string;
  }): Conversation {
    const id = input.id ?? `conv-${crypto.randomUUID().slice(0, 8)}`;
    const clinicId = input.clinicId ?? "clinic-sp";
    const nowMs = this.deps.now();
    this.deps.db
      .prepare(
        `INSERT INTO conversations (id, clinic_id, patient_id, channel, status, handoff_reason, handoff_at_ms, created_at_ms, updated_at_ms)
         VALUES (?, ?, ?, ?, 'active', NULL, NULL, ?, ?)`,
      )
      .run(id, clinicId, input.patientId, input.channel ?? "whatsapp", nowMs, nowMs);
    return this.get(id)!;
  }

  get(id: string): Conversation | null {
    const row = this.deps.db.prepare("SELECT * FROM conversations WHERE id = ?").get(id);
    return row ? mapConversation(row) : null;
  }

  list(clinicId?: string): Conversation[] {
    const rows = clinicId
      ? this.deps.db.prepare("SELECT * FROM conversations WHERE clinic_id = ? ORDER BY updated_at_ms DESC").all(clinicId)
      : this.deps.db.prepare("SELECT * FROM conversations ORDER BY updated_at_ms DESC").all();
    return rows.map(mapConversation);
  }

  setStatus(
    id: string,
    status: ConversationStatus,
    handoffReason: string | null = null,
  ): Conversation {
    const conv = this.get(id);
    if (!conv) throw new DomainError("CONVERSATION_NOT_FOUND", `Conversa não encontrada: ${id}`, 404);
    const nowMs = this.deps.now();
    const handoffAt = status === "handoff_human" ? nowMs : null;
    this.deps.db
      .prepare(
        `UPDATE conversations
         SET status = ?, handoff_reason = ?, handoff_at_ms = ?, updated_at_ms = ?
         WHERE id = ?`,
      )
      .run(status, handoffReason, handoffAt, nowMs, id);
    return this.get(id)!;
  }

  addMessage(input: {
    conversationId: string;
    role: MessageRole;
    content: string;
    toolName?: string | null;
    toolPayload?: unknown;
    receipts?: unknown;
    createdAtMs?: number;
  }): ConversationMessage {
    const id = `msg-${crypto.randomUUID().slice(0, 8)}`;
    const ts = input.createdAtMs ?? this.deps.now();
    this.deps.db
      .prepare(
        `INSERT INTO messages (id, conversation_id, role, content, tool_name, tool_payload_json, receipts_json, created_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.conversationId,
        input.role,
        input.content,
        input.toolName ?? null,
        input.toolPayload !== undefined ? JSON.stringify(input.toolPayload) : null,
        input.receipts !== undefined ? JSON.stringify(input.receipts) : null,
        ts,
      );
    this.deps.db
      .prepare("UPDATE conversations SET updated_at_ms = ? WHERE id = ?")
      .run(ts, input.conversationId);
    const row = this.deps.db.prepare("SELECT * FROM messages WHERE id = ?").get(id)!;
    return mapMessage(row);
  }

  getMessages(conversationId: string): ConversationMessage[] {
    return this.deps.db
      .prepare("SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at_ms ASC, rowid ASC")
      .all(conversationId)
      .map(mapMessage);
  }

  claimWebhookId(webhookId: string): boolean {
    try {
      this.deps.db
        .prepare("INSERT INTO processed_webhook_ids (webhook_id, created_at_ms) VALUES (?, ?)")
        .run(webhookId, this.deps.now());
      return true;
    } catch {
      return false;
    }
  }
}
