"use client";

import { CalendarDays, List, Plus, Search } from "lucide-react";
import type { AppointmentStatus, Professional } from "@analu/core/browser";
import { STATUS_LABELS, type AgendaViewMode } from "@/lib/ui-types";

interface FilterBarProps {
  professionals: Professional[];
  selectedPro: string;
  selectedStatus: AppointmentStatus | "all";
  searchQuery: string;
  viewMode: AgendaViewMode;
  onProChange: (proId: string) => void;
  onStatusChange: (status: string) => void;
  onSearchChange: (q: string) => void;
  onViewChange: (view: AgendaViewMode) => void;
  onOpenEncaixe: () => void;
}

export function FilterBar({
  professionals,
  selectedPro,
  selectedStatus,
  searchQuery,
  viewMode,
  onProChange,
  onStatusChange,
  onSearchChange,
  onViewChange,
  onOpenEncaixe,
}: FilterBarProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2.5">
      <div className="flex flex-1 flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1 max-w-xs">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5B655E]"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Buscar paciente ou #AP-xxx"
            aria-label="Buscar paciente ou código"
            className="h-9 w-full rounded-md border border-[#DDD7CB] bg-white pl-8 pr-3 text-sm text-[#16211B] placeholder:text-[#5B655E]/70"
          />
        </div>

        <select
          aria-label="Filtrar por profissional"
          value={selectedPro}
          onChange={(e) => onProChange(e.target.value)}
          className="h-9 w-full rounded-md border border-[#DDD7CB] bg-white px-2.5 text-sm text-[#16211B] sm:w-auto"
        >
          <option value="all">Todos os profissionais</option>
          {professionals.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>

        <select
          aria-label="Filtrar por status"
          value={selectedStatus}
          onChange={(e) => onStatusChange(e.target.value)}
          className="h-9 w-full rounded-md border border-[#DDD7CB] bg-white px-2.5 text-sm text-[#16211B] sm:w-auto"
        >
          <option value="all">Todos os status</option>
          {(Object.keys(STATUS_LABELS) as AppointmentStatus[]).map((st) => (
            <option key={st} value={st}>
              {STATUS_LABELS[st]}
            </option>
          ))}
        </select>
      </div>

      <div className="flex items-center gap-2">
        <div role="group" aria-label="Modo de visualização" className="flex overflow-hidden rounded-md border border-[#DDD7CB] bg-white">
          <button
            type="button"
            onClick={() => onViewChange("list")}
            aria-pressed={viewMode === "list"}
            className={`flex h-9 items-center gap-1.5 px-3 text-xs font-medium ${
              viewMode === "list" ? "bg-[#16211B] text-[#F6F4EE]" : "text-[#16211B] hover:bg-[#F6F4EE]"
            }`}
          >
            <List className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Lista</span>
          </button>
          <button
            type="button"
            onClick={() => onViewChange("grid")}
            aria-pressed={viewMode === "grid"}
            className={`flex h-9 items-center gap-1.5 border-l border-[#DDD7CB] px-3 text-xs font-medium ${
              viewMode === "grid" ? "bg-[#16211B] text-[#F6F4EE]" : "text-[#16211B] hover:bg-[#F6F4EE]"
            }`}
          >
            <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Grade</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onOpenEncaixe}
          className="flex h-9 items-center gap-1.5 rounded-md border border-[#9A4D1C]/40 bg-[#9A4D1C]/10 px-3 text-xs font-semibold text-[#844118] transition-colors hover:bg-[#9A4D1C]/20"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Encaixe</span>
        </button>
      </div>
    </div>
  );
}
