import { generateFictionalCpf } from "./cpf.js";
import { addDaysToYmd, getZonedParts, localDateTimeToUtcMs } from "./timezone.js";
import type {
  Appointment,
  AppointmentStatus,
  Clinic,
  OverrideAuditLog,
  Patient,
  Professional,
  ScheduleBlock,
  Service,
  WorkingHoursRule,
} from "./types.js";

function weekdayHours(startMin: number, endMin: number, saturdayEndMin?: number): WorkingHoursRule[] {
  const rules: WorkingHoursRule[] = [];
  for (let d = 1; d <= 5; d += 1) {
    rules.push({ dayOfWeek: d, startMinute: startMin, endMinute: endMin });
  }
  if (saturdayEndMin !== undefined) {
    rules.push({ dayOfWeek: 6, startMinute: 8 * 60, endMinute: saturdayEndMin });
  }
  return rules;
}

export interface SeedBundle {
  clinics: Clinic[];
  professionals: Professional[];
  services: Service[];
  blocks: ScheduleBlock[];
  patients: Patient[];
  appointments: Appointment[];
  overrideLogs: OverrideAuditLog[];
}

const ACCENTED_PATIENTS = [
  "Cláudia Ferreira",
  "João Pedro Alencar",
  "Lúcia Nogueira",
  "Sérgio Tavares",
  "Patrícia Mendes",
  "Henrique Bastos",
  "Fernanda Oliveira",
  "Marcelo Cunha",
  "Aline Duarte",
  "Rafael Barbosa",
  "Beatriz Sampaio",
  "Gustavo Teixeira",
  "Camila Rocha",
  "Andreia Campos",
  "Diego Vasconcelos",
  "Simone Ribeiro",
  "Tiago Moreira",
  "Renata Figueiredo",
  "Bruno Rezende",
  "Mariana Azevedo",
];

