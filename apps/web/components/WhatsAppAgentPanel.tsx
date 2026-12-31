"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { addDaysToYmd, formatShortDatePtBr, getDayOfWeekFromYmd, getZonedParts, type TurnMutationReceipt } from "@analu/core/browser";
import { ContextDiffView } from "./ContextDiffView";
import { WhatsAppComposer } from "./WhatsAppComposer";
import { WhatsAppHeader } from "./WhatsAppHeader";
import { WhatsAppMessageList } from "./WhatsAppMessageList";
import type { ChatBubble } from "@/lib/ui-types";

interface WhatsAppAgentPanelProps {
  clinicId: string;
  clinicTimeZone: string;
  patientId: string;
  patientName: string;
  defaultProName: string;
  open: boolean;
  onClose: () => void;
  onMutation: () => Promise<void>;
  onReceiptClick: (receipt: TurnMutationReceipt) => void;
}

const WELCOME: ChatBubble = {
  id: "welcome",
  role: "assistant",
  content: "Atendimento WhatsApp conectado ao banco SQLite real. Você pode listar horários, marcar consulta, remarcar, cancelar ou pedir atendimento humano.",
  createdAtMs: 0,
};

export function WhatsAppAgentPanel({
  clinicId, clinicTimeZone, patientId, patientName, defaultProName, open, onClose, onMutation, onReceiptClick,
}: WhatsAppAgentPanelProps) {
  const [tab, setTab] = useState<"chat" | "context">("chat");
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
      ensureConversation().catch(() => setErrorMsg("Falha ao conectar com o agente WhatsApp."));
    }
  }, [open, convId, ensureConversation]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

  if (!open) return null;

  const todayYmd = getZonedParts(Date.now(), clinicTimeZone).ymd;
  let sampleYmd = addDaysToYmd(todayYmd, 9);
  for (let i = 9; i <= 18; i += 1) {
    const candidate = addDaysToYmd(todayYmd, i);
    const dow = getDayOfWeekFromYmd(candidate);
    if (dow >= 1 && dow <= 5) { sampleYmd = candidate; break; }
  }
  const sampleDateLabel = formatShortDatePtBr(sampleYmd);

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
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
        setMessages((cur) => [...cur, { id: `s-${Date.now()}`, role: "system", content: "HTTP 204 · silenciado para IA (mensagem salva para a recepção humana).", httpStatus: 204, createdAtMs: Date.now() }]);
        return;
      }
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        setErrorMsg(err.message ?? "Erro ao processar mensagem.");
        return;
      }
      const data = (await res.json()) as { reply: string; conversationStatus: "active" | "handoff_human"; toolsCalled: string[]; receipts: TurnMutationReceipt[] };
      setStatus(data.conversationStatus);
      setMessages((cur) => [...cur, { id: `a-${Date.now()}`, role: "assistant", content: data.reply, toolsCalled: data.toolsCalled, receipts: data.receipts, httpStatus: res.status, createdAtMs: Date.now() }]);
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
      setMessages((cur) => [...cur, { id: `ret-${Date.now()}`, role: "system", content: "Conversa devolvida para a IA.", createdAtMs: Date.now() }]);
    } catch {
      setErrorMsg("Não foi possível devolver a conversa para a IA.");
    }
  };

  return (
    <aside
      aria-label="Painel do agente WhatsApp"
      className="flex min-h-[440px] flex-col overflow-hidden rounded-xl border border-[#DDD7CB] bg-white lg:sticky lg:top-4 lg:h-[calc(100vh-88px)] lg:min-h-[520px]"
    >
      <WhatsAppHeader status={status} tab={tab} patientName={patientName} onTabChange={setTab} onClose={onClose} onReturnToAi={() => void handleReturnToAi()} />
      {errorMsg ? (
        <div role="alert" className="border-b border-[#8E3B33]/30 bg-[#FDF5F4] px-3 py-1.5 text-[11px] text-[#7A312A]">
          {errorMsg}
        </div>
      ) : null}
      {tab === "context" ? (
        <ContextDiffView clinicId={clinicId} conversationId={convId} />
      ) : (
        <>
          <WhatsAppMessageList
            listRef={listRef}
            messages={messages}
            sampleDateLabel={sampleDateLabel}
            onReceiptClick={onReceiptClick}
            onQuickSend={(t) => void sendMessage(t)}
          />
          <WhatsAppComposer
            input={input}
            sending={sending}
            sampleDateLabel={sampleDateLabel}
            defaultProName={defaultProName}
            onInputChange={setInput}
            onSend={(t) => void sendMessage(t)}
          />
        </>
      )}
    </aside>
  );
}
