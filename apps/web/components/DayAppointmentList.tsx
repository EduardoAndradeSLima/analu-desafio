"use client";

import { Clock, AlertTriangle } from "lucide-react";
import {
  formatTimeInZone,
  getTimeZoneLabel,
  type MenuActionId,
  type Professional,
  type Service,
} from "@analu/core/browser";
import { ActionMenu } from "./ActionMenu";
import { STATUS_LABELS, STATUS_STYLES, type AppointmentDTO } from "@/lib/ui-types";

interface DayAppointmentListProps {
  appointments: AppointmentDTO[];
  professionals: Professional[];
  services: Service[];
  clinicTimeZone: string;
  displayTimeZone: string;
  highlightId: string | null;
  loading: boolean;
  onAction: (appt: AppointmentDTO, action: MenuActionId) => void;
}

export function DayAppointmentList({
  appointments,
  professionals,
  services,
  clinicTimeZone,
  displayTimeZone,
  highlightId,
  loading,
  onAction,
}: DayAppointmentListProps) {
  if (loading) {
    return (
      <div className="rounded-xl border border-[#DDD7CB] bg-white p-8 text-center text-sm text-[#5B655E]">
        Carregando agenda do dia...
      </div>
    );
  }

  if (appointments.length === 0) {
    return (
      <div className="rounded-xl border border-[#DDD7CB] bg-white p-10 text-center">
        <p className="font-serif text-2xl text-[#16211B]">Nenhuma consulta neste recorte</p>
        <p className="mt-1 text-sm text-[#5B655E]">
          Ajuste os filtros acima, troque o dia na faixa semanal ou registre um encaixe.
        </p>
      </div>
    );
  }

  const proMap = new Map(professionals.map((p) => [p.id, p]));
  const svcMap = new Map(services.map((s) => [s.id, s]));
  const tzDiffers = displayTimeZone !== clinicTimeZone;

  return (
    <section aria-label="Consultas do dia" className="overflow-hidden rounded-xl border border-[#DDD7CB] bg-white">
      <div className="divide-y divide-[#EAE5DA]">
        {appointments.map((appt) => {
          const pro = proMap.get(appt.professionalId);
          const svc = svcMap.get(appt.serviceId);
          const startClinic = formatTimeInZone(appt.startsAtMs, clinicTimeZone);
          const endClinic = formatTimeInZone(appt.endsAtMs, clinicTimeZone);
          const startLocal = formatTimeInZone(appt.startsAtMs, displayTimeZone);
          const isHighlighted = highlightId === appt.id || highlightId === appt.code;

          return (
            <article
              key={appt.id}
              data-testid={`appointment-row-${appt.code}`}
              className={`grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2 px-4 py-3.5 transition-colors hover:bg-[#FDFCF9] sm:flex sm:flex-nowrap sm:gap-x-4 ${
                isHighlighted ? "animate-highlight-pulse" : ""
              }`}
            >
              <div className="order-1 sm:w-[106px] sm:shrink-0">
                <div className="tabular-nums font-mono text-sm font-semibold text-[#16211B]">
                  {startClinic}
                  <span className="font-normal text-[#5B655E]">–{endClinic}</span>
                </div>
                {tzDiffers ? (
                  <div className="tabular-nums mt-0.5 flex items-center gap-1 font-mono text-[11px] text-[#1D6B52]">
                    <Clock className="h-3 w-3" aria-hidden="true" />
                    <span>
                      {startLocal} {getTimeZoneLabel(displayTimeZone)}
                    </span>
                  </div>
                ) : (
                  <div className="tabular-nums mt-0.5 font-mono text-[11px] text-[#5B655E]">
                    {svc?.durationMin ?? 30} min
                  </div>
                )}
              </div>

              <div className="order-3 col-span-2 min-w-0 sm:order-2 sm:flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[15px] font-semibold text-[#16211B] sm:truncate">
                    {appt.patientName}
                  </span>
                  {appt.beneficiaryName ? (
                    <span className="rounded bg-[#EAE5DA] px-1.5 py-0.5 text-[11px] font-medium text-[#16211B]">
                      Dep: {appt.beneficiaryName}
                    </span>
                  ) : null}
                  <span className="tabular-nums font-mono text-[11px] text-[#5B655E]">
                    #{appt.code}
                  </span>
                  {appt.isOverride ? (
                    <span
                      title={appt.overrideReason ?? "Encaixe autorizado"}
                      className="inline-flex items-center gap-1 rounded border border-[#9A4D1C]/40 bg-[#9A4D1C]/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#844118]"
                    >
                      <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                      ENC
                    </span>
                  ) : null}
                </div>
                <p className="mt-0.5 text-xs text-[#5B655E] sm:truncate">
                  {pro?.name ?? appt.professionalId} · {svc?.name ?? appt.serviceId}
                  {appt.notes ? ` · ${appt.notes}` : ""}
                </p>
              </div>

              <div className="order-2 ml-auto flex items-center gap-2 sm:order-3 sm:gap-2.5">
                <span
                  className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium sm:py-1 sm:text-xs ${STATUS_STYLES[appt.status]}`}
                >
                  {STATUS_LABELS[appt.status]}
                </span>
                <ActionMenu
                  appointmentCode={appt.code}
                  actions={appt.menuActions}
                  onSelect={(actionId) => onAction(appt, actionId)}
                />
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
