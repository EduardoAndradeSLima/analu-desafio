"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Patient, TurnMutationReceipt } from "@analu/core/browser";
import { WhatsAppComposer } from "./WhatsAppComposer";
import { WhatsAppHeader } from "./WhatsAppHeader";
import { WhatsAppInboxList, type InboxFilter } from "./WhatsAppInboxList";
import { WhatsAppMessageList } from "./WhatsAppMessageList";
import type { ChatBubble, InboxConversationDTO } from "@/lib/ui-types";

interface WhatsAppAgentPanelProps {
  clinicId: string;
  clinicTimeZone: string;
  patients: Patient[];
  onMutation: () => Promise<void>;
  onReceiptClick: (receipt: TurnMutationReceipt) => void;
}

interface ApiMessage {
  id: string;
  role: "user" | "assistant" | "staff" | "system" | "tool";
  content: string;
  receiptsJson: string | null;
  createdAtMs: number;
}

function toBubbles(rows: ApiMessage[]): ChatBubble[] {
  return rows
    .filter((m) => m.role !== "tool")
    .map((m) => {
      let receipts: TurnMutationReceipt[] | undefined;
      if (m.receiptsJson) {
        try { receipts = JSON.parse(m.receiptsJson) as TurnMutationReceipt[]; } catch { receipts = undefined; }
      }
      return { id: m.id, role: m.role as ChatBubble["role"], content: m.content, receipts, createdAtMs: m.createdAtMs };
    });
}

