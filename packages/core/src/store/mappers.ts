import type {
  Appointment,
  AppointmentStatus,
  Clinic,
  Conversation,
  ConversationMessage,
  ConversationStatus,
  MessageRole,
  OverrideAuditLog,
  Patient,
  Professional,
  ScheduleBlock,
  Service,
  SlotViolation,
} from "../types.js";

export function mapClinic(row: Record<string, unknown>): Clinic {
  return {
    id: String(row.id),
    name: String(row.name),
    city: String(row.city),
    timeZone: String(row.time_zone),
    slotStepMin: Number(row.slot_step_min),
    minNoticeMin: Number(row.min_notice_min),
    horizonDays: Number(row.horizon_days),
    address: String(row.address),
    phone: String(row.phone),
    policies: JSON.parse(String(row.policies_json)) as Clinic["policies"],
  };
}

export function mapProfessional(row: Record<string, unknown>): Professional {
  return {
    id: String(row.id),
    clinicId: String(row.clinic_id),
    name: String(row.name),
    specialty: String(row.specialty),
    registryCode: String(row.registry_code),
    workingHours: JSON.parse(String(row.working_hours_json)) as Professional["workingHours"],
  };
}

export function mapService(row: Record<string, unknown>): Service {
  return {
    id: String(row.id),
    clinicId: String(row.clinic_id),
    name: String(row.name),
    durationMin: Number(row.duration_min),
    priceBrl: Number(row.price_brl),
    description: String(row.description),
  };
}

export function mapBlock(row: Record<string, unknown>): ScheduleBlock {
  return {
    id: String(row.id),
    clinicId: String(row.clinic_id),
    professionalId: String(row.professional_id),
    startsAtMs: Number(row.starts_at_ms),
    endsAtMs: Number(row.ends_at_ms),
    isFullDay: Number(row.is_full_day) === 1,
    reason: String(row.reason),
  };
}

export function mapPatient(row: Record<string, unknown>): Patient {
  return {
    id: String(row.id),
    clinicId: String(row.clinic_id),
    name: String(row.name),
    phone: String(row.phone),
    cpf: String(row.cpf),
    birthDate: row.birth_date ? String(row.birth_date) : undefined,
  };
}

export function mapAppointment(row: Record<string, unknown>): Appointment {
  return {
    id: String(row.id),
    code: String(row.code),
    clinicId: String(row.clinic_id),
    professionalId: String(row.professional_id),
    serviceId: String(row.service_id),
    patientId: String(row.patient_id),
    patientName: String(row.patient_name),
    beneficiaryName: row.beneficiary_name ? String(row.beneficiary_name) : null,
    startsAtMs: Number(row.starts_at_ms),
    endsAtMs: Number(row.ends_at_ms),
    status: String(row.status) as AppointmentStatus,
    notes: row.notes ? String(row.notes) : null,
    isOverride: Number(row.is_override) === 1,
    overrideReason: row.override_reason ? String(row.override_reason) : null,
    createdAtMs: Number(row.created_at_ms),
    updatedAtMs: Number(row.updated_at_ms),
  };
}

export function mapOverrideLog(row: Record<string, unknown>): OverrideAuditLog {
  return {
    id: String(row.id),
    appointmentId: String(row.appointment_id),
    actor: String(row.actor),
    reason: String(row.reason),
    violations: JSON.parse(String(row.violations_json)) as SlotViolation[],
    createdAtMs: Number(row.created_at_ms),
  };
}

export function mapConversation(row: Record<string, unknown>): Conversation {
  return {
    id: String(row.id),
    clinicId: String(row.clinic_id),
    patientId: String(row.patient_id),
    channel: String(row.channel),
    status: String(row.status) as ConversationStatus,
    handoffReason: row.handoff_reason ? String(row.handoff_reason) : null,
    handoffAtMs: row.handoff_at_ms ? Number(row.handoff_at_ms) : null,
    createdAtMs: Number(row.created_at_ms),
    updatedAtMs: Number(row.updated_at_ms),
  };
}

export function mapMessage(row: Record<string, unknown>): ConversationMessage {
  return {
    id: String(row.id),
    conversationId: String(row.conversation_id),
    role: String(row.role) as MessageRole,
    content: String(row.content),
    toolName: row.tool_name ? String(row.tool_name) : null,
    toolPayloadJson: row.tool_payload_json ? String(row.tool_payload_json) : null,
    receiptsJson: row.receipts_json ? String(row.receipts_json) : null,
    createdAtMs: Number(row.created_at_ms),
  };
}
