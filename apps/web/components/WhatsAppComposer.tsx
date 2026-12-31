"use client";

import { Send } from "lucide-react";

interface WhatsAppComposerProps {
  input: string;
  sending: boolean;
  sampleDateLabel: string;
  defaultProName: string;
  onInputChange: (val: string) => void;
  onSend: (textOverride?: string) => void;
}

export function WhatsAppComposer({
  input,
  sending,
  sampleDateLabel,
  defaultProName,
  onInputChange,
  onSend,
}: WhatsAppComposerProps) {
  return (
    <div className="border-t border-[#EAE5DA] bg-[#F6F4EE]/50 px-3 py-2">
      <div className="mb-2 flex flex-wrap gap-1">
        <button
          type="button"
          onClick={() => onSend(`Quero marcar consulta com ${defaultProName} no dia ${sampleDateLabel} às 10h`)}
          className="rounded border border-[#DDD7CB] bg-white px-2 py-1 text-[10px] font-medium text-[#16211B] hover:bg-[#EAE5DA]"
        >
          Marcar {sampleDateLabel} 10h
        </button>
        <button
          type="button"
          onClick={() => onSend("Quero falar com uma atendente humana")}
          className="rounded border border-[#DDD7CB] bg-white px-2 py-1 text-[10px] font-medium text-[#844118] hover:bg-[#FCF7F2]"
        >
          Pedir humano
        </button>
      </div>
      <form
        onSubmit={(e) => { e.preventDefault(); onSend(); }}
        className="flex gap-1.5"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => onInputChange(e.target.value)}
          placeholder="Digite como paciente..."
          aria-label="Mensagem do paciente para o agente WhatsApp"
          className="h-9 flex-1 rounded-md border border-[#DDD7CB] bg-white px-2.5 text-xs text-[#16211B]"
        />
        <button
          type="submit"
          disabled={sending}
          aria-label="Enviar mensagem"
          className="flex h-9 w-9 items-center justify-center rounded-md bg-[#1D6B52] text-white hover:bg-[#175742] disabled:opacity-45"
        >
          <Send className="h-4 w-4" aria-hidden="true" />
        </button>
      </form>
    </div>
  );
}
