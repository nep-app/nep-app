// ===== O HUMOR E OS CONSUMOS: DUAS PERGUNTAS QUE SERVEM A QUALQUER RITMO =====
// Usado pelo separador Impacto e pela Reflexão Geral (as mesmas contas nos dois).
//
// 1. moodSinceLast — «antes e depois» não serve a quem consome de 2 em 2 horas: o
//    depois de um consumo é o antes do seguinte. Aqui cada registo de humor conta
//    UMA vez, pelas horas que passaram desde o último consumo, e o corte entre
//    «logo a seguir» e «mais tarde» é o meio dos tempos da própria pessoa.
// 2. beforeMoreUse — o que veio antes dos dias com mais consumos. Quem tem dias
//    sem consumos compara com esses; quem consome todos os dias compara os dias
//    acima do seu habitual com os outros.

import { safeToISODate } from './helpers';
import { temValor, diaMais } from './correlationQuestions';
import { signFlipPermutation, spearmanPermutation, MIN_PER_WINDOW, MIN_PAIR_DAYS } from './stats';

const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const dayOf = (x) => x.date || safeToISODate(x.timestamp);
const HOUR = 3600000;
const MAX_GAP_H = 12; // para lá disto quase sempre houve sono pelo meio por registar

// Mais tempo desde o último consumo calha muitas vezes mais tarde no dia, e o
// humor de cada pessoa tem o seu jeito ao longo do dia. Sem isto, um humor que
// sobe à noite passava por «efeito» do tempo desde o consumo (medido com dados
// inventados: 41% a 92% de falsos alarmes). Aqui, dentro de cada dia, tira-se ao
// humor e ao lado do corte a parte que anda com a hora (uma curva simples), e só
// o que sobra é que se compara. Um valor por dia: a soma de «sobra do lado ×
// sobra do humor»; é nesses que se trocam os sinais.
function sameDayScores(recs, cut) {
    const groups = {};
    recs.forEach(r => { (groups[r.day] = groups[r.day] || []).push(r); });
    const days = Object.keys(groups).sort().map(d => groups[d]).filter(g => g.length >= 2);
    // Colunas: hora, hora², depois do corte (0/1), humor — menos a média do dia.
    const rows = days.map(g => {
        const v = g.map(r => { const h = (r.hour - 15) / 10; return [h, h * h, r.gap > cut ? 1 : 0, r.mood]; });
        const m = [0, 1, 2, 3].map(j => mean(v.map(x => x[j])));
        return v.map(x => x.map((c, j) => c - m[j]));
    });
    const all = rows.flat();
    // Tirar a parte da coluna `from` às colunas seguintes, uma de cada vez.
    [0, 1].forEach(from => {
        const ss = all.reduce((s, x) => s + x[from] * x[from], 0);
        if (ss < 1e-6) return;
        for (let j = from + 1; j < 4; j++) {
            const f = all.reduce((s, x) => s + x[from] * x[j], 0) / ss;
            all.forEach(x => { x[j] -= f * x[from]; });
        }
    });
    const size = all.reduce((s, x) => s + x[2] * x[2], 0);
    if (size < 1e-6) return null;
    const scores = rows.map(g => g.reduce((s, x) => s + x[2] * x[3], 0)).filter(v => Math.abs(v) > 1e-12);
    return { scores, effect: scores.reduce((s, v) => s + v, 0) / size };
}

// Devolve { state: 'none'|'few'|'chance'|'signal', cut (minutos), early, late,
// diff, p, nDays, nRecords }. early/late: humor médio de cada lado, comparado
// dentro dos mesmos dias e já sem o jeito que o humor tem ao longo do dia.
export function moodSinceLast({ consumptions = [], wellbeing = [], cycles = [] }) {
    const times = (arr) => arr.map(x => new Date(x.timestamp).getTime()).filter(Number.isFinite).sort((a, b) => a - b);
    const uses = times(consumptions), wakes = times(cycles);
    const lastBefore = (arr, t) => {
        let lo = 0, hi = arr.length;
        while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] <= t) lo = m + 1; else hi = m; }
        return lo ? arr[lo - 1] : null;
    };
    const recs = [];
    wellbeing.forEach(w => {
        const t = new Date(w.timestamp).getTime(), day = dayOf(w);
        if (!Number.isFinite(t) || !day || !temValor(w.mood)) return;
        const use = lastBefore(uses, t);
        if (use == null) return;
        const gap = (t - use) / HOUR, wake = lastBefore(wakes, t);
        // Acordou entretanto: o humor já vem do sono, não do tempo desde o consumo.
        if (gap > MAX_GAP_H || (wake != null && wake > use)) return;
        // Hora do dia, com a madrugada a seguir à meia-noite (24h, 25h…).
        const dt = new Date(t), h = dt.getHours() + dt.getMinutes() / 60;
        recs.push({ day, gap: gap * 60, hour: h < 6 ? h + 24 : h, mood: parseFloat(w.mood) });
    });
    if (!recs.length) return { state: 'none', nDays: 0, nRecords: 0 };
    // O corte: o meio dos tempos da pessoa, arredondado a um número que se diga
    // (5 em 5 minutos até 1 hora, depois de 15 em 15).
    const gaps = recs.map(r => r.gap).sort((a, b) => a - b);
    const mid = gaps[Math.floor(gaps.length / 2)];
    const step = mid <= 60 ? 5 : 15;
    const cut = Math.max(step, Math.round(mid / step) * step);
    // Dias com registos dos dois lados do corte: só esses comparam.
    const byDay = {};
    recs.forEach(r => { const d = (byDay[r.day] = byDay[r.day] || [0, 0]); d[r.gap > cut ? 1 : 0]++; });
    const nDays = Object.values(byDay).filter(d => d[0] && d[1]).length;
    const base = { cut, nDays, nRecords: recs.length };
    if (nDays < MIN_PAIR_DAYS) return { ...base, state: 'few' };
    const same = sameDayScores(recs, cut);
    const r = same && signFlipPermutation(same.scores);
    if (!r || r.p == null) return { ...base, state: 'few' };
    // A média de todos os registos, repartida pelos dois lados.
    const all = mean(recs.map(x => x.mood)), share = recs.filter(x => x.gap > cut).length / recs.length;
    return { ...base, state: r.p < 0.05 ? 'signal' : 'chance', early: all - share * same.effect, late: all + (1 - share) * same.effect, diff: same.effect, p: r.p, b: r.b, m: r.m };
}

