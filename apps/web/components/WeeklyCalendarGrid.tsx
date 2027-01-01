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
  services: Array<{ id: string; name: string }>;
  clinicTimeZone: string;
  displayTimeZone: string;
  onMoveAppointment: (appt: AppointmentDTO, targetStartsAtMs: number) => void;
  onSelectAppointment: (appt: AppointmentDTO) => void;
  onLockedAppointmentClick?: (appt: AppointmentDTO) => void;
}

const START_HOUR = 8;
const END_HOUR = 18;
const HOUR_PX = 68;
const TOTAL_HEIGHT = (END_HOUR - START_HOUR) * HOUR_PX;
const HOURS = Array.from({ length: END_HOUR - START_HOUR }, (_, i) => START_HOUR + i);

function assignLanes(dayAppts: AppointmentDTO[]) {
  const sorted = [...dayAppts].sort((a, b) => a.startsAtMs - b.startsAtMs || a.endsAtMs - b.endsAtMs);
  const items: Array<{ appt: AppointmentDTO; lane: number; laneCount: number }> = [];
  let cluster: typeof items = [];
  let clusterEnd = -1;
  let laneEnds: number[] = [];

  const flush = () => {
    for (const c of cluster) c.laneCount = laneEnds.length || 1;
    items.push(...cluster);
    cluster = [];
    laneEnds = [];
  };

  for (const appt of sorted) {
    if (cluster.length > 0 && appt.startsAtMs >= clusterEnd) flush();
    let lane = laneEnds.findIndex((end) => end <= appt.startsAtMs);
    if (lane === -1) { lane = laneEnds.length; laneEnds.push(appt.endsAtMs); }
    else laneEnds[lane] = appt.endsAtMs;
    clusterEnd = Math.max(clusterEnd, appt.endsAtMs);
    cluster.push({ appt, lane, laneCount: 1 });
  }
  if (cluster.length > 0) flush();
  return items;
}

