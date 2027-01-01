"use client";

import { Send } from "lucide-react";

interface WhatsAppComposerProps {
  status: "active" | "handoff_human";
  patientName: string;
  simulatingPatient: boolean;
  staffInput: string;
  patientInput: string;
  sending: boolean;
  onStaffInputChange: (val: string) => void;
  onPatientInputChange: (val: string) => void;
  onSendStaff: () => void;
  onSendAsPatient: () => void;
}

export function WhatsAppComposer({
  status,
  patientName,
  simulatingPatient,
  staffInput,
  patientInput,
  sending,
  onStaffInputChange,
  onPatientInputChange,
  onSendStaff,
  onSendAsPatient,
}: WhatsAppComposerProps) {
  const firstName = patientName.split(" ")[0] ?? patientName;
  const staffEnabled = status === "handoff_human";

  return (
    <div className="border-t border-[#DDD7CB] bg-white">
      {simulatingPatient ? (
        <div className="border-b border-[#1D6B52]/25 bg-[#F2F8F5] px-3.5 py-2.5">
          <p className="mb-1.5 text-[11px] font-medium text-[#175742]">
            Simulando mensagem do celular de {patientName}
          </p>
          <form
            onSubmit={(e) => { e.preventDefault(); onSendAsPatient(); }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={patientInput}
              onChange={(e) => onPatientInputChange(e.target.value)}
              placeholder={`Escrever como ${firstName}...`}
              aria-label={`Simular mensagem de ${patientName}`}
              className="h-9 flex-1 rounded-md border border-[#1D6B52]/35 bg-white px-3 text-xs text-[#16211B]"
            />
            <button
              type="submit"
              disabled={sending}
              className="h-9 shrink-0 rounded-md bg-[#1D6B52] px-3 text-xs font-semibold text-white hover:bg-[#175742] disabled:opacity-45"
            >
              Enviar como paciente
            </button>
          </form>
        </div>
      ) : null}

      <div className="bg-[#F6F4EE]/55 px-3.5 py-2.5">
        <form
          onSubmit={(e) => { e.preventDefault(); onSendStaff(); }}
          className="flex gap-2"
        >
          <input
            type="text"
            value={staffInput}
            disabled={!staffEnabled}
            onChange={(e) => onStaffInputChange(e.target.value)}
            placeholder={
              staffEnabled
                ? "Responder pela recepção..."
                : "A assistente está respondendo. Assuma a conversa para escrever."
            }
            aria-label="Resposta da recepção"
            className="h-9 flex-1 rounded-md border border-[#DDD7CB] bg-white px-3 text-xs text-[#16211B] disabled:cursor-not-allowed disabled:bg-[#EFECE4]/70 disabled:text-[#5B655E]"
          />
          <button
            type="submit"
            disabled={!staffEnabled || sending}
            aria-label="Enviar resposta da recepção"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-[#16211B] text-[#F6F4EE] hover:bg-[#24342B] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
          </button>
        </form>
      </div>
    </div>
  );
}
