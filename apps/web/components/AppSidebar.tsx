"use client";

import { Calendar, MessageSquare } from "lucide-react";
import type { Clinic } from "@analu/core/browser";

export type AppSection = "agenda" | "whatsapp";

interface AppSidebarProps {
  clinic: Clinic;
  clinics: Clinic[];
  activeSection: AppSection;
  onSelectSection: (section: AppSection) => void;
  onClinicChange: (clinicId: string) => void;
}

export function AppSidebar({
  clinic,
  clinics,
  activeSection,
  onSelectSection,
  onClinicChange,
}: AppSidebarProps) {
  const navItems: Array<{ id: AppSection; label: string; icon: typeof Calendar }> = [
    { id: "agenda", label: "Agenda", icon: Calendar },
    { id: "whatsapp", label: "WhatsApp", icon: MessageSquare },
  ];

  return (
    <aside className="flex flex-col border-b border-[#DDD7CB] bg-[#EFECE4] px-4 py-3 lg:min-h-screen lg:w-60 lg:shrink-0 lg:justify-between lg:border-b-0 lg:border-r lg:px-4 lg:py-5">
      <div className="space-y-3 lg:space-y-5">
        <div className="flex items-center justify-between gap-3 lg:block lg:space-y-3">
          <h1 className="font-serif text-2xl leading-none tracking-[-0.02em] text-[#16211B]">
            Clínica Analu
          </h1>
          <select
            aria-label="Selecionar unidade da clínica"
            value={clinic.id}
            onChange={(e) => onClinicChange(e.target.value)}
            className="h-9 max-w-[165px] rounded-md border border-[#DDD7CB] bg-white px-2.5 text-xs font-medium text-[#16211B] lg:w-full lg:max-w-none"
          >
            {clinics.map((c) => (
              <option key={c.id} value={c.id}>
                {c.city}
              </option>
            ))}
          </select>
        </div>

        <nav aria-label="Navegação principal" className="grid grid-cols-2 gap-1.5 lg:flex lg:flex-col">
          {navItems.map(({ id, label, icon: Icon }) => {
            const isActive = activeSection === id;
            return (
              <button
                key={id}
                type="button"
                aria-current={isActive ? "page" : undefined}
                onClick={() => onSelectSection(id)}
                className={`flex h-9 items-center justify-center gap-2 rounded-md px-3 text-sm font-medium transition-colors lg:justify-start ${
                  isActive
                    ? "bg-[#16211B] text-[#F6F4EE]"
                    : "text-[#16211B] hover:bg-[#E4DFD4]"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="hidden border-t border-[#DDD7CB] pt-4 lg:block">
        <a
          href="/api/docs"
          className="text-xs text-[#5B655E] underline decoration-[#CFC8BA] underline-offset-4 hover:text-[#1D6B52]"
        >
          Documentação da API
        </a>
      </div>
    </aside>
  );
}
