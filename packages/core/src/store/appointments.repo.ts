import crypto from "node:crypto";
import { explainSlot } from "../availability.js";
import { getAppointmentMenuActions } from "../menu-rules.js";
import type { SqliteDatabase } from "../sqlite-driver.js";
import type {
  Appointment,
  AppointmentStatus,
  Clinic,
  CreateAppointmentInput,
  OverrideAuditLog,
  Professional,
  ScheduleBlock,
  Service,
  SlotViolation,
  UpdateAppointmentInput,
} from "../types.js";
import { DomainError, getBucketEpochMinutes, OCCUPYING_STATUSES } from "./errors.js";
import { mapAppointment, mapOverrideLog } from "./mappers.js";

export { DomainError, getBucketEpochMinutes, LOCK_BUCKET_MIN, OCCUPYING_STATUSES } from "./errors.js";

export interface AppointmentsRepoDeps {
  db: SqliteDatabase;
  now: () => number;
  nextCode: () => string;
  runImmediate: <T>(fn: () => T) => T;
  getClinic: (id: string) => Clinic;
  getProfessional: (id: string) => Professional;
  getService: (id: string) => Service;
  getBlocks: (clinicId?: string) => ScheduleBlock[];
}

export class AppointmentsRepo {
  constructor(private readonly deps: AppointmentsRepoDeps) {}

  insertLocks(proId: string, apptId: string, startsAtMs: number, endsAtMs: number): void {
    const stmt = this.deps.db.prepare(
      `INSERT INTO appointment_slot_locks (professional_id, bucket_epoch_min, appointment_id)
       VALUES (?, ?, ?)`,
    );
    for (const bucket of getBucketEpochMinutes(startsAtMs, endsAtMs)) {
      stmt.run(proId, bucket, apptId);
    }
  }

  private insertLocksSafe(proId: string, apptId: string, startsAtMs: number, endsAtMs: number, msg: string): void {
    try {
      this.insertLocks(proId, apptId, startsAtMs, endsAtMs);
    } catch {
      throw new DomainError("SLOT_CONFLICT", msg, 409);
    }
  }

  private releaseLocks(apptId: string): void {
    this.deps.db.prepare("DELETE FROM appointment_slot_locks WHERE appointment_id = ?").run(apptId);
  }

