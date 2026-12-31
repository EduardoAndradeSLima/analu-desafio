"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import type { AppointmentDTO } from "@/lib/ui-types";

interface CancelConfirmModalProps {
  appointment: AppointmentDTO | null;
  onClose: () => void;
  onConfirm: (appt: AppointmentDTO) => Promise<void>;
}

export function CancelConfirmModal({ appointment, onClose, onConfirm }: CancelConfirmModalProps) {
  const [submitting, setSubmitting] = useState(false);
  const confirmRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (appointment) {
      window.requestAnimationFrame(() => confirmRef.current?.focus());
    }
  }, [appointment]);

  if (!appointment) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cancel-title"
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#16211B]/40 p-4"
    >
      <div className="w-full max-w-md rounded-xl border border-[#DDD7CB] bg-white p-5 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-wider text-[#8E3B33]">
              Cancelar consulta #{appointment.code}
            </p>
            <h2 id="cancel-title" className="font-serif text-2xl text-[#16211B]">
              Liberar horario de {appointment.patientName}?
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar modal de cancelamento"
            className="rounded-md p-1.5 text-[#5B655E] hover:bg-[#F6F4EE]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <p className="mt-2 text-sm text-[#5B655E]">
          Os locks de 5 minutos deste horario serao liberados imediatamente no banco de dados para novos agendamentos.
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-md border border-[#DDD7CB] bg-white px-3.5 text-xs font-medium text-[#16211B] hover:bg-[#F6F4EE]"
          >
            Manter consulta
          </button>
          <button
            ref={confirmRef}
            type="button"
            disabled={submitting}
            onClick={async () => {
              setSubmitting(true);
              await onConfirm(appointment);
              setSubmitting(false);
              onClose();
            }}
            className="h-9 rounded-md bg-[#8E3B33] px-4 text-xs font-semibold text-white disabled:opacity-45"
          >
            {submitting ? "Cancelando..." : "Confirmar cancelamento"}
          </button>
        </div>
      </div>
    </div>
  );
}
