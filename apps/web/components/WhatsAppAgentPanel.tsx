"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Patient, TurnMutationReceipt } from "@analu/core/browser";
import { WhatsAppComposer } from "./WhatsAppComposer";
import { WhatsAppHeader } from "./WhatsAppHeader";
import { WhatsAppMessageList } from "./WhatsAppMessageList";
import type { ChatBubble } from "@/lib/ui-types";

interface WhatsAppAgentPanelProps {
  clinicId: string;
  patients: Patient[];
  onMutation: () => Promise<void>;
  onReceiptClick: (receipt: TurnMutationReceipt) => void;
}

const WELCOME: ChatBubble = {
  id: "welcome",
  role: "assistant",
  content: "Olá! Sou a assistente da Clínica Analu. Posso consultar horários, marcar, remarcar ou cancelar sua consulta.",
  createdAtMs: 0,
};

interface PatientChatState {
  convId: string | null;
  status: "active" | "handoff_human";
  messages: ChatBubble[];
}

function emptyChat(): PatientChatState {
  return { convId: null, status: "active", messages: [{ ...WELCOME, createdAtMs: Date.now() }] };
}

export function WhatsAppAgentPanel({
  clinicId, patients, onMutation, onReceiptClick,
}: WhatsAppAgentPanelProps) {
  const [selectedPatientId, setSelectedPatientId] = useState<string>(patients[0]?.id ?? "");
  const [threads, setThreads] = useState<Record<string, PatientChatState>>({});
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setSelectedPatientId(patients[0]?.id ?? "");
    setErrorMsg(null);
  }, [clinicId, patients]);

  const activePatient = patients.find((p) => p.id === selectedPatientId) ?? patients[0];
  const activePatientId = activePatient?.id ?? "pat-01";
  const thread = threads[activePatientId] ?? emptyChat();

  const patchThread = useCallback(
    (pid: string, updater: (prev: PatientChatState) => PatientChatState) => {
      setThreads((cur) => ({ ...cur, [pid]: updater(cur[pid] ?? emptyChat()) }));
    },
    [],
  );

  const ensureConversation = useCallback(async (pid: string) => {
    const res = await fetch("/api/conversations", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ clinicId, patientId: pid, channel: "whatsapp-web" }),
    });
    if (!res.ok) throw new Error("Não foi possível iniciar a conversa.");
    const data = (await res.json()) as { id: string };
    patchThread(pid, (prev) => ({ ...prev, convId: data.id, status: "active" }));
    return data.id;
  }, [clinicId, patchThread]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [thread.messages]);

  const sendMessage = async () => {
    const text = input.trim();
    if (!text || sending) return;
    const pid = activePatientId;
    setInput(""); setErrorMsg(null); setSending(true);
    try {
      const cid = thread.convId ?? (await ensureConversation(pid));
      patchThread(pid, (prev) => ({ ...prev, messages: [...prev.messages, { id: `u-${Date.now()}`, role: "user", content: text, createdAtMs: Date.now() }] }));
      const res = await fetch(`/api/conversations/${cid}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content: text }),
      });
      if (res.status === 204) {
        patchThread(pid, (prev) => ({
          ...prev, status: "handoff_human",
          messages: [...prev.messages, { id: `s-${Date.now()}`, role: "system", content: "Mensagem encaminhada para a recepção.", httpStatus: 204, createdAtMs: Date.now() }],
        }));
        return;
      }
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        setErrorMsg(err.message ?? "Erro ao processar mensagem.");
        return;
      }
      const data = (await res.json()) as { reply: string; conversationStatus: "active" | "handoff_human"; receipts: TurnMutationReceipt[] };
      patchThread(pid, (prev) => ({
        ...prev, status: data.conversationStatus,
        messages: [...prev.messages, { id: `a-${Date.now()}`, role: "assistant", content: data.reply, receipts: data.receipts, httpStatus: res.status, createdAtMs: Date.now() }],
      }));
      if (data.receipts.some((r) => r.ok && r.action !== "QUERY" && r.action !== "HANDOFF")) await onMutation();
    } catch {
      setErrorMsg("Falha de conexão com o servidor.");
    } finally {
      setSending(false);
    }
  };

  const handleReturnToAi = async () => {
    if (!thread.convId) return;
    try {
      const res = await fetch(`/api/conversations/${thread.convId}/return-to-ai`, { method: "POST" });
      if (!res.ok) throw new Error();
      patchThread(activePatientId, (prev) => ({
        ...prev, status: "active",
        messages: [...prev.messages, { id: `ret-${Date.now()}`, role: "system", content: "Atendimento automático retomado.", createdAtMs: Date.now() }],
      }));
    } catch {
      setErrorMsg("Não foi possível retomar o atendimento automático.");
    }
  };

  return (
    <section
      aria-label="Conversa no WhatsApp"
      className="grid min-h-[540px] grid-cols-1 overflow-hidden rounded-xl border border-[#DDD7CB] bg-white md:grid-cols-[240px_minmax(0,1fr)] lg:h-[calc(100vh-48px)]"
    >
      <div className="border-b border-[#DDD7CB] bg-[#F6F4EE]/55 md:overflow-y-auto md:border-b-0 md:border-r">
        <div className="border-b border-[#EAE5DA] px-4 py-3">
          <h2 className="font-serif text-xl leading-none text-[#16211B]">WhatsApp</h2>
          <p className="mt-1 text-xs text-[#5B655E]">Pacientes da unidade</p>
        </div>
        <div className="flex gap-1 overflow-x-auto p-2 md:flex-col md:overflow-visible">
          {patients.map((p) => {
            const isSelected = p.id === activePatientId;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setSelectedPatientId(p.id)}
                className={`shrink-0 rounded-md px-3 py-2 text-left transition-colors md:w-full ${
                  isSelected ? "bg-[#1D6B52] text-white" : "text-[#16211B] hover:bg-[#EAE5DA]/70"
                }`}
              >
                <div className="truncate text-xs font-semibold">{p.name}</div>
                <div className={`truncate text-[11px] tabular-nums ${isSelected ? "text-[#E3F2EC]" : "text-[#5B655E]"}`}>{p.phone}</div>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex min-h-[420px] flex-col overflow-hidden">
        <WhatsAppHeader
          status={thread.status}
          patientName={activePatient?.name ?? "Paciente"}
          patientPhone={activePatient?.phone}
          onReturnToAi={() => void handleReturnToAi()}
        />
        {errorMsg ? (
          <div role="alert" className="border-b border-[#8E3B33]/30 bg-[#FDF5F4] px-4 py-2 text-xs text-[#7A312A]">
            {errorMsg}
          </div>
        ) : null}
        <WhatsAppMessageList listRef={listRef} messages={thread.messages} onReceiptClick={onReceiptClick} />
        <WhatsAppComposer input={input} sending={sending} onInputChange={setInput} onSend={() => void sendMessage()} />
      </div>
    </section>
  );
}
