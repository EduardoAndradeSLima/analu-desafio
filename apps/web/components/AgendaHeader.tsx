"use client";

import { ChevronLeft, ChevronRight, Globe, MessageSquare } from "lucide-react";
import { getTimeZoneLabel, type Clinic } from "@analu/core/browser";

interface AgendaHeaderProps {
  clinic: Clinic;
  clinics: Clinic[];
  weekDays: string[];
  selectedDay: string;
  todayYmd: string;
  useLocalTz: boolean;
  browserTz: string;
  panelOpen: boolean;
  onShiftWeek: (deltaDays: number) => void;
  onGoToday: () => void;
  onClinicChange: (clinicId: string) => void;
  onToggleTz: () => void;
  onTogglePanel: () => void;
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

function shortZoneCode(tz: string): string {
  if (tz === "America/Sao_Paulo") return "BRT";
  if (tz === "America/Manaus") return "AMT";
  if (tz === "America/New_York") return "ET";
  if (tz === "UTC") return "UTC";
  return tz;
}

export function AgendaHeader({
  clinic,
  clinics,
  weekDays,
  selectedDay,
  todayYmd,
  useLocalTz,
  browserTz,
  panelOpen,
  onShiftWeek,
  onGoToday,
  onClinicChange,
  onToggleTz,
  onTogglePanel,
}: AgendaHeaderProps) {
  const isTodaySelected = selectedDay === todayYmd;

  return (
    <header className="border-b border-[#DDD7CB] bg-[#F6F4EE]/95 px-4 py-4 sm:px-6">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-serif text-3xl leading-none tracking-[-0.02em] text-[#16211B] sm:text-[2.15rem]">
            Clínica Analu
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Selecionar unidade da clínica"
            value={clinic.id}
            onChange={(e) => onClinicChange(e.target.value)}
            className="h-9 rounded-md border border-[#DDD7CB] bg-white px-2.5 text-xs font-medium text-[#16211B]"
          >
            {clinics.map((c) => (
              <option key={c.id} value={c.id}>
                {c.city} · {shortZoneCode(c.timeZone)}
              </option>
            ))}
          </select>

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

          <button
            type="button"
            onClick={onToggleTz}
            aria-pressed={useLocalTz}
            className={`flex h-9 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors ${
              useLocalTz
                ? "border-[#1D6B52] bg-[#1D6B52]/10 text-[#175742]"
                : "border-[#DDD7CB] bg-white text-[#16211B] hover:bg-[#F6F4EE]"
            }`}
          >
            <Globe className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="tabular-nums">
              {useLocalTz ? `Local (${getTimeZoneLabel(browserTz)})` : `Clínica (${shortZoneCode(clinic.timeZone)})`}
            </span>
          </button>

          <button
            type="button"
            onClick={onTogglePanel}
            aria-expanded={panelOpen}
            className={`flex h-9 items-center gap-1.5 rounded-md border px-3 text-xs font-semibold transition-colors ${
              panelOpen
                ? "border-[#16211B] bg-[#16211B] text-[#F6F4EE]"
                : "border-[#1D6B52] bg-[#1D6B52] text-white hover:bg-[#175742]"
            }`}
          >
            <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
            <span>WhatsApp</span>
          </button>
        </div>
      </div>
    </header>
  );
}
