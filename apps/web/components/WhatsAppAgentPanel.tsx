"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Patient, TurnMutationReceipt } from "@analu/core/browser";
import { WhatsAppComposer, type ComposerMode } from "./WhatsAppComposer";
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
  receiptsJson?: string | null;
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

function buildSync(conv: InboxConversationDTO, msgs: ChatBubble[]) {
  return {
    clinicId: conv.clinicId,
    patientId: conv.patientId,
    status: conv.status,
    messages: msgs
      .filter((m) => !m.pending)
      .slice(-40)
      .map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        receiptsJson: m.receipts ? JSON.stringify(m.receipts) : null,
        createdAtMs: m.createdAtMs,
      })),
  };
}

export function WhatsAppAgentPanel({
  clinicId, clinicTimeZone, patients, onMutation, onReceiptClick,
}: WhatsAppAgentPanelProps) {
  const [conversations, setConversations] = useState<InboxConversationDTO[]>([]);
  const [threads, setThreads] = useState<Record<string, ChatBubble[]>>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<InboxFilter>("all");
  const [mode, setMode] = useState<ComposerMode>("staff");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const sendingRef = useRef(false);

  const upsertConv = useCallback((updated: InboxConversationDTO) => {
    setConversations((cur) => [updated, ...cur.filter((c) => c.id !== updated.id)].sort((a, b) => b.updatedAtMs - a.updatedAtMs));
  }, []);

  const loadConversations = useCallback(async (keepId?: string | null) => {
    try {
      const res = await fetch(`/api/conversations?clinicId=${clinicId}`, { cache: "no-store" });
      if (!res.ok) throw new Error();
      const data = (await res.json()) as { conversations: InboxConversationDTO[] };
      setConversations((cur) => {
        const merged = new Map<string, InboxConversationDTO>();
        for (const c of data.conversations) merged.set(c.id, c);
        for (const c of cur) if (c.clinicId === clinicId && !merged.has(c.id)) merged.set(c.id, c);
        return [...merged.values()].sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      });
      setSelectedId((cur) => {
        const target = keepId !== undefined ? keepId : cur;
        if (target && data.conversations.some((c) => c.id === target)) return target;
        return cur ?? data.conversations.find((c) => c.status === "active")?.id ?? data.conversations[0]?.id ?? null;
      });
    } catch {
      setErrorMsg("Não foi possível carregar as conversas.");
    }
  }, [clinicId]);

  useEffect(() => {
    setErrorMsg(null); setText(""); setMode("staff");
    void loadConversations(null);
  }, [clinicId, loadConversations]);

  useEffect(() => {
    if (!selectedId || threads[selectedId]) return;
    fetch(`/api/conversations/${selectedId}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((data: { messages: ApiMessage[] }) => {
        setThreads((cur) => (cur[selectedId] ? cur : { ...cur, [selectedId]: toBubbles(data.messages) }));
      })
      .catch(() => setErrorMsg("Falha ao carregar o histórico da conversa."));
  }, [selectedId, threads]);

  const active = conversations.find((c) => c.id === selectedId) ?? null;
  const messages = selectedId ? (threads[selectedId] ?? []) : [];

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [messages.length, selectedId]);

  const handleStartNew = async (patientId: string) => {
    setErrorMsg(null);
    try {
      const res = await fetch("/api/conversations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ clinicId, patientId, channel: "whatsapp" }),
      });
      if (!res.ok) throw new Error();
      const data = (await res.json()) as { conversation: InboxConversationDTO; messages: ApiMessage[] };
      upsertConv(data.conversation);
      setThreads((cur) => ({ ...cur, [data.conversation.id]: toBubbles(data.messages) }));
      setSelectedId(data.conversation.id);
      setMode("patient");
    } catch {
      setErrorMsg("Não foi possível iniciar a conversa.");
    }
  };

  const toggleStatus = async (target: "handoff" | "return-to-ai") => {
    if (!active || sendingRef.current) return;
    sendingRef.current = true; setBusy(true); setErrorMsg(null);
    try {
      const res = await fetch(`/api/conversations/${active.id}/${target}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          reason: target === "handoff" ? "Pausada pela recepção" : undefined,
          sync: buildSync(active, messages),
        }),
      });
      if (!res.ok) throw new Error();
      const data = (await res.json()) as { conversation: InboxConversationDTO; messages: ApiMessage[] };
      upsertConv(data.conversation);
      setThreads((cur) => ({ ...cur, [active.id]: toBubbles(data.messages) }));
      if (target === "handoff") setMode("staff");
    } catch {
      setErrorMsg(target === "handoff" ? "Não foi possível pausar a IA." : "Não foi possível ativar a IA.");
    } finally {
      sendingRef.current = false; setBusy(false);
    }
  };

  const handleSend = async () => {
    const content = text.trim();
    if (!active || !content || sendingRef.current) return;
    const convId = active.id;
    const isPatient = mode === "patient";
    if (!isPatient && active.status !== "handoff_human") return;

    const tempId = `tmp-${Date.now()}`;
    const optimistic: ChatBubble = { id: tempId, role: isPatient ? "user" : "staff", content, pending: true, createdAtMs: Date.now() };
    const syncPayload = buildSync(active, messages);
    sendingRef.current = true; setBusy(true); setText(""); setErrorMsg(null);
    setThreads((cur) => ({ ...cur, [convId]: [...(cur[convId] ?? []), optimistic] }));

    try {
      const url = isPatient ? `/api/conversations/${convId}/messages?envelope=1` : `/api/conversations/${convId}/staff-messages`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content, sync: syncPayload }),
      });
      if (!res.ok) {
        setThreads((cur) => ({ ...cur, [convId]: (cur[convId] ?? []).filter((m) => m.id !== tempId) }));
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        setErrorMsg(err.message ?? "Não foi possível enviar a mensagem.");
        return;
      }
      const data = (await res.json()) as { conversation: InboxConversationDTO; messages: ApiMessage[]; receipts?: TurnMutationReceipt[] };
      upsertConv(data.conversation);
      setThreads((cur) => ({ ...cur, [convId]: toBubbles(data.messages) }));
      if (data.receipts?.some((r) => r.ok && r.action !== "QUERY" && r.action !== "HANDOFF")) await onMutation();
    } catch {
      setThreads((cur) => ({ ...cur, [convId]: (cur[convId] ?? []).filter((m) => m.id !== tempId) }));
      setErrorMsg("Falha de conexão ao enviar mensagem.");
    } finally {
      sendingRef.current = false; setBusy(false);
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
              patientName={active.patientName} patientPhone={active.patientPhone} busy={busy}
              onClaimConversation={() => void toggleStatus("handoff")}
              onReturnToAi={() => void toggleStatus("return-to-ai")}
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
              patientName={active.patientName} mode={mode} text={text} sending={busy}
              onModeChange={setMode} onTextChange={setText}
              onSend={() => void handleSend()}
              onClaimConversation={() => void toggleStatus("handoff")}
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
