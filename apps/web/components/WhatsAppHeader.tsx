"use client";

import { RotateCcw, Smartphone, UserCheck } from "lucide-react";

interface WhatsAppHeaderProps {
  status: "active" | "handoff_human";
  patientName: string;
  patientPhone?: string;
  simulatingPatient: boolean;
  onToggleSimulatePatient: () => void;
  onClaimConversation: () => void;
  onReturnToAi: () => void;
}

export function WhatsAppHeader({
  status,
  patientName,
  patientPhone,
  simulatingPatient,
  onToggleSimulatePatient,
  onClaimConversation,
  onReturnToAi,
}: WhatsAppHeaderProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DDD7CB] bg-[#F6F4EE]/70 px-4 py-3">
      <div className="min-w-0">
        <h3 className="font-serif text-xl leading-none text-[#16211B]">{patientName}</h3>
        <p className="mt-1 truncate text-xs text-[#5B655E]">
          {patientPhone ? `${patientPhone} · ` : ""}
          {status === "handoff_human" ? "Com a recepção" : "Respondida pela assistente"}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-pressed={simulatingPatient}
          onClick={onToggleSimulatePatient}
          className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors ${
            simulatingPatient
              ? "border-[#1D6B52] bg-[#1D6B52]/10 text-[#175742]"
              : "border-[#DDD7CB] bg-white text-[#16211B] hover:bg-[#EAE5DA]/60"
          }`}
        >
          <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Enviar mensagem como paciente</span>
        </button>

        {status === "handoff_human" ? (
          <button
            type="button"
            onClick={onReturnToAi}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#9A4D1C]/40 bg-white px-2.5 text-xs font-semibold text-[#844118] hover:bg-[#9A4D1C]/10"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Devolver para assistente</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onClaimConversation}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#16211B] px-3 text-xs font-semibold text-[#F6F4EE] hover:bg-[#24342B]"
          >
            <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Assumir conversa</span>
          </button>
        )}
      </div>
    </div>
  );
}