export function WeeklyCalendarGrid({
  weekDays,
  appointments,
  services,
  clinicTimeZone,
  displayTimeZone,
  onMoveAppointment,
  onSelectAppointment,
  onLockedAppointmentClick,
}: WeeklyCalendarGridProps) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [hoverCell, setHoverCell] = useState<string | null>(null);
  const svcMap = new Map(services.map((s) => [s.id, s.name]));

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
    <section aria-label="Grade semanal arrastável" className="overflow-x-auto rounded-xl border border-[#DDD7CB] bg-white">
      <div className="min-w-[860px]">
        <div className="grid grid-cols-[54px_repeat(7,1fr)] border-b border-[#DDD7CB] bg-[#F6F4EE]/60">
          <div className="px-2 py-2.5 text-[11px] font-medium text-[#5B655E]">Hora</div>
          {weekDays.map((ymd) => {
            const dow = getDayOfWeekFromYmd(ymd);
            const isSunday = dow === 0;
            return (
              <div key={ymd} className={`border-l border-[#EAE5DA] px-2 py-2 ${isSunday ? "bg-[#EAE5DA]/45" : ""}`}>
                <div className="text-[11px] font-medium text-[#5B655E]">{formatWeekdayShortPtBr(dow)}</div>
                <div className="tabular-nums text-xs font-semibold text-[#16211B]">{formatShortDatePtBr(ymd)}</div>
                {isSunday ? <div className="text-[10px] text-[#5B655E]">Sem expediente</div> : null}
              </div>
            );
          })}
        </div>

        <div className="grid grid-cols-[54px_repeat(7,1fr)]">
          <div className="divide-y divide-[#EAE5DA]" style={{ height: TOTAL_HEIGHT }}>
            {HOURS.map((h) => (
              <div key={h} style={{ height: HOUR_PX }} className="tabular-nums px-1.5 pt-1 text-[11px] text-[#5B655E]">
                {String(h).padStart(2, "0")}:00
              </div>
            ))}
          </div>

          {weekDays.map((ymd) => {
            const isSunday = getDayOfWeekFromYmd(ymd) === 0;
            const laned = assignLanes(appointments.filter((a) => getZonedParts(a.startsAtMs, clinicTimeZone).ymd === ymd));
            return (
              <div key={ymd} className={`relative border-l border-[#EAE5DA] ${isSunday ? "bg-[#EAE5DA]/25" : "bg-white"}`} style={{ height: TOTAL_HEIGHT }}>
                {HOURS.map((h) => {
                  const key = `${ymd}-${h}`;
                  return (
                    <div
                      key={key} data-testid={`grid-cell-${ymd}-${String(h).padStart(2, "0")}`} style={{ height: HOUR_PX }}
                      onDragOver={(ev) => { ev.preventDefault(); setHoverCell(key); }}
                      onDragLeave={() => setHoverCell((cur) => (cur === key ? null : cur))}
                      onDrop={(ev) => handleDrop(ymd, h, ev)}
                      className={`border-b border-[#EAE5DA] transition-colors ${hoverCell === key ? "bg-[#1D6B52]/12 ring-1 ring-inset ring-[#1D6B52]/40" : ""}`}
                    />
                  );
                })}

                {laned.map(({ appt, lane, laneCount }) => {
                  const z = getZonedParts(appt.startsAtMs, clinicTimeZone);
                  const durMin = Math.max(15, (appt.endsAtMs - appt.startsAtMs) / 60_000);
                  const top = Math.max(2, Math.min(((z.minuteOfDay - START_HOUR * 60) / 60) * HOUR_PX, TOTAL_HEIGHT - 28));
                  const height = Math.max(24, Math.min((durMin / 60) * HOUR_PX - 2, TOTAL_HEIGHT - top));
                  const canDrag = appt.status !== "cancelled" && appt.status !== "completed";
                  const canOpen = appt.status !== "completed";
                  const widthPct = 100 / laneCount;
                  const startLabel = formatTimeInZone(appt.startsAtMs, displayTimeZone);
                  const endLabel = formatTimeInZone(appt.endsAtMs, displayTimeZone);
                  const svcName = svcMap.get(appt.serviceId) ?? appt.serviceId;
                  const firstName = appt.patientName.split(" ")[0] ?? appt.patientName;
                  const lockedReason =
                    appt.status === "completed"
                      ? "Realizada"
                      : appt.status === "cancelled"
                        ? "Cancelada"
                        : null;
                  const tooltip = `${appt.patientName} · ${startLabel}–${endLabel} · ${svcName}${
                    appt.status === "completed"
                      ? " (Realizada — não pode ser movida)"
                      : appt.status === "cancelled"
                        ? " (Cancelada — clique para descancelar)"
                        : ""
                  }`;
                  const activateCard = () => {
                    if (canOpen) onSelectAppointment(appt);
                    else onLockedAppointmentClick?.(appt);
                  };
                  return (
                    <div
                      key={appt.id}
                      role="button"
                      tabIndex={0}
                      aria-disabled={!canOpen}
                      draggable={canDrag}
                      data-testid={`grid-card-${appt.code}`}
                      title={tooltip}
                      onDragStart={(ev) => {
                        if (!canDrag) {
                          ev.preventDefault();
                          return;
                        }
                        setDraggingId(appt.id);
                        ev.dataTransfer.setData("text/plain", appt.id);
                        ev.dataTransfer.effectAllowed = "move";
                      }}
                      onDragEnd={() => {
                        setDraggingId(null);
                        setHoverCell(null);
                      }}
                      onClick={activateCard}
                      onKeyDown={(ev) => {
                        if (ev.key === "Enter" || ev.key === " ") {
                          ev.preventDefault();
                          activateCard();
                        }
                      }}
                      style={{
                        top,
                        height,
                        left: `calc(${lane * widthPct}% + 2px)`,
                        width: `calc(${widthPct}% - 4px)`,
                      }}
                      aria-label={`${appt.patientName}, ${startLabel}${
                        appt.status === "completed"
                          ? ", Realizada, bloqueada para mover"
                          : appt.status === "cancelled"
                            ? ", Cancelada. Clique para descancelar."
                            : ". Clique para gerenciar ou arraste para mover."
                      }`}
                      className={`absolute select-none overflow-hidden rounded border px-1.5 py-0.5 text-left text-[10px] leading-tight transition-opacity ${
                        STATUS_STYLES[appt.status]
                      } ${
                        canDrag
                          ? "cursor-grab hover:ring-1 hover:ring-[#1D6B52] active:cursor-grabbing"
                          : canOpen
                            ? "cursor-pointer opacity-80 hover:opacity-100 hover:ring-1 hover:ring-[#5B655E]/50"
                            : "cursor-not-allowed opacity-75"
                      } ${draggingId === appt.id ? "opacity-40" : ""} ${
                        draggingId ? "pointer-events-none" : ""
                      }`}
                    >
                      {height < 28 && laneCount === 1 ? (
                        <div className="truncate text-[10px] font-medium">
                          <span className="tabular-nums font-semibold">{startLabel}</span> ·{" "}
                          <span className={`text-[#16211B] ${appt.status === "cancelled" ? "line-through" : ""}`}>
                            {firstName}
                          </span>
                          {lockedReason ? (
                            <span className="ml-1 text-[9px] font-medium text-[#49524C]">· {lockedReason}</span>
                          ) : null}
                        </div>
                      ) : (
                        <>
                          <div className="truncate tabular-nums text-[10px] font-semibold">
                            {startLabel}
                            {lockedReason ? (
                              <span className="ml-1 font-medium text-[#49524C]">· {lockedReason}</span>
                            ) : null}
                          </div>
                          {height >= 28 ? (
                            <div
                              className={`truncate text-[11px] font-medium text-[#16211B] ${
                                appt.status === "cancelled" ? "line-through" : ""
                              }`}
                            >
                              {appt.patientName}
                            </div>
                          ) : null}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
