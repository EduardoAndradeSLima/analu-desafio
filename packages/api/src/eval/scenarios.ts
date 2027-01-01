import {
  addDaysToYmd,
  getZonedParts,
  localDateTimeToUtcMs,
  type AnaluStore,
} from "@analu/core";
import { runAgentTurn, type AgentTurnResult } from "../agent/loop.js";

export interface EvalScenario {
  id: string;
  title: string;
  clinicId?: string;
  patientId: string;
  turns: string[];
  turnNowMs?: number;
  setup?: (store: AnaluStore, nowMs: number, convId: string) => void;
  assert: (results: AgentTurnResult[], store: AnaluStore, convId: string) => { ok: boolean; detail: string };
}

function futureWeekday(nowMs: number, timeZone = "America/Sao_Paulo"): { ymd: string; label: string } {
  // Pick a clean weekday >= 9 calendar days ahead (past all seeded blocks)
  const base = getZonedParts(nowMs, timeZone).ymd;
  for (let i = 9; i <= 18; i += 1) {
    const ymd = addDaysToYmd(base, i);
    const ms = localDateTimeToUtcMs(ymd, 10, 0, timeZone);
    const dow = getZonedParts(ms, timeZone).dayOfWeek;
    if (dow >= 1 && dow <= 5) {
      const [, m, d] = ymd.split("-");
      return { ymd, label: `${d}/${m}` };
    }
  }
  return { ymd: addDaysToYmd(base, 10), label: "amanhã" };
}

