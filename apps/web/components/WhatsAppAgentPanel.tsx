"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { addDaysToYmd, formatShortDatePtBr, getZonedParts, type TurnMutationReceipt } from "@analu/core/browser";
import { ContextDiffView } from "./ContextDiffView";
import { WhatsAppComposer } from "./WhatsAppComposer";
import { WhatsAppHeader } from "./WhatsAppHeader";
import { WhatsAppMessageList } from "./WhatsAppMessageList";
import type { ChatBubble } from "@/lib/ui-types";

interface WhatsAppAgentPanelProps {
  clinicId: string;
  clinicTimeZone: string;
  open: boolean;
  onClose: () => void;
  onMutation: () => Promise<void>;
  onReceiptClick: (receipt: TurnMutationReceipt) => void;
}

export function WhatsAppAgentPanel({
  clinicId,
  clinicTimeZone,
  open,
  onClose,
  onMutation,
  onReceiptClick,
}: WhatsAppAgentPanelProps) {
  const [tab, setTab] = useState<"chat" | "context">("chat");
  const [convId, setConvId] = useState<string | null>(null);
  const [status, setStatus] = useState<"active" | "handoff_human">("active");
  const [messages, setMessages] = useState<ChatBubble[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);

  const ensureConversation = useCallback(async () => {
    const res = await fetch("/api/conversations", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ clinicId, patientId: "pat-01", channel: "whatsapp-web" }),
    });
    const data = (await res.json()) as { id: string };
    setConvId(data.id);
    setStatus("active");
    setMessages([
      {
        id: "welcome",
        role: "assistant",
        content:
          "Atendimento WhatsApp conectado ao banco SQLite real. Voce pode listar horarios, marcar consulta, cancelar ou pedir atendimento humano.",
        createdAtMs: Date.now(),
      },
    ]);
    return data.id;
  }, [clinicId]);

  useEffect(() => {
    if (open && !convId) {
      void ensureConversation();
    }
  }, [open, convId, ensureConversation]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

  if (!open) return null;

  const todayYmd = getZonedParts(Date.now(), clinicTimeZone).ymd;
  let sampleYmd = addDaysToYmd(todayYmd, 7);
  for (let i = 7; i <= 14; i += 1) {
    const candidate = addDaysToYmd(todayYmd, i);
    const [y, m, d] = candidate.split("-").map(Number);
    const dow = new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay();
    if (dow >= 1 && dow <= 5) { sampleYmd = candidate; break; }
  }
  const sampleDateLabel = formatShortDatePtBr(sampleYmd);

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || sending) return;
    setInput("");
    const activeId = convId ?? (await ensureConversation());
    setMessages((cur) => [...cur, { id: `u-${Date.now()}`, role: "user", content: text, createdAtMs: Date.now() }]);
    setSending(true);

    const res = await fetch(`/api/conversations/${activeId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: text }),
    });
    setSending(false);

    if (res.status === 204) {
      setStatus("handoff_human");
      setMessages((cur) => [
        ...cur,
        {
          id: `s-${Date.now()}`,
          role: "system",
          content: "HTTP 204 · silenciado para IA (mensagem salva para a recepcao humana).",
          httpStatus: 204,
          createdAtMs: Date.now(),
        },
      ]);
      return;
    }

    const data = (await res.json()) as {
      reply: string;
      conversationStatus: "active" | "handoff_human";
      toolsCalled: string[];
      receipts: TurnMutationReceipt[];
    };
    setStatus(data.conversationStatus);
    setMessages((cur) => [
      ...cur,
      {
        id: `a-${Date.now()}`,
        role: "assistant",
        content: data.reply,
        toolsCalled: data.toolsCalled,
        receipts: data.receipts,
        httpStatus: res.status,
        createdAtMs: Date.now(),
      },
    ]);

    if (data.receipts.some((r) => r.ok && r.action !== "QUERY" && r.action !== "HANDOFF")) {
      await onMutation();
    }
  };

  const handleReturnToAi = async () => {
    if (!convId) return;
    await fetch(`/api/conversations/${convId}/return-to-ai`, { method: "POST" });
    setStatus("active");
    setMessages((cur) => [
      ...cur,
      { id: `ret-${Date.now()}`, role: "system", content: "Conversa devolvida para a IA.", createdAtMs: Date.now() },
    ]);
  };

  return (
    <aside
      aria-label="Painel do agente WhatsApp"
      className="flex h-[calc(100vh-88px)] min-h-[520px] flex-col overflow-hidden rounded-xl border border-[#DDD7CB] bg-white lg:sticky lg:top-4"
    >
      <WhatsAppHeader
        status={status}
        tab={tab}
        onTabChange={setTab}
        onClose={onClose}
        onReturnToAi={() => void handleReturnToAi()}
      />

      {tab === "context" ? (
        <ContextDiffView clinicId={clinicId} conversationId={convId} />
      ) : (
        <>

          <WhatsAppMessageList listRef={listRef} messages={messages} onReceiptClick={onReceiptClick} />

          <WhatsAppComposer
            input={input}
            sending={sending}
            sampleDateLabel={sampleDateLabel}
            onInputChange={setInput}
            onSend={(t) => void sendMessage(t)}
          />
        </>
      )}
    </aside>
  );
}
