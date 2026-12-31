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

  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed bottom-5 left-1/2 z-50 flex max-w-md -translate-x-1/2 items-center gap-3 rounded-lg border px-4 py-3 text-sm font-medium shadow-md ${toneClass}`}
    >
      <span>{toast.message}</span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Fechar notificacao"
        className="rounded p-1 opacity-75 transition-opacity hover:opacity-100"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
