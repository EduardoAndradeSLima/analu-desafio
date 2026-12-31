"use client";

import { X } from "lucide-react";
import type { ToastState } from "@/hooks/useAgendaController";

interface ToastNoticeProps {
  toast: ToastState | null;
  onDismiss: () => void;
}

export function ToastNotice({ toast, onDismiss }: ToastNoticeProps) {
  if (!toast) return null;

  const toneClass =
    toast.tone === "error"
      ? "border-[#8E3B33]/40 bg-[#FDF5F4] text-[#7A312A]"
      : toast.tone === "info"
        ? "border-[#9A4D1C]/35 bg-[#FCF7F2] text-[#844118]"
        : "border-[#1D6B52]/35 bg-[#F2F8F5] text-[#175742]";

  // Bottom-left anchor prevents overlapping WhatsApp IA header or agenda cards
  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed bottom-4 left-4 z-50 flex max-w-sm items-center gap-3 rounded-lg border px-4 py-2.5 text-xs font-medium shadow-md ${toneClass}`}
    >
      <span>{toast.message}</span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Fechar notificação"
        className="rounded p-1 opacity-75 transition-opacity hover:opacity-100"
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}
