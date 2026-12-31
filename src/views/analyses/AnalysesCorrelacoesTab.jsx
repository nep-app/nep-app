import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    MIN_CORRELATION_N, VARS, GRUPOS, PERGUNTAS, MIN_DISPERSAO,
    buildCorrelationData, testCorrelation, splitByMiddle,
} from '../../utils/correlationQuestions';
import { CARD, CompareBars, ClearPill, Fold, VIOLET, GREY } from '../../components/ui/Visuals';
import { useCrossMountMemo } from '../../hooks/useCrossMountMemo';

// ===== CORRELAÇÕES: UMA PERGUNTA DE CADA VEZ =====
//
// ⚠️ PORQUÊ UMA DE CADA VEZ (PLANO-ESTATISTICA.md, passo 2).
// Este ecrã mostrava ~31 correlações abertas ao mesmo tempo. Com tantas, ao
// nível habitual de 5% esperam-se 1 a 2 "fortes" SÓ POR ACASO, mesmo sem
// relação nenhuma nos dados — e são essas que saltam à vista. Pôr um p em cada
// uma não resolve: carimba os falsos achados. Agora a pessoa escolhe UMA
// pergunta e vê a resposta dessa. Não há 31 comparações à vista; há uma, que
// ela escolheu antes de ver o resultado. (A lista de perguntas não mostra
// nenhum número nem pista do resultado — só "faltam dias", que depende de n,
// não de r.)
//
// ⛔ ORDEM FIXA (linha vermelha do CLAUDE.md). A lista PERGUNTAS (em utils/correlationQuestions.js) é
// mostrada exatamente por esta ordem. NUNCA ordenar por |ρ|, nem saltar para a
// "mais forte", nem abrir por defeito a que deu p mais baixo: isso voltava a
// embutir o problema das comparações múltiplas na interface.
//
// ⚠️ O P (passo 4). Cada pergunta é uma série de DIAS (um par de valores por
// dia). Usa-se spearmanPermutation de utils/stats.js — a mesma conta dos
// "Sinais de hoje" (Padrões): ρ de Spearman + p por deslocamento circular,
// p = (b+1)/(m+1), nunca zero ("menos de 1 em m"). Com p ≥ 0,05 (ou n abaixo
// do mínimo) a resposta é "não se distingue do acaso", a cinzento.
//
// ⚠️ PERFORMANCE. Os pares de todas as perguntas montam-se uma vez (baratos).
// O teste (os deslizes) só corre para a pergunta aberta (useMemo), não para
// as outras — corre no telemóvel.

// As perguntas (lista PERGUNTAS, ordem fixa), as variáveis, a montagem dos
// pares e o teste estão em src/utils/correlationQuestions.js.

const LS_KEY = 'nep_corr_pergunta';
const lerPerguntaGuardada = () => {
    try {
        const v = sessionStorage.getItem(LS_KEY);
        return PERGUNTAS.some(q => q.id === v) ? v : PERGUNTAS[0].id;
    } catch { return PERGUNTAS[0].id; }
};

