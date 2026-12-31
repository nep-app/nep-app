import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { safeToISODate } from '../utils/helpers';
import { diffPermutation, MIN_PER_WINDOW } from '../utils/stats';
import { INTENTION_KEYS, HOW_KEYS, HOW_GROUPS, OUTCOME_KEYS, intentionLabel, howLabel, hasIntentionData } from './Intention';
import { ROUTE_KEYS, ROUTE_PT } from '../utils/substances';
import { CARD, SegBar, Legend, ClearPill, Fold, BLUE, GREY, ORANGE } from './ui/Visuals';

// ===== ANÁLISES · INTENÇÃO E "CORREU COMO QUERIAS?" =====
// - Só aparece se houver dados (intenção, "como" ou avaliação).
// - Só entram consumos AVALIADOS (sim / mais ou menos / não). Dispensados e
//   sem resposta ficam de fora: a app não adivinha.
// - "a de b" com b < 5 → "poucos registos (b)", sem barra, na seta.
// - Ordem FIXA da lista (nunca pela percentagem). Azul / cinzento / laranja são
//   as respostas da própria pessoa (sim / mais ou menos / não).
// - Comparação "com / sem" (só no "Como?") com teste de permutação; quando
//   não se distingue do acaso, diz-se.

const MIN_N = 5;
const PERM_M = 2000;

const dayOf = (c) => c.date || safeToISODate(c.timestamp || c.createdAt);
const isEvaluated = (c) => OUTCOME_KEYS.includes(c?.evaluation?.outcome);

