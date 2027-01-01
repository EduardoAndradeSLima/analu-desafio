import {
  AppointmentStatusSchema,
  CreateAppointmentInputSchema,
  DomainError,
  UpdateAppointmentInputSchema,
  addDaysToYmd,
  formatTimeInZone,
  formatWeekdayShortPtBr,
  getAppointmentMenuActions,
  getDayOfWeekFromYmd,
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

function isValidYmd(ymd: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return false;
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m! - 1 && dt.getUTCDate() === d;
}

function parseDateParamToYmd(raw: string | undefined, field: string, timeZone: string): string {
  if (!raw || raw.trim() === "") {
    throw new DomainError(
      "INVALID_DATE_RANGE",
      `Parâmetros 'from' e 'to' são obrigatórios (YYYY-MM-DD ou ISO 8601). Campo ausente: ${field}.`,
      400,
    );
  }
  const value = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    if (!isValidYmd(value)) {
      throw new DomainError("INVALID_DATE", `Data inválida em '${field}': ${value}.`, 400);
    }
    return value;
  }
  if (/^\d+$/.test(value)) {
    const ms = Number(value);
    if (!Number.isFinite(ms)) {
      throw new DomainError("INVALID_DATE", `Timestamp inválido em '${field}': ${value}.`, 400);
    }
    return getZonedParts(ms, timeZone).ymd;
  }
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) {
    throw new DomainError("INVALID_DATE", `Data inválida em '${field}': ${value}. Use YYYY-MM-DD ou ISO 8601.`, 400);
  }
  return getZonedParts(parsed, timeZone).ymd;
}

