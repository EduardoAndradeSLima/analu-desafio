"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { formatTimeInZone, type Patient } from "@analu/core/browser";
import type { InboxConversationDTO } from "@/lib/ui-types";

export type InboxFilter = "all" | "handoff_human" | "active";

interface WhatsAppInboxListProps {
  conversations: InboxConversationDTO[];
  patients: Patient[];
  selectedId: string | null;
  filter: InboxFilter;
  clinicTimeZone: string;
  onFilterChange: (filter: InboxFilter) => void;
  onSelect: (convId: string) => void;
  onStartNew: (patientId: string) => void;
}

const FILTER_TABS: Array<{ id: InboxFilter; label: string }> = [
  { id: "all", label: "Todas" },
  { id: "handoff_human", label: "Equipe" },
  { id: "active", label: "Assistente" },
];

export function WhatsAppInboxList({
  conversations,
  patients,
  selectedId,
  filter,
  clinicTimeZone,
  onFilterChange,
  onSelect,
  onStartNew,
}: WhatsAppInboxListProps) {
  const [creating, setCreating] = useState(false);

  const visible = conversations.filter((c) => {
    if (filter === "all") return true;
    return c.status === filter;
  });

  const existingPatIds = new Set(conversations.map((c) => c.patientId));
  const availablePatients = patients.filter((p) => !existingPatIds.has(p.id));

  return (
    <div className="flex flex-col border-b border-[#DDD7CB] bg-[#F6F4EE]/55 md:min-h-0 md:border-b-0 md:border-r">
      <div className="border-b border-[#EAE5DA] px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-serif text-xl leading-none text-[#16211B]">Conversas</h2>
          {availablePatients.length > 0 ? (
            <button
              type="button"
              onClick={() => setCreating((v) => !v)}
              aria-expanded={creating}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-[#DDD7CB] bg-white px-2 text-[11px] font-medium text-[#16211B] hover:bg-[#EAE5DA]/60"
            >
              <Plus className="h-3 w-3" aria-hidden="true" />
              <span>Nova</span>
            </button>
          ) : null}
        </div>

        <div role="tablist" aria-label="Filtrar conversas" className="mt-2.5 grid grid-cols-3 gap-1 rounded-md border border-[#DDD7CB] bg-white p-0.5">
          {FILTER_TABS.map((t) => {
            const active = filter === t.id;
            return (
              <button
                key={t.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => onFilterChange(t.id)}
                className={`rounded px-1.5 py-1 text-[11px] font-medium transition-colors ${
                  active ? "bg-[#16211B] text-[#F6F4EE]" : "text-[#5B655E] hover:text-[#16211B]"
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        {creating && availablePatients.length > 0 ? (
          <select
            aria-label="Selecionar paciente para nova conversa"
            defaultValue=""
            onChange={(e) => {
              if (!e.target.value) return;
              onStartNew(e.target.value);
              setCreating(false);
            }}
            className="mt-2 h-8 w-full rounded-md border border-[#DDD7CB] bg-white px-2 text-xs text-[#16211B]"
          >
            <option value="">Escolher paciente...</option>
            {availablePatients.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        ) : null}
      </div>

      <div className="flex gap-1 overflow-x-auto p-2 md:flex-1 md:flex-col md:overflow-y-auto md:overflow-x-hidden">
        {visible.length === 0 ? (
          <p className="px-2 py-6 text-center text-xs text-[#5B655E]">Nenhuma conversa neste filtro.</p>
        ) : (
          visible.map((c) => {
            const isSelected = c.id === selectedId;
            const timeLabel = c.lastMessage ? formatTimeInZone(c.lastMessage.createdAtMs, clinicTimeZone) : "";
            const needsReply = c.status === "handoff_human" && (c.awaitingHumanReply ?? true);
            const statusText = needsReply
              ? "Aguardando resposta"
              : c.status === "handoff_human"
                ? "Com a equipe"
                : "Com a assistente";
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => onSelect(c.id)}
                className={`min-w-[200px] shrink-0 rounded-md px-3 py-2.5 text-left transition-colors md:w-full md:min-w-0 ${
                  isSelected ? "bg-[#1D6B52] text-white" : "text-[#16211B] hover:bg-[#EAE5DA]/75"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    {needsReply ? (
                      <span
                        aria-hidden="true"
                        data-testid={`pending-dot-${c.id}`}
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          isSelected ? "bg-[#F5D0A9] ring-2 ring-white/35" : "bg-[#B8541A]"
                        }`}
                      />
                    ) : null}
                    <span className="truncate text-xs font-semibold">{c.patientName}</span>
                  </div>
                  <span className={`shrink-0 text-[10px] tabular-nums ${isSelected ? "text-[#E3F2EC]" : "text-[#5B655E]"}`}>
                    {timeLabel}
                  </span>
                </div>
                <p className={`mt-0.5 truncate text-[11px] ${isSelected ? "text-[#E3F2EC]" : "text-[#5B655E]"}`}>
                  {c.lastMessage?.content ?? "Sem mensagens ainda"}
                </p>
                <p className={`mt-1 text-[10px] font-medium ${isSelected ? "text-white" : c.status === "handoff_human" ? "text-[#844118]" : "text-[#49524C]"}`}>
                  {statusText}
                </p>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
