import type { AgentModel, AgentModelInput, AgentModelOutput } from "./deterministic-model.js";
import { OPENAI_TOOL_DEFINITIONS, TOOL_NAMES, TOOL_SCHEMAS, type ToolName } from "./tool-schemas.js";

export interface OpenAiCompatConfig {
  apiKey: string;
  baseUrl?: string;
  model?: string;
  timeoutMs?: number;
}

interface ChatCompletionResponse {
  choices?: Array<{
    message?: {
      content?: string | null;
      tool_calls?: Array<{
        function?: { name?: string; arguments?: string };
      }>;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    prompt_tokens_details?: {
      cached_tokens?: number;
    };
  };
}

const GEMINI_OPENAI_BASE = "https://generativelanguage.googleapis.com/v1beta/openai";
const GEMINI_DEFAULT_MODEL = "gemini-3.5-flash-lite";
const DEPRECATED_GEMINI_MODELS = new Set([
  "gemini-1.5-flash",
  "gemini-2.0-flash",
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
]);

const RECEPTIONIST_INSTRUCTIONS = [
  "ESTILO DE ATENDIMENTO: Você é a recepcionista da clínica no WhatsApp. Responda em português do Brasil natural, caloroso e direto (1 a 3 frases curtas, sem listas gigantes nem emojis).",
  "ATENDIMENTO ATIVO: Esta conversa está com a IA ativa agora (status=active). NUNCA diga que a conversa já foi transferida, encaminhada ou continua com a recepção humana, exceto se você chamar transferir_para_humano NESTE turno.",
  "QUANDO TRANSFERIR: Avalie transferir_para_humano APENAS pela ÚLTIMA mensagem do paciente:",
  "- Emergência médica (dor no peito, falta de ar intensa, desmaio, sangramento forte), pedido explícito de atendente humano/recepção ou forte insatisfação: chame transferir_para_humano imediatamente.",
  "- Dúvida sobre medicamentos ou conduta clínica SEM emergência (ex.: 'posso tomar dipirona?', 'continuo tomando anticoagulante?'): diga educadamente que não pode orientar sobre medicamentos ou condutas clínicas e OFEREÇA transferir para a equipe humana (NÃO chame transferir_para_humano antes de o paciente aceitar). Se no turno seguinte ele aceitar ('sim', 'pode', 'quero'), aí chame transferir_para_humano.",
  "- Se o paciente agradecer após um agendamento ('obrigado', 'perfeito, valeu'), apenas responda cordialmente encerrando — NUNCA chame marcar_consulta de novo.",
  "REGRAS DE VERDADE:",
  "- Antes de sugerir vagas livres, chame listar_horarios (use dateYmd YYYY-MM-DD da tabela DATAS_RELATIVAS).",
  "- Nunca confirme marcação, remarcação, cancelamento ou transferência sem chamar a tool correspondente neste turno e receber ok:true.",
  "- Ao confirmar agendamento ou remarcação, cite apenas o código #AP-..., profissional, data DD/MM e horário inicial HH:MM exatos do recibo.",
  "- Se a mensagem for curta ou ambígua (ex.: 'MARCA', 'DIAS', 'pode'), use o contexto recente da conversa e seja proativa com datas/profissionais reais.",
].join("\n");

export function resolveEndpointAndModel(config: OpenAiCompatConfig): { endpoint: string; model: string } {
  const isGeminiKey = config.apiKey.startsWith("AIza");
  const rawBase = config.baseUrl?.trim();
  const base = (rawBase && rawBase.length > 0 ? rawBase : isGeminiKey ? GEMINI_OPENAI_BASE : "https://api.openai.com/v1").replace(
    /\/+$/,
    "",
  );
  const isGeminiHost = base.includes("generativelanguage.googleapis.com");

  let endpoint: string;
  if (isGeminiHost) {
    endpoint = `${GEMINI_OPENAI_BASE}/chat/completions`;
  } else if (base.endsWith("/chat/completions")) {
    endpoint = base;
  } else {
    endpoint = `${base}/chat/completions`;
  }

  const rawModel = config.model?.trim();
  let model = rawModel && rawModel.length > 0 ? rawModel : isGeminiHost ? GEMINI_DEFAULT_MODEL : "gpt-4o-mini";
  if (isGeminiHost) {
    if (model.startsWith("models/")) {
      model = model.slice("models/".length);
    }
    if (DEPRECATED_GEMINI_MODELS.has(model)) {
      model = GEMINI_DEFAULT_MODEL;
    }
  }

  return { endpoint, model };
}

function cleanOptionalArgs(raw: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v === null || v === "") continue;
    cleaned[k] = v;
  }
  return cleaned;
}

