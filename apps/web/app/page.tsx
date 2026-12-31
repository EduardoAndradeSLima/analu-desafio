import { Suspense } from "react";
import { AgendaShell } from "@/components/AgendaShell";

export default function HomePage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#F6F4EE] px-6 py-10 text-sm text-[#5B655E]">
          Carregando agenda clinica...
        </div>
      }
    >
      <AgendaShell />
    </Suspense>
  );
}
