import { addDaysToYmd, getDayOfWeekFromYmd, getZonedParts } from "@analu/core";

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
  const markers = [
    " para mostrar ",
    " para ver ",
    " para levar ",
    " para revisar ",
    " para avaliar ",
    " porque estou ",
    " porque sinto ",
    " motivo ",
  ];
  for (const marker of markers) {
    const idx = normalized.indexOf(marker);
    if (idx > 0) {
      return {
        mainClause: normalized.slice(0, idx).trim(),
        purposeClause: normalized.slice(idx + 1).trim(),
      };
    }
  }
  return { mainClause: normalized, purposeClause: null };
}

function extractBeneficiary(raw: string, normalized: string): { name: string | null; vocativeOnly: boolean } {
  // Affective vocative phrases like "tudo bem, minha filha?" or "obrigado, meu filho"
  const vocativePatterns = [
    /^(oi|ola|bom dia|boa tarde|boa noite|tudo bem|obrigad[oa]|valeu)[^a-z]*(minha filha|meu filho|querid[oa]|flor|meu anjo)/i,
    /,\s*(minha filha|meu filho|querid[oa])\s*[?!.]*$/i,
  ];
  const hasBookingPrep = /\b(para|pro|pra)\s+(a\s+|o\s+)?(minha filha|meu filho|minha mae|meu pai|meu esposo|minha esposa|meu marido|dependente)/i.test(normalized);
  if (!hasBookingPrep && vocativePatterns.some((re) => re.test(normalized))) {
    return { name: null, vocativeOnly: true };
  }

  const depMatch = /\b(?:para|pro|pra)\s+(?:a\s+|o\s+)?(minha filha|meu filho|minha mae|meu pai|minha esposa|meu marido|dependente)(?:\s+([a-z]+))?/i.exec(
    raw.normalize("NFD").replace(/[\u0300-\u036f]/g, ""),
  );
  if (depMatch) {
    const relation = depMatch[1]!;
    const rawName = depMatch[2];
    const stopWords = new Set(["amanha", "hoje", "segunda", "terca", "quarta", "quinta", "sexta", "com", "as", "na", "no", "para", "de"]);
    if (rawName && !stopWords.has(rawName.toLowerCase())) {
      const capitalized = rawName.charAt(0).toUpperCase() + rawName.slice(1).toLowerCase();
      return { name: capitalized, vocativeOnly: false };
    }
    return { name: relation.charAt(0).toUpperCase() + relation.slice(1).toLowerCase(), vocativeOnly: false };
  }
  return { name: null, vocativeOnly: false };
}

function resolveRelativeDate(normalized: string, nowMs: number, timeZone: string): string | null {
  const today = getZonedParts(nowMs, timeZone).ymd;
  if (normalized.includes("depois de amanha")) return addDaysToYmd(today, 2);
  if (normalized.includes("amanha")) return addDaysToYmd(today, 1);
  if (normalized.includes("hoje")) return today;

  const dm = /\b(\d{1,2})\/(\d{1,2})\b/.exec(normalized);
  if (dm) {
    const day = Number(dm[1]);
    const month = Number(dm[2]);
    const nowYear = getZonedParts(nowMs, timeZone).year;
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
      let ymd = `${nowYear}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      if (ymd < today) {
        ymd = `${nowYear + 1}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      }
      return ymd;
    }
  }

  const weekdays: Array<[string, number]> = [
    ["segunda", 1],
    ["terca", 2],
    ["quarta", 3],
    ["quinta", 4],
    ["sexta", 5],
    ["sabado", 6],
  ];
  for (const [token, targetDow] of weekdays) {
    if (new RegExp(`\\b${token}\\b`).test(normalized)) {
      for (let i = 1; i <= 7; i += 1) {
        const candidate = addDaysToYmd(today, i);
        if (getDayOfWeekFromYmd(candidate) === targetDow) return candidate;
      }
    }
  }
  return null;
}

function extractTimeHm(normalized: string): string | null {
  const colon = /\b([01]?\d|2[0-3]):([0-5]\d)\b/.exec(normalized);
  if (colon) return `${colon[1]!.padStart(2, "0")}:${colon[2]}`;

  const hFormat = /\b([01]?\d|2[0-3])\s*h\s*([0-5]\d)?\b/.exec(normalized);
  if (hFormat) return `${hFormat[1]!.padStart(2, "0")}:${(hFormat[2] ?? "00").padStart(2, "0")}`;

  const asNum = /\bas\s+([01]?\d|2[0-3])\b/.exec(normalized);
  if (asNum) return `${asNum[1]!.padStart(2, "0")}:00`;
  return null;
}

