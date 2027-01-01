import {
  DomainError,
  formatShortDatePtBr,
  formatTimeInZone,
  getZonedParts,
  listAvailableSlots,
  localDateTimeToUtcMs,
  type AnaluStore,
  type TurnMutationReceipt,
} from "@analu/core";
import {
  scanNextAvailableDays,
  type AlternativeProAvailability,
  type NextAvailableDay,
} from "./clinic-info.js";
import {
  CancelarConsultaSchema,
  ListarHorariosSchema,
  MarcarConsultaSchema,
  RemarcarConsultaSchema,
  TransferirHumanoSchema,
  type ToolName,
} from "./tool-schemas.js";

export { TOOL_NAMES, type ToolName } from "./tool-schemas.js";

export interface ToolCallRequest {
  name: ToolName;
  args: Record<string, unknown>;
}

export interface ToolExecutionContext {
  store: AnaluStore;
  clinicId: string;
  conversationId: string;
  patientId: string;
  patientName: string;
  nowMs: number;
}

export interface ToolExecutionResult {
  name: ToolName;
  ok: boolean;
  data: Record<string, unknown>;
  receipt: TurnMutationReceipt | null;
}

export function resolveSlotUtcMs(dateYmd: string, timeHm: string, timeZone: string): number {
  const [h, m] = timeHm.split(":").map(Number);
  return localDateTimeToUtcMs(dateYmd, h ?? 9, m ?? 0, timeZone);
}

const ACTION_BY_TOOL: Record<ToolName, TurnMutationReceipt["action"]> = {
  listar_horarios: "QUERY",
  listar_minhas_consultas: "QUERY",
  marcar_consulta: "BOOK",
  remarcar_consulta: "RESCHEDULE",
  cancelar_consulta: "CANCEL",
  transferir_para_humano: "HANDOFF",
};

