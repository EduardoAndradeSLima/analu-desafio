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
}

/**
 * Zero-dependency OpenAI-compatible adapter (works with OpenAI and Gemini /v1beta/openai/chat/completions).
 * Used ONLY when LLM_API_KEY is explicitly configured; throws explicitly on upstream failures.
 */
export class OpenAiCompatModel implements AgentModel {
  readonly name: string;
  private readonly endpoint: string;
  private readonly apiKey: string;
  private readonly model: string;
  private readonly timeoutMs: number;

  constructor(config: OpenAiCompatConfig) {
    const base = (config.baseUrl ?? "https://api.openai.com/v1").replace(/\/+$/, "");
    this.endpoint = `${base}/chat/completions`;
    this.apiKey = config.apiKey;
    this.model = config.model ?? "gpt-4o-mini";
    this.timeoutMs = config.timeoutMs ?? 15_000;
    this.name = `openai-compat:${this.model}`;
  }

  async generate(input: AgentModelInput): Promise<AgentModelOutput> {
    const messages: Array<Record<string, unknown>> = [
      { role: "system", content: input.built.staticPrefix },
      { role: "system", content: input.built.dynamicBlock },
      ...input.built.messages.map((m) => ({
        role: m.role === "tool" ? "assistant" : m.role,
        content: m.content,
      })),
    ];

    if (input.toolResults.length > 0) {
      messages.push({
        role: "system",
        content: `RESULTADOS_DAS_TOOLS_NO_TURNO: ${JSON.stringify(
          input.toolResults.map((r) => ({ name: r.name, ok: r.ok, receipt: r.receipt, data: r.data })),
        )}`,
      });
    }

    const res = await fetch(this.endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        temperature: 0.1,
        messages,
        tools: OPENAI_TOOL_DEFINITIONS,
        tool_choice: "auto",
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      throw new Error(`LLM upstream falhou (HTTP ${res.status}): ${errBody.slice(0, 200)}`);
    }

    const json = (await res.json()) as ChatCompletionResponse;
    const msg = json.choices?.[0]?.message;
    if (!msg) {
      throw new Error("Resposta inválida do provedor LLM: campo choices[0].message ausente.");
    }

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
        const validated = TOOL_SCHEMAS[fnName].parse(rawArgs) as Record<string, unknown>;
        parsedCalls.push({ name: fnName, args: validated });
      }
      return { toolCalls: parsedCalls };
    }

    return { reply: msg.content ?? "" };
  }
}
