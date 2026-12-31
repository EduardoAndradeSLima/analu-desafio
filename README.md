# Clínica Analu — Agenda e Agente WhatsApp

Monorepo TypeScript com regras puras de agendamento, locking atômico em SQLite, API compatível com o contrato HTTP do `analu-bench` e painel de recepção em Next.js.

- **Aplicação no ar (Front + API Hono + SQLite + Agente WhatsApp na mesma origem):** https://analu-desafio.vercel.app
- **Documentação OpenAPI 3.1:** https://analu-desafio.vercel.app/api/docs

## Arquitetura

- `packages/core`: domínio puro sem dependência de React ou HTTP (export subpath `@analu/core/browser` para uso seguro no client).
  - `timezone.ts`: conversão IANA via `Intl.DateTimeFormat` em duas passadas com detecção de *spring-forward gap* DST (`isSpringForwardGap`).
  - `availability.ts`: `explainSlot` e `listAvailableSlots` com horizonte em dias civis no fuso da clínica e motivos estruturados (`OUTSIDE_WORKING_HOURS`, `BEFORE_MIN_NOTICE`, `BEYOND_HORIZON`, `BLOCKED_FULL_DAY`, `BLOCKED_PARTIAL`, `SLOT_CONFLICT`).
  - `menu-rules.ts`: matriz exata das 5 ações (`confirm`, `reschedule`, `cancel`, `complete`, `no_show`).
  - `store/`: `schema.ts`, `mappers.ts`, `appointments.repo.ts`, `conversations.repo.ts` e fachada `index.ts` (`AnaluStore`). SQLite WAL (`node:sqlite` com adaptador `bun:sqlite`) e `appointment_slot_locks` em buckets de 5 minutos com `PRIMARY KEY (professional_id, bucket_epoch_min)` dentro de `BEGIN IMMEDIATE`. Transições de status são validadas contra `getAppointmentMenuActions` (422 em transição inválida, 409 em conflito de reativação).
  - `cpf.ts`: gerador determinístico de CPFs matematicamente válidos e fictícios (LGPD).
- `packages/api`: Hono (`AppType` RPC), rotas modulares (`routes/agenda.routes.ts`, `routes/conversations.routes.ts`, `routes/eval.routes.ts`), OpenAPI 3.1 completo (`/api/openapi.json`, `/api/docs`) e pipeline do agente WhatsApp.
  - `agent/context.ts`: prefixo estático cacheável, tabela de datas relativas no fuso da clínica, priorização de consultas futuras, truncamento de slots verbosos, corte após pausa >24h e orçamento estrito de tokens (mais `buildNaiveContext` em JSON compacto com o mesmo escopo de paciente para comparação honesta).
  - `agent/datetime-parser.ts` + `agent/intent.ts`: validação real de datas `DD/MM` com `Date.UTC` e virada de ano, bloqueio de contadores (`"as 2 consultas"`), `purposeClause`, distinção entre vocativo afetivo e dependente real (`beneficiaryName`), negação de emergência/cancelamento, `professionalHint` dinâmico por clínica, `adversative_override` e `ack_short` contextual.
  - `agent/tool-schemas.ts` + `agent/tools.ts`: 6 ferramentas em português com `patientId` injetado pela sessão e retorno de `TurnMutationReceipt` estruturado.
  - `agent/guardrails.ts`: silêncio pré-modelo pós-handoff (`HTTP 204`), bloqueio pós-resposta de afirmações de mutação, códigos `#AP-xxx` ou horários divergentes sem recibo `ok:true`.
  - `agent/deterministic-planner.ts` + `agent/deterministic-model.ts`: consomem `BuiltContext` real e nunca agendam em `"ok"`/`"tá bom"` quando há 2+ horários listados sem escolha explícita.
  - `agent/openai-compat-model.ts`: adapter opcional via `fetch` nativo (sem dependências extras) compatível com OpenAI e Gemini (`/v1beta/openai/chat/completions`) via `LLM_API_KEY`, `LLM_BASE_URL` e `LLM_MODEL` com `AbortSignal.timeout(15_000)`. Quando `LLM_API_KEY` não está definida, usa `DeterministicClinicModel`; quando definida e falha, reporta erro explícito.
  - `eval/`: 21 cenários multi-turno + benchmark de conversa longa (72 mensagens + pausa >24h + 4 dumps de tool). `runAgentTurn` usa `includeBaselineStats?: boolean` (default `false` em runtime normal, `true` no `eval`) para evitar serializar o baseline inteiro em produção.
- `apps/web`: Next.js 15 App Router montando a API Hono na mesma origem (`app/api/[[...route]]/route.ts`, banco persistente em `.data/analu.sqlite` com fallback `/tmp/analu.sqlite`).
  - `ActionMenu.tsx`: escrito do zero seguindo WAI-ARIA Menu Button APG (portal, flip vertical/clamp horizontal, foco apenas na transição `false -> true`, container focável quando todos os itens estão desabilitados, `Tab` seguindo ordem natural do DOM, setas/Home/End pulando `aria-disabled="true"`, `Esc` devolvendo foco ao botão `⋯`).
  - `WeeklyCalendarGrid.tsx`: 7 dias completos (`SEG` a `DOM` com domingo marcado `"Sem expediente"`), altura proporcional à duração (`15/30/60m`), respeito a `displayTimeZone`, drag & drop com rollback cirúrgico por `id` e paridade por teclado (`Enter` abre `RescheduleModal`).
  - `WhatsAppAgentPanel.tsx`: paciente e profissional derivados da clínica ativa, reset na troca de unidade, erros inline, sugestões rápidas no estado vazio, recibos legíveis (`Agendada`, `Remarcada`, `Cancelada`, `Transferida`), banner `HTTP 204 · silenciado para IA`, botão `Devolver para IA` e aba `Contexto`.

## Resultados verificados (`pnpm eval`)

- **21/21 cenários aprovados** (latência média local offline: `18,91ms`, variando `~18–80ms` conforme carga do host).
- **Comparação honesta (JSON compacto + mesmo escopo de paciente)**:
  - Escopo curto (21 cenários): `buildContext=8531` vs `naive=19658` (**-56,6%**).
  - Conversa longa (72 msgs + pausa >24h + 4 dumps de `listar_horarios`): `buildContext=631` vs `naive=7806` (**-91,9%**, `corte>24h=48 msgs`, `tools_comprimidas=4`).
- **Custo estimado** (tarifa referência GPT-4o-mini / Gemini Flash: `$0.00015/1k input`, `$0.0006/1k output`): `$0.00204` vs `$0.00370`.

## Decisões de engenharia e limites honestos

- **SQLite vs PostgreSQL**: localmente usamos `appointment_slot_locks` em buckets de 5 min com PK composta dentro de `BEGIN IMMEDIATE` (testado inclusive com 2 instâncias `AnaluStore` distintas no mesmo arquivo WAL em disco). O equivalente PostgreSQL com `EXCLUDE USING gist` está em [`docs/postgres-exclusion-constraint.sql`](docs/postgres-exclusion-constraint.sql).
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

Para subir o servidor standalone compatível com `analu-bench` (porta `8787`):

```bash
pnpm dev:api
```

Para subir o painel completo (Agenda + API + WhatsApp IA na porta `3000`):

```bash
pnpm dev
```
