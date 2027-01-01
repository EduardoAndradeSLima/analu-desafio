"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { formatShortDatePtBr, formatTimeInZone, getZonedParts } from "@analu/core/browser";
import { STATUS_LABELS, STATUS_STYLES, type AppointmentDTO } from "@/lib/ui-types";

interface RescheduleModalProps {
  appointment: AppointmentDTO | null;
  clinicId: string;
  clinicTimeZone: string;
  onClose: () => void;
  onConfirm: (appt: AppointmentDTO, startsAtMs: number) => Promise<{ ok: boolean; error?: string }>;
  onCancelAppointment?: (appt: AppointmentDTO) => Promise<{ ok: boolean; error?: string }>;
  onUncancelAppointment?: (appt: AppointmentDTO, newStartsAtMs?: number) => Promise<{ ok: boolean; error?: string }>;
}

export function RescheduleModal({
  appointment,
  clinicId,
  clinicTimeZone,
  onClose,
  onConfirm,
  onCancelAppointment,
  onUncancelAppointment,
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

  const isCancelled = appointment.status === "cancelled";
  const apptDateLabel = formatShortDatePtBr(getZonedParts(appointment.startsAtMs, clinicTimeZone).ymd);
  const apptTimeLabel = `${formatTimeInZone(appointment.startsAtMs, clinicTimeZone)}–${formatTimeInZone(appointment.endsAtMs, clinicTimeZone)}`;

  return (
    <div
      role="dialog" aria-modal="true" aria-labelledby="reschedule-title"
      onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#16211B]/40 p-4"
    >
      <div className="w-full max-w-lg rounded-xl border border-[#DDD7CB] bg-white p-5 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="reschedule-title" className="font-serif text-2xl text-[#16211B]">
              {isCancelled ? "Consulta cancelada" : "Gerenciar consulta"}
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-[#5B655E]">
              <span className="font-medium text-[#16211B]">{appointment.patientName}</span>
              <span className="tabular-nums text-xs">{apptDateLabel} · {apptTimeLabel}</span>
              <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${STATUS_STYLES[appointment.status]}`}>
                {STATUS_LABELS[appointment.status]}
              </span>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar modal de consulta" className="rounded-md p-1.5 text-[#5B655E] hover:bg-[#F6F4EE]">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {isCancelled ? (
          <p className="mt-3 rounded-md border border-[#EAE5DA] bg-[#F6F4EE]/70 px-3 py-2 text-xs text-[#49524C]">
            Você pode descancelar mantendo o horário original (se ainda estiver livre) ou selecionar um novo horário abaixo.
          </p>
        ) : null}

        <label className="mt-4 block text-xs font-semibold text-[#16211B]">
          {isCancelled ? "Escolher outro dia (opcional)" : "Nova data"}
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
                  key={s.startsAtMs} type="button" onClick={() => setSelectedMs((cur) => (cur === s.startsAtMs ? null : s.startsAtMs))}
                  aria-pressed={selectedMs === s.startsAtMs}
                  className={`h-9 rounded-md border text-xs font-medium tabular-nums transition-colors ${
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

        <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
          <div>
            {!isCancelled && onCancelAppointment ? (
              <button
                type="button"
                disabled={submitting}
                onClick={async () => {
                  setSubmitting(true); setErrorMsg(null);
                  const res = await onCancelAppointment(appointment);
                  setSubmitting(false);
                  if (!res.ok) { setErrorMsg(res.error ?? "Não foi possível cancelar."); return; }
                  onClose();
                }}
                className="h-9 rounded-md border border-[#8E3B33]/35 bg-[#FDF5F4] px-3.5 text-xs font-semibold text-[#8E3B33] transition-colors hover:bg-[#8E3B33] hover:text-white disabled:opacity-45"
              >
                Cancelar consulta
              </button>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="h-9 rounded-md border border-[#DDD7CB] bg-white px-3.5 text-xs font-medium text-[#16211B] hover:bg-[#F6F4EE]">
              Voltar
            </button>
            {isCancelled && onUncancelAppointment ? (
              <button
                type="button"
                disabled={submitting}
                onClick={async () => {
                  setSubmitting(true); setErrorMsg(null);
                  const res = await onUncancelAppointment(appointment, selectedMs ?? undefined);
                  setSubmitting(false);
                  if (!res.ok) { setErrorMsg(res.error ?? "Não foi possível descancelar."); return; }
                  onClose();
                }}
                className="h-9 rounded-md bg-[#1D6B52] px-4 text-xs font-semibold text-white hover:bg-[#175742] disabled:opacity-45"
              >
                {submitting
                  ? "Salvando..."
                  : selectedMs
                    ? "Descancelar no novo horário"
                    : "Descancelar consulta"}
              </button>
            ) : (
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
                className="h-9 rounded-md bg-[#1D6B52] px-4 text-xs font-semibold text-white hover:bg-[#175742] disabled:opacity-45"
              >
                {submitting ? "Salvando..." : "Confirmar novo horário"}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
