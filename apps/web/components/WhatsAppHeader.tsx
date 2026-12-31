"use client";

import { RotateCcw, X } from "lucide-react";

interface WhatsAppHeaderProps {
  status: "active" | "handoff_human";
  patientName: string;
  onClose: () => void;
  onReturnToAi: () => void;
}

export function WhatsAppHeader({
  status,
  patientName,
  onClose,
  onReturnToAi,
}: WhatsAppHeaderProps) {
  return (
    <>
      <div className="flex items-center justify-between border-b border-[#DDD7CB] bg-[#F6F4EE]/70 px-3.5 py-2.5">
        <div className="min-w-0">
          <h2 className="font-serif text-xl leading-none text-[#16211B]">WhatsApp</h2>
          <p className="mt-0.5 truncate text-xs text-[#5B655E]">{patientName}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar painel WhatsApp"
          className="rounded p-1.5 text-[#5B655E] hover:bg-[#EAE5DA]"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {status === "handoff_human" ? (
        <div className="flex items-center justify-between gap-2 border-b border-[#9A4D1C]/30 bg-[#FCF7F2] px-3 py-2 text-xs text-[#844118]">
          <span>Em atendimento pela recepção</span>
          <button
            type="button"
            onClick={onReturnToAi}
            className="inline-flex shrink-0 items-center gap-1 rounded border border-[#9A4D1C]/40 bg-white px-2 py-1 text-[11px] font-semibold text-[#844118] hover:bg-[#9A4D1C]/10"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            <span>Retomar atendimento</span>
          </button>
        </div>
      ) : null}
    </>
  );
}