function buildProviderMessages(input: AgentModelInput): Array<Record<string, unknown>> {
  const systemContent = [input.built.staticPrefix, input.built.dynamicBlock, RECEPTIONIST_INSTRUCTIONS].join("\n\n");
  const messages: Array<Record<string, unknown>> = [{ role: "system", content: systemContent }];

  // Find index of the last user message so current-turn tool messages are only
  // supplied via input.toolResults (avoids duplicate/malformed tool history on Gemini).
  let lastUserIdx = -1;
  for (let i = input.built.messages.length - 1; i >= 0; i -= 1) {
    if (input.built.messages[i]!.role === "user") {
      lastUserIdx = i;
      break;
    }
  }

  const pushMerged = (role: "user" | "assistant", content: string) => {
    const trimmed = content.trim();
    if (!trimmed) return;
    const prev = messages[messages.length - 1];
    if (prev && prev.role === role) {
      prev.content = `${String(prev.content)}\n${trimmed}`;
    } else {
      messages.push({ role, content: trimmed });
    }
  };

  for (let i = 0; i < input.built.messages.length; i += 1) {
    const m = input.built.messages[i]!;
    if (m.role === "tool" && i > lastUserIdx) continue;
    if (m.role === "tool") {
      pushMerged("assistant", m.content);
    } else {
      pushMerged(m.role, m.content);
    }
  }

  // Ensure the conversational history ends on the current user turn.
  const lastMsg = messages[messages.length - 1];
  if (!lastMsg || lastMsg.role !== "user") {
    pushMerged("user", input.userText);
  }

  if (input.toolResults.length > 0) {
    const serialized = JSON.stringify(
      input.toolResults.map((r) => ({ name: r.name, ok: r.ok, receipt: r.receipt, data: r.data })),
    );
    messages.push({ role: "assistant", content: "Consultando a agenda da clínica..." });
    messages.push({
      role: "user",
      content: `RESULTADOS_DAS_TOOLS_NO_TURNO (use apenas estes dados reais; chame outra tool se necessário ou responda ao paciente de forma natural):\n${serialized}`,
    });
  }

  return messages;
}

/**
 * Zero-dependency OpenAI-compatible adapter (works with OpenAI and Gemini /v1beta/openai/chat/completions).
 * Used ONLY when LLM_API_KEY / GEMINI_API_KEY / GOOGLE_API_KEY is explicitly configured.
 * Throws explicitly on upstream failures so callers decide how to handle resilience.
 */
export class OpenAiCompatModel implements AgentModel {
  name: string;
  private readonly endpoint: string;
  private readonly apiKey: string;
  private model: string;
  private readonly timeoutMs: number;

  constructor(config: OpenAiCompatConfig) {
    const resolved = resolveEndpointAndModel(config);
    this.endpoint = resolved.endpoint;
    this.apiKey = config.apiKey;
    this.model = resolved.model;
    this.timeoutMs = config.timeoutMs ?? 15_000;
    this.name = `openai-compat:${this.model}`;
  }

  private async callCompletion(messages: Array<Record<string, unknown>>, modelName: string): Promise<Response> {
    return fetch(this.endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: modelName,
        temperature: 0.2,
        messages,
        tools: OPENAI_TOOL_DEFINITIONS,
        tool_choice: "auto",
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
  }

  async generate(input: AgentModelInput): Promise<AgentModelOutput> {
    const messages = buildProviderMessages(input);

    let res = await this.callCompletion(messages, this.model);
    if (!res.ok) {
      let errBody = await res.text().catch(() => "");
      if (res.status === 404 && this.endpoint.includes("generativelanguage.googleapis.com")) {
        const recMatch = /use\s+models\/([a-z0-9.-]+)/i.exec(errBody);
        const recommended = recMatch?.[1];
        if (recommended && recommended !== this.model) {
          this.model = recommended;
          this.name = `openai-compat:${recommended}`;
          res = await this.callCompletion(messages, recommended);
          if (!res.ok) {
            errBody = await res.text().catch(() => "");
            throw new Error(`LLM upstream falhou (HTTP ${res.status}): ${errBody.slice(0, 260)}`);
          }
        } else {
          throw new Error(`LLM upstream falhou (HTTP ${res.status}): ${errBody.slice(0, 260)}`);
        }
      } else {
        throw new Error(`LLM upstream falhou (HTTP ${res.status}): ${errBody.slice(0, 260)}`);
      }
    }

    const json = (await res.json()) as ChatCompletionResponse;
    const msg = json.choices?.[0]?.message;
    if (!msg) {
      throw new Error("Resposta inválida do provedor LLM: campo choices[0].message ausente.");
    }

    const usage = json.usage
      ? {
          promptTokens: Number(json.usage.prompt_tokens ?? 0),
          completionTokens: Number(json.usage.completion_tokens ?? 0),
          cachedTokens: Number(json.usage.prompt_tokens_details?.cached_tokens ?? 0),
          totalTokens: Number(
            json.usage.total_tokens ??
              Number(json.usage.prompt_tokens ?? 0) + Number(json.usage.completion_tokens ?? 0),
          ),
        }
      : undefined;

    if (msg.tool_calls && msg.tool_calls.length > 0) {
      const parsedCalls = [];
      for (const tc of msg.tool_calls) {
        const fnName = tc.function?.name as ToolName | undefined;
        if (!fnName || !TOOL_NAMES.includes(fnName)) {
          throw new Error(`Provedor LLM retornou tool desconhecida: ${String(fnName)}`);
        }
        let rawArgs: Record<string, unknown> = {};
        if (tc.function?.arguments) {
          try {
            rawArgs = JSON.parse(tc.function.arguments) as Record<string, unknown>;
          } catch {
            throw new Error(`Argumentos JSON inválidos ou truncados retornados pelo provedor LLM para a tool "${fnName}".`);
          }
        }
        const validated = TOOL_SCHEMAS[fnName].parse(cleanOptionalArgs(rawArgs)) as Record<string, unknown>;
        parsedCalls.push({ name: fnName, args: validated });
      }
      return { toolCalls: parsedCalls, usage };
    }

    return { reply: msg.content ?? "", usage };
  }
}
