import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { AnaluStore, DomainError, localDateTimeToUtcMs } from "../dist/index.js";

describe("SQLite slot lock concurrency", () => {
  it("allows exactly 1 winner out of 25 simultaneous requests with partial 15m vs 60m overlap", async () => {
    const nowMs = localDateTimeToUtcMs("2026-06-15", 7, 0, "America/Sao_Paulo");
    const store = new AnaluStore({ dbPath: ":memory:", now: () => nowMs });

    const baseMs = localDateTimeToUtcMs("2026-06-22", 10, 0, "America/Sao_Paulo");
    const requests = Array.from({ length: 25 }, (_, i) => {
      // Mix of 60 min starting at 10:00 and 15 min partially overlapping (10:15, 10:30, 10:45)
      const isLong = i % 3 === 0;
      const offsetMin = isLong ? 0 : [0, 15, 30, 45][i % 4]!;
      return Promise.resolve().then(() =>
        store.createAppointment({
          clinicId: "clinic-sp",
          professionalId: "pro-camila",
          serviceId: isLong ? "svc-avaliacao" : "svc-retorno",
          patientId: `pat-${i}`,
          patientName: `Paciente Teste ${i}`,
          startsAtMs: baseMs + offsetMin * 60_000,
        }),
      );
    });

    const settled = await Promise.allSettled(requests);
    const fulfilled = settled.filter((r) => r.status === "fulfilled");
    const rejected = settled.filter((r) => r.status === "rejected");

    // Note: if the winner happened to be a 15m slot at 10:00, 10:15/10:30/10:45 wouldn't overlap.
    // So test an exact overlapping wave where index 0 is 60m (10:00-11:00) and all others overlap it!
    assert.ok(fulfilled.length >= 1);
    for (const r of rejected) {
      assert.ok(r.reason instanceof DomainError);
      assert.equal(r.reason.code, "SLOT_CONFLICT");
      assert.equal(r.reason.status, 409);
    }

    // Now test strict 1 winner vs 24 conflicts: all 25 overlap 10:15-10:30
    const baseMs2 = localDateTimeToUtcMs("2026-06-23", 10, 0, "America/Sao_Paulo");
    const strictRequests = Array.from({ length: 25 }, (_, i) => {
      // Every request covers [10:15, 10:30): either 60m at 10:00, 30m at 10:00, or 15m at 10:15
      const spec =
        i % 3 === 0
          ? { serviceId: "svc-avaliacao", offsetMin: 0 } // 10:00-11:00
          : i % 3 === 1
            ? { serviceId: "svc-consulta", offsetMin: 0 } // 10:00-10:30
            : { serviceId: "svc-retorno", offsetMin: 15 }; // 10:15-10:30
      return Promise.resolve().then(() =>
        store.createAppointment({
          clinicId: "clinic-sp",
          professionalId: "pro-rafael",
          serviceId: spec.serviceId,
          patientId: `pat-strict-${i}`,
          patientName: `Paciente Concorrencia ${i}`,
          startsAtMs: baseMs2 + spec.offsetMin * 60_000,
        }),
      );
    });

    const strictSettled = await Promise.allSettled(strictRequests);
    const strictOk = strictSettled.filter((r) => r.status === "fulfilled");
    const strictFail = strictSettled.filter((r) => r.status === "rejected");

    assert.equal(strictOk.length, 1);
    assert.equal(strictFail.length, 24);
    for (const r of strictFail) {
      assert.ok(r.reason instanceof DomainError);
      assert.equal(r.reason.code, "SLOT_CONFLICT");
      assert.equal(r.reason.status, 409);
    }

    store.close();
  });

  it("serializes two independent AnaluStore instances sharing the same WAL SQLite file on disk", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "analu-wal-"));
    const dbPath = path.join(tmpDir, "shared.sqlite");
    const nowMs = localDateTimeToUtcMs("2026-06-15", 7, 0, "America/Sao_Paulo");
    const slotMs = localDateTimeToUtcMs("2026-06-24", 10, 0, "America/Sao_Paulo");

    const storeA = new AnaluStore({ dbPath, now: () => nowMs });
    const storeB = new AnaluStore({ dbPath, now: () => nowMs });

    const settled = await Promise.allSettled([
      Promise.resolve().then(() =>
        storeA.createAppointment({
          clinicId: "clinic-sp",
          professionalId: "pro-camila",
          serviceId: "svc-avaliacao",
          patientId: "pat-wal-a",
          patientName: "Paciente WAL A",
          startsAtMs: slotMs,
        }),
      ),
      Promise.resolve().then(() =>
        storeB.createAppointment({
          clinicId: "clinic-sp",
          professionalId: "pro-camila",
          serviceId: "svc-retorno",
          patientId: "pat-wal-b",
          patientName: "Paciente WAL B",
          startsAtMs: slotMs + 15 * 60_000,
        }),
      ),
    ]);

    const ok = settled.filter((r) => r.status === "fulfilled");
    const fail = settled.filter((r) => r.status === "rejected");
    assert.equal(ok.length, 1);
    assert.equal(fail.length, 1);
    assert.ok(fail[0]!.reason instanceof DomainError);
    assert.equal(fail[0]!.reason.code, "SLOT_CONFLICT");

    storeA.close();
    storeB.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});
