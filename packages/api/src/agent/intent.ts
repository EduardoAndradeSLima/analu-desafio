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
}

export interface DialogueActs {
  greeting: number;
  book: number;
  listSlots: number;
  listMine: number;
  reschedule: number;
  cancel: number;
  confirmAck: number;
  ackShort: number;
  adversativeOverride: number;
  handoff: number;
  policyQuestion: number;
  emergency: number;
  correction: number;
  frustration: number;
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
    .replace(/\bp\/\s*/g, "para ")
    .replace(/\bpro\b/g, "para o")
    .replace(/\bpra\b/g, "para")
    .replace(/\bhrs\b|\bhs\b/g, "h")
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

function matchProfessionalDynamically(normalized: string, professionals: Professional[]): string | null {
  for (const pro of professionals) {
    const tokens = normalizeText(pro.name)
      .replace(/\b(dr|dra|prof|enf)\.?\b/g, "")
      .split(/\s+/)
      .filter((t) => t.length >= 3);
    if (tokens.some((tok) => new RegExp(`\\b${tok}\\b`).test(normalized))) return pro.id;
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
  const isAckOnly = /^(ok|ta bom|tudo bem|beleza|blz|certo|perfeito|fechado|pode ser|sim|confirmo|isso)[!. ]*$/.test(normalized);

  const acts: DialogueActs = {
    greeting: /\b(oi|ola|bom dia|boa tarde|boa noite)\b/.test(mainClause) ? 0.6 : 0,
    book: /\b(marcar|agendar|quero uma|preciso de|gostaria de|reservar|nova consulta)\b/.test(mainClause) ? 0.9 : dep.name ? 0.7 : 0,
    listSlots: /\b(horario|horarios|vaga|vagas|disponivel|disponiveis|tem vaga|agenda livre|quais horarios)\b/.test(mainClause) ? 0.92 : 0,
    listMine: /\b(minhas consultas|meu agendamento|tenho consulta|estou marcado|quais consultas|ver consulta)\b/.test(normalized) ? 0.95 : 0,
    reschedule: /\b(remarcar|reagendar|mudar horario|trocar horario|adiar|antecipar|passar para)\b/.test(mainClause) ? 0.95 : 0,
    cancel: /\b(cancelar|desmarcar|nao vou poder ir|tirar da agenda)\b/.test(mainClause) && !hasNegatedCancel(normalized) ? 0.96 : 0,
    confirmAck: /\b(sim|confirmo|pode marcar|pode confirmar|pode cancelar|fechado)\b/.test(normalized) && !hasAdversative ? 0.85 : 0,
    ackShort: isAckOnly ? 0.88 : 0,
    adversativeOverride: hasAdversative && (timeHm !== null || dateYmd !== null || professionalHint !== null) ? 0.98 : 0,
    handoff: /\b(humano|atendente|pessoa|recepcao|recepcionista|falar com alguem|gerente|reclamacao)\b/.test(normalized) ? 0.97 : 0,
    policyQuestion: /\b(convenio|valor|preco|quanto custa|endereco|onde fica|telefone|tolerancia|politica|estacionamento|aceita)\b/.test(normalized) ? 0.88 : 0,
    emergency: hasUnnegatedEmergency(normalized) ? 1.0 : 0,
    correction: /\b(ops|errei|quis dizer|nao e esse|outro horario|mudei de ideia)\b/.test(normalized) ? 0.86 : 0,
    frustration: /\b(absurdo|pessimo|irritado|demora|nao entende|cansei|ridiculo)\b/.test(normalized) ? 0.9 : 0,
  };

  let primaryAct: AnalyzedTurn["primaryAct"] = "unknown";
  let bestScore = 0;
  for (const [k, score] of Object.entries(acts) as Array<[keyof DialogueActs, number]>) {
    if (score > bestScore) { bestScore = score; primaryAct = k; }
  }

  return {
    raw, normalized, mainClause,
    entities: { purposeClause, beneficiaryName: dep.name, isVocativeOnly: dep.vocativeOnly, dateYmd, timeHm, period, professionalHint, serviceHint, appointmentCode },
    acts, primaryAct,
  };
}
