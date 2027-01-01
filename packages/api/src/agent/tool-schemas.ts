import { z } from "zod";

export const TOOL_NAMES = [
  "listar_horarios",
  "marcar_consulta",
  "listar_minhas_consultas",
  "remarcar_consulta",
  "cancelar_consulta",
  "transferir_para_humano",
] as const;

export type ToolName = (typeof TOOL_NAMES)[number];

export const ListarHorariosSchema = z.object({
  dateYmd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  professionalId: z.string().optional(),
  serviceId: z.string().optional(),
  period: z.enum(["morning", "afternoon"]).optional(),
});

export const MarcarConsultaSchema = z
  .object({
    professionalId: z.string(),
    serviceId: z.string(),
    startsAtMs: z.number().int().positive().optional(),
    dateYmd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    timeHm: z.string().regex(/^\d{2}:\d{2}$/).optional(),
    beneficiaryName: z.string().min(2).max(120).nullable().optional(),
    notes: z.string().max(400).nullable().optional(),
  })
  .refine((v) => v.startsAtMs !== undefined || (Boolean(v.dateYmd) && Boolean(v.timeHm)), {
    message: "Informe startsAtMs ou dateYmd + timeHm",
  });

export const RemarcarConsultaSchema = z
  .object({
    appointmentIdOrCode: z.string().min(2),
    startsAtMs: z.number().int().positive().optional(),
    dateYmd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    timeHm: z.string().regex(/^\d{2}:\d{2}$/).optional(),
    professionalId: z.string().optional(),
  })
  .refine((v) => v.startsAtMs !== undefined || (Boolean(v.dateYmd) && Boolean(v.timeHm)), {
    message: "Informe startsAtMs ou dateYmd + timeHm",
  });

export const CancelarConsultaSchema = z.object({
  appointmentIdOrCode: z.string().min(2),
});

export const TransferirHumanoSchema = z.object({
  reason: z.string().min(3).max(240),
});

export const TOOL_SCHEMAS: Record<ToolName, z.ZodTypeAny> = {
  listar_horarios: ListarHorariosSchema,
  marcar_consulta: MarcarConsultaSchema,
  listar_minhas_consultas: z.object({}),
  remarcar_consulta: RemarcarConsultaSchema,
  cancelar_consulta: CancelarConsultaSchema,
  transferir_para_humano: TransferirHumanoSchema,
};

export const OPENAI_TOOL_DEFINITIONS = [
  {
    type: "function",
    function: {
      name: "listar_horarios",
      description:
        "Lista horários livres reais para uma data YYYY-MM-DD, profissional e serviço. Quando a data estiver cheia ou fechada, retorna também nextAvailableDays e alternativeProfessionals.",
      parameters: {
        type: "object",
        properties: {
          dateYmd: { type: "string", description: "Data YYYY-MM-DD no fuso da clínica, ex: 2027-01-04" },
          professionalId: { type: "string", description: "ID do profissional, ex: pro-camila ou pro-rafael" },
          serviceId: { type: "string", description: "ID do serviço, ex: svc-consulta, svc-retorno, svc-avaliacao" },
          period: { type: "string", enum: ["morning", "afternoon"], description: "Filtro opcional de turno" },
        },
        required: ["dateYmd"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "marcar_consulta",
      description:
        "Agenda uma consulta real para o paciente da sessão. Prefira informar dateYmd + timeHm no fuso da clínica em vez de calcular timestamps.",
      parameters: {
        type: "object",
        properties: {
          professionalId: { type: "string", description: "ID do profissional, ex: pro-camila" },
          serviceId: { type: "string", description: "ID do serviço, ex: svc-consulta" },
          dateYmd: { type: "string", description: "Data YYYY-MM-DD no fuso da clínica, ex: 2027-01-04" },
          timeHm: { type: "string", description: "Horário HH:MM no fuso da clínica, ex: 09:30" },
          startsAtMs: { type: "number", description: "Opcional: timestamp Unix em ms (use apenas se copiado do resultado de listar_horarios)" },
          beneficiaryName: { type: "string", description: "Opcional: nome do dependente real, apenas se a consulta for para outra pessoa" },
          notes: { type: "string", description: "Opcional: motivo informado pelo paciente, ex: mostrar exames" },
        },
        required: ["professionalId", "serviceId", "dateYmd", "timeHm"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "listar_minhas_consultas",
      description: "Lista as consultas ativas do paciente autenticado nesta conversa (retorna códigos #AP-xxx, datas e profissionais).",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "remarcar_consulta",
      description:
        "Remarca uma consulta existente do paciente da sessão para nova data/horário. Prefira informar dateYmd + timeHm no fuso da clínica.",
      parameters: {
        type: "object",
        properties: {
          appointmentIdOrCode: { type: "string", description: "Código (ex: AP-101) ou ID da consulta" },
          dateYmd: { type: "string", description: "Nova data YYYY-MM-DD no fuso da clínica" },
          timeHm: { type: "string", description: "Novo horário HH:MM no fuso da clínica" },
          startsAtMs: { type: "number", description: "Opcional: timestamp Unix em ms" },
          professionalId: { type: "string", description: "Opcional: novo ID de profissional" },
        },
        required: ["appointmentIdOrCode", "dateYmd", "timeHm"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "cancelar_consulta",
      description: "Cancela uma consulta existente do paciente da sessão e libera o horário na agenda.",
      parameters: {
        type: "object",
        properties: {
          appointmentIdOrCode: { type: "string", description: "Código (ex: AP-101) ou ID da consulta" },
        },
        required: ["appointmentIdOrCode"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "transferir_para_humano",
      description:
        "Transfere para a recepção humana SOMENTE quando a ÚLTIMA mensagem do paciente pedir atendente humano, relatar urgência/dúvida sobre medicação ou forte insatisfação. Nunca chame em saudações ('oi') ou pedidos normais de agendamento.",
      parameters: {
        type: "object",
        properties: {
          reason: { type: "string", description: "Motivo objetivo do encaminhamento" },
        },
        required: ["reason"],
      },
    },
  },
];
