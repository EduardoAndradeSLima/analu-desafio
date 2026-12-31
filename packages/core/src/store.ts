import crypto from "node:crypto";
import { explainSlot } from "./availability.js";
import { buildSeedData } from "./seed-data.js";
import { openSqlite, type SqliteDatabase } from "./sqlite-driver.js";
import type {
  Appointment,
  AppointmentStatus,
  Clinic,
  Conversation,
  ConversationMessage,
  ConversationStatus,
  CreateAppointmentInput,
  MessageRole,
  OverrideAuditLog,
  Patient,
  Professional,
  ScheduleBlock,
  Service,
  SlotViolation,
  UpdateAppointmentInput,
} from "./types.js";

export const LOCK_BUCKET_MIN = 5;
const LOCK_BUCKET_MS = LOCK_BUCKET_MIN * 60_000;
const OCCUPYING_STATUSES = new Set<AppointmentStatus>(["awaiting_confirmation", "confirmed"]);

export class DomainError extends Error {
  readonly code: string;
  readonly status: number;
  readonly violations: SlotViolation[];

  constructor(code: string, message: string, status = 400, violations: SlotViolation[] = []) {
    super(message);
    this.name = "DomainError";
    this.code = code;
    this.status = status;
    this.violations = violations;
  }
}

export function getBucketEpochMinutes(startsAtMs: number, endsAtMs: number): number[] {
  const first = Math.floor(startsAtMs / LOCK_BUCKET_MS) * LOCK_BUCKET_MIN;
  const last = Math.floor((endsAtMs - 1) / LOCK_BUCKET_MS) * LOCK_BUCKET_MIN;
  const buckets: number[] = [];
  for (let b = first; b <= last; b += LOCK_BUCKET_MIN) {
    buckets.push(b);
  }
  return buckets;
}

