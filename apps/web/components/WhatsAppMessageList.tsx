"use client";

import type { RefObject } from "react";
import type { TurnMutationReceipt } from "@analu/core/browser";
import type { ChatBubble } from "@/lib/ui-types";

interface WhatsAppMessageListProps {
  listRef: RefObject<HTMLDivElement | null>;
  messages: ChatBubble[];
  onReceiptClick: (receipt: TurnMutationReceipt) => void;
}

export function WhatsAppMessageList({
  listRef,
  messages,
  onReceiptClick,
}: WhatsAppMessageListProps) {
  return (
    <div ref={listRef} className="flex-1 space-y-2.5 overflow-y-auto p-3.5">
      {messages.map((m) => (
        <div
          key={m.id}
          className={`rounded-lg px-3 py-2 text-xs leading-relaxed ${
            m.role === "user"
              ? "ml-6 bg-[#16211B] text-[#F6F4EE]"
              : m.role === "system"
                ? "border border-[#9A4D1C]/30 bg-[#FCF7F2] text-xs text-[#844118]"
                : "mr-4 border border-[#DDD7CB] bg-[#F6F4EE] text-[#16211B]"
          }`}
        >
          <p>{m.content}</p>
          {m.receipts
            ?.filter((r) => r.appointmentId && r.ok && r.action !== "QUERY" && r.action !== "HANDOFF")
            .map((r, i) => (
              <button
                key={`${r.appointmentId}-${i}`}
                type="button"
                onClick={() => onReceiptClick(r)}
                className="mt-1.5 block text-[11px] font-semibold text-[#1D6B52] underline decoration-[#1D6B52]/40 underline-offset-2 hover:text-[#175742]"
              >
                Ver na agenda →
              </button>
            ))}
        </div>
      ))}
    </div>
  );
}
