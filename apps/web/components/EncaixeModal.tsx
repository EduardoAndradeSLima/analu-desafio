"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { localDateTimeToUtcMs, type Professional, type Service } from "@analu/core/browser";

interface EncaixeModalProps {
  open: boolean;
  clinicId: string;
  clinicTimeZone: string;
  defaultDateYmd: string;
  professionals: Professional[];
  services: Service[];
  onClose: () => void;
  onCreated: () => Promise<void>;
  onError: (msg: string) => void;
}

export function EncaixeModal({
  open, clinicId, clinicTimeZone, defaultDateYmd, professionals, services, onClose, onCreated, onError,
}: EncaixeModalProps) {
  const [patientName, setPatientName] = useState("");
  const [professionalId, setProfessionalId] = useState(professionals[0]?.id ?? "");
  const [serviceId, setServiceId] = useState(services[0]?.id ?? "");
  const [dateYmd, setDateYmd] = useState(defaultDateYmd);
  const [timeHm, setTimeHm] = useState("10:00");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    const [h, m] = timeHm.split(":").map(Number);
    const startsAtMs = localDateTimeToUtcMs(dateYmd, h ?? 10, m ?? 0, clinicTimeZone);
    setSubmitting(true);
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
        actor: "Recepcao",
      }),
    });
    setSubmitting(false);
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { message?: string };
      onError(err.message ?? "Erro ao registrar encaixe.");
      return;
    }
    setPatientName(""); setReason("");
    await onCreated(); onClose();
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
            <p className="font-mono text-[11px] uppercase tracking-wider text-[#9A4D1C]">Override auditado</p>
            <h2 id="encaixe-title" className="font-serif text-2xl text-[#16211B]">Registrar encaixe</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar modal de encaixe" className="rounded-md p-1.5 text-[#5B655E] hover:bg-[#F6F4EE]">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-4 space-y-3 text-xs font-medium text-[#16211B]">
          <label className="block">Paciente
            <input required minLength={2} value={patientName} onChange={(e) => setPatientName(e.target.value)} placeholder="Nome ficticio do paciente" className="mt-1 h-9 w-full rounded-md border border-[#DDD7CB] px-3 text-sm" />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block">Profissional
              <select value={professionalId || professionals[0]?.id} onChange={(e) => setProfessionalId(e.target.value)} className="mt-1 h-9 w-full rounded-md border border-[#DDD7CB] bg-white px-2 text-sm">
                {professionals.map((p) => (<option key={p.id} value={p.id}>{p.name}</option>))}
              </select>
            </label>
            <label className="block">Servico
              <select value={serviceId || services[0]?.id} onChange={(e) => setServiceId(e.target.value)} className="mt-1 h-9 w-full rounded-md border border-[#DDD7CB] bg-white px-2 text-sm">
                {services.map((s) => (<option key={s.id} value={s.id}>{s.name} ({s.durationMin}m)</option>))}
              </select>
            </label>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="block">Data
              <input type="date" required value={dateYmd} onChange={(e) => setDateYmd(e.target.value)} className="mt-1 h-9 w-full rounded-md border border-[#DDD7CB] px-2 text-sm tabular-nums" />
            </label>
            <label className="block">Horario
              <input type="time" required value={timeHm} onChange={(e) => setTimeHm(e.target.value)} className="mt-1 h-9 w-full rounded-md border border-[#DDD7CB] px-2 text-sm tabular-nums" />
            </label>
          </div>
          <label className="block">Justificativa obrigatoria (override_audit_logs)
            <textarea required minLength={5} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex.: Autorizado pela Dra. Camila para exame alterado" className="mt-1 w-full rounded-md border border-[#DDD7CB] p-2 text-sm" />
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
