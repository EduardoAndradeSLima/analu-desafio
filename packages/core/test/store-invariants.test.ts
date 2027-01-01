import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AnaluStore, DomainError, getBucketEpochMinutes, localDateTimeToUtcMs } from "../dist/index.js";

describe("store domain invariants", () => {
  it("rejects cross-clinic professional or service in create() and update()", () => {
    const nowMs = localDateTimeToUtcMs("2026-06-15", 7, 0, "America/Sao_Paulo");
    const store = new AnaluStore({ dbPath: ":memory:", now: () => nowMs });
    const slotMs = localDateTimeToUtcMs("2026-06-24", 10, 0, "America/Sao_Paulo");

    assert.throws(
      () =>
        store.createAppointment({
          clinicId: "clinic-sp",
          professionalId: "pro-helena", // Manaus
          serviceId: "svc-consulta",
          patientId: "pat-01",
          patientName: "Claudia Ferreira",
          startsAtMs: slotMs,
        }),
      (err: unknown) => err instanceof DomainError && err.code === "CLINIC_MISMATCH" && err.status === 422,
    );

    const valid = store.createAppointment({
      clinicId: "clinic-sp",
      professionalId: "pro-camila",
      serviceId: "svc-consulta",
      patientId: "pat-01",
      patientName: "Claudia Ferreira",
      startsAtMs: slotMs,
    });

    assert.throws(
      () => store.updateAppointment(valid.id, { professionalId: "pro-helena" }),
      (err: unknown) => err instanceof DomainError && err.code === "CLINIC_MISMATCH" && err.status === 422,
    );
    store.close();
  });

  it("reactivates no_show to awaiting_confirmation on reschedule and acquires slot locks atomically", () => {
    const pastNow = localDateTimeToUtcMs("2026-06-15", 7, 0, "America/Sao_Paulo");
    let clock = pastNow;
    const store = new AnaluStore({ dbPath: ":memory:", now: () => clock });
    const origMs = localDateTimeToUtcMs("2026-06-15", 12, 0, "America/Sao_Paulo");

    const appt = store.createAppointment({
      clinicId: "clinic-sp",
      professionalId: "pro-camila",
      serviceId: "svc-consulta",
      patientId: "pat-01",
      patientName: "Claudia Ferreira",
      startsAtMs: origMs,
    });

    clock = origMs + 10 * 60_000;
    store.updateAppointment(appt.id, { status: "no_show" });

    const newMs = localDateTimeToUtcMs("2026-06-24", 11, 0, "America/Sao_Paulo");
    assert.throws(
      () => store.updateAppointment(appt.id, { startsAtMs: newMs, status: "no_show" }),
      (err: unknown) => err instanceof DomainError && err.code === "INVALID_TRANSITION" && err.status === 422,
    );

    const moved = store.updateAppointment(appt.id, { startsAtMs: newMs });
    assert.equal(moved.status, "awaiting_confirmation");

    // Verify slot locks exist in SQLite for the new slot
    const buckets = getBucketEpochMinutes(moved.startsAtMs, moved.endsAtMs);
    const lockRows = store.db
      .prepare("SELECT bucket_epoch_min FROM appointment_slot_locks WHERE appointment_id = ?")
      .all(moved.id);
    assert.equal(lockRows.length, buckets.length);
    store.close();
  });

  it("clears override flag when rescheduling an ENC appointment into a free slot, or logs new override audit", () => {
    const nowMs = localDateTimeToUtcMs("2026-06-15", 7, 0, "America/Sao_Paulo");
    const store = new AnaluStore({ dbPath: ":memory:", now: () => nowMs });
    const slot1 = localDateTimeToUtcMs("2026-06-24", 10, 0, "America/Sao_Paulo");
    const slot2 = localDateTimeToUtcMs("2026-06-24", 14, 0, "America/Sao_Paulo");

    const enc = store.createAppointment({
      clinicId: "clinic-sp",
      professionalId: "pro-camila",
      serviceId: "svc-consulta",
      patientId: "pat-01",
      patientName: "Claudia Ferreira",
      startsAtMs: slot1,
      isOverride: true,
      overrideReason: "Prioridade clinica inicial",
    });
    assert.equal(enc.isOverride, true);
    assert.equal(store.getOverrideAuditLogs(enc.id).length, 1);

    // Move without isOverride -> validates normally and drops ENC flag
    const regular = store.updateAppointment(enc.id, { startsAtMs: slot2 });
    assert.equal(regular.isOverride, false);
    assert.equal(regular.overrideReason, null);

    // Move with explicit isOverride:true -> writes a NEW override_audit_logs entry
    const slot3 = localDateTimeToUtcMs("2026-06-24", 15, 0, "America/Sao_Paulo");
    const encAgain = store.updateAppointment(enc.id, {
      startsAtMs: slot3,
      isOverride: true,
      overrideReason: "Novo encaixe autorizado pela equipe",
    });
    assert.equal(encAgain.isOverride, true);
    assert.equal(store.getOverrideAuditLogs(enc.id).length, 2);
    store.close();
  });

  it("allows uncancelling to awaiting_confirmation when free, blocks on 409 conflict, and supports uncancelling onto a new slot", () => {
    const nowMs = localDateTimeToUtcMs("2026-06-15", 7, 0, "America/Sao_Paulo");
    const store = new AnaluStore({ dbPath: ":memory:", now: () => nowMs });
    const slotA = localDateTimeToUtcMs("2026-06-24", 9, 0, "America/Sao_Paulo");
    const slotB = localDateTimeToUtcMs("2026-06-24", 11, 0, "America/Sao_Paulo");

    const appt = store.createAppointment({
      clinicId: "clinic-sp",
      professionalId: "pro-camila",
      serviceId: "svc-consulta",
      patientId: "pat-01",
      patientName: "Claudia Ferreira",
      startsAtMs: slotA,
    });

    // Cancel releases locks, uncancel in same slot restores status & locks
    store.updateAppointment(appt.id, { status: "cancelled" });
    assert.equal(
      store.db.prepare("SELECT bucket_epoch_min FROM appointment_slot_locks WHERE appointment_id = ?").all(appt.id).length,
      0,
    );
    const restored = store.updateAppointment(appt.id, { status: "awaiting_confirmation" });
    assert.equal(restored.status, "awaiting_confirmation");
    assert.equal(
      store.db.prepare("SELECT bucket_epoch_min FROM appointment_slot_locks WHERE appointment_id = ?").all(appt.id).length,
      getBucketEpochMinutes(restored.startsAtMs, restored.endsAtMs).length,
    );

    // Cancel again, let another patient take slotA -> uncancel in place fails with 409
    store.updateAppointment(appt.id, { status: "cancelled" });
    store.createAppointment({
      clinicId: "clinic-sp",
      professionalId: "pro-camila",
      serviceId: "svc-consulta",
      patientId: "pat-02",
      patientName: "Outro Paciente",
      startsAtMs: slotA,
    });
    assert.throws(
      () => store.updateAppointment(appt.id, { status: "awaiting_confirmation" }),
      (err: unknown) => err instanceof DomainError && err.code === "SLOT_CONFLICT" && err.status === 409,
    );

    // Uncancel directly onto free slotB succeeds and acquires new locks
    const movedRestored = store.updateAppointment(appt.id, {
      status: "awaiting_confirmation",
      startsAtMs: slotB,
    });
    assert.equal(movedRestored.status, "awaiting_confirmation");
    assert.equal(movedRestored.startsAtMs, slotB);
    assert.equal(
      store.db.prepare("SELECT bucket_epoch_min FROM appointment_slot_locks WHERE appointment_id = ?").all(appt.id).length,
      getBucketEpochMinutes(movedRestored.startsAtMs, movedRestored.endsAtMs).length,
    );
    store.close();
  });
});
