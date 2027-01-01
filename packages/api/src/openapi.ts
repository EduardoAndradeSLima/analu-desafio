const errorRef = { $ref: "#/components/schemas/ErrorResponse" };
const jsonErr = (description: string) => ({
  description,
  content: { "application/json": { schema: errorRef } },
});

const idParam = {
  parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
};

export function buildOpenApiSpec() {
  return {
    openapi: "3.1.0",
    info: {
      title: "Clínica Analu API",
      version: "1.1.0",
      description:
        "API de agenda clínica com locking atômico SQLite (buckets de 5 min), fuso IANA, override auditado e agente WhatsApp compatível com analu-bench.",
    },
    servers: [{ url: "/" }],
    components: {
      schemas: {
        ErrorResponse: {
          type: "object",
          required: ["error", "message"],
          properties: {
            error: { type: "string" },
            message: { type: "string" },
            violations: { type: "array", items: { type: "object" } },
          },
        },
        AppointmentInput: {
          type: "object",
          required: ["clinicId", "professionalId", "serviceId", "patientId", "patientName", "startsAtMs"],
          properties: {
            clinicId: { type: "string" },
            professionalId: { type: "string" },
            serviceId: { type: "string" },
            patientId: { type: "string" },
            patientName: { type: "string" },
            beneficiaryName: { type: "string", nullable: true },
            startsAtMs: { type: "integer" },
            notes: { type: "string", nullable: true },
            isOverride: { type: "boolean" },
            overrideReason: { type: "string", nullable: true },
          },
        },
        AppointmentPatch: {
          type: "object",
          properties: {
            status: { type: "string", enum: ["awaiting_confirmation", "confirmed", "cancelled", "completed", "no_show"] },
            startsAtMs: { type: "integer" },
            professionalId: { type: "string" },
            notes: { type: "string", nullable: true },
            isOverride: { type: "boolean" },
            overrideReason: { type: "string", nullable: true },
          },
        },
        MessageInput: {
          type: "object",
          properties: {
            content: { type: "string" },
            text: { type: "string" },
            webhookId: { type: "string" },
          },
        },
      },
    },
    paths: {
      "/api/health": { get: { summary: "Estado da API e driver SQLite", responses: { "200": { description: "OK" } } } },
      "/api/clinic": {
        get: {
          summary: "Dados da clínica ativa e lista de unidades",
          parameters: [{ name: "clinicId", in: "query", schema: { type: "string" } }],
          responses: { "200": { description: "OK" }, "404": jsonErr("Clínica não encontrada") },
        },
      },
      "/api/professionals": { get: { summary: "Profissionais e expedientes", responses: { "200": { description: "OK" } } } },
      "/professionals/{id}/availability": {
        get: {
          summary: "Horários livres de um profissional agrupados por dia no intervalo from–to",
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "string" } },
            { name: "from", in: "query", required: true, schema: { type: "string", example: "2027-01-04" } },
            { name: "to", in: "query", required: true, schema: { type: "string", example: "2027-01-08" } },
            { name: "serviceId", in: "query", schema: { type: "string" } },
            { name: "durationMin", in: "query", schema: { type: "integer", enum: [15, 30, 60] } },
          ],
          responses: {
            "200": { description: "Disponibilidade agrupada por dia (days e byDate)" },
            "400": jsonErr("Parâmetros from/to ausentes, inválidos ou intervalo > 62 dias"),
            "404": jsonErr("Profissional ou serviço não encontrado"),
          },
        },
      },
      "/api/services": { get: { summary: "Serviços e durações (15/30/60 min)", responses: { "200": { description: "OK" } } } },
      "/api/blocks": { get: { summary: "Bloqueios de dia inteiro e meio período", responses: { "200": { description: "OK" } } } },
      "/api/patients": { get: { summary: "Pacientes fictícios da clínica", responses: { "200": { description: "OK" } } } },
      "/api/override-logs": { get: { summary: "Trilha de auditoria de encaixes", responses: { "200": { description: "OK" } } } },
      "/api/availability": {
        get: {
          summary: "Horários livres reais por data e profissional",
          parameters: [
            { name: "clinicId", in: "query", schema: { type: "string" } },
            { name: "professionalId", in: "query", schema: { type: "string" } },
            { name: "serviceId", in: "query", schema: { type: "string" } },
            { name: "dateYmd", in: "query", schema: { type: "string" } },
          ],
          responses: { "200": { description: "OK" }, "404": jsonErr("Profissional ou serviço fora da clínica") },
        },
      },
      "/api/appointments": {
        get: {
          summary: "Lista consultas com filtros",
          parameters: [
            { name: "clinicId", in: "query", schema: { type: "string" } },
            { name: "professionalId", in: "query", schema: { type: "string" } },
            { name: "status", in: "query", schema: { type: "string" } },
            { name: "fromMs", in: "query", schema: { type: "integer" } },
            { name: "toMs", in: "query", schema: { type: "integer" } },
            { name: "q", in: "query", schema: { type: "string" } },
          ],
          responses: { "200": { description: "OK" }, "400": jsonErr("Parâmetro inválido") },
        },
        post: {
          summary: "Cria consulta ou encaixe auditado",
          requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/AppointmentInput" } } } },
          responses: {
            "201": { description: "Consulta criada" },
            "400": jsonErr("Payload inválido"),
            "409": jsonErr("Conflito atômico de horário"),
            "422": jsonErr("Violação de disponibilidade"),
            "503": jsonErr("Falha simulada de rede"),
          },
        },
      },
      "/api/appointments/{id}": {
        ...idParam,
        patch: {
          summary: "Atualiza status ou remarca atomicamente",
          requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/AppointmentPatch" } } } },
          responses: { "200": { description: "Atualizada" }, "404": jsonErr("Não encontrada"), "409": jsonErr("Conflito"), "422": jsonErr("Transição inválida"), "503": jsonErr("Falha simulada") },
        },
        delete: {
          summary: "Cancela consulta e libera locks",
          responses: { "200": { description: "Cancelada" }, "404": jsonErr("Não encontrada"), "422": jsonErr("Transição inválida"), "503": jsonErr("Falha simulada") },
        },
      },
      "/api/appointments/{id}/menu": {
        ...idParam,
        get: { summary: "Regras do menu de ações para a consulta", responses: { "200": { description: "OK" }, "404": jsonErr("Não encontrada") } },
      },
      "/api/eval/context-diff": { get: { summary: "Comparativo real buildContext vs baseline compacto", responses: { "200": { description: "OK" } } } },
      "/api/eval/run": {
        post: {
          summary: "Executa cenários da suíte eval em banco isolado em memória (retorna uso real de tokens/custo)",
          requestBody: {
            required: false,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    scenarioIds: { type: "array", items: { type: "string" } },
                    strictLlm: { type: "boolean" },
                  },
                },
              },
            },
          },
          responses: { "200": { description: "Resultados por cenário e telemetria real" } },
        },
      },
      "/conversations": {
        post: { summary: "Cria conversa (analu-bench)", responses: { "201": { description: "Criada" } } },
        get: { summary: "Lista conversas", responses: { "200": { description: "OK" } } },
      },
      "/conversations/{id}/messages": {
        ...idParam,
        post: {
          summary: "Processa turno (HTTP 204 se silenciado pós-handoff ou webhook duplicado)",
          requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/MessageInput" } } } },
          responses: { "200": { description: "Resposta com recibos" }, "204": { description: "Silenciado pós-handoff" }, "404": jsonErr("Conversa não encontrada") },
        },
      },
      "/conversations/{id}/outcome": {
        ...idParam,
        get: { summary: "Desfecho estruturado e recibos da conversa", responses: { "200": { description: "OK" }, "404": jsonErr("Não encontrada") } },
      },
      "/conversations/{id}/handoff": {
        ...idParam,
        post: { summary: "Transfere para atendimento humano", responses: { "200": { description: "OK" }, "404": jsonErr("Não encontrada") } },
      },
      "/conversations/{id}/return-to-ai": {
        ...idParam,
        post: { summary: "Devolve conversa do humano para a IA", responses: { "200": { description: "OK" }, "404": jsonErr("Não encontrada") } },
      },
    },
  };
}
