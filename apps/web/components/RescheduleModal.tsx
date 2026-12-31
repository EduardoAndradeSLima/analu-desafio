"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { getZonedParts } from "@analu/core/browser";
import type { AppointmentDTO } from "@/lib/ui-types";

interface RescheduleModalProps {
  appointment: AppointmentDTO | null;
  clinicId: string;
  clinicTimeZone: string;
  onClose: () => void;
  onConfirm: (appt: AppointmentDTO, startsAtMs: number) => Promise<{ ok: boolean; error?: string }>;
}

export function RescheduleModal({
  appointment,
  clinicId,
  clinicTimeZone,
  onClose,
  onConfirm,
}: RescheduleModalProps) {
  const [dateYmd, setDateYmd] = useState("");
  const [slots, setSlots] = useState<Array<{ startsAtMs: number; label: string }>>([]);
  const [selectedMs, setSelectedMs] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const dateInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!appointment) return;
    setDateYmd(getZonedParts(appointment.startsAtMs, clinicTimeZone).ymd);
    setSelectedMs(null);
    setErrorMsg(null);
    window.requestAnimationFrame(() => dateInputRef.current?.focus());
  }, [appointment, clinicTimeZone]);

  useEffect(() => {
    if (!appointment || !dateYmd) return;
    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);
    const qs = new URLSearchParams({
      clinicId,
      professionalId: appointment.professionalId,
      serviceId: appointment.serviceId,
      dateYmd,
      ignoreAppointmentId: appointment.id,
    });
    fetch(`/api/availability?${qs.toString()}`)
      .then((r) => { if (!r.ok) throw new Error("Erro ao consultar horários."); return r.json(); })
      .then((data: { slots: Array<{ startsAtMs: number; label: string }> }) => {
        if (!cancelled) { setSlots(data.slots ?? []); setLoading(false); }
      })
      .catch(() => {
        if (!cancelled) { setErrorMsg("Não foi possível carregar os horários."); setLoading(false); }
      });
    return () => { cancelled = true; };
  }, [appointment, clinicId, dateYmd]);

  if (!appointment) return null;

  return (
    <div
      role="dialog" aria-modal="true" aria-labelledby="reschedule-title"
      onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#16211B]/40 p-4"
    >
      <div className="w-full max-w-lg rounded-xl border border-[#DDD7CB] bg-white p-5 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-wider text-[#5B655E]">
              Remarcar #{appointment.code}
            </p>
            <h2 id="reschedule-title" className="font-serif text-2xl text-[#16211B]">
              {appointment.patientName}
            </h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar modal de remarcação" className="rounded-md p-1.5 text-[#5B655E] hover:bg-[#F6F4EE]">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <label className="mt-4 block text-xs font-semibold text-[#16211B]">
          Nova data ({clinicTimeZone})
          <input
            ref={dateInputRef} type="date" value={dateYmd}
            onChange={(e) => { setDateYmd(e.target.value); setSelectedMs(null); }}
            className="mt-1.5 h-10 w-full rounded-md border border-[#DDD7CB] bg-white px-3 text-sm tabular-nums"
          />
        </label>

        {errorMsg ? (
          <p role="alert" className="mt-3 rounded-md border border-[#8E3B33]/35 bg-[#FDF5F4] px-3 py-2 text-xs text-[#7A312A]">
            {errorMsg}
          </p>
        ) : null}

        <div className="mt-4">
          <p className="text-xs font-semibold text-[#16211B]">Horários disponíveis</p>
          {loading ? (
            <p className="mt-2 text-xs text-[#5B655E]">Consultando disponibilidade...</p>
          ) : slots.length === 0 ? (
            <p className="mt-2 text-xs text-[#8E3B33]">Sem horários livres nesta data.</p>
          ) : (
            <div className="mt-2 grid max-h-48 grid-cols-4 gap-2 overflow-y-auto pr-1 sm:grid-cols-5">
              {slots.map((s) => (
                <button
                  key={s.startsAtMs} type="button" onClick={() => setSelectedMs(s.startsAtMs)}
                  aria-pressed={selectedMs === s.startsAtMs}
                  className={`h-9 rounded-md border font-mono text-xs tabular-nums transition-colors ${
                    selectedMs === s.startsAtMs
                      ? "border-[#1D6B52] bg-[#1D6B52] text-white"
                      : "border-[#DDD7CB] bg-white text-[#16211B] hover:border-[#1D6B52]/50"
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="h-9 rounded-md border border-[#DDD7CB] bg-white px-3.5 text-xs font-medium text-[#16211B] hover:bg-[#F6F4EE]">
            Voltar
          </button>
          <button
            type="button" disabled={!selectedMs || submitting}
            onClick={async () => {
              if (!selectedMs) return;
              setSubmitting(true); setErrorMsg(null);
              const res = await onConfirm(appointment, selectedMs);
              setSubmitting(false);
              if (!res.ok) { setErrorMsg(res.error ?? "Não foi possível remarcar."); return; }
              onClose();
            }}
            className="h-9 rounded-md bg-[#1D6B52] px-4 text-xs font-semibold text-white disabled:opacity-45"
          >
            {submitting ? "Salvando..." : "Confirmar novo horário"}
          </button>
        </div>
      </div>
    </div>
  );
}
