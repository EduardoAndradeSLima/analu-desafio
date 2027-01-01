"use client";

import { useEffect, useRef } from "react";
import { Send } from "lucide-react";

export type ComposerMode = "staff" | "patient";

interface WhatsAppComposerProps {
  status: "active" | "handoff_human";
  patientName: string;
  mode: ComposerMode;
  text: string;
  sending: boolean;
  onModeChange: (mode: ComposerMode) => void;
  onTextChange: (val: string) => void;
  onSend: () => void;
  onClaimConversation: () => void;
}

export function WhatsAppComposer({
  status,
  patientName,
  mode,
  text,
  sending,
  onModeChange,
  onTextChange,
  onSend,
  onClaimConversation,
}: WhatsAppComposerProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const firstName = patientName.split(" ")[0] ?? patientName;
  const lockedStaff = mode === "staff" && status === "active";

  useEffect(() => {
    if (!lockedStaff) {
      inputRef.current?.focus();
    }
  }, [mode, status, lockedStaff]);

  const handleSubmit = () => {
    if (lockedStaff || !text.trim()) return;
    onSend();
  };

  return (
    <div className={`border-t border-[#DDD7CB] px-3.5 py-2.5 ${mode === "patient" ? "bg-[#F2F8F5]" : "bg-[#F6F4EE]/55"}`}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-medium text-[#5B655E]">Enviar como:</span>
          <div role="group" aria-label="Escolher remetente" className="inline-flex overflow-hidden rounded-md border border-[#DDD7CB] bg-white p-0.5">
            <button
              type="button"
              aria-pressed={mode === "staff"}
              onClick={() => onModeChange("staff")}
              className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors ${
                mode === "staff" ? "bg-[#16211B] text-[#F6F4EE]" : "text-[#5B655E] hover:text-[#16211B]"
              }`}
            >
              Recepção
            </button>
            <button
              type="button"
              aria-pressed={mode === "patient"}
              onClick={() => onModeChange("patient")}
              className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors ${
                mode === "patient" ? "bg-[#1D6B52] text-white" : "text-[#5B655E] hover:text-[#16211B]"
              }`}
            >
              Cliente (simular)
            </button>
          </div>
        </div>

        {lockedStaff ? (
          <button
            type="button"
            onClick={onClaimConversation}
            className="text-[11px] font-semibold text-[#1D6B52] underline underline-offset-2 hover:text-[#175742]"
          >
            Pausar IA para responder
          </button>
        ) : (
          <span className="text-[11px] text-[#5B655E]">
            {mode === "patient" ? `Testando como ${firstName}` : "Respondendo manualmente"}
          </span>
        )}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSubmit();
        }}
        className="flex gap-2"
      >
        <input
          ref={inputRef}
          type="text"
          value={text}
          disabled={lockedStaff}
          onChange={(e) => onTextChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              handleSubmit();
            }
          }}
          placeholder={
            lockedStaff
              ? "A IA está respondendo. Pause a IA ou troque para Cliente (simular)."
              : mode === "patient"
                ? `Escrever como ${firstName} (Enter para enviar)...`
                : "Responder pela recepção (Enter para enviar)..."
          }
          aria-label={mode === "patient" ? `Simular mensagem de ${patientName}` : "Resposta da recepção"}
          className="h-9 flex-1 rounded-md border border-[#DDD7CB] bg-white px-3 text-xs text-[#16211B] disabled:cursor-not-allowed disabled:bg-[#EFECE4]/70 disabled:text-[#5B655E]"
        />
        <button
          type="submit"
          disabled={lockedStaff || sending}
          aria-label={mode === "patient" ? "Enviar como paciente" : "Enviar resposta da recepção"}
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-white transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
            mode === "patient" ? "bg-[#1D6B52] hover:bg-[#175742]" : "bg-[#16211B] hover:bg-[#24342B]"
          }`}
        >
          <Send className="h-4 w-4" aria-hidden="true" />
        </button>
      </form>
    </div>
  );
}
