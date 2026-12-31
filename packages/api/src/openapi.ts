export function buildOpenApiSpec() {
  return {
    openapi: "3.1.0",
    info: {
      title: "Clinica Analu API",
      version: "1.0.0",
      description:
        "API de agenda clinica com locking atomico SQLite, fuso IANA, override auditado e agente WhatsApp com contrato analu-bench.",
    },
    servers: [{ url: "/" }],
    paths: {
      "/api/health": { get: { summary: "Estado da API e driver SQLite" } },
      "/api/clinic": { get: { summary: "Dados da clinica ativa e lista de unidades" } },
      "/api/professionals": { get: { summary: "Profissionais e regras de expediente" } },
      "/api/services": { get: { summary: "Servicos e duracoes (15/30/60 min)" } },
      "/api/blocks": { get: { summary: "Bloqueios de dia inteiro e meio periodo" } },
      "/api/availability": { get: { summary: "Lista horarios disponiveis reais por data" } },
      "/api/appointments": {
        get: { summary: "Lista consultas com filtros" },
        post: { summary: "Cria consulta ou encaixe auditado (409 em conflito)" },
      },
      "/api/appointments/{id}": {
        patch: { summary: "Atualiza status ou remarca consulta atomicamente" },
        delete: { summary: "Cancela consulta e libera locks de horario" },
      },
      "/api/override-logs": { get: { summary: "Trilha de auditoria de encaixes" } },
      "/api/eval/context-diff": {
        get: { summary: "Comparativo real de tokens entre buildContext e naive" },
      },
      "/conversations": { post: { summary: "Cria conversa (contrato analu-bench)" } },
      "/conversations/{id}/messages": {
        post: { summary: "Processa turno do paciente (HTTP 204 se silenciado pos-handoff)" },
      },
      "/conversations/{id}/outcome": {
        get: { summary: "Retorna desfecho estruturado e recibos da conversa" },
      },
      "/conversations/{id}/handoff": { post: { summary: "Transfere conversa para atendimento humano" } },
      "/conversations/{id}/return-to-ai": { post: { summary: "Devolve conversa do humano para a IA" } },
    },
  };
}
