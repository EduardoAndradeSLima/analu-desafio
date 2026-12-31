# Clinica Analu — Agenda e Agente WhatsApp

Monorepo TypeScript com regras puras de agendamento, locking atomico em SQLite, API compativel com o contrato HTTP do `analu-bench` e painel de recepcao em Next.js.

## Arquitetura

- `packages/core`: dominio puro sem dependencia de React ou HTTP.
  - `timezone.ts`: conversao IANA via `Intl.DateTimeFormat` com ajuste em duas passadas para transicoes DST (`America/Sao_Paulo`, `America/Manaus`, `America/New_York`, `UTC`).
  - `availability.ts`: `explainSlot` e `listAvailableSlots` com motivos estruturados (`OUTSIDE_WORKING_HOURS`, `BEFORE_MIN_NOTICE`, `BEYOND_HORIZON`, `BLOCKED_FULL_DAY`, `BLOCKED_PARTIAL`, `SLOT_CONFLICT`).
  - `menu-rules.ts`: matriz exata das 5 acoes (`confirm`, `reschedule`, `cancel`, `complete`, `no_show`).
  - `store.ts`: SQLite WAL (`node:sqlite` com adaptador `bun:sqlite`) e tabela `appointment_slot_locks` em buckets de 5 minutos com `PRIMARY KEY (professional_id, bucket_epoch_min)` dentro de `BEGIN IMMEDIATE`.
  - `cpf.ts`: gerador deterministico de CPFs matematicamente validos e ficticios (LGPD).
- `packages/api`: Hono (`AppType` RPC), OpenAPI 3.1 (`/api/openapi.json`, `/api/docs`), rotas REST, comparativo de tokens (`/api/eval/context-diff`) e pipeline do agente WhatsApp.
  - `agent/context.ts`: prefixo estatico cacheavel, tabela de datas relativas no fuso da clinica, truncamento de slots verbosos, corte apos pausa >24h e orcamento estrito de tokens (mais `buildNaiveContext` para comparacao real).
  - `agent/intent.ts`: normalizacao, `purposeClause`, distincao entre vocativo afetivo e dependente real (`beneficiaryName`), `adversative_override` e `ack_short` contextual.
  - `agent/tools.ts`: 6 ferramentas em portugues com `patientId` injetado pela sessao e retorno de `TurnMutationReceipt` estruturado.
  - `agent/guardrails.ts`: silencio pre-modelo pos-handoff (`HTTP 204`), bloqueio pos-resposta de afirmacoes sem recibo `ok:true` e renderizacao temporal a partir da tool.
  - `agent/loop.ts`: loop multi-step (`maxSteps: 5`) com modelo deterministico offline.
  - `eval/`: suite com 20 cenarios multi-turno + comparativo real de tokens/latencia/custo estimado.
- `apps/web`: Next.js 15 App Router montando a API Hono na mesma origem (`app/api/[[...route]]/route.ts`).
  - `ActionMenu.tsx` escrito do zero seguindo WAI-ARIA Menu Button APG (portal, flip vertical/horizontal, setas/Home/End pulando itens `aria-disabled="true"`, Esc devolvendo foco ao trigger).
  - Grade semanal arrastavel com atualizacao otimista e rollback em conflito 409 ou falha simulada (15%).
  - Painel lateral WhatsApp com recibos clicaveis, banner `HTTP 204 · silenciado para IA`, botao `Devolver para IA` e aba `Contexto`.

## Decisoes de engenharia e limites honestos

- **SQLite vs PostgreSQL**: no ambiente local usamos `appointment_slot_locks` em buckets de 5 minutos com PK composta dentro de `BEGIN IMMEDIATE`, o que impede sobreposicao parcial (ex.: 15 min vs 60 min) sob concorrencia. O equivalente PostgreSQL com `EXCLUDE USING gist` esta em [`docs/postgres-exclusion-constraint.sql`](docs/postgres-exclusion-constraint.sql).
- **Agente offline por padrao**: o loop multi-step roda com `DeterministicClinicModel` para execucao reproduzivel e sem custo de chave. A interface `AgentModel` permite acoplar provedores externos sem alterar tools ou guardrails.
- **Dados ficticios**: nomes, telefones e CPFs do seed sao inteiramente inventados em `packages/core/src/seed-data.ts`.

## Como rodar

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm eval
pnpm build
pnpm test:e2e
```

Para subir o servidor standalone compativel com `analu-bench` (porta `8787`):

```bash
pnpm dev:api
```

Para subir o painel completo (Agenda + API + WhatsApp IA na porta `3000`):

```bash
pnpm dev
```
