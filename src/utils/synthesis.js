// ===== REFLEXÃO GERAL: O TEXTO ÚNICO (escrito por regras, sem IA) =====
// Pedido da Teresa: "um texto corrido que explique tudo o que está nas outras
// coisas — as conclusões gerais que conseguimos tirar de tudo, tendo em conta
// as correlações e as coisas que se distinguem ou não do acaso em todas as
// áreas". Tudo é contado no telemóvel; nada sai daqui.
//
// Regras (CLAUDE.md):
// - MESMOS métodos e mínimos das outras abas (utils/stats.js): as 28 perguntas
//   das Correlações vêm de utils/correlationQuestions.js (as mesmas, com os
//   mesmos pares e o mesmo teste); as outras comparações replicam o Estado, o
//   Impacto, a Intenção e a Reflexão Geral (ver cada bloco abaixo).
// - Só se AFIRMA o que passou (p < 0,05); o resto vai para "não se distingue
//   do acaso" ou "ainda não dá para saber" — a app tem de poder dizer "não sei".
// - ORDEM FIXA (a desta lista de áreas e, dentro de cada uma, a do código ou
//   alfabética). NUNCA pela força da relação nem pelo p.
// - Sem causa ("nos dias em que…, houve…"), sem juízo: só com meta se diz
//   "no sentido da tua meta".
// - Hoje (ainda a meio) não entra em médias de consumos nem de mg.
//
// computeSynthesis() faz as contas (pesado: corre uma vez, num
// useCrossMountMemo); buildSynthesisParagraphs() só escreve (barato).

import { PERGUNTAS, MIN_CORRELATION_N, buildCorrelationData, testCorrelation, temValor } from './correlationQuestions';
import { diffPermutation, blockPermutation, BLOCK_MIN_SIDE, BLOCK_MIN_TOTAL, rangePermutation, MIN_PER_WINDOW, compareLabelsByDay } from './stats';
import { safeToISODate, napMinutesByDay, strayFirstDay, getTodayKey, datesInRange, keepGoalZone, readTolerance, isDayMarkLog } from './helpers';
import { getDateRangeForPeriod, filterByDateRange } from '../services/analyticsService';
import { getEmotionCategory, emotionLabel } from '../constants/emotions';
import { HOW_KEYS, HOW_GROUPS, OUTCOME_KEYS, hasIntentionData, howLabel } from '../components/Intention';
import { ROUTE_KEYS, ROUTE_PT } from './substances';
import { costOfDays, fmtMoney } from './price';

const P_LIMIAR = 0.05;
// Cada aba decide "passou" com o número que MOSTRA. As Correlações e o Impacto
// comparam o p tal como sai; o Estado, a Intenção e a Reflexão Geral comparam
// o p arredondado a 3 casas (o que aparece no ecrã). Para o texto nunca
// contradizer a aba, usa-se a regra de cada uma.
const passaCru = (p) => p != null && p < P_LIMIAR;
const passaMostrado = (p) => p != null && Number(p.toFixed(3)) < P_LIMIAR;

const media = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const diaDe = (x) => x.date || safeToISODate(x.timestamp);
const somaDias = (key, n) => {
    const d = new Date(`${key}T12:00:00`);
    if (isNaN(d.getTime())) return null;
    d.setDate(d.getDate() + n);
    return safeToISODate(d);
};
const MIN_DIAS_SEMANA = 4; // o mesmo da Reflexão Geral (dias da semana)

// Ordem FIXA das áreas no texto.
export const AREAS = [
    'corr:sono', 'corr:humor', 'corr:bem', 'corr:emocoes', 'corr:mg', 'corr:dia',
    'periodo', 'micro', 'semanaCons', 'madrugada', 'noitesCurtas',
    'emocoes', 'gatilhos', 'semanaEmo', 'exercicio', 'autocuidado', 'sintomas', 'energiaAntes',
    'impacto', 'intencao',
];
const temSono = (x) => !!x && x.sleep != null && x.sleep !== '' && !isNaN(parseFloat(x.sleep));

