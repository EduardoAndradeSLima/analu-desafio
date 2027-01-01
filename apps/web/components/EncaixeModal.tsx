"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { localDateTimeToUtcMs, type Professional, type Service } from "@analu/core/browser";
import type { AppointmentDTO } from "@/lib/ui-types";

interface EncaixeModalProps {
  open: boolean;
  clinicId: string;
  clinicTimeZone: string;
  defaultDateYmd: string;
  professionals: Professional[];
  services: Service[];
  onClose: () => void;
  onCreated: (created?: AppointmentDTO) => Promise<void> | void;
}

export function EncaixeModal({
  open, clinicId, clinicTimeZone, defaultDateYmd, professionals, services, onClose, onCreated,
}: EncaixeModalProps) {
  const [patientName, setPatientName] = useState("");
  const [professionalId, setProfessionalId] = useState(professionals[0]?.id ?? "");
  const [serviceId, setServiceId] = useState(services[0]?.id ?? "");
  const [dateYmd, setDateYmd] = useState(defaultDateYmd);
  const [timeHm, setTimeHm] = useState("10:00");
  const [reason, setReason] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const firstInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setDateYmd(defaultDateYmd);
    setProfessionalId(professionals[0]?.id ?? "");
    setServiceId(services[0]?.id ?? "");
    setErrorMsg(null);
    window.requestAnimationFrame(() => firstInputRef.current?.focus());
  }, [open, clinicId, defaultDateYmd, professionals, services]);

  if (!open) return null;

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    const [h, m] = timeHm.split(":").map(Number);
    const startsAtMs = localDateTimeToUtcMs(dateYmd, h ?? 10, m ?? 0, clinicTimeZone);
    setSubmitting(true); setErrorMsg(null);
    try {
      const res = await fetch("/api/appointments", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          clinicId,
          professionalId: professionalId || professionals[0]?.id,
          serviceId: serviceId || services[0]?.id,
          patientId: `pat-enc-${Date.now()}`,
          patientName: patientName.trim(),
          startsAtMs,
          isOverride: true,
          overrideReason: reason.trim(),
          actor: "Recepção",
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        setErrorMsg(err.message ?? "Erro ao registrar encaixe.");
        return;
      }
      const data = (await res.json().catch(() => ({}))) as { appointment?: AppointmentDTO };
      setPatientName(""); setReason("");
      await onCreated(data.appointment); onClose();
    } catch {
      setErrorMsg("Falha de conexão ao gravar encaixe.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog" aria-modal="true" aria-labelledby="encaixe-title"
      onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#16211B]/40 p-4"
    >
      <form onSubmit={submit} className="w-full max-w-md rounded-xl border border-[#DDD7CB] bg-white p-5 shadow-xl">
        <div className="flex items-start justify-between">
          <div>
            <h2 id="encaixe-title" className="font-serif text-2xl text-[#16211B]">Registrar encaixe</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar modal de encaixe" className="rounded-md p-1.5 text-[#5B655E] hover:bg-[#F6F4EE]">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        {errorMsg ? (
          <p role="alert" className="mt-3 rounded-md border border-[#8E3B33]/35 bg-[#FDF5F4] px-3 py-2 text-xs text-[#7A312A]">{errorMsg}</p>
        ) : null}
        <div className="mt-4 space-y-3 text-xs font-medium text-[#16211B]">
          <label className="block">Paciente
            <input ref={firstInputRef} required minLength={2} value={patientName} onChange={(e) => setPatientName(e.target.value)} placeholder="Nome completo do paciente" className="mt-1 h-9 w-full rounded-md border border-[#DDD7CB] px-3 text-sm" />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block">Profissional
              <select value={professionalId} onChange={(e) => setProfessionalId(e.target.value)} className="mt-1 h-9 w-full rounded-md border border-[#DDD7CB] bg-white px-2 text-sm">
                {professionals.map((p) => (<option key={p.id} value={p.id}>{p.name}</option>))}
              </select>
            </label>
            <label className="block">Serviço
              <select value={serviceId} onChange={(e) => setServiceId(e.target.value)} className="mt-1 h-9 w-full rounded-md border border-[#DDD7CB] bg-white px-2 text-sm">
                {services.map((s) => (<option key={s.id} value={s.id}>{s.name} ({s.durationMin}m)</option>))}
              </select>
            </label>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="block">Data
              <input type="date" required value={dateYmd} onChange={(e) => setDateYmd(e.target.value)} className="mt-1 h-9 w-full rounded-md border border-[#DDD7CB] px-2 text-sm tabular-nums" />
            </label>
            <label className="block">Horário
              <input type="time" required value={timeHm} onChange={(e) => setTimeHm(e.target.value)} className="mt-1 h-9 w-full rounded-md border border-[#DDD7CB] px-2 text-sm tabular-nums" />
            </label>
          </div>
          <label className="block">Motivo do encaixe
            <textarea required minLength={5} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex.: Autorizado pela equipe para retorno prioritário" className="mt-1 w-full rounded-md border border-[#DDD7CB] p-2 text-sm" />
          </label>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="h-9 rounded-md border border-[#DDD7CB] bg-white px-3.5 text-xs font-medium hover:bg-[#F6F4EE]">Cancelar</button>
          <button type="submit" disabled={submitting} className="h-9 rounded-md bg-[#9A4D1C] px-4 text-xs font-semibold text-white disabled:opacity-45">
            {submitting ? "Gravando..." : "Confirmar encaixe"}
          </button>
        </div>
      </form>
    </div>
  );
}