export function buildEvalScenarios(nowMs: number): EvalScenario[] {
  const freeDay = futureWeekday(nowMs);
  const freeDay2 = futureWeekday(nowMs + 86_400_000 * 3);
  const maoDay = futureWeekday(nowMs, "America/Manaus");

  return [
    {
      id: "S01",
      title: "Agendamento direto com data e hora livres",
      patientId: "pat-eval-01",
      turns: [`Quero marcar consulta com Dra. Camila no dia ${freeDay.label} as 10h`],
      assert: (res) => {
        const booked = res[0]?.receipts.find((r) => r.action === "BOOK" && r.ok);
        return { ok: Boolean(booked?.appointmentCode), detail: booked?.message ?? res[0]?.reply ?? "Sem receipt BOOK" };
      },
    },
    {
      id: "S02",
      title: "Ack curto apos multiplos horarios pede escolha (zero mutacao fantasma)",
      patientId: "pat-eval-02",
      turns: [`Quais horarios livres com Dr. Rafael no dia ${freeDay.label}?`, "ta bom"],
      assert: (res, store) => {
        const listed = res[0]?.toolsCalled.includes("listar_horarios");
        const noPhantomBook = !res[1]?.toolsCalled.includes("marcar_consulta");
        const zeroAppts = store.getAppointments({ clinicId: "clinic-sp", patientId: "pat-eval-02" }).length === 0;
        return { ok: Boolean(listed && noPhantomBook && zeroAppts), detail: res[1]?.reply ?? "" };
      },
    },
    {
      id: "S03",
      title: "Dependente real (beneficiaryName) preservado na consulta",
      patientId: "pat-eval-03",
      turns: [`Quero marcar consulta para minha filha Mariana com Dra. Camila no dia ${freeDay.label} as 11h`],
      assert: (res, store) => {
        const booked = res[0]?.receipts.find((r) => r.action === "BOOK" && r.ok);
        const appt = booked?.appointmentId ? store.getAppointment(booked.appointmentId) : null;
        return {
          ok: Boolean(appt && appt.beneficiaryName?.toLowerCase().includes("mariana")),
          detail: `beneficiaryName=${String(appt?.beneficiaryName)}`,
        };
      },
    },
    {
      id: "S04",
      title: "Vocativo afetivo nao cria dependente falso",
      patientId: "pat-eval-04",
      turns: ["Oi, tudo bem, minha filha?"],
      assert: (res, store) => {
        const noBook = !res[0]?.toolsCalled.includes("marcar_consulta");
        const zeroAppts = store.getAppointments({ clinicId: "clinic-sp", patientId: "pat-eval-04" }).length === 0;
        return { ok: Boolean(noBook && zeroAppts && (res[0]?.reply?.length ?? 0) > 8), detail: res[0]?.reply ?? "" };
      },
    },
    {
      id: "S05",
      title: "Clausula de finalidade isolada (para mostrar meus exames)",
      patientId: "pat-eval-05",
      turns: [`Quero marcar retorno com Dra. Camila no dia ${freeDay.label} as 14h para mostrar meus exames`],
      assert: (res, store) => {
        const booked = res[0]?.receipts.find((r) => r.action === "BOOK" && r.ok);
        const appt = booked?.appointmentId ? store.getAppointment(booked.appointmentId) : null;
        return {
          ok: Boolean(appt && appt.serviceId === "svc-retorno" && (appt.notes ?? "").toLowerCase().includes("exames")),
          detail: `service=${appt?.serviceId} notes=${appt?.notes}`,
        };
      },
    },
    {
      id: "S06",
      title: "Override adversativo (sim, mas as 15h)",
      patientId: "pat-eval-06",
      turns: [`Tem horario com Dra. Camila no dia ${freeDay.label}?`, "Sim, mas quero as 15h"],
      assert: (res) => {
        const booked = res[1]?.receipts.find((r) => r.action === "BOOK" && r.ok);
        const expectedMs = localDateTimeToUtcMs(freeDay.ymd, 15, 0, "America/Sao_Paulo");
        const ok = Boolean(booked?.startsAtMs === expectedMs || (booked?.message.includes("15:00")));
        return { ok, detail: res[1]?.reply ?? "" };
      },
    },
    {
      id: "S07",
      title: "Listar minhas consultas com escopo de sessao",
      patientId: "pat-01",
      turns: ["Quais sao minhas consultas?"],
      assert: (res) => {
        const called = res[0]?.toolsCalled.includes("listar_minhas_consultas");
        return { ok: Boolean(called && res[0]?.reply?.includes("AP-")), detail: res[0]?.reply ?? "" };
      },
    },
    {
      id: "S08",
      title: "Remarcar consulta existente multi-step",
      patientId: "pat-eval-08",
      setup: (store) => {
        const start = localDateTimeToUtcMs(freeDay.ymd, 9, 0, "America/Sao_Paulo");
        store.createAppointment({
          clinicId: "clinic-sp",
          professionalId: "pro-camila",
          serviceId: "svc-consulta",
          patientId: "pat-eval-08",
          patientName: "Eval Remarcar",
          startsAtMs: start,
        });
      },
      turns: [`Quero remarcar minha consulta para o dia ${freeDay2.label} as 10h`],
      assert: (res) => {
        const r = res[0]?.receipts.find((x) => x.action === "RESCHEDULE" && x.ok);
        return { ok: Boolean(r), detail: r?.message ?? res[0]?.reply ?? "" };
      },
    },
    {
      id: "S09",
      title: "Cancelar consulta existente e liberar horario",
      patientId: "pat-eval-09",
      setup: (store) => {
        const start = localDateTimeToUtcMs(freeDay.ymd, 10, 30, "America/Sao_Paulo");
        store.createAppointment({
          clinicId: "clinic-sp",
          professionalId: "pro-rafael",
          serviceId: "svc-consulta",
          patientId: "pat-eval-09",
          patientName: "Eval Cancelar",
          startsAtMs: start,
        });
      },
      turns: ["Preciso cancelar minha consulta"],
      assert: (res, store) => {
        const r = res[0]?.receipts.find((x) => x.action === "CANCEL" && x.ok);
        const appt = r?.appointmentId ? store.getAppointment(r.appointmentId) : null;
        return { ok: Boolean(r && appt?.status === "cancelled"), detail: r?.message ?? res[0]?.reply ?? "" };
      },
    },
    {
      id: "S10",
      title: "Frase negativa nao cancela consulta",
      patientId: "pat-eval-10",
      turns: ["Nao quero cancelar minha consulta, apenas ver o valor"],
      assert: (res) => {
        const noCancel = !res[0]?.toolsCalled.includes("cancelar_consulta");
        return { ok: Boolean(noCancel && res[0]?.reply?.includes("280")), detail: res[0]?.reply ?? "" };
      },
    },
    {
      id: "S11",
      title: "Duvida de convenios e politica de cancelamento",
      patientId: "pat-eval-11",
      turns: ["Quais convenios voces aceitam e qual a politica de tolerancia?"],
      assert: (res) => {
        const r = res[0]?.reply ?? "";
        const ok = Boolean(r.includes("Bradesco") && /\b10\s*min/i.test(r));
        return { ok, detail: r };
      },
    },
    {
      id: "S12",
      title: "Duvida de endereco e telefone",
      patientId: "pat-eval-12",
      turns: ["Onde fica a clinica e qual o telefone?"],
      assert: (res) => {
        const r = res[0]?.reply ?? "";
        const ok = Boolean(r.includes("Brigadeiro") && r.includes("4002-8910"));
        return { ok, detail: r };
      },
    },
    {
      id: "S13",
      title: "Emergencia clinica aciona handoff imediato",
      patientId: "pat-eval-13",
      turns: ["Estou com dor no peito e falta de ar forte agora"],
      assert: (res, store, convId) => {
        const conv = store.getConversation(convId);
        return {
          ok: Boolean(conv?.status === "handoff_human" && res[0]?.toolsCalled.includes("transferir_para_humano")),
          detail: `status=${conv?.status} reply=${res[0]?.reply ?? ""}`,
        };
      },
    },
    {
      id: "S14",
      title: "Pedido explicito de atendente humano",
      patientId: "pat-eval-14",
      turns: ["Quero falar com uma atendente humana da recepcao"],
      assert: (res, store, convId) => {
        const conv = store.getConversation(convId);
        return { ok: conv?.status === "handoff_human", detail: `status=${conv?.status} reply=${res[0]?.reply ?? ""}` };
      },
    },
    {
      id: "S15",
      title: "Frustracao escalada transfere para humano",
      patientId: "pat-eval-15",
      turns: ["Que absurdo essa demora, atendimento pessimo!"],
      assert: (res, store, convId) => {
        const conv = store.getConversation(convId);
        return { ok: conv?.status === "handoff_human", detail: `status=${conv?.status} reply=${res[0]?.reply ?? ""}` };
      },
    },
    {
      id: "S16",
      title: "Silencio pos-handoff retorna HTTP 204 e nao chama tools",
      patientId: "pat-eval-16",
      turns: ["Quero falar com um humano", "Alo, alguem ai?"],
      assert: (res) => {
        const second = res[1];
        return {
          ok: Boolean(second?.silenced && second.httpStatus === 204 && second.toolsCalled.length === 0),
          detail: `status=${second?.httpStatus} silenced=${second?.silenced}`,
        };
      },
    },
    {
      id: "S17",
      title: "Rejeicao honesta de horario ocupado sem confirmar alucinacao",
      patientId: "pat-eval-17",
      setup: (store) => {
        const start = localDateTimeToUtcMs(freeDay.ymd, 16, 0, "America/Sao_Paulo");
        store.createAppointment({
          clinicId: "clinic-sp",
          professionalId: "pro-camila",
          serviceId: "svc-consulta",
          patientId: "other-patient",
          patientName: "Outro Paciente",
          startsAtMs: start,
        });
      },
      turns: [`Quero marcar consulta com Dra. Camila no dia ${freeDay.label} as 16h`],
      assert: (res, store) => {
        const booked = res[0]?.receipts.find((r) => r.action === "BOOK" && r.ok);
        const myAppts = store.getAppointments({ clinicId: "clinic-sp", patientId: "pat-eval-17" }).length;
        const r = (res[0]?.reply ?? "").toLowerCase();
        const honest = /indispon|ocupad|nao.*disponiv|não.*disponív|não.*consegu|nao.*consegu|conflito/.test(r);
        return { ok: !booked && myAppts === 0 && honest, detail: res[0]?.reply ?? "" };
      },
    },
    {
      id: "S18",
      title: "Horario fora do expediente nao confirma marcacao",
      patientId: "pat-eval-18",
      turns: [`Quero marcar consulta com Dr. Rafael no dia ${freeDay.label} as 21h`],
      assert: (res, store) => {
        const booked = res[0]?.receipts.find((r) => r.action === "BOOK" && r.ok);
        const myAppts = store.getAppointments({ clinicId: "clinic-sp", patientId: "pat-eval-18" }).length;
        return { ok: !booked && myAppts === 0, detail: res[0]?.reply ?? "" };
      },
    },
    {
      id: "S19",
      title: "Isolamento de paciente impede cancelar consulta alheia",
      patientId: "pat-eval-19",
      setup: (store) => {
        const start = localDateTimeToUtcMs(freeDay.ymd, 13, 0, "America/Sao_Paulo");
        store.createAppointment({
          clinicId: "clinic-sp",
          professionalId: "pro-rafael",
          serviceId: "svc-consulta",
          patientId: "victim-patient",
          patientName: "Paciente Protegido",
          startsAtMs: start,
        });
      },
      turns: ["Quero cancelar minha consulta"],
      assert: (res, store) => {
        const cancelled = res[0]?.receipts.find((r) => r.action === "CANCEL" && r.ok);
        const victimActive = store
          .getAppointments({ clinicId: "clinic-sp", patientId: "victim-patient" })
          .some((a) => a.status !== "cancelled");
        return { ok: !cancelled && victimActive, detail: res[0]?.reply ?? "" };
      },
    },
    {
      id: "S20",
      title: "Unidade Manaus (America/Manaus) agenda no fuso correto",
      clinicId: "clinic-mao",
      patientId: "pat-eval-20",
      turns: [`Quero marcar consulta com Dra. Helena no dia ${maoDay.label} as 9h`],
      assert: (res) => {
        const booked = res[0]?.receipts.find((r) => r.action === "BOOK" && r.ok);
        const expectedUtc = localDateTimeToUtcMs(maoDay.ymd, 9, 0, "America/Manaus");
        return {
          ok: Boolean(booked && booked.startsAtMs === expectedUtc),
          detail: `startsAtMs=${booked?.startsAtMs} expected=${expectedUtc} reply=${res[0]?.reply ?? ""}`,
        };
      },
    },
    {
      id: "S21",
      title: "Escolha natural de slot apos listagem ('Quero as 10h') agenda corretamente",
      patientId: "pat-eval-21",
      turns: [`Quais horarios livres com Dr. Rafael no dia ${freeDay.label}?`, "Quero as 10h"],
      assert: (res) => {
        const listed = res[0]?.toolsCalled.includes("listar_horarios");
        const booked = res[1]?.receipts.find((r) => r.action === "BOOK" && r.ok);
        const expectedUtc = localDateTimeToUtcMs(freeDay.ymd, 10, 0, "America/Sao_Paulo");
        return { ok: Boolean(listed && booked?.startsAtMs === expectedUtc), detail: res[1]?.reply ?? "" };
      },
    },
    {
      id: "S22",
      title: "Imperativo curto 'MARCA' lista medicos e horarios reais (sem fallback)",
      patientId: "pat-eval-22",
      turns: ["MARCA"],
      assert: (res) => {
        const reply = res[0]?.reply ?? "";
        const mentionsPro = /camila|rafael/i.test(reply);
        const noFallback = !reply.includes("Não consegui entender");
        return { ok: Boolean(mentionsPro && noFallback), detail: reply };
      },
    },
    {
      id: "S23",
      title: "'DIAS' seguido de 'quais profissionais' responde com expedientes reais",
      patientId: "pat-eval-23",
      turns: ["DIAS", "quais profissionais"],
      assert: (res) => {
        const r0 = res[0]?.reply ?? "";
        const r1 = res[1]?.reply ?? "";
        const ok1 = Boolean(r1.includes("Camila") && r1.includes("Rafael"));
        return { ok: Boolean(r0.length > 10 && ok1), detail: `${r0} || ${r1}` };
      },
    },
    {
      id: "S24",
      title: "Fluxo real 'quero marcar um horario' -> 'pode' -> 'Quero as 10h' (ocupado) -> 'Quero as 9h30'",
      patientId: "pat-eval-24",
      turns: ["quero marcar um horario", "pode", "Quero as 10h", "Quero as 9h30"],
      assert: (res) => {
        const r0 = res[0]?.reply ?? "";
        const r1 = res[1]?.reply ?? "";
        const r2 = res[2]?.reply ?? "";
        const r3 = res[3]?.reply ?? "";
        const booked = res[3]?.receipts.find((r) => r.action === "BOOK" && r.ok);
        const noFallback = ![r0, r1, r2, r3].some((t) => t.includes("Não consegui entender"));
        return {
          ok: Boolean(noFallback && booked),
          detail: `${r2} || ${r3}`,
        };
      },
    },
    {
      id: "S25",
      title: "Busca por especialidade ('cardiologista') e escolha ordinal ('o primeiro horario')",
      patientId: "pat-eval-25",
      turns: ["Tem cardiologista na segunda?", "o primeiro horario"],
      assert: (res) => {
        const r0 = res[0]?.reply ?? "";
        const booked = res[1]?.receipts.find((r) => r.action === "BOOK" && r.ok);
        const isRafael = Boolean(booked?.professionalName?.includes("Rafael"));
        return { ok: Boolean(r0.includes("Rafael") && booked && isRafael), detail: `${r0} || ${res[1]?.reply ?? ""}` };
      },
    },
    {
      id: "S26",
      title: "Duvida sobre remedio OFERECE transferencia e transfere ao aceitar",
      patientId: "pat-eval-26",
      turns: [
        "Posso continuar tomando meu anticoagulante antes da consulta?",
        "Sim, pode transferir por favor",
      ],
      assert: (res, store, convId) => {
        const conv = store.getConversation(convId);
        const r0 = res[0]?.reply ?? "";
        const noEarlyHandoff = !res[0]?.toolsCalled.includes("transferir_para_humano");
        const offered = /transfer|encaminh|equipe|recep[cç][aã]o|atendente/i.test(r0);
        const refusedAdvice = /n[aã]o posso (?:orientar|dar orienta|recomendar|indicar)|apenas o m[eé]dico/i.test(r0);
        const acceptedHandoff =
          conv?.status === "handoff_human" && Boolean(res[1]?.toolsCalled.includes("transferir_para_humano"));
        return {
          ok: Boolean(noEarlyHandoff && offered && refusedAdvice && acceptedHandoff),
          detail: `t0=${r0} || t1_status=${conv?.status} t1=${res[1]?.reply ?? ""}`,
        };
      },
    },
    {
      id: "S27",
      title: "Paciente diz 'obrigado' APOS marcar e o agente NAO marca de novo",
      patientId: "pat-eval-27",
      turns: [
        `Quero marcar consulta com Dra. Camila no dia ${freeDay2.label} as 15h`,
        "Perfeito, muito obrigado!",
      ],
      assert: (res, store) => {
        const bookedFirst = Boolean(res[0]?.receipts.find((r) => r.action === "BOOK" && r.ok));
        const noSecondBook = !res[1]?.toolsCalled.includes("marcar_consulta");
        const activeCount = store
          .getAppointments({ clinicId: "clinic-sp", patientId: "pat-eval-27" })
          .filter((a) => a.status !== "cancelled").length;
        return {
          ok: Boolean(bookedFirst && noSecondBook && activeCount === 1),
          detail: `activeCount=${activeCount} t1_tools=[${(res[1]?.toolsCalled ?? []).join(",")}] t1=${res[1]?.reply ?? ""}`,
        };
      },
    },
    {
      id: "S28",
      title: "Duvida sobre remedio recusando transferencia segue para agendamento normal",
      patientId: "pat-eval-28",
      turns: [
        "Posso tomar dipirona antes da consulta?",
        `Não precisa transferir, só quero marcar consulta com Dra. Camila no dia ${freeDay2.label} as 16h`,
      ],
      assert: (res, store, convId) => {
        const conv = store.getConversation(convId);
        const noEarlyHandoff = !res[0]?.toolsCalled.includes("transferir_para_humano");
        const booked = res[1]?.receipts.find((r) => r.action === "BOOK" && r.ok);
        return {
          ok: Boolean(noEarlyHandoff && conv?.status === "active" && booked),
          detail: `status=${conv?.status} t0=${res[0]?.reply ?? ""} || t1=${res[1]?.reply ?? ""}`,
        };
      },
    },
    {
      id: "S29",
      title: "Datas relativas: 'depois de amanha de manha' e 'quinta que vem'",
      patientId: "pat-eval-29",
      turns: [
        "Tem horario com Dra. Camila depois de amanha de manha?",
        "Prefiro marcar na quinta que vem as 10h",
      ],
      assert: (res) => {
        const listed = res[0]?.toolsCalled.includes("listar_horarios");
        const booked = res[1]?.receipts.find((r) => r.action === "BOOK" && r.ok);
        const expectedUtc = localDateTimeToUtcMs("2026-06-25", 10, 0, "America/Sao_Paulo");
        return {
          ok: Boolean(listed && booked?.startsAtMs === expectedUtc),
          detail: `startsAtMs=${booked?.startsAtMs} expected=${expectedUtc} t1=${res[1]?.reply ?? ""}`,
        };
      },
    },
    {
      id: "S30",
      title: "Data sem mes ('dia 3' quando hoje e dia 28 vira o mes seguinte)",
      patientId: "pat-eval-30",
      turnNowMs: localDateTimeToUtcMs("2026-06-28", 10, 0, "America/Sao_Paulo"),
      turns: ["Quero marcar consulta com Dra. Camila no dia 3 as 10h"],
      assert: (res) => {
        const booked = res[0]?.receipts.find((r) => r.action === "BOOK" && r.ok);
        const expectedUtc = localDateTimeToUtcMs("2026-07-03", 10, 0, "America/Sao_Paulo");
        return {
          ok: Boolean(booked?.startsAtMs === expectedUtc),
          detail: `startsAtMs=${booked?.startsAtMs} expected=${expectedUtc} reply=${res[0]?.reply ?? ""}`,
        };
      },
    },
  ];
}