export function createAgendaRoutes(store: AnaluStore, nowFn: () => number) {
  const router = new Hono();

  router.get("/api/clinic", (c) => {
    const clinicId = c.req.query("clinicId") ?? "clinic-sp";
    return c.json({ clinic: store.getClinic(clinicId), clinics: store.getClinics() });
  });

  const listProfessionals = (c: Context) =>
    c.json({ professionals: store.getProfessionals(c.req.query("clinicId") || undefined) });
  router.get("/api/professionals", listProfessionals);
  router.get("/professionals", listProfessionals);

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

  // Spec route: GET /professionals/:id/availability?from=...&to=... (grouped by day)
  const getProfessionalAvailabilityRange = (c: Context) => {
    const proId = c.req.param("id") ?? "";
    const professional = store.getProfessional(proId);
    const clinicQuery = c.req.query("clinicId");
    if (clinicQuery && clinicQuery !== professional.clinicId) {
      throw new DomainError("PROFESSIONAL_NOT_FOUND", `Profissional não pertence à clínica ${clinicQuery}.`, 404);
    }
    const clinic = store.getClinic(professional.clinicId);

    const clinicServices = store.getServices(clinic.id);
    const svcId = c.req.query("serviceId");
    const durationRaw = c.req.query("durationMin");
    const service = svcId
      ? store.getService(svcId)
      : durationRaw
        ? clinicServices.find((s) => s.durationMin === Number(durationRaw)) ??
          clinicServices.find((s) => s.durationMin === 30) ??
          clinicServices[0]!
        : clinicServices.find((s) => s.durationMin === 30) ?? clinicServices[0]!;
    if (service.clinicId !== clinic.id) {
      throw new DomainError("SERVICE_NOT_FOUND", `Serviço não pertence à clínica ${clinic.id}.`, 404);
    }

    const fromYmd = parseDateParamToYmd(c.req.query("from"), "from", clinic.timeZone);
    const toYmd = parseDateParamToYmd(c.req.query("to"), "to", clinic.timeZone);
    if (fromYmd > toYmd) {
      throw new DomainError("INVALID_DATE_RANGE", "Parâmetro 'from' não pode ser posterior a 'to'.", 400);
    }

    const ignoreAppointmentId = c.req.query("ignoreAppointmentId") || undefined;
    const blocks = store.getBlocks(clinic.id);
    const proAppointments = store.getAppointments({ clinicId: clinic.id, professionalId: professional.id });
    const nowMs = nowFn();

    const days: Array<{
      date: string;
      weekday: string;
      slots: Array<{ startsAtMs: number; endsAtMs: number; time: string; label: string }>;
    }> = [];
    const byDate: Record<string, Array<{ startsAtMs: number; endsAtMs: number; time: string; label: string }>> = {};

    let cursor = fromYmd;
    let count = 0;
    while (cursor <= toYmd) {
      count += 1;
      if (count > 62) {
        throw new DomainError("RANGE_TOO_LARGE", "Intervalo máximo permitido é de 62 dias.", 400);
      }
      const slots = listAvailableSlots({
        clinic,
        professional,
        service,
        dateYmd: cursor,
        nowMs,
        blocks,
        appointments: proAppointments,
        ignoreAppointmentId,
      }).map((s) => {
        const label = formatTimeInZone(s.startsAtMs, clinic.timeZone);
        return { startsAtMs: s.startsAtMs, endsAtMs: s.endsAtMs, time: label, label };
      });
      days.push({
        date: cursor,
        weekday: formatWeekdayShortPtBr(getDayOfWeekFromYmd(cursor)),
        slots,
      });
      byDate[cursor] = slots;
      cursor = addDaysToYmd(cursor, 1);
    }

    return c.json({
      professionalId: professional.id,
      professionalName: professional.name,
      clinicId: clinic.id,
      serviceId: service.id,
      serviceName: service.name,
      durationMin: service.durationMin,
      timeZone: clinic.timeZone,
      from: fromYmd,
      to: toYmd,
      days,
      byDate,
    });
  };
  router.get("/professionals/:id/availability", getProfessionalAvailabilityRange);
  router.get("/api/professionals/:id/availability", getProfessionalAvailabilityRange);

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

  const listAppointments = (c: Context) => {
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
  };

  const getAppointmentMenu = (c: Context) => {
    const appt = store.getAppointment(c.req.param("id") ?? "");
    if (!appt) throw new DomainError("APPOINTMENT_NOT_FOUND", "Consulta não encontrada.", 404);
    return c.json({ actions: getAppointmentMenuActions(appt, nowFn()) });
  };

  const createAppointmentHandler = async (c: Context) => {
    if (shouldSimulateFailure(c)) {
      return c.json({ error: "SIMULATED_FAILURE", message: "Falha simulada de rede (15%) — operação revertida." }, 503);
    }
    const body = CreateAppointmentInputSchema.parse(await c.req.json());
    const created = store.createAppointment(body);
    return c.json({ appointment: { ...created, menuActions: getAppointmentMenuActions(created, nowFn()) } }, 201);
  };

  const patchAppointmentHandler = async (c: Context) => {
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
    const updated = store.updateAppointment(c.req.param("id") ?? "", patch);
    return c.json({ appointment: { ...updated, menuActions: getAppointmentMenuActions(updated, nowFn()) } });
  };

  const deleteAppointmentHandler = (c: Context) => {
    if (shouldSimulateFailure(c)) {
      return c.json({ error: "SIMULATED_FAILURE", message: "Falha simulada de rede — cancelamento revertido." }, 503);
    }
    const cancelled = store.deleteAppointment(c.req.param("id") ?? "");
    return c.json({ appointment: { ...cancelled, menuActions: getAppointmentMenuActions(cancelled, nowFn()) } });
  };

  for (const prefix of ["/api/appointments", "/appointments"]) {
    router.get(prefix, listAppointments);
    router.post(prefix, createAppointmentHandler);
    router.get(`${prefix}/:id/menu`, getAppointmentMenu);
    router.patch(`${prefix}/:id`, patchAppointmentHandler);
    router.delete(`${prefix}/:id`, deleteAppointmentHandler);
  }

  return router;
}
