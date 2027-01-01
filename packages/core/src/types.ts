import { z } from "zod";

export const AppointmentStatusSchema = z.enum([
  "awaiting_confirmation",
  "confirmed",
  "cancelled",
  "completed",
  "no_show",
]);
export type AppointmentStatus = z.infer<typeof AppointmentStatusSchema>;

export const MenuActionIdSchema = z.enum([
  "confirm",
  "reschedule",
  "cancel",
  "complete",
  "no_show",
]);
export type MenuActionId = z.infer<typeof MenuActionIdSchema>;

export interface WorkingHoursRule {
  dayOfWeek: number; // 0 = domingo, 1 = segunda, ... 6 = sabado
  startMinute: number; // ex: 480 = 08:00
  endMinute: number; // ex: 1080 = 18:00
}

export interface Clinic {
  id: string;
  name: string;
  city: string;
  timeZone: string;
  slotStepMin: number;
  minNoticeMin: number;
  horizonDays: number;
  address: string;
  phone: string;
  policies: {
    cancellationHours: number;
    lateToleranceMin: number;
    acceptedInsurance: string[];
    privateConsultationPriceBrl: number;
    emergencyGuidance: string;
  };
}

export interface Professional {
  id: string;
  clinicId: string;
  name: string;
  specialty: string;
  registryCode: string;
  workingHours: WorkingHoursRule[];
}

export interface Service {
  id: string;
  clinicId: string;
  name: string;
  durationMin: number;
  priceBrl: number;
  description: string;
}

export interface ScheduleBlock {
  id: string;
  clinicId: string;
  professionalId: string;
  startsAtMs: number;
  endsAtMs: number;
  isFullDay: boolean;
  reason: string;
}

export interface Patient {
  id: string;
  clinicId: string;
  name: string;
  phone: string;
  cpf: string;
  birthDate?: string;
}

export interface Appointment {
  id: string;
  code: string;
  clinicId: string;
  professionalId: string;
  serviceId: string;
  patientId: string;
  patientName: string;
  beneficiaryName: string | null;
  startsAtMs: number;
  endsAtMs: number;
  status: AppointmentStatus;
  notes: string | null;
  isOverride: boolean;
  overrideReason: string | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface OverrideAuditLog {
  id: string;
  appointmentId: string;
  actor: string;
  reason: string;
  violations: SlotViolation[];
  createdAtMs: number;
}

export type SlotViolationCode =
  | "PAST_TIME"
  | "BEFORE_MIN_NOTICE"
  | "BEYOND_HORIZON"
  | "OUTSIDE_WORKING_HOURS"
  | "BLOCKED_FULL_DAY"
  | "BLOCKED_PARTIAL"
  | "SLOT_CONFLICT"
  | "INVALID_DURATION";

export interface SlotViolation {
  code: SlotViolationCode;
  message: string;
}

export interface SlotExplanation {
  startsAtMs: number;
  endsAtMs: number;
  available: boolean;
  violations: SlotViolation[];
}

export interface MenuActionRule {
  id: MenuActionId;
  label: string;
  enabled: boolean;
  reasonIfDisabled: string | null;
  destructive?: boolean;
}

export type ConversationStatus = "active" | "handoff_human" | "resolved";

export interface Conversation {
  id: string;
  clinicId: string;
  patientId: string;
  channel: string;
  status: ConversationStatus;
  handoffReason: string | null;
  handoffAtMs: number | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export type MessageRole = "user" | "assistant" | "staff" | "system" | "tool";

export interface ConversationMessage {
  id: string;
  conversationId: string;
  role: MessageRole;
  content: string;
  toolName: string | null;
  toolPayloadJson: string | null;
  receiptsJson: string | null;
  createdAtMs: number;
}

export interface TurnMutationReceipt {
  action: "BOOK" | "RESCHEDULE" | "CANCEL" | "HANDOFF" | "QUERY";
  ok: boolean;
  appointmentId?: string;
  appointmentCode?: string;
  professionalId?: string;
  professionalName?: string;
  serviceId?: string;
  serviceName?: string;
  beneficiaryName?: string | null;
  startsAtMs?: number;
  endsAtMs?: number;
  errorCode?: string;
  message: string;
}

export const CreateAppointmentInputSchema = z.object({
  clinicId: z.string().min(1),
  professionalId: z.string().min(1),
  serviceId: z.string().min(1),
  patientId: z.string().min(1),
  patientName: z.string().min(2).max(120),
  beneficiaryName: z.string().min(2).max(120).nullable().optional(),
  startsAtMs: z.number().int().positive(),
  notes: z.string().max(400).nullable().optional(),
  isOverride: z.boolean().optional(),
  overrideReason: z.string().max(300).nullable().optional(),
  actor: z.string().min(1).max(80).optional(),
});
export type CreateAppointmentInput = z.infer<typeof CreateAppointmentInputSchema>;

export const UpdateAppointmentInputSchema = z.object({
  status: AppointmentStatusSchema.optional(),
  startsAtMs: z.number().int().positive().optional(),
  professionalId: z.string().min(1).optional(),
  notes: z.string().max(400).nullable().optional(),
  isOverride: z.boolean().optional(),
  overrideReason: z.string().max(300).nullable().optional(),
  actor: z.string().min(1).max(80).optional(),
});
export type UpdateAppointmentInput = z.infer<typeof UpdateAppointmentInputSchema>;
