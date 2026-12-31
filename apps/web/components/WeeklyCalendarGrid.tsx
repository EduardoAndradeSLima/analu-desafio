"use client";

import { useState } from "react";
import {
  formatShortDatePtBr,
  formatTimeInZone,
  formatWeekdayShortPtBr,
  getDayOfWeekFromYmd,
  getZonedParts,
  localDateTimeToUtcMs,
} from "@analu/core/browser";
import { STATUS_STYLES, type AppointmentDTO } from "@/lib/ui-types";

interface WeeklyCalendarGridProps {
  weekDays: string[];
  appointments: AppointmentDTO[];
  clinicTimeZone: string;
  onMoveAppointment: (appt: AppointmentDTO, targetStartsAtMs: number) => void;
}

const HOURS = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17];

export function WeeklyCalendarGrid({
  weekDays,
  appointments,
  clinicTimeZone,
  onMoveAppointment,
}: WeeklyCalendarGridProps) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [hoverCell, setHoverCell] = useState<string | null>(null);

  const visibleDays = weekDays.slice(0, 6); // Seg..Sab

  const handleDrop = (dayYmd: string, hour: number, ev: React.DragEvent) => {
    ev.preventDefault();
    setHoverCell(null);
    const apptId = ev.dataTransfer.getData("text/plain") || draggingId;
    setDraggingId(null);
    if (!apptId) return;
    const appt = appointments.find((a) => a.id === apptId);
    if (!appt || appt.status === "cancelled" || appt.status === "completed") return;
    const targetMs = localDateTimeToUtcMs(dayYmd, hour, 0, clinicTimeZone);
    if (targetMs === appt.startsAtMs) return;
    onMoveAppointment(appt, targetMs);
  };

  return (
    <section
      aria-label="Grade semanal arrastavel"
      className="overflow-x-auto rounded-xl border border-[#DDD7CB] bg-white"
    >
      <div className="min-w-[760px]">
        <div className="grid grid-cols-[64px_repeat(6,1fr)] border-b border-[#DDD7CB] bg-[#F6F4EE]/60">
          <div className="px-2 py-2.5 font-mono text-[10px] uppercase tracking-wider text-[#5B655E]">
            Hora
          </div>
          {visibleDays.map((ymd) => (
            <div key={ymd} className="border-l border-[#EAE5DA] px-2.5 py-2">
              <div className="font-mono text-[10px] uppercase tracking-wider text-[#5B655E]">
                {formatWeekdayShortPtBr(getDayOfWeekFromYmd(ymd))}
              </div>
              <div className="tabular-nums text-xs font-semibold text-[#16211B]">
                {formatShortDatePtBr(ymd)}
              </div>
            </div>
          ))}
        </div>

        <div className="divide-y divide-[#EAE5DA]">
          {HOURS.map((hour) => (
            <div key={hour} className="grid grid-cols-[64px_repeat(6,1fr)]">
              <div className="tabular-nums px-2 py-2.5 font-mono text-xs text-[#5B655E]">
                {String(hour).padStart(2, "0")}:00
              </div>
              {visibleDays.map((ymd) => {
                const cellKey = `${ymd}-${hour}`;
                const cellAppts = appointments.filter((a) => {
                  const z = getZonedParts(a.startsAtMs, clinicTimeZone);
                  return z.ymd === ymd && z.hour === hour;
                });
                const isOver = hoverCell === cellKey;

                return (
                  <div
                    key={cellKey}
                    data-testid={`grid-cell-${ymd}-${String(hour).padStart(2, "0")}`}
                    onDragOver={(ev) => {
                      ev.preventDefault();
                      setHoverCell(cellKey);
                    }}
                    onDragLeave={() => setHoverCell((cur) => (cur === cellKey ? null : cur))}
                    onDrop={(ev) => handleDrop(ymd, hour, ev)}
                    className={`min-h-[62px] border-l border-[#EAE5DA] p-1 transition-colors ${
                      isOver ? "bg-[#1D6B52]/12 ring-1 ring-inset ring-[#1D6B52]/40" : "bg-white"
                    }`}
                  >
                    <div className="flex flex-col gap-1">
                      {cellAppts.map((appt) => {
                        const canDrag = appt.status !== "cancelled" && appt.status !== "completed";
                        return (
                          <div
                            key={appt.id}
                            draggable={canDrag}
                            data-testid={`grid-card-${appt.code}`}
                            onDragStart={(ev) => {
                              setDraggingId(appt.id);
                              ev.dataTransfer.setData("text/plain", appt.id);
                              ev.dataTransfer.effectAllowed = "move";
                            }}
                            onDragEnd={() => {
                              setDraggingId(null);
                              setHoverCell(null);
                            }}
                            className={`rounded border px-1.5 py-1 text-[11px] leading-tight ${STATUS_STYLES[appt.status]} ${
                              canDrag ? "cursor-grab active:cursor-grabbing" : "opacity-65"
                            } ${draggingId === appt.id ? "opacity-40" : ""}`}
                          >
                            <div className="flex items-center justify-between gap-1 font-mono text-[10px]">
                              <span className="tabular-nums font-semibold">
                                {formatTimeInZone(appt.startsAtMs, clinicTimeZone)}
                              </span>
                              <span>#{appt.code}</span>
                            </div>
                            <div className="truncate font-sans font-medium text-[#16211B]">
                              {appt.patientName}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
