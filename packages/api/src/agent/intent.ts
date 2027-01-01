import type { Professional } from "@analu/core";
import { extractTimeHm, resolveRelativeDate } from "./datetime-parser.js";

export interface ExtractedEntities {
  purposeClause: string | null;
  beneficiaryName: string | null;
  isVocativeOnly: boolean;
  dateYmd: string | null;
  timeHm: string | null;
  period: "morning" | "afternoon" | null;
  professionalHint: string | null;
  serviceHint: "retorno" | "consulta" | "avaliacao" | null;
  appointmentCode: string | null;
  slotOrdinal: "first" | "last" | null;
  wantsAnotherDay: boolean;
}

export interface DialogueActs {
  greeting: number;
  book: number;
  listSlots: number;
  askDays: number;
  askProfessionals: number;
  askServices: number;
  listMine: number;
  reschedule: number;
  cancel: number;
  confirmAck: number;
  ackShort: number;
  adversativeOverride: number;
  handoff: number;
  policyQuestion: number;
  clinicalQuestion: number;
  emergency: number;
  correction: number;
  frustration: number;
  thanksOrClose: number;
}

export interface AnalyzedTurn {
  raw: string;
  normalized: string;
  mainClause: string;
  entities: ExtractedEntities;
  acts: DialogueActs;
  primaryAct: keyof DialogueActs | "unknown";
}

export function normalizeText(raw: string): string {
  return raw
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\bvc\b/g, "voce")
    .replace(/\bpq\b/g, "porque")
    .replace(/\bhj\b/g, "hoje")
    .replace(/\bamh\b/g, "amanha")
    .replace(/\b(?:obg|vlw)\b/g, "obrigado")
    .replace(/\b(?:pfv|pf)\b/g, "por favor")
    .replace(/\bqro\b/g, "quero")
    .replace(/\bp\/\s*/g, "para ")
    .replace(/\bpro\b/g, "para o")
    .replace(/\bpra\b/g, "para")
    .replace(/\b(?:hrs|hs|hr)\b/g, "h")
    .replace(/\s+/g, " ")
    .trim();
}

function splitPurposeClause(normalized: string): { mainClause: string; purposeClause: string | null } {
  const markers = [" para mostrar ", " para ver ", " para levar ", " para revisar ", " para avaliar ", " porque estou ", " porque sinto ", " motivo "];
  for (const marker of markers) {
    const idx = normalized.indexOf(marker);
    if (idx > 0) return { mainClause: normalized.slice(0, idx).trim(), purposeClause: normalized.slice(idx + 1).trim() };
  }
  return { mainClause: normalized, purposeClause: null };
}

function extractBeneficiary(raw: string, normalized: string): { name: string | null; vocativeOnly: boolean } {
  const vocativePatterns = [
    /^(oi|ola|bom dia|boa tarde|boa noite|tudo bem|obrigad[oa]|valeu)[^a-z]*(minha filha|meu filho|querid[oa]|flor|meu anjo)/i,
    /,\s*(minha filha|meu filho|querid[oa])\s*[?!.]*$/i,
  ];
  const hasBookingPrep = /\b(para|pro|pra)\s+(a\s+|o\s+)?(minha filha|meu filho|minha mae|meu pai|meu esposo|minha esposa|meu marido|dependente)/i.test(normalized);
  if (!hasBookingPrep && vocativePatterns.some((re) => re.test(normalized))) return { name: null, vocativeOnly: true };

  const asciiRaw = raw.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const depMatch = /\b(?:para|pro|pra)\s+(?:a\s+|o\s+)?(minha filha|meu filho|minha mae|meu pai|minha esposa|meu marido|dependente)(?:\s+([a-z]+))?/i.exec(asciiRaw);
  if (!depMatch) return { name: null, vocativeOnly: false };
  const relation = depMatch[1]!;
  const rawName = depMatch[2];
  const stopWords = new Set(["amanha", "hoje", "segunda", "terca", "quarta", "quinta", "sexta", "com", "as", "na", "no", "para", "de"]);
  if (rawName && !stopWords.has(rawName.toLowerCase())) {
    return { name: rawName.charAt(0).toUpperCase() + rawName.slice(1).toLowerCase(), vocativeOnly: false };
  }
  return { name: relation.charAt(0).toUpperCase() + relation.slice(1).toLowerCase(), vocativeOnly: false };
}

function specialtyMatches(normalized: string, specialty: string): boolean {
  const specNorm = normalizeText(specialty);
  if (specNorm.includes("cardio") && /\bcardio(?:logia|logista)?\b/.test(normalized)) return true;
  if (specNorm.includes("pediatr") && /\bpediatr(?:a|ia)\b/.test(normalized)) return true;
  if (specNorm.includes("dermat") && /\bdermat(?:o|ologia|ologista)?\b/.test(normalized)) return true;
  if (specNorm.includes("clinica geral") && /\bclinic[oa](?:\s+geral)?\b/.test(normalized) && !/\bclinica analu\b/.test(normalized)) {
    return true;
  }
  const specTokens = specNorm.split(/\s+/).filter((t) => t.length >= 5);
  return specTokens.some((tok) => {
    const stem = tok.slice(0, Math.min(tok.length, 6));
    return new RegExp(`\\b${stem}`).test(normalized);
  });
}

