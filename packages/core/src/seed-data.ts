import { generateFictionalCpf } from "./cpf.js";
import { buildSeedConversations } from "./seed-conversations.js";
import { addDaysToYmd, getDayOfWeekFromYmd, getZonedParts, localDateTimeToUtcMs } from "./timezone.js";
import type {
  Appointment,
  AppointmentStatus,
  Clinic,
  Conversation,
  ConversationMessage,
  OverrideAuditLog,
  Patient,
  Professional,
  ScheduleBlock,
  Service,
  WorkingHoursRule,
} from "./types.js";

function weekdayHours(startMin: number, endMin: number, saturdayEndMin?: number): WorkingHoursRule[] {
  const rules: WorkingHoursRule[] = [];
  for (let d = 1; d <= 5; d += 1) rules.push({ dayOfWeek: d, startMinute: startMin, endMinute: endMin });
  if (saturdayEndMin !== undefined) rules.push({ dayOfWeek: 6, startMinute: 8 * 60, endMinute: saturdayEndMin });
  return rules;
}

function shiftWeekday(baseYmd: string, businessOffset: number): string {
  if (businessOffset === 0) {
    let cur = baseYmd;
    while (getDayOfWeekFromYmd(cur) === 0 || getDayOfWeekFromYmd(cur) === 6) cur = addDaysToYmd(cur, 1);
    return cur;
  }
  const step = businessOffset > 0 ? 1 : -1;
  let remaining = Math.abs(businessOffset);
  let cur = baseYmd;
  while (remaining > 0) {
    cur = addDaysToYmd(cur, step);
    const dow = getDayOfWeekFromYmd(cur);
    if (dow >= 1 && dow <= 5) remaining -= 1;
  }
  return cur;
}

const ACCENTED_PATIENTS = [
  "Cláudia Ferreira", "João Pedro Alencar", "Lúcia Nogueira", "Sérgio Tavares", "Patrícia Mendes",
  "Henrique Bastos", "Fernanda Oliveira", "Marcelo Cunha", "Aline Duarte", "Rafael Barbosa",
  "Beatriz Sampaio", "Gustavo Teixeira", "Camila Rocha", "Andreia Campos", "Diego Vasconcelos",
  "Simone Ribeiro", "Tiago Moreira", "Renata Figueiredo", "Bruno Rezende", "Mariana Azevedo",
];

export interface SeedBundle {
  clinics: Clinic[];
  professionals: Professional[];
  services: Service[];
  blocks: ScheduleBlock[];
  patients: Patient[];
  appointments: Appointment[];
  overrideLogs: OverrideAuditLog[];
  conversations: Conversation[];
  messages: ConversationMessage[];
}

