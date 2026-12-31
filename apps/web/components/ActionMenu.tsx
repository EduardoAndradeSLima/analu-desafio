"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal } from "lucide-react";
import type { MenuActionId, MenuActionRule } from "@analu/core/browser";

interface ActionMenuProps {
  appointmentCode: string;
  actions: MenuActionRule[];
  onSelect: (actionId: MenuActionId) => void;
}

export function ActionMenu({ appointmentCode, actions, onSelect }: ActionMenuProps) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [coords, setCoords] = useState({ top: -9999, left: -9999, flipped: false });

  const triggerId = useId();
  const menuId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const pendingEdge = useRef<"first" | "last">("first");
  const wasOpenRef = useRef(false);

  useEffect(() => { setMounted(true); }, []);

  const enabledIndices = useCallback(
    () => actions.map((a, i) => (a.enabled ? i : -1)).filter((i) => i >= 0),
    [actions],
  );

  const closeMenu = useCallback((returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) window.requestAnimationFrame(() => triggerRef.current?.focus());
  }, []);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current || !menuRef.current) {
      wasOpenRef.current = false;
      return;
    }
    const t = triggerRef.current.getBoundingClientRect();
    const m = menuRef.current.getBoundingClientRect();
    const gap = 6;
    const flipped = window.innerHeight - t.bottom < m.height + gap + 8 && t.top > m.height + gap;
    const top = Math.max(8, Math.min(flipped ? t.top - m.height - gap : t.bottom + gap, window.innerHeight - m.height - 8));
    const left = Math.max(8, Math.min(t.right - m.width, window.innerWidth - m.width - 8));
    setCoords({ top, left, flipped });

    // Move focus only on false -> true transition so parent re-renders never steal focus
    if (!wasOpenRef.current) {
      wasOpenRef.current = true;
      const enabled = enabledIndices();
      if (enabled.length === 0) {
        menuRef.current.focus();
      } else {
        const target = pendingEdge.current === "first" ? enabled[0]! : enabled[enabled.length - 1]!;
        itemRefs.current[target]?.focus();
      }
    }
  }, [open, enabledIndices]);

  useEffect(() => {
    if (!open) return;
    const onDown = (ev: MouseEvent) => {
      const node = ev.target as Node;
      if (menuRef.current?.contains(node) || triggerRef.current?.contains(node)) return;
      closeMenu(false);
    };
    const onViewport = (ev: Event) => {
      if (ev.type === "scroll" && menuRef.current?.contains(ev.target as Node)) return;
      if (ev.type === "scroll") {
        const t = ev.target;
        if (t instanceof HTMLElement && !t.contains(triggerRef.current)) return;
      }
      closeMenu(false);
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("scroll", onViewport, true);
    window.addEventListener("resize", onViewport);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("scroll", onViewport, true);
      window.removeEventListener("resize", onViewport);
    };
  }, [open, closeMenu]);

  const onTriggerKeyDown = (ev: React.KeyboardEvent<HTMLButtonElement>) => {
    if (ev.key === "Escape" && open) { ev.preventDefault(); closeMenu(true); }
    else if (ev.key === "ArrowDown" || ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); pendingEdge.current = "first"; setOpen(true); }
    else if (ev.key === "ArrowUp") { ev.preventDefault(); pendingEdge.current = "last"; setOpen(true); }
  };

  const moveFocusRelativeToTrigger = (backward: boolean) => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const selector = 'a[href],button:not([disabled]),select:not([disabled]),input:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
    const focusables = Array.from(document.querySelectorAll<HTMLElement>(selector)).filter(
      (el) => !menuRef.current?.contains(el) && el.offsetParent !== null,
    );
    const idx = focusables.indexOf(trigger);
    const target = idx >= 0 ? focusables[backward ? idx - 1 : idx + 1] : undefined;
    (target ?? trigger).focus();
  };

  const onMenuKeyDown = (ev: React.KeyboardEvent<HTMLDivElement>) => {
    if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); closeMenu(true); return; }
    // Trap-safe portal Tab: close menu and continue focus flow relative to trigger button
    if (ev.key === "Tab") {
      ev.preventDefault();
      setOpen(false);
      moveFocusRelativeToTrigger(ev.shiftKey);
      return;
    }
    const enabled = enabledIndices();
    if (enabled.length === 0) return;
    const curPos = enabled.indexOf(itemRefs.current.findIndex((el) => el === document.activeElement));
    if (ev.key === "ArrowDown") { ev.preventDefault(); itemRefs.current[enabled[(curPos + 1) % enabled.length]!]?.focus(); }
    else if (ev.key === "ArrowUp") { ev.preventDefault(); itemRefs.current[enabled[(curPos - 1 + enabled.length) % enabled.length]!]?.focus(); }
    else if (ev.key === "Home") { ev.preventDefault(); itemRefs.current[enabled[0]!]?.focus(); }
    else if (ev.key === "End") { ev.preventDefault(); itemRefs.current[enabled[enabled.length - 1]!]?.focus(); }
  };

  return (
    <>
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`Ações da consulta ${appointmentCode}`}
        onClick={() => { pendingEdge.current = "first"; setOpen((v) => !v); }}
        onKeyDown={onTriggerKeyDown}
        className="flex h-10 w-10 items-center justify-center rounded-md border border-[#DDD7CB] bg-white text-[#16211B] transition-colors hover:bg-[#F6F4EE]"
      >
        <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
      </button>
      {mounted && open
        ? createPortal(
            <div
              ref={menuRef}
              id={menuId}
              role="menu"
              tabIndex={-1}
              aria-labelledby={triggerId}
              data-flipped={coords.flipped ? "true" : "false"}
              onKeyDown={onMenuKeyDown}
              style={{ top: coords.top, left: coords.left }}
              className="fixed z-50 min-w-[230px] rounded-lg border border-[#DDD7CB] bg-white p-1.5 shadow-lg focus:outline-2 focus:outline-[#1D6B52]"
            >
              {actions.map((action, idx) => (
                <button
                  key={action.id}
                  ref={(el) => { itemRefs.current[idx] = el; }}
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  aria-disabled={action.enabled ? undefined : "true"}
                  title={action.enabled ? undefined : action.reasonIfDisabled ?? undefined}
                  onClick={(ev) => {
                    ev.preventDefault();
                    if (!action.enabled) return;
                    closeMenu(true);
                    onSelect(action.id);
                  }}
                  className={`flex w-full items-center justify-between gap-3 rounded-md px-3 py-2 text-left text-sm transition-colors ${
                    !action.enabled
                      ? "cursor-not-allowed text-[#5B655E]/80"
                      : action.destructive
                        ? "text-[#8E3B33] hover:bg-[#8E3B33]/10 focus:bg-[#8E3B33]/10"
                        : "text-[#16211B] hover:bg-[#F6F4EE] focus:bg-[#F6F4EE]"
                  }`}
                >
                  <span>{action.label}</span>
                  {!action.enabled ? (
                    <span className="font-mono text-[10px] text-[#5B655E]/80">{action.reasonIfDisabled}</span>
                  ) : null}
                </button>
              ))}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