function matchProfessionalDynamically(normalized: string, professionals: Professional[]): string | null {
  // First pass: direct name match (highest precision)
  for (const pro of professionals) {
    const tokens = normalizeText(pro.name)
      .replace(/\b(dr|dra|prof|enf)\.?\b/g, "")
      .split(/\s+/)
      .filter((t) => t.length >= 3);
    if (tokens.some((tok) => new RegExp(`\\b${tok}\\b`).test(normalized))) return pro.id;
  }
  // Second pass: specialty match (e.g., "cardiologista", "pediatra", "clinico geral")
  for (const pro of professionals) {
    if (specialtyMatches(normalized, pro.specialty)) return pro.id;
  }
  return null;
}

function hasNegatedCancel(normalized: string): boolean {
  return (
    /\bnao\b[^.!?]{0,20}\bcancel(?:ar|a)\b/.test(normalized) ||
    /\bcancel(?:ar|a)\b\s*\?\s*nao\b/.test(normalized) ||
    /\bmudei de ideia[^.!?]{0,20}\bnao\b/.test(normalized)
  );
}

function hasUnnegatedEmergency(normalized: string): boolean {
  const match = /\b(dor no peito|dor toracica|falta de ar|desmaio|sangramento forte|samu|emergencia|urgencia|infarto|febre de 40|avc)\b/.exec(normalized);
  if (!match) return false;
  const before = normalized.slice(Math.max(0, match.index - 24), match.index);
  return !/\b(nao|sem|nem|nunca|negar|negou|zero)\b/.test(before);
}

