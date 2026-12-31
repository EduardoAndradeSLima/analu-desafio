"use client";

import { useEffect, useRef } from "react";
import { formatShortDatePtBr, formatWeekdayShortPtBr, getDayOfWeekFromYmd } from "@analu/core/browser";

interface WeekDayStripProps {
  weekDays: string[];
  selectedDay: string;
  dayCounts: Record<string, number>;
  todayYmd: string;
  onSelectDay: (ymd: string) => void;
}

export function WeekDayStrip({
  weekDays,
  selectedDay,
  dayCounts,
  todayYmd,
  onSelectDay,
}: WeekDayStripProps) {
  const activeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ behavior: "instant", inline: "center", block: "nearest" });
  }, [selectedDay]);

  return (
    <nav
      aria-label="Dias da semana"
      className="flex gap-1.5 overflow-x-auto pb-1 sm:grid sm:grid-cols-7 sm:overflow-visible sm:pb-0"
    >
      {weekDays.map((ymd) => {
        const isSelected = ymd === selectedDay;
        const isToday = ymd === todayYmd;
        const count = dayCounts[ymd] ?? 0;
        const wd = formatWeekdayShortPtBr(getDayOfWeekFromYmd(ymd));
        return (
          <button
            key={ymd}
            ref={isSelected ? activeRef : undefined}
            type="button"
            onClick={() => onSelectDay(ymd)}
            aria-pressed={isSelected}
            className={`flex min-w-[84px] shrink-0 flex-col items-start rounded-lg border px-2.5 py-2 text-left transition-colors sm:min-w-0 ${
              isSelected
                ? "border-[#1D6B52] bg-[#1D6B52] text-white"
                : "border-[#DDD7CB] bg-white text-[#16211B] hover:border-[#1D6B52]/50 hover:bg-[#FDFCF9]"
            }`}
          >
            <span
              className={`font-mono text-[10px] uppercase tracking-wider whitespace-nowrap ${
                isSelected ? "text-[#E3F2EC]" : "text-[#5B655E]"
              }`}
            >
              {wd}
              {isToday ? " · hoje" : ""}
            </span>
            <div className="mt-1 flex w-full items-baseline justify-between gap-1">
              <span className="tabular-nums text-sm font-semibold whitespace-nowrap">
                {formatShortDatePtBr(ymd)}
              </span>
              <span
                className={`tabular-nums rounded px-1.5 py-0.5 font-mono text-[10px] ${
                  isSelected
                    ? "bg-[#124A38] text-white"
                    : count > 0
                      ? "bg-[#EAE5DA] text-[#16211B]"
                      : "text-[#5B655E]/70"
                }`}
              >
                {count}
              </span>
            </div>
          </button>
        );
      })}
    </nav>
  );
}
