"use client";

import { useState } from "react";
import { addDaysToYmd, getZonedParts, type MenuActionId } from "@analu/core/browser";
import { useAgendaController } from "@/hooks/useAgendaController";
import { AgendaHeader } from "./AgendaHeader";
import { AppSidebar } from "./AppSidebar";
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
  if (!ctrl.boot) return <div className="min-h-screen bg-[#F6F4EE] px-6 py-12 text-sm text-[#5B655E]">Carregando agenda...</div>;

  const todayYmd = getZonedParts(Date.now(), ctrl.boot.clinic.timeZone).ymd;

  const handleMenuAction = (appt: AppointmentDTO, action: MenuActionId) => {
    if (action === "reschedule") { setRescheduleTarget(appt); return; }
    if (action === "cancel") { setCancelTarget(appt); return; }
    void ctrl.handleStatusAction(appt, action);
  };

  return (
    <div className="min-h-screen bg-[#F6F4EE] text-[#16211B] lg:flex">
      <AppSidebar
        clinic={ctrl.boot.clinic}
        clinics={ctrl.boot.clinics}
        activeSection={ctrl.activeSection}
        onSelectSection={(section) => ctrl.updateParams({ section: section === "agenda" ? null : "whatsapp" })}
        onClinicChange={(cId) => ctrl.updateParams({ clinic: cId, pro: null })}
      />

      <div className="min-w-0 flex-1">
        <div className={ctrl.activeSection === "agenda" ? "block" : "hidden"}>
          <AgendaHeader
            weekDays={ctrl.weekDays}
            selectedDay={ctrl.selectedDay}
            todayYmd={todayYmd}
            onShiftWeek={(delta) => ctrl.updateParams({ day: addDaysToYmd(ctrl.selectedDay, delta) })}
            onGoToday={() => ctrl.updateParams({ day: todayYmd })}
          />

          <main className="mx-auto max-w-[1440px] space-y-4 px-4 py-5 sm:px-6">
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
                onSelectAppointment={(appt) => setRescheduleTarget(appt)}
              />
            ) : (
              <WeeklyCalendarGrid
                weekDays={ctrl.weekDays}
                appointments={ctrl.appointments}
                services={ctrl.boot.services}
                clinicTimeZone={ctrl.boot.clinic.timeZone}
                displayTimeZone={ctrl.displayTimeZone}
                onSelectAppointment={(appt) => setRescheduleTarget(appt)}
                onLockedAppointmentClick={(appt) =>
                  ctrl.showToast(
                    appt.status === "completed"
                      ? "Consulta já realizada não pode ser movida ou cancelada."
                      : "Consulta cancelada.",
                    "info",
                  )
                }
                onMoveAppointment={(appt, targetMs) =>
                  void ctrl.mutateAppointment(
                    appt.id,
                    { startsAtMs: targetMs },
                    { startsAtMs: targetMs, endsAtMs: targetMs + (appt.endsAtMs - appt.startsAtMs) },
                    "Consulta movida com sucesso.",
                  )
                }
              />
            )}

            <footer className="flex items-center justify-end pt-2 text-xs text-[#5B655E] lg:hidden">
              <a href="/api/docs" className="underline decoration-[#DDD7CB] underline-offset-4 hover:text-[#1D6B52]">
                Documentação da API
              </a>
            </footer>
          </main>
        </div>

        <div className={ctrl.activeSection === "whatsapp" ? "p-4 sm:p-6" : "hidden"}>
          <WhatsAppAgentPanel
            clinicId={ctrl.clinicId}
            clinicTimeZone={ctrl.boot.clinic.timeZone}
            patients={ctrl.boot.patients}
            onMutation={ctrl.loadAppointments}
            onReceiptClick={(r) => { if (r.appointmentId) ctrl.focusAppointment(r.appointmentId, r.startsAtMs); }}
          />
        </div>
      </div>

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
            "Consulta remarcada com sucesso.",
          )
        }
        onCancelAppointment={(appt) => ctrl.handleStatusAction(appt, "cancel")}
        onUncancelAppointment={(appt, newStartsAtMs) =>
          ctrl.mutateAppointment(
            appt.id,
            newStartsAtMs
              ? { status: "awaiting_confirmation", startsAtMs: newStartsAtMs }
              : { status: "awaiting_confirmation" },
            newStartsAtMs
              ? {
                  status: "awaiting_confirmation",
                  startsAtMs: newStartsAtMs,
                  endsAtMs: newStartsAtMs + (appt.endsAtMs - appt.startsAtMs),
                }
              : { status: "awaiting_confirmation" },
            "Consulta reativada na agenda.",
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
        onCreated={async (created) => {
          if (created) {
            ctrl.setAppointments((cur) =>
              [...cur.filter((a) => a.id !== created.id), created].sort((a, b) => a.startsAtMs - b.startsAtMs),
            );
          } else {
            await ctrl.loadAppointments();
          }
          ctrl.showToast("Encaixe registrado na agenda.", "info");
        }}
      />

      <ToastNotice toast={ctrl.toast} onDismiss={() => ctrl.setToast(null)} />
    </div>
  );
}