export function analyzeTurn(
  raw: string,
  nowMs: number,
  timeZone: string,
  professionals: Professional[] = [],
): AnalyzedTurn {
  const normalized = normalizeText(raw);
  const { mainClause, purposeClause } = splitPurposeClause(normalized);
  const dep = extractBeneficiary(raw, normalized);
  const dateYmd = resolveRelativeDate(normalized, nowMs, timeZone);
  const timeHm = extractTimeHm(normalized);
  const period = /\bmanha\b/.test(normalized) ? "morning" : /\btarde\b/.test(normalized) ? "afternoon" : null;
  const professionalHint = matchProfessionalDynamically(normalized, professionals);
  const serviceHint = /\bretorno\b/.test(mainClause)
    ? "retorno"
    : /\bavaliacao|primeira consulta|check-?up|completa\b/.test(mainClause)
      ? "avaliacao"
      : /\bconsulta\b/.test(mainClause)
        ? "consulta"
        : null;
  const codeMatch = /\b(ap-\d{3,6})\b/i.exec(normalized);
  const appointmentCode = codeMatch ? codeMatch[1]!.toUpperCase() : null;
  const hasAdversative = /\b(mas|porem|contudo|so que|na verdade)\b/.test(normalized);
  const isAckOnly = /^(ok|ta bom|tudo bem|beleza|blz|certo|perfeito|fechado|pode ser|pode sim|pode|claro|com certeza|sim|confirmo|isso|quero|por favor|bora|vamos|mostra|ve ai|verifica|pode verificar)[!. ]*$/.test(normalized);
  const slotOrdinal: "first" | "last" | null = /\b(primeiro horario|o primeiro|mais cedo|primeira opcao)\b/.test(normalized)
    ? "first"
    : /\b(ultimo horario|o ultimo|mais tarde|ultima opcao)\b/.test(normalized)
      ? "last"
      : null;
  const wantsAnotherDay = /\b(outro dia|outros dias|outra data|proximo dia|proxima data|qualquer dia)\b/.test(normalized);
  const isShortDaysQuery = /^(dia|dias|data|datas|quando)[?!. ]*$/.test(normalized);
  const hasExplicitSpecialtyAsk = /\btem\s+(?:cardiologista|cardio|pediatra|clinico(?:\s+geral)?|dermato(?:logista)?|medico|medica)\b/.test(mainClause);
  const isNegatedCancel = hasNegatedCancel(normalized);
  const asksClinical = /\b(posso tomar|continuo tomando|continuar tomando|parar de tomar|paro de tomar|qual remedio|esse remedio|anticoagulante|antibiotico|dosagem|efeito colateral|o que significa meu exame|sintoma|receita controlada)\b/.test(mainClause);
  const isThanksOnly =
    /^(?:(?:perfeito|otimo|otima|ok|beleza|blz|certo|maravilha|show|muito|tudo certo|combinado)[,!\s]+)*(?:obrigad[oa]|valeu)(?:[,!\s]+(?:ate\s+(?:la|mais|logo)|tudo\s+(?:certo|otimo|bem)|tchau|tenha um bom dia|bom dia|boa tarde|boa noite))*[!. ]*$/.test(normalized) ||
    /^(tchau|ate mais|ate logo|ate la)[!. ]*$/.test(normalized);

  const hasBookIntent =
    /\b(marcar|marca|marcacao|agendar|agenda|agendamento|quero uma|quero marcar|quero agendar|quero consulta|quero passar|quero um horario|preciso de uma consulta|preciso de|preciso marcar|preciso agendar|gostaria de|reservar|reserva|nova consulta)\b/.test(mainClause) &&
    !/\b(nao quero|minhas consultas|meu agendamento|quais consultas)\b/.test(mainClause);

  const hasListSlotsIntent =
    /\b(horario|horarios|vaga|vagas|disponivel|disponiveis|tem vaga|tem horario|agenda livre|quais horarios|que horas tem)\b/.test(mainClause) ||
    (hasExplicitSpecialtyAsk && (dateYmd !== null || timeHm !== null));

  const acts: DialogueActs = {
    greeting: /\b(oi|ola|bom dia|boa tarde|boa noite)\b/.test(mainClause) ? 0.6 : 0,
    book: hasBookIntent ? 0.9 : dep.name ? 0.7 : 0,
    listSlots: hasListSlotsIntent ? 0.92 : 0,
    askDays:
      isShortDaysQuery ||
      /\b(quais dias|que dias|dias livres|dias disponiveis|dias de atendimento|datas|quais datas|quando tem vaga|quando atende|atende sabado|atende domingo|funcionamento|que horas abre)\b/.test(mainClause) ||
      (dateYmd === null && /\b(essa semana|semana que vem)\b/.test(mainClause))
        ? 0.93
        : 0,
    askProfessionals:
      /\b(quais profissionais|profissionais|quais medicos|medicos|doutores|doutoras|quem atende|corpo clinico|especialidades|quais especialidades)\b/.test(mainClause) ||
      (hasExplicitSpecialtyAsk && dateYmd === null && timeHm === null)
        ? 0.94
        : 0,
    askServices: /\b(quais servicos|servicos|tipos de consulta|tipos de atendimento|tabela de precos|valores das consultas)\b/.test(mainClause) ? 0.93 : 0,
    listMine: /\b(minhas consultas|meu agendamento|tenho consulta|estou marcado|quais consultas|ver consulta)\b/.test(normalized) ? 0.95 : 0,
    reschedule: /\b(remarcar|remarca|reagendar|reagenda|mudar horario|trocar horario|adiar|antecipar|passar para)\b/.test(mainClause) ? 0.95 : 0,
    cancel: /\b(cancelar|cancela|desmarcar|desmarca|nao vou poder ir|tirar da agenda)\b/.test(mainClause) && !isNegatedCancel ? 0.96 : 0,
    confirmAck: /\b(sim|pode|pode sim|claro|confirmo|pode marcar|pode confirmar|pode cancelar|fechado)\b/.test(normalized) && !hasAdversative ? 0.85 : 0,
    ackShort: isAckOnly ? 0.88 : 0,
    adversativeOverride: hasAdversative && (timeHm !== null || dateYmd !== null || professionalHint !== null) ? 0.98 : 0,
    handoff: /\b(humano|atendente|pessoa|recepcao|recepcionista|falar com alguem|gerente|reclamacao)\b/.test(normalized) ? 0.97 : 0,
    policyQuestion: /\b(convenio|convenios|valor|preco|quanto custa|endereco|onde fica|telefone|tolerancia|politica|estacionamento|aceita|aceitam)\b/.test(normalized) ? 0.88 : 0,
    clinicalQuestion: asksClinical ? 0.97 : 0,
    emergency: hasUnnegatedEmergency(normalized) ? 1.0 : 0,
    correction: /\b(ops|errei|quis dizer|nao e esse|outro horario|mudei de ideia)\b/.test(normalized) ? 0.86 : 0,
    frustration: /\b(absurdo|pessimo|irritado|demora|nao entende|cansei|ridiculo)\b/.test(normalized) ? 0.9 : 0,
    thanksOrClose: isThanksOnly ? 0.91 : 0,
  };

  let primaryAct: AnalyzedTurn["primaryAct"] = "unknown";
  let bestScore = 0;
  for (const [k, score] of Object.entries(acts) as Array<[keyof DialogueActs, number]>) {
    if (score > bestScore) { bestScore = score; primaryAct = k; }
  }

  return {
    raw, normalized, mainClause,
    entities: { purposeClause, beneficiaryName: dep.name, isVocativeOnly: dep.vocativeOnly, dateYmd, timeHm, period, professionalHint, serviceHint, appointmentCode, slotOrdinal, wantsAnotherDay },
    acts, primaryAct,
  };
}