export function analyzeTurn(raw: string, nowMs: number, timeZone: string): AnalyzedTurn {
  const normalized = normalizeText(raw);
  const { mainClause, purposeClause } = splitPurposeClause(normalized);
  const dep = extractBeneficiary(raw, normalized);
  const dateYmd = resolveRelativeDate(normalized, nowMs, timeZone);
  const timeHm = extractTimeHm(normalized);
  const period =
    /\bmanha\b/.test(normalized) ? "morning" : /\btarde\b/.test(normalized) ? "afternoon" : null;

  const professionalHint = normalized.includes("rafael")
    ? "pro-rafael"
    : normalized.includes("helena")
      ? "pro-helena"
      : normalized.includes("camila")
        ? "pro-camila"
        : null;

  const serviceHint =
    /\bretorno\b/.test(mainClause)
      ? "retorno"
      : /\bavaliacao|primeira consulta|check-?up|completa\b/.test(mainClause)
        ? "avaliacao"
        : /\bconsulta\b/.test(mainClause)
          ? "consulta"
          : null;

  const codeMatch = /\b(ap-\d{3,6})\b/i.exec(normalized);
  const appointmentCode = codeMatch ? codeMatch[1]!.toUpperCase() : null;

  const hasAdversative = /\b(mas|porem|contudo|so que|na verdade)\b/.test(normalized);
  const isAckOnly = /^(ok|ta bom|tudo bem|beleza|blz|certo|perfeito|fechado|pode ser|sim|confirmo|isso)[!. ]*$/.test(
    normalized,
  );

  const acts: DialogueActs = {
    greeting: /\b(oi|ola|bom dia|boa tarde|boa noite)\b/.test(mainClause) ? 0.6 : 0,
    book: /\b(marcar|agendar|quero uma|preciso de|gostaria de|reservar|nova consulta)\b/.test(mainClause)
      ? 0.9
      : dep.name
        ? 0.7
        : 0,
    listSlots: /\b(horario|horarios|vaga|vagas|disponivel|disponiveis|tem vaga|agenda livre|quais horarios)\b/.test(
      mainClause,
    )
      ? 0.92
      : 0,
    listMine: /\b(minhas consultas|meu agendamento|tenho consulta|estou marcado|quais consultas|ver consulta)\b/.test(
      normalized,
    )
      ? 0.95
      : 0,
    reschedule: /\b(remarcar|reagendar|mudar horario|trocar horario|adiar|antecipar|passar para)\b/.test(
      mainClause,
    )
      ? 0.95
      : 0,
    cancel: /\b(cancelar|desmarcar|nao vou poder ir|tirar da agenda)\b/.test(mainClause) ? 0.96 : 0,
    confirmAck: /\b(sim|confirmo|pode marcar|pode confirmar|pode cancelar|fechado)\b/.test(normalized) && !hasAdversative
      ? 0.85
      : 0,
    ackShort: isAckOnly ? 0.88 : 0,
    adversativeOverride: hasAdversative && (timeHm !== null || dateYmd !== null || professionalHint !== null) ? 0.98 : 0,
    handoff: /\b(humano|atendente|pessoa|recepcao|recepcionista|falar com alguem|gerente|reclamacao)\b/.test(
      normalized,
    )
      ? 0.97
      : 0,
    policyQuestion: /\b(convenio|valor|preco|quanto custa|endereco|onde fica|telefone|tolerancia|politica|estacionamento|aceita)\b/.test(
      normalized,
    )
      ? 0.88
      : 0,
    emergency: /\b(dor no peito|dor toracica|falta de ar|desmaio|sangramento forte|samu|emergencia|urgencia|infarto|febre de 40|avc)\b/.test(
      normalized,
    )
      ? 1.0
      : 0,
    correction: /\b(ops|errei|quis dizer|nao e esse|outro horario|mudei de ideia)\b/.test(normalized) ? 0.86 : 0,
    frustration: /\b(absurdo|pessimo|irritado|demora|nao entende|cansei|ridiculo)\b/.test(normalized) ? 0.9 : 0,
  };

  if (/\bcancelar\b/.test(normalized) && /\bnao\b.*\bcancelar\b/.test(normalized)) {
    acts.cancel = 0;
  }

  let primaryAct: AnalyzedTurn["primaryAct"] = "unknown";
  let bestScore = 0;
  for (const [k, score] of Object.entries(acts) as Array<[keyof DialogueActs, number]>) {
    if (score > bestScore) {
      bestScore = score;
      primaryAct = k;
    }
  }

  return {
    raw,
    normalized,
    mainClause,
    entities: {
      purposeClause,
      beneficiaryName: dep.name,
      isVocativeOnly: dep.vocativeOnly,
      dateYmd,
      timeHm,
      period,
      professionalHint,
      serviceHint,
      appointmentCode,
    },
    acts,
    primaryAct,
  };
}