  private writeOverrideLog(apptId: string, actor: string, reason: string, violations: SlotViolation[], nowMs: number): void {
    const id = `ovr-${crypto.randomUUID().slice(0, 8)}`;
    this.deps.db
      .prepare(
        `INSERT INTO override_audit_logs (id, appointment_id, actor, reason, violations_json, created_at_ms)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(id, apptId, actor, reason, JSON.stringify(violations), nowMs);
  }

  list(filters?: { clinicId?: string; professionalId?: string; patientId?: string; status?: AppointmentStatus; fromMs?: number; toMs?: number }): Appointment[] {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filters?.clinicId) { clauses.push("clinic_id = ?"); params.push(filters.clinicId); }
    if (filters?.professionalId) { clauses.push("professional_id = ?"); params.push(filters.professionalId); }
    if (filters?.patientId) { clauses.push("patient_id = ?"); params.push(filters.patientId); }
    if (filters?.status) { clauses.push("status = ?"); params.push(filters.status); }
    if (filters?.fromMs !== undefined) { clauses.push("ends_at_ms > ?"); params.push(filters.fromMs); }
    if (filters?.toMs !== undefined) { clauses.push("starts_at_ms < ?"); params.push(filters.toMs); }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    return this.deps.db
      .prepare(`SELECT * FROM appointments ${where} ORDER BY starts_at_ms ASC`)
      .all(...params)
      .map(mapAppointment);
  }

  get(idOrCode: string): Appointment | null {
    const row = this.deps.db
      .prepare("SELECT * FROM appointments WHERE id = ? OR UPPER(code) = UPPER(?)")
      .get(idOrCode, idOrCode);
    return row ? mapAppointment(row) : null;
  }

  /**
   * Idempotently hydrates an appointment snapshot onto the current SQLite instance
   * (prevents 404/split-brain when mutations cross ephemeral serverless /tmp containers).
   */
  ensureSnapshot(snapshot: Appointment): void {
    this.deps.runImmediate(() => {
      if (this.get(snapshot.id)) return;
      this.deps.db
        .prepare(
          `INSERT OR IGNORE INTO appointments (id, code, clinic_id, professional_id, service_id, patient_id, patient_name, beneficiary_name, starts_at_ms, ends_at_ms, status, notes, is_override, override_reason, created_at_ms, updated_at_ms)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          snapshot.id,
          snapshot.code,
          snapshot.clinicId,
          snapshot.professionalId,
          snapshot.serviceId,
          snapshot.patientId,
          snapshot.patientName,
          snapshot.beneficiaryName ?? null,
          snapshot.startsAtMs,
          snapshot.endsAtMs,
          snapshot.status,
          snapshot.notes ?? null,
          snapshot.isOverride ? 1 : 0,
          snapshot.overrideReason ?? null,
          snapshot.createdAtMs,
          snapshot.updatedAtMs,
        );
      if (OCCUPYING_STATUSES.has(snapshot.status) && !snapshot.isOverride) {
        try {
          this.insertLocks(snapshot.professionalId, snapshot.id, snapshot.startsAtMs, snapshot.endsAtMs);
        } catch {
          // Ignore lock collision during best-effort hydration; update() enforces real conflict checks.
        }
      }
    });
  }

  getOverrideLogs(appointmentId?: string): OverrideAuditLog[] {
    const rows = appointmentId
      ? this.deps.db.prepare("SELECT * FROM override_audit_logs WHERE appointment_id = ? ORDER BY created_at_ms DESC").all(appointmentId)
      : this.deps.db.prepare("SELECT * FROM override_audit_logs ORDER BY created_at_ms DESC").all();
    return rows.map(mapOverrideLog);
  }

  create(input: CreateAppointmentInput): Appointment {
    return this.deps.runImmediate(() => {
      const clinic = this.deps.getClinic(input.clinicId);
      const professional = this.deps.getProfessional(input.professionalId);
      const service = this.deps.getService(input.serviceId);
      if (professional.clinicId !== clinic.id || service.clinicId !== clinic.id) {
        throw new DomainError("CLINIC_MISMATCH", "Profissional e serviço devem pertencer à mesma clínica.", 422);
      }
      const nowMs = this.deps.now();
      const explanation = explainSlot({
        clinic,
        professional,
        service,
        startsAtMs: input.startsAtMs,
        nowMs,
        blocks: this.deps.getBlocks(clinic.id),
        appointments: this.list({ clinicId: clinic.id, professionalId: professional.id }),
      });

      const isOverride = Boolean(input.isOverride);
      const overrideReason = input.overrideReason?.trim() ?? "";
      if (isOverride && overrideReason.length < 5) {
        throw new DomainError("OVERRIDE_REASON_REQUIRED", "Encaixe exige justificativa com pelo menos 5 caracteres.", 400);
      }
      if (!explanation.available && !isOverride) {
        const primary = explanation.violations[0]!;
        throw new DomainError(primary.code, primary.message, primary.code === "SLOT_CONFLICT" ? 409 : 422, explanation.violations);
      }

      const id = `appt-${crypto.randomUUID().slice(0, 8)}`;
      const code = this.deps.nextCode();
      this.deps.db
        .prepare(
          `INSERT INTO appointments (id, code, clinic_id, professional_id, service_id, patient_id, patient_name, beneficiary_name, starts_at_ms, ends_at_ms, status, notes, is_override, override_reason, created_at_ms, updated_at_ms)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'awaiting_confirmation', ?, ?, ?, ?, ?)`,
        )
        .run(id, code, clinic.id, professional.id, service.id, input.patientId, input.patientName, input.beneficiaryName ?? null, input.startsAtMs, explanation.endsAtMs, input.notes ?? null, isOverride ? 1 : 0, isOverride ? overrideReason : null, nowMs, nowMs);

      if (!isOverride) {
        this.insertLocksSafe(professional.id, id, input.startsAtMs, explanation.endsAtMs, "Horário acabou de ser reservado por outro atendimento.");
      } else {
        this.writeOverrideLog(id, input.actor ?? "Recepção", overrideReason, explanation.violations, nowMs);
      }
      return this.get(id)!;
    });
  }

  private assertTransitionAllowed(current: Appointment, nextStatus: AppointmentStatus, isReschedule: boolean, nowMs: number): void {
    const actions = new Map(getAppointmentMenuActions(current, nowMs).map((a) => [a.id, a]));
    if (isReschedule && !actions.get("reschedule")?.enabled) {
      throw new DomainError("INVALID_TRANSITION", actions.get("reschedule")?.reasonIfDisabled ?? "Remarcação não permitida.", 422);
    }
    if (nextStatus === current.status) return;
    const statusToAction: Record<AppointmentStatus, string | null> = {
      confirmed: "confirm",
      cancelled: "cancel",
      completed: "complete",
      no_show: "no_show",
      awaiting_confirmation: null,
    };
    const actionKey = statusToAction[nextStatus];
    if (!actionKey) {
      throw new DomainError("INVALID_TRANSITION", "Não é permitido reverter status para aguardando confirmação.", 422);
    }
    const rule = actions.get(actionKey as "confirm" | "cancel" | "complete" | "no_show");
    if (!rule?.enabled) {
      throw new DomainError("INVALID_TRANSITION", rule?.reasonIfDisabled ?? "Transição de status inválida.", 422);
    }
  }

  update(idOrCode: string, patch: UpdateAppointmentInput): Appointment {
    return this.deps.runImmediate(() => {
      const current = this.get(idOrCode);
      if (!current) throw new DomainError("APPOINTMENT_NOT_FOUND", `Consulta não encontrada: ${idOrCode}`, 404);
      const nowMs = this.deps.now();
      const nextProId = patch.professionalId ?? current.professionalId;
      const nextStartsAtMs = patch.startsAtMs ?? current.startsAtMs;
      const isReschedule = nextStartsAtMs !== current.startsAtMs || nextProId !== current.professionalId;
      // On reschedule, never silently inherit override flag; no_show reactivates to awaiting_confirmation
      if (isReschedule && current.status === "no_show" && patch.status === "no_show") {
        throw new DomainError("INVALID_TRANSITION", "Não é permitido remarcar mantendo status 'não compareceu'.", 422);
      }
      const nextStatus: AppointmentStatus =
        patch.status ?? (isReschedule && current.status === "no_show" ? "awaiting_confirmation" : current.status);
      const isOverride = isReschedule ? patch.isOverride === true : (patch.isOverride ?? current.isOverride);
      const overrideReason = isReschedule
        ? (patch.isOverride === true ? patch.overrideReason?.trim() ?? "" : "")
        : (patch.overrideReason?.trim() ?? current.overrideReason ?? "");
      const clinic = this.deps.getClinic(current.clinicId);
      const professional = this.deps.getProfessional(nextProId);
      const service = this.deps.getService(current.serviceId);
      if (professional.clinicId !== clinic.id || service.clinicId !== clinic.id) {
        throw new DomainError("CLINIC_MISMATCH", "Profissional e serviço devem pertencer à mesma clínica.", 422);
      }
      const nextEndsAtMs = nextStartsAtMs + service.durationMin * 60_000;
      const isUncancel = current.status === "cancelled" && nextStatus === "awaiting_confirmation";

      if (
        !(isReschedule && current.status === "no_show" && nextStatus === "awaiting_confirmation") &&
        !isUncancel
      ) {
        this.assertTransitionAllowed(current, nextStatus, isReschedule, nowMs);
      }

      if (isReschedule) {
        const explanation = explainSlot({
          clinic,
          professional,
          service,
          startsAtMs: nextStartsAtMs,
          nowMs,
          blocks: this.deps.getBlocks(current.clinicId),
          appointments: this.list({ clinicId: current.clinicId, professionalId: nextProId }),
          ignoreAppointmentId: current.id,
        });
        if (isOverride && overrideReason.length < 5) {
          throw new DomainError("OVERRIDE_REASON_REQUIRED", "Encaixe exige justificativa com pelo menos 5 caracteres.", 400);
        }
        if (!explanation.available && !isOverride) {
          const primary = explanation.violations[0]!;
          throw new DomainError(primary.code, primary.message, primary.code === "SLOT_CONFLICT" ? 409 : 422, explanation.violations);
        }
        this.releaseLocks(current.id);
        if (OCCUPYING_STATUSES.has(nextStatus) && !isOverride) {
          this.insertLocksSafe(nextProId, current.id, nextStartsAtMs, nextEndsAtMs, "Novo horário acabou de ser reservado por outro atendimento.");
        }
        if (patch.isOverride) {
          this.writeOverrideLog(current.id, patch.actor ?? "Recepção", overrideReason, explanation.violations, nowMs);
        }
      } else if (isUncancel) {
        // Ignore only past/min-notice so a same-day cancelled appointment can be restored;
        // still enforce conflicts, blocks, and working hours atomically.
        const explanation = explainSlot({
          clinic,
          professional,
          service,
          startsAtMs: nextStartsAtMs,
          nowMs: Math.min(nowMs, nextStartsAtMs - clinic.minNoticeMin * 60_000 - 60_000),
          blocks: this.deps.getBlocks(current.clinicId),
          appointments: this.list({ clinicId: current.clinicId, professionalId: nextProId }),
          ignoreAppointmentId: current.id,
        });
        if (!explanation.available && !isOverride) {
          const primary = explanation.violations[0]!;
          throw new DomainError(primary.code, primary.message, primary.code === "SLOT_CONFLICT" ? 409 : 422, explanation.violations);
        }
        this.releaseLocks(current.id);
        if (!isOverride) {
          this.insertLocksSafe(nextProId, current.id, nextStartsAtMs, nextEndsAtMs, "Este horário já foi ocupado por outra consulta.");
        }
      } else if (nextStatus !== current.status) {
        // Policy: cancelled and no_show release locks immediately; completed keeps locks for historical slot audit.
        if (nextStatus === "cancelled" || nextStatus === "no_show") {
          this.releaseLocks(current.id);
        } else if (OCCUPYING_STATUSES.has(nextStatus) && !OCCUPYING_STATUSES.has(current.status) && !isOverride) {
          this.insertLocksSafe(nextProId, current.id, nextStartsAtMs, nextEndsAtMs, "Horário indisponível para reativação.");
        }
      }

      const nextNotes = patch.notes !== undefined ? patch.notes : current.notes;
      this.deps.db
        .prepare(
          `UPDATE appointments
           SET professional_id = ?, starts_at_ms = ?, ends_at_ms = ?, status = ?, notes = ?,
               is_override = ?, override_reason = ?, updated_at_ms = ?
           WHERE id = ?`,
        )
        .run(nextProId, nextStartsAtMs, nextEndsAtMs, nextStatus, nextNotes, isOverride ? 1 : 0, isOverride ? overrideReason || null : null, nowMs, current.id);
      return this.get(current.id)!;
    });
  }
}
