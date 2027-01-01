import type { Conversation, ConversationMessage, Patient } from "./types.js";

export interface SeedConversationBundle {
  conversations: Conversation[];
  messages: ConversationMessage[];
}

export function buildSeedConversations(nowMs: number, patients: Patient[]): SeedConversationBundle {
  const conversations: Conversation[] = [];
  const messages: ConversationMessage[] = [];
  let msgSeq = 1;

  const findPat = (clinicId: string, match: string) =>
    patients.find((p) => p.clinicId === clinicId && p.name.includes(match)) ??
    patients.find((p) => p.clinicId === clinicId)!;

  const addThread = (
    id: string,
    clinicId: string,
    patientMatch: string,
    status: "active" | "handoff_human",
    handoffReason: string | null,
    turns: Array<{ role: "user" | "assistant" | "staff" | "system"; content: string; minsAgo: number }>,
  ) => {
    const pat = findPat(clinicId, patientMatch);
    const createdAtMs = nowMs - (turns[0]?.minsAgo ?? 60) * 60_000;
    const updatedAtMs = nowMs - (turns[turns.length - 1]?.minsAgo ?? 5) * 60_000;
    conversations.push({
      id,
      clinicId,
      patientId: pat.id,
      channel: "whatsapp",
      status,
      handoffReason,
      handoffAtMs: status === "handoff_human" ? updatedAtMs : null,
      createdAtMs,
      updatedAtMs,
    });
    for (const t of turns) {
      messages.push({
        id: `seed-msg-${msgSeq++}`,
        conversationId: id,
        role: t.role,
        content: t.content,
        toolName: null,
        toolPayloadJson: null,
        receiptsJson: null,
        createdAtMs: nowMs - t.minsAgo * 60_000,
      });
    }
  };

  // Unidade Paulista (SP)
  addThread("conv-seed-sp-1", "clinic-sp", "Rafael Barbosa", "handoff_human", "Dúvida sobre preparo para risco cirúrgico", [
    { role: "user", content: "Boa tarde, preciso saber se continuo tomando meu anticoagulante antes da avaliação.", minsAgo: 18 },
    { role: "assistant", content: "Não posso orientar sobre medicamentos por aqui. Vou encaminhar sua mensagem para nossa equipe dar continuidade.", minsAgo: 17 },
    { role: "system", content: "Atendimento encaminhado para a recepção.", minsAgo: 17 },
    { role: "user", content: "Obrigado, fico aguardando o retorno.", minsAgo: 8 },
  ]);

  addThread("conv-seed-sp-2", "clinic-sp", "Patrícia Mendes", "handoff_human", "Solicitou falar com a recepção", [
    { role: "user", content: "Olá! Preciso emitir uma segunda via do recibo da última consulta.", minsAgo: 35 },
    { role: "assistant", content: "Claro! Encaminhei sua conversa para a recepção cuidar do recibo com você.", minsAgo: 34 },
    { role: "system", content: "Atendimento assumido pela recepção.", minsAgo: 30 },
    { role: "staff", content: "Oi, Patrícia! Já localizei seu atendimento, vou te enviar o recibo em PDF por aqui.", minsAgo: 22 },
  ]);

  addThread("conv-seed-sp-3", "clinic-sp", "Aline Duarte", "active", null, [
    { role: "user", content: "Oi, vocês aceitam Bradesco Saúde?", minsAgo: 52 },
    { role: "assistant", content: "Sim, aceitamos Bradesco Saúde, SulAmérica e Amil. A consulta particular sai por R$ 280.", minsAgo: 51 },
    { role: "user", content: "Ótimo, obrigado!", minsAgo: 47 },
  ]);

  addThread("conv-seed-sp-4", "clinic-sp", "Lúcia Nogueira", "active", null, [
    { role: "user", content: "Qual o endereço da unidade Paulista?", minsAgo: 98 },
    { role: "assistant", content: "Ficamos na Av. Brigadeiro Luís Antônio, 2480 — Sala 74, Bela Vista. Telefone: (11) 4002-8910.", minsAgo: 95 },
  ]);

  addThread("conv-seed-sp-5", "clinic-sp", "João Pedro", "active", null, [
    { role: "user", content: "Tem tolerância de atraso caso eu pegue trânsito?", minsAgo: 162 },
    { role: "assistant", content: "Temos tolerância de 10 minutos. Se precisar cancelar ou remarcar, pedimos aviso com até 4 horas de antecedência.", minsAgo: 160 },
  ]);

  // Unidade Adrianópolis (Manaus)
  addThread("conv-seed-mao-1", "clinic-mao", "Renata Figueiredo", "handoff_human", "Solicitou atendimento humano", [
    { role: "user", content: "Bom dia, queria falar com a recepção sobre nota fiscal.", minsAgo: 24 },
    { role: "assistant", content: "Encaminhei sua conversa para nossa equipe em Manaus. Em instantes respondem por aqui.", minsAgo: 23 },
    { role: "system", content: "Atendimento encaminhado para a recepção.", minsAgo: 23 },
  ]);

  addThread("conv-seed-mao-2", "clinic-mao", "Tiago Moreira", "active", null, [
    { role: "user", content: "Aceitam Unimed Manaus?", minsAgo: 70 },
    { role: "assistant", content: "Sim, atendemos Unimed Manaus e Bradesco Saúde na unidade Adrianópolis.", minsAgo: 69 },
  ]);

  return { conversations, messages };
}