// ---------------------------------------------------------------------------
// AS CONTAS
// ---------------------------------------------------------------------------
export function computeSynthesis({
    analysisConsumptions = [], analysisWellbeing = [], analysisCycles = [], analysisDailyLogs = [],
    mgByDate = {}, consumptions = [], allWellbeing = [], allCycles = [], dailySummary = {},
    unloggedDates, excludedDays, goals = [], period, offset = 0, substances = [],
}) {
    const hoje = getTodayKey();
    const ontem = somaDias(hoje, -1);
    const range = getDateRangeForPeriod(period, offset);
    const ini = range.start ? safeToISODate(range.start) : null;
    const fimRange = range.end ? safeToISODate(range.end) : null;
    const foraDias = new Set([...(unloggedDates || []), ...(excludedDays || [])]);

    // Dias que a app CONHECE — o mesmo critério das Metas e dos Padrões: um dia
    // com algum registo (consumo, bem-estar, ciclo, registo do dia). Um dia sem
    // consumos conta como zero só se houver OUTRO registo nesse dia; sem registo
    // nenhum não se sabe e fica de fora (antes contava como zero desde o registo
    // mais antigo: um registo com a data errada um ano antes enchia a conta de
    // centenas de "zeros" inventados). Sem "não registei" nem dias atípicos.
    const fontes = {
        consumo: consumptions,
        bemEstar: [...allWellbeing, ...analysisWellbeing],
        ciclo: [...allCycles, ...analysisCycles],
        registoDia: analysisDailyLogs.filter(l => !isDayMarkLog(l)),
    };
    const comRegisto = new Set(Object.values(fontes).flat().map(diaDe).filter(Boolean));
    const ordenados = [...comRegisto].sort();
    // Registo mais antigo isolado (o seguinte só 60+ dias depois): pode ser uma
    // data mal escrita. Não marca o início do período nem conta como dia; diz-se
    // qual é e de que tipo, para a pessoa o poder ver e corrigir.
    let isolado = null;
    if (strayFirstDay(ordenados)) {
        const tipos = Object.keys(fontes).filter(k => fontes[k].some(x => diaDe(x) === ordenados[0]));
        isolado = { dia: ordenados[0], seguinte: ordenados[1], tipos };
        comRegisto.delete(ordenados[0]);
        ordenados.shift();
    }
    const primeiroRegisto = ordenados[0] || null;
    const diasConhecidos = (de, ate, fora = foraDias) => {
        if (!primeiroRegisto || !de || !ate) return [];
        return datesInRange(de < primeiroRegisto ? primeiroRegisto : de, ate).filter(d => !fora.has(d) && comRegisto.has(d));
    };

    const consPorDia = {};
    analysisConsumptions.forEach(c => { const d = diaDe(c); if (d) consPorDia[d] = (consPorDia[d] || 0) + 1; });

    // ===== 1. O PERÍODO EM NÚMEROS =====
    const inicio = ini || primeiroRegisto;
    const fim = fimRange && fimRange < hoje ? fimRange : hoje;
    const conhecidos = diasConhecidos(inicio, fim);
    const todosDoPeriodo = primeiroRegisto && inicio && fim >= inicio
        ? datesInRange(inicio < primeiroRegisto ? primeiroRegisto : inicio, fim) : [];
    const deFora = todosDoPeriodo.filter(d => foraDias.has(d)).length;
    const semRegisto = todosDoPeriodo.filter(d => !foraDias.has(d) && !comRegisto.has(d)).length;
    const completos = period === 'hoje' ? [] : conhecidos.filter(d => d !== hoje);
    const valsCompletos = completos.map(d => consPorDia[d] || 0);
    const numeros = {
        de: conhecidos[0] || null, ate: conhecidos[conhecidos.length - 1] || null,
        nDias: conhecidos.length, deFora, semRegisto, total: analysisConsumptions.length,
        isolado: isolado && (!ini || isolado.dia >= ini) ? isolado : null,
        nCompletos: completos.length, mediaDia: completos.length ? media(valsCompletos) : null,
    };
    // Metas de frequência (só as que ela definiu).
    const metaFreq = goals.find(g => g.type === 'reduce_frequency' && Number.isFinite(Number(g.target)));
    const manterFreq = goals.find(g => g.type === 'keep_frequency' && Number.isFinite(parseFloat(g.target)));
    if (metaFreq && completos.length) {
        const alvo = Math.max(1, Number(metaFreq.target));
        numeros.metaFreq = { alvo, dentro: valsCompletos.filter(v => v <= alvo).length, acima: valsCompletos.filter(v => v > alvo).length };
    } else if (manterFreq && numeros.mediaDia != null) {
        numeros.manterFreq = { zona: keepGoalZone(numeros.mediaDia, manterFreq.target, manterFreq.tolerance), range: `${manterFreq.target} ± ${readTolerance(manterFreq.tolerance)}` };
    }
    // mg: só dias com medição real; sem hoje (ainda a meio). NUNCA estimar.
    const mgDias = Object.entries(mgByDate || {}).filter(([d, v]) => v > 0 && (period === 'hoje' || d !== hoje));
    if (mgDias.length) {
        const mgMedia = media(mgDias.map(([, v]) => v));
        numeros.mg = { media: mgMedia, n: mgDias.length };
        // Só com preço escrito nas Substâncias; só descreve (regra do elogio).
        numeros.gasto = costOfDays(substances, mgDias);
        const metaQtd = goals.find(g => g.type === 'reduce_quantity' && g.target > 0);
        const manterQtd = goals.find(g => g.type === 'keep_quantity' && parseFloat(g.target) > 0);
        if (metaQtd) numeros.mg.meta = { alvo: metaQtd.target, dentro: mgMedia <= metaQtd.target };
        else if (manterQtd) numeros.mg.manter = { zona: keepGoalZone(mgMedia, manterQtd.target, manterQtd.tolerance), range: `${manterQtd.target} ± ${readTolerance(manterQtd.tolerance)}` };
    }

    // A tabela por dia das Correlações (sono com sestas, humor, energia, mg…).
    const analysisMgDays = Object.entries(mgByDate || {}).map(([date, mg]) => ({ date, mg }));
    const semAtipicos = allWellbeing.filter(w => !w.isAtypical);
    const sestas = napMinutesByDay(semAtipicos, allCycles);
    const corrData = buildCorrelationData({ analysisConsumptions, analysisWellbeing, analysisCycles, analysisMgDays, sestas });
    const sonoDias = corrData ? corrData.datas.filter(d => corrData.dias[d].sleep != null) : [];
    if (sonoDias.length) numeros.sono = { media: media(sonoDias.map(d => corrData.dias[d].sleep)), n: sonoDias.length };
    const humorRegs = analysisWellbeing.filter(w => temValor(w.mood)).map(w => parseFloat(w.mood));
    const energiaRegs = analysisWellbeing.filter(w => temValor(w.energy)).map(w => parseFloat(w.energy));
    if (humorRegs.length) numeros.humor = { media: media(humorRegs), n: humorRegs.length };
    if (energiaRegs.length) numeros.energia = { media: media(energiaRegs), n: energiaRegs.length };

    // ===== 2–4. OS TESTES (por ordem fixa) =====
    // Cada item: { area, tipo, estado: 'sinal'|'acaso'|'poucos'|'plano', ... }
    const itens = [];

    // --- A. As 28 perguntas das Correlações (a descrição da dispersão não é teste).
    PERGUNTAS.forEach(q => {
        if (q.tipo === 'desc') return;
        const r = corrData ? testCorrelation(corrData.pares, q) : { n: 0, estado: 'poucos' };
        itens.push({ area: `corr:${q.g}`, tipo: 'corr', q, n: r.n, rho: r.rho, p: r.p, estado: r.estado });
    });

    // --- B. Este período vs o anterior (só Mês: "Tudo" não tem anterior, "Hoje"
    // é um dia contra um dia e em Semana são 7 contra 7, que não chegam para
    // saber — diz-se isso). Dias conhecidos, sem hoje, o mesmo teste do «Mudou?».
    if (period === 'semana') itens.push({ area: 'periodo', tipo: 'periodo', estado: 'poucos', semana: true });
    if (period === 'mes') {
        const prev = getDateRangeForPeriod(period, offset + 1);
        const pIni = safeToISODate(prev.start), pFim = safeToISODate(prev.end);
        // Dias atípicos do período anterior também ficam de fora.
        const atipAnt = new Set(filterByDateRange(allWellbeing, prev).filter(w => w.isAtypical).map(diaDe).filter(Boolean));
        const foraAnt = new Set([...(unloggedDates || []), ...atipAnt]);
        const fora = (x) => { const d = diaDe(x); return !d || foraAnt.has(d); };
        const consAnt = filterByDateRange(consumptions, prev).filter(c => !fora(c));
        const bemAnt = filterByDateRange(allWellbeing, prev).filter(w => !fora(w));
        const ciclosAnt = filterByDateRange(allCycles, prev).filter(c => !fora(c));
        const consAntPorDia = {};
        consAnt.forEach(c => { const d = diaDe(c); consAntPorDia[d] = (consAntPorDia[d] || 0) + 1; });

        const fimAtual = fimRange < ontem ? fimRange : ontem;
        const diasAtual = diasConhecidos(ini, fimAtual);
        const diasAnt = diasConhecidos(pIni, pFim, foraAnt);
        const comparar = (what, a, b, extra = {}) => {
            const r = blockPermutation(b, a);
            if (!r) {
                itens.push({ area: 'periodo', tipo: 'periodo', what, estado: 'poucos', nA: a.length, nB: b.length, ...extra });
                return;
            }
            itens.push({ area: 'periodo', tipo: 'periodo', what, estado: passaMostrado(r.p) ? 'sinal' : 'acaso', a: media(a), b: media(b), nA: a.length, nB: b.length, diff: r.diff, p: r.p, ...extra });
        };
        // Consumos por dia (os dias sem consumos contam como zero).
        comparar('cons', diasAtual.map(d => consPorDia[d] || 0), diasAnt.map(d => consAntPorDia[d] || 0));
        // mg por dia: só dias com medição real, nos dois períodos.
        const mgAtual = diasAtual.filter(d => mgByDate[d] > 0).map(d => mgByDate[d]);
        const mgAnt = diasAnt.filter(d => consAntPorDia[d] && dailySummary?.[d]?.mg > 0).map(d => dailySummary[d].mg);
        if (mgAtual.length || mgAnt.length) comparar('mg', mgAtual, mgAnt);
        // Sono: as noites registadas (a mesma tabela por dia das Correlações).
        const corrAnt = buildCorrelationData({ analysisConsumptions: consAnt, analysisWellbeing: bemAnt, analysisCycles: ciclosAnt, analysisMgDays: [], sestas });
        const sonoAnt = corrAnt ? corrAnt.datas.map(d => corrAnt.dias[d].sleep).filter(v => v != null) : [];
        const sonoAtual = sonoDias.map(d => corrData.dias[d].sleep);
        if (sonoAtual.length || sonoAnt.length) comparar('sleep', sonoAtual, sonoAnt);
        // Humor: a média de cada dia com humor registado.
        const humorPorDia = (lista) => {
            const m = {};
            lista.forEach(w => { const d = diaDe(w); if (d && temValor(w.mood)) (m[d] = m[d] || []).push(parseFloat(w.mood)); });
            return Object.keys(m).sort().map(d => media(m[d])); // por ordem de data
        };
        const hA = humorPorDia(analysisWellbeing), hB = humorPorDia(bemAnt);
        if (hA.length || hB.length) comparar('mood', hA, hB);
    }

    // --- C. Últimas 2 semanas vs as 4 antes (consumos/dia), só em Tudo (em Mês
    // já há o período contra o anterior). Eram os últimos 7 dias contra 21, com
    // um teste que se enganava em 14 a 23% das vezes sem mudança nenhuma.
    if (period === 'tudo' && analysisConsumptions.length >= 14) {
        const lastDay = fimRange && fimRange < ontem ? fimRange : ontem;
        const desde = ini && primeiroRegisto && ini > primeiroRegisto ? ini : primeiroRegisto;
        const validos = (de, ate) => (desde ? datesInRange(de < desde ? desde : de, ate).filter(d => !foraDias.has(d) && comRegisto.has(d)) : []);
        const k14 = validos(somaDias(lastDay, -13), lastDay);
        const k28 = validos(somaDias(lastDay, -41), somaDias(lastDay, -14));
        const a = k14.map(d => consPorDia[d] || 0), b = k28.map(d => consPorDia[d] || 0);
        const r = blockPermutation(b, a);
        if (!r) {
            itens.push({ area: 'micro', tipo: 'micro', estado: 'poucos', nA: a.length, nB: b.length });
        } else {
            itens.push({ area: 'micro', tipo: 'micro', estado: passaMostrado(r.p) ? 'sinal' : 'acaso', a: media(a), b: media(b), nA: a.length, nB: b.length, diff: r.diff, p: r.p });
        }
    }

    // --- D. Consumos por dia da semana (Reflexão Geral: todos os dias
    // conhecidos, zeros incluídos, sem hoje; dias da semana com 4+ dias;
    // rangePermutation). Em Hoje e Semana nunca chega a 4 dias de cada.
    if (analysisConsumptions.length >= 7 && period !== 'hoje' && period !== 'semana') {
        const fimS = fimRange && fimRange < ontem ? fimRange : ontem;
        const dias = diasConhecidos(ini || primeiroRegisto, fimS);
        const porDS = { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };
        dias.forEach(d => { porDS[new Date(`${d}T12:00:00`).getDay()].push(consPorDia[d] || 0); });
        const testados = [1, 2, 3, 4, 5, 6, 0].filter(k => porDS[k].length >= MIN_DIAS_SEMANA);
        if (testados.length < 2) {
            itens.push({ area: 'semanaCons', tipo: 'semanaCons', estado: 'poucos', n: dias.length });
        } else {
            const r = rangePermutation(testados.map(k => porDS[k]));
            const ms = testados.map(k => ({ k, m: media(porDS[k]) }));
            const hi = ms.reduce((a, b) => (b.m > a.m ? b : a)), lo = ms.reduce((a, b) => (b.m < a.m ? b : a));
            itens.push({ area: 'semanaCons', tipo: 'semanaCons', estado: passaMostrado(r.p) ? 'sinal' : 'acaso', hi, lo, n: dias.length, p: r.p });
        }
    }

    // --- E/F. Emoções e gatilhos vs consumos do dia (Estado: dias com a
    // etiqueta vs os outros dias com etiquetas; 5 de cada lado; diffPermutation).
    // Contagem por dia como no Estado (c.date).
    const consEstado = {};
    analysisConsumptions.forEach(c => { if (c && c.date != null) consEstado[c.date] = (consEstado[c.date] || 0) + 1; });
    // Cada etiqueta compara-se com dias com um número PARECIDO de etiquetas
    // registadas (compareLabelsByDay): sem isso quase todas as emoções
    // "iam com mais consumos" — era um só achado repetido. Ordem fixa:
    // alfabética (nunca pela diferença).
    const porEtiqueta = (area, records) => {
        if (!records.length) return;
        const res = compareLabelsByDay(records, (d) => consEstado[d] || 0);
        [...res.rows].sort((a, b) => String(a.label).localeCompare(String(b.label))).forEach(r => {
            itens.push({ area, tipo: 'etiqueta', label: r.label, estado: passaMostrado(r.p) ? 'sinal' : 'acaso', diff: r.diff, nA: r.nWith, nB: r.nWithout, p: r.p });
        });
        if (res.few) itens.push({ area, tipo: 'etiqueta', estado: 'poucos', k: res.few });
    };
    porEtiqueta('emocoes', analysisWellbeing.filter(w => w.emotions && w.emotions.length > 0)
        .map(w => ({ day: diaDe(w), labels: w.emotions })).filter(r => r.day));
    porEtiqueta('gatilhos', analysisCycles.filter(c => c.triggers && c.triggers.length > 0)
        .map(c => ({ day: diaDe(c), labels: c.triggers })).filter(r => r.day));

    // --- G. Emoções positivas por dia da semana (Estado: cada emoção positiva
    // 1, negativa 0; dias da semana com 5+ registos; rangePermutation).
    {
        const porDS = { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] }, nDS = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
        const comEmo = new Set();
        analysisWellbeing.forEach(w => {
            if (!w.emotions || w.emotions.length === 0 || !w.timestamp) return;
            const day = new Date(w.timestamp).getDay();
            let any = false;
            w.emotions.forEach(e => {
                const c = getEmotionCategory(e);
                if (c === 'positive') { porDS[day].push(1); any = true; } else if (c === 'negative') { porDS[day].push(0); any = true; }
            });
            if (any) { nDS[day]++; comEmo.add(day); }
        });
        if (comEmo.size >= 2) {
            const testados = [1, 2, 3, 4, 5, 6, 0].filter(d => nDS[d] >= MIN_PER_WINDOW);
            if (testados.length < 2) {
                itens.push({ area: 'semanaEmo', tipo: 'semanaEmo', estado: 'poucos', k: testados.length });
            } else {
                const r = rangePermutation(testados.map(d => porDS[d]));
                const ms = testados.map(d => ({ k: d, m: media(porDS[d]) }));
                const hi = ms.reduce((a, b) => (b.m > a.m ? b : a)), lo = ms.reduce((a, b) => (b.m < a.m ? b : a));
                itens.push({ area: 'semanaEmo', tipo: 'semanaEmo', estado: passaMostrado(r.p) ? 'sinal' : 'acaso', hi, lo, p: r.p });
            }
        }
    }

    // --- H/I. Dias com / sem exercício e com / sem sintomas (Estado: dias com
    // registo de bem-estar; consumos, humor e energia; 5 de cada lado).
    {
        const consD = {};
        analysisConsumptions.forEach(c => { const d = diaDe(c); if (d) consD[d] = (consD[d] || 0) + 1; });
        const moodD = {}, energyD = {};
        analysisWellbeing.forEach(w => {
            const d = diaDe(w); if (!d) return;
            if (w.mood) (moodD[d] = moodD[d] || []).push(parseInt(w.mood));
            if (w.energy) (energyD[d] = energyD[d] || []).push(parseInt(w.energy));
        });
        const todosDias = new Set(analysisWellbeing.map(diaDe));
        const grupos = (area, temX, campos) => {
            const marcados = new Set(analysisWellbeing.filter(temX).map(diaDe));
            if (!marcados.size) return;
            const v = { cons: [[], []], mood: [[], []], energy: [[], []] };
            todosDias.forEach(d => {
                const i = marcados.has(d) ? 0 : 1;
                v.cons[i].push(consD[d] || 0);
                if (moodD[d] && moodD[d].length) v.mood[i].push(media(moodD[d]));
                if (energyD[d] && energyD[d].length) v.energy[i].push(media(energyD[d]));
            });
            campos.forEach(what => {
                const [com, sem] = v[what];
                if (com.length === 0 && sem.length === 0) return;
                if (com.length < MIN_PER_WINDOW || sem.length < MIN_PER_WINDOW) {
                    itens.push({ area, tipo: 'grupo', what, estado: 'poucos', nA: com.length, nB: sem.length });
                    return;
                }
                const r = diffPermutation(sem, com);
                itens.push({ area, tipo: 'grupo', what, estado: passaMostrado(r.p) ? 'sinal' : 'acaso', a: media(com), b: media(sem), nA: com.length, nB: sem.length, p: r.p });
            });
        };
        grupos('exercicio', w => w.exerciseType || (w.exerciseDuration > 0) || w.exercise, ['cons', 'mood', 'energy']);
        grupos('sintomas', w => ((w.symptoms || []).length > 0) || w.customSymptom, ['cons', 'mood']);
    }

    // --- J. Humor depois de consumir vs na hora do consumo (Impacto: registos
    // de humor de −2h a +4h; janelas; 5 registos de cada lado; diffPermutation).
    {
        // Os mesmos pares (consumo, registo de humor) que o Impacto junta, mas
        // sem comparar cada consumo com TODOS os registos (com muitos meses,
        // eram milhões de contas): os registos vão por ordem de hora e, para
        // cada consumo, só se olha para os que caem entre −2h e +4h.
        // (Dentro de cada consumo, os registos entram pela MESMA ordem que no
        // Impacto — a ordem da lista —, para o p sair igual ao dessa aba.)
        const regs = analysisWellbeing
            .map((w, idx) => ({ idx, ms: w.mood ? new Date(w.timestamp).getTime() : NaN, mood: parseInt(w.mood) }))
            .filter(r => Number.isFinite(r.ms))
            .sort((a, b) => a.ms - b.ms);
        const pontos = [];
        analysisConsumptions.forEach(cons => {
            const t0 = new Date(cons.timestamp).getTime();
            if (!Number.isFinite(t0)) return;
            let lo = 0, hi = regs.length;
            const desde = t0 - 2 * 3600000;
            while (lo < hi) { const m = (lo + hi) >> 1; if (regs[m].ms < desde) lo = m + 1; else hi = m; }
            const aqui = [];
            for (let i = lo; i < regs.length; i++) {
                const h = (regs[i].ms - t0) / 3600000;
                if (h > 4) break;
                if (h >= -2) aqui.push({ idx: regs[i].idx, h, mood: regs[i].mood });
            }
            aqui.sort((a, b) => a.idx - b.idx).forEach(x => pontos.push(x));
        });
        if (pontos.length > 0) {
            const janelas = [
                { label: '-2h', min: -2.5, max: -1.5 }, { label: '-1h', min: -1.5, max: -0.5 }, { label: '0h', min: -0.25, max: 0.25 },
                { label: '+30min', min: 0.25, max: 0.75 }, { label: '+1h', min: 0.75, max: 1.5 }, { label: '+2h', min: 1.5, max: 2.5 }, { label: '+4h', min: 3.5, max: 4.5 },
            ].map(j => ({ ...j, data: pontos.filter(x => x.h >= j.min && x.h < j.max) }));
            const comGrafico = pontos.length >= 10 && janelas.filter(j => j.data.length >= 2).length >= 3;
            const base = comGrafico ? janelas[2].data.map(d => d.mood).filter(Number.isFinite) : [];
            let algum = false;
            const linhas = ['+30min', '+1h', '+2h'].map(label => {
                const post = comGrafico ? janelas.find(j => j.label === label).data.map(d => d.mood).filter(Number.isFinite) : [];
                if (base.length < MIN_PER_WINDOW || post.length < MIN_PER_WINDOW) return { area: 'impacto', tipo: 'impacto', when: label, estado: 'poucos', nA: base.length, nB: post.length };
                algum = true;
                const r = diffPermutation(base, post);
                return { area: 'impacto', tipo: 'impacto', when: label, estado: passaCru(r.p) ? 'sinal' : 'acaso', diff: r.diff, nA: base.length, nB: post.length, p: r.p };
            });
            if (algum) itens.push(...linhas);
            else itens.push({ area: 'impacto', tipo: 'impacto', estado: 'poucos', when: null });
        }
    }

    // --- K. "Correu como querias?" por «Como?» e por via (Intenção: só
    // consumos avaliados; com vs sem a etiqueta; 5 de cada lado; 0/1 = «sim»).
    {
        const lista = analysisConsumptions.filter(c => c && diaDe(c));
        const marcados = lista.filter(hasIntentionData);
        if (marcados.length) {
            const desde = marcados.map(diaDe).sort()[0];
            const avaliados = lista.filter(c => diaDe(c) >= desde && OUTCOME_KEYS.includes(c?.evaluation?.outcome));
            const sim = (c) => (c.evaluation.outcome === 'yes' ? 1 : 0);
            const conta = (arr) => { const r = { yes: 0, n: 0 }; arr.forEach(c => { if (c.evaluation.outcome !== 'unsure') { r.n++; if (c.evaluation.outcome === 'yes') r.yes++; } }); return r; };
            let poucos = 0;
            HOW_KEYS.forEach(k => {
                const com = avaliados.filter(c => Array.isArray(c.how) && c.how.includes(k) && c.evaluation.outcome !== 'unsure');
                if (!com.length) return;
                const grp = HOW_GROUPS.find(g => g.keys.includes(k));
                // Só duas respostas possíveis («à vontade» / «às escondidas»): a
                // segunda é a primeira ao contrário. Uma pergunta, não duas.
                if (grp?.single && grp.keys.length === 2 && grp.keys[1] === k) return;
                const respondidos = avaliados.filter(c => Array.isArray(c.how) && c.evaluation.outcome !== 'unsure'
                    && (grp ? c.how.some(x => grp.keys.includes(x)) : c.how.length > 0));
                const sem = respondidos.filter(c => !c.how.includes(k));
                if (com.length < MIN_PER_WINDOW || sem.length < MIN_PER_WINDOW) { poucos++; return; }
                const r = diffPermutation(sem.map(sim), com.map(sim), 2000);
                const a = conta(com), b = conta(sem);
                itens.push({ area: 'intencao', tipo: 'como', key: k, estado: passaMostrado(r.p) ? 'sinal' : 'acaso', a: a.yes, b: a.n, c: b.yes, d: b.n, p: r.p });
            });
            const comVia = avaliados.filter(c => ROUTE_KEYS.includes(c.route) && c.evaluation.outcome !== 'unsure');
            if (new Set(comVia.map(c => c.route)).size >= 2) {
                ROUTE_KEYS.forEach(k => {
                    const com = comVia.filter(c => c.route === k), sem = comVia.filter(c => c.route !== k);
                    if (!com.length) return;
                    if (com.length < MIN_PER_WINDOW || sem.length < MIN_PER_WINDOW) { poucos++; return; }
                    const r = diffPermutation(sem.map(sim), com.map(sim), 2000);
                    const a = conta(com), b = conta(sem);
                    itens.push({ area: 'intencao', tipo: 'via', key: k, estado: passaMostrado(r.p) ? 'sinal' : 'acaso', a: a.yes, b: a.n, c: b.yes, d: b.n, p: r.p });
                });
            }
            if (poucos) itens.push({ area: 'intencao', tipo: 'como', estado: 'poucos', k: poucos });
        }
    }

    // --- L. Os testes que antes viviam só nos blocos de pormenor (pedido da
    // Teresa, 29-11-2026: "faz o que achares melhor"). Mesmas contas e mínimos
    // que esses blocos tinham; os blocos saíram, para nada aparecer duas vezes
    // e para o total de perguntas bater certo.
    const consPD = {};
    analysisConsumptions.forEach(c => { const d = diaDe(c); if (d) consPD[d] = (consPD[d] || 0) + 1; });

    // L1 (dia acima da meta → dia seguinte acima) SAIU a 29-11-2026: é quase a
    // mesma pergunta que "consumos de um dia → consumos no dia seguinte" das
    // Correlações (consAutocorr), que já entra aqui. Duas medidas da mesma
    // coisa contavam como duas "descobertas" e inchavam as muitas perguntas.

    // L2. Dias com consumos entre as 00h e as 06h: mais noites com menos de
    // 6h de sono do que nos outros dias com consumo? (sono dos ciclos; 0/1 por dia)
    if (analysisConsumptions.length >= 10 && analysisCycles.length >= 5) {
        const sonoPorDia = new Map();
        analysisCycles.forEach(c => { const d = diaDe(c); if (d && temSono(c)) sonoPorDia.set(d, parseFloat(c.sleep)); });
        const tardios = new Set(analysisConsumptions.filter(c => { const h = new Date(c.timestamp).getHours(); return h >= 0 && h < 6; }).map(diaDe));
        const com = [], sem = [];
        Object.keys(consPD).forEach(d => {
            if (!sonoPorDia.has(d)) return;
            (tardios.has(d) ? com : sem).push(sonoPorDia.get(d) < 6 ? 1 : 0);
        });
        if (com.length > 0) {
            if (com.length < MIN_PER_WINDOW || sem.length < MIN_PER_WINDOW) {
                itens.push({ area: 'madrugada', tipo: 'madrugada', estado: 'poucos', nA: com.length, nB: sem.length });
            } else {
                const r = diffPermutation(sem, com);
                itens.push({ area: 'madrugada', tipo: 'madrugada', estado: passaMostrado(r.p) ? 'sinal' : 'acaso', a: media(com), b: media(sem), nA: com.length, nB: sem.length, p: r.p });
            }
        }
    }

    // L3. Noites de 3h ou menos (MEDIDAS; sem registo fica de fora) vs as
    // outras: consumos, humor e energia desse dia.
    if (analysisConsumptions.length > 0) {
        const horas = new Map();
        [...analysisCycles, ...analysisWellbeing].forEach(x => {
            const d = x.date || (x.timestamp ? safeToISODate(x.timestamp) : null);
            const v = parseFloat(x.sleep);
            if (d && !isNaN(v)) horas.set(d, Math.min(horas.get(d) ?? Infinity, v));
        });
        const curtas = new Set(), normais = new Set();
        new Set(analysisConsumptions.map(c => c.date).filter(Boolean)).forEach(d => {
            const h = horas.get(d);
            if (h == null) return;
            (h <= 3 ? curtas : normais).add(d);
        });
        if (curtas.size > 0) {
            const porDiaMedia = (campo, dias) => {
                const m = {};
                analysisWellbeing.forEach(w => {
                    const d = w.date || (w.timestamp ? safeToISODate(w.timestamp) : null);
                    if (!d || !dias.has(d) || w[campo] == null || isNaN(parseFloat(w[campo]))) return;
                    (m[d] = m[d] || []).push(parseFloat(w[campo]));
                });
                return Object.values(m).map(media);
            };
            const pares = {
                cons: [[...curtas].map(d => consPD[d] || 0), [...normais].map(d => consPD[d] || 0)],
                mood: [porDiaMedia('mood', curtas), porDiaMedia('mood', normais)],
                energy: [porDiaMedia('energy', curtas), porDiaMedia('energy', normais)],
            };
            ['cons', 'mood', 'energy'].forEach(what => {
                const [a, b] = pares[what];
                if (what !== 'cons' && (a.length === 0 || b.length === 0)) return;
                if (a.length < MIN_PER_WINDOW || b.length < MIN_PER_WINDOW) {
                    itens.push({ area: 'noitesCurtas', tipo: 'noitesCurtas', what, estado: 'poucos', nA: a.length, nB: b.length });
                    return;
                }
                const r = diffPermutation(b, a);
                itens.push({ area: 'noitesCurtas', tipo: 'noitesCurtas', what, estado: passaMostrado(r.p) ? 'sinal' : 'acaso', a: media(a), b: media(b), nA: a.length, nB: b.length, p: r.p });
            });
        }
    }

    // L4. Autocuidado (água, comida, estar com pessoas): consumos nos dias com
    // vs nos outros dias com registo de bem-estar. Ordem fixa.
    if (analysisWellbeing.length >= 5) {
        const areasAC = { water: new Set(), food: new Set(), social: new Set() };
        const diasBE = new Set();
        analysisWellbeing.forEach(w => {
            const d = diaDe(w); if (!d) return;
            diasBE.add(d);
            if (w.water === true || (w.waterGlasses > 0)) areasAC.water.add(d);
            if (w.food === true) areasAC.food.add(d);
            if (w.social === true) areasAC.social.add(d);
        });
        ['water', 'food', 'social'].forEach(k => {
            const com = [...areasAC[k]].map(d => consPD[d] || 0);
            const sem = [...diasBE].filter(d => !areasAC[k].has(d)).map(d => consPD[d] || 0);
            if (com.length === 0) return;
            if (com.length < MIN_PER_WINDOW || sem.length < MIN_PER_WINDOW) {
                itens.push({ area: 'autocuidado', tipo: 'autocuidado', key: k, estado: 'poucos', nA: com.length, nB: sem.length });
                return;
            }
            const r = diffPermutation(sem, com);
            itens.push({ area: 'autocuidado', tipo: 'autocuidado', key: k, estado: passaMostrado(r.p) ? 'sinal' : 'acaso', a: media(com), b: media(sem), nA: com.length, nB: sem.length, p: r.p });
        });
    }

    // L5. Energia baixa (< 4) no registo logo antes de consumir (mesmo dia,
    // últimos 10 consumos) vs nos outros registos de energia. 0/1 por registo.
    if (analysisConsumptions.length > 0) {
        const ult = [...analysisConsumptions].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp)).slice(0, 10);
        const usados = new Set();
        ult.forEach(c => {
            const t0 = new Date(c.timestamp);
            const antes = analysisWellbeing.filter(w => diaDe(w) === c.date && w.energy != null && new Date(w.timestamp) <= t0);
            if (!antes.length) return;
            usados.add(antes.reduce((l, x) => (new Date(x.timestamp) > new Date(l.timestamp) ? x : l)));
        });
        if (usados.size >= 5) {
            const a = [...usados].map(w => (parseInt(w.energy) < 4 ? 1 : 0));
            const b = analysisWellbeing.filter(w => w.energy != null && !isNaN(parseInt(w.energy)) && !usados.has(w)).map(w => (parseInt(w.energy) < 4 ? 1 : 0));
            if (a.length < MIN_PER_WINDOW || b.length < MIN_PER_WINDOW) {
                itens.push({ area: 'energiaAntes', tipo: 'energiaAntes', estado: 'poucos', nA: a.length, nB: b.length });
            } else {
                const r = diffPermutation(b, a);
                itens.push({ area: 'energiaAntes', tipo: 'energiaAntes', estado: passaMostrado(r.p) ? 'sinal' : 'acaso', a: media(a), b: media(b), nA: a.length, nB: b.length, p: r.p });
            }
        }
    }

    // Ordem FIXA das áreas (nunca pela força nem pelo p): ordena-se pela lista
    // AREAS; dentro de cada área fica a ordem do código.
    const ordem = new Map(AREAS.map((a, i) => [a, i]));
    itens.sort((x, y) => (ordem.get(x.area) ?? 99) - (ordem.get(y.area) ?? 99));

    const testados = itens.filter(x => x.estado === 'sinal' || x.estado === 'acaso');
    return {
        numeros,
        itens,
        nTestados: testados.length,
        nSinal: testados.filter(x => x.estado === 'sinal').length,
        temMetaFreq: !!metaFreq,
        temMetaQtd: !!goals.find(g => g.type === 'reduce_quantity' && g.target > 0),
    };
}

