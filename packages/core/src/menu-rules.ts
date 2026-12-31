import type { Appointment, MenuActionRule } from "./types.js";

export function getAppointmentMenuActions(
  appointment: Pick<Appointment, "status" | "startsAtMs">,
  nowMs: number,
): MenuActionRule[] {
  const { status, startsAtMs } = appointment;
  const isFuture = startsAtMs > nowMs;
  const isStartedOrPast = startsAtMs <= nowMs;
  const isClosed = status === "cancelled" || status === "completed";
  const isOpen = status === "awaiting_confirmation" || status === "confirmed";

  return [
    {
      id: "confirm",
      label: "Confirmar",
      enabled: status === "awaiting_confirmation" && isFuture,
      reasonIfDisabled:
        status === "completed"
          ? "Finalizada"
          : status === "cancelled"
            ? "Cancelada"
            : status === "confirmed"
              ? "Confirmada"
              : "Já passou",
    },
    {
      id: "reschedule",
      label: "Remarcar",
      enabled: !isClosed,
      reasonIfDisabled: status === "cancelled" ? "Cancelada" : "Finalizada",
    },
    {
      id: "cancel",
      label: "Cancelar",
      enabled: !isClosed,
      destructive: true,
      reasonIfDisabled: status === "cancelled" ? "Cancelada" : "Finalizada",
    },
    {
      id: "complete",
      label: "Realizada",
      enabled: isStartedOrPast && isOpen,
      reasonIfDisabled: status === "completed" ? "Finalizada" : !isOpen ? "Indisponível" : "Futura",
    },
    {
      id: "no_show",
      label: "Não compareceu",
      enabled: isStartedOrPast && isOpen,
      destructive: true,
      reasonIfDisabled: status === "completed" ? "Finalizada" : !isOpen ? "Indisponível" : "Futura",
    },
  ];
}
