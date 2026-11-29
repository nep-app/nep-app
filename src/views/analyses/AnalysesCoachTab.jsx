import React, { useState, useMemo, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { analyzeMultipleNotes, identifyThemes } from '../../utils/sentimentAnalysis';
import { safeToISODate, getTodayKey } from '../../utils/helpers';
import { useCrossMountMemo } from '../../hooks/useCrossMountMemo';
import { diffPermutation, MIN_PER_WINDOW } from '../../utils/stats';
import { useData } from '../../contexts/DataContext';
import { useMetrics } from '../../contexts/MetricsContext';
import { computeSynthesis, buildSynthesisParagraphs } from '../../utils/synthesis';

// O dia de calendário N dias depois (ou antes, com N negativo) de 'YYYY-MM-DD',
// em hora local. Ao meio-dia para a mudança de hora (verão/inverno) não
// empurrar o resultado para outro dia. "Ontem" e "amanhã" são SEMPRE estes —
// nunca "o registo anterior/seguinte", que pode estar a uma semana de distância.
const somaDias = (key, n) => {
    const d = new Date(`${key}T12:00:00`);
    if (isNaN(d.getTime())) return null;
    d.setDate(d.getDate() + n);
    return safeToISODate(d);
};
const diaSeguinte = (key) => somaDias(key, 1);

// Este registo tem horas de sono? ⚠️ ZERO NÃO É VAZIO: `sleep: 0` é "Não
// dormi", uma noite real de 0 h. Só falta o valor quando o campo não existe
// (ou vem vazio). Com `c.sleep &&` as noites sem dormir desapareciam das
// contas — e eram justamente as que mais pesam.
const temSono = (x) => !!x && x.sleep != null && x.sleep !== '' && !isNaN(parseFloat(x.sleep));

// ===== "A APP TEM DE PODER DIZER NÃO SEI" (CLAUDE.md) =====
// Toda a frase deste separador que diz que duas coisas andam juntas ou que dois
// grupos de dias são diferentes passa por um teste e tem um ramo onde recusa:
//   - dois grupos de dias/registos → diffPermutation (stats.js);
// Poucos dados → diz quantos há e quantos faltam. p ≥ 0,05 → "não se distingue
// do acaso". E nada de linguagem de causa ("afeta", "provoca"): "anda junto".
const PERM_M = 2000; // baralhações do diffPermutation (o valor por omissão)
const media = (arr) => arr.reduce((s, v) => s + v, 0) / arr.length;

// ===== O QUE SAIU DAQUI (pedido da Teresa: "tirar o que não faz sentido") =====
// O texto único lá em cima (utils/synthesis.js) passou a dizer, numa só
// leitura, o que cada bloco antigo dizia aos bocados. Saíram:
// - Resumo (visão geral, comparação com o período anterior, micro-tendência,
//   mg com cobertura) e Síntese e Conclusão (dias dentro/acima da meta):
//   tudo isto está agora no 1.º e 2.º parágrafos do texto.
// - Dias da semana, Emoções e consumos: estão no texto (com o mesmo teste).
// - Dias dentro e acima da meta: as contagens estão no texto; o sono e o humor
//   dos dois grupos repetiam as Correlações.
// - Humor da véspera, Sono e humor, Consumos e o dia seguinte, Hora do 1.º
//   consumo: eram a MESMA pergunta que uma das Correlações (testada outra
//   vez, a contar duas vezes para o "1 em 20"). Ficam só nas Correlações e no texto.
// - Score de sono: pontos inventados pela app (7–8 h = 5/5) e "abaixo do
//   recomendado" sem meta nenhuma. A média de sono está no texto.
// - Regresso à média, Combinações de dias, Perfil emocional, Estado emocional:
//   contagens ou rótulos sem teste ("desafiante", "oscilação alta") que o
//   próprio texto dizia não medirem nada; o Estado emocional repetia a aba Estado.
// - Autoconhecimento / Tu tens o controlo / Compromisso: frases feitas, iguais
//   para toda a gente, com elogio ("isso exige consciência a sério") sem meta.

export const AnalysesCoachTab = React.memo(function AnalysesCoachTab({
    analysisConsumptions,
    analysisWellbeing,
    analysisCycles,
    analysisDailyLogs,
    analysisReflections,
    analysisThoughts,
    goals,
    consumptions,
    mgByDate,
    unloggedDates,
    excludedDays,
    patternsPeriod,
    patternsPeriodOffset,
}) {
    // Para comparar com o período ANTERIOR, o texto precisa dos registos fora
    // do período (sono, humor) e do mg por dia de todos os dias.
    const { cycles: allCycles = [], wellbeingLogs: allWellbeing = [] } = useData();
    const { dailySummary } = useMetrics();

    const _sigCoach = `${analysisConsumptions.length}|${analysisWellbeing.length}|${analysisCycles.length}|${analysisDailyLogs.length}|${analysisReflections.length}|${analysisThoughts.length}|${(goals || []).length}|${patternsPeriod}|${patternsPeriodOffset}|${(unloggedDates && unloggedDates.size) || 0}|${(excludedDays && excludedDays.size) || 0}`;
    const coachData = useCrossMountMemo('analises-coach', _sigCoach, () => {
        if (analysisConsumptions.length === 0 && analysisWellbeing.length === 0) {
            return null;
        }

        // ⚠️ SEM META, NÃO HÁ LIMIAR. Isto era `: 10` — um número inventado pela
        // app que definia o que conta como "dia difícil" para quem nunca pediu
        // meta nenhuma. A null obriga cada secção a não se mostrar em vez de
        // assumir um alvo.
        const frequencyGoal = goals.find(g => g.type === 'reduce_frequency');
        // (Number: um alvo guardado como texto "6" dava "6" + 2 = "62".)
        const difficultThreshold = frequencyGoal && Number.isFinite(Number(frequencyGoal.target)) ? Number(frequencyGoal.target) + 2 : null;

        // Notas do período (ficam no telemóvel; nunca vão para a investigação).
        const allNotes = [
            ...analysisConsumptions.map(c => c.notes || ''),
            ...analysisWellbeing.map(w => w.notes || ''),
            ...analysisCycles.map(c => c.notes || ''),
            ...analysisReflections.map(r => r.answer || ''),
            ...analysisDailyLogs.map(d => d.notes || ''),
            ...analysisThoughts.map(t => t.content || '')
        ].filter(n => n.length > 0);
        const sentimentAnalysis = analyzeMultipleNotes(allNotes);
        const sentimentThemes = identifyThemes(allNotes);

        return { frequencyGoal, difficultThreshold, allNotes, sentimentAnalysis, sentimentThemes };
    });

    // ===== O TEXTO ÚNICO (utils/synthesis.js) =====
    // As permutações correm no telemóvel: as contas fazem-se UMA vez por
    // conjunto de dados/período (guardadas na memória do useCrossMountMemo, que
    // sobrevive a trocar de aba) e só quando esta aba abre (o componente só
    // existe com ela aberta).
    const mgSoma = Object.values(mgByDate || {}).reduce((a, v) => a + v, 0);
    const metasSig = (goals || []).map(g => `${g.type}:${g.target}:${g.tolerance ?? ''}`).join(',');
    const _sigSintese = `${_sigCoach}|${getTodayKey()}|${(consumptions || []).length}|${allCycles.length}|${allWellbeing.length}|${Object.keys(mgByDate || {}).length}|${mgSoma}|${Object.keys(dailySummary || {}).length}|${metasSig}`;
    // Com muitos meses de registos as contas levam um momento no telemóvel:
    // a aba desenha-se primeiro ("A fazer as contas…") e o texto chega logo a
    // seguir, em vez de a aba ficar parada. O resultado fica guardado (fora do
    // componente) enquanto os dados e o período não mudarem.
    // A "caixa" vive na mesma memória do useCrossMountMemo: sobrevive a trocar
    // de aba e é apagada no logout (clearCrossMountMemo), como as outras contas.
    const _sinteseCache = useCrossMountMemo('analises-sintese-caixa', 'v1', () => ({ sig: null, value: undefined }));
    const emCache = _sinteseCache.sig === _sigSintese ? _sinteseCache.value : undefined;
    const [sinteseState, setSinteseState] = useState({ sig: null, value: null });
    const sintese = emCache !== undefined ? emCache : (sinteseState.sig === _sigSintese && _sinteseCache.sig === _sigSintese ? sinteseState.value : undefined);
    useEffect(() => {
        if (_sinteseCache.sig === _sigSintese) return undefined;
        const id = setTimeout(() => {
            const value = (analysisConsumptions.length === 0 && analysisWellbeing.length === 0) ? null : computeSynthesis({
                analysisConsumptions, analysisWellbeing, analysisCycles, analysisDailyLogs,
                mgByDate, consumptions, allWellbeing, allCycles, dailySummary,
                unloggedDates, excludedDays, goals, period: patternsPeriod, offset: patternsPeriodOffset,
            });
            _sinteseCache.sig = _sigSintese;
            _sinteseCache.value = value;
            setSinteseState({ sig: _sigSintese, value });
        }, 30);
        return () => clearTimeout(id);
        // As contas dependem só do que está na assinatura.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [_sigSintese, _sinteseCache]);

    const { t, i18n } = useTranslation();
    const paragrafos = useMemo(
        () => (sintese ? buildSynthesisParagraphs(sintese, { t, lang: i18n.language }) : null),
        [sintese, t, i18n.language]
    );

    // ⚠️ TODOS OS HOOKS ANTES DO "return" ANTECIPADO. Este useState estava
    // depois do `if (!coachData) return` — ao passar de um período sem dados
    // para um com dados, o React via um hook a mais do que no render anterior
    // e a página rebentava ("Rendered more hooks than during the previous
    // render"). Os hooks têm de ser chamados sempre, pela mesma ordem.
    // O texto fica sempre aberto; os pormenores começam fechados.
    const [openSections, setOpenSections] = useState({
        dias: false,
        horarios: false,
        sono: false,
        emocoes: false,
    });

    if (!coachData) {
        return (<div className={('bg-gray-800 border-gray-700 text-gray-400') + ' rounded-xl p-6 border text-center'}>{t('coach.noData')}</div>);
    }

    const {
        frequencyGoal,
        difficultThreshold,
        allNotes,
        sentimentAnalysis,
        sentimentThemes,
    } = coachData;

    // p como aparece no ecrã (3 casas); com b = 0 → "menos de 1 em m", nunca
    // zero. A decisão (< 0,05) usa o MESMO número que se mostra.
    const pShown = (p) => Number(p.toFixed(3));
    const fmtP = (p, m = PERM_M, b = null) => {
        const hits = b != null ? b : Math.round(p * (m + 1)) - 1;
        return hits <= 0
            ? t('coach.pLessThan', { m, defaultValue: 'p: menos de 1 em {{m}}' })
            : t('coach.pValue', { p: pShown(p).toLocaleString(i18n.language), defaultValue: 'p = {{p}}' });
    };
    const isChance = (p) => pShown(p) >= 0.05;
    // "A diferença …" + veredicto, para juntar a frases que já têm os números.
    const verdict = (p, m = PERM_M, b = null) => isChance(p)
        ? t('coach.verdictChance', { p: fmtP(p, m, b), defaultValue: 'não se distingue do acaso ({{p}})' })
        : t('coach.verdictNotChance', { p: fmtP(p, m, b), defaultValue: 'dificilmente é só acaso ({{p}})' });

    const consPorDia = {};
    analysisConsumptions.forEach(c => {
        const d = c.date || safeToISODate(c.timestamp);
        if (d) consPorDia[d] = (consPorDia[d] || 0) + 1;
    });

    const toggleSection = (key) => setOpenSections(prev => ({ ...prev, [key]: !prev[key] }));
    const sectionBtn = (id, icon, title) => (
        <button
            onClick={() => toggleSection(id)}
            aria-expanded={!!openSections[id]}
            className={'w-full flex items-center justify-between px-4 py-3 font-semibold text-left transition-colors ' + (openSections[id] ? 'text-white' : 'text-gray-300 hover:text-white')}
        >
            <span className="flex items-center gap-2"><span>{icon}</span> {title}</span>
            <span className="text-xs" style={{ display: 'inline-block', transform: openSections[id] ? 'rotate(180deg)' : 'none' }}>▼</span>
        </button>
    );

    return (
        <div className="space-y-3">
            {/* Header */}
            <div className="px-1">
                <div className="flex items-center gap-3 mb-1">
                    <span className="text-3xl">💬</span>
                    <h3 className={'text-xl font-bold text-white'}>{t('coach.title')}</h3>
                </div>
                <p className={'text-xs text-gray-400'}>{t('coach.subtitle')}</p>
            </div>

            {/* ── O TEXTO ÚNICO: cinco parágrafos, por esta ordem fixa. ── */}
            {sintese === undefined && (
                <div className="rounded-xl border border-gray-700 bg-gray-800 px-4 py-4 text-sm text-gray-400">
                    {t('sintese.computing', 'A fazer as contas…')}
                </div>
            )}
            {paragrafos && (() => {
                // Arrumado em blocos (pedido da Teresa: "texto corrido é difícil
                // de seguir"). Cores NEUTRAS e só para o estado do teste —
                // azul = distingue-se do acaso, cinzento = não se distingue,
                // tracejado = faltam dados. Nunca verde/vermelho: isto não diz
                // se é bom ou mau (regra do elogio).
                const P = Object.fromEntries(paragrafos.map(p => [p.id, p]));
                const nSinal = sintese.nSinal, nAcaso = sintese.nTestados - sintese.nSinal;
                const nFalta = P.naosei?.itens?.length || 0;
                const Titulo = ({ dot, children }) => (
                    <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-gray-400 mb-1.5">
                        {dot}{children}
                    </p>
                );
                const DOT_SINAL = <span className="inline-block w-2.5 h-2.5 rounded-full bg-sky-400" />;
                const DOT_ACASO = <span className="inline-block w-2.5 h-2.5 rounded-full bg-gray-500" />;
                const DOT_FALTA = <span className="inline-block w-2.5 h-2.5 rounded-full border border-dashed border-gray-400" />;
                const semPontoFinal = (s) => String(s).replace(/[.:]\s*$/, '');
                return (
                <div className="rounded-xl border border-gray-700 bg-gray-800 px-4 py-4 space-y-4 text-sm leading-relaxed">
                    <p className="text-xs text-gray-500">{t('sintese.howMade', 'Escrito pela app a partir das mesmas contas das outras abas — por regras, sem IA, e nada sai do telemóvel.')}</p>

                    {P.numeros && (
                        <div>
                            <Titulo>{semPontoFinal(P.numeros.lead)}</Titulo>
                            <ul className="space-y-1 text-gray-200">
                                {P.numeros.frases.map((f, i) => (
                                    <li key={i} className="flex gap-2"><span className="text-gray-500">·</span><span>{f}</span></li>
                                ))}
                            </ul>
                        </div>
                    )}

                    {sintese.nTestados > 0 && (
                        <div className="grid grid-cols-3 gap-2 text-center">
                            <div className="rounded-lg border border-sky-400/40 bg-sky-400/10 py-2">
                                <div className="font-mono-theme text-lg text-sky-300">{nSinal}</div>
                                <div className="text-[11px] leading-tight text-gray-300">{t('sintese.boxSinal', 'distinguem-se do acaso')}</div>
                            </div>
                            <div className="rounded-lg border border-gray-600 bg-gray-700/40 py-2">
                                <div className="font-mono-theme text-lg text-gray-200">{nAcaso}</div>
                                <div className="text-[11px] leading-tight text-gray-400">{t('sintese.boxAcaso', 'não se distinguem')}</div>
                            </div>
                            <div className="rounded-lg border border-dashed border-gray-600 py-2">
                                <div className="font-mono-theme text-lg text-gray-400">{nFalta}</div>
                                <div className="text-[11px] leading-tight text-gray-500">{t('sintese.boxFalta', 'ainda sem dados')}</div>
                            </div>
                        </div>
                    )}

                    {P.sinal && (
                        <div>
                            <Titulo dot={DOT_SINAL}>{semPontoFinal(P.sinal.lead)}</Titulo>
                            {P.sinal.intro && !(P.sinal.achados?.length > 0) && <p className="text-xs text-gray-400 mb-2">{P.sinal.intro}</p>}
                            {P.sinal.achados?.length > 0 && (
                                <ul className="space-y-2">
                                    {P.sinal.achados.map((f, i) => (
                                        <li key={i} className="border-l-2 border-sky-400 pl-3 text-gray-100">{f}</li>
                                    ))}
                                </ul>
                            )}
                            {P.sinal.rodape && <p className="mt-2 text-xs text-gray-500">{P.sinal.rodape}</p>}
                        </div>
                    )}

                    {P.acaso && (
                        <div>
                            <Titulo dot={DOT_ACASO}>{semPontoFinal(P.acaso.lead)}</Titulo>
                            <div className="flex flex-wrap gap-1.5">
                                {P.acaso.chips.map(c => (
                                    <span key={c.label} className="rounded-full border border-gray-600 bg-gray-700/50 px-2.5 py-0.5 text-xs text-gray-300">
                                        {c.label} <span className="font-mono-theme text-gray-400">· {c.k}</span>
                                    </span>
                                ))}
                            </div>
                            <p className="mt-1.5 text-xs text-gray-500">{t('sintese.p3Chips', 'O número é quantas perguntas foram testadas em cada área.')} {P.acaso.frases[1]}</p>
                        </div>
                    )}

                    {P.naosei && (
                        <details className="group">
                            <summary className="cursor-pointer list-none">
                                <Titulo dot={DOT_FALTA}>
                                    {semPontoFinal(P.naosei.lead)} <span className="font-mono-theme normal-case text-gray-500">({nFalta})</span>
                                    <span className="ml-auto text-gray-500 normal-case group-open:rotate-180 transition-transform">▾</span>
                                </Titulo>
                            </summary>
                            <ul className="space-y-1 text-xs text-gray-400">
                                {P.naosei.itens.map((f, i) => (
                                    <li key={i} className="flex gap-2"><span>·</span><span>{f.charAt(0).toUpperCase() + f.slice(1)}.</span></li>
                                ))}
                            </ul>
                        </details>
                    )}

                    {P.nota && (
                        <div className="rounded-lg bg-gray-900/50 px-3 py-2 text-xs text-gray-400">
                            <strong className="text-gray-300">{P.nota.lead}</strong> {P.nota.frases.join(' ')}
                        </div>
                    )}
                </div>
                );
            })()}

            {/* Os pormenores, numa só caixa, separados por linhas finas. */}
            <p className="px-1 pt-1 text-xs text-gray-500">{t('sintese.detailsIntro', 'Pormenores que o texto não repete:')}</p>
            <div className="rounded-xl border border-gray-700 bg-gray-800 divide-y divide-gray-700">
            {/* ── SECÇÃO 2: DIAS E PADRÕES ── */}
            {sectionBtn('dias', '📅', i18n.language === 'en' ? 'Days & Patterns' : 'Dias e Padrões')}
            {openSections.dias && (
                <div className={'!border-t-0 px-4 pb-5 pt-1 space-y-4 leading-relaxed text-gray-200'}>
                    {/* Saiu daqui "Dias dentro e acima da tua meta": as contagens estão no
                        texto lá em cima, e as comparações de sono e humor entre os dois
                        grupos repetiam as Correlações (sono → consumos, consumos → humor). */}
                    {(() => {
                    // Secção sem nada para mostrar → diz que não há dados (em vez de ficar vazia).
                    const _blocos = [
                    /* Momentum/Streaks */
                    (() => {
                        if (analysisConsumptions.length < 5) return null;

                        // ⚠️ ISTO CALCULAVA A MEDIANA DOS PRÓPRIOS DIAS E CHAMAVA-LHE
                        // "as tuas metas". Não havia meta nenhuma: a app inventava o
                        // alvo a partir dos dados da pessoa e depois aplaudia-a por o
                        // cumprir ("🎉 estás nessa streak AGORA!").
                        // Pior do que uma opinião — parecia um número dela.
                        // E por construção metade dos dias ficam sempre "dentro": a
                        // mediana não é um alvo, é uma propriedade da distribuição. O
                        // "recorde" até descia sozinho à medida que a mediana mudava.
                        // Agora: só existe com uma meta REAL de frequência, e o limite
                        // é o alvo que a pessoa definiu.
                        if (!frequencyGoal) return null;
                        const target = Math.max(1, parseInt(frequencyGoal.target, 10));
                        if (!target || isNaN(target)) return null;

                        // Agrupar por dia
                        const consumptionsByDate = {};
                        analysisConsumptions.forEach(c => {
                            if (!consumptionsByDate[c.date]) consumptionsByDate[c.date] = 0;
                            consumptionsByDate[c.date]++;
                        });

                        // Ordenar por data
                        const sortedDates = Object.keys(consumptionsByDate).sort();
                        let maxStreak = 0, currentStreak = 0, maxStreakEnd = null, isCurrentStreakActive = false;

                        sortedDates.forEach((date, idx) => {
                            // "Seguidos" = dias de calendário seguidos, não registos
                            // seguidos (um buraco de uma semana não é sequência).
                            if (idx > 0 && diaSeguinte(sortedDates[idx - 1]) !== date) currentStreak = 0;
                            if (consumptionsByDate[date] <= target) {
                                currentStreak++;
                                if (currentStreak > maxStreak) {
                                    maxStreak = currentStreak;
                                    maxStreakEnd = date;
                                }
                                if (idx === sortedDates.length - 1) isCurrentStreakActive = true;
                            } else {
                                currentStreak = 0;
                                isCurrentStreakActive = false;
                            }
                        });

                        if (maxStreak < 2) return null;

                        return (
                            <p>
                                🔥 <strong className={('text-white')}>{t('coach.momentumLabel')}</strong>{' '}
                                {t('coach.momentumRecord', { n: maxStreak, label: t(maxStreak === 1 ? 'coach.day_singular' : 'coach.day_plural'), target })}
                                {isCurrentStreakActive && maxStreak === currentStreak ? (
                                    <> <span className={'font-medium ' + ('text-green-400')}>{t('coach.momentumActiveStreak')}</span></>
                                ) : maxStreakEnd ? (
                                    <> {t('coach.momentumPastStreak', { date: new Date(maxStreakEnd + 'T12:00:00').toLocaleDateString(i18n.language, { day: 'numeric', month: 'long' }) })}</>
                                ) : null}
                            </p>
                        );
                    })(),

                    /* Outliers */
                    (() => {
                        if (analysisConsumptions.length < 5) return null;

                        // Agrupar por dia
                        const consumptionsByDate = {};
                        analysisConsumptions.forEach(c => {
                            if (!consumptionsByDate[c.date]) consumptionsByDate[c.date] = 0;
                            consumptionsByDate[c.date]++;
                        });

                        const dailyCounts = Object.entries(consumptionsByDate).map(([date, count]) => ({date, count}));
                        const avgDaily = dailyCounts.reduce((sum, d) => sum + d.count, 0) / dailyCounts.length;

                        // Top 3 dias mais altos
                        const topDays = dailyCounts.sort((a, b) => b.count - a.count).slice(0, 3);

                        if (topDays.length === 0 || topDays[0].count < avgDaily + 2) return null;

                        const top1 = topDays[0];
                        const diffFromAvg = (top1.count - avgDaily).toFixed(0);

                        // Buscar emoções/wellbeing do dia top 1 outlier
                        const top1Wellbeing = analysisWellbeing.find(w => (w.date || safeToISODate(w.timestamp)) === top1.date);
                        const top1Emotions = top1Wellbeing?.emotions || [];
                        const top1Mood = top1Wellbeing?.mood ? parseInt(top1Wellbeing.mood) : null;

                        // Buscar reflexões/notes desse dia
                        const top1Reflection = analysisReflections.find(r => (r.date || safeToISODate(r.timestamp)) === top1.date);
                        const top1Note = top1Reflection?.answer || null;

                        return (
                            <p>
                                📍 <strong className={('text-white')}>{t('coach.outliersLabel')}</strong>{' '}
                                {topDays.length === 1
                                    ? t('coach.outliersTopDay', { date: new Date(top1.date + 'T12:00:00').toLocaleDateString(i18n.language, { day: 'numeric', month: 'long' }), n: top1.count, diff: diffFromAvg, avg: avgDaily.toFixed(1) })
                                    : t('coach.outliersTopDayN', { date: new Date(top1.date + 'T12:00:00').toLocaleDateString(i18n.language, { day: 'numeric', month: 'long' }), n: top1.count, diff: diffFromAvg, avg: avgDaily.toFixed(1), k: topDays.length })}
                                {top1Emotions.length > 0 && (
                                    <> <strong className={('text-white')}>{top1Emotions.join(', ')}</strong>{top1Mood && <> ({top1Mood}/10)</>}.</>
                                )}
                                {topDays.length > 1 && (
                                    <> {t('coach.outliersOtherPeaks')} {topDays.slice(1).map((d, i) => (
                                        <span key={d.date}>
                                            {i > 0 && ', '}
                                            {new Date(d.date + 'T12:00:00').toLocaleDateString(i18n.language, { day: 'numeric', month: 'short' })} ({d.count})
                                        </span>
                                    ))}.</>
                                )}
                                {/* Antes: "Outliers não são falhas… Que gap de necessidades foi
                                    preenchido?" / "Repara no padrão emocional" — interpretação
                                    a partir de UM dia. Ficam só os factos desse dia. */}
                            </p>
                        );
                    })(),

                    /* Cascade */
                    (() => {
                        if (analysisConsumptions.length < 15) return null;
                        if (difficultThreshold == null) return null; // sem meta, sem "dia difícil"

                        // Agrupar por dia
                        const consumptionsByDate = {};
                        analysisConsumptions.forEach(c => {
                            if (!consumptionsByDate[c.date]) consumptionsByDate[c.date] = 0;
                            consumptionsByDate[c.date]++;
                        });

                        // Ordenar por data
                        const sortedDates = Object.keys(consumptionsByDate).sort();

                        // ⚠️ DUAS CORRECÇÕES AQUI.
                        //
                        // 1. Dias SEGUIDOS a sério. `sortedDates` são as datas COM
                        //    registos, não o calendário: uma "cascata" podia ser
                        //    dois dias difíceis separados por uma semana.
                        //
                        // 2. COMPARAR COM O ACASO. Contar sequências e chamar-lhes
                        //    "padrão" não prova nada: se uma pessoa tem dias difíceis
                        //    em 44% dos dias, sequências de 2 e 3 acontecem o tempo
                        //    todo só por acaso. Nos dados reais da utilizadora um dia
                        //    difícil é seguido de outro 42,8% das vezes, contra 46,2%
                        //    depois de um dia normal — diferença NEGATIVA, p = 0,71.
                        //    A app estava a avisá-la de um arrastamento que não existe.
                        //    Agora mostra-se o esperado ao acaso ao lado do observado,
                        //    e o texto só fala em padrão se o observado o ultrapassar.
                        const saoSeguidos = (a, b) => Math.round(
                            (new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 86400000
                        ) === 1;

                        let cascadeEvents = 0, longestCascade = 0, currentCascade = 0;
                        let diasDificeis = 0;

                        sortedDates.forEach((date, idx) => {
                            const dificil = consumptionsByDate[date] >= difficultThreshold;
                            if (dificil) diasDificeis++;
                            const seguido = idx > 0 && saoSeguidos(sortedDates[idx - 1], date);
                            if (dificil && (seguido || currentCascade === 0)) {
                                currentCascade = (dificil && seguido) ? currentCascade + 1 : 1;
                                if (currentCascade > longestCascade) longestCascade = currentCascade;
                                if (currentCascade === 2) cascadeEvents++;
                            } else {
                                currentCascade = dificil ? 1 : 0;
                                if (currentCascade > longestCascade) longestCascade = currentCascade;
                            }
                        });

                        if (cascadeEvents === 0 && longestCascade < 2) return null;

                        // ⚠️ O "esperado ao acaso" de antes comparava coisas
                        // diferentes: contava EPISÓDIOS observados (uma sequência de
                        // 18 dias = 1) contra PARES esperados. Agora testa-se a
                        // pergunta certa, com pares de dias de calendário seguidos:
                        // depois de um dia acima, o seguinte é mais vezes acima do
                        // que depois dos outros dias? (diffPermutation em 0/1)
                        const depoisDificil = [], depoisOutro = [];
                        sortedDates.forEach((date, idx) => {
                            if (idx === 0 || !saoSeguidos(sortedDates[idx - 1], date)) return;
                            const hoje1 = consumptionsByDate[date] >= difficultThreshold ? 1 : 0;
                            if (consumptionsByDate[sortedDates[idx - 1]] >= difficultThreshold) depoisDificil.push(hoje1);
                            else depoisOutro.push(hoje1);
                        });
                        const poucos = depoisDificil.length < MIN_PER_WINDOW || depoisOutro.length < MIN_PER_WINDOW;
                        const test = poucos ? null : diffPermutation(depoisOutro, depoisDificil);
                        const pctOf = (arr) => arr.length ? Math.round(media(arr) * 100) : 0;

                        return (
                            <p>
                                🌊 <strong className={('text-white')}>{t('coach.cascadeLabel')}</strong>
                                {longestCascade >= 2 ? (
                                    <> {t('coach.cascadeDetected', { n: cascadeEvents, label: t(cascadeEvents === 1 ? 'coach.episode_singular' : 'coach.episode_plural'), longest: longestCascade, threshold: difficultThreshold })}
                                    {' '}<span className={('text-gray-400')}>
                                        {poucos
                                            ? t('coach.cascadeFew', { nA: depoisDificil.length, nB: depoisOutro.length, min: MIN_PER_WINDOW, defaultValue: 'Para ver se um dia acima puxa o seguinte são precisos {{min}} pares de dias seguidos de cada tipo (há {{nA}} e {{nB}}).' })
                                            : t('coach.cascadeTest', { a: pctOf(depoisDificil), nA: depoisDificil.length, b: pctOf(depoisOutro), nB: depoisOutro.length, verdict: verdict(test.p), defaultValue: 'Depois de um dia acima, o seguinte também foi acima em {{a}}% das vezes (de {{nA}}); depois dos outros dias, em {{b}}% (de {{nB}}). A diferença {{verdict}}.' })}
                                    </span>
                                    </>
                                ) : (
                                    <> {t('coach.cascadeNone')}</>
                                )}
                            </p>
                        );
                    })(),
                    ].filter(Boolean);
                    if (_blocos.length === 0) return <p className="text-gray-500 text-sm italic text-center py-2">{t('coach.noData')}</p>;
                    return _blocos.map((b, i) => <React.Fragment key={`dias-${i}`}>{b}</React.Fragment>);
                    })()}
                </div>
            )}

            {/* ── SECÇÃO 3: HORÁRIOS E RISCOS ── */}
            {sectionBtn('horarios', '⏰', i18n.language === 'en' ? 'Timing' : 'Horários')}
            {openSections.horarios && (
                <div className={'!border-t-0 px-4 pb-5 pt-1 space-y-4 leading-relaxed text-gray-200'}>
                    {(() => {
                    const _horarioBlocks = [

                    /* Vulnerability Windows */
                    (() => {
                        if (analysisConsumptions.length < 10) return null;

                        // Calcular consumos por hora
                        const byHour = {};
                        for (let h = 0; h < 24; h++) byHour[h] = 0;

                        analysisConsumptions.forEach(c => {
                            const hour = new Date(c.timestamp).getHours();
                            byHour[hour]++;
                        });

                        // Detectar janelas de 4h com maior concentração
                        let maxWindowCount = 0, maxWindowStart = 0;
                        for (let start = 0; start < 24; start++) {
                            let windowCount = 0;
                            for (let i = 0; i < 4; i++) {
                                windowCount += byHour[(start + i) % 24];
                            }
                            if (windowCount > maxWindowCount) {
                                maxWindowCount = windowCount;
                                maxWindowStart = start;
                            }
                        }

                        const concentrationPercent = Math.round((maxWindowCount / analysisConsumptions.length) * 100);

                        const formatWindow = (start) => {
                            const end = (start + 4) % 24;
                            return `${String(start).padStart(2, '0')}h-${String(end).padStart(2, '0')}h`;
                        };

                        // Categorizar janela
                        let windowTypeKey = '';
                        if (maxWindowStart >= 22 || maxWindowStart <= 2) windowTypeKey = 'coach.windowNight';
                        else if (maxWindowStart >= 6 && maxWindowStart <= 11) windowTypeKey = 'coach.windowMorning';
                        else if (maxWindowStart >= 12 && maxWindowStart <= 17) windowTypeKey = 'coach.windowAfternoon';
                        else windowTypeKey = 'coach.windowEveningNight';

                        // Mostrar SEMPRE a janela de maior consumo (com ≥10 consumos há
                        // sempre uma). Se houver pico forte (≥50%), enquadra-se como janela
                        // de risco; se o consumo estiver espalhado, é uma observação neutra
                        // (tom observacional, sem alarmismo).
                        // Antes: com ≥50% chamava-lhe "Janela de Vulnerabilidade" e
                        // com ≥70% dava um aviso a amarelo. É só onde os consumos
                        // caem: descreve-se, sem rótulo de risco nem cor de alarme.
                        const concentrated = concentrationPercent >= 50;
                        return (
                            <p>
                                ⏰ <strong className={'text-white'}>
                                    {t('coach.peakWindowLabel')}
                                </strong>{' '}
                                {t('coach.vulnerabilityText', { pct: concentrationPercent, window: formatWindow(maxWindowStart), type: t(windowTypeKey) })}
                                {' '}<span className={('text-gray-400')}>
                                    {concentrated
                                        ? t('coach.peakWindowConcentrated', 'Mais de metade dos teus consumos cai nestas 4 horas.')
                                        : t('coach.peakWindowSpread')}
                                </span>
                            </p>
                        );
                    })(),

                    /* Trigger Mapping */
                    (() => {
                        if (analysisConsumptions.length < 10 || analysisCycles.length < 5) return null;

                        // ⚠️ ANTES: "X% dos consumos tardios aconteceram em dias com <6h
                        // sono. Padrão forte… Melhorar o sono pode ser uma alavanca" —
                        // sem comparar com os OUTROS dias (se quase todas as noites
                        // têm <6h, 60% não diz nada), e com linguagem de causa. E uma
                        // 2.ª parte escolhia a emoção mais comum nos dias de muitos
                        // consumos e chamava-lhe "trigger primário validado — não é
                        // especulação". Essa saiu: as emoções são comparadas, com
                        // teste e todas pela mesma ordem, em "Emoções e consumo".
                        // Agora: dias com consumos entre as 00h e as 06h vs os outros
                        // dias com consumo, na parte com menos de 6h de sono.
                        const sonoPorDia = new Map();
                        analysisCycles.forEach(c => {
                            const d = c.date || safeToISODate(c.timestamp);
                            if (d && temSono(c)) sonoPorDia.set(d, parseFloat(c.sleep));
                        });
                        const diasTardios = new Set(analysisConsumptions
                            .filter(c => { const h = new Date(c.timestamp).getHours(); return h >= 0 && h < 6; })
                            .map(c => c.date || safeToISODate(c.timestamp)));
                        const comTardio = [], semTardio = [];
                        Object.keys(consPorDia).forEach(d => {
                            if (!sonoPorDia.has(d)) return;
                            (diasTardios.has(d) ? comTardio : semTardio).push(sonoPorDia.get(d) < 6 ? 1 : 0);
                        });
                        if (comTardio.length === 0) return null;
                        if (comTardio.length < MIN_PER_WINDOW || semTardio.length < MIN_PER_WINDOW) {
                            return (
                                <p>
                                    🔗 <strong className="text-white">{t('coach.triggerMappingLabel')}</strong>{' '}
                                    <span className="text-gray-400">{t('coach.lateSleepFew', { nA: comTardio.length, nB: semTardio.length, min: MIN_PER_WINDOW, defaultValue: 'Para comparar o sono dos dias com consumos entre as 00h e as 06h com o dos outros dias são precisos {{min}} dias de cada, com sono registado (há {{nA}} e {{nB}}).' })}</span>
                                </p>
                            );
                        }
                        const test = diffPermutation(semTardio, comTardio);
                        return (
                            <p>
                                🔗 <strong className="text-white">{t('coach.triggerMappingLabel')}</strong>{' '}
                                {t('coach.lateSleepCompare', { a: Math.round(media(comTardio) * 100), nA: comTardio.length, b: Math.round(media(semTardio) * 100), nB: semTardio.length, defaultValue: 'Nos dias com consumos entre as 00h e as 06h, {{a}}% tinham menos de 6h de sono registado ({{nA}} dias); nos outros dias com consumo, {{b}}% ({{nB}} dias).' })}
                                {' '}<span className="text-gray-400">{t('coach.diffSentence', { verdict: verdict(test.p) })}</span>
                            </p>
                        );
                    })(),

                    ].filter(Boolean);
                    if (_horarioBlocks.length === 0) {
                        return <p className="text-gray-500 text-sm italic text-center py-2">{t('coach.noData')}</p>;
                    }
                    return _horarioBlocks.map((block, i) => <React.Fragment key={`horario-${i}`}>{block}</React.Fragment>);
                    })()}
                </div>
            )}

            {/* ── SECÇÃO 4: SONO ── */}
            {sectionBtn('sono', '💤', i18n.language === 'en' ? 'Sleep' : 'Sono')}
            {openSections.sono && (
                <div className={'!border-t-0 px-4 pb-5 pt-1 space-y-4 leading-relaxed text-gray-200'}>
                    {(() => {
                    // Secção sem nada para mostrar → diz que não há dados (em vez de ficar vazia).
                    const _blocos = [
                    /* No Sleep Days */
                    (() => {
                        if (analysisConsumptions.length === 0) return null;

                        // Separar datas em "sem sono" e "com sono"
                        const uniqueConsDates = new Set();
                        analysisConsumptions.forEach(c => { if (c.date) uniqueConsDates.add(c.date); });

                        // ⚠️ AQUI ESTAVA O MESMO ERRO DE SEMPRE: "não há registo de
                        // sono" era tratado como "não dormiu". Nos dados reais, dos
                        // 29 dias que a app chamava "sem dormir", 25 não tinham
                        // registo NENHUM de ciclo — ela só não registou. E o texto
                        // acrescentava "a privação de sono pode intensificar efeitos
                        // e craving", ou seja, uma afirmação clínica em cima de dados
                        // que não existem.
                        //
                        // Agora: só conta como pouco sono o que foi MEDIDO. Dias sem
                        // registo saem da comparação e são contados à parte, para a
                        // pessoa poder preenchê-los se quiser.
                        const LIMIAR_POUCO_SONO = 3; // horas

                        const horasPorDia = new Map();
                        analysisCycles.forEach(c => {
                            const d = c.date || (c.timestamp ? safeToISODate(c.timestamp) : null);
                            const v = parseFloat(c.sleep);
                            if (d && !isNaN(v)) horasPorDia.set(d, Math.min(horasPorDia.get(d) ?? Infinity, v));
                        });
                        analysisWellbeing.forEach(w => {
                            const d = w.date || (w.timestamp ? safeToISODate(w.timestamp) : null);
                            const v = parseFloat(w.sleep);
                            if (d && !isNaN(v)) horasPorDia.set(d, Math.min(horasPorDia.get(d) ?? Infinity, v));
                        });

                        const noSleepDates = new Set();   // pouco sono, MEDIDO
                        const withSleepDates = new Set(); // sono normal, MEDIDO
                        const semRegistoDeSono = new Set(); // não se sabe — fora das contas

                        uniqueConsDates.forEach(date => {
                            const h = horasPorDia.get(date);
                            if (h == null) semRegistoDeSono.add(date);
                            else if (h <= LIMIAR_POUCO_SONO) noSleepDates.add(date);
                            else withSleepDates.add(date);
                        });

                        if (noSleepDates.size === 0) return null;
                        // Antes bastavam 3 noites de cada lado e "Consumiste mais nesses
                        // dias" saía de uma diferença de 15%, sem teste. Agora: 5 de
                        // cada lado e teste; com menos, diz-se quantas há.
                        if (noSleepDates.size < MIN_PER_WINDOW || withSleepDates.size < MIN_PER_WINDOW) {
                            return (
                                <p>
                                    😴 <strong className={('text-cyan-400')}>{t('coach.noSleepAnalysisLabel')}</strong>{' '}
                                    <span className="text-gray-400">{t('coach.noSleepFew', { n: noSleepDates.size, m: withSleepDates.size, min: MIN_PER_WINDOW, defaultValue: 'Há {{n}} noites com 3h ou menos registadas e {{m}} com mais — para comparar são precisas {{min}} de cada.' })}</span>
                                    {semRegistoDeSono.size > 0 && (
                                        <> <span className={('text-gray-500')}>{t('coach.noSleepUnlogged', { n: semRegistoDeSono.size })}</span></>
                                    )}
                                </p>
                            );
                        }

                        // Consumos por dia: pouco sono vs o resto (um valor por dia)
                        const consNoSleep = [...noSleepDates].map(d => consPorDia[d] || 0);
                        const consWithSleep = [...withSleepDates].map(d => consPorDia[d] || 0);
                        const avgConsNoSleep = media(consNoSleep);
                        const avgConsWithSleep = media(consWithSleep);
                        const testCons = diffPermutation(consWithSleep, consNoSleep);

                        // Humor e energia: média por dia, nos dois grupos
                        const porDiaMedia = (campo, dias) => {
                            const m = {};
                            analysisWellbeing.forEach(w => {
                                const d = w.date || (w.timestamp ? safeToISODate(w.timestamp) : null);
                                if (!d || !dias.has(d) || w[campo] == null || isNaN(parseFloat(w[campo]))) return;
                                (m[d] = m[d] || []).push(parseFloat(w[campo]));
                            });
                            return Object.values(m).map(media);
                        };
                        const moodNoSleep = porDiaMedia('mood', noSleepDates), moodWithSleep = porDiaMedia('mood', withSleepDates);
                        const energyNoSleep = porDiaMedia('energy', noSleepDates), energyWithSleep = porDiaMedia('energy', withSleepDates);
                        const hasMoodData = moodNoSleep.length > 0 && moodWithSleep.length > 0;
                        const hasEnergyData = energyNoSleep.length > 0 && energyWithSleep.length > 0;
                        const linhaTeste = (a, b, what) => {
                            if (a.length === 0 || b.length === 0) return null;
                            if (a.length < MIN_PER_WINDOW || b.length < MIN_PER_WINDOW) {
                                return t('coach.groupFew', { what, nA: a.length, nB: b.length, min: MIN_PER_WINDOW });
                            }
                            return t('coach.groupTest', { what, verdict: verdict(diffPermutation(b, a).p) });
                        };

                        return (
                            <p>
                                😴 <strong className={('text-cyan-400')}>{t('coach.noSleepAnalysisLabel')}</strong>{' '}
                                {t('coach.noSleepCompare', {
                                    n: noSleepDates.size,
                                    avgCons: avgConsNoSleep.toFixed(1),
                                    avgConsS: avgConsWithSleep.toFixed(1)
                                })}
                                {' '}<span className="text-gray-400">{t('coach.diffSentence', { verdict: verdict(testCons.p) })}</span>
                                {hasMoodData && (
                                    <> {t('coach.noSleepMoodEnergy', {
                                        mood: media(moodNoSleep).toFixed(1),
                                        energy: hasEnergyData ? media(energyNoSleep).toFixed(1) : '–',
                                        moodS: media(moodWithSleep).toFixed(1),
                                        energyS: hasEnergyData ? media(energyWithSleep).toFixed(1) : '–'
                                    })}
                                    {' '}<span className="text-gray-400">{[linhaTeste(moodNoSleep, moodWithSleep, t('coach.whatMood', 'Humor')), linhaTeste(energyNoSleep, energyWithSleep, t('coach.whatEnergy', 'Energia'))].filter(Boolean).join(' ')}</span></>
                                )}
                                {!hasMoodData && <> {t('coach.noSleepNoWellbeing')}</>}
                                {semRegistoDeSono.size > 0 && (
                                    <> <span className={('text-gray-500')}>{t('coach.noSleepUnlogged', { n: semRegistoDeSono.size })}</span></>
                                )}
                            </p>
                        );
                    })(),

                    /* ===== HORAS DOS CONSUMOS NOS DIAS SEM SONO REGISTADO =====
                       A pergunta da Teresa: nos dias sem horas de sono, "os consumos
                       são a que horas? Não dá para perceber se são constantes e se
                       realmente não dormi."

                       Medido nos dados dela: dá, mas só num sentido. O maior intervalo
                       sem consumos DENTRO do dia de calendário (é aí que o sono dela
                       cai — deita-se de madrugada e acorda à tarde do mesmo dia)
                       correlaciona-se com as horas de sono registadas: r = 0,43 em 288
                       dias. Um intervalo de 8h ou mais aparece em 141 noites de sono
                       normal e em 1 de sono curto. Mas o contrário não se sustenta: das
                       noites com intervalo curto, a maioria tinha sono normal — pode
                       estar acordada horas sem consumir.

                       Por isso este bloco mostra o FACTO (o intervalo, e a que horas
                       foi) e deixa a conclusão para ela. A regra de leitura não está
                       escrita à mão: é contada nos dias dela, e se não houver dias
                       suficientes o bloco diz que não dá para comparar. */
                    (() => {
                        const LIMIAR_POUCO_SONO = 3;   // horas de sono
                        const INTERVALO_LONGO = 8;     // horas sem consumos
                        const INTERVALO_CURTO = 4;
                        const MIN_DIAS_REFERENCIA = 20;
                        const MIN_SUBGRUPO = 5;        // noites de cada lado antes de falar
                        const hoje = getTodayKey();

                        const horasPorDia = new Map();
                        analysisCycles.forEach(c => {
                            const d = c.date || (c.timestamp ? safeToISODate(c.timestamp) : null);
                            const v = parseFloat(c.sleep);
                            if (d && !isNaN(v)) horasPorDia.set(d, Math.min(horasPorDia.get(d) ?? Infinity, v));
                        });
                        analysisWellbeing.forEach(w => {
                            const d = w.date || (w.timestamp ? safeToISODate(w.timestamp) : null);
                            const v = parseFloat(w.sleep);
                            if (d && !isNaN(v)) horasPorDia.set(d, Math.min(horasPorDia.get(d) ?? Infinity, v));
                        });

                        // Consumos agrupados pelo dia de calendário, em hora local.
                        const porDia = new Map();
                        analysisConsumptions.forEach(c => {
                            const d = c.date || (c.timestamp ? safeToISODate(c.timestamp) : null);
                            if (!d || !c.timestamp) return;
                            const ms = new Date(c.timestamp).getTime();
                            if (isNaN(ms)) return;
                            if (!porDia.has(d)) porDia.set(d, []);
                            porDia.get(d).push(ms);
                        });

                        // Maior intervalo entre dois consumos seguidos do mesmo dia.
                        // Com menos de 2 consumos não existe intervalo: fica a null e o
                        // dia mostra-se sem número em vez de com um zero inventado.
                        const intervaloPorDia = new Map();
                        porDia.forEach((lista, d) => {
                            if (lista.length < 2) { intervaloPorDia.set(d, null); return; }
                            const ord = [...lista].sort((a, b) => a - b);
                            let maior = 0, inicio = ord[0];
                            for (let i = 1; i < ord.length; i++) {
                                const h = (ord[i] - ord[i - 1]) / 3600000;
                                if (h > maior) { maior = h; inicio = ord[i - 1]; }
                            }
                            intervaloPorDia.set(d, { horas: maior, inicio, fim: inicio + maior * 3600000, n: ord.length });
                        });

                        // Hoje fica de fora: o dia ainda não acabou e a noite ainda
                        // não aconteceu, por isso o intervalo de hoje não quer dizer
                        // nada sobre dormir.
                        const semRegisto = [...porDia.keys()]
                            .filter(d => d !== hoje && horasPorDia.get(d) == null)
                            .sort((a, b) => b.localeCompare(a));

                        if (semRegisto.length === 0) return null;

                        // Referência: só dias em que o sono FOI registado e há intervalo.
                        const ref = [...porDia.keys()]
                            .filter(d => d !== hoje && horasPorDia.get(d) != null && intervaloPorDia.get(d))
                            .map(d => ({ gap: intervaloPorDia.get(d).horas, sono: horasPorDia.get(d) }));

                        const longos = ref.filter(r => r.gap >= INTERVALO_LONGO);
                        const curtos = ref.filter(r => r.gap < INTERVALO_CURTO);
                        const longosComSono = longos.filter(r => r.sono > LIMIAR_POUCO_SONO).length;
                        const curtosComPouco = curtos.filter(r => r.sono <= LIMIAR_POUCO_SONO).length;

                        // A app só explica como ler o intervalo se tiver dias dela para
                        // o sustentar: 20 dias com sono registado E pelo menos 5 noites
                        // de cada lado. Sem isso, mostra as horas e cala-se — dizer
                        // "2 de 2" soaria a certeza e são duas noites.
                        const temReferencia = ref.length >= MIN_DIAS_REFERENCIA
                            && longos.length >= MIN_SUBGRUPO && curtos.length >= MIN_SUBGRUPO;

                        const dm = d => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
                        const hm = ms => {
                            const x = new Date(ms);
                            return `${String(x.getHours()).padStart(2, '0')}:${String(x.getMinutes()).padStart(2, '0')}`;
                        };

                        const MOSTRAR = 8;
                        const visiveis = semRegisto.slice(0, MOSTRAR);

                        return (
                            <div>
                                <p>
                                    🕐 <strong className={('text-cyan-400')}>{t('coach.gapTitle')}</strong>{' '}
                                    {t('coach.gapIntro', { n: semRegisto.length })}
                                </p>
                                <p className="mt-2 text-gray-400">
                                    {temReferencia
                                        ? t('coach.gapRule', {
                                            ref: ref.length,
                                            longH: INTERVALO_LONGO,
                                            longN: longos.length,
                                            longSlept: longosComSono,
                                            shortH: INTERVALO_CURTO,
                                            shortN: curtos.length,
                                            shortLittle: curtosComPouco,
                                            thr: LIMIAR_POUCO_SONO
                                        })
                                        : ref.length < MIN_DIAS_REFERENCIA
                                            ? t('coach.gapNoRule', { ref: ref.length, min: MIN_DIAS_REFERENCIA })
                                            : t('coach.gapNoRuleGroups', {
                                                longH: INTERVALO_LONGO,
                                                longN: longos.length,
                                                shortH: INTERVALO_CURTO,
                                                shortN: curtos.length,
                                                min: MIN_SUBGRUPO
                                            })}
                                </p>
                                <ul className="mt-2 space-y-1">
                                    {visiveis.map(d => {
                                        const iv = intervaloPorDia.get(d);
                                        return (
                                            <li key={d} className="text-gray-300">
                                                <span className="font-medium">{dm(d)}</span>{' · '}
                                                {iv
                                                    ? t('coach.gapRow', {
                                                        n: iv.n,
                                                        gap: iv.horas.toFixed(1),
                                                        from: hm(iv.inicio),
                                                        to: hm(iv.fim)
                                                    })
                                                    : <span className="text-gray-500">{t('coach.gapRowNoGap')}</span>}
                                            </li>
                                        );
                                    })}
                                </ul>
                                {semRegisto.length > MOSTRAR && (
                                    <p className="mt-1 text-gray-500">{t('coach.gapMore', { n: semRegisto.length - MOSTRAR })}</p>
                                )}
                            </div>
                        );
                    })(),
                    ].filter(Boolean);
                    if (_blocos.length === 0) return <p className="text-gray-500 text-sm italic text-center py-2">{t('coach.noData')}</p>;
                    return _blocos.map((b, i) => <React.Fragment key={`sono-${i}`}>{b}</React.Fragment>);
                    })()}

                </div>
            )}

            {/* ── SECÇÃO 5: EMOÇÕES E BEM-ESTAR ── */}
            {sectionBtn('emocoes', '🌈', i18n.language === 'en' ? 'Emotions & Wellbeing' : 'Emoções e Bem-estar')}
            {openSections.emocoes && (
                <div className={'!border-t-0 px-4 pb-5 pt-1 space-y-4 leading-relaxed text-gray-200'}>
                    {/* Self-care Context */}
                    {(() => {
                        if (analysisWellbeing.length < 5) return null;

                        // ⚠️ ANTES: comparava a média dos dias com cada área com a média
                        // de TODOS os dias com consumo, sem teste, ordenava as áreas
                        // pela diferença e dizia "Forte associação" / "Correlação
                        // inesperada — explorar". Agora: por dia, dias com a área vs
                        // dias com registo de bem-estar sem ela, pela ordem fixa
                        // (água, comida, socialização), cada uma com o seu teste.
                        const areas = { water: new Set(), food: new Set(), social: new Set() };
                        const diasBemEstar = new Set();
                        analysisWellbeing.forEach(w => {
                            const wDate = w.date || safeToISODate(w.timestamp);
                            if (!wDate) return;
                            diasBemEstar.add(wDate);
                            if (w.water === true || (w.waterGlasses > 0)) areas.water.add(wDate);
                            if (w.food === true) areas.food.add(wDate);
                            if (w.social === true) areas.social.add(wDate);
                        });
                        const areaNames = { water: t('coach.selfCareContextWater'), food: t('coach.selfCareContextFood'), social: t('coach.selfCareContextSocial') };
                        const linhas = [];
                        let algumTestado = false;
                        ['water', 'food', 'social'].forEach(area => {
                            const com = [...areas[area]].map(d => consPorDia[d] || 0);
                            const sem = [...diasBemEstar].filter(d => !areas[area].has(d)).map(d => consPorDia[d] || 0);
                            if (com.length === 0) return;
                            if (com.length < MIN_PER_WINDOW || sem.length < MIN_PER_WINDOW) {
                                linhas.push(t('coach.selfCareFew', { area: areaNames[area], nA: com.length, nB: sem.length, min: MIN_PER_WINDOW, defaultValue: 'Dias com {{area}}: poucos para comparar ({{nA}} com e {{nB}} sem; são precisos {{min}} de cada).' }));
                                return;
                            }
                            const r = diffPermutation(sem, com);
                            algumTestado = true;
                            linhas.push(t('coach.selfCareCompare', { area: areaNames[area], a: media(com).toFixed(1), nA: com.length, b: media(sem).toFixed(1), nB: sem.length, verdict: verdict(r.p), defaultValue: 'Dias com {{area}}: {{a}} consumos/dia ({{nA}} dias); sem: {{b}} ({{nB}} dias) — {{verdict}}.' }));
                        });
                        if (linhas.length === 0) return null;

                        return (
                            <p>
                                💧 <strong className={('text-white')}>{t('coach.selfCareContextLabel')}</strong>{' '}
                                {linhas.join(' ')}
                                {algumTestado && <> <span className={('text-gray-400')}>{t('coach.selfCareContextNote')}</span></>}
                            </p>
                        );
                    })()}

                    {/* Notes / Sentiment Analysis */}
                    <p>
                        {allNotes.length > 0 ? (
                            <>
                                📝 <strong className={('text-white')}>{t('coach.notesLabel', { n: sentimentAnalysis.noteCount })}</strong>
                                {(() => {
                                    // Calcular sentimento com base na DISTRIBUIÇÃO em vez da média
                                    const dist = sentimentAnalysis.distribution;
                                    const total = sentimentAnalysis.noteCount;
                                    const positivePercent = Math.round(((dist.very_positive + dist.positive) / total) * 100);
                                    const negativePercent = Math.round(((dist.very_negative + dist.negative) / total) * 100);
                                    const neutralPercent = Math.round((dist.neutral / total) * 100);

                                    // Classificar com base na distribuição
                                    let realOverall = 'neutral';
                                    if (positivePercent >= 60) realOverall = 'positive';
                                    else if (positivePercent >= 40 && positivePercent > negativePercent) realOverall = 'positive';
                                    else if (negativePercent >= 60) realOverall = 'negative';
                                    else if (negativePercent >= 40 && negativePercent > positivePercent) realOverall = 'negative';

                                    // ⚠️ Saíram daqui: "Dias com reflexões mais negativas coincidem
                                    // com mais consumos" (nunca funcionava: as notas são texto
                                    // solto, sem data, por isso a contagem dava sempre 0) e a
                                    // "tendência" do tom das notas (mais positivo/negativo nas
                                    // recentes), que nunca foi testada contra o acaso.

                                    return (
                                        <>
                                            <br/>
                                            🔍 <strong className={('text-white')}>{t('coach.notesPatternsLabel')}</strong>
                                            {realOverall === 'positive' ? (
                                                <> {t('coach.notesPositiveTone', { positivePct: positivePercent, negativePct: negativePercent })}</>
                                            ) : realOverall === 'negative' ? (
                                                <> {t('coach.notesNegativeTone', { negativePct: negativePercent, positivePct: positivePercent })}</>
                                            ) : (
                                                <> {t('coach.notesBalancedTone', { positivePct: positivePercent, negativePct: negativePercent, neutralPct: neutralPercent })}</>
                                            )}
                                        </>
                                    );
                                })()}
                                <br/>
                                💭 <strong className={('text-white')}>{t('coach.notesThemesLabel')}</strong>
                                {(() => {
                                    const topThemes = Object.entries(sentimentThemes)
                                        .filter(([_, data]) => data.count > 2)
                                        .sort((a, b) => b[1].count - a[1].count)
                                        .slice(0, 3);
                                    const themeNames = {
                                        sleep: t('coach.notesThemeSleep'),
                                        stress: t('coach.notesThemeStress'),
                                        energy: t('coach.notesThemeEnergy'),
                                        mood: t('coach.notesThemeMood'),
                                        focus: t('coach.notesThemeFocus'),
                                        social: t('coach.notesThemeSocial'),
                                        health: t('coach.notesThemeHealth')
                                    };
                                    if (topThemes.length > 0) {
                                        return (
                                            <>
                                                {topThemes.map(([theme, data], idx) => {
                                                    // Sem verde/vermelho nem ✓/⚠: o tom das notas descreve-se, não se julga.
                                                    return (
                                                        <span key={theme}>
                                                            {idx > 0 && ', '}
                                                            <strong className="text-white">{themeNames[theme]}</strong> ({data.count}x)
                                                        </span>
                                                    );
                                                })}
                                                .
                                                {sentimentThemes.stress && sentimentThemes.stress.avgSentiment < -0.3 && <> {t('coach.notesStressNote')}</>}
                                                {sentimentThemes.sleep && sentimentThemes.sleep.avgSentiment < -0.3 && <> {t('coach.notesSleepNote')}</>}
                                            </>
                                        );
                                    }
                                    // Antes: "Escreve mais reflexões…" (conselho). Só se diz o que há.
                                    return <> <span className="text-gray-400">{t('sintese.noThemes', 'nenhum tema aparece mais de 2 vezes.')}</span></>;
                                })()}
                            </>
                        ) : (
                            // Antes: "Encorajo-te a escrever mais nas tuas reflexões…" — conselho.
                            // Sem notas, só se diz que não há.
                            <span className="text-gray-400">{t('sintese.noNotes', 'Sem notas escritas neste período.')}</span>
                        )}
                    </p>

                    <hr className="border-gray-700/50" />

                    {/* Energy */}
                    {(() => {
                        if (analysisConsumptions.length < 1) return null;

                        // Pegar os últimos 10 consumos (ou menos se não houver 10)
                        const sortedConsumptions = [...analysisConsumptions].sort((a, b) =>
                            new Date(b.timestamp) - new Date(a.timestamp)
                        );
                        const last10Consumptions = sortedConsumptions.slice(0, 10);

                        // Para cada consumo, encontrar o check-in de bem-estar mais próximo no mesmo dia
                        let countWithLowEnergy = 0;
                        let countWithData = 0;
                        const usados = new Set(); // check-ins que vieram antes destes consumos

                        last10Consumptions.forEach(cons => {
                            const consDate = cons.date;
                            const consTime = new Date(cons.timestamp);

                            // Encontrar check-ins de bem-estar do mesmo dia ANTES do consumo
                            const priorWellbeing = analysisWellbeing.filter(w => {
                                const wDate = w.date || safeToISODate(w.timestamp);
                                return wDate === consDate && w.energy != null && new Date(w.timestamp) <= consTime;
                            });

                            if (priorWellbeing.length === 0) return;

                            // Usar o check-in mais recente antes do consumo
                            const latestPrior = priorWellbeing.reduce((latest, current) =>
                                new Date(current.timestamp) > new Date(latest.timestamp) ? current : latest
                            );

                            countWithData++;
                            usados.add(latestPrior);
                            if (parseInt(latestPrior.energy) < 4) {
                                countWithLowEnergy++;
                            }
                        });

                        // Só mostrar se houver pelo menos 5 consumos com dados de energia
                        if (countWithData < 5) return null;

                        // ⚠️ ANTES: "Isto sugere uma forte correlação entre cansaço e
                        // consumo" / "o cansaço pode ser um gatilho" — sem olhar para
                        // quantas vezes a energia está baixa nos OUTROS check-ins (se
                        // está quase sempre baixa, 7 em 10 não diz nada). Agora
                        // compara-se com os outros check-ins, com teste (0/1 por
                        // check-in; repetidos contam uma vez).
                        const unicos = [...usados];
                        const antes = unicos.map(w => (parseInt(w.energy) < 4 ? 1 : 0));
                        const outros = analysisWellbeing
                            .filter(w => w.energy != null && !isNaN(parseInt(w.energy)) && !usados.has(w))
                            .map(w => (parseInt(w.energy) < 4 ? 1 : 0));
                        const label = (<>⚡ <strong className={('text-white')}>{t('coach.energyLabel')}</strong>{' '}</>);
                        if (antes.length < MIN_PER_WINDOW || outros.length < MIN_PER_WINDOW) {
                            return (
                                <p>
                                    {label}
                                    {t('coach.energyText', { total: countWithData, low: countWithLowEnergy })}{' '}
                                    <span className="text-gray-400">{t('coach.energyFew', { nA: antes.length, nB: outros.length, min: MIN_PER_WINDOW, defaultValue: 'Para comparar com os outros check-ins são precisos {{min}} de cada lado (há {{nA}} e {{nB}}).' })}</span>
                                </p>
                            );
                        }
                        const test = diffPermutation(outros, antes);
                        return (
                            <p>
                                {label}
                                {t('coach.energyText', { total: countWithData, low: countWithLowEnergy })}{' '}
                                {t('coach.energyCompare', { a: Math.round(media(antes) * 100), b: Math.round(media(outros) * 100), nB: outros.length, defaultValue: 'Nos check-ins logo antes de consumir, a energia estava baixa em {{a}}%; nos outros {{nB}} check-ins, em {{b}}%.' })}
                                {' '}<span className="text-gray-400">{t('coach.diffSentence', { verdict: verdict(test.p) })}</span>
                            </p>
                        );
                    })()}
                </div>
            )}
            </div>
        </div>
    );
});
