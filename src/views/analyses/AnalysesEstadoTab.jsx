import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../../i18n';
import { getEmotionCategory, EMOTION_EN, applyWordForm, emotionLabel } from '../../constants/emotions';
import { safeToISODate } from '../../utils/helpers';
import { diffPermutation, MIN_PER_WINDOW, rangePermutation, compareLabelsByDay, moreThanChance } from '../../utils/stats';
import { sameText } from '../../utils/sameText';
import { CARD, VIOLET, GREY, CompareBars, ClearPill, Conclusion, Fold, Ring, WeekColumns } from '../../components/ui/Visuals';
import { IntentionStats } from '../../components/IntentionStats';

// ===== "A APP TEM DE PODER DIZER NÃO SEI" (CLAUDE.md) =====
// Cada comparação deste separador (dias com X vs dias sem X, dias da semana)
// passa por um teste e tem um ramo onde recusa afirmar: poucos dias → diz
// quantos há e quantos são precisos; p ≥ 0,05 → "não se distingue do acaso".

const PERM_M = 2000; // baralhações (o mesmo m que o diffPermutation usa por omissão)
const mean = (arr) => arr.reduce((s, v) => s + v, 0) / arr.length;

// Diferença entre o grupo com a média mais alta e o com a mais baixa (ex.: os
// dias da semana) + p por permutação: baralham-se as etiquetas dos grupos m
// vezes. Escolher "o maior e o menor" DEPOIS de ver os dados faz qualquer
// diferença parecer grande — por isso o acaso é medido com a MESMA escolha
// (máximo − mínimo) em cada baralhação. p = (b+1)/(m+1), nunca zero. Semente
// fixa: os mesmos registos dão sempre o mesmo p.
// TODO: mudar para utils/stats.js (está duplicada no AnalysesCoachTab.jsx).

// Ordem FIXA dos dias da semana (segunda → domingo). Nunca pela média: ordenar
// pelo "melhor" já é escolher a resposta antes de a testar.
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

