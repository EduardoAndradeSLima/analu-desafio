"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  addDaysToYmd,
  getDayBoundsUtcMs,
  getZonedParts,
  type AppointmentStatus,
  type MenuActionId,
} from "@analu/core/browser";
import type { AgendaViewMode, AppointmentDTO, BootstrapData } from "@/lib/ui-types";

export interface ToastState {
  message: string;
  tone: "ok" | "error" | "info";
}

function getMondayOfWeek(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  const dow = dt.getUTCDay();
  const delta = dow === 0 ? -6 : 1 - dow;
  return addDaysToYmd(ymd, delta);
}

export function useAgendaController() {
  const sp = useSearchParams();
  const [urlSearch, setUrlSearch] = useState(() => sp.toString());

  useEffect(() => {
    setUrlSearch(sp.toString());
  }, [sp]);

  const currentParams = useMemo(() => new URLSearchParams(urlSearch), [urlSearch]);

  const [boot, setBoot] = useState<BootstrapData | null>(null);
  const [appointments, setAppointments] = useState<AppointmentDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [simulateFail, setSimulateFail] = useState(false);
  const [useLocalTz, setUseLocalTz] = useState(false);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [browserTz, setBrowserTz] = useState("UTC");

  const defaultToday = useMemo(() => getZonedParts(Date.now(), "America/Sao_Paulo").ymd, []);
  const selectedDay = currentParams.get("day") || defaultToday;
  const selectedPro = currentParams.get("pro") || "all";
  const selectedStatus = (currentParams.get("status") || "all") as AppointmentStatus | "all";
  const searchQuery = currentParams.get("q") || "";
  const viewMode = (currentParams.get("view") === "grid" ? "grid" : "list") as AgendaViewMode;
  const clinicId = currentParams.get("clinic") || "clinic-sp";

  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    try {
      setBrowserTz(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
    } catch {
      setBrowserTz("UTC");
    }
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
    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", qs ? `/?${qs}` : "/");
    }
  }, []);

  const weekStartYmd = useMemo(() => getMondayOfWeek(selectedDay), [selectedDay]);
  const weekDays = useMemo(
    () => Array.from({ length: 7 }, (_, i) => addDaysToYmd(weekStartYmd, i)),
    [weekStartYmd],
  );

  const loadBootstrap = useCallback(async () => {
    const [clinicRes, proRes, svcRes, blkRes, patRes] = await Promise.all([
      fetch(`/api/clinic?clinicId=${clinicId}`),
      fetch(`/api/professionals?clinicId=${clinicId}`),
      fetch(`/api/services?clinicId=${clinicId}`),
      fetch(`/api/blocks?clinicId=${clinicId}`),
      fetch(`/api/patients?clinicId=${clinicId}`),
    ]);
    const [c, p, s, b, pt] = await Promise.all([
      clinicRes.json(),
      proRes.json(),
      svcRes.json(),
      blkRes.json(),
      patRes.json(),
    ]);
    setBoot({
      clinic: c.clinic,
      clinics: c.clinics,
      professionals: p.professionals,
      services: s.services,
      blocks: b.blocks,
      patients: pt.patients,
    });
  }, [clinicId]);

  const loadAppointments = useCallback(async () => {
    if (!boot) return;
    const fromBounds = getDayBoundsUtcMs(weekDays[0]!, boot.clinic.timeZone);
    const toBounds = getDayBoundsUtcMs(weekDays[6]!, boot.clinic.timeZone);
    const qs = new URLSearchParams({
      clinicId,
      fromMs: String(fromBounds.startMs),
      toMs: String(toBounds.endMs),
    });
    if (selectedPro !== "all") qs.set("professionalId", selectedPro);
    if (selectedStatus !== "all") qs.set("status", selectedStatus);
    if (searchQuery.trim()) qs.set("q", searchQuery.trim());
    const res = await fetch(`/api/appointments?${qs.toString()}`, { cache: "no-store" });
    const data = (await res.json()) as { appointments: AppointmentDTO[] };
    setAppointments(data.appointments ?? []);
    setLoading(false);
  }, [boot, clinicId, searchQuery, selectedPro, selectedStatus, weekDays]);

  useEffect(() => {
    void loadBootstrap();
  }, [loadBootstrap]);

  useEffect(() => {
    void loadAppointments();
  }, [loadAppointments]);

  const shouldFailNow = useCallback(() => simulateFail && Math.random() < 0.15, [simulateFail]);

  const mutateAppointment = useCallback(
    async (
      id: string,
      patch: Record<string, unknown>,
      optimisticPatch?: Partial<AppointmentDTO>,
      successMsg = "Agenda atualizada.",
    ) => {
      const prev = appointments;
      if (optimisticPatch) {
        setAppointments((cur) => cur.map((a) => (a.id === id ? { ...a, ...optimisticPatch } : a)));
      }
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (shouldFailNow()) headers["x-simulate-failure"] = "1";
      const res = await fetch(`/api/appointments/${id}`, {
        method: "PATCH",
        headers,
        body: JSON.stringify(patch),
      });
      if (!res.ok) {
        setAppointments(prev);
        const err = (await res.json().catch(() => ({ message: "Falha ao atualizar consulta." }))) as {
          message?: string;
        };
        showToast(err.message ?? "Alteracao revertida.", "error");
        return false;
      }
      await loadAppointments();
      showToast(successMsg, "ok");
      return true;
    },
    [appointments, loadAppointments, shouldFailNow, showToast],
  );

  const handleStatusAction = useCallback(
    async (appt: AppointmentDTO, action: MenuActionId) => {
      const map: Partial<Record<MenuActionId, { status: AppointmentStatus; msg: string }>> = {
        confirm: { status: "confirmed", msg: `Consulta #${appt.code} confirmada.` },
        cancel: { status: "cancelled", msg: `Consulta #${appt.code} cancelada.` },
        complete: { status: "completed", msg: `Consulta #${appt.code} marcada como realizada.` },
        no_show: { status: "no_show", msg: `Falta registrada para #${appt.code}.` },
      };
      const spec = map[action];
      if (!spec) return false;
      return mutateAppointment(appt.id, { status: spec.status }, { status: spec.status }, spec.msg);
    },
    [mutateAppointment],
  );

  const focusAppointment = useCallback(
    (apptId: string, startsAtMs?: number) => {
      if (startsAtMs && boot) {
        const targetDay = getZonedParts(startsAtMs, boot.clinic.timeZone).ymd;
        updateParams({ day: targetDay, view: "list", pro: null, status: null, q: null });
      }
      setHighlightId(apptId);
      window.setTimeout(() => setHighlightId((cur) => (cur === apptId ? null : cur)), 2600);
    },
    [boot, updateParams],
  );

  const displayTimeZone = useLocalTz ? browserTz : boot?.clinic.timeZone ?? "America/Sao_Paulo";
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
    boot,
    clinicId,
    appointments,
    dayAppointments,
    dayCounts,
    weekDays,
    selectedDay,
    selectedPro,
    selectedStatus,
    searchQuery,
    viewMode,
    loading,
    simulateFail,
    setSimulateFail,
    useLocalTz,
    setUseLocalTz,
    browserTz,
    displayTimeZone,
    highlightId,
    toast,
    setToast,
    showToast,
    updateParams,
    loadAppointments,
    mutateAppointment,
    handleStatusAction,
    focusAppointment,
  };
}
