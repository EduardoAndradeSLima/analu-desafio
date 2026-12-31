"use client";

import { Send } from "lucide-react";

interface WhatsAppComposerProps {
  input: string;
  sending: boolean;
  onInputChange: (val: string) => void;
  onSend: () => void;
}

export function WhatsAppComposer({
  input,
  sending,
  onInputChange,
  onSend,
}: WhatsAppComposerProps) {
  return (
    <div className="border-t border-[#EAE5DA] bg-[#F6F4EE]/50 px-3 py-2.5">
      <form
        onSubmit={(e) => { e.preventDefault(); onSend(); }}
        className="flex gap-1.5"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => onInputChange(e.target.value)}
          placeholder="Escreva uma mensagem..."
          aria-label="Mensagem do paciente"
          className="h-9 flex-1 rounded-md border border-[#DDD7CB] bg-white px-3 text-xs text-[#16211B]"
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
