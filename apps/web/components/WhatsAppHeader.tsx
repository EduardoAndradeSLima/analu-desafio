"use client";

import { Bot, PauseCircle } from "lucide-react";

interface WhatsAppHeaderProps {
  status: "active" | "handoff_human";
  patientName: string;
  patientPhone?: string;
  busy?: boolean;
  onClaimConversation: () => void;
  onReturnToAi: () => void;
}

export function WhatsAppHeader({
  status,
  patientName,
  patientPhone,
  busy = false,
  onClaimConversation,
  onReturnToAi,
}: WhatsAppHeaderProps) {
  const aiActive = status === "active";

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DDD7CB] bg-[#F6F4EE]/70 px-4 py-3">
      <div className="min-w-0">
        <h3 className="font-serif text-xl leading-none text-[#16211B]">{patientName}</h3>
        <p className="mt-1 truncate text-xs text-[#5B655E]">
          {patientPhone ? `${patientPhone} · ` : ""}
          {aiActive ? "IA respondendo automaticamente" : "Atendimento manual · IA pausada"}
        </p>
      </div>

      {aiActive ? (
        <button
          type="button"
          disabled={busy}
          onClick={onClaimConversation}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#16211B] bg-[#16211B] px-3 text-xs font-semibold text-[#F6F4EE] hover:bg-[#24342B] disabled:opacity-50"
        >
          <PauseCircle className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Pausar IA e assumir</span>
        </button>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={onReturnToAi}
          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#1D6B52] px-3 text-xs font-semibold text-white hover:bg-[#175742] disabled:opacity-50"
        >
          <Bot className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Usar IA para responder</span>
        </button>
      )}
    </div>
  );
}
