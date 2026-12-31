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
import { z } from "zod";

export const TOOL_NAMES = [
  "listar_horarios",
  "marcar_consulta",
  "listar_minhas_consultas",
  "remarcar_consulta",
  "cancelar_consulta",
  "transferir_para_humano",
] as const;

export type ToolName = (typeof TOOL_NAMES)[number];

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

const ListarHorariosSchema = z.object({
  dateYmd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  professionalId: z.string().optional(),
  serviceId: z.string().optional(),
  period: z.enum(["morning", "afternoon"]).optional(),
});

const MarcarConsultaSchema = z.object({
  professionalId: z.string(),
  serviceId: z.string(),
  startsAtMs: z.number().int().positive(),
  beneficiaryName: z.string().min(2).max(120).nullable().optional(),
  notes: z.string().max(400).nullable().optional(),
});

const RemarcarConsultaSchema = z.object({
  appointmentIdOrCode: z.string().min(2),
  startsAtMs: z.number().int().positive(),
  professionalId: z.string().optional(),
});

const CancelarConsultaSchema = z.object({
  appointmentIdOrCode: z.string().min(2),
});

const TransferirHumanoSchema = z.object({
  reason: z.string().min(3).max(240),
});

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
      const rawSlots = listAvailableSlots({
        clinic,
        professional: pro,
        service: svc,
        dateYmd: parsed.dateYmd,
        nowMs,
        blocks: store.getBlocks(clinicId),
        appointments: store.getAppointments({ clinicId, professionalId: pro.id }),
      });

      const filtered = parsed.period
        ? rawSlots.filter((s) => {
            const hour = getZonedParts(s.startsAtMs, clinic.timeZone).hour;
            return parsed.period === "morning" ? hour < 12 : hour >= 12;
          })
        : rawSlots;

      const slots = filtered.map((s) => ({
        startsAtMs: s.startsAtMs,
        endsAtMs: s.endsAtMs,
        label: formatTimeInZone(s.startsAtMs, clinic.timeZone),
      }));

      return {
        name: call.name,
        ok: true,
        data: {
          ok: true,
          dateYmd: parsed.dateYmd,
          dateLabel: formatShortDatePtBr(parsed.dateYmd),
          professionalId: pro.id,
          professionalName: pro.name,
          serviceId: svc.id,
          serviceName: svc.name,
          slots,
        },
        receipt: {
          action: "QUERY",
          ok: true,
          professionalId: pro.id,
          professionalName: pro.name,
          serviceId: svc.id,
          serviceName: svc.name,
          message: `${slots.length} horario(s) livre(s) em ${formatShortDatePtBr(parsed.dateYmd)} com ${pro.name}.`,
        },
      };
    }

    if (call.name === "marcar_consulta") {
      // Security invariant: patientId ALWAYS comes from session context, never from LLM args.
      const parsed = MarcarConsultaSchema.parse(call.args);
      const created = store.createAppointment({
        clinicId,
        professionalId: parsed.professionalId,
        serviceId: parsed.serviceId,
        patientId,
        patientName,
        beneficiaryName: parsed.beneficiaryName ?? null,
        startsAtMs: parsed.startsAtMs,
        notes: parsed.notes ?? null,
        actor: "whatsapp-agent",
      });
      const pro = store.getProfessional(created.professionalId);
      const svc = store.getService(created.serviceId);
      const label = `${formatShortDatePtBr(getZonedParts(created.startsAtMs, clinic.timeZone).ymd)} as ${formatTimeInZone(created.startsAtMs, clinic.timeZone)}`;
      const receipt: TurnMutationReceipt = {
        action: "BOOK",
        ok: true,
        appointmentId: created.id,
        appointmentCode: created.code,
        professionalId: pro.id,
        professionalName: pro.name,
        serviceId: svc.id,
        serviceName: svc.name,
        beneficiaryName: created.beneficiaryName,
        startsAtMs: created.startsAtMs,
        endsAtMs: created.endsAtMs,
        message: `Consulta #${created.code} marcada para ${label} com ${pro.name}.`,
      };
      return {
        name: call.name,
        ok: true,
        data: { ok: true, appointment: created, appointmentCode: created.code, message: receipt.message },
        receipt,
      };
    }

    if (call.name === "listar_minhas_consultas") {
      // Security invariant: scoped strictly to session patientId.
      const mine = store
        .getAppointments({ clinicId, patientId })
        .filter((a) => a.status !== "cancelled")
        .sort((a, b) => a.startsAtMs - b.startsAtMs);
      const formatted = mine.map((a) => {
        const pro = store.getProfessional(a.professionalId);
        const svc = store.getService(a.serviceId);
        const z = getZonedParts(a.startsAtMs, clinic.timeZone);
        return {
          id: a.id,
          code: a.code,
          status: a.status,
          professionalId: a.professionalId,
          professionalName: pro.name,
          serviceId: a.serviceId,
          serviceName: svc.name,
          beneficiaryName: a.beneficiaryName,
          startsAtMs: a.startsAtMs,
          label: `${formatShortDatePtBr(z.ymd)} ${z.hm}`,
        };
      });
      return {
        name: call.name,
        ok: true,
        data: { ok: true, appointments: formatted },
        receipt: {
          action: "QUERY",
          ok: true,
          message: `${formatted.length} consulta(s) ativa(s) encontrada(s).`,
        },
      };
    }

    if (call.name === "remarcar_consulta") {
      const parsed = RemarcarConsultaSchema.parse(call.args);
      const target = store.getAppointment(parsed.appointmentIdOrCode);
      if (!target || target.patientId !== patientId) {
        const receipt: TurnMutationReceipt = {
          action: "RESCHEDULE",
          ok: false,
          errorCode: "APPOINTMENT_NOT_FOUND",
          message: `Consulta ${parsed.appointmentIdOrCode} nao encontrada para este paciente.`,
        };
        return { name: call.name, ok: false, data: { ok: false, message: receipt.message }, receipt };
      }
      const updated = store.updateAppointment(target.id, {
        startsAtMs: parsed.startsAtMs,
        professionalId: parsed.professionalId ?? target.professionalId,
      });
      const pro = store.getProfessional(updated.professionalId);
      const svc = store.getService(updated.serviceId);
      const z = getZonedParts(updated.startsAtMs, clinic.timeZone);
      const receipt: TurnMutationReceipt = {
        action: "RESCHEDULE",
        ok: true,
        appointmentId: updated.id,
        appointmentCode: updated.code,
        professionalId: pro.id,
        professionalName: pro.name,
        serviceId: svc.id,
        serviceName: svc.name,
        startsAtMs: updated.startsAtMs,
        endsAtMs: updated.endsAtMs,
        message: `Consulta #${updated.code} remarcada para ${formatShortDatePtBr(z.ymd)} as ${z.hm}.`,
      };
      return {
        name: call.name,
        ok: true,
        data: { ok: true, appointment: updated, appointmentCode: updated.code, message: receipt.message },
        receipt,
      };
    }

    if (call.name === "cancelar_consulta") {
      const parsed = CancelarConsultaSchema.parse(call.args);
      const target = store.getAppointment(parsed.appointmentIdOrCode);
      if (!target || target.patientId !== patientId) {
        const receipt: TurnMutationReceipt = {
          action: "CANCEL",
          ok: false,
          errorCode: "APPOINTMENT_NOT_FOUND",
          message: `Consulta ${parsed.appointmentIdOrCode} nao encontrada para este paciente.`,
        };
        return { name: call.name, ok: false, data: { ok: false, message: receipt.message }, receipt };
      }
      const updated = store.updateAppointment(target.id, { status: "cancelled" });
      const receipt: TurnMutationReceipt = {
        action: "CANCEL",
        ok: true,
        appointmentId: updated.id,
        appointmentCode: updated.code,
        startsAtMs: updated.startsAtMs,
        endsAtMs: updated.endsAtMs,
        message: `Consulta #${updated.code} cancelada e horario liberado na agenda.`,
      };
      return {
        name: call.name,
        ok: true,
        data: { ok: true, appointment: updated, appointmentCode: updated.code, message: receipt.message },
        receipt,
      };
    }

    // transferir_para_humano
    const parsed = TransferirHumanoSchema.parse(call.args);
    store.setConversationStatus(conversationId, "handoff_human", parsed.reason);
    const receipt: TurnMutationReceipt = {
      action: "HANDOFF",
      ok: true,
      message: `Atendimento transferido para a recepcao humana: ${parsed.reason}.`,
    };
    return {
      name: "transferir_para_humano",
      ok: true,
      data: { ok: true, status: "handoff_human", reason: parsed.reason, message: receipt.message },
      receipt,
    };
  } catch (err) {
    const code = err instanceof DomainError ? err.code : "TOOL_ERROR";
    const msg = err instanceof Error ? err.message : "Erro ao executar acao.";
    const actionMap: Record<ToolName, TurnMutationReceipt["action"]> = {
      listar_horarios: "QUERY",
      listar_minhas_consultas: "QUERY",
      marcar_consulta: "BOOK",
      remarcar_consulta: "RESCHEDULE",
      cancelar_consulta: "CANCEL",
      transferir_para_humano: "HANDOFF",
    };
    const receipt: TurnMutationReceipt = {
      action: actionMap[call.name],
      ok: false,
      errorCode: code,
      message: msg,
    };
    return {
      name: call.name,
      ok: false,
      data: { ok: false, errorCode: code, message: msg },
      receipt,
    };
  }
}

export function resolveSlotUtcMs(dateYmd: string, timeHm: string, timeZone: string): number {
  const [h, m] = timeHm.split(":").map(Number);
  return localDateTimeToUtcMs(dateYmd, h ?? 9, m ?? 0, timeZone);
}
