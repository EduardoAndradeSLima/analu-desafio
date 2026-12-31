"use client";

import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import type { ContextDiffDTO } from "@/lib/ui-types";

interface ContextDiffViewProps {
  clinicId: string;
  conversationId: string | null;
}

export function ContextDiffView({ clinicId, conversationId }: ContextDiffViewProps) {
  const [diff, setDiff] = useState<ContextDiffDTO | null>(null);
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    const qs = new URLSearchParams({ clinicId });
    if (conversationId) qs.set("conversationId", conversationId);
    fetch(`/api/eval/context-diff?${qs.toString()}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d: ContextDiffDTO) => {
        setDiff(d);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clinicId, conversationId]);

  if (loading || !diff) {
    return <p className="p-4 text-xs text-[#5B655E]">Calculando comparativo real de tokens...</p>;
  }

  return (
    <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-3.5 text-xs">
      <div className="flex items-center justify-between">
        <span className="font-mono text-[10px] uppercase tracking-wider text-[#5B655E]">
          buildContext vs naive
        </span>
        <button
          type="button"
          onClick={load}
          aria-label="Recalcular comparativo de contexto"
          className="inline-flex items-center gap-1 rounded border border-[#DDD7CB] bg-white px-2 py-1 text-[11px] font-medium text-[#16211B] hover:bg-[#F6F4EE]"
        >
          <RefreshCw className="h-3 w-3" aria-hidden="true" />
          <span>Atualizar</span>
        </button>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-lg border border-[#DDD7CB] bg-[#F6F4EE] p-2.5">
          <div className="font-mono text-[10px] text-[#5B655E]">Naive</div>
          <div className="tabular-nums mt-0.5 font-mono text-base font-semibold text-[#8E3B33]">
            {diff.naiveTokens}
          </div>
        </div>
        <div className="rounded-lg border border-[#1D6B52]/35 bg-[#F2F8F5] p-2.5">
          <div className="font-mono text-[10px] text-[#175742]">Otimizado</div>
          <div className="tabular-nums mt-0.5 font-mono text-base font-semibold text-[#175742]">
            {diff.optimizedTokens}
          </div>
        </div>
        <div className="rounded-lg border border-[#DDD7CB] bg-white p-2.5">
          <div className="font-mono text-[10px] text-[#5B655E]">Redução</div>
          <div className="tabular-nums mt-0.5 font-mono text-base font-semibold text-[#16211B]">
            -{diff.reductionPct}%
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px] text-[#5B655E]">
        <div className="rounded border border-[#EAE5DA] bg-white px-2 py-1.5">
          Prefixo cache: <strong className="tabular-nums text-[#16211B]">{diff.prefixTokens} tok</strong>
        </div>
        <div className="rounded border border-[#EAE5DA] bg-white px-2 py-1.5">
          Corte &gt;24h: <strong className="tabular-nums text-[#16211B]">{diff.droppedByPause} msg</strong>
        </div>
        <div className="rounded border border-[#EAE5DA] bg-white px-2 py-1.5">
          Corte budget: <strong className="tabular-nums text-[#16211B]">{diff.droppedByBudget} msg</strong>
        </div>
        <div className="rounded border border-[#EAE5DA] bg-white px-2 py-1.5">
          Tools comprimidas: <strong className="tabular-nums text-[#16211B]">{diff.compressedToolMessages}</strong>
        </div>
      </div>

      <div>
        <div className="mb-1 font-mono text-[10px] uppercase tracking-wider text-[#5B655E]">
          Prompt montado (preview)
        </div>
        <pre className="max-h-72 overflow-auto rounded-lg border border-[#DDD7CB] bg-[#16211B] p-2.5 font-mono text-[10px] leading-relaxed text-[#F6F4EE] whitespace-pre-wrap">
          {diff.optimizedPreview}
        </pre>
      </div>
    </div>
  );
}