export function buildSeedData(nowMs: number = Date.now()): SeedBundle {
  const clinics: Clinic[] = [
    {
      id: "clinic-sp",
      name: "Clinica Analu — Unidade Paulista",
      city: "Sao Paulo, SP",
      timeZone: "America/Sao_Paulo",
      slotStepMin: 15,
      minNoticeMin: 30,
      horizonDays: 60,
      address: "Av. Brigadeiro Luis Antonio, 2480 — Sala 74, Bela Vista",
      phone: "(11) 4002-8910",
      policies: {
        cancellationHours: 4,
        lateToleranceMin: 10,
        acceptedInsurance: ["Bradesco Saude", "SulAmerica", "Amil"],
        privateConsultationPriceBrl: 280,
        emergencyGuidance:
          "Em caso de dor toracica, falta de ar intensa ou febre persistente acima de 39C, procure o pronto-atendimento ou ligue 192 (SAMU).",
      },
    },
    {
      id: "clinic-mao",
      name: "Clinica Analu — Unidade Adrianopolis",
      city: "Manaus, AM",
      timeZone: "America/Manaus",
      slotStepMin: 15,
      minNoticeMin: 30,
      horizonDays: 60,
      address: "Rua Maceio, 912 — Conjunto Adrianopolis",
      phone: "(92) 3214-7720",
      policies: {
        cancellationHours: 4,
        lateToleranceMin: 10,
        acceptedInsurance: ["Unimed Manaus", "Bradesco Saude"],
        privateConsultationPriceBrl: 250,
        emergencyGuidance:
          "Para sinais de urgencia medica, dirija-se ao SPA mais proximo ou acione o SAMU pelo 192.",
      },
    },
  ];

  const professionals: Professional[] = [
    {
      id: "pro-camila",
      clinicId: "clinic-sp",
      name: "Dra. Camila Duarte",
      specialty: "Clinica Geral",
      registryCode: "CRM-SP 184220",
      workingHours: weekdayHours(8 * 60, 18 * 60, 12 * 60),
    },
    {
      id: "pro-rafael",
      clinicId: "clinic-sp",
      name: "Dr. Rafael Mendes",
      specialty: "Cardiologia Preventiva",
      registryCode: "CRM-SP 209415",
      workingHours: weekdayHours(9 * 60, 17 * 60),
    },
    {
      id: "pro-helena",
      clinicId: "clinic-mao",
      name: "Dra. Helena Soares",
      specialty: "Pediatria e Familia",
      registryCode: "CRM-AM 14807",
      workingHours: weekdayHours(8 * 60, 17 * 60, 12 * 60),
    },
  ];

  const services: Service[] = [
    {
      id: "svc-retorno",
      clinicId: "clinic-sp",
      name: "Retorno Rapido",
      durationMin: 15,
      priceBrl: 140,
      description: "Revisao de exames e ajuste de conduta em 15 minutos.",
    },
    {
      id: "svc-consulta",
      clinicId: "clinic-sp",
      name: "Consulta Clinica",
      durationMin: 30,
      priceBrl: 280,
      description: "Avaliacao completa com historico, triagem e orientacoes.",
    },
    {
      id: "svc-avaliacao",
      clinicId: "clinic-sp",
      name: "Avaliacao Completa",
      durationMin: 60,
      priceBrl: 460,
      description: "Primeira consulta detalhada com plano preventivo.",
    },
    {
      id: "svc-mao-retorno",
      clinicId: "clinic-mao",
      name: "Retorno Manaus",
      durationMin: 15,
      priceBrl: 130,
      description: "Acompanhamento rapido na unidade Manaus.",
    },
    {
      id: "svc-mao-consulta",
      clinicId: "clinic-mao",
      name: "Consulta Manaus",
      durationMin: 30,
      priceBrl: 250,
      description: "Atendimento clinico geral na unidade Adrianopolis.",
    },
  ];

  const todaySp = getZonedParts(nowMs, "America/Sao_Paulo").ymd;
  const todayMao = getZonedParts(nowMs, "America/Manaus").ymd;
  const d = (offset: number, tz = "America/Sao_Paulo") =>
    addDaysToYmd(tz === "America/Manaus" ? todayMao : todaySp, offset);

  const blocks: ScheduleBlock[] = [
    {
      id: "blk-rafael-full",
      clinicId: "clinic-sp",
      professionalId: "pro-rafael",
      startsAtMs: localDateTimeToUtcMs(d(3), 0, 0, "America/Sao_Paulo"),
      endsAtMs: localDateTimeToUtcMs(d(4), 0, 0, "America/Sao_Paulo"),
      isFullDay: true,
      reason: "Congresso Paulista de Cardiologia",
    },
    {
      id: "blk-camila-half",
      clinicId: "clinic-sp",
      professionalId: "pro-camila",
      startsAtMs: localDateTimeToUtcMs(d(1), 13, 0, "America/Sao_Paulo"),
      endsAtMs: localDateTimeToUtcMs(d(1), 15, 0, "America/Sao_Paulo"),
      isFullDay: false,
      reason: "Reuniao de corpo clinico",
    },
    {
      id: "blk-helena-half",
      clinicId: "clinic-mao",
      professionalId: "pro-helena",
      startsAtMs: localDateTimeToUtcMs(d(2, "America/Manaus"), 12, 0, "America/Manaus"),
      endsAtMs: localDateTimeToUtcMs(d(2, "America/Manaus"), 14, 0, "America/Manaus"),
      isFullDay: false,
      reason: "Treinamento interno",
    },
  ];

  const patients: Patient[] = ACCENTED_PATIENTS.map((name, i) => ({
    id: `pat-${String(i + 1).padStart(2, "0")}`,
    clinicId: i >= 16 ? "clinic-mao" : "clinic-sp",
    name,
    phone: i >= 16
      ? `+55 92 991${String(10 + i).padStart(2, "0")}-${String(2400 + i * 17)}`
      : `+55 11 982${String(10 + i).padStart(2, "0")}-${String(3100 + i * 13)}`,
    cpf: generateFictionalCpf(i + 101),
    birthDate: `19${75 + (i % 25)}-${String((i % 12) + 1).padStart(2, "0")}-${String((i % 27) + 1).padStart(2, "0")}`,
  }));

  const appointments: Appointment[] = [];
  const overrideLogs: OverrideAuditLog[] = [];
  let seq = 101;

  const pushAppt = (params: {
    clinicId: string;
    professionalId: string;
    serviceId: string;
    patientIdx: number;
    dateYmd: string;
    hour: number;
    minute: number;
    status: AppointmentStatus;
    timeZone?: string;
    notes?: string;
    beneficiaryName?: string | null;
    isOverride?: boolean;
    overrideReason?: string;
  }) => {
    const tz = params.timeZone ?? "America/Sao_Paulo";
    const service = services.find((s) => s.id === params.serviceId)!;
    const patient = patients[params.patientIdx % patients.length]!;
    const startsAtMs = localDateTimeToUtcMs(params.dateYmd, params.hour, params.minute, tz);
    const endsAtMs = startsAtMs + service.durationMin * 60_000;
    const code = `AP-${seq}`;
    const id = `appt-${seq}`;
    seq += 1;

    appointments.push({
      id,
      code,
      clinicId: params.clinicId,
      professionalId: params.professionalId,
      serviceId: params.serviceId,
      patientId: patient.id,
      patientName: patient.name,
      beneficiaryName: params.beneficiaryName ?? null,
      startsAtMs,
      endsAtMs,
      status: params.status,
      notes: params.notes ?? null,
      isOverride: Boolean(params.isOverride),
      overrideReason: params.overrideReason ?? null,
      createdAtMs: nowMs - 86_400_000 * 3,
      updatedAtMs: nowMs - 3_600_000 * 2,
    });

    if (params.isOverride && params.overrideReason) {
      overrideLogs.push({
        id: `ovr-${id}`,
        appointmentId: id,
        actor: "Recepcao Paulista",
        reason: params.overrideReason,
        violations: [{ code: "SLOT_CONFLICT", message: "Encaixe solicitado pelo medico." }],
        createdAtMs: nowMs - 7_200_000,
      });
    }
  };

  // Past days (-2, -1) covering completed, no_show, cancelled, awaiting, confirmed
  const pastSpecs: Array<[number, string, string, number, number, number, AppointmentStatus]> = [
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

  for (const [offset, pro, svc, pIdx, h, m, status] of pastSpecs) {
    pushAppt({
      clinicId: "clinic-sp",
      professionalId: pro,
      serviceId: svc,
      patientIdx: pIdx,
      dateYmd: d(offset),
      hour: h,
      minute: m,
      status,
    });
  }

  // Today (offset 0) - rich mix around day start/afternoon so menu rules show every state
  const todaySpecs: Array<[string, string, number, number, number, AppointmentStatus, string?, boolean?, string?]> = [
    ["pro-camila", "svc-consulta", 0, 8, 0, "completed", "Retorno com hemograma"],
    ["pro-camila", "svc-retorno", 1, 9, 0, "awaiting_confirmation", "Check-up rapido"],
    ["pro-camila", "svc-consulta", 2, 10, 0, "confirmed", "Pressao arterial"],
    ["pro-camila", "svc-retorno", 3, 11, 0, "cancelled", "Cancelada pelo paciente"],
    ["pro-camila", "svc-consulta", 4, 14, 0, "awaiting_confirmation", "Consulta de rotina"],
    ["pro-camila", "svc-avaliacao", 5, 15, 0, "confirmed", "Primeira avaliacao"],
    ["pro-camila", "svc-retorno", 6, 16, 30, "awaiting_confirmation", "Mostrar exames", true, "Encaixe autorizado pela Dra. Camila para paciente com exame alterado"],
    ["pro-rafael", "svc-consulta", 7, 9, 30, "confirmed", "Avaliacao cardiologica"],
    ["pro-rafael", "svc-retorno", 8, 10, 30, "no_show", "Nao respondeu confirmacao"],
    ["pro-rafael", "svc-avaliacao", 9, 13, 30, "awaiting_confirmation", "Risco cirurgico"],
    ["pro-rafael", "svc-consulta", 10, 15, 30, "confirmed", "Acompanhamento semestral"],
  ];

  for (const [pro, svc, pIdx, h, m, status, notes, isOverride, overrideReason] of todaySpecs) {
    pushAppt({
      clinicId: "clinic-sp",
      professionalId: pro,
      serviceId: svc,
      patientIdx: pIdx,
      dateYmd: d(0),
      hour: h,
      minute: m,
      status,
      notes,
      isOverride,
      overrideReason,
    });
  }

  // Future days (+1, +2, +3, +4)
  const futureSpecs: Array<[number, string, string, number, number, number, AppointmentStatus, string?, boolean?, string?]> = [
    [1, "pro-camila", "svc-consulta", 11, 9, 0, "awaiting_confirmation", "Consulta preventiva"],
    [1, "pro-camila", "svc-retorno", 12, 10, 0, "confirmed", "Revisao de receita"],
    [1, "pro-camila", "svc-avaliacao", 13, 15, 30, "awaiting_confirmation", "Check-up anual"],
    [1, "pro-rafael", "svc-consulta", 14, 10, 0, "confirmed", "Eletrocardiograma"],
    [1, "pro-rafael", "svc-retorno", 15, 14, 0, "cancelled", "Solicitou reagendamento"],
    [2, "pro-camila", "svc-consulta", 0, 8, 30, "awaiting_confirmation"],
    [2, "pro-camila", "svc-consulta", 2, 11, 0, "confirmed"],
    [2, "pro-rafael", "svc-avaliacao", 3, 9, 0, "awaiting_confirmation"],
    [2, "pro-rafael", "svc-consulta", 4, 15, 0, "confirmed", "Retorno pos-exame", true, "Encaixe de prioridade clinica solicitado pela triagem"],
    [3, "pro-camila", "svc-consulta", 5, 9, 30, "confirmed"],
    [3, "pro-camila", "svc-retorno", 6, 11, 0, "awaiting_confirmation"],
    [4, "pro-camila", "svc-avaliacao", 7, 10, 0, "awaiting_confirmation"],
    [4, "pro-rafael", "svc-consulta", 8, 13, 30, "confirmed"],
  ];

  for (const [offset, pro, svc, pIdx, h, m, status, notes, isOverride, overrideReason] of futureSpecs) {
    pushAppt({
      clinicId: "clinic-sp",
      professionalId: pro,
      serviceId: svc,
      patientIdx: pIdx,
      dateYmd: d(offset),
      hour: h,
      minute: m,
      status,
      notes,
      isOverride,
      overrideReason,
    });
  }

  // Manaus unit appointments (different IANA timezone: America/Manaus = UTC-4)
  const manausSpecs: Array<[number, string, number, number, number, AppointmentStatus]> = [
    [0, "svc-mao-consulta", 16, 9, 0, "confirmed"],
    [0, "svc-mao-retorno", 17, 11, 0, "awaiting_confirmation"],
    [1, "svc-mao-consulta", 18, 10, 0, "awaiting_confirmation"],
    [2, "svc-mao-retorno", 19, 15, 0, "confirmed"],
  ];

  for (const [offset, svc, pIdx, h, m, status] of manausSpecs) {
    pushAppt({
      clinicId: "clinic-mao",
      professionalId: "pro-helena",
      serviceId: svc,
      patientIdx: pIdx,
      dateYmd: d(offset, "America/Manaus"),
      hour: h,
      minute: m,
      status,
      timeZone: "America/Manaus",
    });
  }

  return {
    clinics,
    professionals,
    services,
    blocks,
    patients,
    appointments,
    overrideLogs,
  };
}
