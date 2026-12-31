import React, { useMemo, useState, lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import * as analyticsService from '../services/analyticsService';
import { useData } from '../contexts/DataContext';
import { useMetrics } from '../contexts/MetricsContext';
import { useUI } from '../contexts/UIContext';
import { themeClasses } from '../utils/classNames';
import { safeToISODate, getTodayKey, subtractDays, getDateKeyFromItem, napMinutesByDay, strayFirstDay, datesInRange, goalCountsFrom, goalFirstDay, goalTargetForDay, gapCrossesDays, isDayMarkLog, meetsGoal, GOAL_DIRECTION, bedtimeMeetsTarget, isKeepGoal, keepGoalZone, readTolerance, goalToleranceForDay, goalNearMargin, NEAR_IN_MINUTES, durationText, clockFromMinutes, nightClockMinutes } from '../utils/helpers';
import { getEmotionCategory, EMOTION_CATEGORIES, EMOTION_EN, applyWordForm, emotionLabel } from '../constants/emotions';
import HeatmapChart from '../components/HeatmapChart';
import { PeriodBar, ViewTabs } from '../components/ui/PeriodBar';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';

import { VIOLET, BLUE, ORANGE, GREY, REST, CARD, ClearPill, Conclusion, Fold, SegBar, DotRow, Ring, GoalRuler, Clock24, WeekColumns, MonthGrid, DayBars, Legend } from '../components/ui/Visuals';
import { goalProximity } from '../utils/goalProximity';
import { rangePermutation, blockPermutation, trendPermutation, BLOCK_MIN_SIDE, BLOCK_MIN_TOTAL, TREND_MIN_DAYS, walkForwardSignals, WF_MIN_TRAIN, WF_MIN_TEST } from '../utils/stats';

const { getDateRangeForPeriod, filterByDateRange, getPeriodLabel, getGoalAchievement } = analyticsService;

export function PatternsView({
    patternsPeriod,
    setPatternsPeriod,
    patternsPeriodOffset,
    setPatternsPeriodOffset,
    patternView,
    setPatternView,
    onEditGoals
}) {
    const { consumptions, wellbeingLogs, cycles, dailyLogs, goals, fullDataLoaded } = useData();
    // Meta de reduzir a frequência (consumos/dia), se a pessoa a tiver ativa.
    // É ela que decide se a Tendência e as barras podem ter cor de juízo:
    // sem meta, só descrição (regra do elogio).
    const freqGoal = (goals || []).find(g => g.type === 'reduce_frequency' && !g.completed) || null;
    // Meta de aumentar o intervalo entre consumos (horas), se ativa.
    const intervalGoal = (goals || []).find(g => g.type === 'increase_interval' && !g.completed) || null;
    // Meta de MANTER a frequência (X ± Y), se ativa. Só dá cor onde não houver
    // meta de reduzir (essa manda, como sempre). ABAIXO do intervalo nunca
    // leva cor de aviso: fica neutro.
    const keepFreqGoal = !freqGoal ? ((goals || []).find(g => g.type === 'keep_frequency' && !g.completed) || null) : null;
    // Cor de um número comparado com uma meta da pessoa (regra do elogio):
    // verde se cumpre, amarelo se não (como no Início; nunca vermelho).
    // Sem meta, ou sem valor: branco, só descrição. Manter: dentro = verde,
    // acima = amarelo, abaixo = branco (abaixo não é falhar).
    const goalTone = (type, goal, value) => {
        if (!goal) return 'text-white';
        if (isKeepGoal(type)) {
            const zone = keepGoalZone(parseFloat(value), goal.target, goal.tolerance);
            return zone === 'in' ? 'text-green-400' : zone === 'above' ? 'text-yellow-400' : 'text-white';
        }
        const ok = meetsGoal(type, parseFloat(value), parseFloat(goal.target));
        return ok == null ? 'text-white' : ok ? 'text-green-400' : 'text-yellow-400';
    };
    const metrics = useMetrics();
    const { t, i18n } = useTranslation();

    // Meta ativa de um tipo (a mais recente que não está concluída), ou null.
    // É ela — e só ela — que dá licença para cor de juízo, ✓ ou "na direção
    // da tua meta" (regra do elogio). Sem meta: só descrição, cor neutra.
    const activeGoal = (type) => (goals || [])
        .filter(g => g.type === type && !g.completed)
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0] || null;

    // Números com vírgula em PT e sinal de menos a sério (como no cartão "Sinais de hoje").
    const fmtNum = (v, dec = 1) => {
        const s = Math.abs(v).toFixed(dec);
        return (v < 0 ? '−' : '') + (i18n.language === 'en' ? s : s.replace('.', ','));
    };
    // p para o ecrã: nunca "0" — com b = 0 diz-se "menos de 1 em m".
    const fmtP = (r) => r.b === 0
        ? t('patterns.riskLevel.pLessThan', { m: r.m })
        : t('patterns.riskLevel.pValue', { p: fmtNum(Number(r.p.toFixed(3)), 3) });

    // ===== COMPARAR DUAS JANELAS DE DIAS (antes vs agora) =====
    // Cada lado é uma lista de valores POR DIA, por ordem de data. O teste é o
    // mesmo do «mais perto» das Metas e da Reflexão Geral (blockPermutation, em
    // stats.js), para os ecrãs não se contradizerem com os mesmos dias. Precisa
    // de 10 dias de cada lado e 30 no total; abaixo disso a app mostra os
    // números, mas diz que não sabe se a diferença é mais do que acaso.
    const windowTest = (prev, recent) => {
        const base = { nPrev: prev.length, nRecent: recent.length };
        const r = blockPermutation(prev, recent);
        if (!r) return { status: 'few', ...base };
        if (new Set([...prev, ...recent]).size === 1) return { status: 'flat', ...base };
        // Decide com o MESMO p que se mostra (3 casas), como no cartão de hoje.
        return { status: 'tested', ...base, ...r, sig: Number(r.p.toFixed(3)) < 0.05 };
    };
    // Linha pequena, por baixo de cada comparação: em quantos dias se baseia
    // e se a diferença se distingue do acaso.
    const windowTestLine = (wt) => {
        if (!wt) return null;
        const a = wt.nPrev, b = wt.nRecent;
        if (wt.status === 'few') return t('patterns.cmp.few', 'Dias: {{a}} antes, {{b}} agora — poucos para saber se a diferença é mais do que acaso (são precisos {{side}} de cada lado e {{min}} no total).', { a, b, side: BLOCK_MIN_SIDE, min: BLOCK_MIN_TOTAL });
        if (wt.status === 'flat') return t('patterns.cmp.flat', 'Dias: {{a}} antes, {{b}} agora — os valores não variam, não há nada a comparar.', { a, b });
        return wt.sig
            ? t('patterns.cmp.sig', 'Dias: {{a}} antes, {{b}} agora — a diferença distingue-se do acaso ({{p}}).', { a, b, p: fmtP(wt) })
            : t('patterns.cmp.chance', 'Dias: {{a}} antes, {{b}} agora — a diferença não se distingue do acaso ({{p}}).', { a, b, p: fmtP(wt) });
    };
    // Cartão de meta com a lista dos dias aberta (id da meta) — para se ver dia
    // a dia de onde vem a percentagem.
    const [openGoalDays, setOpenGoalDays] = useState(null);
    // Linha aberta na tabela "Mudou?" e modo do cartão das horas.
    const [openCompareRow, setOpenCompareRow] = useState(null);
    const [hoursMode, setHoursMode] = useState('parte');
    // Consumos e mg: os últimos 7 dias ou o gráfico comprido, e o dia tocado.
    const [daysMode, setDaysMode] = useState('short');
    const [openDay, setOpenDay] = useState(null);

    // ===== MEMOIZED DATA COMPUTATION =====
    const patternsData = useMemo(() => {
        const dateRange = getDateRangeForPeriod(patternsPeriod, patternsPeriodOffset);
        const allFilteredConsumptions = filterByDateRange(consumptions, dateRange);
        const allFilteredWellbeingLogs = filterByDateRange(wellbeingLogs, dateRange);
        const allFilteredCycles = filterByDateRange(cycles, dateRange);
        const allFilteredDailyLogs = filterByDateRange(dailyLogs, dateRange);

        const atypicalDates = new Set(
            allFilteredWellbeingLogs
                .filter(w => w.isAtypical)
                .map(w => w.date || safeToISODate(w.timestamp))
                .filter(Boolean)
        );
        const atypicalCount = atypicalDates.size;

        // Dias marcados "não registei" saem das contas aqui TAMBÉM. Sem isto, os
        // Padrões e as Análises davam números diferentes para o mesmo período —
        // e não há forma de a pessoa saber qual deles acreditar.
        const unloggedDates = metrics?.unloggedDates || new Set();
        // Um só conjunto de dias de fora (atípicos + "não registei"), usado
        // aqui e nas metas.
        const excludedDates = new Set([...atypicalDates, ...unloggedDates]);
        const excluded = (date) => excludedDates.has(date);
        const unloggedCount = [...unloggedDates].filter(d => {
            if (!dateRange || !dateRange.start) return true;
            const t = new Date(`${d}T12:00:00`).getTime();
            return t >= dateRange.start.getTime() && t <= dateRange.end.getTime();
        }).length;

        const filteredConsumptions = allFilteredConsumptions.filter(c => !excluded(c.date || safeToISODate(c.timestamp)));
        // Bem-estar e ciclos (sono) só saem nos dias ATÍPICOS: "não registei os
        // consumos" não apaga o sono nem o humor desse dia. As contas que dependem
        // do consumo continuam a deixar esses dias de fora (excludedDates).
        const filteredWellbeingLogs = allFilteredWellbeingLogs.filter(w => !atypicalDates.has(w.date || safeToISODate(w.timestamp)));
        const filteredCycles = allFilteredCycles.filter(c => !atypicalDates.has(c.date || safeToISODate(c.timestamp)));
        // A própria marca não é um registo.
        const filteredDailyLogs = allFilteredDailyLogs.filter(l => !isDayMarkLog(l) && !excluded(l.date || safeToISODate(l.timestamp)));

        // mg POR DIA do período, da fonte unificada (metrics.dailySummary): o
        // "Registar mg" à mão manda; as pesagens do saco preenchem os outros dias.
        // Antes as secções de dosagem só viam o registo à mão.
        const summary = metrics?.dailySummary || {};
        const periodMgDays = [...new Set(filteredConsumptions.map(c => c.date || safeToISODate(c.timestamp)).filter(Boolean))]
            .map(date => ({ date, mg: summary[date]?.mg, timestamp: `${date}T12:00:00` }))
            .filter(r => r.mg != null && r.mg > 0);

        return { dateRange, atypicalDates, excludedDates, atypicalCount, unloggedCount, filteredConsumptions, filteredWellbeingLogs, filteredCycles, filteredDailyLogs, periodMgDays };
    }, [consumptions, wellbeingLogs, cycles, dailyLogs, patternsPeriod, patternsPeriodOffset, metrics?.unloggedDates, metrics?.dailySummary]);

    // O PRIMEIRO DIA com algum registo, de sempre ('YYYY-MM-DD', dia local).
    // Serve de denominador às médias "por dia": os dias de antes de a pessoa
    // começar a usar a app não são dias "a zero" — simplesmente não se sabe.
    // Sem registo nenhum → null (e as médias por dia ficam sem valor).
    // Dias "conhecidos": dias com QUALQUER registo (consumo, bem-estar, ciclo,
    // registo de mg). Só esses entram numa média "por dia": um dia com registos
    // mas sem consumos é um 0 verdadeiro; um dia sem registo nenhum não se sabe
    // (a app não estava a ser usada) e não conta como 0. Antes contava-se tudo
    // desde o 1.º registo de sempre — um registo antigo solto chegava para
    // meter centenas de dias "a zero" e afundar a média.
    const knownDays = useMemo(() => {
        const set = new Set();
        const see = (k) => { if (k) set.add(k); };
        consumptions.forEach(c => see(getDateKeyFromItem(c)));
        wellbeingLogs.forEach(w => see(getDateKeyFromItem(w)));
        cycles.forEach(c => see(getDateKeyFromItem(c)));
        dailyLogs.forEach(l => { if (!isDayMarkLog(l)) see(getDateKeyFromItem(l)); });
        // Resumos por dia: no arranque podem ter dias que os registos ainda não carregaram.
        Object.keys(metrics?.consumptionDailyRollup || {}).forEach(see);
        // Um registo antigo sozinho não é um dia de "0 consumos" (igual à Reflexão Geral).
        const stray = strayFirstDay(set);
        if (stray) set.delete(stray);
        return set;
    }, [consumptions, wellbeingLogs, cycles, dailyLogs, metrics?.consumptionDailyRollup]);
    const firstRecordDay = useMemo(() => {
        let first = null;
        knownDays.forEach(k => { if (!first || k < first) first = k; });
        return first;
    }, [knownDays]);

    // ===== SINAIS DE HOJE (cartão do Painel) =====
    // Os pesos dos sinais APRENDEM-SE com os dias da própria pessoa (não vêm de
    // fábrica). Regra de ouro: nunca se verifica nos mesmos dias com que se
    // aprendeu. Por isso (walk-forward, utils/stats.js):
    //  - os dias mais recentes (o último terço, no mínimo 20) são de TESTE;
    //  - para cada dia de teste, os pesos aprendem-se SÓ com os dias anteriores;
    //  - os sinais de cada dia só usam o que se sabia ANTES desse dia;
    //  - no fim compara-se, nesses dias que o modelo não tinha visto, o que a
    //    soma dizia com o número de consumos que houve (Spearman + p por
    //    deslocamento circular). Se não acompanhou → "não se distingue do acaso"
    //    e a app não diz nada sobre hoje.
    // Fica num useMemo: as contas (umas dezenas de milissegundos com um ano de
    // dados) só voltam a correr quando os dados mudam.
    const forecastTodayKey = getTodayKey();
    const forecastModel = useMemo(() => {
        const parseSafe = (val) => { const n = parseFloat(val); return isNaN(n) ? null : n; };
        // Dias de fora: atípicos saem de TUDO (sinais e resultado); "não
        // registei" só sai do que depende dos consumos (o sono e o humor desse
        // dia continuam a valer).
        const atypical = metrics?.atypicalDates || new Set();
        const excludedAll = new Set([...atypical, ...(metrics?.unloggedDates || [])]);
        const keyOf = (item) => item.date || safeToISODate(item.timestamp);

        const dailyData = {};
        const moodCounts = {}, energyCounts = {};
        const ensureDay = (date) => {
            if (!dailyData[date]) dailyData[date] = { sleep: null, mood: null, energy: null, water: false, rest: false, food: false, social: false, consumptions: 0, mg: null };
        };
        const emotionsByDay = {};
        const napByDay = napMinutesByDay(wellbeingLogs.filter(w => !atypical.has(keyOf(w))), cycles);
        wellbeingLogs.forEach(w => {
            const date = keyOf(w);
            if (!date || atypical.has(date)) return;
            ensureDay(date);
            const mood = w.mood != null ? parseSafe(w.mood) : null;
            if (mood !== null) {
                const c = (moodCounts[date] = moodCounts[date] || { sum: 0, n: 0 });
                c.sum += mood; c.n++; dailyData[date].mood = c.sum / c.n;
            }
            const energy = w.energy != null ? parseSafe(w.energy) : null;
            if (energy !== null) {
                const c = (energyCounts[date] = energyCounts[date] || { sum: 0, n: 0 });
                c.sum += energy; c.n++; dailyData[date].energy = c.sum / c.n;
            }
            if (w.water || (w.waterGlasses > 0)) dailyData[date].water = true;
            if (w.rest || (w.exercise && w.exercise.trim()) || w.exerciseType || (w.exerciseDuration > 0)) dailyData[date].rest = true;
            if (w.food) dailyData[date].food = true;
            if (w.social) dailyData[date].social = true;
            (emotionsByDay[date] = emotionsByDay[date] || []).push(...(w.emotions || []));
        });
        cycles.forEach(c => {
            const date = keyOf(c);
            if (!date || c.sleep == null || atypical.has(date)) return;
            const s = parseSafe(c.sleep);
            if (s === null) return;
            ensureDay(date);
            dailyData[date].sleep = s + (napByDay[date] || 0) / 60; // sono 0 = "não dormi", é um valor
        });
        // mg por dia da fonte unificada (à mão ou pesagens do saco) — só dias medidos.
        Object.entries(metrics?.dailySummary || {}).forEach(([date, sday]) => {
            if (!(sday?.mg > 0) || excludedAll.has(date)) return;
            ensureDay(date);
            dailyData[date].mg = sday.mg;
        });
        consumptions.forEach(c => {
            const date = keyOf(c);
            if (!date || atypical.has(date)) return;
            ensureDay(date);
            dailyData[date].consumptions++;
        });

        // Dias com consumos CONHECIDOS (algum registo, fora dos "não registei"),
        // por ordem. Aí 0 consumos é um 0 verdadeiro. Somas acumuladas por dia da
        // semana: pre*[i] = totais dos i primeiros, para saber a média "das
        // sextas" só com dias ANTERIORES a qualquer dia, sem voltar a percorrer.
        const consKeys = Object.keys(dailyData).filter(k => !excludedAll.has(k)).sort();
        const dowOf = (key) => new Date(`${key}T12:00:00`).getDay(); // dia LOCAL
        const preSum = [new Array(7).fill(0)], preCnt = [new Array(7).fill(0)], preTotal = [0];
        consKeys.forEach((k, i) => {
            const s = preSum[i].slice(), c = preCnt[i].slice();
            const dow = dowOf(k);
            s[dow] += dailyData[k].consumptions; c[dow]++;
            preSum.push(s); preCnt.push(c); preTotal.push(preTotal[i] + dailyData[k].consumptions);
        });
        const countBefore = (refKey) => {
            let lo = 0, hi = consKeys.length;
            while (lo < hi) { const mid = (lo + hi) >> 1; if (consKeys[mid] < refKey) lo = mid + 1; else hi = mid; }
            return lo;
        };

        // ── OS SINAIS DE UM DIA ────────────────────────────────────
        // Sempre só com dias ANTERIORES a refKey ("ontem" = refKey − 1, …):
        // nunca o próprio dia nem depois (seria espreitar a resposta). Hoje usa
        // a mesma conta (e não mistura os consumos de hoje, ainda a meio).
        // x = os sinais por ORDEM FIXA (a mesma de SIGNAL_ORDER, lá em baixo);
        // null = não se sabe nesse dia. raw = os mesmos valores para mostrar.
        const featuresFor = (refKey) => {
            const ref = new Date(`${refKey}T12:00:00`);
            const getDS = (n) => { const d = new Date(ref); d.setDate(d.getDate() - n); return safeToISODate(d); };
            const d1 = getDS(1), d2 = getDS(2), d3 = getDS(3);
            if (![d1, d2, d3].some(d => dailyData[d])) return { hasInputs: false };

            // Média ponderada 3 dias: ontem ×3, anteontem ×2, há 3 dias ×1
            const wavg = (field) => {
                const pts = [{ d: d1, w: 3 }, { d: d2, w: 2 }, { d: d3, w: 1 }].filter(p => dailyData[p.d]?.[field] != null);
                if (!pts.length) return null;
                const tw = pts.reduce((s, p) => s + p.w, 0);
                return pts.reduce((s, p) => s + dailyData[p.d][field] * p.w, 0) / tw;
            };
            const sleep = wavg('sleep'), mood = wavg('mood'), energy = wavg('energy');

            // Autocuidado (ontem + anteontem, 0–4 áreas)
            const scDays = [d1, d2].filter(d => dailyData[d]);
            const selfCare = scDays.length
                ? scDays.reduce((s, d) => { const day = dailyData[d]; return s + (day.water ? 1 : 0) + (day.rest ? 1 : 0) + (day.food ? 1 : 0) + (day.social ? 1 : 0); }, 0) / scDays.length
                : null;

            // Humor/energia nos 7 dias antes: média da 1.ª metade → da 2.ª
            const halves = (field) => {
                const vals = Array.from({ length: 7 }, (_, i) => dailyData[getDS(7 - i)]?.[field] ?? null).filter(v => v != null);
                if (vals.length < 3) return null;
                const h = Math.floor(vals.length / 2);
                const a = vals.slice(0, h).reduce((s, v) => s + v, 0) / h;
                const b = vals.slice(-h).reduce((s, v) => s + v, 0) / h;
                return { a, b, diff: b - a };
            };
            const moodTrend = halves('mood'), energyTrend = halves('energy');

            // mg de ontem vs. média dos 30 dias antes (só dias medidos)
            const mgYesterday = dailyData[d1]?.mg ?? null;
            const mgHistory = Array.from({ length: 30 }, (_, i) => dailyData[getDS(i + 2)]?.mg).filter(v => v != null && v > 0);
            const mgAvg = mgHistory.length >= 7 ? mgHistory.reduce((s, v) => s + v, 0) / mgHistory.length : null;

            // Dia da semana: média de consumos neste dia da semana vs. todos os
            // dias, só com dias anteriores e com pelo menos 4 semanas e 3 iguais.
            const nDays = countBefore(refKey);
            const refDOW = ref.getDay();
            const dowCount = preCnt[nDays][refDOW];
            const dowOk = nDays >= 28 && dowCount >= 3;
            const dowAvg = dowOk ? preSum[nDays][refDOW] / dowCount : null;
            const overallAvg = dowOk ? preTotal[nDays] / nDays : null;

            // A TUA ÚLTIMA SEMANA (02-12-2026, pedido da Teresa: "como melhorar as
            // previsões"). Média de consumos nos dias CONHECIDOS dos 7 dias de
            // calendário antes; precisa de 5 dos 7. É a régua de cada dia: a app
            // passou a perguntar "este dia ficou acima ou abaixo da tua semana?"
            // em vez de "quantos consumos?" — o teu nível sobe e desce ao longo
            // dos meses e escondia o efeito dos outros sinais.
            const d7 = getDS(7);
            const semanaDias = consKeys.slice(Math.max(0, nDays - 7), nDays).filter(d => d >= d7);
            const weekAvg = semanaDias.length >= 5 ? semanaDias.reduce((s, d) => s + dailyData[d].consumptions, 0) / semanaDias.length : null;
            // Ontem (se for um dia conhecido): o sinal que mais costuma prever um
            // dia é o anterior. Entra como diferença para a semana.
            const yesterdayCons = consKeys[nDays - 1] === d1 ? dailyData[d1].consumptions : null;

            // Emoções (3 dias): craving ontem, parte de negativas, muitas a mudar
            const e1 = emotionsByDay[d1], e2 = emotionsByDay[d2] || [], e3 = emotionsByDay[d3] || [];
            const all = [...(e1 || []), ...e2, ...e3];
            const negK = all.filter(e => EMOTION_CATEGORIES.negative.includes(e)).length;
            const negRatio = all.length >= 2 ? negK / all.length : null;
            const craving = e1 && e1.length ? (e1.includes('🔥 Com craving') ? 1 : 0) : null;
            const flux = e1 && e1.length && e2.length ? e1.filter(e => !e2.includes(e)).length : 0;
            const unstable = e1 && e1.length ? ((new Set(e1).size >= 5 || flux >= 4) ? 1 : 0) : null;

            const x = [
                sleep, mood, energy, selfCare,
                moodTrend ? moodTrend.diff : null, energyTrend ? energyTrend.diff : null,
                mgYesterday != null && mgAvg ? mgYesterday / mgAvg : null,
                dowAvg != null ? dowAvg - overallAvg : null,
                yesterdayCons != null && weekAvg != null ? yesterdayCons - weekAvg : null,
                craving, negRatio, unstable,
                weekAvg,
            ];
            const raw = { sleep, mood, energy, selfCare, scDays: scDays.length, moodTrend, energyTrend, mgYesterday, mgAvg, dowAvg, overallAvg, refDOW, yesterdayCons, weekAvg, craving, negK, nEmotions: all.length, negRatio, unstable };
            return { hasInputs: true, x, raw, weekAvg };
        };
        const N_SIGNALS = 13;

        // ── OS DIAS PARA APRENDER E TESTAR ─────────────────────────
        // Dias com consumos conhecidos, antes de hoje (hoje ainda vai a meio),
        // fora dos atípicos e dos "não registei", e com algum registo nos 3 dias
        // anteriores (a mesma regra do "dados insuficientes" de hoje).
        const rows = [];
        for (const D of consKeys) {
            if (D >= forecastTodayKey) break;
            const f = featuresFor(D);
            if (!f.hasInputs || f.weekAvg == null) continue; // sem semana, não há régua
            // y = acima (+) ou abaixo (−) da tua última semana; yAbs = o número
            // tal como foi (para contar dias acima de uma meta).
            rows.push({ key: D, x: f.x, y: dailyData[D].consumptions - f.weekAvg, yAbs: dailyData[D].consumptions });
        }

        let check;
        if (!fullDataLoaded) check = { status: 'loading', n: rows.length };
        else check = walkForwardSignals(rows, N_SIGNALS);

        const today = featuresFor(forecastTodayKey);
        // Onde ficam os sinais de hoje entre todos os dias (0..1), com o modelo
        // aprendido com TODOS os dias anteriores. Só se usa se o teste passou.
        const todayPos = (today.hasInputs && check.final) ? check.final.position(today.x) : null;
        return { check, today, todayPos };
    }, [consumptions, wellbeingLogs, cycles, metrics?.dailySummary, metrics?.atypicalDates, metrics?.unloggedDates, fullDataLoaded, forecastTodayKey]);

    return (
                                <div className="space-y-4">
                                    <h2 className="text-2xl font-bold text-white">{t('patterns.title')}</h2>

                                    {/* Período e vistas: uma linha de texto + pílulas (ver PeriodBar). */}
                            <PeriodBar
                                periods={['hoje', 'semana', 'mes', 'tudo'].map(id => ({ id, label: t('patterns.periods.' + id) }))}
                                value={patternsPeriod}
                                onChange={(id) => { setPatternsPeriod(id); setPatternsPeriodOffset(0); }}
                                rangeLabel={patternsPeriod !== 'tudo' ? getPeriodLabel(patternsPeriod, patternsPeriodOffset) : null}
                                onOlder={() => setPatternsPeriodOffset(patternsPeriodOffset + 1)}
                                onNewer={() => setPatternsPeriodOffset(Math.max(0, patternsPeriodOffset - 1))}
                                canNewer={patternsPeriodOffset > 0}
                            />
                            <ViewTabs
                                tabs={['resumo', 'quando', 'quanto', 'mudou'].map(id => ({ id, label: t('patterns.views.' + id) }))}
                                value={patternView}
                                onChange={setPatternView}
                                fill
                            />

                                    {(() => {
                                        // Usar dados pré-computados do useMemo (evita recomputação em cada render)
                                        const { dateRange, atypicalDates, excludedDates, atypicalCount, unloggedCount, filteredConsumptions, filteredWellbeingLogs, filteredCycles, filteredDailyLogs, periodMgDays } = patternsData;

                                        // DIAS COMPLETOS DO PERÍODO que contam para médias e padrões: conhecidos
                                        // (com algum registo), fora dos atípicos/"não registei", desde o 1.º
                                        // registo de sempre — e SEM HOJE, que ainda vai a meio (os consumos que
                                        // faltam puxavam médias e tendências para baixo). Hoje continua nos
                                        // totais e no registo em si.
                                        const todayKeyP = getTodayKey();
                                        const periodDoneDays = (() => {
                                            if (!firstRecordDay) return [];
                                            const fromKey = [dateRange.start ? safeToISODate(dateRange.start) : null, firstRecordDay].filter(Boolean).sort().pop();
                                            const toKey = [dateRange.end ? safeToISODate(dateRange.end) : todayKeyP, todayKeyP].sort()[0];
                                            return datesInRange(fromKey, toKey).filter(d => d !== todayKeyP && !excludedDates.has(d) && knownDays.has(d));
                                        })();
                                        const periodHasToday = !dateRange.start || (safeToISODate(dateRange.start) <= todayKeyP && todayKeyP <= safeToISODate(dateRange.end));

                                        // Nota dias atípicos (mostrar em qualquer view)
                                        const atypicalBanner = (atypicalCount > 0 || unloggedCount > 0) ? (
                                            <div className="bg-yellow-900/20 border border-yellow-700/40 rounded-lg px-3 py-2 text-xs text-yellow-400 flex items-center gap-2 mb-2">
                                                <span>📌</span>
                                                <span>
                                                    {atypicalCount > 0 && t('wellbeing.atypicalBanner', { count: atypicalCount })}
                                                    {atypicalCount > 0 && unloggedCount > 0 && ' · '}
                                                    {unloggedCount > 0 && (i18n.language === 'en'
                                                        ? `${unloggedCount} day(s) marked "not logged" are left out`
                                                        : `${unloggedCount} dia(s) marcado(s) "não registei" ficam de fora`)}
                                                </span>
                                            </div>
                                        ) : null;


                                        // ===== OS QUATRO SEPARADORES (v9.14.0) =====
                                        // Resumo (como estou?) · Quando · Quanto · Mudou?
                                        // Cada função devolve os blocos de uma família de contas; no fim,
                                        // cada separador escolhe os que lhe pertencem. Antes havia Dashboard /
                                        // Comparar / Temporal / Estrutural, com a mesma coisa em vários sítios
                                        // (três tendências de mg, duas vezes a parte do dia).
                                        const isEnP = i18n.language === 'en';
                                        // Uma linha que abre ao tocar: para o que ainda não tem dias que
                                        // cheguem, ou para o pormenor que só interessa às vezes.
                                        const foldCard = (title, hint, children) => (
                                            <details className={'group ' + CARD}>
                                                <summary className="cursor-pointer list-none flex items-center justify-between gap-3">
                                                    <span className="font-semibold text-white">{title}{hint && <span className="text-xs font-normal text-gray-400"> · {hint}</span>}</span>
                                                    <span className="text-gray-400 group-open:rotate-180 transition-transform">▾</span>
                                                </summary>
                                                <div className="mt-3">{children}</div>
                                            </details>
                                        );

                                        // CONTAS POR DIA: totais, semana, tendência, metas, sinais, mapa, mg
                                        const painel = () => {

                                            // Calculate metrics — LER do resumo-por-dia (rollup) em vez de
                                            // percorrer todos os consumos. Filtra os dias do período.
                                            const rollup = metrics.consumptionDailyRollup || {};
                                            const inRange = (dk) => {
                                                if (!dateRange.start || !dateRange.end) return true; // "tudo"
                                                const d = new Date(dk + 'T12:00:00');
                                                return d >= dateRange.start && d <= dateRange.end;
                                            };
                                            const byDate = {};
                                            const byPartOfDay = { manha: 0, tarde: 0, noite: 0, madrugada: 0 };
                                            let totalConsumptions = 0;
                                            for (const dk in rollup) {
                                                if (!inRange(dk)) continue;
                                                const v = rollup[dk];
                                                if (!v.count) continue;
                                                byDate[dk] = v.count;
                                                totalConsumptions += v.count;
                                                byPartOfDay.manha += v.manha;
                                                byPartOfDay.tarde += v.tarde;
                                                byPartOfDay.noite += v.noite;
                                                byPartOfDay.madrugada += v.madrugada;
                                            }
                                            const uniqueDays = Object.keys(byDate).length;
                                            // Média por dia: total ÷ dias do período que CONTAM — os que não estão
                                            // de fora (atípicos / "não registei"), desde o 1.º registo de sempre e
                                            // até hoje. Um dia sem consumos conta como 0; os dias de antes de a
                                            // pessoa começar a usar a app não contam. Antes dividia só pelos dias
                                            // COM consumo, o que escondia os dias a zero e inchava a média.
                                            // HOJE FICA DE FORA DA MÉDIA (mas não do Total): o dia de hoje ainda vai a
                                            // meio e os consumos que faltam puxavam a média para baixo. Numerador e
                                            // denominador são os MESMOS dias (conhecidos, não excluídos, completos).
                                            const avgDays = periodDoneDays;
                                            const avgPerDay = avgDays.length > 0
                                                ? (avgDays.reduce((s, d) => s + (rollup[d]?.count || 0), 0) / avgDays.length).toFixed(1)
                                                : '—';
                                            const todayInPeriod = periodHasToday;

                                            // Calculate average interval
                                            const sorted = [...filteredConsumptions].sort((a,b) => (a.timestamp || '').localeCompare(b.timestamp || ''));
                                            const intervals = [];
                                            for (let i = 1; i < sorted.length; i++) {
                                                const t1 = new Date(sorted[i].timestamp).getTime(), t0 = new Date(sorted[i-1].timestamp).getTime();
                                                if (gapCrossesDays(t0, t1, excludedDates)) continue; // passa por dia sem registo → não se sabe
                                                // Só intervalos dentro do mesmo dia, como a meta "aumentar intervalo"
                                                // conta. Antes entrava também a noite (último de um dia → primeiro do
                                                // seguinte), o que inchava a média: dava ~24h ÷ consumos por dia.
                                                if (getDateKeyFromItem(sorted[i]) !== getDateKeyFromItem(sorted[i-1])) continue;
                                                intervals.push((t1 - t0) / 3600000);
                                            }
                                            // Sem intervalos não há média: "—", nunca um "0h" inventado.
                                            const avgInterval = intervals.length > 0 ? (intervals.reduce((sum, i) => sum + i, 0) / intervals.length).toFixed(1) : null;

                                            // Get dates for calendar
                                            const dates = Object.keys(byDate).sort();

                                            // (parte-do-dia já calculada acima a partir do resumo)

                                            let goalsAnalysis = null;
                                            if (patternView === 'resumo' && goals.length > 0) {
                                                // Filter to get only the most recent goal of each type
                                                const uniqueGoals = [];
                                                const goalsByType = {};

                                                goals.forEach(g => {
                                                    if (!goalsByType[g.type] || new Date(g.createdAt) > new Date(goalsByType[g.type].createdAt)) {
                                                        goalsByType[g.type] = g;
                                                    }
                                                });

                                                uniqueGoals.push(...Object.values(goalsByType));


                                                // O período escolhido, em 'YYYY-MM-DD' — igual para todas as metas.
                                                const periodFrom = dateRange?.start ? safeToISODate(dateRange.start) : null;
                                                const periodTo = dateRange?.end ? safeToISODate(dateRange.end) : null;

                                                const goalBreakdown = uniqueGoals.map(g => {
                                                    // Não contar dias de antes de a meta existir; cada dia conta
                                                    // com o alvo que estava em vigor nesse dia (goalTargetForDay).
                                                    const goalCreatedAt = goalFirstDay(g);
                                                    // Cumpridos e possíveis vêm da MESMA conta (analyticsService.getGoalAchievement),
                                                    // para a percentagem não misturar regras diferentes.
                                                    // O período começa no mais tarde de: início do período escolhido
                                                    // ou dia em que a meta foi criada.
                                                    const fromDate = [periodFrom, goalCreatedAt].filter(Boolean).sort().pop() || null;
                                                    const { achieved: achievementCount, near: nearCount, possible: totalPossible, days: goalDays } = getGoalAchievement(
                                                        g, filteredConsumptions, filteredDailyLogs, filteredCycles, filteredWellbeingLogs,
                                                        {
                                                            fromDate,
                                                            toDate: periodTo,
                                                            targetForDay: (d) => goalTargetForDay(g, d),
                                                            excludedDates,
                                                            nightExcludedDates: atypicalDates,
                                                            measuredMgByDate: metrics?.weighingMeasuredMgByDate || {},
                                                            mgCycles: metrics?.mgByCycleMode ? metrics.mgCycles : undefined,
                                                            allCycles: cycles,
                                                            allConsumptions: consumptions,
                                                        }
                                                    );

                                                    // Sem dias que contem não há percentagem: "ainda não se sabe", não 0%.
                                                    const successRate = totalPossible > 0 ? (achievementCount / totalPossible) * 100 : null;

                                                    // Meta de mg: a média POR 24 HORAS dos MESMOS ciclos (ou dias) que a
                                                    // meta conta — venham do "Registar mg" ou da balança. Soma dos mg a
                                                    // dividir pelo TEMPO que esses ciclos duram: um ciclo de 2 dias (noite
                                                    // sem dormir) conta como 2 dias, em vez de pesar como um dia só.
                                                    // Descritiva, sem ✓/✗. Com menos de 2, não se sabe.
                                                    let mgAvg = null;
                                                    if (g.type === 'reduce_quantity' || g.type === 'keep_quantity') {
                                                        const counted = new Set((goalDays || []).map(dd => dd.d));
                                                        const cyc = metrics?.mgByCycleMode ? (metrics.mgCycles || []).filter(c => counted.has(c.day)) : null;
                                                        if (cyc && cyc.length >= 2) {
                                                            const mg = cyc.reduce((a, c) => a + c.mg, 0);
                                                            const days = cyc.reduce((a, c) => a + (c.end - c.start), 0) / 86400000;
                                                            if (days > 0) mgAvg = { mg: Math.round(mg / days), n: cyc.length };
                                                        } else if (!cyc) {
                                                            const vals = (goalDays || []).map(dd => Number(dd.value)).filter(v => Number.isFinite(v));
                                                            if (vals.length >= 2) mgAvg = { mg: Math.round(vals.reduce((a, v) => a + v, 0) / vals.length), n: vals.length };
                                                        }
                                                    }

                                                    // Metas de manter: quantos dias abaixo / acima do intervalo
                                                    // (abaixo NÃO é falhar — mostra-se à parte, a cinzento).
                                                    const keepZones = isKeepGoal(g.type)
                                                        ? (goalDays || []).reduce((acc, dd) => { if (dd.zone) acc[dd.zone]++; return acc; }, { below: 0, in: 0, above: 0 })
                                                        : null;

                                                    return {
                                                        ...g,
                                                        achievementCount,
                                                        nearCount,
                                                        // Princípio vs agora: não depende do período escolhido.
                                                        // Só com o histórico todo carregado (senão faltava o princípio).
                                                        proximity: fullDataLoaded === false ? null : goalProximity(g, {
                                                            consumptions, dailyLogs, cycles, wellbeingLogs,
                                                            excludedDates, nightExcludedDates: atypicalDates,
                                                            measuredMgByDate: metrics?.weighingMeasuredMgByDate || {},
                                                            mgCycles: metrics?.mgByCycleMode ? metrics.mgCycles : undefined,
                                                        }),
                                                        totalPossible,
                                                        successRate,
                                                        keepZones,
                                                        goalDays,
                                                        mgAvg,
                                                        countsFrom: fromDate,
                                                        currentFrom: goalCountsFrom(g),
                                                    };
                                                });

                                                goalsAnalysis = { goalBreakdown };
                                            }

                                            return {
                                                stats: () => (
                                                    <>
                                                    {/* Métricas essenciais */}
                                                    <div className="grid grid-cols-3 divide-x divide-gray-700 border-y border-gray-700 py-2">
                                                        <div className="px-2 py-1 text-center">
                                                            <div className="text-xs mb-1 text-gray-300 leading-tight min-h-[2rem] flex items-center justify-center">{t('patterns.dashboard.metricTotal')}</div>
                                                            <div className={'text-white' + ' text-2xl font-bold font-mono-theme'}>{totalConsumptions}x</div>
                                                        </div>
                                                        <div className="px-2 py-1 text-center">
                                                            <div className="text-xs mb-1 text-gray-300 leading-tight min-h-[2rem] flex items-center justify-center">{t('patterns.dashboard.metricAvgDay')}</div>
                                                            <div className={(freqGoal ? goalTone('reduce_frequency', freqGoal, avgPerDay) : goalTone('keep_frequency', keepFreqGoal, avgPerDay)) + ' text-2xl font-bold font-mono-theme'}>{avgPerDay === '—' ? avgPerDay : fmtNum(parseFloat(avgPerDay), 1)}</div>
                                                            {/* Em quantos dias se baseia a média e porque é que hoje não entra. */}
                                                            <div className="text-[10px] text-gray-500 leading-tight mt-0.5">
                                                                {avgDays.length > 0
                                                                    ? (todayInPeriod
                                                                        ? t('patterns.dashboard.avgDaysNoToday', '{{n}} dia(s), sem hoje', { n: avgDays.length })
                                                                        : t('patterns.dashboard.avgDays', '{{n}} dia(s)', { n: avgDays.length }))
                                                                    : todayInPeriod
                                                                        ? t('patterns.dashboard.avgNoDays', 'hoje ainda vai a meio')
                                                                        : t('patterns.dashboard.avgNoKnownDays', 'sem dias com registos')}
                                                            </div>
                                                        </div>
                                                        <div className="px-2 py-1 text-center">
                                                            <div className="text-xs mb-1 text-gray-300 leading-tight min-h-[2rem] flex items-center justify-center">{t('patterns.dashboard.metricAvgInterval')}</div>
                                                            <div className={goalTone('increase_interval', intervalGoal, avgInterval) + ' text-2xl font-bold font-mono-theme'}>{avgInterval == null ? '—' : `${fmtNum(parseFloat(avgInterval), 1)}h`}</div>
                                                        </div>

                                                    </div>
                                                    </>
                                                ),
                                                week: () => (
                                                    <>
                                                        {/* Esta semana: 7 barrinhas num só roxo apagado (sem verde/amarelo: a pedido
                                                            da Teresa). Com meta de frequência, uma linha tracejada marca o limite — a
                                                            pessoa vê se passou sem a cor julgar. Dia marcado "não registei" = "?",
                                                            não um zero; dia sem registo nenhum também é "?" (não se sabe). Hoje
                                                            ainda vai a meio: a barra fica mais clara, com contorno tracejado, e
                                                            diz "até agora" — não se lê como um dia baixo. */}
                                                        {(() => {
                                                            const unknown = metrics?.unloggedDates || new Set();
                                                            const days = Array.from({ length: 7 }, (_, i) => {
                                                                const d = subtractDays(new Date(), 6 - i);
                                                                const k = safeToISODate(d);
                                                                const isToday = i === 6;
                                                                return { k, isToday, n: rollup[k]?.count || 0, unk: unknown.has(k) || (!isToday && !knownDays.has(k)), label: isToday ? t('home.today') : d.toLocaleDateString(i18n.language, { weekday: 'short' }).replace(/\.$/, '') };
                                                            });
                                                            const tg = freqGoal ? parseFloat(freqGoal.target) : NaN;
                                                            // Manter (X ± Y): marca-se o intervalo (faixa), sem cor de juízo.
                                                            const kTg = keepFreqGoal ? parseFloat(keepFreqGoal.target) : NaN;
                                                            const kTol = keepFreqGoal ? readTolerance(keepFreqGoal.tolerance) : 0;
                                                            const kLo = Number.isFinite(kTg) ? Math.max(0, kTg - kTol) : NaN;
                                                            const kHi = Number.isFinite(kTg) ? kTg + kTol : NaN;
                                                            const top = Math.max(1, ...days.map(d => d.n), Number.isFinite(tg) ? tg : 0, Number.isFinite(kHi) ? kHi : 0);
                                                            return (
                                                                <div>
                                                                    <div className="flex justify-between text-[10px] font-mono-theme tracking-widest uppercase text-gray-500 mb-1.5">
                                                                        <span>{i18n.language === 'en' ? 'This week' : 'Esta semana'}</span>
                                                                        {Number.isFinite(tg) && <span>{i18n.language === 'en' ? 'goal' : 'meta'} ≤{tg}</span>}
                                                                        {Number.isFinite(kTg) && <span>{i18n.language === 'en' ? 'goal' : 'meta'} {kTg} ± {kTol}</span>}
                                                                    </div>
                                                                    <div className="relative grid grid-cols-7 gap-1.5 items-end h-14">
                                                                        {days.map(d => (
                                                                            <div key={d.k} className="h-full flex items-end">
                                                                                <div className="w-full rounded-t" style={{ height: d.unk ? '100%' : `${Math.max(4, (d.n / top) * 100)}%`, background: d.unk ? 'transparent' : d.isToday ? 'rgb(124 58 237 / 0.2)' : 'rgb(124 58 237 / 0.45)', border: d.unk ? '1px dashed rgb(255 255 255 / 0.2)' : d.isToday ? '1px dashed rgb(196 181 253 / 0.6)' : 'none' }} />
                                                                            </div>
                                                                        ))}
                                                                        {Number.isFinite(tg) && (
                                                                            <div className="absolute left-0 right-0 border-t border-dashed border-gray-400/60 pointer-events-none" style={{ bottom: `${(tg / top) * 100}%` }} />
                                                                        )}
                                                                        {Number.isFinite(kHi) && (
                                                                            <div className="absolute left-0 right-0 border-y border-dashed border-gray-400/50 bg-gray-400/10 pointer-events-none" style={{ bottom: `${(kLo / top) * 100}%`, height: `${Math.max(1, ((kHi - kLo) / top) * 100)}%` }} />
                                                                        )}
                                                                    </div>
                                                                    <div className="grid grid-cols-7 gap-1.5 mt-1 text-center text-[10px] text-gray-500">
                                                                        {days.map(d => (
                                                                            <span key={d.k}><b className="block font-mono-theme text-[11px] text-gray-200">{d.unk ? '?' : d.n}</b>{d.label}{d.isToday && <span className="block text-[9px] leading-tight text-gray-500">{t('patterns.week.soFar', 'até agora')}</span>}</span>
                                                                        ))}
                                                                    </div>
                                                                </div>
                                                            );
                                                        })()}
                                                    </>
                                                ),
                                                signals: () => (
                                                    <>
                                                    {/* Sinais de hoje */}
                                                    {(() => {
                                                        // As contas (aprender, testar nos dias seguintes) vêm do useMemo
                                                        // forecastModel, lá em cima. Aqui só se escolhe o que dizer, e cada
                                                        // ramo pode RECUSAR dizer alguma coisa sobre hoje.
                                                        const { check, today, todayPos } = forecastModel;
                                                        const S = 'patterns.signals.';
                                                        const withMono = (text) => String(text).split(/([−-]?\d+(?:[.,]\d+)?)/).map((part, i) =>
                                                            i % 2 === 1 ? <span key={i} className="font-mono-theme">{part}</span> : part
                                                        );
                                                        if (!today.hasInputs) {
                                                            return foldCard(t('patterns.todayForecast'), t(S + 'noInputsShort', 'sem registos nos últimos 3 dias'),
                                                                <p className="text-xs text-gray-400">{t(S + 'noInputs', 'Dados insuficientes. Regista bem-estar, ciclos de sono ou dose diária nos últimos 3 dias para ver os sinais de hoje.')}</p>);
                                                        }

                                                        // ── Os sinais de hoje, por ORDEM FIXA (a do código) ──
                                                        // Nunca pela ordem dos pesos aprendidos: pôr à frente "o que mais
                                                        // pesou" seria ordenar pela força (CLAUDE.md). Todos a cinzento, só
                                                        // o valor — o peso de cada sinal sozinho não foi testado.
                                                        const r = today.raw;
                                                        const yesNo = (v) => v ? t(S + 'yes', 'sim') : t(S + 'no', 'não');
                                                        const weekday = new Date(`${forecastTodayKey}T12:00:00`).toLocaleDateString(i18n.language === 'en' ? 'en-GB' : 'pt-PT', { weekday: 'long' });
                                                        const signalLines = [
                                                            r.sleep != null && ['😴', t(S + 'sleep', 'Sono (média de 3 dias): {{v}} h', { v: fmtNum(r.sleep, 1) })],
                                                            r.mood != null && ['🙂', t(S + 'mood', 'Humor (média de 3 dias): {{v}}/10', { v: fmtNum(r.mood, 1) })],
                                                            r.energy != null && ['🔋', t(S + 'energy', 'Energia (média de 3 dias): {{v}}/10', { v: fmtNum(r.energy, 1) })],
                                                            r.selfCare != null && ['🫶', r.scDays > 1
                                                                ? t(S + 'selfCare2', 'Autocuidado (média de ontem e anteontem): {{v}} de 4 áreas', { v: fmtNum(r.selfCare, 1) })
                                                                : t(S + 'selfCare1', 'Autocuidado (ontem): {{v}} de 4 áreas', { v: fmtNum(r.selfCare, 0) })],
                                                            r.moodTrend && ['📈', t(S + 'moodTrend', 'Humor na última semana: {{a}} → {{b}}', { a: fmtNum(r.moodTrend.a, 1), b: fmtNum(r.moodTrend.b, 1) })],
                                                            r.energyTrend && ['📈', t(S + 'energyTrend', 'Energia na última semana: {{a}} → {{b}}', { a: fmtNum(r.energyTrend.a, 1), b: fmtNum(r.energyTrend.b, 1) })],
                                                            r.mgYesterday != null && r.mgAvg != null && ['💊', t(S + 'mg', 'Dose de ontem: {{y}} mg (média dos 30 dias antes: {{avg}} mg)', { y: Math.round(r.mgYesterday), avg: Math.round(r.mgAvg) })],
                                                            r.dowAvg != null && ['📅', t(S + 'dow', '{{day}}: em média {{a}} consumos neste dia da semana (todos os dias: {{b}})', { day: weekday.charAt(0).toUpperCase() + weekday.slice(1), a: fmtNum(r.dowAvg, 1), b: fmtNum(r.overallAvg, 1) })],
                                                            r.weekAvg != null && ['📊', r.yesterdayCons != null
                                                                ? t(S + 'yesterdayWeek', 'Consumos ontem: {{y}} (média da última semana: {{w}})', { y: r.yesterdayCons, w: fmtNum(r.weekAvg, 1) })
                                                                : t(S + 'weekOnly', 'Média de consumos na última semana: {{w}}', { w: fmtNum(r.weekAvg, 1) })],
                                                            r.craving != null && ['🔥', t(S + 'craving', 'Craving registado ontem: {{v}}', { v: yesNo(r.craving) })],
                                                            r.negRatio != null && ['🌧️', t(S + 'neg', 'Emoções negativas nos últimos 3 dias: {{k}} de {{n}}', { k: r.negK, n: r.nEmotions })],
                                                            r.unstable != null && ['🌊', t(S + 'unstable', 'Emoções a mudar muito ontem: {{v}}', { v: yesNo(r.unstable) })],
                                                        ].filter(Boolean);

                                                        // ── O que a verificação deixa dizer ──
                                                        const fmtDay = (k) => new Date(`${k}T12:00:00`).toLocaleDateString(i18n.language === 'en' ? 'en-GB' : 'pt-PT', { day: 'numeric', month: 'long', year: 'numeric' });
                                                        let headline, dots = null; const notes = [];
                                                        // A lista dos sinais só vem aberta quando a app tem alguma coisa a
                                                        // dizer com eles (passaram no teste). Quando não passam, os números
                                                        // ficam fechados: mostrá-los todos ao lado de "não se distinguem do
                                                        // acaso" lia-se como se dissessem alguma coisa (pedido da Teresa).
                                                        let signalsOpen = false;
                                                        if (check.status === 'loading') {
                                                            headline = t('patterns.riskLevel.unknown');
                                                            notes.push(t('patterns.riskLevel.noteLoading'));
                                                        } else if (check.status === 'few') {
                                                            headline = t(S + 'fewHead', 'ainda há poucos dias para aprender');
                                                            notes.push(t(S + 'few', 'Há {{n}} dias que contam, são precisos {{need}} ({{train}} para a app aprender com os teus dias e {{test}} para testar o que aprendeu). Contam os dias com consumos registados, algum registo nos 3 dias antes e pelo menos 5 dos 7 dias antes conhecidos (para haver uma "semana" com que comparar).', { n: check.n, need: check.need, train: WF_MIN_TRAIN, test: WF_MIN_TEST }));
                                                        } else if (check.status === 'flat') {
                                                            headline = t('patterns.riskLevel.unknown');
                                                            notes.push(check.reason === 'noWeights'
                                                                ? t(S + 'flatNoWeights', 'Estes sinais quase não têm registos, ou foram sempre iguais — não há nada para a app aprender. Por isso não diz nada sobre hoje.')
                                                                : t(S + 'flatNoVariation', 'Nos {{n}} dias de teste, a diferença para a tua semana ou a soma dos sinais foi sempre igual — não há nada para comparar. Por isso a app não diz nada sobre hoje.', { n: check.nTest }));
                                                        } else {
                                                            // p como aparece no ecrã (3 casas): decide-se com o MESMO número.
                                                            const pShown = Number(check.p.toFixed(3));
                                                            const vals = { n: check.nTest, rho: fmtNum(check.rho, 2), p: fmtP(check) };
                                                            const linked = pShown < 0.05 && check.rho > 0;
                                                            signalsOpen = linked;
                                                            if (!linked) {
                                                                headline = t('patterns.riskLevel.chance');
                                                                notes.push(t(S + 'noteChance', 'Nos {{n}} dias de teste, a soma que a app aprendeu não acompanhou se o dia ficou acima ou abaixo da tua última semana (ρ = {{rho}}, {{p}}). Por isso a app não diz nada sobre hoje.', vals));
                                                            } else {
                                                                // Meta de consumos por dia (reduzir manda, como no resto do ecrã).
                                                                const goal = activeGoal('reduce_frequency') || activeGoal('keep_frequency');
                                                                const target = goal ? parseFloat(goalTargetForDay(goal, forecastTodayKey)) : NaN;
                                                                const keep = goal && isKeepGoal(goal.type);
                                                                const tol = keep ? goalToleranceForDay(goal, forecastTodayKey) : 0;
                                                                const linkedNote = t(S + 'noteLinked', 'Nos {{n}} dias de teste, a soma que a app aprendeu andou junto com o dia ficar acima ou abaixo da tua última semana (ρ = {{rho}}, {{p}}). Andarem juntos não quer dizer que um cause o outro.', vals);
                                                                if (!goal || !Number.isFinite(target) || todayPos == null) {
                                                                    // Sem meta: só descrição. Nada de "hoje vai ser dia de mais/menos".
                                                                    headline = t(S + 'linkedHead', 'nos teus registos, estes sinais andaram junto com o dia ficar acima ou abaixo da tua semana');
                                                                    notes.push(linkedNote);
                                                                    notes.push(t(S + 'noGoal', 'Sem uma meta tua de consumos por dia, a app fica pela descrição: não diz se hoje vai ser um dia de mais ou de menos.'));
                                                                } else {
                                                                    // Dias de teste "parecidos" = no mesmo terço que hoje.
                                                                    const band = (p) => (p < 1 / 3 ? 0 : p > 2 / 3 ? 2 : 1);
                                                                    const todayBand = band(todayPos);
                                                                    const zone = (y) => keep
                                                                        ? keepGoalZone(y, target, tol)
                                                                        : (meetsGoal(goal.type, y, target) ? 'in' : 'above');
                                                                    let k = 0, kIn = 0, kBelow = 0, sim = 0, allAbove = 0;
                                                                    check.testYAbs.forEach((y, i) => {
                                                                        const z = zone(y);
                                                                        if (z === 'above') allAbove++;
                                                                        if (band(check.testPos[i]) !== todayBand) return;
                                                                        sim++;
                                                                        if (z === 'above') k++; else if (z === 'below') kBelow++; else kIn++;
                                                                    });
                                                                    const MIN_SIMILAR = 5;
                                                                    if (sim < MIN_SIMILAR) {
                                                                        headline = t(S + 'linkedHead', 'nos teus registos, estes sinais andaram junto com o dia ficar acima ou abaixo da tua semana');
                                                                        notes.push(linkedNote);
                                                                        notes.push(t(S + 'goalFew', 'Só {{y}} dias de teste tiveram sinais parecidos com os de hoje — poucos para contar quantos ficaram acima da tua meta (são precisos {{min}}).', { y: sim, min: MIN_SIMILAR }));
                                                                    } else {
                                                                        const share = k / sim;
                                                                        const word = k === 0 ? 'never' : share <= 0.1 ? 'almostNever' : share <= 0.33 ? 'few' : share < 0.67 ? 'half' : share < 0.9 ? 'many' : k < sim ? 'almostAlways' : 'always';
                                                                        const PT = { never: 'nunca passaste', almostNever: 'quase nunca passaste', few: 'poucas vezes passaste', half: 'umas vezes passaste e outras não', many: 'muitas vezes passaste', almostAlways: 'quase sempre passaste', always: 'passaste sempre' };
                                                                        headline = t(S + 'like', 'Em dias parecidos com hoje, {{word}} dos {{v}} consumos', { word: t(S + 'word.' + word, PT[word]), v: fmtNum(keep ? target + tol : target, (keep ? target + tol : target) % 1 ? 1 : 0) });
                                                                        const same = Math.abs(share - allAbove / check.nTest) < 0.05;
                                                                        dots = { n: sim, k, text: t(S + 'dots', 'passaram da meta: {{k}} de {{y}} dias. No geral foram {{a}} de {{n}}', { k, y: sim, a: allAbove, n: check.nTest }) + (same ? t(S + 'dotsSame', ', mais ou menos o mesmo.') : '.') };
                                                                        // Abaixo do intervalo de uma meta de manter: só se conta, nunca é falha.
                                                                        if (keep) notes.push(t(S + 'goalKeepRest', 'Dos outros: {{in}} ficaram dentro e {{below}} abaixo.', { in: kIn, below: kBelow }));
                                                                        notes.push(t(S + 'similarDef', 'Dias parecidos: dias de teste em que a soma dos sinais ficou no mesmo terço (baixo, meio ou alto) que a de hoje.'));
                                                                        notes.push(linkedNote);
                                                                    }
                                                                }
                                                            }
                                                        }
                                                        // A linha honesta: com que dias aprendeu e em quais testou.
                                                        const learnedLine = (check.status === 'tested' || check.status === 'flat')
                                                            ? t(S + 'learned', 'A app aprendeu com os teus dias até {{date}} e testou nos {{n}} dias seguintes, que não tinha visto (em cada um, só sabia o que veio antes dele).', { date: fmtDay(check.trainUntil), n: check.nTest })
                                                            : null;

                                                        // Ainda sem dias que cheguem para aprender: uma linha só, que diz
                                                        // quantos faltam; o resto abre ao tocar.
                                                        if (check.status === 'few' || check.status === 'loading') {
                                                            return foldCard(t('patterns.todayForecast'),
                                                                check.status === 'few' ? t(S + 'daysLeft', 'faltam {{count}} dias para aprender', { count: Math.max(1, check.need - check.n) }) : t(S + 'loadingShort', 'a carregar'),
                                                                <div className="text-xs text-gray-400 space-y-1">
                                                                    {notes.map((nt, i) => <div key={i}>{withMono(nt)}</div>)}
                                                                    {signalLines.length > 0 && (
                                                                        <div className="mt-3 pt-2 border-t border-gray-600 space-y-1">
                                                                            <div className="font-semibold">{t(S + 'listTitleN', 'Os sinais de hoje ({{n}}), dos dias antes de hoje', { n: signalLines.length })}</div>
                                                                            {signalLines.map(([emoji, text], idx) => (
                                                                                <div key={idx} className="text-gray-300">{emoji} {withMono(text)}</div>
                                                                            ))}
                                                                        </div>
                                                                    )}
                                                                </div>);
                                                        }

                                                        // Quando a app NÃO consegue prever (testou e não passou, ou não há
                                                        // nada para aprender), o cartão fica numa linha e o resto vai para
                                                        // "ver mais" (pedido da Teresa, 02-12-2026: muito espaço para dizer
                                                        // "não sei"). O "não sei" continua lá, só mais curto.
                                                        const compact = check.status === 'flat' || (check.status === 'tested' && !signalsOpen);
                                                        const line = !compact ? headline.charAt(0).toUpperCase() + headline.slice(1)
                                                            : check.status === 'flat'
                                                                ? t(S + 'compactFlat', 'Ainda não há nada para a app aprender com estes sinais.')
                                                                : t(S + 'compactChance', 'Os teus dias anteriores não preveem se hoje fica acima ou abaixo da tua última semana (testado em {{n}} dias).', { n: check.nTest });
                                                        // Uma frase e, com meta, uma bolinha por dia parecido. As contas e a
                                                        // lista dos sinais ficam guardadas na linha de baixo.
                                                        return (
                                                            <div className={CARD}>
                                                                <p className="text-xs font-semibold uppercase tracking-wide text-gray-400 mb-1.5">{t('patterns.todayForecast')}</p>
                                                                <p className={compact ? 'text-sm leading-relaxed text-gray-200' : 'text-lg font-bold leading-snug text-white'}>{line}</p>
                                                                {dots && (
                                                                    <>
                                                                        <div className="mt-3"><DotRow n={dots.n} k={dots.k} /></div>
                                                                        <p className="text-sm text-gray-300 mt-2.5">{dots.k > 0 && <span style={{ color: ORANGE }}>● </span>}{dots.text}</p>
                                                                    </>
                                                                )}
                                                                <Fold label={t(S + 'how', 'Como é que a app chegou aqui')}>
                                                                    <div className="text-xs text-gray-400 space-y-1.5">
                                                                        {notes.map((nt, i) => <p key={i}>{withMono(nt)}</p>)}
                                                                        {learnedLine && <p>{withMono(learnedLine)}</p>}
                                                                    </div>
                                                                    {signalLines.length > 0 && (
                                                                        <div className="mt-3 pt-2 border-t border-gray-600 space-y-1">
                                                                            <div className="text-xs font-semibold text-gray-400">{t(S + 'listTitleN', 'Os sinais de hoje ({{n}}), dos dias antes de hoje', { n: signalLines.length })}</div>
                                                                            {signalLines.map(([emoji, text], idx) => (
                                                                                <div key={idx} className="text-xs text-gray-300">{emoji} {withMono(text)}</div>
                                                                            ))}
                                                                        </div>
                                                                    )}
                                                                </Fold>
                                                            </div>
                                                        );
                                                    })()}
                                                    </>
                                                ),
                                                map: () => <HeatmapChart consumptions={consumptions} wellbeingLogs={wellbeingLogs} days={90} />,
                                                // CONSUMOS E MG, DIA A DIA: dois gráficos, um por cima do outro, cada um
                                                // com a sua escala (antes era um só com dois eixos, que baralhava).
                                                // mg nunca inventado: só dailySummary.mg (à mão, ou pesagem medida), > 0.
                                                // Dias PARCIAIS («≥ X mg») e o mg de HOJE são um mínimo, não o valor do
                                                // dia: barra só a tracejado, sem cor cheia. Dias atípicos, «não registei»
                                                // ou sem registo nenhum: buraco.
                                                // Cor: com meta em vigor NESSE dia, azul até à meta e laranja acima (numa
                                                // meta de manter, abaixo do intervalo é cinzento: não é falhar). Sem meta,
                                                // violeta: só quantidade.
                                                mgDaily: () => {
                                                    const summaryD = metrics?.dailySummary || {};
                                                    const partialD = metrics?.mgPartialByDate || {};
                                                    const unloggedD = metrics?.unloggedDates || new Set();
                                                    const fmtDayShort = (d) => new Date(d + 'T12:00:00').toLocaleDateString(i18n.language, { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '');
                                                    const okNum = (v) => (v != null && Number.isFinite(v) && v > 0 ? v : null);
                                                    const mgOf = (d) => okNum(summaryD[d]?.mg), partialOf = (d) => okNum(partialD[d]?.mg);
                                                    const fmtMg = (v) => fmtNum(v, 0);
                                                    const title = <h3 className="font-semibold text-white">{t('patterns.mgDay.title', '📈 Consumos e mg, dia a dia')}</h3>;

                                                    // Período "Hoje": só o resumo (um dia não faz gráfico).
                                                    if (patternsPeriod === 'hoje') {
                                                        const d = dateRange.start ? safeToISODate(dateRange.start) : todayKeyP;
                                                        const isT = d === todayKeyP;
                                                        const mg = mgOf(d), part = mg == null ? partialOf(d) : null;
                                                        const mgTxt = mg != null
                                                            ? (isT ? t('patterns.mgDay.mgSoFar', '{{mg}} mg até agora', { mg: fmtMg(mg) }) : `${fmtMg(mg)} mg`)
                                                            : part != null
                                                                ? t('patterns.mgDay.mgPartial', '≥ {{mg}} mg (parte das doses sem medição)', { mg: fmtMg(part) })
                                                                : t('patterns.mgDay.noMg', 'sem mg medido');
                                                        return (
                                                            <div className={CARD}>
                                                                {title}
                                                                {excludedDates.has(d) ? (
                                                                    <p className="text-sm text-gray-400 mt-2">{t('patterns.mgDay.dayOut', 'Este dia está marcado como atípico ou "não registei" e fica de fora.')}</p>
                                                                ) : (
                                                                    <>
                                                                        <div className="text-xs text-gray-400 mt-2">{isT ? t('patterns.mgDay.todaySoFarHead', 'Hoje, até agora') : fmtDayShort(d)}</div>
                                                                        <div className="text-white mt-1">
                                                                            <span className="text-2xl font-bold font-mono-theme">{rollup[d]?.count || 0}</span> <span className="text-sm text-gray-300">{t('patterns.mgDay.consumptions', 'consumos')}</span>
                                                                            <span className="text-gray-500"> · </span>
                                                                            <span className="text-sm text-gray-200 font-mono-theme">{mgTxt}</span>
                                                                        </div>
                                                                        {isT && <p className="text-xs text-gray-500 mt-2">{t('patterns.mgDay.todayHalf2', 'Hoje ainda vai a meio. Os gráficos estão em Semana, Mês ou Tudo.')}</p>}
                                                                    </>
                                                                )}
                                                            </div>
                                                        );
                                                    }

                                                    // Dias do eixo: do início do período (ou do 1.º registo) até hoje.
                                                    const fromKeyM = [dateRange.start ? safeToISODate(dateRange.start) : null, firstRecordDay].filter(Boolean).sort().pop();
                                                    const toKeyM = [dateRange.end ? safeToISODate(dateRange.end) : todayKeyP, todayKeyP].sort()[0];
                                                    const axisDays = (fromKeyM && toKeyM) ? datesInRange(fromKeyM, toKeyM) : [];
                                                    if (axisDays.length === 0) return null;
                                                    const LONG = Math.min(60, axisDays.length); // no máximo os últimos 60 dias
                                                    const canLong = axisDays.length > 8;
                                                    const chartDays = axisDays.slice(-(canLong && daysMode === 'long' ? LONG : Math.min(7, axisDays.length) || 7));
                                                    const short = chartDays.length <= 8;

                                                    const mgGoal = activeGoal('reduce_quantity') || activeGoal('keep_quantity');
                                                    const consGoal = freqGoal || keepFreqGoal;
                                                    const dayColor = (goal, v, d, isToday) => {
                                                        const tg = goal ? parseFloat(goalTargetForDay(goal, d)) : NaN;
                                                        if (!Number.isFinite(tg)) return VIOLET;
                                                        if (isKeepGoal(goal.type)) {
                                                            const zone = keepGoalZone(v, tg, goalToleranceForDay(goal, d));
                                                            return zone === 'above' ? ORANGE : zone === 'in' && !isToday ? BLUE : GREY;
                                                        }
                                                        return meetsGoal(goal.type, v, tg) ? BLUE : ORANGE;
                                                    };
                                                    const lineOf = (goal) => {
                                                        const tg = goal ? parseFloat(goal.target) : NaN;
                                                        if (!Number.isFinite(tg)) return null;
                                                        if (!isKeepGoal(goal.type)) return { line: tg };
                                                        const tol = readTolerance(goal.tolerance);
                                                        return { lo: Math.max(0, tg - tol), hi: tg + tol };
                                                    };
                                                    const goalTxt = (goal, unit) => {
                                                        const l = lineOf(goal);
                                                        if (!l) return null;
                                                        const n1 = (v) => fmtNum(v, Number.isInteger(v) ? 0 : 1);
                                                        return t('patterns.mgDay.yourGoal', 'a tua meta: {{v}}', { v: (l.line != null ? n1(l.line) : `${n1(l.lo)}–${n1(l.hi)}`) + unit });
                                                    };

                                                    const rows = chartDays.map(d => {
                                                        const isToday = d === todayKeyP;
                                                        const label = isToday ? t('home.today') : short
                                                            ? new Date(d + 'T12:00:00').toLocaleDateString(i18n.language, { weekday: 'short' }).replace(/\.$/, '')
                                                            : new Date(d + 'T12:00:00').toLocaleDateString(i18n.language, { day: 'numeric', month: 'short' }).replace(/\./g, '').replace(' de ', ' ');
                                                        const out = excludedDates.has(d)
                                                            ? (unloggedD.has(d) ? 'unlogged' : 'atypical')
                                                            : (!isToday && !knownDays.has(d)) ? 'unknown' : null;
                                                        if (out) return { d, label, out, isToday };
                                                        const mg = mgOf(d), part = mg == null ? partialOf(d) : null;
                                                        return { d, label, isToday, count: rollup[d]?.count || 0, mg, part };
                                                    });
                                                    const consBars = rows.map(r => ({ key: r.d, label: r.label, v: r.out ? null : r.count, mark: '?', short: r.count, hollow: r.isToday, color: r.out ? GREY : dayColor(consGoal, r.count, r.d, r.isToday) }));
                                                    const mgBars = rows.map(r => {
                                                        const v = r.mg ?? r.part ?? null;
                                                        return { key: r.d, label: r.label, v, mark: r.out ? '?' : '–', short: v == null ? '' : `${r.part != null ? '≥' : ''}${fmtMg(v)}`, hollow: r.isToday || r.part != null, color: v == null ? GREY : dayColor(mgGoal, v, r.d, r.isToday) };
                                                    });
                                                    const anyMg = mgBars.some(b => b.v != null);
                                                    const drawn = [...consBars, ...mgBars].filter(b => b.v > 0).map(b => b.color);
                                                    const sel = rows.find(r => r.d === openDay);
                                                    const selTxt = !sel ? t('patterns.mgDay.tapDay', 'Toca num dia para ver os números.')
                                                        : `${fmtDayShort(sel.d)}: ` + (sel.out
                                                            ? (sel.out === 'unlogged' ? t('patterns.mgDay.tipUnlogged', 'marcado "não registei" — fica de fora') : sel.out === 'atypical' ? t('patterns.mgDay.tipAtypical', 'dia atípico — fica de fora') : t('patterns.mgDay.tipUnknown', 'sem registos — não se sabe'))
                                                            : [
                                                                sel.isToday ? t('patterns.mgDay.tipCountToday', '{{n}} consumos até agora', { n: sel.count }) : t('patterns.mgDay.tipCount', '{{n}} consumos', { n: sel.count }),
                                                                sel.mg != null ? (sel.isToday ? t('patterns.mgDay.mgSoFar', '{{mg}} mg até agora', { mg: fmtMg(sel.mg) }) : `${fmtMg(sel.mg)} mg`)
                                                                    : sel.part != null ? t('patterns.mgDay.tipPartial', '≥ {{mg}} mg (parcial)', { mg: fmtMg(sel.part) })
                                                                        : t('patterns.mgDay.noMg', 'sem mg medido'),
                                                            ].join(' · '));
                                                    return (
                                                        <div className={CARD}>
                                                            <div className="flex items-center justify-between gap-2 flex-wrap">
                                                                {title}
                                                                {canLong && (
                                                                    <div className="flex rounded-full bg-gray-700/60 p-0.5 text-xs font-semibold">
                                                                        {[['short', 7], ['long', LONG]].map(([id, n]) => (
                                                                            <button key={id} type="button" aria-pressed={daysMode === id} onClick={() => setDaysMode(id)} className={'px-2.5 py-1 rounded-full transition-colors ' + (daysMode === id ? 'bg-purple-600 text-white' : 'text-gray-300')}>{t('patterns.structural.nDays', '{{count}} dias', { count: n })}</button>
                                                                        ))}
                                                                    </div>
                                                                )}
                                                            </div>
                                                            <DayBars days={consBars} goal={lineOf(consGoal)} name={t('patterns.mgDay.panelCons', 'Consumos')} goalText={goalTxt(consGoal, '')} sel={openDay} onSel={setOpenDay} showLabels={!anyMg} />
                                                            {anyMg
                                                                ? <DayBars days={mgBars} goal={lineOf(mgGoal)} name="mg" goalText={goalTxt(mgGoal, ' mg')} sel={openDay} onSel={setOpenDay} />
                                                                : <p className="text-xs text-gray-500 mt-2">{t('patterns.mgDay.noMgInChart', 'Sem dias com mg medido neste período.')}</p>}
                                                            <p className="text-sm text-gray-200 mt-1 mb-2 min-h-[1.25rem]">{selTxt}</p>
                                                            <Legend items={[
                                                                drawn.includes(BLUE) && [BLUE, t('patterns.mgDay.legIn', 'dentro da meta')],
                                                                drawn.includes(ORANGE) && [ORANGE, t('patterns.mgDay.legOver', 'acima')],
                                                                drawn.includes(GREY) && [GREY, t('patterns.keep.below', 'abaixo do intervalo')],
                                                                (consBars.some(b => b.hollow && b.v > 0) || mgBars.some(b => b.hollow && b.v > 0)) && ['#c9c6bf', mgBars.some((b, i) => rows[i].part != null && !rows[i].isToday) ? t('patterns.mgDay.legHollow2', 'hoje a meio, ou mg só em parte medidos') : t('patterns.mgDay.legHollow', 'hoje ainda vai a meio'), true],
                                                            ]} />
                                                            {mgGoal && metrics?.mgByCycleMode && <p className="text-[11px] text-gray-500 mt-2">{t('patterns.mgDay.goalCycleNote', 'A tua meta de mg conta por ciclo de sono; aqui os mg estão por dia de calendário.')}</p>}
                                                        </div>
                                                    );
                                                },
                                                goals: () => {
                                                    if (!goalsAnalysis) return null;
                                                    const ICON = { reduce_frequency: '🔢', reduce_quantity: '⚖️', limit_last: '🌙', increase_interval: '⏳', sleep_hours: '😴', bedtime_before: '🛏️', first_not_before: '☀️', keep_frequency: '🎚️', keep_quantity: '⚖️' };
                                                    return (
                                                        <div className={CARD}>
                                                            <div className="flex items-start justify-between gap-2">
                                                                <h3 className="font-semibold text-white">{t('patterns.goals.title')}</h3>
                                                                {/* As metas viam-se aqui mas só se mudavam no Início. */}
                                                                {onEditGoals && (
                                                                    <button onClick={onEditGoals} className="flex-shrink-0 text-xs text-purple-300 hover:text-white underline">{t('patterns.goals.edit')}</button>
                                                                )}
                                                            </div>
                                                            <div className="divide-y divide-gray-700">
                                                                {goalsAnalysis.goalBreakdown.map(goal => {
                                                                    const keep = isKeepGoal(goal.type);
                                                                    const tol = keep ? readTolerance(goal.tolerance) : 0;
                                                                    const tgNum = parseFloat(goal.target);
                                                                    const range = keep && Number.isFinite(tgNum) ? { lo: Math.max(0, tgNum - tol), hi: tgNum + tol } : { lo: '?', hi: '?' };
                                                                    const isQty = goal.type === 'reduce_quantity' || goal.type === 'keep_quantity';
                                                                    const explainKey = goal.type === 'reduce_quantity' && metrics?.mgByCycleMode ? 'reduce_quantity_cycle' : goal.type;
                                                                    const unit = { reduce_frequency: t('patterns.goals.perDay', 'x/dia'), keep_frequency: t('patterns.goals.perDay', 'x/dia'), reduce_quantity: ' mg', keep_quantity: ' mg', increase_interval: 'h', sleep_hours: 'h', first_not_before: 'h' }[goal.type] || '';
                                                                    const until = goal.type === 'limit_last' || goal.type === 'bedtime_before';
                                                                    const targetTxt = until ? t('patterns.goals.until', 'até {{time}}', { time: goal.target }) : `${keep ? `${goal.target} ± ${tol}` : goal.target}${unit}`;
                                                                    const open = openGoalDays === goal.id;
                                                                    // «Quase» e «mais perto» (só metas que não são de manter).
                                                                    const prox = goal.proximity;
                                                                    const isClock = until;
                                                                    const showVal = (v) => isClock ? clockFromMinutes(v) : NEAR_IN_MINUTES.includes(goal.type) ? durationText(v) : `${Number.isInteger(v) ? v : fmtNum(v)}${goal.type === 'reduce_quantity' ? ' mg' : ''}`;
                                                                    const gainTxt = prox?.gain > 0 ? (NEAR_IN_MINUTES.includes(goal.type) ? durationText(prox.gain) : showVal(Math.round(prox.gain * 10) / 10)) : '';
                                                                    const shortDay = (d) => new Date(`${d}T12:00:00`).toLocaleDateString(i18n.language, { day: 'numeric', month: 'short', year: d.slice(0, 4) === getTodayKey().slice(0, 4) ? undefined : 'numeric' });
                                                                    const nearMargin = goalNearMargin(goal);
                                                                    // A régua só aparece quando há dias que cheguem dos dois
                                                                    // lados (goalProximity); senão fica a barra dos dias.
                                                                    const ruler = prox && prox.status !== 'few' && goal.totalPossible > 0;
                                                                    const tgRuler = isClock ? nightClockMinutes(goal.target) : NEAR_IN_MINUTES.includes(goal.type) ? tgNum * 60 : tgNum;
                                                                    const minSpan = isClock ? 240 : NEAR_IN_MINUTES.includes(goal.type) ? 180 : goal.type === 'reduce_quantity' ? tgNum * 0.6 : 6;
                                                                    const whenTxt = ruler ? new Date(`${prox.beforeFrom}T12:00:00`).toLocaleDateString(i18n.language, { month: 'short', ...(prox.beforeFrom.slice(0, 4) === getTodayKey().slice(0, 4) ? {} : { year: 'numeric' }) }).replace('.', '') : '';
                                                                    const zones = keep && goal.keepZones ? goal.keepZones : null;
                                                                    const rest = Math.max(0, goal.totalPossible - goal.achievementCount - (goal.nearCount || 0));
                                                                    return (
                                                                        <div key={goal.id} className="py-4 last:pb-0">
                                                                            <div className="text-[15px] font-semibold text-white">{ICON[goal.type] || '🎯'} {t('patterns.goals.short.' + goal.type, goal.type)} <span className="font-normal text-gray-300">{targetTxt}</span></div>
                                                                            {goal.successRate == null ? (
                                                                                <p className="text-sm text-gray-400 mt-0.5">{t('patterns.goals.noDays', 'ainda sem dias')}</p>
                                                                            ) : (
                                                                                <p className="text-sm text-gray-300 mt-0.5">
                                                                                    {t('patterns.goals.doneOf', { count: goal.totalPossible, k: goal.achievementCount, defaultValue: 'cumpriste {{k}} de {{count}} dias' })}
                                                                                    {goal.nearCount > 0 && <> · {t('patterns.goals.nearMore', { count: goal.nearCount, defaultValue: 'quase em mais {{count}}' })}</>}
                                                                                </p>
                                                                            )}
                                                                            {ruler && (
                                                                                <div className="mt-2.5">
                                                                                    <GoalRuler goal={tgRuler} before={prox.before} now={prox.now} minSpan={minSpan}
                                                                                        goalText={t('patterns.goals.rulerGoal', 'meta {{v}}', { v: isClock ? goal.target : showVal(tgRuler) })}
                                                                                        beforeText={`${whenTxt}: ${showVal(prox.before)}`}
                                                                                        nowText={t('patterns.goals.rulerNow', 'agora: {{v}}', { v: showVal(prox.now) })} />
                                                                                    {(prox.status === 'closer' || prox.status === 'inside') && (
                                                                                        <p className="text-sm font-semibold text-green-300 mt-1">
                                                                                            {prox.status === 'inside' ? t('patterns.goals.proxInside')
                                                                                                : goal.type === 'reduce_frequency' || goal.type === 'reduce_quantity' ? t('patterns.goals.proxLess', { v: gainTxt })
                                                                                                    : t('patterns.goals.proxCloser', { v: gainTxt })}
                                                                                        </p>
                                                                                    )}
                                                                                    <div className="flex items-center justify-between gap-2 mt-1.5 flex-wrap">
                                                                                        <span className="text-xs text-gray-400">{prox.kind === 'before' ? t('patterns.goals.rulerBefore', '4 semanas antes da meta e as 4 últimas') : t('patterns.goals.rulerFirst', 'As 4 primeiras semanas e as 4 últimas')}</span>
                                                                                        <ClearPill sig={prox.status !== 'chance'} />
                                                                                    </div>
                                                                                </div>
                                                                            )}
                                                                            {!ruler && goal.successRate != null && (
                                                                                <div className="mt-2">
                                                                                    <SegBar h={10} parts={zones
                                                                                        ? [{ n: zones.below, color: GREY }, { n: zones.in, color: BLUE }, { n: zones.above, color: ORANGE }]
                                                                                        : [{ n: goal.achievementCount, color: BLUE }, { n: goal.nearCount || 0, color: '#9ec5f4' }, { n: rest, color: REST }]} />
                                                                                    {zones && <p className="text-xs text-gray-400 mt-1.5">{t('patterns.keep.zonesLine', { in: zones.in, below: zones.below, above: zones.above })}</p>}
                                                                                    {prox?.status === 'few' && <p className="text-xs text-gray-400 mt-1.5">{t('patterns.goals.rulerFew', 'Ainda há poucos dias para comparar o princípio com agora.')}</p>}
                                                                                </div>
                                                                            )}
                                                                            <button type="button" aria-expanded={open} onClick={() => setOpenGoalDays(o => (o === goal.id ? null : goal.id))} className="mt-2 text-xs text-gray-300 flex items-center gap-1.5">
                                                                                {t('patterns.goals.seeDays', 'Ver os dias')} <span className={'text-gray-400 transition-transform ' + (open ? 'rotate-180' : '')}>▾</span>
                                                                            </button>
                                                                            {open && (
                                                                                <div className="pt-2 text-xs leading-snug text-gray-400 space-y-1.5">
                                                                                    <p className="text-gray-300">{t('patterns.goals.explain.' + explainKey, { target: goal.target, ...range })}</p>
                                                                                    {goal.successRate == null && <p>{t('patterns.goals.noData')}</p>}
                                                                                    {!keep && nearMargin > 0 && (
                                                                                        <p><span className="text-sky-300">{t('patterns.goals.nearWord')}</span>: {t('patterns.goals.nearExplain', { margin: NEAR_IN_MINUTES.includes(goal.type) ? durationText(nearMargin) : goal.type === 'reduce_quantity' ? `${nearMargin} mg` : t('patterns.goals.dayVal.freq', { count: nearMargin }) })}</p>
                                                                                    )}
                                                                                    {prox && (prox.status === 'few'
                                                                                        ? <p>{t('patterns.goals.proxFewExplain', { a: prox.nBefore, b: prox.nNow })}</p>
                                                                                        : <p>{t(prox.kind === 'before' ? 'patterns.goals.proxExplainBefore' : 'patterns.goals.proxExplainFirst', { from: shortDay(prox.beforeFrom), to: shortDay(prox.beforeTo), now: shortDay(prox.nowFrom), a: prox.nBefore, b: prox.nNow })} {goal.type === 'increase_interval' ? t('patterns.goals.proxInterval') + ' ' : ''}{t(prox.status === 'chance' ? 'patterns.goals.proxPChance' : 'patterns.goals.proxPSig', { p: t('patterns.riskLevel.pValue', { p: fmtNum(Number(prox.p.toFixed(3)), 3) }) })}</p>)}
                                                                                    {keep && goal.keepZones && goal.totalPossible > 0 && (
                                                                                        <p>{t('patterns.keep.zonesLine', { in: goal.keepZones.in, below: goal.keepZones.below, above: goal.keepZones.above })}</p>
                                                                                    )}
                                                                                    {isQty && <p>{t(metrics?.mgByCycleMode ? 'patterns.goals.qtyCycle' : 'patterns.goals.qtyDaily')}</p>}
                                                                                    {isQty && goal.mgAvg && (
                                                                                        <p className="text-gray-300">
                                                                                            {t(metrics?.mgByCycleMode ? 'patterns.goals.qtyAvgCycles' : 'patterns.goals.qtyAvgDays', { mg: goal.mgAvg.mg, n: goal.mgAvg.n })}
                                                                                            <span className="block text-gray-500">{t(metrics?.mgByCycleMode ? 'patterns.goals.qtyAvgAllExplain' : 'patterns.goals.qtyAvgDaysExplain')}</span>
                                                                                        </p>
                                                                                    )}
<p>
                                                                                        {goal.countsFrom ? t('patterns.goals.since', { date: new Date(`${goal.countsFrom}T12:00:00`).toLocaleDateString(i18n.language, { day: 'numeric', month: 'short', year: 'numeric' }) }) : ''}
                                                                                        {(goal.targetHistory || []).length > 0 && goal.currentFrom && (
                                                                                            <span className="block">{t('patterns.goals.targetSince', { target: keep ? `${goal.target} ± ${tol}` : goal.target, date: new Date(`${goal.currentFrom}T12:00:00`).toLocaleDateString(i18n.language, { day: 'numeric', month: 'short' }) })}</span>
                                                                                        )}
</p>
{goal.goalDays?.length > 0 && (
                                                                                    <ul className="mt-2 max-h-72 overflow-y-auto divide-y divide-gray-700/60 text-xs">
                                                                                        {goal.goalDays.map((dd, ddi) => {
                                                                                            const v = dd.value;
                                                                                            const val = (goal.type === 'reduce_frequency' || goal.type === 'keep_frequency') ? t('patterns.goals.dayVal.freq', { count: v })
                                                                                                : (goal.type === 'reduce_quantity' || goal.type === 'keep_quantity') ? `${v} mg`
                                                                                                : goal.type === 'limit_last' ? (v?.late ? t('patterns.goals.dayVal.lastLate', { time: v.late }) : t('patterns.goals.dayVal.last', { time: v?.last }))
                                                                                                : goal.type === 'first_not_before' ? t('patterns.goals.dayVal.first', { time: v?.time, after: v?.after })
                                                                                                : goal.type === 'increase_interval' ? t('patterns.goals.dayVal.interval', { long: v?.long, total: v?.total })
                                                                                                : goal.type === 'sleep_hours' ? `${v}h`
                                                                                                : goal.type === 'bedtime_before' ? t('patterns.goals.dayVal.bedtime', { time: v })
                                                                                                : String(v);
                                                                                            return (
                                                                                                <li key={`${dd.d}-${ddi}`} className="flex items-center justify-between py-1.5">
                                                                                                    <span className="text-gray-300 capitalize">{new Date(`${dd.d}T12:00:00`).toLocaleDateString(i18n.language, { weekday: 'short', day: 'numeric', month: 'short' })}</span>
                                                                                                    {keep ? (
                                                                                                        // Manter: dentro ✓ verde; acima ✗ laranja; ABAIXO só texto cinzento (não é falhar).
                                                                                                        <span className="text-gray-200">{val} {dd.zone === 'in'
                                                                                                            ? <span className="text-green-400">✓</span>
                                                                                                            : dd.zone === 'above'
                                                                                                                ? <span className="text-orange-400">{t('patterns.keep.aboveShort', 'acima')} ✗</span>
                                                                                                                : <span className="text-gray-500">{t('patterns.keep.belowShort', 'abaixo do intervalo')}</span>}</span>
                                                                                                    ) : (
                                                                                                        <span className="text-gray-200">{val} <span className={dd.ok ? 'text-green-400' : dd.near ? 'font-semibold text-sky-300' : 'text-gray-400'}>{dd.ok ? '✓' : dd.near ? t('patterns.goals.nearWord') : t('patterns.goals.outWord')}</span></span>
                                                                                                    )}
                                                                                                </li>
                                                                                            );
                                                                                        })}
                                                                                    </ul>
)}
                                                                                </div>
                                                                            )}
                                                                        </div>
                                                                    );
                                                                })}
                                                            </div>
                                                        </div>
                                                    );
                                                },
                                            };
                                        };

                                        // MUDOU?: este período contra o anterior
                                        const mudou = () => {
                                            // DUAS JANELAS A COMPARAR, em dias LOCAIS inteiros (datesInRange):
                                            // - recente = o período que a pessoa está a ver, com as setas ←/→
                                            //   (o mesmo dateRange das outras vistas);
                                            // - anterior = o mesmo número de dias, logo antes.
                                            // "Tudo" não tem início: compara os últimos 30 dias com os 30 antes.
                                            // Antes isto usava "agora − N×24h" sobre os dados em bruto e ignorava
                                            // as setas: via-se sempre o presente, fosse qual fosse o período.
                                            //
                                            // REGRA DO ELOGIO: sem meta da pessoa para aquela métrica, só descrição
                                            // (número, diferença, seta cinzenta). Cor e ✓ só para métricas COM meta
                                            // (frequência → reduce_frequency, mg → reduce_quantity, sono →
                                            // sleep_hours, hora de deitar → bedtime_before), na direção da meta, e
                                            // só quando a diferença se distingue do acaso (windowTest).
                                            // Antes: verde/vermelho e "melhoria" decididos pela app (menos consumo =
                                            // melhor), uma percentagem de "progresso" e frases de incentivo.
                                            const todayKey = getTodayKey();
                                            let recentFrom, recentTo;
                                            if (dateRange?.start && dateRange?.end) {
                                                recentFrom = safeToISODate(dateRange.start);
                                                recentTo = safeToISODate(dateRange.end);
                                            } else {
                                                recentTo = todayKey;
                                                recentFrom = safeToISODate(subtractDays(new Date(`${todayKey}T12:00:00`), 29));
                                            }
                                            const recentAllDays = datesInRange(recentFrom, recentTo);
                                            const periodDays = recentAllDays.length;
                                            const previousAllDays = datesInRange(
                                                safeToISODate(subtractDays(new Date(`${recentFrom}T12:00:00`), periodDays)),
                                                safeToISODate(subtractDays(new Date(`${recentFrom}T12:00:00`), 1))
                                            );
                                            // HOJE AINDA VAI A MEIO: sai das médias que SOMAM coisas ao longo do dia
                                            // (consumos/dia, mg/dia, autocuidado) — os consumos e registos que ainda
                                            // faltam puxavam a média para baixo. Fica no sono (a noite de ontem já
                                            // acabou), no humor/energia e nas emoções (amostras, não somas).
                                            const todayInRecent = recentAllDays.includes(todayKey);
                                            const recentDoneDays = recentAllDays.filter(d => d !== todayKey);
                                            // Janela recente só com hoje (período "Hoje"): nada de completo para comparar.
                                            const todayOnly = todayInRecent && recentDoneDays.length === 0;

                                            // Dias de fora, nas DUAS janelas (a anterior fica fora do período, por
                                            // isso juntam-se também os atípicos de sempre, de metrics). Como nas
                                            // outras vistas: o consumo sai nos atípicos E nos "não registei"; o
                                            // bem-estar e os ciclos (sono) só saem nos atípicos — "não registei os
                                            // consumos" não apaga o sono nem o humor desse dia.
                                            const progAtypical = new Set([...atypicalDates, ...(metrics?.atypicalDates || [])]);
                                            const progExcluded = new Set([...excludedDates, ...progAtypical, ...(metrics?.unloggedDates || [])]);

                                            // Dias que CONTAM para uma média "por dia": não estão de fora e têm algum
                                            // registo (um dia sem registo nenhum não se sabe, não é zero).
                                            const countableDays = (days) => days.filter(d => !progExcluded.has(d) && knownDays.has(d));
                                            const recentCountDays = countableDays(recentDoneDays);
                                            const previousCountDays = countableDays(previousAllDays);

                                            const recentDaySet = new Set(recentAllDays);
                                            const recentDoneSet = new Set(recentDoneDays);
                                            const previousDaySet = new Set(previousAllDays);
                                            const inWindow = (daySet, outSet) => (item) => {
                                                const k = getDateKeyFromItem(item);
                                                return !!k && daySet.has(k) && !outSet.has(k);
                                            };

                                            // Filter data for both periods
                                            const recentConsumptions = consumptions.filter(inWindow(recentDoneSet, progExcluded));
                                            const previousConsumptions = consumptions.filter(inWindow(previousDaySet, progExcluded));

                                            const recentWellbeing = wellbeingLogs.filter(inWindow(recentDaySet, progAtypical));
                                            const previousWellbeing = wellbeingLogs.filter(inWindow(previousDaySet, progAtypical));

                                            const recentCycles = cycles.filter(inWindow(recentDaySet, progAtypical));
                                            const previousCycles = cycles.filter(inWindow(previousDaySet, progAtypical));

                                            // Média de uma lista de números; sem números → null ("não se sabe"),
                                            // nunca 0. Um 0 inventado dava "Humor 0.0/10" ou "↓100%".
                                            const avgOrNull = (arr) => arr.length > 0 ? arr.reduce((sum, v) => sum + v, 0) / arr.length : null;
                                            // Valores por dia (para o teste), por ordem de data.
                                            const byDaySeries = (map) => Object.keys(map).sort().map(d => map[d]);
                                            const dailyMeans = (items, field) => {
                                                const acc = {};
                                                items.forEach(w => {
                                                    const v = parseInt(w[field]);
                                                    const d = getDateKeyFromItem(w);
                                                    if (!d || isNaN(v)) return;
                                                    (acc[d] = acc[d] || []).push(v);
                                                });
                                                const out = {};
                                                Object.entries(acc).forEach(([d, vs]) => { out[d] = vs.reduce((a, b) => a + b, 0) / vs.length; });
                                                return out;
                                            };

                                            // Percentagem e sentido da mudança (só descrição: NÃO diz se é melhor).
                                            // null quando não há comparação possível: falta um dos lados (null) ou
                                            // o anterior é 0 (não há % de mudança a partir de zero).
                                            const calculateChange = (recent, previous) => {
                                                if (recent == null || previous == null) return null;
                                                if (previous === 0 && recent === 0) return { percent: 0, direction: 'stable' };
                                                if (previous === 0) return null;
                                                const change = ((recent - previous) / previous) * 100;
                                                const direction = change > 5 ? 'up' : change < -5 ? 'down' : 'stable';
                                                return { percent: Math.abs(change), direction, rawChange: change };
                                            };

                                            const progressData = {};

                                            // 1. CONSUMO - Frequência (sem hoje)
                                            if (recentConsumptions.length > 0 || previousConsumptions.length > 0 || todayInRecent) {
                                                // Consumos ÷ dias que contam na janela (um dia sem consumos conta
                                                // como 0). Antes dividia só pelos dias COM consumo, e um dia a zero
                                                // desaparecia da média em vez de a baixar.
                                                const countOf = (list) => { const m = {}; list.forEach(c => { const k = getDateKeyFromItem(c); if (k) m[k] = (m[k] || 0) + 1; }); return m; };
                                                const rc = countOf(recentConsumptions), pc = countOf(previousConsumptions);
                                                const recentSeries = recentCountDays.map(d => rc[d] || 0);
                                                const previousSeries = previousCountDays.map(d => pc[d] || 0);
                                                const recentAvgFreq = avgOrNull(recentSeries);
                                                const previousAvgFreq = avgOrNull(previousSeries);
                                                if (recentAvgFreq != null || previousAvgFreq != null || todayOnly) {
                                                    progressData.frequency = {
                                                        recent: recentAvgFreq,
                                                        previous: previousAvgFreq,
                                                        change: calculateChange(recentAvgFreq, previousAvgFreq),
                                                        test: windowTest(previousSeries, recentSeries),
                                                        goalType: 'reduce_frequency',
                                                        noToday: true,
                                                        label: t('patterns.progress.freqLabel')
                                                    };
                                                }
                                            }

                                            // 2. CONSUMO - Dosagem (sem hoje)
                                            // mg POR DIA da fonte unificada (metrics.dailySummary, a mesma do resto
                                            // desta página): o "Registar mg" à mão manda, as pesagens medidas
                                            // preenchem os outros dias. Só dias com medição real (mg > 0) — nunca
                                            // se estimam mg para dias sem pesagem. Média por dia MEDIDO.
                                            const mgSummary = metrics?.dailySummary || {};
                                            const mgOfDays = (days) => days
                                                .filter(d => !progExcluded.has(d))
                                                .map(d => mgSummary[d]?.mg)
                                                .filter(v => v != null && v > 0);
                                            const recentMgValues = mgOfDays(recentDoneDays);
                                            const previousMgValues = mgOfDays(previousAllDays);

                                            if (recentMgValues.length > 0 || previousMgValues.length > 0) {
                                                const recentAvgDosage = avgOrNull(recentMgValues);
                                                const previousAvgDosage = avgOrNull(previousMgValues);

                                                progressData.dosage = {
                                                    recent: recentAvgDosage,
                                                    previous: previousAvgDosage,
                                                    change: calculateChange(recentAvgDosage, previousAvgDosage),
                                                    test: windowTest(previousMgValues, recentMgValues),
                                                    goalType: 'reduce_quantity',
                                                    noToday: true,
                                                    label: t('patterns.progress.dosageLabel')
                                                };
                                            }

                                            // 3. BEM-ESTAR - Sono (from cycles and wellbeingLogs)
                                            // Sono de cada dia = a noite (o ciclo mais recente desse dia, como nas
                                            // Metas) + as sestas. Regras iguais às das Correlações:
                                            //  - sono 0 = "Não dormi", uma noite real: CONTA. Até à v9.17.1 era deitada
                                            //    fora aqui, e a média ficava mais alta do que o que a pessoa dormiu;
                                            //  - sem noite registada não se sabe: uma sesta sozinha não é o sono do dia
                                            //    (vai com o ciclo do dia seguinte, se houver: napMinutesByDay).
                                            // Registos antigos guardavam o sono no bem-estar: só se não houver ciclo.
                                            const napMin = napMinutesByDay(wellbeingLogs.filter(w => !progAtypical.has(getDateKeyFromItem(w))), cycles);
                                            const sleepSeries = (cyc, wb) => {
                                                const num = (x) => { const v = parseFloat(x.sleep); return isNaN(v) || v < 0 ? null : v; };
                                                const night = {}, cycleMs = {};
                                                wb.forEach(w => {
                                                    const d = getDateKeyFromItem(w);
                                                    if (!d) return;
                                                    const v = num(w);
                                                    if (v != null) night[d] = v;
                                                });
                                                cyc.forEach(c => {
                                                    const d = getDateKeyFromItem(c), v = num(c);
                                                    if (!d || v == null) return;
                                                    const ms = new Date(c.timestamp).getTime() || 0;
                                                    if (cycleMs[d] != null && ms <= cycleMs[d]) return;
                                                    cycleMs[d] = ms; night[d] = v;
                                                });
                                                return Object.keys(night).sort().map(d => night[d] + (napMin[d] || 0) / 60);
                                            };
                                            const recentSleepValues = sleepSeries(recentCycles, recentWellbeing);
                                            const previousSleepValues = sleepSeries(previousCycles, previousWellbeing);

                                            if (recentSleepValues.length > 0 || previousSleepValues.length > 0) {
                                                const recentAvgSleep = avgOrNull(recentSleepValues);
                                                const previousAvgSleep = avgOrNull(previousSleepValues);

                                                progressData.sleep = {
                                                    recent: recentAvgSleep,
                                                    previous: previousAvgSleep,
                                                    change: calculateChange(recentAvgSleep, previousAvgSleep),
                                                    test: windowTest(previousSleepValues, recentSleepValues),
                                                    goalType: 'sleep_hours',
                                                    label: t('patterns.progress.sleepLabel')
                                                };
                                            }

                                            // 4. BEM-ESTAR - Humor (média dos registos; o teste usa a média de cada dia)
                                            const recentMoodLogs = recentWellbeing.filter(w => w.mood !== undefined && w.mood !== null && w.mood !== '' && !isNaN(parseInt(w.mood)));
                                            const previousMoodLogs = previousWellbeing.filter(w => w.mood !== undefined && w.mood !== null && w.mood !== '' && !isNaN(parseInt(w.mood)));

                                            if (recentMoodLogs.length > 0 || previousMoodLogs.length > 0) {
                                                const recentAvgMood = avgOrNull(recentMoodLogs.map(w => parseInt(w.mood)));
                                                const previousAvgMood = avgOrNull(previousMoodLogs.map(w => parseInt(w.mood)));

                                                progressData.mood = {
                                                    recent: recentAvgMood,
                                                    previous: previousAvgMood,
                                                    change: calculateChange(recentAvgMood, previousAvgMood),
                                                    test: windowTest(byDaySeries(dailyMeans(previousMoodLogs, 'mood')), byDaySeries(dailyMeans(recentMoodLogs, 'mood'))),
                                                    label: t('patterns.progress.moodLabel')
                                                };
                                            }

                                            // 5. BEM-ESTAR - Energia
                                            const recentEnergyLogs = recentWellbeing.filter(w => w.energy !== undefined && w.energy !== null && w.energy !== '' && !isNaN(parseInt(w.energy)));
                                            const previousEnergyLogs = previousWellbeing.filter(w => w.energy !== undefined && w.energy !== null && w.energy !== '' && !isNaN(parseInt(w.energy)));

                                            if (recentEnergyLogs.length > 0 || previousEnergyLogs.length > 0) {
                                                const recentAvgEnergy = avgOrNull(recentEnergyLogs.map(w => parseInt(w.energy)));
                                                const previousAvgEnergy = avgOrNull(previousEnergyLogs.map(w => parseInt(w.energy)));

                                                progressData.energy = {
                                                    recent: recentAvgEnergy,
                                                    previous: previousAvgEnergy,
                                                    change: calculateChange(recentAvgEnergy, previousAvgEnergy),
                                                    test: windowTest(byDaySeries(dailyMeans(previousEnergyLogs, 'energy')), byDaySeries(dailyMeans(recentEnergyLogs, 'energy'))),
                                                    label: t('patterns.progress.energyLabel')
                                                };
                                            }

                                            // 6. CICLOS - Consistência da hora de deitar + Média
                                            const bedtimeGoal = activeGoal('bedtime_before');
                                            if (recentCycles.length > 0 || previousCycles.length > 0) {
                                                const getBedtimeMinutes = (bedtime) => {
                                                    const [hours, minutes] = bedtime.split(':').map(Number);
                                                    // Ajustar madrugada/tarde (00:00-17:59) para 24:00-41:59
                                                    // Cobre casos de sono irregular (deitar de madrugada ou durante o dia)
                                                    if (hours >= 0 && hours < 18) {
                                                        return (hours + 24) * 60 + minutes;
                                                    }
                                                    return hours * 60 + minutes;
                                                };

                                                const minutesToTime = (mins) => {
                                                    const adjustedMins = mins >= 1440 ? mins - 1440 : mins; // Convert back from 24h+ to 0-23h
                                                    const h = Math.floor(adjustedMins / 60);
                                                    const m = Math.round(adjustedMins % 60);
                                                    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
                                                };

                                                const bedSeries = (cyc) => cyc.filter(c => c.bedtime)
                                                    .sort((a, b) => String(getDateKeyFromItem(a)).localeCompare(String(getDateKeyFromItem(b))))
                                                    .map(c => getBedtimeMinutes(c.bedtime));
                                                const recentBedtimes = bedSeries(recentCycles);
                                                const previousBedtimes = bedSeries(previousCycles);

                                                if (recentBedtimes.length > 0 || previousBedtimes.length > 0) {
                                                    const getStdDev = (arr) => {
                                                        const mean = arr.reduce((sum, v) => sum + v, 0) / arr.length;
                                                        const variance = arr.reduce((sum, v) => sum + Math.pow(v - mean, 2), 0) / arr.length;
                                                        return Math.sqrt(variance);
                                                    };

                                                    const deviations = (arr) => { const mean = arr.reduce((sum, v) => sum + v, 0) / arr.length; return arr.map(v => Math.abs(v - mean)); };
                                                    // Consistência só com pelo menos 3 horas de deitar em CADA janela:
                                                    // com 1 só, a "variação" dava 0 e lia-se "Muito consistente".
                                                    // Só descrição: não há meta de "consistência".
                                                    if (recentBedtimes.length >= 3 && previousBedtimes.length >= 3) {
                                                        const recentStdDev = getStdDev(recentBedtimes);
                                                        const previousStdDev = getStdDev(previousBedtimes);

                                                        progressData.bedtimeConsistency = {
                                                            recent: recentStdDev,
                                                            previous: previousStdDev,
                                                            nRecent: recentBedtimes.length,
                                                            nPrevious: previousBedtimes.length,
                                                            change: calculateChange(recentStdDev, previousStdDev),
                                                        // Testa-se o quanto cada noite se afasta da média da sua janela.
                                                        test: windowTest(deviations(previousBedtimes), deviations(recentBedtimes)),
                                                            label: t('patterns.progress.bedtimeConsistLabel')
                                                        };
                                                    }

                                                    // Calculate average bedtime — sem horas numa janela, null (nunca "00:00")
                                                    const recentAvgBedtime = avgOrNull(recentBedtimes);
                                                    const previousAvgBedtime = avgOrNull(previousBedtimes);

                                                    progressData.avgBedtime = {
                                                        recent: recentAvgBedtime,
                                                        previous: previousAvgBedtime,
                                                        recentTime: recentAvgBedtime == null ? null : minutesToTime(recentAvgBedtime),
                                                        previousTime: previousAvgBedtime == null ? null : minutesToTime(previousAvgBedtime),
                                                        change: calculateChange(recentAvgBedtime, previousAvgBedtime),
                                                        test: windowTest(previousBedtimes, recentBedtimes),
                                                        goalType: 'bedtime_before',
                                                        label: t('patterns.progress.avgBedtimeLabel')
                                                    };
                                                }
                                            }

                                            // 7. AUTOCUIDADO - atividades por ciclo (sem o ciclo de hoje, a meio)
                                            const recentDoneCycles = recentCycles.filter(c => getDateKeyFromItem(c) !== todayKey);
                                            const recentSelfCareActivities = recentDoneCycles.flatMap(c => c.selfCareActivities || []);
                                            const previousSelfCareActivities = previousCycles.flatMap(c => c.selfCareActivities || []);

                                            if (recentSelfCareActivities.length > 0 || previousSelfCareActivities.length > 0) {
                                                const recentAvgSelfCare = recentDoneCycles.length > 0 ? recentSelfCareActivities.length / recentDoneCycles.length : null;
                                                const previousAvgSelfCare = previousCycles.length > 0 ? previousSelfCareActivities.length / previousCycles.length : null;

                                                progressData.selfCare = {
                                                    recent: recentAvgSelfCare,
                                                    previous: previousAvgSelfCare,
                                                    change: calculateChange(recentAvgSelfCare, previousAvgSelfCare),
                                                    test: windowTest(previousCycles.map(c => (c.selfCareActivities || []).length), recentDoneCycles.map(c => (c.selfCareActivities || []).length)),
                                                    noToday: true,
                                                    label: t('patterns.progress.selfCareLabel')
                                                };
                                            }

                                            // AUTOCUIDADO - Análise por área (water, rest, social, food), sem hoje
                                            const recentDoneWellbeing = recentWellbeing.filter(w => getDateKeyFromItem(w) !== todayKey);
                                            if (recentDoneWellbeing.length > 0) {
                                                const areas = {
                                                    water: { name: t('patterns.areas.water'), emoji: '💧' },
                                                    food: { name: t('patterns.areas.food'), emoji: '🍎' },
                                                    rest: { name: t('patterns.areas.rest'), emoji: '🏃' },
                                                    social: { name: t('patterns.areas.social'), emoji: '👥' }
                                                };

                                                const recentAreaStats = {};
                                                const previousAreaStats = {};

                                                // Agrupar wellbeing por data (1 data = 1 ciclo aprox)
                                                const recentDates = new Set(recentDoneWellbeing.map(w => w.date));
                                                const previousDates = new Set(previousWellbeing.map(w => w.date));

                                                const isAreaActive = (w, area) => {
                                                    if (area === 'water') return w.water === true || (w.waterGlasses > 0);
                                                    if (area === 'rest') return w.rest === true || (w.exercise && w.exercise.trim() !== '') || !!w.exerciseType || (w.exerciseDuration > 0);
                                                    return w[area] === true;
                                                };
                                                Object.keys(areas).forEach(area => {
                                                    const recentCyclesWithArea = Array.from(recentDates).filter(date => recentDoneWellbeing.some(w => w.date === date && isAreaActive(w, area))).length;
                                                    const previousCyclesWithArea = Array.from(previousDates).filter(date => previousWellbeing.some(w => w.date === date && isAreaActive(w, area))).length;
                                                    recentAreaStats[area] = recentDates.size > 0 ? (recentCyclesWithArea / recentDates.size) * 100 : 0;
                                                    previousAreaStats[area] = previousDates.size > 0 ? (previousCyclesWithArea / previousDates.size) * 100 : null;
                                                });

                                                const recentOverall = Object.values(recentAreaStats).reduce((sum, v) => sum + v, 0) / 4;
                                                // Sem registos de bem-estar no período anterior → null (não 0%).
                                                const previousOverall = previousDates.size > 0 ? Object.values(previousAreaStats).reduce((sum, v) => sum + v, 0) / 4 : null;

                                                const recentCompleteCycles = Array.from(recentDates).filter(date => Object.keys(areas).every(area => recentDoneWellbeing.some(w => w.date === date && isAreaActive(w, area)))).length;
                                                const recentCompleteCyclesPercent = recentDates.size > 0 ? (recentCompleteCycles / recentDates.size) * 100 : 0;

                                                // Áreas em menos de metade dos dias — só descrição (antes: "começa
                                                // por…", "pequenos passos contam!", "Excelente!").
                                                const lowAreas = Object.keys(areas).filter(a => recentAreaStats[a] < 50).map(a => areas[a].name.toLowerCase());
                                                const suggestion = lowAreas.length > 0
                                                    ? t('patterns.progress.selfCareLow', 'Em menos de metade dos dias ({{n}} com registo): {{areas}}.', { n: recentDates.size, areas: lowAreas.join(', ') })
                                                    : t('patterns.progress.selfCareAllHalf', 'Todas as áreas aparecem em pelo menos metade dos dias ({{n}} com registo).', { n: recentDates.size });

                                                // Para o teste: quantas das 4 áreas em cada dia com registo.
                                                const areasPerDay = (logs) => {
                                                    const acc = {};
                                                    logs.forEach(w => { const d = getDateKeyFromItem(w); if (d) (acc[d] = acc[d] || []).push(w); });
                                                    return byDaySeries(Object.fromEntries(Object.entries(acc).map(([d, ws]) => [d, Object.keys(areas).filter(a => ws.some(w => isAreaActive(w, a))).length])));
                                                };
                                                progressData.selfCareDetailed = {
                                                    recent: recentOverall,
                                                    previous: previousOverall,
                                                    test: windowTest(areasPerDay(previousWellbeing), areasPerDay(recentDoneWellbeing)),
                                                    noToday: true,
                                                    areas: recentAreaStats,
                                                    previousAreas: previousAreaStats,
                                                    suggestion,
                                                    change: calculateChange(recentOverall, previousOverall),
                                                    label: t('patterns.progress.selfCareOverallLabel'),
                                                    completeCycles: {
                                                        recent: recentCompleteCyclesPercent,
                                                        recentCount: recentCompleteCycles,
                                                        recentTotal: recentDates.size,
                                                    }
                                                };
                                            }

                                            // 8. EMOÇÕES
                                            const recentEmotions = recentWellbeing.flatMap(w => w.emotions || []);
                                            const previousEmotions = previousWellbeing.flatMap(w => w.emotions || []);

                                            const recentNegativeCount = recentEmotions.filter(e => getEmotionCategory(e) === 'negative').length;
                                            const previousNegativeCount = previousEmotions.filter(e => getEmotionCategory(e) === 'negative').length;
                                            const recentPositiveCount = recentEmotions.filter(e => getEmotionCategory(e) === 'positive').length;
                                            const previousPositiveCount = previousEmotions.filter(e => getEmotionCategory(e) === 'positive').length;

                                            // Para o teste: a parte de cada tipo em cada dia com emoções registadas.
                                            const emotionShare = (list, cat) => {
                                                const acc = {};
                                                list.forEach(w => {
                                                    const d = getDateKeyFromItem(w);
                                                    if (!d || !(w.emotions || []).length) return;
                                                    const a = (acc[d] = acc[d] || { k: 0, n: 0 });
                                                    a.n += w.emotions.length;
                                                    a.k += w.emotions.filter(e => getEmotionCategory(e) === cat).length;
                                                });
                                                return byDaySeries(Object.fromEntries(Object.entries(acc).map(([d, a]) => [d, (a.k / a.n) * 100])));
                                            };
                                            if (recentNegativeCount > 0 || previousNegativeCount > 0) {
                                                const recentNegativePercent = recentEmotions.length > 0 ? (recentNegativeCount / recentEmotions.length) * 100 : null;
                                                const previousNegativePercent = previousEmotions.length > 0 ? (previousNegativeCount / previousEmotions.length) * 100 : null;
                                                progressData.negativeEmotions = {
                                                    recent: recentNegativePercent,
                                                    previous: previousNegativePercent,
                                                    change: calculateChange(recentNegativePercent, previousNegativePercent),
                                                    test: windowTest(emotionShare(previousWellbeing, 'negative'), emotionShare(recentWellbeing, 'negative')),
                                                    label: t('patterns.progress.negEmotionsLabel'),
                                                    recentCount: recentNegativeCount,
                                                    recentTotal: recentEmotions.length,
                                                };
                                            }

                                            if (recentPositiveCount > 0 || previousPositiveCount > 0) {
                                                const recentPositivePercent = recentEmotions.length > 0 ? (recentPositiveCount / recentEmotions.length) * 100 : null;
                                                const previousPositivePercent = previousEmotions.length > 0 ? (previousPositiveCount / previousEmotions.length) * 100 : null;
                                                progressData.positiveEmotions = {
                                                    recent: recentPositivePercent,
                                                    previous: previousPositivePercent,
                                                    change: calculateChange(recentPositivePercent, previousPositivePercent),
                                                    test: windowTest(emotionShare(previousWellbeing, 'positive'), emotionShare(recentWellbeing, 'positive')),
                                                    label: t('patterns.progress.posEmotionsLabel'),
                                                    recentCount: recentPositiveCount,
                                                    recentTotal: recentEmotions.length,
                                                };
                                            }

                                            // VEREDICTO DE META (o único sítio onde há cor/✓): a métrica tem meta
                                            // ativa, a diferença distingue-se do acaso e o teste aponta para o
                                            // mesmo lado que as médias. 'toward' = na direção da meta; 'away' = ao
                                            // contrário (amarelo, como no Início; nunca vermelho). Resto: null.
                                            const metricEntries = Object.entries(progressData);
                                            metricEntries.forEach(([, m]) => {
                                                m.goal = m.goalType ? activeGoal(m.goalType) : null;
                                                m.verdict = null;
                                                m.lean = null;
                                                // Meta de MANTER (frequência ou mg): NÃO há veredicto de
                                                // direção — subir ou descer não é "a favor" de manter. Só se
                                                // diz, a cinzento, se a média recente fica dentro ou fora do
                                                // intervalo dela.
                                                const keepType = m.goalType === 'reduce_frequency' ? 'keep_frequency' : m.goalType === 'reduce_quantity' ? 'keep_quantity' : null;
                                                m.keepGoal = keepType ? activeGoal(keepType) : null;
                                                m.keepZone = m.keepGoal && m.recent != null ? keepGoalZone(m.recent, m.keepGoal.target, m.keepGoal.tolerance) : null;
                                                if (!m.goal || !m.change || m.change.direction === 'stable') return;
                                                const up = m.recent > m.previous;
                                                const lowerIsToward = m.goalType === 'bedtime_before' || GOAL_DIRECTION[m.goalType] === 'max';
                                                const side = (lowerIsToward ? !up : up) ? 'toward' : 'away';
                                                // Sem teste a favor (poucos dias ou pode ser acaso): diz-se o
                                                // SENTIDO em relação à meta, a cinzento, com "pode ser acaso".
                                                // A cor fica só para quando a diferença se distingue do acaso.
                                                if (m.test?.status !== 'tested' || !m.test.sig || (m.test.diff > 0) !== up) { m.lean = side; return; }
                                                m.verdict = side;
                                            });
                                            const isEn = isEnP;
                                            const keepRangeTxt = (g) => {
                                                const x = parseFloat(g.target), y = readTolerance(g.tolerance);
                                                const lo = Math.max(0, x - y), hi = x + y;
                                                const dec = Number.isInteger(lo) && Number.isInteger(hi) ? 0 : 1;
                                                return `${fmtNum(lo, dec)}–${fmtNum(hi, dec)}`;
                                            };
                                            // O texto do topo: com as setas no presente, as frases de sempre; num
                                            // período passado, diz-se que dias se estão a comparar.
                                            const shortDay = (k) => new Date(`${k}T12:00:00`).toLocaleDateString(i18n.language, { day: 'numeric', month: 'short' });
                                            const spanTxt = (days) => days.length === 0 ? '' : days.length === 1 ? shortDay(days[0]) : `${shortDay(days[0])}–${shortDay(days[days.length - 1])}`;
                                            const comparisonText = patternsPeriod !== 'tudo' && patternsPeriodOffset > 0
                                                ? (isEn
                                                    ? `Comparing ${spanTxt(recentAllDays)} vs the ${periodDays === 1 ? 'day' : periodDays + ' days'} before (${spanTxt(previousAllDays)})`
                                                    : `Comparação entre ${spanTxt(recentAllDays)} e ${periodDays === 1 ? 'o dia anterior' : 'os ' + periodDays + ' dias anteriores'} (${spanTxt(previousAllDays)})`)
                                                : patternsPeriod === 'hoje' ? t('patterns.progress.comparisons.hoje')
                                                : patternsPeriod === 'semana' ? t('patterns.progress.comparisons.semana')
                                                : patternsPeriod === 'mes' ? t('patterns.progress.comparisons.mes')
                                                : t('patterns.progress.comparisons.tudo', { days: periodDays });

                                            // TABELA ÚNICA: antes | agora | mudou?
                                            // A última coluna só diz "subiu/desceu" quando a diferença se
                                            // distingue do acaso; senão diz "não se sabe" (ou "poucos dias").
                                            // Ordem FIXA, nunca pela maior mudança. Cor só com meta da pessoa
                                            // e só com veredicto (regra do elogio).
                                            const M = 'patterns.mudou.';
                                            const hourSd = (v) => `±${durationText(v)}`;
                                            // name: o nome da linha; up/down: a frase quando a diferença é clara.
                                            const spec = [
                                                { key: 'frequency', name: t(M + 'uses2', 'Consumos por dia'), fmt: v => fmtNum(v, 1), up: t(M + 'usesUp', '💊 Mais consumos por dia'), down: t(M + 'usesDown', '💊 Menos consumos por dia') },
                                                { key: 'dosage', name: t(M + 'mg2', 'mg por dia'), fmt: v => fmtNum(v, 0), up: t(M + 'mgUp', '⚖️ Mais mg por dia'), down: t(M + 'mgDown', '⚖️ Menos mg por dia') },
                                                { key: 'sleep', name: t(M + 'sleep', 'Sono'), fmt: v => `${fmtNum(v, 1)}h`, up: t(M + 'sleepUp', '😴 Dormes mais horas'), down: t(M + 'sleepDown', '😴 Dormes menos horas') },
                                                { key: 'mood', name: t(M + 'mood', 'Humor'), fmt: v => fmtNum(v, 1), up: t(M + 'moodUp', '🙂 O humor está mais alto'), down: t(M + 'moodDown', '🙂 O humor está mais baixo') },
                                                { key: 'energy', name: t(M + 'energy', 'Energia'), fmt: v => fmtNum(v, 1), up: t(M + 'energyUp', '🔋 A energia está mais alta'), down: t(M + 'energyDown', '🔋 A energia está mais baixa') },
                                                { key: 'negativeEmotions', name: t(M + 'negEmotions', 'Emoções difíceis'), fmt: v => `${fmtNum(v, 0)}%`, up: t(M + 'negUp', '🌧️ Mais emoções difíceis'), down: t(M + 'negDown', '🌧️ Menos emoções difíceis') },
                                                { key: 'positiveEmotions', name: t(M + 'posEmotions', 'Emoções boas'), fmt: v => `${fmtNum(v, 0)}%`, up: t(M + 'posUp', '🌈 Mais emoções boas'), down: t(M + 'posDown', '🌈 Menos emoções boas') },
                                                { key: 'avgBedtime', name: t(M + 'bedtime', 'Hora de deitar'), fmt: null, up: t(M + 'bedUp', '🛏️ Deitas-te mais tarde'), down: t(M + 'bedDown', '🛏️ Deitas-te mais cedo') },
                                                { key: 'bedtimeConsistency', name: t(M + 'bedtimeVar2', 'Variação da hora de deitar'), fmt: hourSd, up: t(M + 'varUp', '🌙 Deitas-te a horas mais diferentes'), down: t(M + 'varDown', '🌙 Deitas-te a horas mais parecidas') },
                                                { key: 'selfCareDetailed', name: t(M + 'selfCare', 'Autocuidado'), fmt: v => `${fmtNum(v, 0)}%`, up: t(M + 'careUp', '💚 Marcaste mais autocuidado'), down: t(M + 'careDown', '💚 Marcaste menos autocuidado') },
                                                { key: 'selfCare', name: t('patterns.progress.selfCareLabel'), fmt: v => fmtNum(v, 1), up: t(M + 'actUp', '💚 Mais atividades por ciclo'), down: t(M + 'actDown', '💚 Menos atividades por ciclo') },
                                            ];
                                            // Três grupos, sempre pela ordem do código (nunca pela maior mudança):
                                            // o que mudou de forma clara; o que não tem diferença clara; e o que ainda
                                            // não tem dias que cheguem para comparar.
                                            const shown = spec.filter(s => progressData[s.key]);
                                            const changedUp = (m) => {
                                                const wt = m.test, up = m.recent > m.previous;
                                                return wt?.status === 'tested' && wt.sig && m.recent !== m.previous && (wt.diff > 0) === up ? (up ? 'up' : 'down') : null;
                                            };
                                            const isFew = (m) => (m.noToday && todayOnly) || m.recent == null || m.previous == null || !m.test || m.test.status === 'few';
                                            const clearRows = shown.filter(s => !isFew(progressData[s.key]) && changedUp(progressData[s.key]));
                                            const sameRows = shown.filter(s => !isFew(progressData[s.key]) && !changedUp(progressData[s.key]));
                                            const fewRows = shown.filter(s => isFew(progressData[s.key]));
                                            const detailOf = (key, m) => {
                                                const line = windowTestLine(m.test);
                                                const inGoal = key === 'avgBedtime' && bedtimeGoal && m.recentTime ? bedtimeMeetsTarget(m.recentTime, bedtimeGoal.target) : null;
                                                const what = { sleep: t(M + 'whatSleep', 'Horas de sono por dia, com sestas.'), bedtimeConsistency: t(M + 'whatVar', 'Quanto as horas de deitar se afastam umas das outras, em média.'), selfCareDetailed: t(M + 'whatCare', 'De 4 áreas (água, comida, corpo, pessoas), a parte registada por dia.'), negativeEmotions: t(M + 'whatEmo', 'Parte das emoções registadas. O teste usa a parte de cada dia.'), positiveEmotions: t(M + 'whatEmo', 'Parte das emoções registadas. O teste usa a parte de cada dia.') }[key];
                                                return (
                                                    <div className="text-[11px] leading-snug text-gray-400 space-y-1 pb-1">
                                                        {what && <p>{what}</p>}
                                                        {line && <p>{line}</p>}
                                                        {m.change && m.change.direction !== 'stable' && !['avgBedtime', 'negativeEmotions', 'positiveEmotions', 'selfCareDetailed'].includes(key) && <p>{t(M + 'pct', 'Diferença: {{v}}%.', { v: `${m.recent > m.previous ? '+' : '−'}${m.change.percent.toFixed(0)}` })}</p>}
                                                        {m.keepZone && <p>{t(m.keepZone === 'in' ? 'patterns.keep.cmpIn' : 'patterns.keep.cmpOut', { range: keepRangeTxt(m.keepGoal) })}</p>}
                                                        {inGoal != null && <p className={inGoal ? 'text-green-400' : 'text-yellow-400'}>{inGoal
                                                            ? t('patterns.progress.avgBedtime.inGoal', 'A hora média fica dentro da tua meta (até às {{target}}).', { target: bedtimeGoal.target })
                                                            : t('patterns.progress.avgBedtime.outGoal', 'A hora média fica depois da tua meta (até às {{target}}).', { target: bedtimeGoal.target })}</p>}
                                                        {m.verdict === 'toward' && <p className="text-green-400">{t('patterns.progress.towardGoal', '✓ Na direção da tua meta.')}</p>}
                                                        {m.verdict === 'away' && <p className="text-yellow-400">{t('patterns.progress.awayGoal', 'No sentido contrário ao da tua meta.')}</p>}
                                                        {m.lean === 'toward' && <p>{t(M + 'leanToward', 'No sentido da tua meta, mas pode ser acaso.')}</p>}
                                                        {m.lean === 'away' && <p>{t(M + 'leanAway', 'No sentido contrário ao da tua meta, mas pode ser acaso.')}</p>}
                                                    </div>
                                                );
                                            };

                                            return {
                                                table: () => {
                                                    const val = (s, m, side) => {
                                                        const v = m[side];
                                                        return v == null ? '—' : s.key === 'avgBedtime' ? m[side + 'Time'] : s.fmt(v);
                                                    };
                                                    const line = (s) => {
                                                        const m = progressData[s.key], open = openCompareRow === s.key;
                                                        return (
                                                            <div key={s.key} className="border-t border-gray-700">
                                                                <button type="button" aria-expanded={open} onClick={() => setOpenCompareRow(o => (o === s.key ? null : s.key))} className="w-full flex items-center justify-between gap-3 py-2.5 text-left">
                                                                    <span className="text-sm text-white">{s.name}</span>
                                                                    <span className="shrink-0 text-sm font-mono-theme"><span className="text-gray-400">{val(s, m, 'previous')} →</span> <b className="text-white">{m.noToday && todayOnly ? t(M + 'halfDay', 'vai a meio') : val(s, m, 'recent')}</b></span>
                                                                </button>
                                                                {open && detailOf(s.key, m)}
                                                            </div>
                                                        );
                                                    };
                                                    const FIRST = 4;
                                                    return (
                                                        <div className={CARD}>
                                                            <h3 className="font-semibold text-white">{t(M + 'title2', 'O que mudou')}</h3>
                                                            <p className="text-xs text-gray-400 mb-3">{comparisonText}</p>
                                                            {shown.length === 0 && <p className="text-sm text-gray-400">{isEn ? 'Not enough data yet to compare' : 'Ainda não há dados suficientes para comparar'}</p>}
                                                            {clearRows.map(s => {
                                                                const m = progressData[s.key], open = openCompareRow === s.key;
                                                                return (
                                                                    <div key={s.key} className="rounded-xl bg-sky-900/40 px-3.5 py-3 mb-2.5">
                                                                        <button type="button" aria-expanded={open} onClick={() => setOpenCompareRow(o => (o === s.key ? null : s.key))} className="w-full text-left">
                                                                            <b className="text-sm text-white">{s[changedUp(m)]}</b>
                                                                            <span className="block text-sm text-gray-200 mt-0.5">{t(M + 'wasNow', 'antes {{a}}, agora {{b}}', { a: val(s, m, 'previous'), b: val(s, m, 'recent') })}</span>
                                                                        </button>
                                                                        {open && <div className="mt-1.5">{detailOf(s.key, m)}</div>}
                                                                    </div>
                                                                );
                                                            })}
                                                            {clearRows.length === 0 && sameRows.length > 0 && <p className="text-sm font-semibold text-white mb-2">{t(M + 'nothing', 'Nada mudou de forma clara.')}</p>}
                                                            {sameRows.length > 0 && (
                                                                <>
                                                                    <p className="text-xs text-gray-400 mb-1.5">{t(M + 'noClear', 'Sem diferença clara:')}</p>
                                                                    {sameRows.slice(0, FIRST).map(line)}
                                                                    {sameRows.length > FIRST && <Fold label={t(M + 'seeOthers', { count: sameRows.length - FIRST, defaultValue: 'Ver as outras {{count}} linhas' })}>{sameRows.slice(FIRST).map(line)}</Fold>}
                                                                </>
                                                            )}
                                                            {fewRows.length > 0 && <Fold label={t(M + 'fewRows', { count: fewRows.length, defaultValue: 'Com poucos dias para comparar ({{count}})' })}>{fewRows.map(line)}</Fold>}
                                                            {shown.length > 0 && (
                                                                <div className="text-xs leading-snug text-gray-400 mt-3 pt-3 border-t border-gray-700 space-y-1.5">
                                                                    {sameRows.length > 0 && <p>{t(M + 'legend2', '«Sem diferença clara»: os teus dias já variam tanto entre si que uma diferença destas aparece sem nada ter mudado.')}</p>}
                                                                    <p>{t(M + 'tapLine', 'Toca numa linha para veres quantos dias entraram na conta.')}{todayInRecent && ` ${t('patterns.progress.todayNote', 'Hoje ainda vai a meio: fica fora das médias de consumos, mg e autocuidado (conta no sono, humor, energia e emoções).')}`}</p>
                                                                </div>
                                                            )}
                                                        </div>
                                                    );
                                                },
                                                selfCare: () => {
                                                    const sc = progressData.selfCareDetailed;
                                                    if (!sc) return null;
                                                    const N = sc.completeCycles.recentTotal;
                                                    return (
                                                        <div className={CARD}>
                                                            <h3 className="font-semibold text-white">{t(M + 'selfCareTitle', '💚 Autocuidado')}</h3>
                                                            <p className="text-xs text-gray-400 mb-3">{t(M + 'selfCareIn', { count: N, defaultValue: 'Em quantos dos {{count}} dias com registo marcaste cada um' })}</p>
                                                            <div className="flex gap-2">
                                                                {[['water', '💧'], ['food', '🍎'], ['rest', '🏃'], ['social', '👥']].map(([k, emoji]) => (
                                                                    <Ring key={k} share={sc.areas[k] / 100} emoji={emoji} big={Math.round((sc.areas[k] / 100) * N)} small={t('patterns.areas.' + k)} />
                                                                ))}
                                                            </div>
                                                            <p className="text-sm text-gray-300 mt-3">{t(M + 'allFour', 'As quatro no mesmo dia: {{k}} de {{n}} dias com registo.', { k: sc.completeCycles.recentCount, n: N })}</p>
                                                            <p className="text-xs text-gray-400 mt-1.5">{t(M + 'selfCareNote', 'Conta o que marcaste. Um dia por marcar não quer dizer que não comeste.')}</p>
                                                        </div>
                                                    );
                                                },
                                            };
                                        };

                                        // QUANDO: horas, dias da semana, dias do mês
                                        const quando = () => {
                                            // Calculate byDate for temporal analyses (dia LOCAL do registo)
                                            const byDate = {};
                                            filteredConsumptions.forEach(c => { const dk = c.date || safeToISODate(c.timestamp); if (dk) byDate[dk] = (byDate[dk] || 0) + 1; });
                                            // Em quantos dias se baseiam as contas por hora / parte do dia (totais:
                                            // aqui hoje entra, com o que já foi registado).
                                            const nDaysWithUse = Object.keys(byDate).length;
                                            // Abaixo de uma semana de dias com consumo, as PERCENTAGENS por hora e
                                            // por parte do dia dizem quase só como correu um ou dois dias: mostram-
                                            // -se as contagens e a app diz que ainda é cedo para percentagens.
                                            const PCT_MIN_DAYS = 7;
                                            const showPct = nDaysWithUse >= PCT_MIN_DAYS;
                                            const basisTxt = (k) => periodHasToday
                                                ? t('patterns.temporal.basisToday', '{{k}} consumo(s) em {{n}} dia(s) com consumo (hoje entra com o que já registaste).', { k, n: nDaysWithUse })
                                                : t('patterns.temporal.basis', '{{k}} consumo(s) em {{n}} dia(s) com consumo.', { k, n: nDaysWithUse });
                                            const fewPctTxt = t('patterns.temporal.fewPct', 'Percentagens só a partir de {{min}} dias com consumo (há {{n}}).', { min: PCT_MIN_DAYS, n: nDaysWithUse });

                                            // Calculate byHour
                                            const byHour = {};
                                            filteredConsumptions.forEach(c => {
                                                const hour = new Date(c.timestamp).getHours();
                                                byHour[hour] = (byHour[hour] || 0) + 1;
                                            });

                                            // Calculate byPartOfDay
                                            const byPartOfDay = { manha: 0, tarde: 0, noite: 0, madrugada: 0 };
                                            filteredConsumptions.forEach(c => {
                                                const hour = new Date(c.timestamp).getHours();
                                                if (hour >= 6 && hour < 12) byPartOfDay.manha++;
                                                else if (hour >= 12 && hour < 18) byPartOfDay.tarde++;
                                                else if (hour >= 18 && hour < 24) byPartOfDay.noite++;
                                                else byPartOfDay.madrugada++;
                                            });

                                            // DIA DA SEMANA: MÉDIA de consumos por dia, em dias completos (sem hoje)
                                            // e conhecidos. Antes eram TOTAIS por dia da semana — um mês com 5
                                            // terças e 4 quartas fazia a terça "subir" sem nada mudar, e hoje (a
                                            // meio) puxava o seu dia para baixo. O dia com mais/menos só se diz com
                                            // pelo menos WEEKDAY_MIN_DAYS dias de CADA dia da semana (4 = um mês),
                                            // como o fator "dia da semana" dos Sinais de hoje.
                                            const WEEKDAY_MIN_DAYS = 4;
                                            const weekdayNames = t('analyses.dayNames', { returnObjects: true });
                                            const wd = Array.from({ length: 7 }, () => ({ sum: 0, n: 0, vals: [] }));
                                            periodDoneDays.forEach(d => {
                                                const dow = new Date(`${d}T12:00:00`).getDay(); // dia LOCAL
                                                wd[dow].sum += byDate[d] || 0;
                                                wd[dow].vals.push(byDate[d] || 0);
                                                wd[dow].n++;
                                            });
                                            const wdMean = wd.map(w => w.n > 0 ? w.sum / w.n : null);

                                            const hasUses = filteredConsumptions.length > 0;
                                            const longDay = (k) => new Date(2024, 0, 7 + k).toLocaleDateString(i18n.language, { weekday: 'long' }).replace(/-feira$/, '');
                                            const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
                                            return {
                                                hasUses,
                                                hours: () => {
                                                    const total = filteredConsumptions.length;
                                                    const pctOf = (n) => (showPct ? `${Math.round((n / total) * 100)}%` : `${n}x`);
                                                    const parts = (hoursMode === 'parte'
                                                        ? [['madrugada', 0], ['manha', 6], ['tarde', 12], ['noite', 18]].map(([k, h]) => ({ from: h, to: h + 6, n: byPartOfDay[k], name: t('patterns.temporal.' + k) }))
                                                        : Array.from({ length: 8 }, (_, i) => ({ from: i * 3, to: i * 3 + 3, n: [0, 1, 2].reduce((s, j) => s + (byHour[i * 3 + j] || 0), 0), name: `${i * 3}h–${i * 3 + 3}h` }))
                                                    ).map(p => ({ ...p, text: pctOf(p.n) }));
                                                    return (
                                                        <div className={CARD}>
                                                            <div className="flex items-center justify-between gap-2 flex-wrap">
                                                                <h3 className="font-semibold text-white">{t('patterns.temporal.byHour')}</h3>
                                                                <div className="flex rounded-full bg-gray-700/60 p-0.5 text-xs font-semibold">
                                                                    {[['parte', t('patterns.temporal.mode4', '4 partes')], ['3h', t('patterns.temporal.mode3h', '3 em 3h')]].map(([id, label]) => (
                                                                        <button key={id} type="button" aria-pressed={hoursMode === id} onClick={() => setHoursMode(id)} className={'px-2.5 py-1 rounded-full transition-colors ' + (hoursMode === id ? 'bg-purple-600 text-white' : 'text-gray-300')}>{label}</button>
                                                                    ))}
                                                                </div>
                                                            </div>
                                                            <p className="text-xs text-gray-400 mt-1 mb-2">{t('patterns.temporal.clockHint', 'Um relógio de 24 horas: quanto mais cheio, mais consumos')}</p>
                                                            <Clock24 key={hoursMode} parts={parts} total={total} totalLabel={t('patterns.temporal.usesWord', { count: total, defaultValue: 'consumos' })} ticks={hoursMode === 'parte' ? [0, 6, 12, 18] : [0, 3, 6, 9, 12, 15, 18, 21]} />
                                                            {(!showPct || periodHasToday) && <p className="text-xs mt-2 text-gray-500">{basisTxt(total)}{!showPct && ` ${fewPctTxt}`}</p>}
                                                        </div>
                                                    );
                                                },
                                                // Média por dia, em dias completos. Uma só cor: sem meta, a app não diz
                                                // qual é o dia bom. O mais alto e o mais baixo só se destacam quando a
                                                // diferença entre os dias se distingue do acaso. A conta é a mesma da
                                                // Reflexão Geral (synthesis.js, D): só dias da semana com 4 dias ou mais.
                                                weekday: () => {
                                                    if (patternsPeriod === 'hoje') return null; // um dia só não compara dias da semana
                                                    if (periodDoneDays.length === 0) return null;
                                                    const tested = [1, 2, 3, 4, 5, 6, 0].filter(d => wd[d].n >= WEEKDAY_MIN_DAYS);
                                                    const canTest = patternsPeriod !== 'semana' && tested.length >= 2 && filteredConsumptions.length >= 7;
                                                    const test = canTest ? rangePermutation(tested.map(d => wd[d].vals)) : null;
                                                    const sig = !!test && Number(test.p.toFixed(3)) < 0.05;
                                                    const hi = canTest ? tested.reduce((a, b) => (wdMean[b] > wdMean[a] ? b : a)) : null;
                                                    const lo = canTest ? tested.reduce((a, b) => (wdMean[b] < wdMean[a] ? b : a)) : null;
                                                    const order = [1, 2, 3, 4, 5, 6, 0];
                                                    return (
                                                        <div className={CARD}>
                                                            <h3 className="font-semibold text-white">{t('patterns.temporal.byWeekday')}</h3>
                                                            <p className="text-xs mb-1 text-gray-400">{t('patterns.temporal.weekdayDesc2', { count: periodDoneDays.length, defaultValue: 'Consumos por dia, em média ({{count}} dias completos)' })}</p>
                                                            <WeekColumns hi={sig ? [order.indexOf(hi), order.indexOf(lo)] : []}
                                                                cols={order.map(d => ({ label: weekdayNames[d], v: wdMean[d], text: wdMean[d] == null ? '—' : fmtNum(wdMean[d], 1) }))} />
                                                            {!test
                                                                ? <p className="text-xs mt-3 text-gray-400">{t('patterns.temporal.weekdayFew2', 'Para comparar os dias da semana são precisos pelo menos {{min}} dias completos de cada um.', { min: WEEKDAY_MIN_DAYS })}</p>
                                                                : <Conclusion sig={sig} text={sig
                                                                    ? t('patterns.temporal.weekdaySig', '{{hi}} é o dia com mais, {{lo}} o dia com menos', { hi: cap(longDay(hi)), lo: longDay(lo) })
                                                                    : t('patterns.temporal.weekdayChance', 'Nenhum dia da semana se destaca')} />}
                                                        </div>
                                                    );
                                                },
                                                // 📆 DIAS DO MÊS. Só em "Tudo": semana e mês nunca chegam aos dias precisos.
                                                monthly: () => {
                                                    if (patternsPeriod !== 'tudo') return null;
                                                    // Dias completos e conhecidos (um dia conhecido sem consumos é 0).
                                                    // 56 dias ≈ 2 meses, para cada dia do mês aparecer umas 2 vezes.
                                                    const MONTHLY_MIN_DAYS = 56;
                                                    const days = periodDoneDays;
                                                    if (days.length < MONTHLY_MIN_DAYS) {
                                                        return foldCard(t('patterns.structural.monthlyCycle'), t('patterns.structural.daysLeft', 'faltam {{count}} dias', { count: MONTHLY_MIN_DAYS - days.length }),
                                                            <p className="text-sm text-gray-400">{t('patterns.structural.monthlyFew', 'Ainda há poucos dias para isto — há {{n}} dias completos; são precisos {{min}} (cerca de 2 meses).', { n: days.length, min: MONTHLY_MIN_DAYS })}</p>);
                                                    }
                                                    const byDom = {};
                                                    days.forEach(d => { const k = new Date(`${d}T12:00:00`).getDate(); (byDom[k] = byDom[k] || []).push(byDate[d] || 0); });
                                                    const cells = {};
                                                    Object.entries(byDom).forEach(([k, v]) => {
                                                        const m = v.reduce((s, c) => s + c, 0) / v.length;
                                                        cells[k] = { v: m, n: v.length, text: t('patterns.structural.domCell', { count: v.length, day: k, avg: fmtNum(m, 1), defaultValue: 'Dia {{day}}: {{avg}} consumos em média, em {{count}} meses' }) };
                                                    });
                                                    // Há sempre um dia mais alto e um mais baixo, mesmo sem padrão nenhum
                                                    // (31 grupos pequenos): rangePermutation compara a distância entre eles
                                                    // com a que sai a baralhar os dias.
                                                    const domKeys = Object.keys(byDom).filter(k => byDom[k].length >= 2);
                                                    const domTest = domKeys.length >= 10 ? rangePermutation(domKeys.map(k => byDom[k])) : null;
                                                    const domSig = !!domTest && Number(domTest.p.toFixed(3)) < 0.05;
                                                    const top = domSig ? domKeys.reduce((a, b) => (cells[b].v > cells[a].v ? b : a)) : null;
                                                    const low = domSig ? domKeys.reduce((a, b) => (cells[b].v < cells[a].v ? b : a)) : null;
                                                    return (
                                                        <div className={CARD}>
                                                            <h3 className="font-semibold text-white">{t('patterns.structural.monthlyCycle')}</h3>
                                                            <p className="text-xs mb-3 text-gray-400">{t('patterns.structural.monthlyDesc2', 'Mais escuro = menos, mais vivo = mais')}</p>
                                                            <MonthGrid cells={cells} hint={t('patterns.structural.tapDay', 'Toca num dia para ver o número.')} />
                                                            {domTest
                                                                ? <Conclusion sig={domSig} text={domSig
                                                                    ? t('patterns.structural.domHiLo', 'O dia {{a}} é o que tem mais, o dia {{b}} o que tem menos', { a: top, b: low })
                                                                    : t('patterns.structural.domNone', 'Nenhum dia do mês se destaca')} />
                                                                : <p className="text-xs text-gray-400">{t('patterns.structural.domFew', 'Ainda não dá para dizer se os dias do mês diferem mais do que o acaso.')}</p>}
                                                        </div>
                                                    );
                                                },
                                            };
                                        };

                                        // INTERVALOS E MG
                                        const quanto = () => {


                                            // Calcular intervalos entre consumos
                                            const sorted = [...filteredConsumptions].sort((a,b) => (a.timestamp || '').localeCompare(b.timestamp || ''));
                                            const intervals = [];
                                            for (let i = 1; i < sorted.length; i++) {
                                                const t1 = new Date(sorted[i].timestamp).getTime(), t0 = new Date(sorted[i-1].timestamp).getTime();
                                                if (gapCrossesDays(t0, t1, excludedDates)) continue; // passa por dia sem registo → não se sabe
                                                if (getDateKeyFromItem(sorted[i]) !== getDateKeyFromItem(sorted[i-1])) continue; // só dentro do mesmo dia (como a meta)
                                                intervals.push({ hours: (t1 - t0) / 3600000, date: sorted[i].date });
                                            }

                                            // mg por dia SEM HOJE: o mg de hoje (à mão ou da balança) pode ser só o que
                                            // já se usou até agora, e puxava as médias, os mínimos e as tendências
                                            // para baixo. Os outros dias ficam todos (só dias com medição real).
                                            const doneMgDays = periodMgDays.filter(r => r.date !== todayKeyP);
                                            const mgTodayLeftOut = doneMgDays.length !== periodMgDays.length;
                                            const mgTodayNote = mgTodayLeftOut ? t('patterns.structural.mgNoToday', 'Hoje fica de fora: ainda vai a meio.') : null;

                                            return {
                                                weekly: () => (
                                                    <>
                                                    {/* 📊 DOSAGEM SEMANAL */}
                                                    {(() => {
                                                        if (doneMgDays.length < 7) return null;
                                                        // Semana ISO de um dia 'YYYY-MM-DD', lido ao MEIO-DIA local (new Date('YYYY-MM-DD')
                                                        // é meia-noite UTC: em fusos atrás de UTC caía no dia anterior).
                                                        const getISOWeek = (dateKey) => {
                                                            const d = new Date(`${dateKey}T12:00:00`);
                                                            d.setHours(0, 0, 0, 0);
                                                            d.setDate(d.getDate() + 4 - (d.getDay() || 7));
                                                            const yearStart = new Date(d.getFullYear(), 0, 1);
                                                            const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
                                                            return `${d.getFullYear()}-W${String(weekNo).padStart(2, '0')}`;
                                                        };
                                                        const weeklyData = {};
                                                        doneMgDays.forEach(log => {
                                                            const mg = parseFloat(log.mg);
                                                            if (!mg || mg <= 0) return;
                                                            const logDate = log.date || safeToISODate(log.timestamp);
                                                            const week = getISOWeek(logDate);
                                                            if (!weeklyData[week]) weeklyData[week] = { week, totalMg: 0, days: 0, vals: [] };
                                                            weeklyData[week].totalMg += mg;
                                                            weeklyData[week].days++;
                                                            weeklyData[week].vals.push({ date: logDate, mg });
                                                        });
                                                        // Por semana: mg POR DIA MEDIDO (total ÷ dias com medição). Antes somava a
                                                        // semana, e uma semana com 2 dias medidos parecia "menos" do que uma com 7.
                                                        Object.values(weeklyData).forEach(w => { w.avgMg = w.totalMg / w.days; });
                                                        const sortedWeeks = Object.values(weeklyData).sort((a, b) => a.week.localeCompare(b.week));
                                                        if (sortedWeeks.length < 2) return null;
                                                    // Só descrição, semana a semana. As duas tendências que aqui havia (4
                                                    // semanas e 1.ª contra última) saíram: repetiam o "Está a mudar?" do
                                                    // cartão de cima, cada uma com outras contas.
                                                    const currentWeek = getISOWeek(getTodayKey());
                                                    // mg por dia medido de um conjunto de semanas (cada dia medido pesa igual).
                                                    const perMeasuredDay = (weeks) => {
                                                        const days = weeks.reduce((s, w) => s + w.days, 0);
                                                        return days > 0 ? weeks.reduce((s, w) => s + w.totalMg, 0) / days : null;
                                                    };
                                                        const weekPrefix = i18n.language === 'pt' ? 'S' : 'W';
                                                        const chartData = sortedWeeks.slice(-12).map(w => ({ week: w.week.replace(/^\d{4}-W/, weekPrefix), dosagem: Math.round(w.avgMg), days: w.days, current: w.week === currentWeek }));
                                                        const avgWeekly = perMeasuredDay(sortedWeeks).toFixed(0);
                                                        return foldCard(t('patterns.structural.weeklyDosage'), t('patterns.structural.nWeeks', '{{count}} semanas', { count: sortedWeeks.length }),
                                                        <>
                                                            <p className="text-xs text-gray-400 mb-3">{t('patterns.structural.weeklyAvgLine', 'Média de {{mg}} mg por dia medido.', { mg: avgWeekly })}</p>
                                                            <div style={{ width: '100%', height: 200 }}>
                                                                    <ResponsiveContainer>
                                                                        <BarChart data={chartData} margin={{ top: 5, right: 5, bottom: 5, left: -5 }}>
                                                                            <CartesianGrid strokeDasharray="3 3" stroke={'#374151'} />
                                                                            <XAxis dataKey="week" tick={{ fontSize: 11, fill: '#9ca3af' }} />
                                                                            <YAxis tick={{ fontSize: 11, fill: '#9ca3af' }} width={40} />
                                                                            <Tooltip contentStyle={{ backgroundColor: '#1f2937', border: `1px solid ${'#374151'}`, borderRadius: '6px', fontSize: '12px' }} formatter={(value, name, props) => [`${value}mg/${i18n.language === 'en' ? 'day' : 'dia'} (${props.payload.days} ${props.payload.days === 1 ? t('coach.day_singular') : t('coach.day_plural')} ${i18n.language === 'en' ? 'measured' : (props.payload.days === 1 ? 'medido' : 'medidos')}${props.payload.current ? (i18n.language === 'en' ? ' · week in progress' : ' · semana em curso') : ''})`, i18n.language === 'en' ? 'Average per measured day' : 'Média por dia medido']} />
                                                                            <Bar dataKey="dosagem" isAnimationActive={false} fill={'#a78bfa'} radius={[4, 4, 0, 0]} />
                                                                        </BarChart>
                                                                    </ResponsiveContainer>
                                                                </div>
                                                                <p className={'text-xs italic mt-2 text-center ' + ('text-gray-400')}>{t('patterns.structural.lastNWeeks', { n: Math.min(12, sortedWeeks.length) })}{mgTodayNote && ` · ${mgTodayNote}`}</p>
                                                        </>);
                                                })()}
                                                    </>
                                                ),
                                                intervals: () => (
                                                    <>
                                                    {/* Análise de Intervalos */}
                                                    <div className={CARD}>
                                                        <h3 className={'font-semibold mb-4 ' + ('text-white')}>{t('patterns.structural.intervals')}</h3>
                                                        {intervals.length === 0 ? (
                                                            <div className={'text-center py-4 text-sm ' + ('text-gray-400')}>
                                                                {i18n.language === 'en' ? 'No intervals (requires ≥2 uses)' : 'Sem intervalos (necessário ≥2 consumos)'}
                                                            </div>
                                                        ) : (() => {
                                                            // Limite: a meta de intervalo da pessoa, se tiver; senão 2h, só como
                                                            // divisória descritiva (sem verde/laranja nem ✅/⚠️ — regra do elogio).
                                                            const ivTarget = intervalGoal ? parseFloat(intervalGoal.target) : NaN;
                                                            const hasIvGoal = Number.isFinite(ivTarget);
                                                            const ivThr = hasIvGoal ? ivTarget : 2;
                                                        const longIntervals = intervals.filter(i => i.hours >= ivThr);
                                                        const avgInterval = intervals.reduce((sum, i) => sum + i.hours, 0) / intervals.length;
                                                        const maxInterval = Math.max(...intervals.map(i => i.hours));
                                                        const cells = [
                                                            [t('patterns.structural.average'), `${fmtNum(avgInterval, 1)}h`],
                                                            [t('patterns.structural.maximum'), `${fmtNum(maxInterval, 1)}h`],
                                                            [hasIvGoal ? t('patterns.structural.reachGoal', 'Meta {{h}}h', { h: ivThr }) : t('patterns.structural.twoHours', '2h ou mais'), `${((longIntervals.length / intervals.length) * 100).toFixed(0)}%`],
                                                        ];
                                                        return (
                                                            <>
                                                                <div className="grid grid-cols-3 divide-x divide-gray-700 border-y border-gray-700 py-3">
                                                                    {cells.map(([label, v]) => (
                                                                        <div key={label} className="px-2 text-center">
                                                                            <div className="text-xs text-gray-400 mb-1">{label}</div>
                                                                            <div className="text-2xl font-bold font-mono-theme text-white">{v}</div>
                                                                        </div>
                                                                    ))}
                                                                </div>
                                                                <p className="text-xs mt-3 text-gray-500">{hasIvGoal
                                                                    ? t('patterns.structural.ivBasisGoal', '{{k}} de {{n}} intervalos chegam à tua meta. Só contam os do mesmo dia.', { k: longIntervals.length, n: intervals.length })
                                                                    : t('patterns.structural.ivBasis', '{{k}} de {{n}} intervalos têm 2h ou mais. Só contam os do mesmo dia.', { k: longIntervals.length, n: intervals.length })}</p>
                                                            </>
                                                        );
                                                    })()}
                                                </div>
                                                    </>
                                                ),
                                                dosage: () => {
                                                    if (patternsPeriod === 'hoje') return null; // o cartão do dia já diz o mg
                                                    // mg por dia da fonte unificada ("Registar mg" à mão ou pesagens do
                                                    // saco); não cycles.mg, que pode ser o total de vários dias.
                                                    const dosages = doneMgDays.map(r => r.mg); // sem hoje (a meio)
                                                    const title = <h3 className="font-semibold text-white">{t('patterns.structural.dosageAnalysis')}</h3>;
                                                    if (dosages.length === 0) {
                                                        return (
                                                            <div className={CARD}>
                                                                {title}
                                                                <p className="text-sm text-gray-400 mt-1">{mgTodayLeftOut
                                                                    ? t('patterns.structural.mgOnlyToday', 'Só há mg de hoje, que ainda vai a meio — as contas começam amanhã.')
                                                                    : t('patterns.structural.noDosageData')}</p>
                                                            </div>
                                                        );
                                                    }
                                                    const avgDosage = dosages.reduce((sum, d) => sum + d, 0) / dosages.length;
                                                    // Com meta de mg: quantos dias abaixo, à volta e acima dela (reduzir:
                                                    // 75%–125% da meta; manter: o intervalo dela). Sem meta não há
                                                    // faixas: cortar pelos próprios dias dava sempre um terço em cada
                                                    // uma. Diz-se entre que valores ficou metade dos dias.
                                                    const mgGoal = activeGoal('reduce_quantity') || activeGoal('keep_quantity');
                                                    const tg = mgGoal ? parseFloat(mgGoal.target) : NaN;
                                                    const tol = mgGoal && isKeepGoal(mgGoal.type) ? readTolerance(mgGoal.tolerance) : tg * 0.25;
                                                    const lo = Math.max(0, tg - tol), hi = tg + tol;
                                                    const keepQ = !!mgGoal && isKeepGoal(mgGoal.type);
                                                    const isHigh = (d) => (keepQ ? d > hi : d >= hi);
                                                    const ranges = Number.isFinite(tg) ? [
                                                        [t('patterns.structural.lessThan', 'menos de {{a}}', { a: Math.round(lo) }), dosages.filter(d => d < lo).length, '#9ec5f4'],
                                                        [t('patterns.structural.between', '{{a}} a {{b}}', { a: Math.round(lo), b: Math.round(hi) }), dosages.filter(d => d >= lo && !isHigh(d)).length, BLUE],
                                                        [keepQ ? t('patterns.structural.moreThan', 'mais de {{a}}', { a: Math.round(hi) }) : t('patterns.structural.orMore', '{{a}} ou mais', { a: Math.round(hi) }), dosages.filter(isHigh).length, '#1c5cab'],
                                                    ] : null;
                                                    const byMg = [...dosages].sort((x, y) => x - y);
                                                    const HALF_MIN = 8; // com menos dias, «metade» é um ou dois
                                                    const half = !ranges && byMg.length >= HALF_MIN ? [byMg[Math.floor(byMg.length * 0.25)], byMg[Math.min(byMg.length - 1, Math.floor(byMg.length * 0.75))]] : null;

                                                    // mg por consumo: total de mg ÷ total de consumos nesses dias (os
                                                    // dias com mais consumos pesam mais). Sobe ou desce? trendPermutation;
                                                    // só se afirma se se distinguir do acaso.
                                                    const roll = metrics?.consumptionDailyRollup || {};
                                                    const MIN_PER_CONS = 3;
                                                    const perCons = doneMgDays.map(r => ({ d: r.date, mg: r.mg, c: roll[r.date]?.count || 0 })).filter(r => r.c > 0).sort((x, y) => x.d.localeCompare(y.d));
                                                    let perConsMain, perConsDetail = null;
                                                    if (perCons.length < MIN_PER_CONS) {
                                                        perConsMain = t('patterns.mgDay.perConsFew', 'Ainda há poucos dias com mg medido — há {{n}} dias completos com mg e consumos; são precisos {{min}}.', { n: perCons.length, min: MIN_PER_CONS });
                                                    } else {
                                                        const mgSum = perCons.reduce((s, r) => s + r.mg, 0), cSum = perCons.reduce((s, r) => s + r.c, 0);
                                                        perConsMain = t('patterns.mgDay.perConsAvg', '~{{avg}} mg por consumo, em {{n}} dias medidos ({{mg}} mg em {{c}} consumos).', { mg: fmtNum(mgSum, 0), c: cSum, n: perCons.length, avg: fmtNum(mgSum / cSum, 0) });
                                                        if (perCons.length < TREND_MIN_DAYS) perConsDetail = t('patterns.mgDay.perConsTrendFew', 'Se está a subir ou a descer: ainda há poucos dias — há {{n}}, são precisos {{min}}.', { n: perCons.length, min: TREND_MIN_DAYS });
                                                        else {
                                                            const t0 = new Date(perCons[0].d + 'T12:00:00').getTime();
                                                            const test = trendPermutation(perCons.map(r => Math.round((new Date(r.d + 'T12:00:00').getTime() - t0) / 86400000)), perCons.map(r => r.mg / r.c));
                                                            if (test.rho == null) perConsDetail = t('patterns.mgDay.perConsTrendFlat', 'Igual em todos os dias medidos — não há subida nem descida.');
                                                            else {
                                                                const sig = Number(test.p.toFixed(3)) < 0.05;
                                                                perConsDetail = !sig ? t('patterns.mgDay.perConsChance2', 'Sem subida nem descida clara ao longo do período ({{p}}).', { p: fmtP(test) })
                                                                    : test.rho > 0 ? t('patterns.mgDay.perConsUp2', 'Ao longo do período, o mg por consumo anda a subir ({{p}}).', { p: fmtP(test) })
                                                                        : t('patterns.mgDay.perConsDown2', 'Ao longo do período, o mg por consumo anda a descer ({{p}}).', { p: fmtP(test) });
                                                            }
                                                        }
                                                    }
                                                    return (
                                                        <div className={CARD}>
                                                            {title}
                                                            <p className="mt-1">
                                                                <span className="text-3xl font-bold font-mono-theme text-white">{fmtNum(avgDosage, 0)}</span>{' '}
                                                                <span className="text-sm text-gray-400">{t('patterns.structural.mgAvgIn', { count: dosages.length, defaultValue: 'mg em média, em {{count}} dias medidos' })}</span>
                                                            </p>
                                                            {ranges && (
                                                                <div className="mt-3">
                                                                    <SegBar h={20} parts={ranges.map(([, n, color]) => ({ n, color }))} />
                                                                    <div className="grid grid-cols-3 gap-2 mt-2 text-[13px]">
                                                                        {ranges.map(([label, n, color], i) => (
                                                                            <div key={label} className={i === 1 ? 'text-center' : i === 2 ? 'text-right' : ''}>
                                                                                <span className="inline-flex items-center gap-1.5 text-gray-100"><i className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: color }} /><b className="font-mono-theme">{n}</b> {t('patterns.structural.daysWord', { count: n, defaultValue: 'dias' })}</span>
                                                                                <span className="block text-xs text-gray-400">{label} mg</span>
                                                                            </div>
                                                                        ))}
                                                                    </div>
                                                                </div>
                                                            )}
                                                            {half && <p className="text-sm text-gray-300 mt-2">{t('patterns.structural.halfDays', 'Metade dos dias ficou entre {{a}} e {{b}} mg.', { a: fmtNum(half[0], 0), b: fmtNum(half[1], 0) })}</p>}
                                                            <Fold label={t('patterns.structural.moreNumbers', 'Mais números')}>
                                                                <div className="text-sm text-gray-300 space-y-2">
                                                                    <p>{t('patterns.structural.minMax', 'O dia mais baixo teve {{a}} mg, o mais alto {{b}} mg.', { a: fmtNum(byMg[0], 0), b: fmtNum(byMg[byMg.length - 1], 0) })}</p>
                                                                    <p>{perConsMain}{perConsDetail && <span className="block text-xs text-gray-400 mt-0.5">{perConsDetail}</span>}</p>
                                                                    {mgTodayNote && <p className="text-xs text-gray-500">{mgTodayNote}</p>}
                                                                </div>
                                                            </Fold>
                                                        </div>
                                                    );
                                                },
                                            };
                                        };

                                        // ===== O QUE CADA SEPARADOR MOSTRA =====
                                        if (knownDays.size === 0) return <div className={CARD + ' text-gray-400 text-center'}>{t('patterns.noData')}</div>;
                                        const noneInPeriod = <div className={CARD + ' text-gray-400 text-center text-sm'}>{t('patterns.noDataPeriod', 'Sem registos neste período.')}</div>;
                                        if (patternView === 'quando') {
                                            const q = quando();
                                            return (
                                                <div className="space-y-4">
                                                    {atypicalBanner}
                                                    {q.hasUses ? <>{q.hours()}{q.weekday()}{quanto().intervals()}{q.monthly()}</> : noneInPeriod}
                                                </div>
                                            );
                                        }
                                        if (patternView === 'quanto') {
                                            const q = quanto();
                                            return (
                                                <div className="space-y-4">
                                                    {atypicalBanner}
                                                    {painel().mgDaily()}
                                                    {q.dosage()}
                                                    {q.weekly()}
                                                </div>
                                            );
                                        }
                                        if (patternView === 'mudou') {
                                            const m = mudou();
                                            return (
                                                <div className="space-y-4">
                                                    {atypicalBanner}
                                                    {m.table()}
                                                    {m.selfCare()}
                                                </div>
                                            );
                                        }
                                        const p = painel();
                                        return (
                                            <div className="space-y-4">
                                                {atypicalBanner}
                                                {filteredConsumptions.length === 0 && filteredWellbeingLogs.length === 0 ? noneInPeriod : p.stats()}
                                                {p.week()}
                                                {p.goals()}
                                                {p.map()}
                                                {p.signals()}
                                            </div>
                                        );
                                    })()}
                                </div>
    );
}