export const AnalysesCorrelacoesTab = React.memo(function AnalysesCorrelacoesTab({
    analysisConsumptions,
    analysisWellbeing,
    analysisCycles,
    analysisDailyLogs,
    analysisMgDays = [],
}) {
    const { t, i18n } = useTranslation();
    const en = i18n.language === 'en';
    const [perguntaId, setPerguntaIdRaw] = useState(lerPerguntaGuardada);
    const setPerguntaId = (id) => {
        setPerguntaIdRaw(id);
        try { sessionStorage.setItem(LS_KEY, id); } catch { /* sem armazenamento: não faz mal */ }
    };

    // Assinatura barata dos dados: muda quando há mais/menos registos, quando
    // muda o período (primeiro/último registo) ou o idioma.
    const pontas = (arr) => arr.length ? `${arr[0]?.timestamp || arr[0]?.date}~${arr[arr.length - 1]?.timestamp || arr[arr.length - 1]?.date}` : '';
    const _sig = `${analysisConsumptions.length}|${analysisWellbeing.length}|${analysisCycles.length}|${analysisDailyLogs.length}|${analysisMgDays.length}|${analysisMgDays.reduce((a, d) => a + d.mg, 0)}|${pontas(analysisConsumptions)}|${pontas(analysisWellbeing)}|${pontas(analysisCycles)}`;

    // ===== DADOS POR DIA + PARES DE CADA PERGUNTA (baratos; sem testes) =====
    // As perguntas, os pares e o teste vivem em utils/correlationQuestions.js
    // (a Reflexão Geral usa os mesmos).
    const dados = useCrossMountMemo('analises-correlacoes-v2', _sig, () => buildCorrelationData({
        analysisConsumptions, analysisWellbeing, analysisCycles, analysisMgDays,
    }));

    const pergunta = PERGUNTAS.find(q => q.id === perguntaId) || PERGUNTAS[0];

    // ===== O TESTE — só para a pergunta aberta =====
    const resultado = useMemo(() => {
        if (!dados || pergunta.tipo === 'desc') return null;
        return testCorrelation(dados.pares, pergunta);
    }, [dados, pergunta]);

    // ===== Formatação =====
    const loc = en ? 'en-GB' : 'pt-PT';
    const num = (v, d) => Number(v).toLocaleString(loc, { minimumFractionDigits: d, maximumFractionDigits: d }).replace(/^-/, '−');
    const fmtVar = (key, v) => {
        if (v == null || !Number.isFinite(v)) return '—';
        const f = VARS[key].fmt;
        if (f === 'hhmm' || f === 'hdec') {
            const mins = Math.round(f === 'hhmm' ? v : v * 60) % 1440;
            return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
        }
        return num(v, f === 'n0' ? 0 : 1) + t(`correlations.v.${key}.unit`, VARS[key].unit);
    };
    const fmtP = (r) => r.b === 0
        ? t('correlations.pLessThan', { defaultValue: 'p: menos de 1 em {{m}}', m: r.m })
        : 'p = ' + num(r.p, r.p < 0.01 ? 3 : 2);
    const tq = (q, campo) => t(`correlations.q.${q.id}.${campo}`, q[campo]);

    const caixaVazia = (msg) => (
        <div className="bg-gray-800 border-gray-700 rounded-xl p-8 border text-center">
            <div className="text-6xl mb-4">🔗</div>
            <h3 className="text-xl font-bold mb-2 text-white">{t('correlations.titleCard')}</h3>
            <p className="text-sm text-gray-400">{msg}</p>
        </div>
    );
    if (!dados) return caixaVazia(t('correlations.noConsumptions'));
    if (!dados.temBemEstar) return caixaVazia(t('correlations.noWellbeingData'));

    const idx = PERGUNTAS.findIndex(q => q.id === pergunta.id);
    const nDe = (q) => q.tipo === 'desc' ? dados.dispersao.n : (dados.pares[q.id]?.xs.length || 0);
    const minDe = (q) => q.tipo === 'desc' ? MIN_DISPERSAO : MIN_CORRELATION_N;

    const hhmmMin = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    // ===== A resposta da pergunta aberta =====
    const renderResposta = () => {
        if (pergunta.tipo === 'desc') {
            const { n, janela } = dados.dispersao;
            if (!janela) return (
                <p className="text-sm text-gray-400">
                    {t('correlations.fewUses', { defaultValue: 'Ainda não há consumos suficientes — há {{n}}, faltam {{falta}}.', n, falta: MIN_DISPERSAO - n })}
                </p>
            );
            return (
                <div className="space-y-2">
                    <p className="text-sm text-gray-200">
                        {t('correlations.dispersionWindow', { defaultValue: 'Metade dos teus consumos cabe numa janela de {{h}} h: das {{a}} às {{b}}.', h: num(janela.len / 60, 1), a: hhmmMin(janela.ini), b: hhmmMin(janela.fim) })}
                    </p>
                    <p className="text-xs text-gray-400">
                        {t('correlations.dispersionWindowHelp', 'Janela curta: os consumos juntam-se a certas horas. Perto de 12 h: espalham-se pelo dia todo. É só uma descrição, não compara nada com nada.')}
                    </p>
                    <p className="text-xs text-gray-500"><span className="font-mono-theme">{n}</span> {t('correlations.usesAnalysed', 'consumos')}</p>
                </div>
            );
        }

        const r = resultado;
        const [kx] = pergunta.x, [ky] = pergunta.y;
        const medias = r.n > 0 && (
            <p className="text-xs text-gray-500">
                {r.n === 1 ? t('correlations.avgInOneDay', 'Valores desse dia:') : t('correlations.avgInDays', { defaultValue: 'Médias nestes {{n}} dias:', n: r.n })}{' '}
                {t(`correlations.v.${kx}.label`, VARS[kx].label)} <span className="font-mono-theme">{fmtVar(kx, r.mx)}</span>
                {ky !== kx && <> · {t(`correlations.v.${ky}.label`, VARS[ky].label)} <span className="font-mono-theme">{fmtVar(ky, r.my)}</span></>}
            </p>
        );

        if (r.estado === 'poucos') return (
            <div className="space-y-2">
                <p className="text-sm text-gray-400">
                    {t('correlations.fewDays', { defaultValue: 'Ainda não há dias suficientes — há {{n}}, faltam {{falta}}.', n: r.n, falta: MIN_CORRELATION_N - r.n })}
                </p>
                <p className="text-xs text-gray-500">
                    {t('correlations.fewDaysHelp', { defaultValue: 'Contam os dias com os dois valores registados. A partir de {{min}}, a app vê se andam juntos.', min: MIN_CORRELATION_N })}
                </p>
                {medias}
            </div>
        );

        if (r.estado === 'plano') return (
            <div className="space-y-2">
                <p className="text-sm text-gray-400">
                    {t('correlations.flat', 'Um dos dois valores foi sempre igual nestes dias — assim não dá para ver se andam juntos.')}
                </p>
                <p className="text-xs text-gray-500"><span className="font-mono-theme">n = {r.n}</span> {t('correlations.days')}</p>
                {medias}
            </div>
        );

        // Uma frase, duas barras (os dias com menos / com mais) e a etiqueta. As
        // contas ficam guardadas em baixo. Se as duas metades não mostrarem o que
        // o teste viu (acontece com valores muito altos ou baixos), não há barras.
        const sinal = r.estado === 'sinal';
        const split = splitByMiddle(dados.pares, pergunta);
        const bars = split && (!sinal || (split.high.m - split.low.m) * r.rho > 0) ? split : null;
        const whole = (key, v) => (VARS[key].fmt === 'n1' && Number.isInteger(v) ? num(v, 0) + t(`correlations.v.${key}.unit`, VARS[key].unit) : fmtVar(key, v));
        const nome = (key) => { const l = t(`correlations.v.${key}.label`, VARS[key].label); return l.charAt(0).toUpperCase() + l.slice(1); };
        return (
            <div>
                <p className={'text-lg font-bold leading-snug ' + (sinal ? 'text-white' : 'text-gray-200')}>
                    {sinal ? tq(pergunta, r.rho > 0 ? 'pos' : 'neg') : t('correlations.chance2', 'Não se vê diferença clara.')}
                </p>
                {bars && (
                    <div className="mt-3">
                        <p className="text-sm font-semibold text-gray-100 mb-1.5">{t('correlations.avgOf', { what: nome(ky), defaultValue: '{{what}}, em média' })}</p>
                        <CompareBars max={VARS[ky].unit === '/10' ? 10 : VARS[ky].unit === '/4' ? 4 : undefined} rows={[
                            { label: t('correlations.upTo', { what: nome(kx), v: whole(kx, bars.cut), defaultValue: '{{what}} até {{v}}' }), v: bars.low.m, text: num(bars.low.m, VARS[ky].fmt === 'n0' ? 0 : 1), color: GREY },
                            { label: t('correlations.above', { what: nome(kx), v: whole(kx, bars.cut), defaultValue: '{{what}} acima de {{v}}' }), v: bars.high.m, text: num(bars.high.m, VARS[ky].fmt === 'n0' ? 0 : 1), color: VIOLET },
                        ]} />
                    </div>
                )}
                <div className="flex items-center justify-between gap-2 flex-wrap mt-3">
                    <span className="text-xs text-gray-400">{bars
                        ? t('correlations.nSides', { a: bars.low.n, b: bars.high.n, defaultValue: '{{a}} dias de um lado, {{b}} do outro' })
                        : t('correlations.nDays', { n: r.n, defaultValue: '{{n}} dias' })}</span>
                    <ClearPill sig={sinal} />
                </div>
                <Fold label={t('correlations.howFold', 'Como é que a app sabe')}>
                    <div className="space-y-2 text-xs text-gray-400">
                        {!sinal && <p>{t('correlations.chanceHelp', 'Nestes dias, as duas coisas não andaram juntas mais do que o acaso costuma dar. Pode não haver ligação, ou ainda não haver dias para a ver.')}</p>}
                        <p>
                            {r.b === 0
                                ? t('correlations.shiftExplainNone', { defaultValue: 'Deslizámos os teus dias uns contra os outros {{m}} vezes. Em nenhuma delas o acaso deu uma ligação tão forte como esta.', m: r.m })
                                : t('correlations.shiftExplain', { defaultValue: 'Deslizámos os teus dias uns contra os outros {{m}} vezes. Em {{b}} delas, o acaso deu uma ligação tão forte como esta.', m: r.m, b: r.b })}
                        </p>
                        {sinal && <p>{t('correlations.notCause', 'Andarem juntas não quer dizer que uma cause a outra — e não diz qual dos lados é melhor.')}</p>}
                        <p><span className="font-mono-theme">n = {r.n}</span> {t('correlations.days')} · <span className="font-mono-theme">ρ = {num(r.rho, 2)}</span> · {r.b === 0 ? fmtP(r) : <span className="font-mono-theme">{fmtP(r)}</span>}</p>
                    </div>
                </Fold>
            </div>
        );
    };

    return (
        <div className="space-y-4">
            {/* Como ler, em uma linha; o resto fica guardado. */}
            <div className={CARD}>
                <h3 className="font-semibold text-white">{t('correlations.title')}</h3>
                <p className="text-sm text-gray-300 mt-1">{t('correlations.introShort', 'Escolhe uma pergunta. A app diz se as duas coisas andam juntas nos teus dias.')}</p>
                <Fold label={t('correlations.whyFold', 'Porquê uma de cada vez?')}>
                    <div className="text-xs text-gray-400 space-y-1.5">
                        <p>{t('correlations.whyOneShort', 'Com muitas perguntas à vista, algumas pareciam reais só por sorte: mais ou menos 1 em cada 20.')}</p>
                        <p>{t('correlations.minDaysText2', { min: MIN_CORRELATION_N, defaultValue: 'Cada pergunta precisa de {{min}} dias com os dois valores. Antes disso, a app diz quantos faltam.' })}</p>
                    </div>
                </Fold>
            </div>

            {/* A pergunta (lista por ORDEM FIXA) e a resposta dela. */}
            <div className={CARD + ' space-y-4'}>
                <div>
                    <label htmlFor="corr-pergunta" className="block text-xs text-gray-400 mb-1">
                        {t('correlations.pickQuestion', 'Pergunta')} <span className="font-mono-theme">{idx + 1}/{PERGUNTAS.length}</span>
                    </label>
                    <div className="flex items-stretch gap-2">
                        <button
                            type="button"
                            aria-label={t('correlations.prevQuestion', 'Pergunta anterior')}
                            onClick={() => setPerguntaId(PERGUNTAS[(idx - 1 + PERGUNTAS.length) % PERGUNTAS.length].id)}
                            className="px-3 rounded-lg bg-gray-900 border border-gray-600 text-gray-300 hover:bg-gray-700"
                        >‹</button>
                        <select
                            id="corr-pergunta"
                            value={pergunta.id}
                            onChange={e => setPerguntaId(e.target.value)}
                            className="flex-1 min-w-0 bg-gray-900 border border-gray-600 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-purple-500"
                        >
                            {GRUPOS.map(g => (
                                <optgroup key={g.id} label={t(`correlations.g.${g.id}`, g.label)}>
                                    {PERGUNTAS.filter(q => q.g === g.id).map(q => (
                                        <option key={q.id} value={q.id}>
                                            {tq(q, 'label')}{nDe(q) < minDe(q) ? ' · ' + t('correlations.fewDaysShort', 'faltam dias') : ''}
                                        </option>
                                    ))}
                                </optgroup>
                            ))}
                        </select>
                        <button
                            type="button"
                            aria-label={t('correlations.nextQuestion', 'Pergunta seguinte')}
                            onClick={() => setPerguntaId(PERGUNTAS[(idx + 1) % PERGUNTAS.length].id)}
                            className="px-3 rounded-lg bg-gray-900 border border-gray-600 text-gray-300 hover:bg-gray-700"
                        >›</button>
                    </div>
                </div>

                <div className="border-t border-gray-700 pt-4 space-y-3">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-400">{tq(pergunta, 'label')}</h3>
                    {renderResposta()}
                </div>
            </div>
        </div>
    );
});
