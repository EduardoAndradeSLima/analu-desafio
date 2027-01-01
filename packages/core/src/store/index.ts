import { buildSeedData } from "../seed-data.js";
import { openSqlite, type SqliteDatabase } from "../sqlite-driver.js";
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
  UpdateAppointmentInput,
} from "../types.js";
import {
  AppointmentsRepo,
  DomainError,
  LOCK_BUCKET_MIN,
  OCCUPYING_STATUSES,
  getBucketEpochMinutes,
} from "./appointments.repo.js";
import { ConversationsRepo } from "./conversations.repo.js";
import {
  mapBlock,
  mapClinic,
  mapPatient,
  mapProfessional,
  mapService,
} from "./mappers.js";
import { SCHEMA_SQL } from "./schema.js";

export { DomainError, LOCK_BUCKET_MIN, getBucketEpochMinutes };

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
  private readonly appointmentsRepo: AppointmentsRepo;
  private readonly conversationsRepo: ConversationsRepo;
  private codeCounter = 500;

  constructor(options: StoreOptions = {}) {
    const opened = openSqlite(options.dbPath ?? ":memory:");
    this.db = opened.db;
    this.resolvedPath = opened.resolvedPath;
    this.driver = opened.driver;
    this.nowFn = options.now ?? (() => Date.now());
    this.db.exec(SCHEMA_SQL);

    this.appointmentsRepo = new AppointmentsRepo({
      db: this.db,
      now: () => this.nowFn(),
      nextCode: () => this.nextCode(),
      runImmediate: (fn) => this.runImmediate(fn),
      getClinic: (id) => this.getClinic(id),
      getProfessional: (id) => this.getProfessional(id),
      getService: (id) => this.getService(id),
      getBlocks: (cid) => this.getBlocks(cid),
    });
    this.conversationsRepo = new ConversationsRepo({
      db: this.db,
      now: () => this.nowFn(),
    });

    const existing = this.db.prepare("SELECT COUNT(*) as cnt FROM clinics").get();
    if ((options.seed ?? true) && Number(existing?.cnt ?? 0) === 0) {
      this.seed();
    }
    this.syncCodeCounter();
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
      try { this.db.exec("ROLLBACK"); } catch { /* ignore */ }
      throw err;
    }
  }

  private seed(): void {
    const bundle = buildSeedData(this.nowFn());
    this.runImmediate(() => {
      const cStmt = this.db.prepare(`INSERT INTO clinics (id, name, city, time_zone, slot_step_min, min_notice_min, horizon_days, address, phone, policies_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      for (const c of bundle.clinics) cStmt.run(c.id, c.name, c.city, c.timeZone, c.slotStepMin, c.minNoticeMin, c.horizonDays, c.address, c.phone, JSON.stringify(c.policies));
      const pStmt = this.db.prepare(`INSERT INTO professionals (id, clinic_id, name, specialty, registry_code, working_hours_json) VALUES (?, ?, ?, ?, ?, ?)`);
      for (const p of bundle.professionals) pStmt.run(p.id, p.clinicId, p.name, p.specialty, p.registryCode, JSON.stringify(p.workingHours));
      const sStmt = this.db.prepare(`INSERT INTO services (id, clinic_id, name, duration_min, price_brl, description) VALUES (?, ?, ?, ?, ?, ?)`);
      for (const s of bundle.services) sStmt.run(s.id, s.clinicId, s.name, s.durationMin, s.priceBrl, s.description);
      const bStmt = this.db.prepare(`INSERT INTO blocks (id, clinic_id, professional_id, starts_at_ms, ends_at_ms, is_full_day, reason) VALUES (?, ?, ?, ?, ?, ?, ?)`);
      for (const b of bundle.blocks) bStmt.run(b.id, b.clinicId, b.professionalId, b.startsAtMs, b.endsAtMs, b.isFullDay ? 1 : 0, b.reason);
      const ptStmt = this.db.prepare(`INSERT INTO patients (id, clinic_id, name, phone, cpf, birth_date) VALUES (?, ?, ?, ?, ?, ?)`);
      for (const pt of bundle.patients) ptStmt.run(pt.id, pt.clinicId, pt.name, pt.phone, pt.cpf, pt.birthDate ?? null);
      const aStmt = this.db.prepare(`INSERT INTO appointments (id, code, clinic_id, professional_id, service_id, patient_id, patient_name, beneficiary_name, starts_at_ms, ends_at_ms, status, notes, is_override, override_reason, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      for (const a of bundle.appointments) {
        aStmt.run(a.id, a.code, a.clinicId, a.professionalId, a.serviceId, a.patientId, a.patientName, a.beneficiaryName, a.startsAtMs, a.endsAtMs, a.status, a.notes, a.isOverride ? 1 : 0, a.overrideReason, a.createdAtMs, a.updatedAtMs);
        if (OCCUPYING_STATUSES.has(a.status) && !a.isOverride) this.appointmentsRepo.insertLocks(a.professionalId, a.id, a.startsAtMs, a.endsAtMs);
      }
      const oStmt = this.db.prepare(`INSERT INTO override_audit_logs (id, appointment_id, actor, reason, violations_json, created_at_ms) VALUES (?, ?, ?, ?, ?, ?)`);
      for (const log of bundle.overrideLogs) oStmt.run(log.id, log.appointmentId, log.actor, log.reason, JSON.stringify(log.violations), log.createdAtMs);
      const convStmt = this.db.prepare(`INSERT INTO conversations (id, clinic_id, patient_id, channel, status, handoff_reason, handoff_at_ms, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      for (const cv of bundle.conversations) convStmt.run(cv.id, cv.clinicId, cv.patientId, cv.channel, cv.status, cv.handoffReason, cv.handoffAtMs, cv.createdAtMs, cv.updatedAtMs);
      const mStmt = this.db.prepare(`INSERT INTO messages (id, conversation_id, role, content, tool_name, tool_payload_json, receipts_json, created_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
      for (const msg of bundle.messages) mStmt.run(msg.id, msg.conversationId, msg.role, msg.content, msg.toolName, msg.toolPayloadJson, msg.receiptsJson, msg.createdAtMs);
    });
  }

  getClinics(): Clinic[] { return this.db.prepare("SELECT * FROM clinics ORDER BY id").all().map(mapClinic); }
  getClinic(clinicId = "clinic-sp"): Clinic {
    const row = this.db.prepare("SELECT * FROM clinics WHERE id = ?").get(clinicId);
    if (!row) throw new DomainError("CLINIC_NOT_FOUND", `Clínica não encontrada: ${clinicId}`, 404);
    return mapClinic(row);
  }
  getProfessionals(clinicId?: string): Professional[] {
    return (clinicId ? this.db.prepare("SELECT * FROM professionals WHERE clinic_id = ? ORDER BY name").all(clinicId) : this.db.prepare("SELECT * FROM professionals ORDER BY name").all()).map(mapProfessional);
  }
  getProfessional(id: string): Professional {
    const row = this.db.prepare("SELECT * FROM professionals WHERE id = ?").get(id);
    if (!row) throw new DomainError("PROFESSIONAL_NOT_FOUND", `Profissional não encontrado: ${id}`, 404);
    return mapProfessional(row);
  }
  getServices(clinicId?: string): Service[] {
    return (clinicId ? this.db.prepare("SELECT * FROM services WHERE clinic_id = ? ORDER BY duration_min").all(clinicId) : this.db.prepare("SELECT * FROM services ORDER BY duration_min").all()).map(mapService);
  }
  getService(id: string): Service {
    const row = this.db.prepare("SELECT * FROM services WHERE id = ?").get(id);
    if (!row) throw new DomainError("SERVICE_NOT_FOUND", `Serviço não encontrado: ${id}`, 404);
    return mapService(row);
  }
  getBlocks(clinicId?: string): ScheduleBlock[] {
    return (clinicId ? this.db.prepare("SELECT * FROM blocks WHERE clinic_id = ? ORDER BY starts_at_ms").all(clinicId) : this.db.prepare("SELECT * FROM blocks ORDER BY starts_at_ms").all()).map(mapBlock);
  }
  getPatients(clinicId?: string): Patient[] {
    return (clinicId ? this.db.prepare("SELECT * FROM patients WHERE clinic_id = ? ORDER BY name").all(clinicId) : this.db.prepare("SELECT * FROM patients ORDER BY name").all()).map(mapPatient);
  }

  getAppointments(filters?: { clinicId?: string; professionalId?: string; patientId?: string; status?: AppointmentStatus; fromMs?: number; toMs?: number }): Appointment[] { return this.appointmentsRepo.list(filters); }
  getAppointment(idOrCode: string): Appointment | null { return this.appointmentsRepo.get(idOrCode); }
  ensureAppointmentSnapshot(snapshot: Appointment): void { this.appointmentsRepo.ensureSnapshot(snapshot); }
  getOverrideAuditLogs(appointmentId?: string): OverrideAuditLog[] { return this.appointmentsRepo.getOverrideLogs(appointmentId); }
  createAppointment(input: CreateAppointmentInput): Appointment { return this.appointmentsRepo.create(input); }
  updateAppointment(idOrCode: string, patch: UpdateAppointmentInput): Appointment { return this.appointmentsRepo.update(idOrCode, patch); }
  deleteAppointment(idOrCode: string): Appointment { return this.appointmentsRepo.update(idOrCode, { status: "cancelled" }); }

  createConversation(input: { id?: string; clinicId?: string; patientId: string; channel?: string }): Conversation { return this.conversationsRepo.create(input); }
  getConversation(id: string): Conversation | null { return this.conversationsRepo.get(id); }
  listConversations(clinicId?: string): Conversation[] { return this.conversationsRepo.list(clinicId); }
  setConversationStatus(id: string, status: ConversationStatus, handoffReason: string | null = null): Conversation { return this.conversationsRepo.setStatus(id, status, handoffReason); }
  addMessage(input: { id?: string; conversationId: string; role: MessageRole; content: string; toolName?: string | null; toolPayload?: unknown; receipts?: unknown; createdAtMs?: number }): ConversationMessage { return this.conversationsRepo.addMessage(input); }
  syncConversationSnapshot(input: { id: string; clinicId: string; patientId: string; status?: ConversationStatus; messages?: Array<{ id: string; role: MessageRole; content: string; receiptsJson?: string | null; createdAtMs: number }> }): Conversation { return this.conversationsRepo.syncSnapshot(input); }
  getMessages(conversationId: string): ConversationMessage[] { return this.conversationsRepo.getMessages(conversationId); }
  claimWebhookId(webhookId: string): boolean { return this.conversationsRepo.claimWebhookId(webhookId); }
  close(): void { this.db.close(); }
}