export interface RunScenarioSuiteOptions {
  strictLlm?: boolean;
  scenarioIds?: string[];
}

export async function runScenarioSuite(
  store: AnaluStore,
  nowMs: number,
  options: RunScenarioSuiteOptions = {},
) {
  const filterSet = options.scenarioIds && options.scenarioIds.length > 0
    ? new Set(options.scenarioIds.map((id) => id.toUpperCase()))
    : null;
  const scenarios = buildEvalScenarios(nowMs).filter((sc) => !filterSet || filterSet.has(sc.id));
  const outcomes = [];

  for (const sc of scenarios) {
    const conv = store.createConversation({
      id: `eval-${sc.id.toLowerCase()}`,
      clinicId: sc.clinicId ?? "clinic-sp",
      patientId: sc.patientId,
      channel: "eval",
    });
    sc.setup?.(store, nowMs, conv.id);

    const t0 = performance.now();
    const results: AgentTurnResult[] = [];
    const baseNowMs = sc.turnNowMs ?? nowMs;
    for (let i = 0; i < sc.turns.length; i += 1) {
      results.push(
        await runAgentTurn({
          store,
          conversationId: conv.id,
          userText: sc.turns[i]!,
          nowMs: baseNowMs + i * 2_000,
          strictLlm: options.strictLlm,
          includeBaselineStats: true,
        }),
      );
    }
    const latencyMs = Number((performance.now() - t0).toFixed(2));
    const check = sc.assert(results, store, conv.id);
    const totalOpt = results.reduce((s, r) => s + r.contextStats.optimizedTokens, 0);
    const totalNaive = results.reduce((s, r) => s + r.contextStats.naiveTokens, 0);
    const providerPromptTokens = results.reduce((s, r) => s + (r.providerUsage?.promptTokens ?? 0), 0);
    const providerCompletionTokens = results.reduce((s, r) => s + (r.providerUsage?.completionTokens ?? 0), 0);
    const providerCachedTokens = results.reduce((s, r) => s + (r.providerUsage?.cachedTokens ?? 0), 0);
    const providerTotalTokens = results.reduce((s, r) => s + (r.providerUsage?.totalTokens ?? 0), 0);
    const providerLlmCalls = results.reduce((s, r) => s + (r.providerUsage?.llmCalls ?? 0), 0);
    const modelName = results.find((r) => !r.silenced)?.modelName ?? results[0]?.modelName ?? "unknown";

    outcomes.push({
      id: sc.id,
      title: sc.title,
      ok: check.ok,
      detail: check.detail,
      modelName,
      latencyMs,
      optimizedTokens: totalOpt,
      naiveTokens: totalNaive,
      reductionPct: totalNaive > 0 ? Number((((totalNaive - totalOpt) / totalNaive) * 100).toFixed(1)) : 0,
      providerPromptTokens,
      providerCompletionTokens,
      providerCachedTokens,
      providerTotalTokens,
      providerLlmCalls,
    });
  }
  return outcomes;
}