// Devolve { mode: 'zero'|'usual', usual, rows: [{ key: 'sleep'|'mood', more:{k,n},
// less:{k,n}, state: 'few'|'flat'|'chance'|'signal', p }] }.
// `known`: os dias que contam (com algum registo, sem hoje, sem atípicos).
export function beforeMoreUse({ consumptions = [], wellbeing = [], cycles = [], today }) {
    const cons = {}, sleep = {}, moods = {}, known = new Set();
    consumptions.forEach(c => { const d = dayOf(c); if (d) { cons[d] = (cons[d] || 0) + 1; known.add(d); } });
    cycles.forEach(c => { const d = dayOf(c); if (!d) return; known.add(d); if (temValor(c.sleep) && !(d in sleep)) sleep[d] = parseFloat(c.sleep); });
    wellbeing.forEach(w => { const d = dayOf(w); if (!d) return; known.add(d); if (temValor(w.mood)) (moods[d] = moods[d] || []).push(parseFloat(w.mood)); });
    const days = [...known].filter(d => d !== today).sort();
    if (days.length < 2 * MIN_PER_WINDOW) return { mode: 'usual', usual: null, rows: [], nDays: days.length };
    const mood = (d) => (moods[d] ? mean(moods[d]) : null);
    const facts = {
        // Noite curta: 5 h ou menos, nas duas noites. Sono 0 («não dormi») conta.
        sleep: (d) => { const a = sleep[diaMais(d, -1)], b = sleep[diaMais(d, -2)]; return a == null || b == null ? null : (a <= 5 && b <= 5 ? 1 : 0); },
        // Mais de 1 ponto abaixo, de anteontem para ontem.
        mood: (d) => { const a = mood(diaMais(d, -1)), b = mood(diaMais(d, -2)); return a == null || b == null ? null : (b - a > 1 ? 1 : 0); },
    };
    const zeroDays = days.filter(d => !cons[d]);
    const mode = zeroDays.length >= MIN_PER_WINDOW && zeroDays.filter(d => facts.sleep(d) != null || facts.mood(d) != null).length >= MIN_PER_WINDOW ? 'zero' : 'usual';
    const counts = days.map(d => cons[d] || 0).sort((a, b) => a - b);
    const usual = counts[Math.floor(counts.length / 2)];
    const isMore = (d) => (mode === 'zero' ? (cons[d] || 0) > 0 : (cons[d] || 0) > usual);
    const rows = ['sleep', 'mood'].map(key => {
        const use = days.filter(d => facts[key](d) != null);
        const xs = use.map(facts[key]), ys = use.map(d => (isMore(d) ? 1 : 0));
        const side = (v) => { const g = xs.filter((_, i) => ys[i] === v); return { k: g.filter(Boolean).length, n: g.length }; };
        const more = side(1), less = side(0), row = { key, more, less };
        if (more.n < MIN_PER_WINDOW || less.n < MIN_PER_WINDOW) return { ...row, state: 'few' };
        // Dias seguidos parecem-se: deslocamento circular, como nas Correlações.
        const r = spearmanPermutation(xs, ys);
        if (r.p == null) return { ...row, state: r.m ? 'flat' : more.k + less.k === 0 || more.k + less.k === xs.length ? 'flat' : 'few' };
        return { ...row, state: r.p < 0.05 ? 'signal' : 'chance', p: r.p };
    });
    return { mode, usual, rows, nDays: days.length };
}