export function IntentionStats({ consumptions }) {
  const { t, i18n } = useTranslation();

  const data = useMemo(() => {
    const list = (consumptions || []).filter(c => c && dayOf(c));
    const marked = list.filter(hasIntentionData);
    if (marked.length === 0) return null;
    const since = marked.map(dayOf).sort()[0];
    const inRange = list.filter(c => dayOf(c) >= since);
    const evaluated = inRange.filter(isEvaluated);

    const count = (arr) => {
      // "não sei" conta à parte: não entra no "a de b" (não é sim nem não).
      const r = { yes: 0, partly: 0, no: 0, unsure: 0, n: 0 };
      arr.forEach(c => { r[c.evaluation.outcome]++; });
      r.n = r.yes + r.partly + r.no;
      return r;
    };
    const has = (field, key) => (c) => Array.isArray(c[field]) && c[field].includes(key);

    // Intenções: lista fixa + as escritas à mão (por ordem alfabética), só as
    // que aparecem em consumos avaliados.
    const customs = [...new Set(evaluated.flatMap(c => (Array.isArray(c.intentions) ? c.intentions : []))
      .filter(k => typeof k === 'string' && !INTENTION_KEYS.includes(k)))].sort((a, b) => a.localeCompare(b));
    const intentionRows = [...INTENTION_KEYS, ...customs]
      .map(k => ({ key: k, ...count(evaluated.filter(has('intentions', k))) }))
      .filter(r => r.n + r.unsure > 0);

    const howRows = HOW_KEYS.map(k => {
      const withArr = evaluated.filter(has('how', k)).filter(c => c.evaluation.outcome !== 'unsure');
      const row = { key: k, ...count(withArr) };
      if (row.n === 0) return row;
      // Com / sem esta etiqueta, entre os consumos avaliados que têm alguma
      // resposta NO MESMO GRUPO (ex.: "às escondidas" compara-se com os que
      // marcaram "à vontade", não com quem não respondeu a essa pergunta).
      const grp = HOW_GROUPS.find(g => g.keys.includes(k));
      const answeredHow = evaluated.filter(c => Array.isArray(c.how) && c.evaluation.outcome !== 'unsure'
        && (grp ? c.how.some(x => grp.keys.includes(x)) : c.how.length > 0));
      const withoutArr = answeredHow.filter(c => !c.how.includes(k));
      row.without = count(withoutArr);
      // Só duas respostas possíveis («à vontade» / «às escondidas»): a segunda é a
      // primeira ao contrário. Uma comparação, não duas (igual à Reflexão Geral).
      if (grp?.single && grp.keys.length === 2 && grp.keys[1] === k) return row;
      if (withArr.length >= MIN_PER_WINDOW && withoutArr.length >= MIN_PER_WINDOW) {
        const yes = (c) => (c.evaluation.outcome === 'yes' ? 1 : 0);
        row.p = diffPermutation(withoutArr.map(yes), withArr.map(yes), PERM_M).p;
      }
      return row;
    }).filter(r => r.n + r.unsure > 0);

    // Via (vem da substância): só interessa a quem usa mais do que uma via.
    const withRoute = evaluated.filter(c => ROUTE_KEYS.includes(c.route) && c.evaluation.outcome !== 'unsure');
    const routeRows = new Set(withRoute.map(c => c.route)).size < 2 ? [] : ROUTE_KEYS.map(k => {
      const withArr = withRoute.filter(c => c.route === k);
      const row = { key: k, ...count(evaluated.filter(c => c.route === k)) };
      if (row.n === 0 && row.unsure === 0) return null;
      const withoutArr = withRoute.filter(c => c.route !== k);
      row.without = count(withoutArr);
      if (withArr.length >= MIN_PER_WINDOW && withoutArr.length >= MIN_PER_WINDOW) {
        const yes = (c) => (c.evaluation.outcome === 'yes' ? 1 : 0);
        row.p = diffPermutation(withoutArr.map(yes), withArr.map(yes), PERM_M).p;
      }
      return row;
    }).filter(Boolean);

    return { since, total: inRange.length, nEval: evaluated.length, intentionRows, howRows, routeRows };
  }, [consumptions]);

  if (!data) return null;

  const sinceDate = (() => {
    const [y, m, d] = data.since.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    const sameYear = y === new Date().getFullYear();
    return dt.toLocaleDateString(i18n.language, sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
  })();

  const pShown = (p) => Number(p.toFixed(3));
  // Uma barra por linha: sim / mais ou menos / não, por ordem fixa. Com menos de
  // MIN_N respostas não há barra: a linha vai para «Ver as outras».
  const Row = ({ label, r, note }) => (
    <div className="py-2">
      <div className="flex justify-between items-baseline gap-3 text-sm mb-1">
        <span className="text-gray-100">{label}</span>
        {r.n < MIN_N
          ? <span className="text-xs text-gray-400">{t('intentionStats.few', { n: r.n, defaultValue: 'poucos registos ({{n}})' })}</span>
          : <span className="text-gray-400"><b className="font-mono-theme text-white">{r.yes}</b> {t('intentionStats.of', 'de')} <span className="font-mono-theme">{r.n}</span></span>}
      </div>
      {r.n >= MIN_N && <SegBar h={13} parts={[{ n: r.yes, color: BLUE }, { n: r.partly, color: GREY }, { n: r.no, color: ORANGE }]} />}
      {note}
    </div>
  );
  // Um grupo (intenção, via, «Como?»): as linhas com respostas que cheguem, e as
  // outras na seta. `compare`: diz se a diferença para os outros é clara.
  const Group = ({ title, rows, name, compare }) => {
    const enough = rows.filter(r => r.n >= MIN_N), few = rows.filter(r => r.n < MIN_N);
    if (!rows.length) return null;
    return (
      <div className={CARD}>
        <h3 className="font-semibold text-white">{title}</h3>
        <p className="text-sm text-gray-400 mb-1.5">{t('intentionStats.question', 'corre como eu queria?')}</p>
        <Legend items={[[BLUE, t('intentionStats.yes', 'sim')], [GREY, t('intentionStats.partly', 'mais ou menos')], [ORANGE, t('intentionStats.no', 'não')]]} />
        <div className="mt-1.5">
          {enough.map(r => (
            <Row key={r.key} label={name(r.key)} r={r} note={compare && r.p !== undefined ? (
              <div className="flex items-center justify-between gap-2 flex-wrap mt-1.5">
                <span className="text-xs text-gray-400">{t('intentionStats.others', { c: r.without.yes, d: r.without.n, defaultValue: 'nos outros: {{c}} de {{d}}' })}</span>
                <ClearPill sig={pShown(r.p) < 0.05} />
              </div>
            ) : null} />
          ))}
          {enough.length === 0 && <p className="text-sm text-gray-400 py-2">{t('intentionStats.allFew', { min: MIN_N, defaultValue: 'Ainda há poucas respostas: são precisas {{min}} em cada linha.' })}</p>}
        </div>
        {few.length > 0 && (
          <Fold label={t('intentionStats.seeOthers', { count: few.length, defaultValue: 'Ver as outras {{count}}, com poucos registos' })}>
            {few.map(r => <Row key={r.key} label={name(r.key)} r={r} />)}
          </Fold>
        )}
      </div>
    );
  };

  const sinceLine = t('intentionStats.since', { date: sinceDate, x: data.nEval, y: data.total, defaultValue: 'Desde {{date}} · {{x}} de {{y}} consumos avaliados' });

  if (data.nEval === 0) {
    return (
      <div className={CARD}>
        <h3 className="font-semibold mb-1 text-white">{t('intentionStats.title', 'Intenção · correu como querias?')}</h3>
        <p className="text-xs text-gray-400 mb-3">{sinceLine}</p>
        <p className="text-sm text-gray-400">{t('intentionStats.noneEvaluated', 'Ainda não há consumos avaliados. A pergunta «correu como querias?» liga-se nas Definições; também se pode responder ao editar um consumo no Histórico.')}</p>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <Group title={t('intentionStats.whenFor', 'Quando consumo para…')} rows={data.intentionRows} name={(k) => intentionLabel(t, k)} />
      <Group title={t('intentionStats.whenRoute', 'Por via')} rows={data.routeRows} name={(k) => t(`substances.route.${k}`, ROUTE_PT[k])} compare />
      <Group title={t('intentionStats.whenHow', 'Onde, com quem e como')} rows={data.howRows} name={(k) => howLabel(t, k)} compare />
      <p className="px-1 text-xs text-gray-500">{sinceLine}. {t('intentionStats.note2', 'Os consumos sem avaliação não entram. Nenhuma intenção é melhor do que outra.')}</p>
    </div>
  );
}
