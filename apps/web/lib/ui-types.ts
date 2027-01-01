import type {
  Appointment,
  AppointmentStatus,
  Clinic,
  MenuActionRule,
  Patient,
  Professional,
  ScheduleBlock,
  Service,
  TurnMutationReceipt,
} from "@analu/core/browser";

export interface AppointmentDTO extends Appointment {
  menuActions: MenuActionRule[];
}

export interface ContextDiffDTO {
  conversationId: string;
  naiveTokens: number;
  optimizedTokens: number;
  reductionPct: number;
  prefixTokens: number;
  droppedByPause: number;
  droppedByBudget: number;
  compressedToolMessages: number;
  optimizedPreview: string;
}

export interface InboxConversationDTO {
  id: string;
  clinicId: string;
  patientId: string;
  patientName: string;
  patientPhone: string;
  status: "active" | "handoff_human" | "resolved";
  handoffReason: string | null;
  awaitingHumanReply?: boolean;
  updatedAtMs: number;
  lastMessage: { role: "user" | "assistant" | "staff" | "system"; content: string; createdAtMs: number } | null;
}

export interface ChatBubble {
  id: string;
  role: "user" | "assistant" | "staff" | "system";
  content: string;
  receipts?: TurnMutationReceipt[];
  pending?: boolean;
  createdAtMs: number;
}

export type AgendaViewMode = "list" | "grid";

export const STATUS_LABELS: Record<AppointmentStatus, string> = {
  awaiting_confirmation: "Aguardando",
  confirmed: "Confirmada",
  cancelled: "Cancelada",
  completed: "Realizada",
  no_show: "Não compareceu",
};

export const STATUS_STYLES: Record<AppointmentStatus, string> = {
  awaiting_confirmation: "border-[#9A4D1C]/30 bg-[#9A4D1C]/10 text-[#844118]",
  confirmed: "border-[#1D6B52]/30 bg-[#1D6B52]/10 text-[#175742]",
  cancelled: "border-[#5B655E]/30 bg-[#5B655E]/10 text-[#49524C]",
  completed: "border-[#16211B]/20 bg-[#EAE5DA] text-[#16211B]",
  no_show: "border-[#8E3B33]/30 bg-[#8E3B33]/10 text-[#7A312A]",
};

export const RECEIPT_ACTION_LABELS: Record<TurnMutationReceipt["action"], string> = {
  BOOK: "Agendada",
  RESCHEDULE: "Remarcada",
  CANCEL: "Cancelada",
  HANDOFF: "Transferida",
  QUERY: "Consulta",
};

export interface BootstrapData {
  clinic: Clinic;
  clinics: Clinic[];
  professionals: Professional[];
  services: Service[];
  blocks: ScheduleBlock[];
  patients: Patient[];
}
