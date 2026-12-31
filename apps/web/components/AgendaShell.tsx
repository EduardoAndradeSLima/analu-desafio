"use client";

import { useState } from "react";
import { addDaysToYmd, getZonedParts, type MenuActionId } from "@analu/core/browser";
import { useAgendaController } from "@/hooks/useAgendaController";
import { AgendaHeader } from "./AgendaHeader";
import { CancelConfirmModal } from "./CancelConfirmModal";
import { DayAppointmentList } from "./DayAppointmentList";
import { EncaixeModal } from "./EncaixeModal";
import { FilterBar } from "./FilterBar";
import { RescheduleModal } from "./RescheduleModal";
import { ToastNotice } from "./ToastNotice";
import { WeekDayStrip } from "./WeekDayStrip";
import { WeeklyCalendarGrid } from "./WeeklyCalendarGrid";
import { WhatsAppAgentPanel } from "./WhatsAppAgentPanel";
import type { AppointmentDTO } from "@/lib/ui-types";

export function AgendaShell() {
  const ctrl = useAgendaController();
  const [panelOpen, setPanelOpen] = useState(true);
  const [rescheduleTarget, setRescheduleTarget] = useState<AppointmentDTO | null>(null);
  const [cancelTarget, setCancelTarget] = useState<AppointmentDTO | null>(null);
  const [encaixeOpen, setEncaixeOpen] = useState(false);

  if (ctrl.bootError) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[#F6F4EE] px-6 text-center">
        <p className="font-serif text-2xl text-[#16211B]">Não foi possível iniciar a agenda</p>
        <p className="text-sm text-[#5B655E]">{ctrl.bootError}</p>
        <button type="button" onClick={() => void ctrl.loadBootstrap()} className="h-9 rounded-md bg-[#1D6B52] px-4 text-xs font-semibold text-white">Tentar novamente</button>
      </div>
    );
  }
  if (!ctrl.boot) return <div className="min-h-screen bg-[#F6F4EE] px-6 py-12 text-sm text-[#5B655E]">Inicializando agenda e banco SQLite...</div>;

  const todayYmd = getZonedParts(Date.now(), ctrl.boot.clinic.timeZone).ymd;
  const defaultPatientId = ctrl.boot.patients[0]?.id ?? "pat-01";
  const defaultPatientName = ctrl.boot.patients[0]?.name ?? "Paciente WhatsApp";
  const defaultProName = ctrl.boot.professionals[0]?.name ?? "médico";

  const handleMenuAction = (appt: AppointmentDTO, action: MenuActionId) => {
    if (action === "reschedule") { setRescheduleTarget(appt); return; }
    if (action === "cancel") { setCancelTarget(appt); return; }
    void ctrl.handleStatusAction(appt, action);
  };

  return (
    <div className="min-h-screen bg-[#F6F4EE] text-[#16211B]">
      <AgendaHeader
        clinic={ctrl.boot.clinic}
        clinics={ctrl.boot.clinics}
        useLocalTz={ctrl.useLocalTz}
        browserTz={ctrl.browserTz}
        simulateFail={ctrl.simulateFail}
        panelOpen={panelOpen}
        onShiftWeek={(delta) => ctrl.updateParams({ day: addDaysToYmd(ctrl.selectedDay, delta) })}
        onGoToday={() => ctrl.updateParams({ day: todayYmd })}
        onClinicChange={(cId) => ctrl.updateParams({ clinic: cId, pro: null })}
        onToggleTz={() => ctrl.setUseLocalTz((v) => !v)}
        onToggleSimulateFail={() => ctrl.setSimulateFail((v) => !v)}
        onTogglePanel={() => setPanelOpen((v) => !v)}
      />

      <main className="mx-auto grid max-w-[1600px] grid-cols-1 gap-5 px-4 py-5 sm:px-6 lg:grid-cols-[minmax(0,1fr)_390px]">
        <div className={`min-w-0 space-y-4 ${panelOpen ? "" : "lg:col-span-2"}`}>
          <WeekDayStrip
            weekDays={ctrl.weekDays}
            selectedDay={ctrl.selectedDay}
            dayCounts={ctrl.dayCounts}
            todayYmd={todayYmd}
            onSelectDay={(ymd) => ctrl.updateParams({ day: ymd })}
          />

          <FilterBar
            professionals={ctrl.boot.professionals}
            selectedPro={ctrl.selectedPro}
            selectedStatus={ctrl.selectedStatus}
            searchQuery={ctrl.searchQuery}
            viewMode={ctrl.viewMode}
            onProChange={(pro) => ctrl.updateParams({ pro })}
            onStatusChange={(status) => ctrl.updateParams({ status })}
            onSearchChange={(q) => ctrl.updateParams({ q: q || null })}
            onViewChange={(view) => ctrl.updateParams({ view })}
            onOpenEncaixe={() => setEncaixeOpen(true)}
          />

          {ctrl.viewMode === "list" ? (
            <DayAppointmentList
              appointments={ctrl.dayAppointments}
              professionals={ctrl.boot.professionals}
              services={ctrl.boot.services}
              clinicTimeZone={ctrl.boot.clinic.timeZone}
              displayTimeZone={ctrl.displayTimeZone}
              highlightId={ctrl.highlightId}
              loading={ctrl.loading}
              onAction={handleMenuAction}
            />
          ) : (
            <WeeklyCalendarGrid
              weekDays={ctrl.weekDays}
              appointments={ctrl.appointments}
              services={ctrl.boot.services}
              clinicTimeZone={ctrl.boot.clinic.timeZone}
              displayTimeZone={ctrl.displayTimeZone}
              onSelectAppointment={(appt) => setRescheduleTarget(appt)}
              onMoveAppointment={(appt, targetMs) =>
                void ctrl.mutateAppointment(
                  appt.id,
                  { startsAtMs: targetMs },
                  { startsAtMs: targetMs, endsAtMs: targetMs + (appt.endsAtMs - appt.startsAtMs) },
                  `Consulta #${appt.code} movida com sucesso.`,
                )
              }
            />
          )}

          <footer className="flex flex-wrap items-center justify-between gap-2 pt-2 font-mono text-[11px] text-[#5B655E]">
            <span>Locks atômicos SQLite em buckets de 5 min · Fuso {ctrl.boot.clinic.timeZone}</span>
            <a href="/api/docs" className="underline decoration-[#DDD7CB] underline-offset-4 hover:text-[#1D6B52]">
              Documentação OpenAPI 3.1
            </a>
          </footer>
        </div>

        {panelOpen ? (
          <WhatsAppAgentPanel
            clinicId={ctrl.clinicId}
            clinicTimeZone={ctrl.boot.clinic.timeZone}
            patientId={defaultPatientId}
            patientName={defaultPatientName}
            defaultProName={defaultProName}
            open={panelOpen}
            onClose={() => setPanelOpen(false)}
            onMutation={ctrl.loadAppointments}
            onReceiptClick={(r) => { if (r.appointmentId) ctrl.focusAppointment(r.appointmentId, r.startsAtMs); }}
          />
        ) : null}
      </main>

      <RescheduleModal
        appointment={rescheduleTarget}
        clinicId={ctrl.clinicId}
        clinicTimeZone={ctrl.boot.clinic.timeZone}
        onClose={() => setRescheduleTarget(null)}
        onConfirm={(appt, startsAtMs) =>
          ctrl.mutateAppointment(
            appt.id,
            { startsAtMs },
            { startsAtMs, endsAtMs: startsAtMs + (appt.endsAtMs - appt.startsAtMs) },
            `Consulta #${appt.code} remarcada.`,
          )
        }
      />

      <CancelConfirmModal
        appointment={cancelTarget}
        onClose={() => setCancelTarget(null)}
        onConfirm={(appt) => ctrl.handleStatusAction(appt, "cancel")}
      />

      <EncaixeModal
        open={encaixeOpen}
        clinicId={ctrl.clinicId}
        clinicTimeZone={ctrl.boot.clinic.timeZone}
        defaultDateYmd={ctrl.selectedDay}
        professionals={ctrl.boot.professionals}
        services={ctrl.boot.services}
        onClose={() => setEncaixeOpen(false)}
        onCreated={async () => { await ctrl.loadAppointments(); ctrl.showToast("Encaixe registrado com auditoria.", "info"); }}
      />

      <ToastNotice toast={ctrl.toast} onDismiss={() => ctrl.setToast(null)} />
    </div>
  );
}