export function executeTool(call: ToolCallRequest, ctx: ToolExecutionContext): ToolExecutionResult {
  const { store, clinicId, conversationId, patientId, patientName, nowMs } = ctx;
  const clinic = store.getClinic(clinicId);
  const pros = store.getProfessionals(clinicId);
  const services = store.getServices(clinicId);

  try {
    if (call.name === "listar_horarios") {
      const parsed = ListarHorariosSchema.parse(call.args);
      const pro = pros.find((p) => p.id === parsed.professionalId) ?? pros[0]!;
      const svc = services.find((s) => s.id === parsed.serviceId) ?? services.find((s) => s.durationMin === 30) ?? services[0]!;
      const blocks = store.getBlocks(clinicId);
      const proAppts = store.getAppointments({ clinicId, professionalId: pro.id });
      const rawSlots = listAvailableSlots({
        clinic, professional: pro, service: svc, dateYmd: parsed.dateYmd, nowMs,
        blocks,
        appointments: proAppts,
      });
      const filtered = parsed.period
        ? rawSlots.filter((s) => (parsed.period === "morning" ? getZonedParts(s.startsAtMs, clinic.timeZone).hour < 12 : getZonedParts(s.startsAtMs, clinic.timeZone).hour >= 12))
        : rawSlots;
      const slots = filtered.map((s) => ({ startsAtMs: s.startsAtMs, endsAtMs: s.endsAtMs, label: formatTimeInZone(s.startsAtMs, clinic.timeZone) }));

      let nextAvailableDays: NextAvailableDay[] = [];
      let alternativeProfessionals: AlternativeProAvailability[] = [];
      if (slots.length === 0) {
        nextAvailableDays = scanNextAvailableDays({
          clinic,
          professional: pro,
          service: svc,
          afterYmd: parsed.dateYmd,
          nowMs,
          blocks,
          appointments: proAppts,
          maxResults: 3,
          maxScanDays: 10,
        });
        for (const other of pros) {
          if (other.id === pro.id) continue;
          const otherAppts = store.getAppointments({ clinicId, professionalId: other.id });
          const otherDays = scanNextAvailableDays({
            clinic,
            professional: other,
            service: svc,
            afterYmd: parsed.dateYmd,
            nowMs,
            blocks,
            appointments: otherAppts,
            maxResults: 1,
            maxScanDays: 5,
            includeStart: true,
          });
          if (otherDays[0]) {
            alternativeProfessionals.push({
              professionalId: other.id,
              professionalName: other.name,
              specialty: other.specialty,
              dateYmd: otherDays[0].dateYmd,
              dateLabel: otherDays[0].dateLabel,
              weekdayLabel: otherDays[0].weekdayLabel,
              sampleSlots: otherDays[0].sampleSlots,
            });
          }
        }
      }

      const msg = `${slots.length} horário(s) livre(s) em ${formatShortDatePtBr(parsed.dateYmd)} com ${pro.name}.`;
      return {
        name: call.name, ok: true,
        data: {
          ok: true,
          dateYmd: parsed.dateYmd,
          dateLabel: formatShortDatePtBr(parsed.dateYmd),
          professionalId: pro.id,
          professionalName: pro.name,
          professionalSpecialty: pro.specialty,
          serviceId: svc.id,
          serviceName: svc.name,
          slots,
          nextAvailableDays,
          alternativeProfessionals,
        },
        receipt: { action: "QUERY", ok: true, professionalId: pro.id, professionalName: pro.name, serviceId: svc.id, serviceName: svc.name, message: msg },
      };
    }

    if (call.name === "marcar_consulta") {
      // Security invariant: patientId ALWAYS comes from session context.
      const parsed = MarcarConsultaSchema.parse(call.args);
      const startsAtMs = parsed.startsAtMs ?? resolveSlotUtcMs(parsed.dateYmd!, parsed.timeHm!, clinic.timeZone);
      const created = store.createAppointment({
        clinicId, professionalId: parsed.professionalId, serviceId: parsed.serviceId,
        patientId, patientName, beneficiaryName: parsed.beneficiaryName ?? null,
        startsAtMs, notes: parsed.notes ?? null, actor: "whatsapp-agent",
      });
      const pro = store.getProfessional(created.professionalId);
      const svc = store.getService(created.serviceId);
      const z = getZonedParts(created.startsAtMs, clinic.timeZone);
      const receipt: TurnMutationReceipt = {
        action: "BOOK", ok: true, appointmentId: created.id, appointmentCode: created.code,
        professionalId: pro.id, professionalName: pro.name, serviceId: svc.id, serviceName: svc.name,
        beneficiaryName: created.beneficiaryName, startsAtMs: created.startsAtMs, endsAtMs: created.endsAtMs,
        message: `Consulta #${created.code} marcada para ${formatShortDatePtBr(z.ymd)} às ${z.hm} com ${pro.name}.`,
      };
      return { name: call.name, ok: true, data: { ok: true, appointment: created, appointmentCode: created.code, message: receipt.message }, receipt };
    }

    if (call.name === "listar_minhas_consultas") {
      const mine = store.getAppointments({ clinicId, patientId }).filter((a) => a.status !== "cancelled").sort((a, b) => a.startsAtMs - b.startsAtMs);
      const formatted = mine.map((a) => {
        const pro = store.getProfessional(a.professionalId);
        const svc = store.getService(a.serviceId);
        const z = getZonedParts(a.startsAtMs, clinic.timeZone);
        return {
          id: a.id, code: a.code, status: a.status, professionalId: a.professionalId, professionalName: pro.name,
          serviceId: a.serviceId, serviceName: svc.name, beneficiaryName: a.beneficiaryName,
          startsAtMs: a.startsAtMs, label: `${formatShortDatePtBr(z.ymd)} ${z.hm}`,
        };
      });
      return {
        name: call.name, ok: true, data: { ok: true, appointments: formatted },
        receipt: { action: "QUERY", ok: true, message: `${formatted.length} consulta(s) ativa(s) encontrada(s).` },
      };
    }

    if (call.name === "remarcar_consulta") {
      const parsed = RemarcarConsultaSchema.parse(call.args);
      const target = store.getAppointment(parsed.appointmentIdOrCode);
      if (!target || target.patientId !== patientId) {
        const receipt: TurnMutationReceipt = { action: "RESCHEDULE", ok: false, errorCode: "APPOINTMENT_NOT_FOUND", message: `Consulta ${parsed.appointmentIdOrCode} não encontrada para este paciente.` };
        return { name: call.name, ok: false, data: { ok: false, message: receipt.message }, receipt };
      }
      const startsAtMs = parsed.startsAtMs ?? resolveSlotUtcMs(parsed.dateYmd!, parsed.timeHm!, clinic.timeZone);
      const updated = store.updateAppointment(target.id, { startsAtMs, professionalId: parsed.professionalId ?? target.professionalId });
      const pro = store.getProfessional(updated.professionalId);
      const svc = store.getService(updated.serviceId);
      const z = getZonedParts(updated.startsAtMs, clinic.timeZone);
      const receipt: TurnMutationReceipt = {
        action: "RESCHEDULE", ok: true, appointmentId: updated.id, appointmentCode: updated.code,
        professionalId: pro.id, professionalName: pro.name, serviceId: svc.id, serviceName: svc.name,
        startsAtMs: updated.startsAtMs, endsAtMs: updated.endsAtMs,
        message: `Consulta #${updated.code} remarcada para ${formatShortDatePtBr(z.ymd)} às ${z.hm}.`,
      };
      return { name: call.name, ok: true, data: { ok: true, appointment: updated, appointmentCode: updated.code, message: receipt.message }, receipt };
    }

    if (call.name === "cancelar_consulta") {
      const parsed = CancelarConsultaSchema.parse(call.args);
      const target = store.getAppointment(parsed.appointmentIdOrCode);
      if (!target || target.patientId !== patientId) {
        const receipt: TurnMutationReceipt = { action: "CANCEL", ok: false, errorCode: "APPOINTMENT_NOT_FOUND", message: `Consulta ${parsed.appointmentIdOrCode} não encontrada para este paciente.` };
        return { name: call.name, ok: false, data: { ok: false, message: receipt.message }, receipt };
      }
      const updated = store.updateAppointment(target.id, { status: "cancelled" });
      const receipt: TurnMutationReceipt = {
        action: "CANCEL", ok: true, appointmentId: updated.id, appointmentCode: updated.code,
        startsAtMs: updated.startsAtMs, endsAtMs: updated.endsAtMs,
        message: `Consulta #${updated.code} cancelada e horário liberado na agenda.`,
      };
      return { name: call.name, ok: true, data: { ok: true, appointment: updated, appointmentCode: updated.code, message: receipt.message }, receipt };
    }

    const parsed = TransferirHumanoSchema.parse(call.args);
    store.setConversationStatus(conversationId, "handoff_human", parsed.reason);
    const receipt: TurnMutationReceipt = { action: "HANDOFF", ok: true, message: `Atendimento transferido para a recepção humana: ${parsed.reason}.` };
    return { name: "transferir_para_humano", ok: true, data: { ok: true, status: "handoff_human", reason: parsed.reason, message: receipt.message }, receipt };
  } catch (err) {
    const code = err instanceof DomainError ? err.code : "TOOL_ERROR";
    const msg = err instanceof Error ? err.message : "Erro ao executar ação.";
    const receipt: TurnMutationReceipt = { action: ACTION_BY_TOOL[call.name], ok: false, errorCode: code, message: msg };
    return { name: call.name, ok: false, data: { ok: false, errorCode: code, message: msg }, receipt };
  }
}