export function WhatsAppAgentPanel({
  clinicId, clinicTimeZone, patients, onMutation, onReceiptClick,
}: WhatsAppAgentPanelProps) {
  const [conversations, setConversations] = useState<InboxConversationDTO[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<InboxFilter>("all");
  const [messages, setMessages] = useState<ChatBubble[]>([]);
  const [simulatingPatient, setSimulatingPatient] = useState(false);
  const [staffInput, setStaffInput] = useState("");
  const [patientInput, setPatientInput] = useState("");
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const loadConversations = useCallback(async (keepId?: string | null) => {
    try {
      const res = await fetch(`/api/conversations?clinicId=${clinicId}`, { cache: "no-store" });
      if (!res.ok) throw new Error();
      const data = (await res.json()) as { conversations: InboxConversationDTO[] };
      setConversations(data.conversations);
      setSelectedId((cur) => {
        const target = keepId !== undefined ? keepId : cur;
        if (target && data.conversations.some((c) => c.id === target)) return target;
        return data.conversations[0]?.id ?? null;
      });
    } catch {
      setErrorMsg("Não foi possível carregar as conversas.");
    }
  }, [clinicId]);

  const loadMessages = useCallback(async (convId: string) => {
    try {
      const res = await fetch(`/api/conversations/${convId}`, { cache: "no-store" });
      if (!res.ok) throw new Error();
      const data = (await res.json()) as { messages: ApiMessage[] };
      setMessages(toBubbles(data.messages));
    } catch {
      setErrorMsg("Falha ao carregar o histórico da conversa.");
    }
  }, []);

  useEffect(() => {
    setErrorMsg(null); setSimulatingPatient(false);
    void loadConversations(null);
  }, [clinicId, loadConversations]);

  useEffect(() => {
    if (!selectedId) { setMessages([]); return; }
    void loadMessages(selectedId);
  }, [selectedId, loadMessages]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

  const active = conversations.find((c) => c.id === selectedId) ?? null;

  const handleStartNew = async (patientId: string) => {
    setErrorMsg(null);
    try {
      const res = await fetch("/api/conversations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ clinicId, patientId, channel: "whatsapp" }),
      });
      if (!res.ok) throw new Error();
      const data = (await res.json()) as { id: string };
      await loadConversations(data.id);
    } catch {
      setErrorMsg("Não foi possível iniciar a conversa.");
    }
  };

  const handleClaim = async () => {
    if (!active) return;
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/conversations/${active.id}/handoff`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason: "Assumida pela recepção" }),
      });
      if (!res.ok) throw new Error();
      await Promise.all([loadConversations(active.id), loadMessages(active.id)]);
    } catch {
      setErrorMsg("Não foi possível assumir a conversa.");
    }
  };

  const handleReturnToAi = async () => {
    if (!active) return;
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/conversations/${active.id}/return-to-ai`, { method: "POST" });
      if (!res.ok) throw new Error();
      await Promise.all([loadConversations(active.id), loadMessages(active.id)]);
    } catch {
      setErrorMsg("Não foi possível devolver a conversa para a assistente.");
    }
  };

  const handleSendStaff = async () => {
    const text = staffInput.trim();
    if (!active || active.status !== "handoff_human" || !text || sending) return;
    const tempId = `tmp-${Date.now()}`;
    setStaffInput(""); setErrorMsg(null); setSending(true);
    setMessages((cur) => [...cur, { id: tempId, role: "staff", content: text, pending: true, createdAtMs: Date.now() }]);
    try {
      const res = await fetch(`/api/conversations/${active.id}/staff-messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content: text }),
      });
      if (!res.ok) {
        setMessages((cur) => cur.filter((m) => m.id !== tempId));
        setErrorMsg("Não foi possível enviar a resposta.");
        return;
      }
      await Promise.all([loadConversations(active.id), loadMessages(active.id)]);
    } catch {
      setMessages((cur) => cur.filter((m) => m.id !== tempId));
      setErrorMsg("Falha de conexão ao enviar resposta.");
    } finally {
      setSending(false);
    }
  };

  const handleSendAsPatient = async () => {
    const text = patientInput.trim();
    if (!active || !text || sending) return;
    setPatientInput(""); setErrorMsg(null); setSending(true);
    try {
      const res = await fetch(`/api/conversations/${active.id}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content: text }),
      });
      if (res.status !== 204 && !res.ok) {
        setErrorMsg("Erro ao simular mensagem do paciente.");
        return;
      }
      const payload = res.status === 200 ? ((await res.json()) as { receipts?: TurnMutationReceipt[] }) : null;
      await Promise.all([loadConversations(active.id), loadMessages(active.id)]);
      if (payload?.receipts?.some((r) => r.ok && r.action !== "QUERY" && r.action !== "HANDOFF")) await onMutation();
    } catch {
      setErrorMsg("Falha de conexão ao simular mensagem.");
    } finally {
      setSending(false);
    }
  };

  return (
    <section
      aria-label="Inbox do WhatsApp"
      className="grid min-h-[540px] grid-cols-1 overflow-hidden rounded-xl border border-[#DDD7CB] bg-white md:grid-cols-[270px_minmax(0,1fr)] lg:h-[calc(100vh-48px)]"
    >
      <WhatsAppInboxList
        conversations={conversations} patients={patients} selectedId={selectedId}
        filter={filter} clinicTimeZone={clinicTimeZone}
        onFilterChange={setFilter} onSelect={setSelectedId} onStartNew={(pid) => void handleStartNew(pid)}
      />
      <div className="flex min-h-[420px] flex-col overflow-hidden">
        {active ? (
          <>
            <WhatsAppHeader
              status={active.status === "handoff_human" ? "handoff_human" : "active"}
              patientName={active.patientName} patientPhone={active.patientPhone}
              simulatingPatient={simulatingPatient}
              onToggleSimulatePatient={() => setSimulatingPatient((v) => !v)}
              onClaimConversation={() => void handleClaim()}
              onReturnToAi={() => void handleReturnToAi()}
            />
            {errorMsg ? (
              <div role="alert" className="border-b border-[#8E3B33]/30 bg-[#FDF5F4] px-4 py-2 text-xs text-[#7A312A]">
                {errorMsg}
              </div>
            ) : null}
            <WhatsAppMessageList
              listRef={listRef} messages={messages} patientName={active.patientName}
              clinicTimeZone={clinicTimeZone} onReceiptClick={onReceiptClick}
            />
            <WhatsAppComposer
              status={active.status === "handoff_human" ? "handoff_human" : "active"}
              patientName={active.patientName} simulatingPatient={simulatingPatient}
              staffInput={staffInput} patientInput={patientInput} sending={sending}
              onStaffInputChange={setStaffInput} onPatientInputChange={setPatientInput}
              onSendStaff={() => void handleSendStaff()} onSendAsPatient={() => void handleSendAsPatient()}
            />
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center p-8 text-sm text-[#5B655E]">
            Selecione uma conversa ao lado para visualizar o atendimento.
          </div>
        )}
      </div>
    </section>
  );
}
