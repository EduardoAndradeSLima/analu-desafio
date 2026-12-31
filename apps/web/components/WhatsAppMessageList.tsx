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
                ? "border border-[#9A4D1C]/30 bg-[#FCF7F2] font-mono text-[11px] text-[#844118]"
                : "mr-4 border border-[#DDD7CB] bg-[#F6F4EE] text-[#16211B]"
          }`}
        >
          <p>{m.content}</p>
          {m.toolsCalled && m.toolsCalled.length > 0 ? (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {m.toolsCalled.map((t, i) => (
                <span
                  key={`${t}-${i}`}
                  className="rounded border border-[#DDD7CB] bg-white px-1.5 py-0.5 font-mono text-[10px] text-[#5B655E]"
                >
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
                #{r.appointmentCode} · {r.action} (ver na agenda)
              </button>
            ))}
        </div>
      ))}
    </div>
  );
}
