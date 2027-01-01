"use client";

import { useCallback } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { AppointmentStatus, MenuActionId } from "@analu/core/browser";
import type { AppointmentDTO } from "@/lib/ui-types";

export interface ToastState {
  message: string;
  tone: "ok" | "error" | "info";
}

interface UseAgendaMutationsInput {
  appointments: AppointmentDTO[];
  setAppointments: Dispatch<SetStateAction<AppointmentDTO[]>>;
  simulateFail: boolean;
  loadAppointments: () => Promise<void>;
  showToast: (message: string, tone?: ToastState["tone"]) => void;
}

export function useAgendaMutations({
  appointments,
  setAppointments,
  simulateFail,
  loadAppointments,
  showToast,
}: UseAgendaMutationsInput) {
  const shouldFailNow = useCallback(() => simulateFail && Math.random() < 0.15, [simulateFail]);

  const mutateAppointment = useCallback(
    async (
      id: string,
      patch: Record<string, unknown>,
      optimisticPatch?: Partial<AppointmentDTO>,
      successMsg = "Agenda atualizada.",
    ): Promise<{ ok: boolean; error?: string }> => {
      const snapshot = appointments.find((a) => a.id === id);
      if (optimisticPatch) {
        setAppointments((cur) => cur.map((a) => (a.id === id ? { ...a, ...optimisticPatch } : a)));
      }
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (shouldFailNow()) headers["x-simulate-failure"] = "1";
      const syncAppointment = snapshot
        ? (({ menuActions: _ignored, ...rest }) => rest)(snapshot)
        : undefined;

      try {
        const res = await fetch(`/api/appointments/${id}`, {
          method: "PATCH",
          headers,
          body: JSON.stringify(syncAppointment ? { ...patch, syncAppointment } : patch),
        });
        if (!res.ok) {
          // Surgical rollback by id so concurrent updates on other rows are preserved
          if (snapshot) {
            setAppointments((cur) => cur.map((a) => (a.id === id ? snapshot : a)));
          }
          const err = (await res.json().catch(() => ({}))) as { message?: string };
          const message = err.message ?? "Alteração revertida.";
          showToast(message, "error");
          return { ok: false, error: message };
        }
        const data = (await res.json().catch(() => ({}))) as { appointment?: AppointmentDTO };
        if (data.appointment) {
          const updated = data.appointment;
          setAppointments((cur) => cur.map((a) => (a.id === id ? updated : a)));
        } else {
          await loadAppointments();
        }
        showToast(successMsg, "ok");
        return { ok: true };
      } catch {
        if (snapshot) {
          setAppointments((cur) => cur.map((a) => (a.id === id ? snapshot : a)));
        }
        const message = "Falha de conexão — alteração revertida.";
        showToast(message, "error");
        return { ok: false, error: message };
      }
    },
    [appointments, loadAppointments, setAppointments, shouldFailNow, showToast],
  );

  const handleStatusAction = useCallback(
    async (appt: AppointmentDTO, action: MenuActionId) => {
      const map: Partial<Record<MenuActionId, { status: AppointmentStatus; msg: string }>> = {
        confirm: { status: "confirmed", msg: "Consulta confirmada." },
        cancel: { status: "cancelled", msg: "Consulta cancelada." },
        complete: { status: "completed", msg: "Consulta marcada como realizada." },
        no_show: { status: "no_show", msg: "Falta registrada." },
      };
      const spec = map[action];
      if (!spec) return { ok: false, error: "Ação inválida." };
      return mutateAppointment(appt.id, { status: spec.status }, { status: spec.status }, spec.msg);
    },
    [mutateAppointment],
  );

  return { mutateAppointment, handleStatusAction };
}
