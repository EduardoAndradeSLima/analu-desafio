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

export const MarcarConsultaSchema = z.object({
  professionalId: z.string(),
  serviceId: z.string(),
  startsAtMs: z.number().int().positive(),
  beneficiaryName: z.string().min(2).max(120).nullable().optional(),
  notes: z.string().max(400).nullable().optional(),
});

export const RemarcarConsultaSchema = z.object({
  appointmentIdOrCode: z.string().min(2),
  startsAtMs: z.number().int().positive(),
  professionalId: z.string().optional(),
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
  { type: "function", function: { name: "listar_horarios", description: "Lista horários livres em uma data YYYY-MM-DD", parameters: { type: "object", properties: { dateYmd: { type: "string" }, professionalId: { type: "string" }, serviceId: { type: "string" }, period: { type: "string", enum: ["morning", "afternoon"] } }, required: ["dateYmd"] } } },
  { type: "function", function: { name: "marcar_consulta", description: "Agenda uma consulta para o paciente da sessão", parameters: { type: "object", properties: { professionalId: { type: "string" }, serviceId: { type: "string" }, startsAtMs: { type: "number" }, beneficiaryName: { type: "string" }, notes: { type: "string" } }, required: ["professionalId", "serviceId", "startsAtMs"] } } },
  { type: "function", function: { name: "listar_minhas_consultas", description: "Lista consultas ativas do paciente da sessão", parameters: { type: "object", properties: {} } } },
  { type: "function", function: { name: "remarcar_consulta", description: "Remarca uma consulta do paciente da sessão", parameters: { type: "object", properties: { appointmentIdOrCode: { type: "string" }, startsAtMs: { type: "number" }, professionalId: { type: "string" } }, required: ["appointmentIdOrCode", "startsAtMs"] } } },
  { type: "function", function: { name: "cancelar_consulta", description: "Cancela uma consulta do paciente da sessão", parameters: { type: "object", properties: { appointmentIdOrCode: { type: "string" } }, required: ["appointmentIdOrCode"] } } },
  { type: "function", function: { name: "transferir_para_humano", description: "Transfere a conversa para recepção humana e silencia a IA", parameters: { type: "object", properties: { reason: { type: "string" } }, required: ["reason"] } } },
];