export function buildSeedData(nowMs: number = Date.now()): SeedBundle {
  const clinics: Clinic[] = [
    { id: "clinic-sp", name: "Clínica Analu — Unidade Paulista", city: "São Paulo, SP", timeZone: "America/Sao_Paulo", slotStepMin: 15, minNoticeMin: 30, horizonDays: 60, address: "Av. Brigadeiro Luís Antônio, 2480 — Sala 74, Bela Vista", phone: "(11) 4002-8910", policies: { cancellationHours: 4, lateToleranceMin: 10, acceptedInsurance: ["Bradesco Saúde", "SulAmérica", "Amil"], privateConsultationPriceBrl: 280, emergencyGuidance: "Em caso de dor torácica, falta de ar intensa ou febre persistente acima de 39°C, procure o pronto-atendimento ou ligue 192 (SAMU)." } },
    { id: "clinic-mao", name: "Clínica Analu — Unidade Adrianópolis", city: "Manaus, AM", timeZone: "America/Manaus", slotStepMin: 15, minNoticeMin: 30, horizonDays: 60, address: "Rua Maceió, 912 — Conjunto Adrianópolis", phone: "(92) 3214-7720", policies: { cancellationHours: 4, lateToleranceMin: 10, acceptedInsurance: ["Unimed Manaus", "Bradesco Saúde"], privateConsultationPriceBrl: 250, emergencyGuidance: "Para sinais de urgência médica, dirija-se ao SPA mais próximo ou acione o SAMU pelo 192." } },
  ];

  const professionals: Professional[] = [
    { id: "pro-camila", clinicId: "clinic-sp", name: "Dra. Camila Duarte", specialty: "Clínica Geral", registryCode: "CRM-SP 184220", workingHours: weekdayHours(8 * 60, 18 * 60, 12 * 60) },
    { id: "pro-rafael", clinicId: "clinic-sp", name: "Dr. Rafael Mendes", specialty: "Cardiologia Preventiva", registryCode: "CRM-SP 209415", workingHours: weekdayHours(9 * 60, 17 * 60) },
    { id: "pro-helena", clinicId: "clinic-mao", name: "Dra. Helena Soares", specialty: "Pediatria e Família", registryCode: "CRM-AM 14807", workingHours: weekdayHours(8 * 60, 17 * 60, 12 * 60) },
  ];

  const services: Service[] = [
    { id: "svc-retorno", clinicId: "clinic-sp", name: "Retorno Rápido", durationMin: 15, priceBrl: 140, description: "Revisão de exames e ajuste de conduta em 15 minutos." },
    { id: "svc-consulta", clinicId: "clinic-sp", name: "Consulta Clínica", durationMin: 30, priceBrl: 280, description: "Avaliação completa com histórico, triagem e orientações." },
    { id: "svc-avaliacao", clinicId: "clinic-sp", name: "Avaliação Completa", durationMin: 60, priceBrl: 460, description: "Primeira consulta detalhada com plano preventivo." },
    { id: "svc-mao-retorno", clinicId: "clinic-mao", name: "Retorno Manaus", durationMin: 15, priceBrl: 130, description: "Acompanhamento rápido na unidade Manaus." },
    { id: "svc-mao-consulta", clinicId: "clinic-mao", name: "Consulta Manaus", durationMin: 30, priceBrl: 250, description: "Atendimento clínico geral na unidade Adrianópolis." },
  ];

  const todaySp = getZonedParts(nowMs, "America/Sao_Paulo").ymd;
  const todayMao = getZonedParts(nowMs, "America/Manaus").ymd;
  const bd = (offset: number, tz = "America/Sao_Paulo") => shiftWeekday(tz === "America/Manaus" ? todayMao : todaySp, offset);

  // Full-day block placed on business day +5 (no conflict with seeded appointments)
  const blocks: ScheduleBlock[] = [
    {
      id: "blk-rafael-full",
      clinicId: "clinic-sp",
      professionalId: "pro-rafael",
      startsAtMs: localDateTimeToUtcMs(bd(5), 0, 0, "America/Sao_Paulo"),
      endsAtMs: localDateTimeToUtcMs(addDaysToYmd(bd(5), 1), 0, 0, "America/Sao_Paulo"),
      isFullDay: true,
      reason: "Congresso Paulista de Cardiologia",
    },
    {
      id: "blk-camila-half",
      clinicId: "clinic-sp",
      professionalId: "pro-camila",
      startsAtMs: localDateTimeToUtcMs(bd(1), 13, 0, "America/Sao_Paulo"),
      endsAtMs: localDateTimeToUtcMs(bd(1), 15, 0, "America/Sao_Paulo"),
      isFullDay: false,
      reason: "Reunião de corpo clínico",
    },
    {
      id: "blk-helena-half",
      clinicId: "clinic-mao",
      professionalId: "pro-helena",
      startsAtMs: localDateTimeToUtcMs(bd(2, "America/Manaus"), 12, 0, "America/Manaus"),
      endsAtMs: localDateTimeToUtcMs(bd(2, "America/Manaus"), 14, 0, "America/Manaus"),
      isFullDay: false,
      reason: "Treinamento interno",
    },
  ];

  const patients: Patient[] = ACCENTED_PATIENTS.map((name, i) => ({
    id: `pat-${String(i + 1).padStart(2, "0")}`,
    clinicId: i >= 16 ? "clinic-mao" : "clinic-sp",
    name,
    phone: i >= 16 ? `+55 92 991${String(10 + i).padStart(2, "0")}-${String(2400 + i * 17)}` : `+55 11 982${String(10 + i).padStart(2, "0")}-${String(3100 + i * 13)}`,
    cpf: generateFictionalCpf(i + 101),
    birthDate: `19${75 + (i % 25)}-${String((i % 12) + 1).padStart(2, "0")}-${String((i % 27) + 1).padStart(2, "0")}`,
  }));

  const appointments: Appointment[] = [];
  const overrideLogs: OverrideAuditLog[] = [];
  let seq = 101;

  const push = (
    clinicId: string, proId: string, svcId: string, pIdx: number, dateYmd: string,
    h: number, m: number, status: AppointmentStatus, notes?: string,
    tz = "America/Sao_Paulo", isOverride = false, overrideReason?: string,
  ) => {
    const svc = services.find((s) => s.id === svcId)!;
    const pt = patients[pIdx % patients.length]!;
    const startsAtMs = localDateTimeToUtcMs(dateYmd, h, m, tz);
    const id = `appt-${seq}`;
    const code = `AP-${seq}`;
    seq += 1;
    appointments.push({
      id, code, clinicId, professionalId: proId, serviceId: svcId,
      patientId: pt.id, patientName: pt.name, beneficiaryName: null,
      startsAtMs, endsAtMs: startsAtMs + svc.durationMin * 60_000, status,
      notes: notes ?? null, isOverride, overrideReason: overrideReason ?? null,
      createdAtMs: nowMs - 86_400_000 * 3, updatedAtMs: nowMs - 3_600_000 * 2,
    });
    if (isOverride && overrideReason) {
      overrideLogs.push({
        id: `ovr-${id}`, appointmentId: id, actor: "Recepção Paulista", reason: overrideReason,
        violations: [{ code: "SLOT_CONFLICT", message: "Encaixe autorizado pelo médico." }],
        createdAtMs: nowMs - 7_200_000,
      });
    }
  };

  // Business days -5..-1 (covers previous and current week cleanly)
  const past: Array<[number, string, string, number, number, number, AppointmentStatus]> = [
    [-5, "pro-camila", "svc-consulta", 1, 9, 0, "completed"],
    [-5, "pro-rafael", "svc-consulta", 2, 10, 30, "completed"],
    [-4, "pro-camila", "svc-avaliacao", 3, 14, 0, "completed"],
    [-4, "pro-rafael", "svc-retorno", 4, 11, 0, "no_show"],
    [-3, "pro-camila", "svc-consulta", 5, 9, 30, "completed"],
    [-3, "pro-rafael", "svc-consulta", 6, 15, 0, "cancelled"],
    [-2, "pro-camila", "svc-consulta", 0, 8, 30, "completed"],
    [-2, "pro-camila", "svc-retorno", 1, 9, 30, "no_show"],
    [-2, "pro-camila", "svc-avaliacao", 2, 10, 30, "completed"],
    [-2, "pro-rafael", "svc-consulta", 3, 9, 0, "confirmed"],
    [-2, "pro-rafael", "svc-retorno", 4, 10, 0, "awaiting_confirmation"],
    [-2, "pro-rafael", "svc-consulta", 5, 11, 0, "cancelled"],
    [-1, "pro-camila", "svc-consulta", 6, 8, 0, "completed"],
    [-1, "pro-camila", "svc-retorno", 7, 9, 0, "awaiting_confirmation"],
    [-1, "pro-camila", "svc-consulta", 8, 10, 0, "confirmed"],
    [-1, "pro-camila", "svc-avaliacao", 9, 14, 0, "no_show"],
    [-1, "pro-rafael", "svc-consulta", 10, 9, 30, "completed"],
    [-1, "pro-rafael", "svc-consulta", 11, 11, 0, "cancelled"],
    [-1, "pro-rafael", "svc-retorno", 12, 15, 0, "confirmed"],
  ];
  for (const [off, pro, svc, pIdx, h, m, st] of past) push("clinic-sp", pro, svc, pIdx, bd(off), h, m, st);

  // Business day 0 (today or next weekday if weekend)
  const day0 = bd(0);
  push("clinic-sp", "pro-camila", "svc-consulta", 0, day0, 8, 0, "completed", "Retorno com hemograma");
  push("clinic-sp", "pro-camila", "svc-retorno", 1, day0, 9, 0, "awaiting_confirmation", "Revisão rápida");
  push("clinic-sp", "pro-camila", "svc-consulta", 2, day0, 10, 0, "confirmed", "Pressão arterial");
  push("clinic-sp", "pro-camila", "svc-retorno", 3, day0, 11, 0, "cancelled", "Cancelada pelo paciente");
  push("clinic-sp", "pro-camila", "svc-consulta", 4, day0, 14, 0, "awaiting_confirmation", "Consulta de rotina");
  push("clinic-sp", "pro-camila", "svc-avaliacao", 5, day0, 15, 0, "confirmed", "Primeira avaliação");
  push("clinic-sp", "pro-camila", "svc-retorno", 6, day0, 16, 30, "awaiting_confirmation", "Mostrar exames", "America/Sao_Paulo", true, "Encaixe autorizado pela Dra. Camila para paciente com exame alterado");
  push("clinic-sp", "pro-rafael", "svc-consulta", 7, day0, 9, 30, "confirmed", "Avaliação cardiológica");
  push("clinic-sp", "pro-rafael", "svc-retorno", 8, day0, 10, 30, "no_show", "Não respondeu confirmação");
  push("clinic-sp", "pro-rafael", "svc-avaliacao", 9, day0, 13, 30, "awaiting_confirmation", "Risco cirúrgico");
  push("clinic-sp", "pro-rafael", "svc-consulta", 10, day0, 15, 30, "confirmed", "Acompanhamento semestral");

  // Business days +1..+6 (all strictly inside working hours and outside blocks; < 9 calendar days)
  const future: Array<[number, string, string, number, number, number, AppointmentStatus, string?, boolean?, string?]> = [
    [1, "pro-camila", "svc-consulta", 11, 9, 0, "awaiting_confirmation", "Consulta preventiva"],
    [1, "pro-camila", "svc-retorno", 12, 10, 0, "confirmed", "Revisão de receita"],
    [1, "pro-camila", "svc-avaliacao", 13, 15, 30, "awaiting_confirmation", "Avaliação anual"],
    [1, "pro-rafael", "svc-consulta", 14, 10, 0, "confirmed", "Eletrocardiograma"],
    [1, "pro-rafael", "svc-retorno", 15, 14, 0, "cancelled", "Solicitou reagendamento"],
    [2, "pro-camila", "svc-consulta", 0, 8, 30, "awaiting_confirmation"],
    [2, "pro-camila", "svc-consulta", 2, 11, 0, "confirmed"],
    [2, "pro-rafael", "svc-avaliacao", 3, 9, 0, "awaiting_confirmation"],
    [2, "pro-rafael", "svc-consulta", 4, 15, 0, "confirmed", "Retorno pós-exame", true, "Encaixe de prioridade clínica solicitado pela triagem"],
    [3, "pro-camila", "svc-consulta", 5, 9, 30, "confirmed"],
    [3, "pro-camila", "svc-retorno", 6, 11, 0, "awaiting_confirmation"],
    [4, "pro-camila", "svc-avaliacao", 7, 10, 0, "awaiting_confirmation"],
    [4, "pro-rafael", "svc-consulta", 8, 13, 30, "confirmed"],
    [5, "pro-camila", "svc-consulta", 9, 9, 0, "confirmed", "Acompanhamento trimestral"],
    [5, "pro-camila", "svc-retorno", 10, 14, 30, "awaiting_confirmation", "Revisão de exames"],
    [6, "pro-camila", "svc-consulta", 11, 10, 0, "confirmed", "Consulta clínica"],
    [6, "pro-rafael", "svc-consulta", 12, 11, 0, "awaiting_confirmation", "Check-up cardiológico"],
  ];
  for (const [off, pro, svc, pIdx, h, m, st, notes, ovr, reason] of future) {
    push("clinic-sp", pro, svc, pIdx, bd(off), h, m, st, notes, "America/Sao_Paulo", Boolean(ovr), reason);
  }

  // Manaus unit (America/Manaus, UTC-4) — business days only
  push("clinic-mao", "pro-helena", "svc-mao-consulta", 16, bd(0, "America/Manaus"), 9, 0, "confirmed", undefined, "America/Manaus");
  push("clinic-mao", "pro-helena", "svc-mao-retorno", 17, bd(0, "America/Manaus"), 11, 0, "awaiting_confirmation", undefined, "America/Manaus");
  push("clinic-mao", "pro-helena", "svc-mao-consulta", 18, bd(1, "America/Manaus"), 10, 0, "awaiting_confirmation", undefined, "America/Manaus");
  push("clinic-mao", "pro-helena", "svc-mao-retorno", 19, bd(2, "America/Manaus"), 15, 0, "confirmed", undefined, "America/Manaus");

  const { conversations, messages } = buildSeedConversations(nowMs, patients);
  return { clinics, professionals, services, blocks, patients, appointments, overrideLogs, conversations, messages };
}
