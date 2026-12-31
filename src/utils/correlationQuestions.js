// ===== AS PERGUNTAS DAS CORRELAÇÕES (partilhadas) =====
// Saiu de src/views/analyses/AnalysesCorrelacoesTab.jsx para a Reflexão Geral
// poder fazer EXATAMENTE as mesmas perguntas, com os mesmos dias, o mesmo
// teste e o mesmo mínimo. Mudar aqui muda nos dois sítios.
//
// ⛔ ORDEM FIXA (linha vermelha do CLAUDE.md): a lista PERGUNTAS é mostrada e
// lida exatamente por esta ordem. NUNCA ordenar por |ρ|.

import { MIN_CORRELATION_N } from '../services/analyticsService';
import { getEmotionCategory } from '../constants/emotions';
import { safeToISODate, napMinutesByDay } from './helpers';
import { spearmanPermutation } from './stats';

export { MIN_CORRELATION_N };

// ⚠️ ZERO NÃO É VAZIO. "Não dormi" é sleep: 0 e humor/energia 0 também são
// respostas. Só falta o valor quando não existe (null/undefined) ou vem vazio.
export const temValor = (v) => v != null && v !== '' && !isNaN(parseFloat(v));

// Chave local 'YYYY-MM-DD' do dia a seguir (ou `n` dias depois). Ao meio-dia
// para não tropeçar na mudança de hora; safeToISODate devolve o dia LOCAL
// (nunca toISOString). Assim "o dia seguinte" é o dia de CALENDÁRIO seguinte —
// se não houver registos nesse dia, não há par (antes usava-se a próxima data
// com dados, e um buraco de uma semana passava por "amanhã").
export const diaMais = (key, n) => {
    if (!key) return null;
    if (!n) return key;
    const d = new Date(key + 'T12:00:00');
    if (isNaN(d)) return null;
    d.setDate(d.getDate() + n);
    return safeToISODate(d);
};

// Hora "HH:MM" → minutos, com a madrugada (00:00–17:59) contada a seguir à
// meia-noite (24:00–41:59): deitar à 01:00 é MAIS TARDE do que às 23:00.
export const horaDeitarEmMinutos = (s) => {
    if (typeof s !== 'string') return null;
    const [h, m] = s.split(':').map(Number);
    if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
    return h * 60 + m + (h >= 0 && h < 18 ? 1440 : 0);
};

// Grupos, pela ordem em que aparecem na lista.
export const GRUPOS = [
    { id: 'sono', label: 'Sono e consumos' },
    { id: 'humor', label: 'Humor e energia' },
    { id: 'bem', label: 'Sono e bem-estar' },
    { id: 'emocoes', label: 'Emoções e autocuidado' },
    { id: 'mg', label: 'Quantidade (mg)' },
    { id: 'dia', label: 'Ritmo dos consumos' },
];

// As variáveis por dia (para as médias que aparecem por baixo da resposta).
// fmt: 'h1' horas com 1 casa, 'n1' número com 1 casa, 'n0' inteiro,
// 'hhmm' minutos → HH:MM, 'hdec' horas decimais → HH:MM.
export const VARS = {
    sleep: { label: 'sono', unit: ' h', fmt: 'n1' },
    cons: { label: 'consumos', unit: '/dia', fmt: 'n1' },
    mood: { label: 'humor', unit: '/10', fmt: 'n1' },
    energy: { label: 'energia', unit: '/10', fmt: 'n1' },
    awake: { label: 'horas sem dormir', unit: ' h', fmt: 'n1' },
    mg: { label: 'mg', unit: '/dia', fmt: 'n0' },
    negPct: { label: 'emoções negativas', unit: '%', fmt: 'n0' },
    selfCare: { label: 'autocuidado', unit: '/4', fmt: 'n1' },
    triggers: { label: 'gatilhos', unit: '/dia', fmt: 'n1' },
    interval: { label: 'tempo entre consumos', unit: ' h', fmt: 'n1' },
    firstHour: { label: '1.º consumo', unit: '', fmt: 'hdec' },
    consManha: { label: 'consumos de manhã', unit: '/dia', fmt: 'n1' },
    consTarde: { label: 'consumos à tarde', unit: '/dia', fmt: 'n1' },
    consNoite: { label: 'consumos à noite', unit: '/dia', fmt: 'n1' },
};

