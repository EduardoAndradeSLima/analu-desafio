"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";

interface AgendaHeaderProps {
  weekDays: string[];
  selectedDay: string;
  todayYmd: string;
  onShiftWeek: (deltaDays: number) => void;
  onGoToday: () => void;
}

const MONTHS_PT = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

function formatDayMonth(ymd: string): string {
  const [, m, d] = ymd.split("-").map(Number);
  return `${String(d).padStart(2, "0")} ${MONTHS_PT[(m ?? 1) - 1] ?? ""}`;
}

function formatWeekRange(weekDays: string[]): string {
  if (weekDays.length < 7) return "";
  return `${formatDayMonth(weekDays[0]!)} – ${formatDayMonth(weekDays[6]!)}`;
}

export function AgendaHeader({
  weekDays,
  selectedDay,
  todayYmd,
  onShiftWeek,
  onGoToday,
}: AgendaHeaderProps) {
  const isTodaySelected = selectedDay === todayYmd;

  return (
    <header className="border-b border-[#DDD7CB] bg-[#F6F4EE]/95 px-4 py-4 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-serif text-3xl leading-none tracking-[-0.02em] text-[#16211B]">
          Agenda
        </h2>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center overflow-hidden rounded-md border border-[#DDD7CB] bg-white">
            <button
              type="button"
              onClick={() => onShiftWeek(-7)}
              aria-label="Semana anterior"
              className="flex h-9 w-9 items-center justify-center text-[#16211B] hover:bg-[#F6F4EE]"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <span
              data-testid="week-range-label"
              className="flex h-9 items-center border-x border-[#DDD7CB] px-3 text-xs font-medium tabular-nums text-[#16211B] whitespace-nowrap"
            >
              {formatWeekRange(weekDays)}
            </span>
            <button
              type="button"
              onClick={() => onShiftWeek(7)}
              aria-label="Próxima semana"
              className="flex h-9 w-9 items-center justify-center text-[#16211B] hover:bg-[#F6F4EE]"
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <button
            type="button"
            onClick={onGoToday}
            disabled={isTodaySelected}
            className={`h-9 rounded-md border px-3 text-xs font-semibold transition-colors ${
              isTodaySelected
                ? "border-[#DDD7CB] bg-[#EAE5DA]/60 text-[#5B655E]"
                : "border-[#1D6B52] bg-white text-[#1D6B52] hover:bg-[#1D6B52]/8"
            }`}
          >
            Hoje
          </button>
        </div>
      </div>
    </header>
  );
}
