"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  addDaysToYmd,
  getDayBoundsUtcMs,
  getZonedParts,
  type AppointmentStatus,
} from "@analu/core/browser";
import type { AgendaViewMode, AppointmentDTO, BootstrapData } from "@/lib/ui-types";
import { useAgendaMutations, type ToastState } from "./useAgendaMutations";

export type { ToastState };

function getMondayOfWeek(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dow = new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay();
  return addDaysToYmd(ymd, dow === 0 ? -6 : 1 - dow);
}

export function useAgendaController() {
  const sp = useSearchParams();
  const [urlSearch, setUrlSearch] = useState(() => sp.toString());
  useEffect(() => { setUrlSearch(sp.toString()); }, [sp]);
  const currentParams = useMemo(() => new URLSearchParams(urlSearch), [urlSearch]);

  const [boot, setBoot] = useState<BootstrapData | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [appointments, setAppointments] = useState<AppointmentDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [simulateFail, setSimulateFail] = useState(false);
  const [useLocalTz, setUseLocalTz] = useState(false);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [browserTz, setBrowserTz] = useState("UTC");

  const clinicId = currentParams.get("clinic") || "clinic-sp";
  const clinicTz = boot?.clinic.id === clinicId ? boot.clinic.timeZone : clinicId === "clinic-mao" ? "America/Manaus" : "America/Sao_Paulo";
  const defaultToday = useMemo(() => getZonedParts(Date.now(), clinicTz).ymd, [clinicTz]);
  const selectedDay = currentParams.get("day") || defaultToday;
  const selectedPro = currentParams.get("pro") || "all";
  const selectedStatus = (currentParams.get("status") || "all") as AppointmentStatus | "all";
  const searchQuery = currentParams.get("q") || "";
  const viewMode = (currentParams.get("view") === "grid" ? "grid" : "list") as AgendaViewMode;

  const toastTimerRef = useRef<number | null>(null);
  const apptAbortRef = useRef<AbortController | null>(null);
  const apptReqIdRef = useRef(0);

  useEffect(() => {
    try { setBrowserTz(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"); } catch { setBrowserTz("UTC"); }
  }, []);

  const showToast = useCallback((message: string, tone: ToastState["tone"] = "ok") => {
    setToast({ message, tone });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 4200);
  }, []);

  const updateParams = useCallback((patch: Record<string, string | null>) => {
    const base = typeof window !== "undefined" ? window.location.search : "";
    const next = new URLSearchParams(base);
    for (const [k, v] of Object.entries(patch)) {
      if (!v || v === "all") next.delete(k);
      else next.set(k, v);
    }
    const qs = next.toString();
    setUrlSearch(qs);
    if (typeof window !== "undefined") window.history.replaceState(null, "", qs ? `/?${qs}` : "/");
  }, []);

  const weekStartYmd = useMemo(() => getMondayOfWeek(selectedDay), [selectedDay]);
  const weekDays = useMemo(() => Array.from({ length: 7 }, (_, i) => addDaysToYmd(weekStartYmd, i)), [weekStartYmd]);

  const loadBootstrap = useCallback(async () => {
    setBootError(null);
    const controller = new AbortController();
    try {
      const [cR, pR, sR, bR, ptR] = await Promise.all([
        fetch(`/api/clinic?clinicId=${clinicId}`, { signal: controller.signal }),
        fetch(`/api/professionals?clinicId=${clinicId}`, { signal: controller.signal }),
        fetch(`/api/services?clinicId=${clinicId}`, { signal: controller.signal }),
        fetch(`/api/blocks?clinicId=${clinicId}`, { signal: controller.signal }),
        fetch(`/api/patients?clinicId=${clinicId}`, { signal: controller.signal }),
      ]);
      if (!cR.ok || !pR.ok || !sR.ok) throw new Error("Não foi possível carregar os dados da clínica.");
      const [c, p, s, b, pt] = await Promise.all([cR.json(), pR.json(), sR.json(), bR.json(), ptR.json()]);
      setBoot({ clinic: c.clinic, clinics: c.clinics, professionals: p.professionals, services: s.services, blocks: b.blocks, patients: pt.patients });
    } catch (err) {
      if ((err as { name?: string }).name === "AbortError") return;
      setBootError(err instanceof Error ? err.message : "Erro ao inicializar a agenda.");
    }
    return () => controller.abort();
  }, [clinicId]);

  const loadAppointments = useCallback(async () => {
    if (!boot || boot.clinic.id !== clinicId) return;
    apptAbortRef.current?.abort();
    const controller = new AbortController();
    apptAbortRef.current = controller;
    const reqId = ++apptReqIdRef.current;

    const fromBounds = getDayBoundsUtcMs(weekDays[0]!, boot.clinic.timeZone);
    const toBounds = getDayBoundsUtcMs(weekDays[6]!, boot.clinic.timeZone);
    const qs = new URLSearchParams({ clinicId, fromMs: String(fromBounds.startMs), toMs: String(toBounds.endMs) });
    if (selectedPro !== "all") qs.set("professionalId", selectedPro);
    if (selectedStatus !== "all") qs.set("status", selectedStatus);
    if (searchQuery.trim()) qs.set("q", searchQuery.trim());

    try {
      const res = await fetch(`/api/appointments?${qs.toString()}`, { cache: "no-store", signal: controller.signal });
      if (!res.ok) throw new Error("Erro ao consultar agenda.");
      const data = (await res.json()) as { appointments: AppointmentDTO[] };
      if (reqId === apptReqIdRef.current) {
        setAppointments(data.appointments ?? []);
        setLoading(false);
      }
    } catch (err) {
      if ((err as { name?: string }).name === "AbortError") return;
      if (reqId === apptReqIdRef.current) {
        setLoading(false);
        showToast("Falha ao atualizar a agenda.", "error");
      }
    }
  }, [boot, clinicId, searchQuery, selectedPro, selectedStatus, showToast, weekDays]);

  useEffect(() => { void loadBootstrap(); }, [loadBootstrap]);
  useEffect(() => { void loadAppointments(); }, [loadAppointments]);

  const { mutateAppointment, handleStatusAction } = useAgendaMutations({
    appointments, setAppointments, simulateFail, loadAppointments, showToast,
  });

  const focusAppointment = useCallback((apptId: string, startsAtMs?: number) => {
    if (startsAtMs && boot) {
      updateParams({ day: getZonedParts(startsAtMs, boot.clinic.timeZone).ymd, view: "list", pro: null, status: null, q: null });
    }
    setHighlightId(apptId);
    window.setTimeout(() => setHighlightId((cur) => (cur === apptId ? null : cur)), 2600);
  }, [boot, updateParams]);

  const displayTimeZone = useLocalTz ? browserTz : boot?.clinic.timeZone ?? clinicTz;
  const dayCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    if (!boot) return counts;
    for (const day of weekDays) counts[day] = 0;
    for (const a of appointments) {
      const ymd = getZonedParts(a.startsAtMs, boot.clinic.timeZone).ymd;
      counts[ymd] = (counts[ymd] ?? 0) + 1;
    }
    return counts;
  }, [appointments, boot, weekDays]);

  const dayAppointments = useMemo(() => {
    if (!boot) return [];
    return appointments.filter((a) => getZonedParts(a.startsAtMs, boot.clinic.timeZone).ymd === selectedDay);
  }, [appointments, boot, selectedDay]);

  return {
    boot, bootError, loadBootstrap, clinicId, appointments, dayAppointments, dayCounts, weekDays,
    selectedDay, selectedPro, selectedStatus, searchQuery, viewMode, loading, simulateFail, setSimulateFail,
    useLocalTz, setUseLocalTz, browserTz, displayTimeZone, highlightId, toast, setToast, showToast,
    updateParams, loadAppointments, mutateAppointment, handleStatusAction, focusAppointment,
  };
}