// ===== AS PERGUNTAS (ORDEM FIXA — ver o aviso lá em cima) =====
// x e y: [variável, desfasamento em dias]. O par do dia D junta x de D com y
// de D + desfasamento (dia de CALENDÁRIO). O ciclo do dia D é o dia em que se
// ACORDA: o sono/hora de deitar guardados em D são a noite de D-1 para D. Por
// isso "sono → consumos nesse dia" é [sleep,0]→[cons,0], e "consumos → sono
// nessa noite" é [cons,0]→[sleep,1].
// pos/neg: a frase quando ρ > 0 / ρ < 0 — só DESCRIÇÃO ("nos dias com…,
// houve…"), nunca causa ("faz", "aumenta", "por causa de"), nunca juízo.
//
// Saíram em relação à versão antiga:
// - "Consumo → Sono Amanhã": depois das correções de datas era a MESMA conta
//   que "Consumo → Sono" (consumo de D com a noite D→D+1). Duplicado.
// - "Sono → Humor amanhã": juntava o sono da noite D-1→D com o humor de D+1
//   (dois dias depois) — o mesmo engano de datas já corrigido no resto; certo,
//   ficava igual a "Sono → humor nesse dia". Duplicado.
// - "Emoções Negativas → Dosagem": a mesma conta que "Dosagem → Emoções
//   Negativas" com os eixos trocados (o mesmo dia; ρ é simétrico). Duplicado.
// - "Eficácia de Estratégias": comparava "4/4 áreas de autocuidado" com "0/4",
//   mas lia `food`/`social` com parseInt(true) = NaN, por isso o 4/4 nunca
//   acontecia; e chamava "redução" à diferença (juízo de direção). A pergunta
//   "Consumos → autocuidado" cobre a mesma relação, com teste.
// - "Intervalos «Seguros»": a palavra "seguros" julga; fica a pergunta
//   "Tempo entre consumos → total do dia", com teste.
// - Gatilhos compostos, antecedentes, satisfação e tendência semanal de mg:
//   eram calculados mas nunca mostrados. Saíram (contas a mais no telemóvel).
export const PERGUNTAS = [
    { id: 'sleepToCons', g: 'sono', x: ['sleep', 0], y: ['cons', 0],
        label: 'Horas de sono → consumos no dia a seguir',
        pos: 'Depois de noites com mais horas de sono, houve mais consumos no dia em que acordaste.',
        neg: 'Depois de noites com mais horas de sono, houve menos consumos no dia em que acordaste.',
        nota: 'Em parte isto é aritmética: mais horas a dormir deixam menos horas do dia para consumir.' },
    { id: 'consToSleep', g: 'sono', x: ['cons', 0], y: ['sleep', 1],
        label: 'Consumos de um dia → horas de sono nessa noite',
        pos: 'Nos dias com mais consumos, a noite a seguir teve mais horas de sono.',
        neg: 'Nos dias com mais consumos, a noite a seguir teve menos horas de sono.' },
    // "Horas acordada" (desde que acordaste até te deitares) em vez da hora
    // do relógio: deitar às 19h depois de uma noite em claro não é "cedo".
    // A hora do relógio (com a volta às 18h) lia as diretas ao contrário.
    { id: 'awakeToCons', g: 'sono', x: ['awake', 0], y: ['cons', 0],
        label: 'Horas sem dormir até te deitares → consumos no dia em que acordaste',
        pos: 'Depois de ficares mais horas sem dormir, houve mais consumos no dia em que acordaste.',
        neg: 'Depois de ficares mais horas sem dormir, houve menos consumos no dia em que acordaste.' },
    { id: 'consToAwake', g: 'sono', x: ['cons', 0], y: ['awake', 1],
        label: 'Consumos de um dia → horas sem dormir até te deitares',
        pos: 'Nos dias com mais consumos, ficaste mais horas sem dormir até te deitares.',
        neg: 'Nos dias com mais consumos, ficaste menos horas sem dormir até te deitares.',
        nota: 'Em parte isto é aritmética: mais horas sem dormir dão mais tempo para consumir.' },

    { id: 'consMood', g: 'humor', x: ['cons', 0], y: ['mood', 0],
        label: 'Consumos → humor no mesmo dia',
        pos: 'Nos dias com mais consumos, o humor registado foi mais alto.',
        neg: 'Nos dias com mais consumos, o humor registado foi mais baixo.' },
    { id: 'consEnergy', g: 'humor', x: ['cons', 0], y: ['energy', 0],
        label: 'Consumos → energia no mesmo dia',
        pos: 'Nos dias com mais consumos, a energia registada foi mais alta.',
        neg: 'Nos dias com mais consumos, a energia registada foi mais baixa.' },
    { id: 'moodToNextCons', g: 'humor', x: ['mood', 0], y: ['cons', 1],
        label: 'Humor de um dia → consumos no dia seguinte',
        pos: 'Depois de dias com humor mais alto, houve mais consumos no dia seguinte.',
        neg: 'Depois de dias com humor mais alto, houve menos consumos no dia seguinte.' },
    { id: 'energyToNextCons', g: 'humor', x: ['energy', 0], y: ['cons', 1],
        label: 'Energia de um dia → consumos no dia seguinte',
        pos: 'Depois de dias com energia mais alta, houve mais consumos no dia seguinte.',
        neg: 'Depois de dias com energia mais alta, houve menos consumos no dia seguinte.' },
    { id: 'consToNextMood', g: 'humor', x: ['cons', 0], y: ['mood', 1],
        label: 'Consumos de um dia → humor no dia seguinte',
        pos: 'Nos dias com mais consumos, o humor do dia seguinte foi mais alto.',
        neg: 'Nos dias com mais consumos, o humor do dia seguinte foi mais baixo.' },
    { id: 'consToNextEnergy', g: 'humor', x: ['cons', 0], y: ['energy', 1],
        label: 'Consumos de um dia → energia no dia seguinte',
        pos: 'Nos dias com mais consumos, a energia do dia seguinte foi mais alta.',
        neg: 'Nos dias com mais consumos, a energia do dia seguinte foi mais baixa.' },

    { id: 'sleepMood', g: 'bem', x: ['sleep', 0], y: ['mood', 0],
        label: 'Horas de sono → humor nesse dia',
        pos: 'Depois de noites com mais horas de sono, o humor desse dia foi mais alto.',
        neg: 'Depois de noites com mais horas de sono, o humor desse dia foi mais baixo.' },
    { id: 'awakeMood', g: 'bem', x: ['awake', 0], y: ['mood', 0],
        label: 'Horas sem dormir até te deitares → humor no dia em que acordaste',
        pos: 'Depois de ficares mais horas sem dormir, o humor do dia em que acordaste foi mais alto.',
        neg: 'Depois de ficares mais horas sem dormir, o humor do dia em que acordaste foi mais baixo.' },
    { id: 'awakeEnergy', g: 'bem', x: ['awake', 0], y: ['energy', 0],
        label: 'Horas sem dormir até te deitares → energia no dia em que acordaste',
        pos: 'Depois de ficares mais horas sem dormir, a energia do dia em que acordaste foi mais alta.',
        neg: 'Depois de ficares mais horas sem dormir, a energia do dia em que acordaste foi mais baixa.' },

    { id: 'consNegEmotions', g: 'emocoes', x: ['cons', 0], y: ['negPct', 0],
        label: 'Consumos → emoções negativas no mesmo dia',
        pos: 'Nos dias com mais consumos, uma parte maior das emoções registadas foi negativa.',
        neg: 'Nos dias com mais consumos, uma parte menor das emoções registadas foi negativa.' },
    { id: 'consSelfCare', g: 'emocoes', x: ['cons', 0], y: ['selfCare', 0],
        label: 'Consumos → autocuidado no mesmo dia',
        pos: 'Nos dias com mais consumos, registaste mais áreas de autocuidado.',
        neg: 'Nos dias com mais consumos, registaste menos áreas de autocuidado.' },

    { id: 'mgSleep', g: 'mg', x: ['mg', 0], y: ['sleep', 1],
        label: 'mg de um dia → horas de sono nessa noite',
        pos: 'Nos dias com mais mg, a noite a seguir teve mais horas de sono.',
        neg: 'Nos dias com mais mg, a noite a seguir teve menos horas de sono.' },
    { id: 'mgMood', g: 'mg', x: ['mg', 0], y: ['mood', 0],
        label: 'mg → humor no mesmo dia',
        pos: 'Nos dias com mais mg, o humor registado foi mais alto.',
        neg: 'Nos dias com mais mg, o humor registado foi mais baixo.' },
    { id: 'mgEnergy', g: 'mg', x: ['mg', 0], y: ['energy', 0],
        label: 'mg → energia no mesmo dia',
        pos: 'Nos dias com mais mg, a energia registada foi mais alta.',
        neg: 'Nos dias com mais mg, a energia registada foi mais baixa.' },
    { id: 'mgNegEmotions', g: 'mg', x: ['mg', 0], y: ['negPct', 0],
        label: 'mg → emoções negativas no mesmo dia',
        pos: 'Nos dias com mais mg, uma parte maior das emoções registadas foi negativa.',
        neg: 'Nos dias com mais mg, uma parte menor das emoções registadas foi negativa.' },
    { id: 'mgSelfCare', g: 'mg', x: ['mg', 0], y: ['selfCare', 0],
        label: 'mg → autocuidado no mesmo dia',
        pos: 'Nos dias com mais mg, registaste mais áreas de autocuidado.',
        neg: 'Nos dias com mais mg, registaste menos áreas de autocuidado.' },
    { id: 'triggersMg', g: 'mg', x: ['triggers', 0], y: ['mg', 0],
        label: 'Gatilhos registados → mg nesse dia',
        pos: 'Nos dias com mais gatilhos registados, houve mais mg.',
        neg: 'Nos dias com mais gatilhos registados, houve menos mg.' },
    { id: 'intervalMg', g: 'mg', x: ['interval', 0], y: ['mg', 0],
        label: 'Tempo entre consumos → mg nesse dia',
        pos: 'Nos dias com mais tempo entre consumos, houve mais mg.',
        neg: 'Nos dias com mais tempo entre consumos, houve menos mg.' },

    { id: 'consAutocorr', g: 'dia', x: ['cons', 0], y: ['cons', 1],
        label: 'Consumos de um dia → consumos no dia seguinte',
        pos: 'Depois de dias com mais consumos, o dia seguinte também teve mais.',
        neg: 'Depois de dias com mais consumos, o dia seguinte teve menos.' },
    { id: 'firstConsTotal', g: 'dia', x: ['firstHour', 0], y: ['cons', 0],
        label: 'Hora do primeiro consumo → total do dia',
        pos: 'Nos dias em que o primeiro consumo foi mais tarde, houve mais consumos no total.',
        neg: 'Nos dias em que o primeiro consumo foi mais tarde, houve menos consumos no total.',
        nota: 'Em parte isto é aritmética: quanto mais tarde for o primeiro consumo, menos horas sobram no dia para os outros.' },
    { id: 'intervalTotal', g: 'dia', x: ['interval', 0], y: ['cons', 0],
        label: 'Tempo entre consumos → total do dia',
        pos: 'Nos dias com mais tempo entre consumos, houve mais consumos no total.',
        neg: 'Nos dias com mais tempo entre consumos, houve menos consumos no total.',
        nota: 'Em parte isto é aritmética: com mais consumos no mesmo dia, sobra menos tempo entre eles.' },
    { id: 'morningMood', g: 'dia', x: ['consManha', 0], y: ['mood', 0],
        label: 'Consumos de manhã (6h–12h) → humor desse dia',
        pos: 'Nos dias com mais consumos de manhã, o humor registado foi mais alto.',
        neg: 'Nos dias com mais consumos de manhã, o humor registado foi mais baixo.' },
    { id: 'afternoonMood', g: 'dia', x: ['consTarde', 0], y: ['mood', 0],
        label: 'Consumos à tarde (12h–18h) → humor desse dia',
        pos: 'Nos dias com mais consumos à tarde, o humor registado foi mais alto.',
        neg: 'Nos dias com mais consumos à tarde, o humor registado foi mais baixo.' },
    { id: 'eveningMood', g: 'dia', x: ['consNoite', 0], y: ['mood', 0],
        label: 'Consumos à noite (18h–24h) → humor desse dia',
        pos: 'Nos dias com mais consumos à noite, o humor registado foi mais alto.',
        neg: 'Nos dias com mais consumos à noite, o humor registado foi mais baixo.' },
    // Não é uma relação entre duas coisas: é só uma descrição (sem teste).
    { id: 'dispersion', g: 'dia', tipo: 'desc',
        label: 'Quão espalhados estão os consumos ao longo do dia' },
];

