# Clínica Analu — Agenda e Agente WhatsApp

Monorepo TypeScript com regras puras de agendamento, locking atômico em SQLite, API compatível com o contrato HTTP do `analu-bench`, agente WhatsApp rodando com **Google Gemini (`gemini-3.5-flash-lite`)** em produção e painel de recepção em Next.js.

- **Aplicação no ar (Front + API Hono + SQLite + Gemini na mesma origem):** https://analu-desafio.vercel.app
- **Documentação interativa OpenAPI 3.1 (Scalar):** https://analu-desafio.vercel.app/api/docs
- **Disponibilidade agrupada por dia (rota do enunciado):** `GET /professionals/:id/availability?from=YYYY-MM-DD&to=YYYY-MM-DD` (exemplo ao vivo: https://analu-desafio.vercel.app/professionals/pro-camila/availability?from=2027-01-04&to=2027-01-08)

## Arquitetura

- `packages/core`: domínio puro sem dependência de React ou HTTP (export subpath `@analu/core/browser` para uso seguro no client).
  - `timezone.ts`: conversão IANA via `Intl.DateTimeFormat` em duas passadas com detecção de *spring-forward gap* DST (`isSpringForwardGap`).
  - `availability.ts`: `explainSlot` e `listAvailableSlots` com horizonte em dias civis no fuso da clínica e motivos estruturados (`OUTSIDE_WORKING_HOURS`, `BEFORE_MIN_NOTICE`, `BEYOND_HORIZON`, `BLOCKED_FULL_DAY`, `BLOCKED_PARTIAL`, `SLOT_CONFLICT`).
  - `menu-rules.ts`: matriz exata das 5 ações (`confirm`, `reschedule`, `cancel`, `complete`, `no_show`).
  - `store/`: `schema.ts`, `mappers.ts`, `appointments.repo.ts`, `conversations.repo.ts` e fachada `index.ts` (`AnaluStore`). SQLite WAL (`node:sqlite` com adaptador `bun:sqlite`) e `appointment_slot_locks` em buckets de 5 minutos com `PRIMARY KEY (professional_id, bucket_epoch_min)` dentro de `BEGIN IMMEDIATE`.
    - Cancelar libera os locks imediatamente; **descancelar** (`cancelled → awaiting_confirmation`) revalida conflitos/bloqueios atomicamente e readquire os locks (retornando `409 SLOT_CONFLICT` se outro paciente já ocupou a vaga, ou aceitando novo `startsAtMs` livre).
    - Transições diretas inválidas (ex.: `cancelled → confirmed`) continuam bloqueadas com `422 INVALID_TRANSITION`.
  - `cpf.ts`: gerador determinístico de CPFs matematicamente válidos e fictícios (LGPD).
- `packages/api`: Hono (`AppType` RPC), rotas modulares (`routes/agenda.routes.ts`, `routes/conversations.routes.ts`, `routes/eval.routes.ts`), OpenAPI 3.1 completo (`/api/openapi.json`, `/api/docs`) e pipeline do agente WhatsApp.
  - **Rotas principais**:
    - `GET /professionals/:id/availability?from=YYYY-MM-DD&to=YYYY-MM-DD` (também em `/api/professionals/:id/availability`; aceita `YYYY-MM-DD`, ISO 8601 ou timestamp, e opcional `serviceId` / `durationMin`): retorna horários agrupados por dia (`days` e `byDate`).
    - `GET /api/availability`: consulta pontual de um único dia usada pelo modal de remarcação.
    - `GET/POST /appointments` e `/api/appointments`, `PATCH/DELETE /appointments/:id` e `/api/appointments/:id`, `GET /appointments/:id/menu`.
    - `GET/POST /conversations`, `POST /conversations/:id/messages` (`HTTP 204` pós-handoff e `webhookId` idempotente), `POST /conversations/:id/staff-messages`, `POST /conversations/:id/handoff`, `POST /conversations/:id/return-to-ai`, `GET /conversations/:id/outcome`.
    - `GET /api/eval/context-diff` e `POST /api/eval/run` (executa a suíte `eval` em banco SQLite `:memory:` isolado, retornando aprovação, tokens reais e custo).
  - `agent/context.ts`: prefixo estático cacheável, tabela compacta de **14 dias relativos** no fuso da clínica (incluindo `"depois de amanhã"` e `"<dia> que vem"`), priorização de consultas futuras, truncamento de slots verbosos, corte após pausa >24h ou após reativação da IA (`return-to-ai`), filtro de bolhas obsoletas de transferência enquanto `status=active` e orçamento estrito de tokens.
  - `agent/datetime-parser.ts` + `agent/intent.ts`: datas reais `DD/MM` com virada de ano, **`"dia N"` sem mês** (ex.: `"dia 3"` quando hoje é dia `28` vira o mês/ano seguinte), diferenciação explícita entre **`"quinta"`** (próxima em 1–7 dias) e **`"quinta que vem"` / `"quinta da semana que vem"`** (semana seguinte), `"depois de amanhã de manhã"`, abreviações (`seg`–`dom`), `"9 e meia"`, bloqueio de contadores (`"as 2 consultas"`), `purposeClause`, distinção entre vocativo afetivo e dependente real (`beneficiaryName`), negação de emergência/cancelamento, `professionalHint` dinâmico por nome ou especialidade e oferta de transferência em dúvidas sobre medicamentos.
  - `agent/tool-schemas.ts` + `agent/tools.ts`: 6 ferramentas em português (`listar_horarios`, `marcar_consulta`, `listar_minhas_consultas`, `remarcar_consulta`, `cancelar_consulta`, `transferir_para_humano`) com suporte direto a `dateYmd` + `timeHm` (além de `startsAtMs`), `patientId` injetado pela sessão e retorno de `TurnMutationReceipt` estruturado.
  - `agent/guardrails.ts`: silêncio pré-modelo pós-handoff (`HTTP 204`), bloqueio pós-resposta de afirmações de mutação, falsas afirmações de transferência (`"foi transferida..."`, `"continua com a recepção humana"`), códigos `#AP-xxx` ou horários divergentes sem recibo `ok:true` (permitindo descrever consultas existentes retornadas por `listar_minhas_consultas` quando todos os `#AP-xxx` conferem).
  - `agent/openai-compat-model.ts` + `agent/loop.ts`: adapter zero-dependência compatível com OpenAI e Google Gemini (`/v1beta/openai/chat/completions`), com `system` único no topo, alternância estrita `user`/`assistant`, normalização automática de URL/modelo (`gemini-3.5-flash-lite`), sanitização de args opcionais `null`/`""`, leitura real de `usage` (`prompt_tokens`, `completion_tokens`, `cached_tokens`) e `AbortSignal.timeout(15_000)`.
    - **Política de falhas do LLM**: `OpenAiCompatModel.generate()` sempre lança erro explícito em HTTP != 2xx, JSON inválido/truncado ou resposta malformada. Na suíte `eval` com LLM real (`strictLlm: true`), **não há fallback** — qualquer falha do provedor reprova o cenário. No atendimento ao vivo em produção (`strictLlm: false`), falhas transitórias ou limite de cota degradam graciosamente para `deterministic-clinic-v3`, registrando `llmFallbackError` na resposta para evitar `HTTP 500` ao paciente.
  - `eval/`: **30 cenários multi-turno** (`S01`–`S30`) + benchmark de conversa longa (72 mensagens + pausa >24h + 4 dumps de tool).
- `apps/web`: Next.js 15 App Router montando a API Hono na mesma origem (`app/api/[[...route]]/route.ts`, banco em `.data/analu.sqlite` localmente e `/tmp/analu.sqlite` em serverless; rewrites para `/professionals/*`, `/appointments/*` e `/conversations/*`).
  - `ActionMenu.tsx`: menu WAI-ARIA Menu Button APG feito do zero (portal, flip/clamp, foco apenas na abertura, setas/Home/End pulando itens desabilitados, `Esc` devolvendo foco).
  - `WeeklyCalendarGrid.tsx` + `DayAppointmentList.tsx` + `RescheduleModal.tsx`: grade de 7 dias (`SEG` a `DOM`), altura proporcional (`15/30/60m`), drag-and-drop fluido (`role="button"`, `select-none`, `pointer-events-none` nos cards durante arraste, hidratação direta pós-`PATCH`), rótulo/aviso em consultas `Realizadas`, e clique em qualquer consulta (ativa ou cancelada) para **remarcar, cancelar ou descancelar** diretamente.
  - `WhatsAppAgentPanel.tsx`: inbox real de recepção (paciente à esquerda, assistente/recepção à direita), envio com `Enter`, alternância `Recepção` / `Cliente (simular)`, botão `Pausar IA e assumir` / `Usar IA para responder`, aviso de sistema `"Conversa transferida para a equipe."` e **bolinha laranja (`Aguardando resposta`)** até o atendente humano responder.

## Resultados verificados

### 1. Avaliação REAL com Google Gemini (`openai-compat:gemini-3.5-flash-lite`, `strictLlm: true`)
Executada em produção via `POST https://analu-desafio.vercel.app/api/eval/run` (banco `:memory:` isolado, sem fallback determinístico):

| Métrica | Valor medido (30 cenários `S01`–`S30`) |
| --- | --- |
| **Taxa de aprovação (1ª rodada)** | **29/30** (única falha: falso-positivo do guardrail em `S07` ao descrever consulta existente de `listar_minhas_consultas` como `"confirmada"` — corrigido em `guardrails.ts` validando os códigos `#AP-xxx` retornados) |
| **Chamadas ao Gemini** | `84` chamadas (`2,8` chamadas/cenário em média) |
| **Tokens de entrada reais (`prompt_tokens`)** | `221.624` total (**`7.387`/cenário** em média) |
| **Tokens de saída reais (`completion_tokens`)** | `3.957` total (**`132`/cenário** em média) |
| **Latência média por cenário** | **`3.253 ms`** (incluindo round-trips de tool calling) |
| **Custo real medido por cenário** *(ref. `$0.00015/1k in`, `$0.0006/1k out`)* | **`$0.001187`/cenário** (`$0.035618` para os 30 cenários completos; **~`$0.0012` a `$0.003` por conversa curta/média**) |

Destaques validados diretamente contra o Gemini real:
- `S26`: dúvida sobre anticoagulante **oferece** transferência sem transferir direto; ao responder `"Sim, pode transferir por favor"`, transfere (`handoff_human`).
- `S27`: paciente diz `"Perfeito, muito obrigado!"` **após** marcar consulta — o Gemini encerra cordialmente e **não marca de novo** (`activeCount=1`).
- `S28`: paciente recusa transferência após dúvida sobre dipirona e segue normalmente para agendar às `16:00`.
- `S29`: `"depois de amanhã de manhã"` → `"quinta que vem às 10h"` agenda exatamente em `25/06` (não em `18/06`).
- `S30`: `"dia 3"` quando hoje é dia `28` (`2026-06-28`) vira automaticamente para `2026-07-03`.

### 2. Benchmark reproduzível offline (`pnpm eval`, modo determinístico)
- **30/30 cenários aprovados** (sem custo e sem depender de chave de API).
- **Escopo curto** (30 cenários, JSON compacto + mesmo paciente): `buildContext=16.878` vs `naive=42.821` (**-60,6%**).
- **Conversa longa** (72 msgs + pausa >24h + 4 dumps de `listar_horarios`): `buildContext=661` vs `naive=7.806` (**-91,5%**, `corte>24h=48 msgs`, `tools_comprimidas=4`).
- Nota: o modo offline é determinístico e mede apenas a redução de contexto/tokens e invariantes de domínio; a qualidade conversacional e o custo real acima foram medidos diretamente com o Gemini em produção.

## Decisões de engenharia e limites honestos

- **SQLite vs PostgreSQL**: localmente e na demo usamos `appointment_slot_locks` em buckets de 5 min com PK composta dentro de `BEGIN IMMEDIATE` (testado com 2 instâncias `AnaluStore` simultâneas no mesmo arquivo WAL). O equivalente PostgreSQL com `EXCLUDE USING gist` está em [`docs/postgres-exclusion-constraint.sql`](docs/postgres-exclusion-constraint.sql).
- **Serverless na Vercel**: `/tmp/analu.sqlite` não é compartilhado entre instâncias warm; por isso `POST` de mensagens/handoff e `PATCH` de consultas retornam o snapshot atualizado e aceitam hidratação idempotente (`sync` / `syncAppointment`). Para produção multi-instância real, o próximo passo é trocar o driver para Postgres (Neon/Supabase) mantendo a mesma regra de locks/exclusion constraint.
- **Dados fictícios**: nomes, telefones e CPFs do seed são inventados em `packages/core/src/seed-data.ts` e 100% dos registros não-override são validados contra `explainSlot` em teste automatizado.

## Como rodar

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm eval
pnpm build
pnpm test:e2e
```

Com LLM real local (Gemini ou OpenAI):

```bash
LLM_API_KEY=... LLM_MODEL=gemini-3.5-flash-lite pnpm eval
```

Para subir o servidor standalone compatível com `analu-bench` (porta `8787`):

```bash
pnpm dev:api
```

Para subir o painel completo (Agenda + API + WhatsApp na porta `3000`):

```bash
pnpm dev
```
