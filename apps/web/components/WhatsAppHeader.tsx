"use client";

import { RotateCcw, ShieldAlert, X } from "lucide-react";

interface WhatsAppHeaderProps {
  status: "active" | "handoff_human";
  tab: "chat" | "context";
  patientName: string;
  onTabChange: (tab: "chat" | "context") => void;
  onClose: () => void;
  onReturnToAi: () => void;
}

export function WhatsAppHeader({
  status,
  tab,
  patientName,
  onTabChange,
  onClose,
  onReturnToAi,
}: WhatsAppHeaderProps) {
  return (
    <>
      <div className="flex items-center justify-between border-b border-[#DDD7CB] bg-[#F6F4EE]/70 px-3.5 py-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-serif text-xl leading-none text-[#16211B]">WhatsApp IA</span>
            <span className="rounded bg-[#EAE5DA] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[#5B655E]">
              {status === "handoff_human" ? "Humano" : "Ativo"}
            </span>
          </div>
          <p className="mt-0.5 truncate text-[10px] text-[#5B655E]">Paciente: {patientName}</p>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onTabChange("chat")}
            aria-pressed={tab === "chat"}
            className={`rounded px-2 py-1 text-[11px] font-semibold ${tab === "chat" ? "bg-[#16211B] text-white" : "text-[#5B655E] hover:bg-[#EAE5DA]"}`}
          >
            Chat
          </button>
          <button
            type="button"
            onClick={() => onTabChange("context")}
            aria-pressed={tab === "context"}
            className={`rounded px-2 py-1 text-[11px] font-semibold ${tab === "context" ? "bg-[#16211B] text-white" : "text-[#5B655E] hover:bg-[#EAE5DA]"}`}
          >
            Contexto
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar painel WhatsApp"
            className="ml-1 rounded p-1 text-[#5B655E] hover:bg-[#EAE5DA]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {tab === "chat" && status === "handoff_human" ? (
        <div className="flex items-center justify-between gap-2 border-b border-[#9A4D1C]/30 bg-[#FCF7F2] px-3 py-2 text-xs text-[#844118]">
          <div className="flex items-center gap-1.5 font-mono text-[11px]">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>HTTP 204 · silenciado para IA</span>
          </div>
          <button
            type="button"
            onClick={onReturnToAi}
            className="inline-flex items-center gap-1 rounded border border-[#9A4D1C]/40 bg-white px-2 py-1 text-[11px] font-semibold text-[#844118] hover:bg-[#9A4D1C]/10"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            <span>Devolver para IA</span>
          </button>
        </div>
      ) : null}
    </>
  );
}