// ---------------------------------------------------------------------------
// O TEXTO
// ---------------------------------------------------------------------------
const TRIGGER_EN = {
    'Stress': 'Stress', 'Ansiedade': 'Anxiety', 'Solidão': 'Loneliness', 'Festa': 'Party', 'Trabalho': 'Work',
    'Família': 'Family', 'Hábito': 'Habit', 'Tristeza': 'Sadness', 'Dependência': 'Dependency', 'Tédio': 'Boredom',
    'Cansaço': 'Fatigue', 'Dor física': 'Physical pain', 'Insónia': 'Insomnia', 'Conflito': 'Conflict', 'Celebração': 'Celebration',
};

// Devolve [{ id, lead, frases: [string] }] pela ordem fixa 1–5.
export function buildSynthesisParagraphs(res, { t, lang }) {
    const en = lang === 'en';
    const loc = en ? 'en-GB' : 'pt-PT';
    const n1 = (v) => Number(v).toLocaleString(loc, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    const n0 = (v) => Math.round(Number(v)).toLocaleString(loc);
    const data = (key) => {
        const [y, m, d] = key.split('-').map(Number);
        const dt = new Date(y, m - 1, d);
        const mesmoAno = y === new Date().getFullYear();
        return dt.toLocaleDateString(lang, mesmoAno ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
    };
    const diaSemana = (k) => new Date(2024, 0, 7 + k).toLocaleDateString(lang, { weekday: 'long' });
    const semPonto = (s) => String(s).replace(/[.\s]+$/, '');
    const { numeros: N, itens } = res;
    const paragrafos = [];

    // ===== 1. O período em números =====
    {
        const f = [];
        if (N.nDias === 1) f.push(t('sintese.p1OneDay', { date: data(N.de), defaultValue: 'Este período é um só dia ({{date}}).' }));
        else if (N.nDias > 1) f.push(t('sintese.p1Days', { from: data(N.de), to: data(N.ate), n: N.nDias, defaultValue: 'Entre {{from}} e {{to}} há {{n}} dias que a app conhece' })
            + (N.deFora > 0 ? ' ' + t('sintese.p1Out', { n: N.deFora, defaultValue: '(mais {{n}} ficaram de fora, marcados como «não registei» ou atípicos)' }) : '')
            + (N.semRegisto > 0 ? ' ' + t('sintese.p1NoRecord', { count: N.semRegisto, defaultValue: '(e {{count}} dias sem nenhum registo, que não contam)' }) : '') + '.');
        if (N.isolado) f.push(t('sintese.p1Isolated', {
            date: data(N.isolado.dia), next: semPonto(data(N.isolado.seguinte)),
            types: N.isolado.tipos.map(k => t(`sintese.recType.${k}`)).join(', '),
            defaultValue: 'Há um registo sozinho ({{types}}, a {{date}}), que não entra nestas contas: o seguinte só aparece a {{next}}. Se a data estiver errada, podes corrigi-la no Histórico.',
        }));
        let c = t(N.total === 1 ? 'sintese.p1ConsOne' : 'sintese.p1Cons', { total: N.total, defaultValue: N.total === 1 ? 'Registaste 1 consumo' : 'Registaste {{total}} consumos' });
        if (N.mediaDia != null) c += t('sintese.p1Avg', { avg: n1(N.mediaDia), n: N.nCompletos, defaultValue: ', em média {{avg}} por dia nos {{n}} dias já completos (sem contar hoje; os dias sem consumos contam como zero)' });
        f.push(c + '.');
        if (N.metaFreq) f.push(t('sintese.p1GoalFreq', { target: N.metaFreq.alvo, dentro: N.metaFreq.dentro, acima: N.metaFreq.acima, defaultValue: 'Com a tua meta de até {{target}} consumos por dia, {{dentro}} desses dias ficaram dentro e {{acima}} acima.' }));
        else if (N.manterFreq && N.manterFreq.zona) f.push(t(N.manterFreq.zona === 'in' ? 'coach.keepFreqIn' : N.manterFreq.zona === 'above' ? 'coach.keepFreqAbove' : 'coach.keepFreqBelow', { range: N.manterFreq.range }));
        if (N.mg) {
            let m = N.mg.n === 1
                ? t('sintese.p1MgOne', { mg: n0(N.mg.media), defaultValue: 'Quantidade: {{mg}} mg, no único dia com medição.' })
                : t('sintese.p1Mg', { mg: n0(N.mg.media), n: N.mg.n, defaultValue: 'Quantidade: {{mg}} mg por dia em média, contando só os {{n}} dias com medição.' });
            if (N.mg.meta) m += ' ' + t(N.mg.meta.dentro ? 'coach.quantityGoalWithin' : 'coach.quantityGoalAbove', { target: N.mg.meta.alvo });
            else if (N.mg.manter && N.mg.manter.zona) m += ' ' + t(N.mg.manter.zona === 'in' ? 'coach.keepQtyIn' : N.mg.manter.zona === 'above' ? 'coach.keepQtyAbove' : 'coach.keepQtyBelow', { range: N.mg.manter.range });
            f.push(m);
        }
        (N.gasto || []).forEach(g => f.push(g.n === 1
            ? t('sintese.p1CostOne', { cost: fmtMoney(g.total, g.cur, lang) })
            : t('sintese.p1Cost', { cost: fmtMoney(g.total, g.cur, lang), perDay: fmtMoney(g.total / g.n, g.cur, lang), n: g.n })));
        if (N.sono) f.push(N.sono.n === 1
            ? t('sintese.p1SleepOne', { h: n1(N.sono.media), defaultValue: 'Sono: {{h}} h (1 noite registada, com as sestas).' })
            : t('sintese.p1Sleep', { h: n1(N.sono.media), n: N.sono.n, defaultValue: 'Sono: {{h}} h por noite em média ({{n}} noites registadas, com as sestas).' }));
        if (N.humor) f.push(N.humor.n === 1
            ? t('sintese.p1MoodOne', { v: n1(N.humor.media), defaultValue: 'Humor: {{v}}/10 (1 registo).' })
            : t('sintese.p1Mood', { v: n1(N.humor.media), n: N.humor.n, defaultValue: 'Humor: {{v}}/10 em média ({{n}} registos).' }));
        if (N.energia) f.push(N.energia.n === 1
            ? t('sintese.p1EnergyOne', { v: n1(N.energia.media), defaultValue: 'Energia: {{v}}/10 (1 registo).' })
            : t('sintese.p1Energy', { v: n1(N.energia.media), n: N.energia.n, defaultValue: 'Energia: {{v}}/10 em média ({{n}} registos).' }));
        paragrafos.push({ id: 'numeros', lead: t('sintese.lead1', 'O período em números.'), frases: f });
    }

    // Nomes das áreas (para as listas dos parágrafos 3 e 4).
    const AREA_PT = {
        'corr:sono': 'sono e consumos', 'corr:humor': 'humor, energia e consumos', 'corr:bem': 'sono, humor e energia',
        'corr:emocoes': 'emoções negativas e autocuidado', 'corr:mg': 'quantidade em mg', 'corr:dia': 'ritmo dos consumos',
        periodo: 'este período contra o anterior', micro: 'últimas 2 semanas contra as 4 antes', semanaCons: 'consumos por dia da semana',
        emocoes: 'emoções e consumos', gatilhos: 'gatilhos e consumos', semanaEmo: 'emoções por dia da semana',
        madrugada: 'consumos de madrugada e sono', noitesCurtas: 'noites de 3h ou menos',
        autocuidado: 'autocuidado e consumos', energiaAntes: 'energia antes de consumir',
        exercicio: 'dias com exercício', sintomas: 'dias com sintomas', impacto: 'humor depois de consumir', intencao: '«correu como querias»',
    };
    const area = (a) => t(`sintese.area.${a.replace(':', '_')}`, AREA_PT[a]);
    const SELF_PT = { water: 'água suficiente', food: 'refeições nutritivas', social: 'socialização' };
    const SELF_KEY = { water: 'coach.selfCareContextWater', food: 'coach.selfCareContextFood', social: 'coach.selfCareContextSocial' };
    const WHAT_PT = { cons: 'consumos por dia', mg: 'mg por dia', sleep: 'sono', mood: 'humor', energy: 'energia' };
    const what = (w) => t(`sintese.what.${w}`, WHAT_PT[w]);
    const WHEN_PT = { '+30min': 'Meia hora', '+1h': 'Uma hora', '+2h': 'Duas horas' };
    const WHEN_ID = { '+30min': 'm30', '+1h': 'h1', '+2h': 'h2' };

    // ===== 2. O que se distingue do acaso =====
    {
        const f = [];
        const sinais = itens.filter(x => x.estado === 'sinal');
        let nIntro = 0;
        const K = sinais.length, Nt = res.nTestados;
        if (Nt === 0) f.push(t('sintese.p2NoTests', 'Ainda não há nenhuma pergunta com dados suficientes para testar.'));
        else if (K === 0) f.push(t('sintese.p2None', { N: Nt, defaultValue: 'Das {{N}} perguntas que deu para testar, nenhuma deu uma relação que se distinga do acaso.' }));
        else f.push(t(K === 1 ? 'sintese.p2IntroOne' : 'sintese.p2Intro', { N: Nt, K, defaultValue: K === 1 ? 'Das {{N}} perguntas que deu para testar, 1 distingue-se do acaso:' : 'Das {{N}} perguntas que deu para testar, {{K}} distinguem-se do acaso:' }));
        nIntro = f.length;
        const dias = (n) => t(n === 1 ? 'sintese.nDay' : 'sintese.nDays', { n, defaultValue: n === 1 ? '({{n}} dia)' : '({{n}} dias)' });
        const meta = (x, qtd) => {
            // Regra do elogio: só com meta de reduzir se diz para que lado fica.
            if (qtd ? !res.temMetaQtd : !res.temMetaFreq) return '';
            const desce = x.diff < 0; // diff = atual − anterior (ou últimos 7 − 21)
            return ' ' + (qtd
                ? t(desce ? 'sintese.towardQtyGoal' : 'sintese.awayQtyGoal', desce ? 'Vai no sentido da tua meta de quantidade.' : 'Vai no sentido contrário ao da tua meta de quantidade.')
                : t(desce ? 'coach.towardGoal' : 'coach.awayFromGoal', desce ? 'Vai no sentido da tua meta de reduzir.' : 'Vai no sentido contrário ao da tua meta de reduzir.'));
        };
        const etiquetaFeita = new Set();
        sinais.forEach(x => {
            switch (x.tipo) {
                case 'corr':
                    f.push(semPonto(t(`correlations.q.${x.q.id}.${x.rho > 0 ? 'pos' : 'neg'}`, x.rho > 0 ? x.q.pos : x.q.neg)) + ' ' + dias(x.n) + '.'
                        + (x.q.nota ? ' ' + t(`correlations.q.${x.q.id}.nota`, x.q.nota) : ''));
                    break;
                case 'periodo': {
                    const A = x.what === 'mg' ? n0(x.a) : n1(x.a), B = x.what === 'mg' ? n0(x.b) : n1(x.b);
                    const DEF = {
                        cons: 'Neste período houve em média {{a}} consumos por dia, contra {{b}} no período anterior ({{nA}} e {{nB}} dias).',
                        mg: 'Nos dias com mg medidos, a média foi {{a}} mg, contra {{b}} mg no período anterior ({{nA}} e {{nB}} dias).',
                        sleep: 'Dormiste em média {{a}} h por noite, contra {{b}} h no período anterior ({{nA}} e {{nB}} noites).',
                        mood: 'O humor médio foi {{a}}/10, contra {{b}}/10 no período anterior ({{nA}} e {{nB}} dias).',
                    };
                    f.push(t(`sintese.per_${x.what}`, { a: A, b: B, nA: x.nA, nB: x.nB, defaultValue: DEF[x.what] })
                        + (x.what === 'cons' ? meta(x, false) : x.what === 'mg' ? meta(x, true) : ''));
                    break;
                }
                case 'micro':
                    f.push(t('sintese.micro', { a: n1(x.a), b: n1(x.b), nA: x.nA, nB: x.nB, defaultValue: 'Nas últimas 2 semanas houve em média {{a}} consumos por dia, contra {{b}} nas 4 semanas antes ({{nA}} e {{nB}} dias).' }) + meta(x, false));
                    break;
                case 'semanaCons':
                    f.push(t('sintese.weekCons', { hi: diaSemana(x.hi.k), hiAvg: n1(x.hi.m), lo: diaSemana(x.lo.k), loAvg: n1(x.lo.m), n: x.n, defaultValue: 'Os dias da semana não foram todos iguais: com mais consumos em média, {{hi}} ({{hiAvg}}); com menos, {{lo}} ({{loAvg}}) — em {{n}} dias.' }));
                    break;
                case 'etiqueta': {
                    // Todas as etiquetas da mesma área e do mesmo lado numa frase só
                    // (escrita quando aparece a primeira; as outras saltam).
                    if (etiquetaFeita.has(`${x.area}:${x.diff > 0}`)) break;
                    etiquetaFeita.add(`${x.area}:${x.diff > 0}`);
                    const grupo = sinais.filter(y => y.tipo === 'etiqueta' && y.area === x.area && (y.diff > 0) === (x.diff > 0));
                    const nome = (y) => y.area === 'emocoes' ? emotionLabel(y.label, en ? 'en' : 'pt') : (en ? (TRIGGER_EN[y.label] || y.label) : y.label);
                    const lista = grupo.map(y => `«${nome(y)}» (${y.diff > 0 ? '+' : '−'}${n1(Math.abs(y.diff))})`).join(', ');
                    const mais = x.diff > 0;
                    f.push(x.area === 'emocoes'
                        ? t(mais ? 'sintese.emotionsMore' : 'sintese.emotionsLess', { list: lista, defaultValue: mais
                            ? 'Nos dias com {{list}} houve mais consumos do que em dias com um número parecido de emoções registadas (consumos por dia a mais).'
                            : 'Nos dias com {{list}} houve menos consumos do que em dias com um número parecido de emoções registadas (consumos por dia a menos).' })
                        : t(mais ? 'sintese.triggersMore' : 'sintese.triggersLess', { list: lista, defaultValue: mais
                            ? 'Nos dias com o gatilho {{list}} houve mais consumos do que em dias com um número parecido de gatilhos registados.'
                            : 'Nos dias com o gatilho {{list}} houve menos consumos do que em dias com um número parecido de gatilhos registados.' }));
                    break;
                }
                case 'semanaEmo':
                    f.push(t('sintese.weekEmo', { hi: diaSemana(x.hi.k), hiPct: n0(x.hi.m * 100), lo: diaSemana(x.lo.k), loPct: n0(x.lo.m * 100), defaultValue: 'A parte de emoções positivas mudou com o dia da semana mais do que o acaso costuma dar: de {{hiPct}}% ({{hi}}) a {{loPct}}% ({{lo}}).' }));
                    break;
                case 'grupo': {
                    const DEF = {
                        exercicio_cons: 'Nos dias com exercício houve em média {{a}} consumos, contra {{b}} nos outros dias com registo de bem-estar ({{nA}} e {{nB}} dias).',
                        exercicio_mood: 'Nos dias com exercício o humor médio foi {{a}}/10, contra {{b}}/10 nos outros ({{nA}} e {{nB}} dias).',
                        exercicio_energy: 'Nos dias com exercício a energia média foi {{a}}/10, contra {{b}}/10 nos outros ({{nA}} e {{nB}} dias).',
                        sintomas_cons: 'Nos dias com sintomas registados houve em média {{a}} consumos, contra {{b}} nos outros dias com registo de bem-estar ({{nA}} e {{nB}} dias).',
                        sintomas_mood: 'Nos dias com sintomas registados o humor médio foi {{a}}/10, contra {{b}}/10 nos outros ({{nA}} e {{nB}} dias).',
                    };
                    const k = `${x.area}_${x.what}`;
                    f.push(t(`sintese.${k}`, { a: n1(x.a), b: n1(x.b), nA: x.nA, nB: x.nB, defaultValue: DEF[k] }));
                    break;
                }
                case 'impacto':
                    f.push(t('sintese.impact', {
                        when: t(`sintese.when.${WHEN_ID[x.when]}`, WHEN_PT[x.when]), d: n1(Math.abs(x.diff)),
                        dir: x.diff > 0 ? t('sintese.higher', 'mais alto') : t('sintese.lower', 'mais baixo'), nA: x.nA, nB: x.nB,
                        defaultValue: '{{when}} depois de consumir, o humor registado foi em média {{d}} pontos {{dir}} do que na hora do consumo ({{nA}} e {{nB}} registos).',
                    }));
                    break;
                case 'como':
                    f.push(t('sintese.how', { label: howLabel(t, x.key), a: x.a, b: x.b, c: x.c, d: x.d, defaultValue: 'Nos consumos marcados «{{label}}», «correu como querias» teve «sim» em {{a}} de {{b}}, contra {{c}} de {{d}} nos outros consumos com «Como?» respondido.' }));
                    break;
                case 'via':
                    f.push(t('sintese.route', { label: t(`substances.route.${x.key}`, ROUTE_PT[x.key]), a: x.a, b: x.b, c: x.c, d: x.d, defaultValue: 'Pela via «{{label}}», «correu como querias» teve «sim» em {{a}} de {{b}}, contra {{c}} de {{d}} pelas outras vias.' }));
                    break;
                case 'madrugada':
                    f.push(t('sintese.lateSleep', { a: n0(x.a * 100), b: n0(x.b * 100), nA: x.nA, nB: x.nB, defaultValue: 'Nos dias com consumos entre as 00h e as 06h, {{a}}% tinham menos de 6h de sono registado; nos outros dias com consumo, {{b}}% ({{nA}} e {{nB}} dias).' }));
                    break;
                case 'noitesCurtas': {
                    const DEF = {
                        cons: 'Nos dias com uma noite de 3h ou menos registada houve em média {{a}} consumos, contra {{b}} nos dias com mais sono registado ({{nA}} e {{nB}} dias).',
                        mood: 'Nos dias com uma noite de 3h ou menos registada o humor médio foi {{a}}/10, contra {{b}}/10 nos dias com mais sono ({{nA}} e {{nB}} dias).',
                        energy: 'Nos dias com uma noite de 3h ou menos registada a energia média foi {{a}}/10, contra {{b}}/10 nos dias com mais sono ({{nA}} e {{nB}} dias).',
                    };
                    f.push(t(`sintese.shortNight_${x.what}`, { a: n1(x.a), b: n1(x.b), nA: x.nA, nB: x.nB, defaultValue: DEF[x.what] }));
                    break;
                }
                case 'autocuidado':
                    f.push(t('sintese.selfCare', { area: t(SELF_KEY[x.key], SELF_PT[x.key]), a: n1(x.a), b: n1(x.b), nA: x.nA, nB: x.nB, defaultValue: 'Nos dias com «{{area}}» houve em média {{a}} consumos, contra {{b}} nos outros dias com registo de bem-estar ({{nA}} e {{nB}} dias).' }));
                    break;
                case 'energiaAntes':
                    f.push(t('sintese.energyBefore', { a: n0(x.a * 100), b: n0(x.b * 100), nA: x.nA, nB: x.nB, defaultValue: 'No registo logo antes de consumir, a energia estava baixa (menos de 4) em {{a}}% das vezes; nos outros registos, em {{b}}% ({{nA}} e {{nB}} registos).' }));
                    break;
                default: break;
            }
        });
        const achados = f.slice(nIntro);
        const rodape = sinais.some(x => x.tipo !== 'periodo' && x.tipo !== 'micro') ? t('sintese.notCause', 'Andarem juntas não quer dizer que uma cause a outra, nem diz qual dos lados é melhor.') : null;
        if (rodape) f.push(rodape);
        paragrafos.push({ id: 'sinal', lead: t('sintese.lead2', 'O que se distingue do acaso.'), frases: f, intro: f.slice(0, nIntro).join(' '), achados, rodape });
    }

    // ===== 3. O que não se distingue do acaso =====
    {
        const porArea = AREAS.map(a => ({ a, k: itens.filter(x => x.area === a && x.estado === 'acaso').length })).filter(x => x.k > 0);
        if (porArea.length) {
            const lista = porArea.map(x => `${area(x.a)} (${x.k})`).join(', ');
            paragrafos.push({
                id: 'acaso', lead: t('sintese.lead3', 'O que não se distingue do acaso.'),
                chips: porArea.map(x => ({ label: area(x.a), k: x.k })),
                frases: [
                    t('sintese.p3', { list: lista, defaultValue: 'Testámos e não se distinguiu do acaso (entre parênteses, quantas perguntas): {{list}}.' }),
                    t('sintese.p3Help', 'Isto não quer dizer que não haja ligação — quer dizer que, com estes dias, não se vê.'),
                ],
            });
        }
    }

    // ===== 4. O que ainda não dá para saber =====
    {
        const partes = [];
        // As Correlações juntam-se num só item (senão eram seis frases iguais).
        const corrPoucos = itens.filter(x => x.tipo === 'corr' && x.estado === 'poucos');
        if (corrPoucos.length) {
            const nCorr = itens.filter(x => x.tipo === 'corr').length;
            const areasC = [...new Set(corrPoucos.map(x => x.area))].map(area).join(', ');
            const max = Math.max(...corrPoucos.map(y => y.n));
            partes.push(corrPoucos.length === nCorr
                ? t('sintese.fewCorrAll', { k: nCorr, min: MIN_CORRELATION_N, max, defaultValue: 'as {{k}} perguntas das Correlações: cada uma precisa de {{min}} dias com os dois valores registados, e por agora há no máximo {{max}}' })
                : t('sintese.fewCorr', { k: corrPoucos.length, areas: areasC, min: MIN_CORRELATION_N, max, defaultValue: '{{k}} perguntas das Correlações ({{areas}}): cada uma precisa de {{min}} dias com os dois valores registados, e por agora há no máximo {{max}}' }));
        }
        AREAS.forEach(a => {
            const poucos = itens.filter(x => x.area === a && x.estado === 'poucos');
            const planos = itens.filter(x => x.area === a && x.estado === 'plano');
            if (planos.length) partes.push(t('sintese.fewFlat', { area: area(a), k: planos.length, defaultValue: '{{area}} ({{k}}): um dos valores foi sempre igual, por isso não há ligação para medir' }));
            if (!poucos.length) return;
            const x = poucos[0];
            switch (x.tipo) {
                case 'corr': break; // já dito acima, num só item
                case 'periodo':
                    if (x.semana) partes.push(t('sintese.fewWeekVsWeek', 'esta semana contra a anterior: 7 dias de cada lado não chegam para saber (escolhe Mês)'));
                    else poucos.forEach(y => partes.push(t('sintese.fewPer', { what: what(y.what), min: BLOCK_MIN_SIDE, total: BLOCK_MIN_TOTAL, nA: y.nA, nB: y.nB, defaultValue: '{{what}} contra o período anterior: são precisos {{min}} dias de cada lado e {{total}} no total (há {{nA}} e {{nB}})' })));
                    break;
                case 'micro':
                    partes.push(t('sintese.fewMicro', { min: BLOCK_MIN_SIDE, total: BLOCK_MIN_TOTAL, nA: x.nA, nB: x.nB, defaultValue: 'últimas 2 semanas contra as 4 antes: são precisos {{min}} dias de cada lado e {{total}} no total (há {{nA}} e {{nB}})' }));
                    break;
                case 'semanaCons':
                    partes.push(t('sintese.fewWeekCons', { min: MIN_DIAS_SEMANA, n: x.n, defaultValue: 'consumos por dia da semana: são precisos {{min}} dias de cada dia da semana (há {{n}} dias no período)' }));
                    break;
                case 'etiqueta':
                    partes.push(t('sintese.fewLabels', { area: area(a), k: x.k, min: MIN_PER_WINDOW, defaultValue: '{{area}}: {{k}} com poucos dias (cada uma precisa de {{min}} dias com ela e {{min}} sem)' }));
                    break;
                case 'semanaEmo':
                    partes.push(x.k === 0
                        ? t('sintese.fewWeekEmoNone', { min: MIN_PER_WINDOW, defaultValue: 'emoções por dia da semana: são precisos {{min}} registos com emoções em pelo menos dois dias da semana (por agora nenhum chega lá)' })
                        : t('sintese.fewWeekEmo', { min: MIN_PER_WINDOW, k: x.k, defaultValue: 'emoções por dia da semana: são precisos {{min}} registos com emoções em pelo menos dois dias da semana (por agora só {{k}} chega lá)' }));
                    break;
                case 'grupo':
                    partes.push(t('sintese.fewGroup', { area: area(a), min: MIN_PER_WINDOW, nA: x.nA, nB: x.nB, defaultValue: '{{area}}: são precisos {{min}} dias com e {{min}} sem (há {{nA}} e {{nB}})' }));
                    break;
                case 'impacto':
                    partes.push(t('sintese.fewImpact', { min: MIN_PER_WINDOW, defaultValue: 'humor depois de consumir: são precisos {{min}} registos de humor na hora do consumo e {{min}} em cada momento depois' }));
                    break;
                case 'madrugada':
                    partes.push(t('sintese.fewLateSleep', { min: MIN_PER_WINDOW, nA: x.nA, nB: x.nB, defaultValue: 'consumos de madrugada e sono: são precisos {{min}} dias com e {{min}} sem, com sono registado (há {{nA}} e {{nB}})' }));
                    break;
                case 'noitesCurtas':
                    partes.push(t('sintese.fewShortNight', { min: MIN_PER_WINDOW, nA: x.nA, nB: x.nB, defaultValue: 'noites de 3h ou menos: são precisas {{min}} dessas noites e {{min}} das outras, registadas (há {{nA}} e {{nB}})' }));
                    break;
                case 'autocuidado':
                    partes.push(t('sintese.fewSelfCare', { min: MIN_PER_WINDOW, nA: x.nA, nB: x.nB, defaultValue: 'autocuidado e consumos: são precisos {{min}} dias com e {{min}} sem (há {{nA}} e {{nB}})' }));
                    break;
                case 'energiaAntes':
                    partes.push(t('sintese.fewEnergyBefore', { min: MIN_PER_WINDOW, nA: x.nA, nB: x.nB, defaultValue: 'energia antes de consumir: são precisos {{min}} registos de cada lado (há {{nA}} e {{nB}})' }));
                    break;
                case 'como':
                    partes.push(t('sintese.fewIntent', { k: x.k, min: MIN_PER_WINDOW, defaultValue: '«correu como querias»: {{k}} respostas do «Como?» ou vias com menos de {{min}} consumos avaliados de cada lado' }));
                    break;
                default: break;
            }
        });
        if (!N.mg) partes.push(t('sintese.noMg', 'quantidade em mg: não há dias com mg medidos neste período (a app não estima mg)'));
        if (partes.length) {
            paragrafos.push({
                id: 'naosei', lead: t('sintese.lead4', 'O que ainda não dá para saber.'),
                itens: partes,
                frases: [t('sintese.p4', { list: partes.join('; '), defaultValue: 'Ainda faltam dados para: {{list}}.' })],
            });
        }
    }

    // ===== 5. A nota honesta das muitas perguntas =====
    if (res.nTestados > 0) {
        const e = res.nTestados / 20;
        const f = [t('sintese.p5', { N: res.nTestados, e: n1(e), defaultValue: 'Fizemos {{N}} perguntas. Mesmo que nada estivesse ligado a nada, seria de esperar que mais ou menos {{e}} parecessem reais só por acaso (1 em cada 20). Por isso, uma relação sozinha é uma pista, não uma conclusão.' })];
        if (res.nSinal > 0 && res.nSinal <= Math.max(1, Math.round(e))) f.push(t('sintese.p5Few', { K: res.nSinal, defaultValue: 'Encontrámos {{K}} — mais ou menos o que o acaso daria sozinho.' }));
        paragrafos.push({ id: 'nota', lead: t('sintese.lead5', 'Uma nota honesta.'), frases: f });
    }

    return paragrafos;
}
