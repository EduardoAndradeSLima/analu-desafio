import {
  AppointmentStatusSchema,
  CreateAppointmentInputSchema,
  DomainError,
  UpdateAppointmentInputSchema,
  formatTimeInZone,
  getAppointmentMenuActions,
  getZonedParts,
  listAvailableSlots,
  type AnaluStore,
  type Appointment,
  type AppointmentStatus,
} from "@analu/core";
import { Hono, type Context } from "hono";

function normalizeSearch(value: string): string {
  return value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function shouldSimulateFailure(c: Context): boolean {
  const hdr = c.req.header("x-simulate-failure");
  const q = c.req.query("simulateFail");
  return hdr === "1" || hdr === "true" || q === "1" || q === "true";
}

function parseOptionalFiniteMs(raw: string | undefined, field: string): number | undefined {
  if (raw === undefined || raw === "") return undefined;
  const num = Number(raw);
  if (!Number.isFinite(num)) {
    throw new DomainError("INVALID_PARAM", `Parâmetro ${field} inválido.`, 400);
  }
  return num;
}

export function createAgendaRoutes(store: AnaluStore, nowFn: () => number) {
  const router = new Hono();

  router.get("/api/clinic", (c) => {
    const clinicId = c.req.query("clinicId") ?? "clinic-sp";
    return c.json({ clinic: store.getClinic(clinicId), clinics: store.getClinics() });
  });

  router.get("/api/professionals", (c) =>
    c.json({ professionals: store.getProfessionals(c.req.query("clinicId") || undefined) }),
  );

  router.get("/api/services", (c) =>
    c.json({ services: store.getServices(c.req.query("clinicId") || undefined) }),
  );

  router.get("/api/blocks", (c) =>
    c.json({ blocks: store.getBlocks(c.req.query("clinicId") || undefined) }),
  );

  router.get("/api/patients", (c) =>
    c.json({ patients: store.getPatients(c.req.query("clinicId") || undefined) }),
  );

  router.get("/api/override-logs", (c) =>
    c.json({ logs: store.getOverrideAuditLogs(c.req.query("appointmentId") || undefined) }),
  );

  router.get("/api/availability", (c) => {
    const clinicId = c.req.query("clinicId") ?? "clinic-sp";
    const clinic = store.getClinic(clinicId);
    const proId = c.req.query("professionalId");
    const svcId = c.req.query("serviceId");
    const professional = proId ? store.getProfessional(proId) : store.getProfessionals(clinicId)[0]!;
    if (professional.clinicId !== clinic.id) {
      throw new DomainError("PROFESSIONAL_NOT_FOUND", `Profissional não pertence à clínica ${clinic.id}.`, 404);
    }
    const service = svcId
      ? store.getService(svcId)
      : store.getServices(clinicId).find((s) => s.durationMin === 30) ?? store.getServices(clinicId)[0]!;
    if (service.clinicId !== clinic.id) {
      throw new DomainError("SERVICE_NOT_FOUND", `Serviço não pertence à clínica ${clinic.id}.`, 404);
    }
    const dateYmd = c.req.query("dateYmd") ?? getZonedParts(nowFn(), clinic.timeZone).ymd;
    const ignoreAppointmentId = c.req.query("ignoreAppointmentId") || undefined;

    const slots = listAvailableSlots({
      clinic,
      professional,
      service,
      dateYmd,
      nowMs: nowFn(),
      blocks: store.getBlocks(clinicId),
      appointments: store.getAppointments({ clinicId, professionalId: professional.id }),
      ignoreAppointmentId,
    }).map((s) => ({
      startsAtMs: s.startsAtMs,
      endsAtMs: s.endsAtMs,
      label: formatTimeInZone(s.startsAtMs, clinic.timeZone),
    }));

    return c.json({
      clinicId,
      professionalId: professional.id,
      serviceId: service.id,
      dateYmd,
      timeZone: clinic.timeZone,
      slots,
    });
  });

  router.get("/api/appointments", (c) => {
    const clinicId = c.req.query("clinicId") || undefined;
    const professionalId = c.req.query("professionalId") || undefined;
    const statusRaw = c.req.query("status");
    const status =
      statusRaw && statusRaw !== "all"
        ? (AppointmentStatusSchema.parse(statusRaw) as AppointmentStatus)
        : undefined;
    const fromMs = parseOptionalFiniteMs(c.req.query("fromMs"), "fromMs");
    const toMs = parseOptionalFiniteMs(c.req.query("toMs"), "toMs");
    const q = c.req.query("q")?.trim() ?? "";

    let items = store.getAppointments({ clinicId, professionalId, status, fromMs, toMs });
    if (q) {
      const norm = normalizeSearch(q);
      items = items.filter(
        (a) =>
          normalizeSearch(a.patientName).includes(norm) ||
          normalizeSearch(a.code).includes(norm) ||
          (a.beneficiaryName ? normalizeSearch(a.beneficiaryName).includes(norm) : false),
      );
    }

    const nowMs = nowFn();
    return c.json({
      appointments: items.map((a) => ({ ...a, menuActions: getAppointmentMenuActions(a, nowMs) })),
      nowMs,
    });
  });

  router.get("/api/appointments/:id/menu", (c) => {
    const appt = store.getAppointment(c.req.param("id"));
    if (!appt) throw new DomainError("APPOINTMENT_NOT_FOUND", "Consulta não encontrada.", 404);
    return c.json({ actions: getAppointmentMenuActions(appt, nowFn()) });
  });

  router.post("/api/appointments", async (c) => {
    if (shouldSimulateFailure(c)) {
      return c.json({ error: "SIMULATED_FAILURE", message: "Falha simulada de rede (15%) — operação revertida." }, 503);
    }
    const body = CreateAppointmentInputSchema.parse(await c.req.json());
    const created = store.createAppointment(body);
    return c.json({ appointment: { ...created, menuActions: getAppointmentMenuActions(created, nowFn()) } }, 201);
  });

  router.patch("/api/appointments/:id", async (c) => {
    if (shouldSimulateFailure(c)) {
      return c.json({ error: "SIMULATED_FAILURE", message: "Falha simulada de rede — alteração revertida." }, 503);
    }
    const rawBody = (await c.req.json()) as Record<string, unknown>;
    const { syncAppointment, ...patchRaw } = rawBody;
    if (syncAppointment && typeof syncAppointment === "object") {
      const snap = syncAppointment as Appointment;
      if (snap.id && snap.code && snap.clinicId && snap.professionalId && snap.serviceId && Number.isFinite(snap.startsAtMs)) {
        store.ensureAppointmentSnapshot(snap);
      }
    }
    const patch = UpdateAppointmentInputSchema.parse(patchRaw);
    const updated = store.updateAppointment(c.req.param("id"), patch);
    return c.json({ appointment: { ...updated, menuActions: getAppointmentMenuActions(updated, nowFn()) } });
  });

  router.delete("/api/appointments/:id", (c) => {
    if (shouldSimulateFailure(c)) {
      return c.json({ error: "SIMULATED_FAILURE", message: "Falha simulada de rede — cancelamento revertido." }, 503);
    }
    const cancelled = store.deleteAppointment(c.req.param("id"));
    return c.json({ appointment: { ...cancelled, menuActions: getAppointmentMenuActions(cancelled, nowFn()) } });
  });

  return router;
}
