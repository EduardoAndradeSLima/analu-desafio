"use client";

import type { RefObject } from "react";
import type { TurnMutationReceipt } from "@analu/core/browser";
import { RECEIPT_ACTION_LABELS, type ChatBubble } from "@/lib/ui-types";

interface WhatsAppMessageListProps {
  listRef: RefObject<HTMLDivElement | null>;
  messages: ChatBubble[];
  sampleDateLabel: string;
  onReceiptClick: (receipt: TurnMutationReceipt) => void;
  onQuickSend: (text: string) => void;
}

export function WhatsAppMessageList({
  listRef,
  messages,
  sampleDateLabel,
  onReceiptClick,
  onQuickSend,
}: WhatsAppMessageListProps) {
  const showEmptyHints = messages.length <= 1;
  const quickSuggestions = [
    { label: "Marcar retorno", text: `Quero marcar retorno no dia ${sampleDateLabel} às 10h` },
    { label: "Mostrar exames", text: `Quero marcar retorno dia ${sampleDateLabel} às 14h para mostrar meus exames` },
    { label: "Remarcar consulta", text: "Quais são minhas consultas para remarcar?" },
    { label: "Falar com recepção", text: "Quero falar com uma atendente humana da recepção" },
  ];

  return (
    <div ref={listRef} className="flex-1 space-y-2.5 overflow-y-auto p-3.5">
      {messages.map((m) => (
        <div
          key={m.id}
          className={`rounded-lg px-3 py-2 text-xs leading-relaxed ${
            m.role === "user"
              ? "ml-6 bg-[#16211B] text-[#F6F4EE]"
              : m.role === "system"
                ? "border border-[#9A4D1C]/30 bg-[#FCF7F2] font-mono text-[11px] text-[#844118]"
                : "mr-4 border border-[#DDD7CB] bg-[#F6F4EE] text-[#16211B]"
          }`}
        >
          <p>{m.content}</p>
          {m.toolsCalled && m.toolsCalled.length > 0 ? (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {m.toolsCalled.map((t, i) => (
                <span key={`${t}-${i}`} className="rounded border border-[#DDD7CB] bg-white px-1.5 py-0.5 font-mono text-[10px] text-[#5B655E]">
                  {t}
                </span>
              ))}
            </div>
          ) : null}
          {m.receipts
            ?.filter((r) => r.appointmentCode)
            .map((r, i) => (
              <button
                key={`${r.appointmentCode}-${i}`}
                type="button"
                onClick={() => onReceiptClick(r)}
                className="mt-1.5 block rounded border border-[#1D6B52]/40 bg-[#F2F8F5] px-2 py-1 font-mono text-[10px] font-semibold text-[#175742] hover:bg-[#1D6B52]/15"
              >
                #{r.appointmentCode} · {RECEIPT_ACTION_LABELS[r.action]} (ver na agenda)
              </button>
            ))}
        </div>
      ))}

      {showEmptyHints ? (
        <div className="pt-2">
          <p className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-[#5B655E]">
            Sugestões rápidas
          </p>
          <div className="grid grid-cols-2 gap-1.5">
            {quickSuggestions.map((s) => (
              <button
                key={s.label}
                type="button"
                onClick={() => onQuickSend(s.text)}
                className="rounded-md border border-[#DDD7CB] bg-white px-2.5 py-2 text-left text-[11px] font-medium text-[#16211B] transition-colors hover:border-[#1D6B52]/50 hover:bg-[#F2F8F5]"
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
