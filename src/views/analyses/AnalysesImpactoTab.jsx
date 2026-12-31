import React from 'react';
import { useTranslation } from 'react-i18next';
import { getTodayKey, durationText } from '../../utils/helpers';
import { useCrossMountMemo } from '../../hooks/useCrossMountMemo';
import { moodSinceLast, beforeMoreUse } from '../../utils/aroundUse';
import { MIN_PAIR_DAYS } from '../../utils/stats';
import { CARD, VIOLET, GREY, CompareBars, ClearPill, Fold } from '../../components/ui/Visuals';

// ===== IMPACTO: O HUMOR DEPOIS DE CONSUMIR E O QUE VEM ANTES =====
// As contas (e porquê estas) estão em utils/aroundUse.js; a Reflexão Geral usa as
// mesmas. Saíram na v9.18.0: o gráfico de −2h a +4h (para quem consome de 2 em 2
// horas o «depois» de um é o «antes» do outro) e a «taxa de eficácia», que não
// tinha teste nenhum.
export const AnalysesImpactoTab = React.memo(function AnalysesImpactoTab({ analysisConsumptions, analysisWellbeing, analysisCycles }) {
    const { t, i18n } = useTranslation();
    const en = i18n.language === 'en';
    const ends = (a) => (a.length ? `${a[0]?.timestamp}~${a[a.length - 1]?.timestamp}` : '');
    const sig = `${analysisConsumptions.length}|${analysisWellbeing.length}|${analysisCycles.length}|${ends(analysisConsumptions)}|${ends(analysisWellbeing)}|${ends(analysisCycles)}|${analysisWellbeing.reduce((s, w) => s + (parseFloat(w.mood) || 0), 0)}|${getTodayKey()}`;
    const { mood, before } = useCrossMountMemo('analises-impacto-v2', sig, () => {
        const data = { consumptions: analysisConsumptions, wellbeing: analysisWellbeing, cycles: analysisCycles, today: getTodayKey() };
        return { mood: moodSinceLast(data), before: beforeMoreUse(data) };
    });
    const f1 = (v) => (en ? v.toFixed(1) : v.toFixed(1).replace('.', ','));
    const pct = (g) => (g.k / g.n) * 100;

    const cut = mood.cut ? durationText(mood.cut) : '';
    const labels = before.mode === 'zero'
        ? [t('impacto.beforeUse', 'antes de dias com consumo'), t('impacto.beforeNone', 'antes de dias sem consumo')]
        : [t('impacto.beforeMore', 'antes de dias com mais'), t('impacto.beforeLess', 'antes dos outros dias')];
    const rowTitle = { sleep: t('impacto.shortNights', 'Dormiste 5 horas ou menos nas 2 noites antes'), mood: t('impacto.moodFalling', 'O humor vinha a descer') };

    return (
        <div className="space-y-4">
            <div className={CARD}>
                <h3 className="font-semibold text-white">{t('impacto.moodTitle', '🙂 O humor depois de consumir')}</h3>
                {mood.state === 'none' || mood.state === 'few' ? (
                    <p className="text-sm text-gray-400 mt-1.5">{t('impacto.moodFew', { n: mood.nDays, min: MIN_PAIR_DAYS, defaultValue: 'Ainda não dá para dizer: são precisos {{min}} dias com humor registado logo a seguir a um consumo e também mais tarde (há {{n}}).' })}</p>
                ) : (
                    <>
                        <p className="text-lg font-bold leading-snug text-white mt-1.5">
                            {mood.state === 'chance' ? t('impacto.moodSame', 'É parecido logo a seguir e quando já passou mais tempo')
                                : mood.diff > 0 ? t('impacto.moodLater', 'Está mais alto quando já passou mais tempo')
                                    : t('impacto.moodSoon', 'Está mais alto logo a seguir')}
                        </p>
                        <div className="mt-3">
                            <CompareBars max={10} rows={[
                                { label: t('impacto.upTo', { v: cut, defaultValue: 'até {{v}} depois' }), v: mood.early, text: f1(mood.early), color: VIOLET },
                                { label: t('impacto.moreThan', { v: cut, defaultValue: 'mais de {{v}} depois' }), v: mood.late, text: f1(mood.late), color: GREY },
                            ]} />
                        </div>
                        <div className="flex items-center justify-between gap-2 flex-wrap mt-3">
                            <span className="text-xs text-gray-400">{t('impacto.moodBasis', { count: mood.nDays, r: mood.nRecords, defaultValue: '{{r}} registos, {{count}} dias comparados' })}</span>
                            <ClearPill sig={mood.state === 'signal'} />
                        </div>
                        <Fold label={t('impacto.how', 'Como é que a app faz esta conta')}>
                            <div className="text-xs text-gray-400 space-y-1.5">
                                <p>{t('impacto.moodHow1', { v: cut, defaultValue: 'Cada registo de humor conta uma vez, pelo tempo que passou desde o último consumo. O corte de {{v}} é o meio dos teus tempos: quem consome mais vezes tem um corte mais curto.' })}</p>
                                <p>{t('impacto.moodHow2', 'Compara dentro do mesmo dia e desconta a hora, para um dia mau ou um humor que muda à noite não baralharem. O que registas depois de acordar e antes do primeiro consumo fica de fora.')}</p>
                                <p>{t('estadoTab.togetherNote', 'Andarem juntos não quer dizer que um cause o outro.')}</p>
                            </div>
                        </Fold>
                    </>
                )}
            </div>

            {before.rows.length > 0 && (
                <div className={CARD}>
                    <h3 className="font-semibold text-white">{before.mode === 'zero' ? t('impacto.beforeTitleUse', '🔍 Antes dos dias com consumo') : t('impacto.beforeTitleMore', '🔍 Antes dos dias com mais consumos')}</h3>
                    <p className="text-sm text-gray-400 mt-0.5">{before.mode === 'zero'
                        ? t('impacto.beforeDescUse', 'Compara os dias com consumo com os dias sem.')
                        : t('impacto.beforeDescMore', { n: before.usual, defaultValue: 'Compara os dias acima do teu habitual (mais de {{n}}) com os outros.' })}</p>
                    <div className="mt-3 space-y-4">
                        {before.rows.map(r => (
                            <div key={r.key}>
                                <p className="text-sm font-semibold text-gray-100 mb-1.5">{rowTitle[r.key]}</p>
                                {r.state === 'few' ? (
                                    <p className="text-xs text-gray-400">{t('impacto.beforeFew', { a: r.more.n, b: r.less.n, defaultValue: 'Poucos dias para comparar ({{a}} e {{b}}).' })}</p>
                                ) : r.state === 'flat' ? (
                                    <p className="text-xs text-gray-400">{r.more.k + r.less.k === 0 ? t('impacto.beforeNever', 'Não aconteceu neste período.') : t('impacto.beforeAlways', 'Aconteceu sempre: não há com que comparar.')}</p>
                                ) : (
                                    <>
                                        <CompareBars max={100} rows={[
                                            { label: labels[0], v: pct(r.more), text: `${Math.round(pct(r.more))}%`, color: VIOLET },
                                            { label: labels[1], v: pct(r.less), text: `${Math.round(pct(r.less))}%`, color: GREY },
                                        ]} />
                                        <div className="flex items-center justify-between gap-2 flex-wrap mt-2">
                                            <span className="text-xs text-gray-400">{t('impacto.beforeBasis', { a: r.more.k, b: r.more.n, c: r.less.k, d: r.less.n, defaultValue: '{{a}} de {{b}} dias, e {{c}} de {{d}}' })}</span>
                                            <ClearPill sig={r.state === 'signal'} />
                                        </div>
                                    </>
                                )}
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
});