export const AnalysesEstadoTab = React.memo(function AnalysesEstadoTab({
    analysisConsumptions,
    analysisWellbeing,
    analysisCycles,
}) {
    const { t, i18n } = useTranslation();
    // TRIGGER_EN covers old-format emotions stored without emoji prefix
    const translateEmotion = (emotion) => i18n.language === 'en' ? (EMOTION_EN[emotion] || TRIGGER_EN[emotion] || emotion) : emotionLabel(emotion, 'pt');

    const TRIGGER_EN = {
        'Stress': 'Stress', 'Ansiedade': 'Anxiety', 'Solidão': 'Loneliness',
        'Festa': 'Party', 'Trabalho': 'Work', 'Família': 'Family',
        'Hábito': 'Habit', 'Tristeza': 'Sadness', 'Dependência': 'Dependency',
        'Tédio': 'Boredom', 'Cansaço': 'Fatigue', 'Dor física': 'Physical pain',
        'Insónia': 'Insomnia', 'Conflito': 'Conflict', 'Celebração': 'Celebration',
    };
    const translateTrigger = (trigger) => i18n.language === 'en' ? (TRIGGER_EN[trigger] || trigger) : trigger;

    // p arredondado a 3 casas: a mesma regra da Reflexão Geral.
    const pShown = (p) => Number(p.toFixed(3));
    // Vírgula decimal em português, como no resto da app.
    const fmt1 = (v) => (i18n.language === 'en' ? v.toFixed(1) : v.toFixed(1).replace('.', ','));

    // Duas listas de valores por DIA (com X / sem X) → duas barras e a etiqueta.
    // Com menos de MIN_PER_WINDOW dias de um dos lados não há número nenhum:
    // diz quantos há e quantos são precisos.
    const twoGroup = (withArr, withoutArr, what, withLabel, max) => {
        if (withArr.length === 0 && withoutArr.length === 0) return null;
        if (withArr.length < MIN_PER_WINDOW || withoutArr.length < MIN_PER_WINDOW) {
            return (
                <p key={what} className="text-xs text-gray-400">
                    {t('estadoTab.fewDays', { what, nA: withArr.length, nB: withoutArr.length, min: MIN_PER_WINDOW, defaultValue: '{{what}}: poucos dias para comparar ({{nA}} com e {{nB}} sem; são precisos {{min}} de cada lado).' })}
                </p>
            );
        }
        const r = diffPermutation(withoutArr, withArr);
        return (
            <div key={what}>
                <p className="text-sm font-semibold text-gray-100 mb-1.5">{what}</p>
                <CompareBars max={max} rows={[
                    { label: withLabel, v: mean(withArr), text: fmt1(mean(withArr)), color: VIOLET },
                    { label: t('estadoTab.without', 'sem'), v: mean(withoutArr), text: fmt1(mean(withoutArr)), color: GREY },
                ]} />
                <div className="mt-2"><ClearPill sig={pShown(r.p) < 0.05} /></div>
            </div>
        );
    };

    // "Dias com esta etiqueta vs dias sem ela" (emoções, gatilhos) no número de
    // consumos do dia. Uma linha por etiqueta, por ordem de FREQUÊNCIA (quantos
    // dias tem), nunca pela diferença. Cada uma com o seu teste; etiquetas sem
    // dias suficientes de um dos lados não mostram número (contam-se à parte).
    // Cada etiqueta compara-se com dias com um número PARECIDO de etiquetas
    // registadas (ver compareLabelsByDay em utils/stats): sem isso, quase todas
    // as emoções pareciam ir com mais consumos, só porque nos dias em que se
    // regista mais também há mais consumos registados.
    const compareByLabel = (records) => compareLabelsByDay(records, (d) => consCountByDate[d] || 0, PERM_M);

    // ⚡ Contagem de consumos por dia, calculada UMA vez. Antes, cada cartão
    // (emoções/gatilhos vs consumo) fazia um .filter em toda a lista de consumos
    // por cada registo — O(n²) a cada render. Agora é uma consulta direta O(1).
    const consCountByDate = useMemo(() => {
        const m = {};
        for (const c of analysisConsumptions) {
            if (c && c.date != null) m[c.date] = (m[c.date] || 0) + 1;
        }
        return m;
    }, [analysisConsumptions]);

    // Emoções / gatilhos vs consumos do dia — com teste, por ordem de frequência.
    const emotionCompare = useMemo(() => compareByLabel(
        analysisWellbeing
            .filter(w => w.emotions && w.emotions.length > 0)
            .map(w => ({ day: w.date || safeToISODate(w.timestamp), labels: w.emotions }))
            .filter(r => r.day)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    ), [analysisWellbeing, consCountByDate]);
    const triggerCompare = useMemo(() => compareByLabel(
        analysisCycles
            .filter(c => c.triggers && c.triggers.length > 0)
            .map(c => ({ day: c.date || safeToISODate(c.timestamp), labels: c.triggers }))
            .filter(r => r.day)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    ), [analysisCycles, consCountByDate]);

    // Primeiro a resposta, numa frase; a lista fica na seta. Com muitas
    // comparações ao mesmo tempo, algumas passam só por sorte: só se diz que há
    // ligação quando passam mais do que a sorte costuma dar (moreThanChance).
    const renderCompare = (res, translateLabel, kind) => {
        if (res.rows.length === 0) {
            return (
                <p className="text-sm text-gray-400 mt-2">
                    {t('estadoTab.compareNone', { min: MIN_PER_WINDOW, n: res.nDays, defaultValue: 'Ainda não dá para comparar: cada uma precisa de pelo menos {{min}} dias com ela e {{min}} sem ela (há {{n}} dias com registo).' })}
                </p>
            );
        }
        const sign = (v) => (Math.abs(v) < 0.05 ? '' : v > 0 ? '+' : '−') + Math.abs(v).toFixed(1).replace('.', i18n.language === 'en' ? '.' : ',');
        const n = res.rows.length, passed = res.rows.filter(r => pShown(r.p) < 0.05), real = moreThanChance(passed.length, n);
        const list = (rows) => rows.map(r => translateLabel(r.label)).join(', ');
        const more = passed.filter(r => r.diff > 0), less = passed.filter(r => r.diff < 0);
        return (
            <div>
                {!real ? (
                    <p className="text-lg font-bold leading-snug text-white mt-2">{kind === 'trigger'
                        ? t('estadoTab.noneTrigger', 'Nenhum gatilho anda claramente com mais ou menos consumos')
                        : t('estadoTab.noneEmotion', 'Nenhuma emoção anda claramente com mais ou menos consumos')}</p>
                ) : (
                    <div className="mt-2 space-y-1.5 text-[15px] leading-snug text-white">
                        {more.length > 0 && <p><b>{t('estadoTab.withMore', 'Em dias com mais consumos:')}</b> {list(more)}</p>}
                        {less.length > 0 && <p><b>{t('estadoTab.withLess', 'Em dias com menos consumos:')}</b> {list(less)}</p>}
                    </div>
                )}
                <p className="text-sm text-gray-400 mt-2">
                    {t('estadoTab.compared', { count: n, defaultValue: 'A app comparou {{count}}.' })}{' '}
                    {passed.length > 0 && (real
                        ? t('estadoTab.passedReal', { count: passed.length, e: fmt1(n / 20), defaultValue: '{{count}} têm diferença; a sorte sozinha daria cerca de {{e}}.' })
                        : t('estadoTab.passedChance', { count: passed.length, list: list(passed), e: fmt1(n / 20), defaultValue: '{{count}} pareciam ligadas ({{list}}), mas com tantas comparações a sorte sozinha dá cerca de {{e}}.' }))}
                    {passed.length === 0 && t('estadoTab.passedNone', 'Em nenhuma a diferença é maior do que a sorte costuma dar.')}
                </p>
                <Fold label={t('estadoTab.seeList', 'Ver a lista')}>
                    <p className="text-xs text-gray-400 mb-2">
                        {t('estadoTab.compareIntroAdj', 'Consumos por dia a mais (+) ou a menos (−) nos dias com cada uma, comparando com dias em que registaste um número parecido.')}
                    </p>
                    <div className="divide-y divide-gray-700/70">
                        {res.rows.map(r => (
                            <div key={r.label} className="py-1.5 flex items-center gap-2">
                                <span className="flex-1 min-w-0 text-sm text-white truncate">
                                    {translateLabel(r.label)} <span className="text-[11px] text-gray-400">· {t('estadoTab.inDays', { count: r.nWith, defaultValue: '{{count}} dias' })}</span>
                                </span>
                                <span className={'font-mono-theme text-sm w-12 text-right ' + (pShown(r.p) < 0.05 ? 'font-bold text-white' : 'text-gray-400')}>{sign(r.diff)}</span>
                            </div>
                        ))}
                    </div>
                    <p className="text-xs text-gray-400 mt-2">{t('estadoTab.compareWhyAdj', 'Porquê "número parecido": nos dias em que registas mais, cada uma tem mais hipóteses de aparecer, e esses dias também tinham mais consumos. Sem esta comparação, quase todas pareciam ir com mais consumos.')}</p>
                    {res.few > 0 && <p className="text-xs text-gray-400 mt-1">{t('estadoTab.compareFew', { n: res.few, min: MIN_PER_WINDOW, defaultValue: 'Mais {{n}} com poucos dias para comparar (são precisos {{min}} dias com e {{min}} sem).' })}</p>}
                </Fold>
            </div>
        );
    };

    const emotionStats = useMemo(() => {
        const allEmotions = analysisWellbeing.flatMap(w => w.emotions || []);

        if (allEmotions.length === 0) return null;

        // Categorizar emoções
        const positiveEmotions = allEmotions.filter(e => getEmotionCategory(e) === 'positive');
        const negativeEmotions = allEmotions.filter(e => getEmotionCategory(e) === 'negative');
        const neutralEmotions = allEmotions.filter(e => getEmotionCategory(e) === 'neutral');

        const totalCategorized = positiveEmotions.length + negativeEmotions.length;
        const positivePercent = totalCategorized > 0 ? (positiveEmotions.length / totalCategorized) * 100 : 0;
        const negativePercent = totalCategorized > 0 ? (negativeEmotions.length / totalCategorized) * 100 : 0;

        // Top emoções
        const emotionFreq = {};
        allEmotions.forEach(e => { emotionFreq[e] = (emotionFreq[e] || 0) + 1; });
        const topEmotions = Object.entries(emotionFreq)
            .sort((a, b) => b[1] - a[1])
            .map(([emotion, count]) => ({
                emotion,
                count,
                percent: (count / allEmotions.length) * 100,
                category: getEmotionCategory(emotion)
            }));

        // Emoções por dia da semana
        const emotionsByWeekday = { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };
        analysisWellbeing.forEach(w => {
            if (w.emotions && w.emotions.length > 0) {
                const date = w.timestamp ? new Date(w.timestamp) : null;
                if (date) {
                    const day = date.getDay();
                    w.emotions.forEach(e => emotionsByWeekday[day].push(e));
                }
            }
        });

        const weekdayStats = Object.entries(emotionsByWeekday).map(([day, emotions]) => {
            const pos = emotions.filter(e => getEmotionCategory(e) === 'positive').length;
            const neg = emotions.filter(e => getEmotionCategory(e) === 'negative').length;
            const total = pos + neg;
            return {
                day: parseInt(day),
                total: emotions.length,
                positivePercent: total > 0 ? (pos / total) * 100 : 0
            };
        }).filter(s => s.total > 0);

        // ⚠️ "MELHOR DIA / MAIS DESAFIANTE" ERA DITO SEMPRE, mesmo com um
        // registo por dia da semana. Agora testa-se: cada emoção positiva conta
        // 1 e cada negativa 0 (a média de um dia é a mesma % das barras); só
        // entram os dias da semana com MIN_PER_WINDOW registos de bem-estar ou
        // mais; e a distância entre o dia mais alto e o mais baixo é comparada
        // com a que o acaso dá baralhando os dias da semana. (Aproximado:
        // emoções do mesmo registo parecem-se entre si — é um sinal, não prova.)
        const logsByWeekday = { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };
        const nLogsByWeekday = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
        analysisWellbeing.forEach(w => {
            if (!w.emotions || w.emotions.length === 0 || !w.timestamp) return;
            const day = new Date(w.timestamp).getDay();
            let any = false;
            w.emotions.forEach(e => {
                const c = getEmotionCategory(e);
                if (c === 'positive') { logsByWeekday[day].push(1); any = true; }
                else if (c === 'negative') { logsByWeekday[day].push(0); any = true; }
            });
            if (any) nLogsByWeekday[day]++;
        });
        const testedDays = WEEK_ORDER.filter(d => nLogsByWeekday[d] >= MIN_PER_WINDOW);
        let weekdayTest = null;
        if (testedDays.length >= 2) {
            const r = rangePermutation(testedDays.map(d => logsByWeekday[d]));
            const means = testedDays.map(d => ({ day: d, mean: mean(logsByWeekday[d]), n: nLogsByWeekday[d] }));
            const hi = means.reduce((a, b) => (b.mean > a.mean ? b : a));
            const lo = means.reduce((a, b) => (b.mean < a.mean ? b : a));
            weekdayTest = { ...r, hi, lo, k: testedDays.length };
        }

        return {
            allEmotions,
            positiveEmotions,
            negativeEmotions,
            neutralEmotions,
            totalCategorized,
            positivePercent,
            negativePercent,
            topEmotions,
            weekdayStats,
            weekdayTest,
            testedDaysCount: testedDays.length,
        };
    }, [analysisWellbeing, analysisConsumptions, i18n.language]);

    const triggerStats = useMemo(() => {
        const allTriggers = analysisCycles.flatMap(c => c.triggers || []);

        if (allTriggers.length === 0) return null;

        // Frequência de gatilhos
        const triggerFreq = {};
        allTriggers.forEach(t => { triggerFreq[t] = (triggerFreq[t] || 0) + 1; });
        const topTriggers = Object.entries(triggerFreq)
            .sort((a, b) => b[1] - a[1])
            .map(([trigger, count]) => ({
                trigger,
                count,
                percent: (count / allTriggers.length) * 100
            }));

        // Gatilhos por dia da semana
        const triggersByWeekday = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
        analysisCycles.forEach(c => {
            if (c.triggers && c.triggers.length > 0) {
                const date = c.timestamp ? new Date(c.timestamp) : null;
                if (date) {
                    const day = date.getDay();
                    triggersByWeekday[day] += c.triggers.length;
                }
            }
        });

        const mostTriggersDay = Object.entries(triggersByWeekday)
            .reduce((max, [day, count]) => count > max.count ? { day: parseInt(day), count } : max, { day: 0, count: 0 });

        // Ciclos com gatilhos vs sem gatilhos
        const cyclesWithTriggers = analysisCycles.filter(c => c.triggers && c.triggers.length > 0).length;
        const cyclesWithoutTriggers = analysisCycles.length - cyclesWithTriggers;

        return {
            allTriggers,
            topTriggers,
            triggersByWeekday,
            mostTriggersDay,
            cyclesWithTriggers,
            cyclesWithoutTriggers,
        };
    }, [analysisCycles, i18n.language]);

    const exerciseStats = useMemo(() => {
        const exerciseLogs = analysisWellbeing.filter(w => w.exerciseType || (w.exerciseDuration > 0) || w.exercise);
        const totalLogged = analysisWellbeing.length;
        const daysWithExercise = new Set(exerciseLogs.map(w => w.date || safeToISODate(w.timestamp))).size;
        const totalDays = new Set(analysisWellbeing.map(w => w.date || safeToISODate(w.timestamp))).size;
        const exercisePercent = totalDays > 0 ? (daysWithExercise / totalDays) * 100 : 0;

        const durationsWithData = exerciseLogs.filter(w => w.exerciseDuration > 0);
        const avgDuration = durationsWithData.length > 0
            ? durationsWithData.reduce((s, w) => s + w.exerciseDuration, 0) / durationsWithData.length
            : null;

        const typeFreq = {};
        exerciseLogs.forEach(w => {
            const raw = w.exerciseType || (w.exercise ? w.exercise.trim() : null) || 'outros';
            const t = raw.trim().toLowerCase();
            if (t) typeFreq[t] = (typeFreq[t] || 0) + 1;
        });
        const topTypes = sameText(typeFreq).slice(0, 6);

        const exerciseDateSet = new Set(exerciseLogs.map(w => w.date || safeToISODate(w.timestamp)));
        const consWithExercise = [];
        const consWithoutExercise = [];
        const moodWithExercise = [];
        const moodWithoutExercise = [];
        const energyWithExercise = [];
        const energyWithoutExercise = [];

        const allLoggedDates = new Set(analysisWellbeing.map(w => w.date || safeToISODate(w.timestamp)));
        const consByDate = {};
        analysisConsumptions.forEach(c => {
            const d = c.date || safeToISODate(c.timestamp);
            if (d) consByDate[d] = (consByDate[d] || 0) + 1;
        });
        const moodByDate = {};
        const energyByDate = {};
        analysisWellbeing.forEach(w => {
            const d = w.date || safeToISODate(w.timestamp);
            if (!d) return;
            if (w.mood) { moodByDate[d] = moodByDate[d] || []; moodByDate[d].push(parseInt(w.mood)); }
            if (w.energy) { energyByDate[d] = energyByDate[d] || []; energyByDate[d].push(parseInt(w.energy)); }
        });

        allLoggedDates.forEach(date => {
            const cons = consByDate[date] || 0;
            const hasEx = exerciseDateSet.has(date);
            if (hasEx) consWithExercise.push(cons);
            else consWithoutExercise.push(cons);

            const moods = moodByDate[date];
            if (moods && moods.length > 0) {
                const avgVal = moods.reduce((s, v) => s + v, 0) / moods.length;
                if (hasEx) moodWithExercise.push(avgVal);
                else moodWithoutExercise.push(avgVal);
            }
            const energies = energyByDate[date];
            if (energies && energies.length > 0) {
                const avgVal = energies.reduce((s, v) => s + v, 0) / energies.length;
                if (hasEx) energyWithExercise.push(avgVal);
                else energyWithoutExercise.push(avgVal);
            }
        });

        const avg = arr => arr.length > 0 ? arr.reduce((s, v) => s + v, 0) / arr.length : null;

        if (totalLogged === 0) return null;

        return {
            exerciseLogs,
            totalLogged,
            daysWithExercise,
            totalDays,
            exercisePercent,
            avgDuration,
            topTypes,
            consWithExercise,
            consWithoutExercise,
            moodWithExercise,
            moodWithoutExercise,
            energyWithExercise,
            energyWithoutExercise,
            avg,
        };
    }, [analysisWellbeing, analysisConsumptions]);

    const symptomStats = useMemo(() => {
        const allSymptoms = analysisWellbeing.flatMap(w => [
            ...(w.symptoms || []),
            ...(w.customSymptom ? [w.customSymptom] : [])
        ]).filter(s => s && s.trim()).map(s => s.trim().toLowerCase());

        if (allSymptoms.length === 0) return null;

        const symptomFreq = {};
        allSymptoms.forEach(s => { const k = s.trim().toLowerCase(); symptomFreq[k] = (symptomFreq[k] || 0) + 1; });
        const topSymptoms = sameText(symptomFreq); // «narina ferida» = «feridas no nariz»

        const symptomDates = {};
        analysisWellbeing.forEach(w => {
            const d = w.date || safeToISODate(w.timestamp);
            if (!d) return;
            const syms = [...(w.symptoms || []), ...(w.customSymptom ? [w.customSymptom] : [])].filter(s => s && s.trim()).map(s => s.trim().toLowerCase());
            syms.forEach(s => {
                if (!symptomDates[s]) symptomDates[s] = new Set();
                symptomDates[s].add(d);
            });
        });

        const daysWithAnySymptom = new Set(
            analysisWellbeing
                .filter(w => ((w.symptoms || []).length > 0) || w.customSymptom)
                .map(w => w.date || safeToISODate(w.timestamp))
        ).size;
        const totalDays = new Set(analysisWellbeing.map(w => w.date || safeToISODate(w.timestamp))).size;

        const consByDate = {};
        analysisConsumptions.forEach(c => {
            const d = c.date || safeToISODate(c.timestamp);
            if (d) consByDate[d] = (consByDate[d] || 0) + 1;
        });
        const moodByDate = {};
        analysisWellbeing.forEach(w => {
            const d = w.date || safeToISODate(w.timestamp);
            if (d && w.mood) { moodByDate[d] = moodByDate[d] || []; moodByDate[d].push(parseInt(w.mood)); }
        });
        const avg = arr => arr.length > 0 ? arr.reduce((s, v) => s + v, 0) / arr.length : null;

        const symptomDaySet = new Set(
            analysisWellbeing
                .filter(w => ((w.symptoms || []).length > 0) || w.customSymptom)
                .map(w => w.date || safeToISODate(w.timestamp))
        );
        const allDays = new Set(analysisWellbeing.map(w => w.date || safeToISODate(w.timestamp)));
        const consWithSymptom = [];
        const consWithoutSymptom = [];
        const moodWithSymptom = [];
        const moodWithoutSymptom = [];
        allDays.forEach(date => {
            const hasSym = symptomDaySet.has(date);
            const cons = consByDate[date] || 0;
            if (hasSym) consWithSymptom.push(cons);
            else consWithoutSymptom.push(cons);
            const moods = moodByDate[date];
            if (moods && moods.length > 0) {
                const m = avg(moods);
                if (hasSym) moodWithSymptom.push(m);
                else moodWithoutSymptom.push(m);
            }
        });

        return {
            allSymptoms,
            topSymptoms,
            symptomDates,
            daysWithAnySymptom,
            totalDays,
            consWithSymptom,
            consWithoutSymptom,
            moodWithSymptom,
            moodWithoutSymptom,
            avg,
        };
    }, [analysisWellbeing, analysisConsumptions]);

    const getWeekdayName = (dayIndex) =>
        new Date(2024, 0, 7 + dayIndex).toLocaleDateString(i18n.language, { weekday: 'long' });

    return (
        <>
            {!emotionStats ? (
                <div className={'bg-gray-800 border-gray-700' + ' rounded-xl p-8 border text-center'}>
                    <div className="text-4xl mb-3">🌈</div>
                    <p className={'text-lg font-medium mb-2 ' + ('text-white')}>
                        {t('analyses.noEmotions')}
                    </p>
                    <p className={'text-sm ' + ('text-gray-400')}>
                        {t('analyses.noEmotionsDesc')}
                    </p>
                </div>
            ) : (
                <div className="space-y-4">
                    <div className={CARD}>
                        <h3 className="font-semibold text-white mb-3">{t('estadoTab.topTitle', '🎭 Emoções que mais registas')}</h3>
                        {(() => {
                            const top = emotionStats.topEmotions, max = top[0].count;
                            const bars = (list) => <CompareBars max={max} rows={list.map(e => ({ label: translateEmotion(e.emotion), v: e.count, text: String(e.count) }))} />;
                            return (
                                <>
                                    {bars(top.slice(0, 5))}
                                    {top.length > 5 && <Fold label={t('estadoTab.seeAll', { count: top.length, defaultValue: 'Ver todas ({{count}})' })}>{bars(top.slice(5))}</Fold>}
                                </>
                            );
                        })()}
                    </div>
                    {emotionStats.totalCategorized > 0 && (
                        <div className={CARD}>
                            <h3 className="font-semibold text-white">{t('estadoTab.toneTitle', 'Emoções boas e difíceis')}</h3>
                            <p className="text-sm text-gray-300 mt-1">{t('estadoTab.toneLine', { pct: emotionStats.positivePercent.toFixed(0), a: emotionStats.positiveEmotions.length, b: emotionStats.totalCategorized, defaultValue: '{{pct}}% das que registaste são boas ({{a}} de {{b}}).' })}</p>
                            {emotionStats.weekdayStats.length >= 2 && (
                                <div className="mt-2">
                                    <p className="text-xs text-gray-400 mb-1">{t('estadoTab.toneWeek', 'Parte de emoções boas em cada dia da semana')}</p>
                                    <WeekColumns
                                        hi={emotionStats.weekdayTest && pShown(emotionStats.weekdayTest.p) < 0.05 ? [emotionStats.weekdayTest.hi.day, emotionStats.weekdayTest.lo.day].map(d => WEEK_ORDER.indexOf(d)) : []}
                                        cols={WEEK_ORDER.map(d => {
                                            const st = emotionStats.weekdayStats.find(x => x.day === d);
                                            return { label: new Date(2024, 0, 7 + d).toLocaleDateString(i18n.language, { weekday: 'short' }).replace(/\.$/, ''), v: st ? st.positivePercent : null, text: st ? `${st.positivePercent.toFixed(0)}%` : '—' };
                                        })} />
                                    {emotionStats.weekdayTest
                                        ? <Conclusion sig={pShown(emotionStats.weekdayTest.p) < 0.05} text={pShown(emotionStats.weekdayTest.p) < 0.05
                                            ? t('estadoTab.weekdayHiLo', { hi: getWeekdayName(emotionStats.weekdayTest.hi.day).replace(/-feira$/, ''), lo: getWeekdayName(emotionStats.weekdayTest.lo.day).replace(/-feira$/, ''), defaultValue: 'Mais: {{hi}}. Menos: {{lo}}.' })
                                            : t('patterns.temporal.weekdayChance', 'Nenhum dia da semana se destaca')} />
                                        : <p className="text-xs text-gray-400 mt-2">{t('estadoTab.weekdayFew', {
                                            min: MIN_PER_WINDOW, k: emotionStats.testedDaysCount,
                                            defaultValue: 'Para comparar dias da semana são precisos pelo menos {{min}} registos com emoções em cada dia ({{k}} dos 7 já lá chegam).',
                                        })}</p>}
                                </div>
                            )}
                        </div>
                    )}

                    <div className={CARD}>
                        <h3 className="font-semibold text-white">{t('analyses.emotionsVsConsumption')}</h3>
                        {renderCompare(emotionCompare, translateEmotion, 'emotion')}
                    </div>
                </div>
            )}
            {/* Gatilhos: deixaram de se registar a 15-11-2026. O bloco só aparece
                para quem tem registos antigos no período escolhido. */}
            {triggerStats && (
                <details className="bg-gray-800/40 border border-gray-700 rounded-xl">
                <summary className="cursor-pointer select-none p-4 text-sm font-semibold text-gray-200">
                    {t('analyses.triggersOld')} <span className="font-normal text-gray-400">· {t('analyses.awarenessText')}</span>
                </summary>
                <div className="p-4 pt-0 space-y-4">
                    <CompareBars rows={triggerStats.topTriggers.slice(0, 10).map(x => ({ label: translateTrigger(x.trigger), v: x.count, text: String(x.count) }))} />
                    <div>
                        <h3 className="font-semibold text-white">{t('analyses.triggersVsConsumption')}</h3>
                        {renderCompare(triggerCompare, translateTrigger, 'trigger')}
                    </div>
                </div>
                </details>
            )}
            {!exerciseStats ? (
                <div className={'bg-gray-800 border-gray-700 rounded-xl p-8 border text-center'}>
                    <div className="text-4xl mb-3">🏃</div>
                    <p className={'text-lg font-medium mb-2 text-white'}>{t('analyses.noExerciseData')}</p>
                    <p className={'text-sm text-gray-400'}>{t('analyses.exerciseSection')}</p>
                </div>
            ) : (
                <div className={CARD}>
                    <h3 className="font-semibold text-white mb-3">{t('analyses.exerciseSection')}</h3>
                    <div className="flex items-start gap-5">
                        <div className="w-24 shrink-0 flex">
                            <Ring share={exerciseStats.exercisePercent / 100} emoji="🏃" big={`${exerciseStats.exercisePercent.toFixed(0)}%`}
                                small={t('estadoTab.daysOf', { a: exerciseStats.daysWithExercise, b: exerciseStats.totalDays, defaultValue: '{{a}} de {{b}} dias' })} />
                        </div>
                        <p className="flex-1 text-sm text-gray-300 pt-1">
                            {exerciseStats.topTypes.length > 0 && exerciseStats.topTypes.map(([type, count], i) => <span key={type}>{i > 0 && ' · '}{i === 0 ? type.charAt(0).toUpperCase() + type.slice(1) : type} <span className="font-mono-theme text-gray-400">{count}×</span></span>)}
                            {exerciseStats.avgDuration != null && <span className="block mt-1.5 text-gray-400">{t('estadoTab.avgMin', { m: Math.round(exerciseStats.avgDuration), defaultValue: 'Em média, {{m}} min de cada vez.' })}</span>}
                        </p>
                    </div>
                    {exerciseStats.daysWithExercise > 0 && (
                        <div className="mt-4 space-y-4">
                            {twoGroup(exerciseStats.moodWithExercise, exerciseStats.moodWithoutExercise, t('estadoTab.whatMood', 'Humor'), t('estadoTab.withExercise', 'com exercício'), 10)}
                            {twoGroup(exerciseStats.energyWithExercise, exerciseStats.energyWithoutExercise, t('estadoTab.whatEnergy', 'Energia'), t('estadoTab.withExercise', 'com exercício'), 10)}
                            {twoGroup(exerciseStats.consWithExercise, exerciseStats.consWithoutExercise, t('estadoTab.whatConsDay', 'Consumos por dia'), t('estadoTab.withExercise', 'com exercício'))}
                            <p className="text-xs text-gray-400">{t('estadoTab.togetherNote', 'Andarem juntos não quer dizer que um cause o outro.')}</p>
                        </div>
                    )}
                </div>
            )}
            {!symptomStats ? (
                <div className={'bg-gray-800 border-gray-700 rounded-xl p-8 border text-center'}>
                    <div className="text-4xl mb-3">🤒</div>
                    <p className={'text-lg font-medium mb-2 text-white'}>{t('analyses.noSymptomData')}</p>
                    <p className={'text-sm text-gray-400'}>{t('analyses.symptomsSection')}</p>
                </div>
            ) : (
                <div className={CARD}>
                    <h3 className="font-semibold text-white">{t('analyses.symptomsSection')}</h3>
                    <p className="text-sm text-gray-400 mb-3">{t('estadoTab.symDays', { pct: symptomStats.totalDays > 0 ? Math.round((symptomStats.daysWithAnySymptom / symptomStats.totalDays) * 100) : 0, a: symptomStats.daysWithAnySymptom, b: symptomStats.totalDays, defaultValue: 'em {{pct}}% dos dias com registo ({{a}} de {{b}})' })}</p>
                    {(() => {
                        // Uma bolinha por registo; com mais de 12, uma barra.
                        const max = symptomStats.topSymptoms[0][1];
                        const line = ([symptom, count]) => (
                            <div key={symptom} className="flex items-center gap-2.5 py-1">
                                <span className="w-32 shrink-0 text-[13px] leading-tight text-gray-200">{symptom}</span>
                                {max <= 12
                                    ? <span className="flex-1 flex gap-1.5">{Array.from({ length: count }, (_, i) => <span key={i} className="w-2.5 h-2.5 rounded-full" style={{ background: VIOLET }} />)}</span>
                                    : <span className="flex-1"><span className="block h-3 rounded" style={{ width: `${(count / max) * 100}%`, minWidth: 4, background: VIOLET }} /></span>}
                                <span className="w-7 text-right text-[13px] font-bold font-mono-theme text-white">{count}</span>
                            </div>
                        );
                        return (
                            <>
                                {symptomStats.topSymptoms.slice(0, 6).map(line)}
                                {symptomStats.topSymptoms.length > 6 && <Fold label={t('estadoTab.seeAll', { count: symptomStats.topSymptoms.length, defaultValue: 'Ver todas ({{count}})' })}>{symptomStats.topSymptoms.slice(6).map(line)}</Fold>}
                            </>
                        );
                    })()}
                    <div className="mt-4 space-y-4">
                        {twoGroup(symptomStats.moodWithSymptom, symptomStats.moodWithoutSymptom, t('estadoTab.whatMood', 'Humor'), t('estadoTab.withSymptoms', 'com sintomas'), 10)}
                        {twoGroup(symptomStats.consWithSymptom, symptomStats.consWithoutSymptom, t('estadoTab.whatConsDay', 'Consumos por dia'), t('estadoTab.withSymptoms', 'com sintomas'))}
                    </div>
                </div>
            )}

            {/* Intenção e "correu como querias?" — só aparece se houver dados. */}
            <div className="mt-4 empty:hidden"><IntentionStats consumptions={analysisConsumptions} /></div>
        </>
    );
});
