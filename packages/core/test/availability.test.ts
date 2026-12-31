import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AnaluStore,
  DomainError,
  buildSeedData,
  explainSlot,
  formatTimeInZone,
  generateFictionalCpf,
  isSpringForwardGap,
  isValidCpf,
  listAvailableSlots,
  localDateTimeToUtcMs,
} from "../dist/index.js";

describe("availability & timezone rules", () => {
  it("generates mathematically valid fictional CPFs", () => {
    for (let i = 1; i <= 20; i += 1) {
      const cpf = generateFictionalCpf(i);
      assert.equal(isValidCpf(cpf), true, `CPF invalido para seed ${i}: ${cpf}`);
    }
    assert.equal(isValidCpf("111.111.111-11"), false);
  });

  it("blocks appointments outside working hours or crossing closing time", () => {
    const nowMs = localDateTimeToUtcMs("2026-06-15", 7, 0, "America/Sao_Paulo"); // Monday
    const store = new AnaluStore({ dbPath: ":memory:", now: () => nowMs });
    const clinic = store.getClinic("clinic-sp");
    const pro = store.getProfessional("pro-rafael"); // 09:00 - 17:00
    const svc60 = store.getService("svc-avaliacao"); // 60 min

    const beforeOpen = explainSlot({
      clinic,
      professional: pro,
      service: svc60,
      startsAtMs: localDateTimeToUtcMs("2026-06-16", 8, 30, "America/Sao_Paulo"),
      nowMs,
      blocks: [],
      appointments: [],
    });
    assert.equal(beforeOpen.available, false);
    assert.ok(beforeOpen.violations.some((v) => v.code === "OUTSIDE_WORKING_HOURS"));

    const crossesClose = explainSlot({
      clinic,
      professional: pro,
      service: svc60,
      startsAtMs: localDateTimeToUtcMs("2026-06-16", 16, 30, "America/Sao_Paulo"),
      nowMs,
      blocks: [],
      appointments: [],
    });
    assert.equal(crossesClose.available, false);
    assert.ok(crossesClose.violations.some((v) => v.code === "OUTSIDE_WORKING_HOURS"));

    const fitsExactClose = explainSlot({
      clinic,
      professional: pro,
      service: svc60,
      startsAtMs: localDateTimeToUtcMs("2026-06-16", 16, 0, "America/Sao_Paulo"),
      nowMs,
      blocks: [],
      appointments: [],
    });
    assert.equal(fitsExactClose.available, true);
    store.close();
  });

  it("enforces minNoticeMin, horizonDays, partial block, and cancelled slot release", () => {
    const nowMs = localDateTimeToUtcMs("2026-06-15", 9, 0, "America/Sao_Paulo");
    const store = new AnaluStore({ dbPath: ":memory:", now: () => nowMs });
    const clinic = store.getClinic("clinic-sp"); // notice 30m, horizon 60d
    const pro = store.getProfessional("pro-camila");
    const svc15 = store.getService("svc-retorno");
    const svc30 = store.getService("svc-consulta");

    const tooSoon = explainSlot({
      clinic,
      professional: pro,
      service: svc15,
      startsAtMs: localDateTimeToUtcMs("2026-06-15", 9, 15, "America/Sao_Paulo"),
      nowMs,
      blocks: [],
      appointments: [],
    });
    assert.equal(tooSoon.available, false);
    assert.ok(tooSoon.violations.some((v) => v.code === "BEFORE_MIN_NOTICE"));

    const tooFar = explainSlot({
      clinic,
      professional: pro,
      service: svc30,
      startsAtMs: localDateTimeToUtcMs("2026-09-01", 10, 0, "America/Sao_Paulo"),
      nowMs,
      blocks: [],
      appointments: [],
    });
    assert.equal(tooFar.available, false);
    assert.ok(tooFar.violations.some((v) => v.code === "BEYOND_HORIZON"));

    const partialBlock = [
      {
        id: "blk-1",
        clinicId: clinic.id,
        professionalId: pro.id,
        startsAtMs: localDateTimeToUtcMs("2026-06-16", 13, 0, "America/Sao_Paulo"),
        endsAtMs: localDateTimeToUtcMs("2026-06-16", 15, 0, "America/Sao_Paulo"),
        isFullDay: false,
        reason: "Reuniao",
      },
    ];
    const blocked = explainSlot({
      clinic,
      professional: pro,
      service: svc30,
      startsAtMs: localDateTimeToUtcMs("2026-06-16", 14, 0, "America/Sao_Paulo"),
      nowMs,
      blocks: partialBlock,
      appointments: [],
    });
    assert.equal(blocked.available, false);
    assert.ok(blocked.violations.some((v) => v.code === "BLOCKED_PARTIAL"));

    // Create and cancel an appointment -> slot becomes free again
    const slotMs = localDateTimeToUtcMs("2026-06-17", 10, 0, "America/Sao_Paulo");
    const created = store.createAppointment({
      clinicId: clinic.id,
      professionalId: pro.id,
      serviceId: svc30.id,
      patientId: "pat-01",
      patientName: "Claudia Ferreira",
      startsAtMs: slotMs,
    });
    assert.equal(
      explainSlot({
        clinic,
        professional: pro,
        service: svc30,
        startsAtMs: slotMs,
        nowMs,
        blocks: [],
        appointments: store.getAppointments({ professionalId: pro.id }),
      }).available,
      false,
    );

    store.updateAppointment(created.id, { status: "cancelled" });
    assert.equal(
      explainSlot({
        clinic,
        professional: pro,
        service: svc30,
        startsAtMs: slotMs,
        nowMs,
        blocks: [],
        appointments: store.getAppointments({ professionalId: pro.id }),
      }).available,
      true,
    );
    // Reject invalid status transition on cancelled appointment (422 INVALID_TRANSITION)
    assert.throws(
      () => store.updateAppointment(created.id, { status: "confirmed" }),
      (err: unknown) => err instanceof DomainError && err.code === "INVALID_TRANSITION" && err.status === 422,
    );
    store.close();
  });

  it("detects DST spring-forward gap in America/New_York and validates 100% of non-override seed data", () => {
    // 2026-03-08 02:30 does not exist in America/New_York (jumps 02:00 -> 03:00)
    assert.equal(isSpringForwardGap("2026-03-08", 2, 30, "America/New_York"), true);
    assert.equal(isSpringForwardGap("2026-03-08", 3, 30, "America/New_York"), false);

    // Every non-override seeded appointment must pass working hours, blocks, and non-overlap rules
    const dec31 = localDateTimeToUtcMs("2026-12-31", 12, 0, "America/Sao_Paulo");
    const bundle = buildSeedData(dec31);
    for (const appt of bundle.appointments) {
      if (appt.isOverride) continue;
      const clinic = bundle.clinics.find((c) => c.id === appt.clinicId)!;
      const pro = bundle.professionals.find((p) => p.id === appt.professionalId)!;
      const svc = bundle.services.find((s) => s.id === appt.serviceId)!;
      const check = explainSlot({
        clinic,
        professional: pro,
        service: svc,
        startsAtMs: appt.startsAtMs,
        nowMs: appt.startsAtMs - 86_400_000, // ignore past-time so we strictly test schedule rules
        blocks: bundle.blocks.filter((b) => b.clinicId === clinic.id),
        appointments: bundle.appointments.filter((a) => a.clinicId === clinic.id && !a.isOverride),
        ignoreAppointmentId: appt.id,
      });
      assert.equal(
        check.available,
        true,
        `Seed invalido para ${appt.code}: ${JSON.stringify(check.violations)}`,
      );
    }
  });

  it("handles 15/30/60 min durations accurately in slot listing", () => {
    const nowMs = localDateTimeToUtcMs("2026-06-15", 7, 0, "America/Sao_Paulo");
    const store = new AnaluStore({ dbPath: ":memory:", now: () => nowMs, seed: true });
    const clinic = store.getClinic("clinic-sp");
    const pro = store.getProfessional("pro-rafael");
    const svc15 = store.getService("svc-retorno");
    const svc30 = store.getService("svc-consulta");
    const svc60 = store.getService("svc-avaliacao");

    const day = "2026-06-22"; // Monday with zero seeded appts
    const s15 = listAvailableSlots({
      clinic,
      professional: pro,
      service: svc15,
      dateYmd: day,
      nowMs,
      blocks: [],
      appointments: [],
    });
    const s30 = listAvailableSlots({
      clinic,
      professional: pro,
      service: svc30,
      dateYmd: day,
      nowMs,
      blocks: [],
      appointments: [],
    });
    const s60 = listAvailableSlots({
      clinic,
      professional: pro,
      service: svc60,
      dateYmd: day,
      nowMs,
      blocks: [],
      appointments: [],
    });
    // 09:00-17:00 = 8h = 32 steps of 15 min
    assert.equal(s15.length, 32);
    assert.equal(s30.length, 31);
    assert.equal(s60.length, 29);
    store.close();
  });

  it("computes Manaus (UTC-4) vs UTC and America/New_York DST accurately", () => {
    const maoMs = localDateTimeToUtcMs("2026-06-15", 9, 0, "America/Manaus");
    assert.equal(formatTimeInZone(maoMs, "UTC"), "13:00");
    assert.equal(formatTimeInZone(maoMs, "America/Sao_Paulo"), "10:00");

    // Winter in New York (EST = UTC-5) vs Summer (EDT = UTC-4)
    const nyWinter = localDateTimeToUtcMs("2026-01-15", 10, 0, "America/New_York");
    const nySummer = localDateTimeToUtcMs("2026-07-15", 10, 0, "America/New_York");
    assert.equal(formatTimeInZone(nyWinter, "UTC"), "15:00");
    assert.equal(formatTimeInZone(nySummer, "UTC"), "14:00");
  });

  it("allows explicit encaixe override with required justification and audit log", () => {
    const nowMs = localDateTimeToUtcMs("2026-06-15", 7, 0, "America/Sao_Paulo");
    const store = new AnaluStore({ dbPath: ":memory:", now: () => nowMs });
    const slotMs = localDateTimeToUtcMs("2026-06-22", 10, 0, "America/Sao_Paulo");

    store.createAppointment({
      clinicId: "clinic-sp",
      professionalId: "pro-camila",
      serviceId: "svc-consulta",
      patientId: "pat-01",
      patientName: "Claudia Ferreira",
      startsAtMs: slotMs,
    });

    assert.throws(
      () =>
        store.createAppointment({
          clinicId: "clinic-sp",
          professionalId: "pro-camila",
          serviceId: "svc-consulta",
          patientId: "pat-02",
          patientName: "Joao Pedro",
          startsAtMs: slotMs,
          isOverride: true,
          overrideReason: "ok",
        }),
      /justificativa/i,
    );

    const enc = store.createAppointment({
      clinicId: "clinic-sp",
      professionalId: "pro-camila",
      serviceId: "svc-consulta",
      patientId: "pat-02",
      patientName: "Joao Pedro",
      startsAtMs: slotMs,
      isOverride: true,
      overrideReason: "Prioridade clinica autorizada pela Dra. Camila",
      actor: "Recepcao SP",
    });

    assert.equal(enc.isOverride, true);
    const logs = store.getOverrideAuditLogs(enc.id);
    assert.equal(logs.length, 1);
    assert.equal(logs[0]?.actor, "Recepcao SP");
    assert.ok(logs[0]?.violations.some((v) => v.code === "SLOT_CONFLICT"));
    store.close();
  });
});
