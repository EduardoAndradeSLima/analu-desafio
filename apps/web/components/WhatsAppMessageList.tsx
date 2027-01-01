"use client";

import type { RefObject } from "react";
import { formatTimeInZone, type TurnMutationReceipt } from "@analu/core/browser";
import type { ChatBubble } from "@/lib/ui-types";

interface WhatsAppMessageListProps {
  listRef: RefObject<HTMLDivElement | null>;
  messages: ChatBubble[];
  patientName: string;
  clinicTimeZone: string;
  onReceiptClick: (receipt: TurnMutationReceipt) => void;
}

export function WhatsAppMessageList({
  listRef,
  messages,
  patientName,
  clinicTimeZone,
  onReceiptClick,
}: WhatsAppMessageListProps) {
  const firstName = patientName.split(" ")[0] ?? patientName;

  return (
    <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto bg-[#FAF9F6] p-4">
      {messages.map((m) => {
        if (m.role === "system") {
          return (
            <div key={m.id} className="text-center text-[11px] text-[#5B655E]">
              {m.content}
            </div>
          );
        }

        const timeLabel = formatTimeInZone(m.createdAtMs, clinicTimeZone);
        const isPatient = m.role === "user";
        const isStaff = m.role === "staff";
        const senderLabel = isPatient ? firstName : isStaff ? "Recepção" : "Assistente";

        return (
          <div key={m.id} className={`flex flex-col ${isPatient ? "items-start" : "items-end"}`}>
            <span className="mb-1 px-1 text-[10px] font-medium text-[#5B655E]">
              {senderLabel} · {m.pending ? "enviando..." : timeLabel}
            </span>
            <div
              className={`max-w-[82%] rounded-lg border px-3 py-2 text-xs leading-relaxed sm:max-w-[70%] ${
                isPatient
                  ? "border-[#DDD7CB] bg-white text-[#16211B]"
                  : isStaff
                    ? "border-[#16211B] bg-[#16211B] text-[#F6F4EE]"
                    : "border-[#1D6B52]/25 bg-[#EDF5F1] text-[#16211B]"
              } ${m.pending ? "opacity-70" : ""}`}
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
          </div>
        );
      })}
    </div>
  );
}
