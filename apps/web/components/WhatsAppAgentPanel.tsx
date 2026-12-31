"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { TurnMutationReceipt } from "@analu/core/browser";
import { WhatsAppComposer } from "./WhatsAppComposer";
import { WhatsAppHeader } from "./WhatsAppHeader";
import { WhatsAppMessageList } from "./WhatsAppMessageList";
import type { ChatBubble } from "@/lib/ui-types";

interface WhatsAppAgentPanelProps {
  clinicId: string;
  patientId: string;
  patientName: string;
  open: boolean;
  onClose: () => void;
  onMutation: () => Promise<void>;
  onReceiptClick: (receipt: TurnMutationReceipt) => void;
}

const WELCOME: ChatBubble = {
  id: "welcome",
  role: "assistant",
  content: "Olá! Sou a assistente da Clínica Analu. Posso consultar horários, marcar, remarcar ou cancelar sua consulta.",
  createdAtMs: 0,
};

export function WhatsAppAgentPanel({
  clinicId, patientId, patientName, open, onClose, onMutation, onReceiptClick,
}: WhatsAppAgentPanelProps) {
  const [convId, setConvId] = useState<string | null>(null);
  const [status, setStatus] = useState<"active" | "handoff_human">("active");
  const [messages, setMessages] = useState<ChatBubble[]>([WELCOME]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  // Reset conversation whenever active clinic changes
  useEffect(() => {
    setConvId(null);
    setStatus("active");
    setErrorMsg(null);
    setMessages([{ ...WELCOME, createdAtMs: Date.now() }]);
  }, [clinicId]);

  const ensureConversation = useCallback(async () => {
    const res = await fetch("/api/conversations", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ clinicId, patientId, channel: "whatsapp-web" }),
    });
    if (!res.ok) throw new Error("Não foi possível iniciar a conversa.");
    const data = (await res.json()) as { id: string };
    setConvId(data.id);
    setStatus("active");
    return data.id;
  }, [clinicId, patientId]);

  useEffect(() => {
    if (open && !convId) {
      ensureConversation().catch(() => setErrorMsg("Falha ao conectar com o atendimento."));
    }
  }, [open, convId, ensureConversation]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

  if (!open) return null;

  const sendMessage = async () => {
    const text = input.trim();
    if (!text || sending) return;
    setInput(""); setErrorMsg(null); setSending(true);
    try {
      const activeId = convId ?? (await ensureConversation());
      setMessages((cur) => [...cur, { id: `u-${Date.now()}`, role: "user", content: text, createdAtMs: Date.now() }]);
      const res = await fetch(`/api/conversations/${activeId}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content: text }),
      });
      if (res.status === 204) {
        setStatus("handoff_human");
        setMessages((cur) => [...cur, { id: `s-${Date.now()}`, role: "system", content: "Mensagem encaminhada para a recepção.", httpStatus: 204, createdAtMs: Date.now() }]);
        return;
      }
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        setErrorMsg(err.message ?? "Erro ao processar mensagem.");
        return;
      }
      const data = (await res.json()) as { reply: string; conversationStatus: "active" | "handoff_human"; receipts: TurnMutationReceipt[] };
      setStatus(data.conversationStatus);
      setMessages((cur) => [...cur, { id: `a-${Date.now()}`, role: "assistant", content: data.reply, receipts: data.receipts, httpStatus: res.status, createdAtMs: Date.now() }]);
      if (data.receipts.some((r) => r.ok && r.action !== "QUERY" && r.action !== "HANDOFF")) await onMutation();
    } catch {
      setErrorMsg("Falha de conexão com o servidor.");
    } finally {
      setSending(false);
    }
  };

  const handleReturnToAi = async () => {
    if (!convId) return;
    try {
      const res = await fetch(`/api/conversations/${convId}/return-to-ai`, { method: "POST" });
      if (!res.ok) throw new Error();
      setStatus("active");
      setMessages((cur) => [...cur, { id: `ret-${Date.now()}`, role: "system", content: "Atendimento automático retomado.", createdAtMs: Date.now() }]);
    } catch {
      setErrorMsg("Não foi possível retomar o atendimento automático.");
    }
  };

  return (
    <aside
      aria-label="Conversa no WhatsApp"
      className="flex min-h-[440px] flex-col overflow-hidden rounded-xl border border-[#DDD7CB] bg-white lg:sticky lg:top-4 lg:h-[calc(100vh-88px)] lg:min-h-[520px]"
    >
      <WhatsAppHeader status={status} patientName={patientName} onClose={onClose} onReturnToAi={() => void handleReturnToAi()} />
      {errorMsg ? (
        <div role="alert" className="border-b border-[#8E3B33]/30 bg-[#FDF5F4] px-3 py-1.5 text-[11px] text-[#7A312A]">
          {errorMsg}
        </div>
      ) : null}
      <WhatsAppMessageList
        listRef={listRef}
        messages={messages}
        onReceiptClick={onReceiptClick}
      />
      <WhatsAppComposer
        input={input}
        sending={sending}
        onInputChange={setInput}
        onSend={() => void sendMessage()}
      />
    </aside>
  );
}