// Mínimo de consumos para a descrição da dispersão de horas.
export const MIN_DISPERSAO = 5;
// Limiar do "distingue-se do acaso". Só serve para escolher a FRASE: o p
// aparece sempre ao lado, para a pessoa ver que 0,049 e 0,051 são quase iguais.
export const P_LIMIAR = 0.05;

// ===== DADOS POR DIA + PARES DE CADA PERGUNTA (baratos; sem testes) =====
// Devolve null sem consumos; senão { pares, dispersao, temBemEstar, dias, datas }.
// (dias/datas: a tabela por dia de calendário, para quem quiser médias.)
export function buildCorrelationData({ analysisConsumptions = [], analysisWellbeing = [], analysisCycles = [], analysisMgDays = [], sestas = null }) {
    if (analysisConsumptions.length < 1) return null;

    // Um registo por dia de CALENDÁRIO com tudo o que as perguntas usam.
    // Um dia entra aqui se tiver algum registo (consumo, ciclo ou bem-estar).
    // Nesses dias, 0 consumos é um 0 verdadeiro: os dias "não registei os
    // consumos" e os atípicos já saíram em AnalysesView. (Antes, várias
    // perguntas "→ consumo" deitavam fora os dias sem consumos — isso
    // mudava a pergunta para "nos dias em que houve consumo…".)
    const dias = {};
    const dia = (d) => dias[d] || (dias[d] = {
        cons: 0, sleep: null, mood: null, energy: null, awake: null, mg: null,
        negPct: null, selfCare: null, triggers: null, interval: null, firstHour: null,
        consManha: 0, consTarde: 0, consNoite: 0,
    });

    // Consumos: contagem por dia e por período do dia.
    const consPorDia = {};
    analysisConsumptions.forEach(c => {
        const d = c.date || safeToISODate(c.timestamp);
        if (!d) return;
        const x = dia(d);
        x.cons++;
        const h = new Date(c.timestamp).getHours();
        if (h >= 6 && h < 12) x.consManha++;
        else if (h >= 12 && h < 18) x.consTarde++;
        else if (h >= 18) x.consNoite++;
        (consPorDia[d] || (consPorDia[d] = [])).push(c);
    });

    // Ciclos: o 1.º de cada dia (o dia em que se ACORDA).
    const cicloPorDia = {};
    analysisCycles.forEach(c => {
        const d = c.date || safeToISODate(c.timestamp);
        if (d && !(d in cicloPorDia)) cicloPorDia[d] = c;
    });

    // Sestas somam ao sono da noite (napMinutesByDay: a que dia pertence cada
    // uma). `sestas` = o mapa já feito com todos os registos, para não perder
    // uma sesta da véspera do 1.º dia do período.
    const sestaMin = sestas || napMinutesByDay(analysisWellbeing, analysisCycles);

    Object.entries(cicloPorDia).forEach(([d, c]) => {
        const x = dia(d);
        // `sleep: 0` = "não dormi" e conta; sem o campo = não se sabe.
        if (temValor(c.sleep)) x.sleep = parseFloat(c.sleep) + (sestaMin[d] || 0) / 60;
        if (Array.isArray(c.triggers)) x.triggers = (x.triggers || 0) + c.triggers.length;
    });

    // Horas acordada: do último acordar "a sério" até à hora a que se deitou
    // para o sono que acaba no ciclo seguinte. Fica no dia desse ciclo
    // seguinte (o dia em que acorda), como o sono. Hora de deitar absoluta:
    // acordar − horas de sono; sem horas de sono, a última vez que o relógio
    // marcou a hora de deitar antes de acordar. "Não dormi" (sono 0) não
    // fecha o período: não há valor nesse ciclo e o acordar a sério anterior
    // continua a contar. Fora de 0–72 h não se usa (registo estranho).
    {
        const ord = analysisCycles
            .map(c => ({ c, t: new Date(c.timestamp).getTime(), d: c.date || safeToISODate(c.timestamp) }))
            .filter(o => Number.isFinite(o.t) && o.d)
            .sort((a, b) => a.t - b.t);
        // Um dia de calendário sem ciclo nenhum pelo meio = não se sabe o que
        // aconteceu (podia ser só não ter registado): recomeça. Uma direta
        // registada como "Não dormi" tem ciclo nesse dia, por isso conta.
        let acordou = null, ultimoDia = null;
        const diasEntre = (a, b) => Math.round((new Date(`${b}T12:00:00`) - new Date(`${a}T12:00:00`)) / 86400000);
        ord.forEach(({ c, t, d }) => {
            if (ultimoDia != null && diasEntre(ultimoDia, d) > 1) acordou = null;
            ultimoDia = d;
            const naoDormiu = temValor(c.sleep) && parseFloat(c.sleep) === 0;
            if (naoDormiu) return;
            let deitou = null;
            if (temValor(c.sleep)) deitou = t - parseFloat(c.sleep) * 3600000;
            else if (typeof c.bedtime === 'string' && /^\d{1,2}:\d{2}$/.test(c.bedtime)) {
                const [h, m] = c.bedtime.split(':').map(Number);
                const b = new Date(t); b.setHours(h, m, 0, 0);
                if (b.getTime() > t) b.setDate(b.getDate() - 1);
                deitou = b.getTime();
            }
            if (acordou != null && deitou != null && cicloPorDia[d] === c) {
                const h = (deitou - acordou) / 3600000;
                if (h > 0 && h <= 72) dia(d).awake = h;
            }
            acordou = t;
        });
    }

    // Bem-estar: humor, energia, emoções, autocuidado (+ sono antigo).
    const emo = {};
    const auto = {};
    analysisWellbeing.forEach(w => {
        const d = w.date || safeToISODate(w.timestamp);
        if (!d) return;
        const x = dia(d);
        if (x.sleep === null && temValor(w.sleep)) x.sleep = parseFloat(w.sleep);
        if (temValor(w.mood)) x.mood = parseInt(w.mood);
        if (temValor(w.energy)) x.energy = parseInt(w.energy);
        if (Array.isArray(w.emotions) && w.emotions.length) {
            const e = emo[d] || (emo[d] = { neg: 0, total: 0 });
            w.emotions.forEach(em => { e.total++; if (getEmotionCategory(em) === 'negative') e.neg++; });
        }
        // Autocuidado: quantas das 4 áreas houve NESSE DIA (0–4), contando
        // cada área uma vez mesmo com vários registos no dia. (Antes somava
        // por registo e podia passar de 4.)
        const s = auto[d] || (auto[d] = new Set());
        if (w.water === true || w.waterGlasses > 0) s.add('water');
        ['food', 'rest', 'social'].forEach(a => { if (w[a] === true) s.add(a); });
        if (Array.isArray(w.triggers)) x.triggers = (x.triggers || 0) + w.triggers.length;
    });
    Object.entries(emo).forEach(([d, e]) => { if (e.total > 0) dias[d].negPct = e.neg / e.total * 100; });
    Object.entries(auto).forEach(([d, s]) => { dias[d].selfCare = s.size; });

    // mg: só dias com medição real (fonte unificada). NUNCA inventar mg.
    analysisMgDays.forEach(item => {
        const d = item.date || safeToISODate(item.timestamp);
        const mg = typeof item.mg === 'number' ? item.mg : parseFloat(item.mg);
        if (!d || !Number.isFinite(mg) || mg <= 0 || !dias[d]) return;
        dias[d].mg = (dias[d].mg || 0) + mg;
    });

    // Tempo médio entre consumos (dias com 2+) e hora do 1.º consumo
    // (o 1.º depois do "Novo ciclo" desse dia; sem ciclo, o 1.º do dia).
    Object.entries(consPorDia).forEach(([d, lista]) => {
        const ord = lista.slice().sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
        if (ord.length >= 2) {
            let soma = 0;
            for (let i = 1; i < ord.length; i++) soma += (new Date(ord[i].timestamp) - new Date(ord[i - 1].timestamp)) / 3600000;
            dias[d].interval = soma / (ord.length - 1);
        }
        const ciclo = cicloPorDia[d];
        const tCiclo = ciclo ? new Date(ciclo.timestamp).getTime() : NaN;
        const primeiro = (Number.isFinite(tCiclo) && ord.find(c => new Date(c.timestamp).getTime() >= tCiclo)) || ord[0];
        const tp = new Date(primeiro.timestamp);
        if (!isNaN(tp)) dias[d].firstHour = tp.getHours() + tp.getMinutes() / 60;
    });

    const datas = Object.keys(dias).sort();

    // Pares de cada pergunta, POR ORDEM DE DATA (o deslocamento circular
    // precisa disto: desliza a fila dos dias). Só entram dias com os dois
    // valores. Buracos (dias sem um dos valores) ficam de fora e a fila
    // "encosta": vizinhos na fila podem estar a dias de distância no
    // calendário. O teste continua válido — desliza a fila inteira, por isso
    // continua a manter juntas as semanas pesadas que existem — mas, com
    // muitos buracos, a semelhança entre vizinhos é mais fraca do que nos
    // dias seguidos, e o p fica, quando muito, um pouco cauteloso de mais
    // (diz "não sei" mais vezes), nunca confiante de mais por causa disto.
    const pares = {};
    PERGUNTAS.forEach(q => {
        if (q.tipo === 'desc') return;
        const [kx, lx] = q.x, [ky, ly] = q.y;
        const xs = [], ys = [];
        datas.forEach(d => {
            const vx = dias[diaMais(d, lx)]?.[kx];
            const vy = dias[diaMais(d, ly)]?.[ky];
            if (vx == null || vy == null || !Number.isFinite(vx) || !Number.isFinite(vy)) return;
            xs.push(vx); ys.push(vy);
        });
        pares[q.id] = { xs, ys };
    });

    // Dispersão das horas de consumo (descrição, sem teste): a janela MAIS
    // CURTA do relógio onde cabe metade dos consumos, dando a volta à
    // meia-noite. (Antes era a distância média à "hora média" — com consumos
    // às 23h e à 1h a hora média dava meio-dia, uma hora sem consumo nenhum.)
    const mins = analysisConsumptions
        .map(c => { const d = new Date(c.timestamp); return isNaN(d) ? null : d.getHours() * 60 + d.getMinutes(); })
        .filter(h => h != null)
        .sort((a, b) => a - b);
    let dispersao = { n: mins.length, janela: null };
    if (mins.length >= MIN_DISPERSAO) {
        const n = mins.length, k = Math.ceil(n / 2);
        const ext = mins.concat(mins.map(m => m + 1440));
        let best = null;
        for (let i = 0; i < n; i++) {
            const len = ext[i + k - 1] - ext[i];
            if (best == null || len < best.len) best = { len, ini: ext[i] % 1440, fim: ext[i + k - 1] % 1440 };
        }
        dispersao.janela = best;
    }

    const temBemEstar = datas.some(d => dias[d].sleep !== null || dias[d].mood !== null || dias[d].energy !== null);
    return { pares, dispersao, temBemEstar, dias, datas };
}

// ===== O TESTE de uma pergunta (o mesmo para o separador e a Reflexão) =====
// estado: 'poucos' (n < mínimo, sem número de relação), 'plano' (um dos
// valores nunca variou), 'acaso' (p ≥ 0,05) ou 'sinal' (p < 0,05).
export function testCorrelation(pares, q) {
    const { xs, ys } = (pares && pares[q.id]) || { xs: [], ys: [] };
    const n = xs.length;
    const media = (v) => v.length ? v.reduce((s, a) => s + a, 0) / v.length : null;
    const base = { n, mx: media(xs), my: media(ys) };
    // Ramo do "não sei" n.º 1: poucos dias → nenhum número de relação.
    if (n < MIN_CORRELATION_N) return { ...base, estado: 'poucos' };
    const teste = spearmanPermutation(xs, ys);
    // Ramo n.º 2: uma das coisas nunca variou → não há ligação para medir.
    if (teste.rho == null || !Number.isFinite(teste.rho)) return { ...base, estado: 'plano' };
    // Ramo n.º 3: o acaso dá isto com facilidade → "não se distingue".
    const estado = teste.p < P_LIMIAR ? 'sinal' : 'acaso';
    return { ...base, ...teste, estado };
}