function makeId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS clinics (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  city TEXT NOT NULL,
  time_zone TEXT NOT NULL,
  slot_step_min INTEGER NOT NULL,
  min_notice_min INTEGER NOT NULL,
  horizon_days INTEGER NOT NULL,
  address TEXT NOT NULL,
  phone TEXT NOT NULL,
  policies_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS professionals (
  id TEXT PRIMARY KEY,
  clinic_id TEXT NOT NULL REFERENCES clinics(id),
  name TEXT NOT NULL,
  specialty TEXT NOT NULL,
  registry_code TEXT NOT NULL,
  working_hours_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS services (
  id TEXT PRIMARY KEY,
  clinic_id TEXT NOT NULL REFERENCES clinics(id),
  name TEXT NOT NULL,
  duration_min INTEGER NOT NULL,
  price_brl REAL NOT NULL,
  description TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS blocks (
  id TEXT PRIMARY KEY,
  clinic_id TEXT NOT NULL REFERENCES clinics(id),
  professional_id TEXT NOT NULL REFERENCES professionals(id),
  starts_at_ms INTEGER NOT NULL,
  ends_at_ms INTEGER NOT NULL,
  is_full_day INTEGER NOT NULL,
  reason TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS patients (
  id TEXT PRIMARY KEY,
  clinic_id TEXT NOT NULL REFERENCES clinics(id),
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  cpf TEXT NOT NULL,
  birth_date TEXT
);

CREATE TABLE IF NOT EXISTS appointments (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  clinic_id TEXT NOT NULL REFERENCES clinics(id),
  professional_id TEXT NOT NULL REFERENCES professionals(id),
  service_id TEXT NOT NULL REFERENCES services(id),
  patient_id TEXT NOT NULL,
  patient_name TEXT NOT NULL,
  beneficiary_name TEXT,
  starts_at_ms INTEGER NOT NULL,
  ends_at_ms INTEGER NOT NULL,
  status TEXT NOT NULL,
  notes TEXT,
  is_override INTEGER NOT NULL DEFAULT 0,
  override_reason TEXT,
  created_at_ms INTEGER NOT NULL,
  updated_at_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS appointment_slot_locks (
  professional_id TEXT NOT NULL,
  bucket_epoch_min INTEGER NOT NULL,
  appointment_id TEXT NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
  PRIMARY KEY (professional_id, bucket_epoch_min)
);

CREATE TABLE IF NOT EXISTS override_audit_logs (
  id TEXT PRIMARY KEY,
  appointment_id TEXT NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
  actor TEXT NOT NULL,
  reason TEXT NOT NULL,
  violations_json TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  clinic_id TEXT NOT NULL REFERENCES clinics(id),
  patient_id TEXT NOT NULL,
  channel TEXT NOT NULL,
  status TEXT NOT NULL,
  handoff_reason TEXT,
  handoff_at_ms INTEGER,
  created_at_ms INTEGER NOT NULL,
  updated_at_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  tool_name TEXT,
  tool_payload_json TEXT,
  receipts_json TEXT,
  created_at_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS processed_webhook_ids (
  webhook_id TEXT PRIMARY KEY,
  created_at_ms INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_appointments_clinic_starts ON appointments(clinic_id, starts_at_ms);
CREATE INDEX IF NOT EXISTS idx_appointments_pro_starts ON appointments(professional_id, starts_at_ms);
CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, created_at_ms);
`;

export interface StoreOptions {
  dbPath?: string;
  now?: () => number;
  seed?: boolean;
}

export class AnaluStore {
  readonly db: SqliteDatabase;
  readonly resolvedPath: string;
  readonly driver: "node:sqlite" | "bun:sqlite";
  private readonly nowFn: () => number;
  private codeCounter = 500;

  constructor(options: StoreOptions = {}) {
    const opened = openSqlite(options.dbPath ?? ":memory:");
    this.db = opened.db;
    this.resolvedPath = opened.resolvedPath;
    this.driver = opened.driver;
    this.nowFn = options.now ?? (() => Date.now());
    this.db.exec(SCHEMA_SQL);

    const existing = this.db.prepare("SELECT COUNT(*) as cnt FROM clinics").get();
    if ((options.seed ?? true) && Number(existing?.cnt ?? 0) === 0) {
      this.seed();
    }
    this.syncCodeCounter();
  }

  private now(): number {
    return this.nowFn();
  }

  private syncCodeCounter(): void {
    const rows = this.db.prepare("SELECT code FROM appointments").all();
    let maxNum = 499;
    for (const r of rows) {
      const m = /^AP-(\d+)$/.exec(String(r.code ?? ""));
      if (m && Number(m[1]) > maxNum) maxNum = Number(m[1]);
    }
    this.codeCounter = maxNum + 1;
  }

  private nextCode(): string {
    const code = `AP-${this.codeCounter}`;
    this.codeCounter += 1;
    return code;
  }

  private runImmediate<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // Ignore rollback errors if transaction already ended.
      }
      throw err;
    }
  }

  private seed(): void {
    const bundle = buildSeedData(this.now());
    this.runImmediate(() => {
      const insClinic = this.db.prepare(
        `INSERT INTO clinics (id, name, city, time_zone, slot_step_min, min_notice_min, horizon_days, address, phone, policies_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const c of bundle.clinics) {
        insClinic.run(
          c.id,
          c.name,
          c.city,
          c.timeZone,
          c.slotStepMin,
          c.minNoticeMin,
          c.horizonDays,
          c.address,
          c.phone,
          JSON.stringify(c.policies),
        );
      }

      const insPro = this.db.prepare(
        `INSERT INTO professionals (id, clinic_id, name, specialty, registry_code, working_hours_json)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );
      for (const p of bundle.professionals) {
        insPro.run(p.id, p.clinicId, p.name, p.specialty, p.registryCode, JSON.stringify(p.workingHours));
      }

      const insSvc = this.db.prepare(
        `INSERT INTO services (id, clinic_id, name, duration_min, price_brl, description)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );
      for (const s of bundle.services) {
        insSvc.run(s.id, s.clinicId, s.name, s.durationMin, s.priceBrl, s.description);
      }

      const insBlk = this.db.prepare(
        `INSERT INTO blocks (id, clinic_id, professional_id, starts_at_ms, ends_at_ms, is_full_day, reason)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const b of bundle.blocks) {
        insBlk.run(b.id, b.clinicId, b.professionalId, b.startsAtMs, b.endsAtMs, b.isFullDay ? 1 : 0, b.reason);
      }

      const insPat = this.db.prepare(
        `INSERT INTO patients (id, clinic_id, name, phone, cpf, birth_date)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );
      for (const pt of bundle.patients) {
        insPat.run(pt.id, pt.clinicId, pt.name, pt.phone, pt.cpf, pt.birthDate ?? null);
      }

      const insAppt = this.db.prepare(
        `INSERT INTO appointments (id, code, clinic_id, professional_id, service_id, patient_id, patient_name, beneficiary_name, starts_at_ms, ends_at_ms, status, notes, is_override, override_reason, created_at_ms, updated_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const a of bundle.appointments) {
        insAppt.run(
          a.id,
          a.code,
          a.clinicId,
          a.professionalId,
          a.serviceId,
          a.patientId,
          a.patientName,
          a.beneficiaryName,
          a.startsAtMs,
          a.endsAtMs,
          a.status,
          a.notes,
          a.isOverride ? 1 : 0,
          a.overrideReason,
          a.createdAtMs,
          a.updatedAtMs,
        );
        if (OCCUPYING_STATUSES.has(a.status) && !a.isOverride) {
          this.insertLocks(a.professionalId, a.id, a.startsAtMs, a.endsAtMs);
        }
      }

      const insOvr = this.db.prepare(
        `INSERT INTO override_audit_logs (id, appointment_id, actor, reason, violations_json, created_at_ms)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );
      for (const log of bundle.overrideLogs) {
        insOvr.run(log.id, log.appointmentId, log.actor, log.reason, JSON.stringify(log.violations), log.createdAtMs);
      }
    });
  }

  private insertLocks(proId: string, apptId: string, startsAtMs: number, endsAtMs: number): void {
    const stmt = this.db.prepare(
      `INSERT INTO appointment_slot_locks (professional_id, bucket_epoch_min, appointment_id)
       VALUES (?, ?, ?)`,
    );
    for (const bucket of getBucketEpochMinutes(startsAtMs, endsAtMs)) {
      stmt.run(proId, bucket, apptId);
    }
  }

  private releaseLocks(apptId: string): void {
    this.db.prepare("DELETE FROM appointment_slot_locks WHERE appointment_id = ?").run(apptId);
  }

  private mapClinic(row: Record<string, unknown>): Clinic {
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

  private mapProfessional(row: Record<string, unknown>): Professional {
    return {
      id: String(row.id),
      clinicId: String(row.clinic_id),
      name: String(row.name),
      specialty: String(row.specialty),
      registryCode: String(row.registry_code),
      workingHours: JSON.parse(String(row.working_hours_json)) as Professional["workingHours"],
    };
  }

  private mapService(row: Record<string, unknown>): Service {
    return {
      id: String(row.id),
      clinicId: String(row.clinic_id),
      name: String(row.name),
      durationMin: Number(row.duration_min),
      priceBrl: Number(row.price_brl),
      description: String(row.description),
    };
  }

  private mapBlock(row: Record<string, unknown>): ScheduleBlock {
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

  private mapPatient(row: Record<string, unknown>): Patient {
    return {
      id: String(row.id),
      clinicId: String(row.clinic_id),
      name: String(row.name),
      phone: String(row.phone),
      cpf: String(row.cpf),
      birthDate: row.birth_date ? String(row.birth_date) : undefined,
    };
  }

  private mapAppointment(row: Record<string, unknown>): Appointment {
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

  private mapConversation(row: Record<string, unknown>): Conversation {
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

  private mapMessage(row: Record<string, unknown>): ConversationMessage {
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

  getClinics(): Clinic[] {
    return this.db.prepare("SELECT * FROM clinics ORDER BY id").all().map((r) => this.mapClinic(r));
  }

  getClinic(clinicId = "clinic-sp"): Clinic {
    const row = this.db.prepare("SELECT * FROM clinics WHERE id = ?").get(clinicId);
    if (!row) throw new DomainError("CLINIC_NOT_FOUND", `Clinica nao encontrada: ${clinicId}`, 404);
    return this.mapClinic(row);
  }

  getProfessionals(clinicId?: string): Professional[] {
    const rows = clinicId
      ? this.db.prepare("SELECT * FROM professionals WHERE clinic_id = ? ORDER BY name").all(clinicId)
      : this.db.prepare("SELECT * FROM professionals ORDER BY name").all();
    return rows.map((r) => this.mapProfessional(r));
  }

  getProfessional(id: string): Professional {
    const row = this.db.prepare("SELECT * FROM professionals WHERE id = ?").get(id);
    if (!row) throw new DomainError("PROFESSIONAL_NOT_FOUND", `Profissional nao encontrado: ${id}`, 404);
    return this.mapProfessional(row);
  }

  getServices(clinicId?: string): Service[] {
    const rows = clinicId
      ? this.db.prepare("SELECT * FROM services WHERE clinic_id = ? ORDER BY duration_min").all(clinicId)
      : this.db.prepare("SELECT * FROM services ORDER BY duration_min").all();
    return rows.map((r) => this.mapService(r));
  }

  getService(id: string): Service {
    const row = this.db.prepare("SELECT * FROM services WHERE id = ?").get(id);
    if (!row) throw new DomainError("SERVICE_NOT_FOUND", `Servico nao encontrado: ${id}`, 404);
    return this.mapService(row);
  }

  getBlocks(clinicId?: string): ScheduleBlock[] {
    const rows = clinicId
      ? this.db.prepare("SELECT * FROM blocks WHERE clinic_id = ? ORDER BY starts_at_ms").all(clinicId)
      : this.db.prepare("SELECT * FROM blocks ORDER BY starts_at_ms").all();
    return rows.map((r) => this.mapBlock(r));
  }

  getPatients(clinicId?: string): Patient[] {
    const rows = clinicId
      ? this.db.prepare("SELECT * FROM patients WHERE clinic_id = ? ORDER BY name").all(clinicId)
      : this.db.prepare("SELECT * FROM patients ORDER BY name").all();
    return rows.map((r) => this.mapPatient(r));
  }

  getAppointments(filters?: {
    clinicId?: string;
    professionalId?: string;
    patientId?: string;
    status?: AppointmentStatus;
    fromMs?: number;
    toMs?: number;
  }): Appointment[] {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filters?.clinicId) {
      clauses.push("clinic_id = ?");
      params.push(filters.clinicId);
    }
    if (filters?.professionalId) {
      clauses.push("professional_id = ?");
      params.push(filters.professionalId);
    }
    if (filters?.patientId) {
      clauses.push("patient_id = ?");
      params.push(filters.patientId);
    }
    if (filters?.status) {
      clauses.push("status = ?");
      params.push(filters.status);
    }
    if (filters?.fromMs !== undefined) {
      clauses.push("ends_at_ms > ?");
      params.push(filters.fromMs);
    }
    if (filters?.toMs !== undefined) {
      clauses.push("starts_at_ms < ?");
      params.push(filters.toMs);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = this.db
      .prepare(`SELECT * FROM appointments ${where} ORDER BY starts_at_ms ASC`)
      .all(...params);
    return rows.map((r) => this.mapAppointment(r));
  }

  getAppointment(idOrCode: string): Appointment | null {
    const row = this.db
      .prepare("SELECT * FROM appointments WHERE id = ? OR UPPER(code) = UPPER(?)")
      .get(idOrCode, idOrCode);
    return row ? this.mapAppointment(row) : null;
  }

  getOverrideAuditLogs(appointmentId?: string): OverrideAuditLog[] {
    const rows = appointmentId
      ? this.db
          .prepare("SELECT * FROM override_audit_logs WHERE appointment_id = ? ORDER BY created_at_ms DESC")
          .all(appointmentId)
      : this.db.prepare("SELECT * FROM override_audit_logs ORDER BY created_at_ms DESC").all();
    return rows.map((r) => ({
      id: String(r.id),
      appointmentId: String(r.appointment_id),
      actor: String(r.actor),
      reason: String(r.reason),
      violations: JSON.parse(String(r.violations_json)) as SlotViolation[],
      createdAtMs: Number(r.created_at_ms),
    }));
  }

  createAppointment(input: CreateAppointmentInput): Appointment {
    return this.runImmediate(() => {
      const clinic = this.getClinic(input.clinicId);
      const professional = this.getProfessional(input.professionalId);
      const service = this.getService(input.serviceId);
      const blocks = this.getBlocks(clinic.id);
      const appts = this.getAppointments({ clinicId: clinic.id, professionalId: professional.id });
      const nowMs = this.now();

      const explanation = explainSlot({
        clinic,
        professional,
        service,
        startsAtMs: input.startsAtMs,
        nowMs,
        blocks,
        appointments: appts,
      });

      const isOverride = Boolean(input.isOverride);
      const overrideReason = input.overrideReason?.trim() ?? "";

      if (isOverride && overrideReason.length < 5) {
        throw new DomainError(
          "OVERRIDE_REASON_REQUIRED",
          "Encaixe exige justificativa com pelo menos 5 caracteres.",
          400,
        );
      }

      if (!explanation.available && !isOverride) {
        const primary = explanation.violations[0]!;
        const status = primary.code === "SLOT_CONFLICT" ? 409 : 422;
        throw new DomainError(primary.code, primary.message, status, explanation.violations);
      }

      const id = makeId("appt");
      const code = this.nextCode();
      const endsAtMs = explanation.endsAtMs;

      this.db
        .prepare(
          `INSERT INTO appointments (id, code, clinic_id, professional_id, service_id, patient_id, patient_name, beneficiary_name, starts_at_ms, ends_at_ms, status, notes, is_override, override_reason, created_at_ms, updated_at_ms)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'awaiting_confirmation', ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          code,
          clinic.id,
          professional.id,
          service.id,
          input.patientId,
          input.patientName,
          input.beneficiaryName ?? null,
          input.startsAtMs,
          endsAtMs,
          input.notes ?? null,
          isOverride ? 1 : 0,
          isOverride ? overrideReason : null,
          nowMs,
          nowMs,
        );

      if (!isOverride) {
        try {
          this.insertLocks(professional.id, id, input.startsAtMs, endsAtMs);
        } catch {
          throw new DomainError(
            "SLOT_CONFLICT",
            "Horario acabou de ser reservado por outro atendimento.",
            409,
          );
        }
      } else {
        this.db
          .prepare(
            `INSERT INTO override_audit_logs (id, appointment_id, actor, reason, violations_json, created_at_ms)
             VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .run(
            makeId("ovr"),
            id,
            input.actor ?? "Recepcao",
            overrideReason,
            JSON.stringify(explanation.violations),
            nowMs,
          );
      }

      return this.getAppointment(id)!;
    });
  }

  updateAppointment(idOrCode: string, patch: UpdateAppointmentInput): Appointment {
    return this.runImmediate(() => {
      const current = this.getAppointment(idOrCode);
      if (!current) {
        throw new DomainError("APPOINTMENT_NOT_FOUND", `Consulta nao encontrada: ${idOrCode}`, 404);
      }

      const nextStatus = patch.status ?? current.status;
      const nextProId = patch.professionalId ?? current.professionalId;
      const nextStartsAtMs = patch.startsAtMs ?? current.startsAtMs;
      const isReschedule =
        nextStartsAtMs !== current.startsAtMs || nextProId !== current.professionalId;
      const isOverride = patch.isOverride ?? current.isOverride;
      const overrideReason = patch.overrideReason?.trim() ?? current.overrideReason ?? "";
      const nowMs = this.now();

      const service = this.getService(current.serviceId);
      const nextEndsAtMs = nextStartsAtMs + service.durationMin * 60_000;

      if (isReschedule) {
        if (current.status === "cancelled" || current.status === "completed") {
          throw new DomainError(
            "INVALID_TRANSITION",
            "Consultas canceladas ou realizadas nao podem ser remarcadas.",
            422,
          );
        }
        const clinic = this.getClinic(current.clinicId);
        const professional = this.getProfessional(nextProId);
        const blocks = this.getBlocks(clinic.id);
        const appts = this.getAppointments({ clinicId: clinic.id, professionalId: nextProId });
        const explanation = explainSlot({
          clinic,
          professional,
          service,
          startsAtMs: nextStartsAtMs,
          nowMs,
          blocks,
          appointments: appts,
          ignoreAppointmentId: current.id,
        });

        if (!explanation.available && !patch.isOverride) {
          const primary = explanation.violations[0]!;
          throw new DomainError(
            primary.code,
            primary.message,
            primary.code === "SLOT_CONFLICT" ? 409 : 422,
            explanation.violations,
          );
        }

        if (patch.isOverride && overrideReason.length < 5) {
          throw new DomainError(
            "OVERRIDE_REASON_REQUIRED",
            "Encaixe exige justificativa com pelo menos 5 caracteres.",
            400,
          );
        }

        this.releaseLocks(current.id);
        if (OCCUPYING_STATUSES.has(nextStatus) && !patch.isOverride) {
          try {
            this.insertLocks(nextProId, current.id, nextStartsAtMs, nextEndsAtMs);
          } catch {
            throw new DomainError(
              "SLOT_CONFLICT",
              "Novo horario acabou de ser reservado por outro atendimento.",
              409,
            );
          }
        }
        if (patch.isOverride) {
          this.db
            .prepare(
              `INSERT INTO override_audit_logs (id, appointment_id, actor, reason, violations_json, created_at_ms)
               VALUES (?, ?, ?, ?, ?, ?)`,
            )
            .run(
              makeId("ovr"),
              current.id,
              patch.actor ?? "Recepcao",
              overrideReason,
              JSON.stringify(explanation.violations),
              nowMs,
            );
        }
      } else if (nextStatus !== current.status) {
        if (nextStatus === "cancelled" || nextStatus === "no_show") {
          this.releaseLocks(current.id);
        } else if (
          OCCUPYING_STATUSES.has(nextStatus) &&
          !OCCUPYING_STATUSES.has(current.status) &&
          !isOverride
        ) {
          this.insertLocks(nextProId, current.id, nextStartsAtMs, nextEndsAtMs);
        }
      }

      const nextNotes = patch.notes !== undefined ? patch.notes : current.notes;
      this.db
        .prepare(
          `UPDATE appointments
           SET professional_id = ?, starts_at_ms = ?, ends_at_ms = ?, status = ?, notes = ?,
               is_override = ?, override_reason = ?, updated_at_ms = ?
           WHERE id = ?`,
        )
        .run(
          nextProId,
          nextStartsAtMs,
          nextEndsAtMs,
          nextStatus,
          nextNotes,
          isOverride ? 1 : 0,
          isOverride ? overrideReason || null : null,
          nowMs,
          current.id,
        );

      return this.getAppointment(current.id)!;
    });
  }

  deleteAppointment(idOrCode: string): Appointment {
    return this.updateAppointment(idOrCode, { status: "cancelled" });
  }

  createConversation(input: {
    id?: string;
    clinicId?: string;
    patientId: string;
    channel?: string;
  }): Conversation {
    const id = input.id ?? makeId("conv");
    const clinicId = input.clinicId ?? "clinic-sp";
    const nowMs = this.now();
    this.db
      .prepare(
        `INSERT INTO conversations (id, clinic_id, patient_id, channel, status, handoff_reason, handoff_at_ms, created_at_ms, updated_at_ms)
         VALUES (?, ?, ?, ?, 'active', NULL, NULL, ?, ?)`,
      )
      .run(id, clinicId, input.patientId, input.channel ?? "whatsapp", nowMs, nowMs);
    return this.getConversation(id)!;
  }

  getConversation(id: string): Conversation | null {
    const row = this.db.prepare("SELECT * FROM conversations WHERE id = ?").get(id);
    return row ? this.mapConversation(row) : null;
  }

  listConversations(clinicId?: string): Conversation[] {
    const rows = clinicId
      ? this.db.prepare("SELECT * FROM conversations WHERE clinic_id = ? ORDER BY updated_at_ms DESC").all(clinicId)
      : this.db.prepare("SELECT * FROM conversations ORDER BY updated_at_ms DESC").all();
    return rows.map((r) => this.mapConversation(r));
  }

  setConversationStatus(
    id: string,
    status: ConversationStatus,
    handoffReason: string | null = null,
  ): Conversation {
    const conv = this.getConversation(id);
    if (!conv) throw new DomainError("CONVERSATION_NOT_FOUND", `Conversa nao encontrada: ${id}`, 404);
    const nowMs = this.now();
    const handoffAt = status === "handoff_human" ? nowMs : null;
    this.db
      .prepare(
        `UPDATE conversations
         SET status = ?, handoff_reason = ?, handoff_at_ms = ?, updated_at_ms = ?
         WHERE id = ?`,
      )
      .run(status, handoffReason, handoffAt, nowMs, id);
    return this.getConversation(id)!;
  }

  addMessage(input: {
    conversationId: string;
    role: MessageRole;
    content: string;
    toolName?: string | null;
    toolPayload?: unknown;
    receipts?: unknown;
    createdAtMs?: number;
  }): ConversationMessage {
    const id = makeId("msg");
    const ts = input.createdAtMs ?? this.now();
    this.db
      .prepare(
        `INSERT INTO messages (id, conversation_id, role, content, tool_name, tool_payload_json, receipts_json, created_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.conversationId,
        input.role,
        input.content,
        input.toolName ?? null,
        input.toolPayload !== undefined ? JSON.stringify(input.toolPayload) : null,
        input.receipts !== undefined ? JSON.stringify(input.receipts) : null,
        ts,
      );
    this.db.prepare("UPDATE conversations SET updated_at_ms = ? WHERE id = ?").run(ts, input.conversationId);
    const row = this.db.prepare("SELECT * FROM messages WHERE id = ?").get(id)!;
    return this.mapMessage(row);
  }

  getMessages(conversationId: string): ConversationMessage[] {
    const rows = this.db
      .prepare("SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at_ms ASC, rowid ASC")
      .all(conversationId);
    return rows.map((r) => this.mapMessage(r));
  }

  claimWebhookId(webhookId: string): boolean {
    try {
      this.db
        .prepare("INSERT INTO processed_webhook_ids (webhook_id, created_at_ms) VALUES (?, ?)")
        .run(webhookId, this.now());
      return true;
    } catch {
      return false;
    }
  }

  close(): void {
    this.db.close();
  }
}
