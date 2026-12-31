import type { Appointment, MenuActionRule } from "./types.js";

/**
 * Exact business matrix for the appointment action menu:
 * - confirm: status === "awaiting_confirmation" && startsAtMs > nowMs
 * - reschedule: status !== "cancelled" && status !== "completed"
 * - cancel: status !== "cancelled" && status !== "completed"
 * - complete: startsAtMs <= nowMs && (awaiting_confirmation || confirmed)
 * - no_show: startsAtMs <= nowMs && (awaiting_confirmation || confirmed)
 */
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
        status !== "awaiting_confirmation"
          ? "Disponivel apenas para consultas aguardando confirmacao"
          : "Nao e possivel confirmar um horario que ja iniciou",
    },
    {
      id: "reschedule",
      label: "Remarcar",
      enabled: !isClosed,
      reasonIfDisabled:
        status === "cancelled"
          ? "Consulta cancelada nao pode ser remarcada"
          : "Consulta ja realizada nao pode ser remarcada",
    },
    {
      id: "cancel",
      label: "Cancelar",
      enabled: !isClosed,
      destructive: true,
      reasonIfDisabled:
        status === "cancelled"
          ? "Consulta ja esta cancelada"
          : "Consulta ja realizada nao pode ser cancelada",
    },
    {
      id: "complete",
      label: "Realizada",
      enabled: isStartedOrPast && isOpen,
      reasonIfDisabled: !isOpen
        ? "Disponivel apenas para consultas aguardando ou confirmadas"
        : "So pode ser marcada apos o inicio do horario",
    },
    {
      id: "no_show",
      label: "Nao compareceu",
      enabled: isStartedOrPast && isOpen,
      destructive: true,
      reasonIfDisabled: !isOpen
        ? "Disponivel apenas para consultas aguardando ou confirmadas"
        : "So pode ser registrada apos o inicio do horario",
    },
  ];
}
