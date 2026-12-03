/**
 * Motor de derivação de mg/dia a partir de PESAGENS do saco + DOSES (consumos).
 *
 * Princípio (ver especificação): trabalhamos só com DIFERENÇAS de peso. Cada
 * pesagem é um "refill" com dois pesos:
 *   - before: peso do saco IMEDIATAMENTE ANTES de encher
 *             (caso normal = saco vazio; "sobrou" = peso atual com resto)
 *   - full:   peso do saco IMEDIATAMENTE DEPOIS de encher
 *
 * Entre dois refills consecutivos há um CICLO. O que se consumiu nesse ciclo é
 *   consumido = full(refill anterior) − before(refill seguinte)
 * O peso do saco vazio cancela-se (é o mesmo saco), por isso não é preciso saber
 * a tara. Esse consumo é repartido pelas DOSES do ciclo (Modelo A): cada dose
 * leva uma fatia igual → mg/dia = soma das fatias das doses desse dia.
 *
 * NUNCA inventamos mg: doses fora de um ciclo pesado (antes da 1ª pesagem, no
 * ciclo aberto atual, ou num intervalo "não pesei") contam como dose mas sem mg.
 *
 * Estados do dia (decididos DOSE A DOSE):
 *   - 'measured': todas as doses do dia vêm de ciclos pesados.
 *   - 'mixed':    parte pesada, parte sem peso.
 *   - 'unknown':  há doses mas nenhuma tem peso (sem registo de peso).
 *   - 'none':     sem doses (não aparece; usado internamente).
 */

const toMs = (t) => {
  const d = new Date(t);
  const n = d.getTime();
  return isNaN(n) ? null : n;
};

const dayKey = (item) => item.date || (typeof item.timestamp === 'string' ? item.timestamp.split('T')[0] : null);

// Normaliza a lista de dias marcados como "não registei" (Set ou array) para Set.
const toDateSet = (v) => {
  if (!v) return null;
  if (v instanceof Set) return v.size ? v : null;
  if (Array.isArray(v)) return v.length ? new Set(v) : null;
  return null;
};

// Datas de calendário (locais) que um período [start,end] em ms atravessa.
const datesBetween = (startMs, endMs) => {
  const out = [];
  if (startMs == null || endMs == null || endMs < startMs) return out;
  const d = new Date(startMs);
  d.setHours(12, 0, 0, 0);
  const last = new Date(endMs);
  last.setHours(12, 0, 0, 0);
  let guard = 0;
  while (d.getTime() <= last.getTime() && guard++ < 1000) {
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
    d.setDate(d.getDate() + 1);
  }
  return out;
};

// Dias "não registei" que caem dentro de um ciclo (entre duas pesagens).
// Um ciclo assim NÃO pode ser repartido por toques: o que saiu do saco nesses
// dias não tem toques onde assentar e iria empilhar-se nos dias que têm.
const unloggedInCycle = (cy, unloggedSet) => {
  if (!unloggedSet) return [];
  return datesBetween(cy.start, cy.end).filter(d => unloggedSet.has(d));
};

// Dias "não sei se enchi o saco": a pessoa registou os consumos, mas não sabe
// se pôs mais no saco. Se pôs, saiu mais do que a balança diz — o total do
// período é um MÍNIMO e não dá para repartir por dia (como os "não registei",
// mas aqui os consumos desses dias contam).
const unsureInCycle = (cy, unsureSet) => {
  if (!unsureSet) return [];
  return datesBetween(cy.start, cy.end).filter(d => unsureSet.has(d));
};

// ⚡ PREPARAÇÃO ÚNICA DAS DOSES.
// O custo real destas funções não estava nas contas — estava em transformar
// texto ("2025-09-01T12:00:00") em data. Cada função voltava a fazê-lo para
// CADA dose e CADA ciclo: com 4000 doses e 90 pesagens dava ~350 mil conversões
// por função, e há meia dúzia de funções destas a correr sempre que se abre o
// Histórico ou as Análises. Agora converte-se uma vez só, aqui.
function prepDoses(consumptions) {
  const out = [];
  for (const c of consumptions) {
    if (!c || !c.timestamp) continue;
    const ms = toMs(c.timestamp);
    if (ms == null) continue;
    out.push({ ms, day: dayKey(c) });
  }
  out.sort((a, b) => a.ms - b.ms);
  return out;
}

// Pesagens válidas, por ordem de tempo. São poucas (dezenas), por isso o custo
// aqui é irrelevante — o que interessa é toda a gente usar a MESMA função.
function prepWeighings(weighings) {
  return (weighings || [])
    .filter(w => w && w.timestamp && toMs(w.timestamp) != null)
    .slice()
    .sort((a, b) => toMs(a.timestamp) - toMs(b.timestamp));
}

// A que ciclo pertence cada dose, numa passagem só (doses e ciclos ordenados e
// encostados uns aos outros). Antes era uma procura por cada dose: doses ×
// ciclos. Devolve, para cada dose, o índice do ciclo (ou -1 = fora de ciclo).
function assignDoses(cycles, doses) {
  const owner = new Int32Array(doses.length).fill(-1);
  let ci = 0;
  for (let di = 0; di < doses.length; di++) {
    const ms = doses[di].ms;
    while (ci < cycles.length && ms > cycles[ci].end) ci++;
    if (ci >= cycles.length) break;
    if (ms > cycles[ci].start && ms <= cycles[ci].end) owner[di] = ci;
  }
  return owner;
}

// Nº de doses por ciclo, a partir da atribuição acima.
function countDosesByCycle(owner, nCycles) {
  const counts = new Int32Array(nCycles);
  for (let i = 0; i < owner.length; i++) {
    const ci = owner[i];
    if (ci >= 0) counts[ci]++;
  }
  return counts;
}

// Constrói a lista de ciclos entre refills consecutivos (interno, reutilizado).
// "Enchi sem pesar" com a quantidade que a pessoa SABE que pôs (addedKnown,
// escrita por ela, ex.: comprou uma quantidade certa e pôs tudo): não parte o
// período em dois buracos. Junta-se a pesagem anterior com a seguinte e
//   consumido = cheio(anterior) + posto(sem pesar) − antes(seguinte).
// Só quando as duas pesagens à volta são normais (com os pesos precisos). Sem
// addedKnown fica como sempre: dois períodos sem mg. A app nunca o adivinha.
const knownAdded = (w) => (w && w.notWeighed && typeof w.addedKnown === 'number' && w.addedKnown >= 0 ? w.addedKnown : null);

function buildCycles(ws) {
  const cycles = [];
  for (let i = 1; i < ws.length; i++) {
    const prev = ws[i - 1];
    const curr = ws[i];
    const nxt = ws[i + 1];
    if (knownAdded(curr) != null && nxt && !prev.notWeighed && !prev.forgottenRefill && prev.full != null
        && !nxt.notWeighed && !nxt.forgottenRefill && !nxt.isNewBag && nxt.before != null) {
      let consumed = prev.full + knownAdded(curr) - nxt.before;
      let reason = null;
      if (consumed < 0) { consumed = null; reason = 'negative'; }
      cycles.push({ start: toMs(prev.timestamp), end: toMs(nxt.timestamp), consumed, measured: consumed != null, forgotten: false, reason, reasonDetail: null, closing: nxt, viaKnownAdded: curr });
      i++; // a pesagem seguinte já fechou este período
      continue;
    }
    const start = toMs(prev.timestamp);
    const end = toMs(curr.timestamp);
    let consumed = null;
    // Motivo pelo qual o período não deu para medir (para a app poder EXPLICAR
    // à utilizadora porque é que um dia fica sem mg, em vez de o omitir em
    // silêncio). Fica null quando o período é medido com sucesso.
    let reason = null;
    let reasonDetail = null; // qual pesagem e que peso falta (para a app poder dizer)
    // "não pesei" ou refill esquecido confirmado → intervalo sem peso fiável.
    const forgotten = prev.notWeighed || curr.notWeighed || curr.forgottenRefill;

    if (forgotten) {
      consumed = null;
      reason = curr.forgottenRefill ? 'forgottenRefill' : 'notWeighed';
    } else if (curr.isNewBag) {
      // Troca de saco: o consumo apurado é o do SACO ANTIGO. O peso do saco vazio
      // (tara) NUNCA conta como consumo. A tara do saco antigo = 'empty' da pesagem
      // anterior (o mesmo saco).
      const oldTare = (prev.empty != null && !isNaN(prev.empty)) ? prev.empty
        : (curr.empty != null && !isNaN(curr.empty)) ? curr.empty : null;
      if (prev.full != null && oldTare != null) {
        const lp = curr.leftoverPrev;
        if (lp != null && !isNaN(lp) && lp > oldTare) {
          // Ainda tinha resto: leftoverPrev = peso BRUTO do saco antigo (com o
          // resto). A tara cancela-se (mesmo saco): consumido = cheio − bruto.
          consumed = prev.full - lp;
        } else {
          // Ficou vazio (botão), ou 0/branco/≤tara em dados antigos: consumiu-se
          // tudo o que lá estava menos a tara. consumido = cheio − tara.
          consumed = prev.full - oldTare;
        }
      } else {
        // Troca de saco sem os pesos necessários (falta o peso do saco cheio
        // anterior ou o peso do saco vazio/tara).
        reason = 'newBagMissingWeights';
        reasonDetail = prev.full == null
          ? { missingTs: prev.timestamp, missingField: 'full' }
          : { missingTs: prev.timestamp, missingField: 'tare' };
      }
    } else if (prev.full != null && curr.before != null) {
      consumed = prev.full - curr.before;
    } else {
      reason = 'missingWeights';
      reasonDetail = prev.full == null
        ? { missingTs: prev.timestamp, missingField: 'full' }
        : { missingTs: curr.timestamp, missingField: 'before' };
    }
    if (consumed != null && consumed < 0) { consumed = null; reason = 'negative'; reasonDetail = null; }

    cycles.push({ start, end, consumed, measured: consumed != null, forgotten, reason, reasonDetail, closing: curr });
  }
  return cycles;
}

/**
 * Último período FECHADO e MEDIDO (entre duas pesagens consecutivas com peso
 * fiável). Devolve o consumo apurado nesse intervalo e as suas datas (ms).
 * @returns {null | { start:number, end:number, consumed:number }}
 */
export function lastMeasuredPeriod(weighings = []) {
  const ws = prepWeighings(weighings);
  const cycles = buildCycles(ws);
  for (let i = cycles.length - 1; i >= 0; i--) {
    const cy = cycles[i];
    if (cy.measured && cy.consumed != null && cy.consumed >= 0) {
      return { start: cy.start, end: cy.end, consumed: Math.round(cy.consumed) };
    }
  }
  return null;
}

/**
 * @param {Array} weighings   pesagens desencriptadas
 * @param {Array} consumptions doses desencriptadas
 * @param {Object} [opts] { typical, unloggedDates, unsureDates } mg/dose típico,
 *        dias que a pessoa marcou como "não registei" (dados em falta, não
 *        zeros) e dias "não sei se enchi o saco".
 * @returns {Object} { [date]: { mg, state, doseCount, measuredDoses, estimatedDoses, unknownDoses, estimated } }
 */
export function deriveDailyMg(weighings = [], consumptions = [], opts = {}) {
  const typical = (opts.typical != null && !isNaN(opts.typical) && opts.typical > 0) ? opts.typical : null;
  const unloggedSet = toDateSet(opts.unloggedDates);
  const unsureSet = toDateSet(opts.unsureDates);

  const ws = prepWeighings(weighings);
  const doses = opts._doses || prepDoses(consumptions);

  const cycles = buildCycles(ws);
  const owner = assignDoses(cycles, doses);
  const counts = countDosesByCycle(owner, cycles.length);
  const doseCountByCycle = new Map();
  cycles.forEach((cy, i) => { if (counts[i] > 0) doseCountByCycle.set(cy, counts[i]); });

  const firstWs = ws.length ? toMs(ws[0].timestamp) : null;

  // ⚠️ FALTAM TOQUES: o modelo por-toque assume que TODOS os toques foram
  // registados. Quando faltam (esquecimento, dia mau, adormecer), a mesma
  // quantidade é dividida por menos toques e os dias que restam ficam
  // inflacionados — ex.: 350 mg repartidos por 4 toques = 88 mg/toque quando o
  // normal da pessoa são ~25. Nesse caso o valor NÃO é fiável e não deve ser
  // apresentado como facto. É a pergunta simétrica à do "refill esquecido"
  // (mg/toque muito ABAIXO do normal).
  const HIGH_RATIO = 2.5; // acima de 2,5× o típico → há toques em falta
  const measuredCycles = cycles.filter(cy => cy.measured);
  const typicalRef = (typical != null && typical > 0)
    ? typical
    : typicalMgPerDose(weighings, consumptions, { unloggedDates: unloggedSet, unsureDates: unsureSet, _doses: doses });
  const unreliableByTouches = new Map(); // cycle -> { consumed, doseCount, mgPerDose }

  // ⚠️ DIAS "NÃO REGISTEI": a pessoa disse-nos que nesses dias não registou nada.
  // Não são zeros — são dados em falta. Se o período pesado atravessa um desses
  // dias, os mg que saíram do saco nesses dias não têm toques onde assentar e
  // seriam empilhados nos dias que têm (o dia bom fica com o dobro). Por isso o
  // período inteiro deixa de ser repartido por dia: o total continua a contar em
  // "Por período pesado", que é o que a balança sabe mesmo.
  const unreliableByUnlogged = new Map(); // cycle -> { consumed, dates, doseCount }
  if (unloggedSet) {
    for (const cy of measuredCycles) {
      const dates = unloggedInCycle(cy, unloggedSet);
      if (dates.length === 0) continue;
      unreliableByUnlogged.set(cy, {
        consumed: Math.round(cy.consumed),
        dates,
        doseCount: doseCountByCycle.get(cy) || 0,
      });
    }
  }

  // ⚠️ DIAS "NÃO SEI SE ENCHI": o mesmo raciocínio — se houve um enchimento,
  // saiu mais do que a balança mostra. Os toques contam; os mg por dia não.
  const unreliableByUnsure = new Map(); // cycle -> { consumed, dates, doseCount }
  if (unsureSet) {
    for (const cy of measuredCycles) {
      const dates = unsureInCycle(cy, unsureSet);
      if (dates.length === 0) continue;
      unreliableByUnsure.set(cy, {
        consumed: Math.round(cy.consumed),
        dates,
        doseCount: doseCountByCycle.get(cy) || 0,
      });
    }
  }

  if (typicalRef != null && typicalRef > 0 && measuredCycles.length >= 3) {
    for (const cy of measuredCycles) {
      const n = doseCountByCycle.get(cy) || 0;
      if (n <= 0) continue;
      const mgPerDose = cy.consumed / n;
      if (mgPerDose > typicalRef * HIGH_RATIO) {
        unreliableByTouches.set(cy, {
          consumed: Math.round(cy.consumed),
          doseCount: n,
          mgPerDose: Math.round(mgPerDose),
          typical: Math.round(typicalRef),
        });
      }
    }
  }

  const perDay = {};
  const ensure = (d) => (perDay[d] = perDay[d] || { mg: 0, doseCount: 0, measuredDoses: 0, estimatedDoses: 0, unknownDoses: 0, reasons: new Set() });

  // Modelo POR-TOQUE: cada toque de um ciclo pesado vale (peso do saco ÷ nº de
  // toques desse saco). O mg do dia = soma das fatias dos seus toques. Um dia que
  // apanha dois sacos soma as fatias de cada (ex.: fim de um saco + início de outro).
  // NUNCA se inventam mg: toques fora de um ciclo pesado (saco atual em aberto,
  // "não pesei", refill esquecido) contam como toque mas SEM mg.
  for (let di = 0; di < doses.length; di++) {
    const d = doses[di].day;
    if (!d) continue;
    const day = ensure(d);
    day.doseCount++;
    const ci = owner[di];
    const cy = ci >= 0 ? cycles[ci] : null;
    const unlogged = cy ? unreliableByUnlogged.get(cy) : null;
    const unsure = cy ? unreliableByUnsure.get(cy) : null;
    const suspect = cy ? unreliableByTouches.get(cy) : null;
    if (cy && cy.measured && !suspect && !unlogged && !unsure) {
      const n = doseCountByCycle.get(cy) || 1;
      day.mg += cy.consumed / n;
      day.measuredDoses++;
      if (opts._doseOut) opts._doseOut.push({ ms: doses[di].ms, mg: cy.consumed / n });
      continue;
    }
    if (opts._doseOut) opts._doseOut.push({ ms: doses[di].ms, mg: null });
    if (unlogged) {
      // Período que atravessa dias "não registei": conta o toque, SEM mg.
      day.unknownDoses++;
      day.reasons.add('unloggedDaysInPeriod');
      if (!day.gapDetail) day.gapDetail = unlogged;
    } else if (unsure) {
      // Período com um dia "não sei se enchi": conta o toque, SEM mg.
      day.unknownDoses++;
      day.reasons.add('unsureRefillInPeriod');
      if (!day.gapDetail) day.gapDetail = unsure;
    } else if (suspect) {
      // Período com toques a menos: conta o toque, mas SEM mg (não inventar).
      day.unknownDoses++;
      day.reasons.add('missingTouches');
      if (!day.gapDetail) day.gapDetail = suspect;
    } else {
      day.unknownDoses++;
      // Guardar o PORQUÊ. Sem ciclo, distinguir os dois casos MUITO diferentes:
      // toques anteriores à 1.ª pesagem de sempre vs. toques do saco atual, que
      // ainda não foi fechado por uma pesagem seguinte.
      if (cy) {
        day.reasons.add(cy.reason || 'unmeasuredPeriod');
        if (!day.gapDetail && cy.reasonDetail) day.gapDetail = cy.reasonDetail;
      } else {
        const ms = doses[di].ms;
        day.reasons.add(firstWs != null && ms != null && ms <= firstWs
          ? 'beforeFirstWeighing'
          : 'afterLastWeighing');
      }
    }
  }

  for (const d in perDay) {
    const day = perDay[d];
    const known = day.measuredDoses + day.estimatedDoses;
    if (day.doseCount === 0) day.state = 'none';
    else if (day.measuredDoses > 0 && day.estimatedDoses === 0 && day.unknownDoses === 0) day.state = 'measured';
    else if (day.estimatedDoses > 0 && day.measuredDoses === 0 && day.unknownDoses === 0) day.state = 'estimated';
    else if (known === 0) day.state = 'unknown';
    else day.state = 'mixed';
    day.estimated = day.estimatedDoses > 0;
    day.mg = known > 0 ? Math.round(day.mg) : null;
    day.reasons = Array.from(day.reasons); // Set → array (serializável)
  }

  return perDay;
}

/**
 * mg de CADA TOQUE (mesmo modelo do deriveDailyMg): { ms, mg } com mg = fatia
 * do período pesado, ou null quando não se sabe (saco em aberto, "não pesei",
 * faltam toques, período com dias "não registei"). Serve para somar por ciclo.
 */
export function deriveDoseMg(weighings = [], consumptions = [], opts = {}) {
  const out = [];
  deriveDailyMg(weighings, consumptions, { ...opts, _doseOut: out });
  return out;
}

const MAX_SLEEP_CYCLE_MS = 36 * 3600000;
// O botão "Não dormi" só existe desde a v6.58.0 (1 out 2026). Antes disso, não
// dormir era simplesmente não registar ciclo — um acordar a mais de 36h do
// anterior queria dizer "não dormi". Só depois desta data é que um buraco
// longo pode ser esquecimento (e aí a app pergunta).
export const NO_SLEEP_BUTTON_SINCE_MS = new Date('2026-10-01T00:00:00').getTime();

// Mesmo antes do botão, mais de 4 dias sem acordar registado não é "uma
// noite sem dormir": é informação em falta (houve um "ciclo" de 286 dias).
const MAX_NO_SLEEP_RUN_MS = 96 * 3600000;

// Um ciclo longo de que não se sabe nada: mais de 36h depois de existir o
// botão "Não dormi" (antes do botão, conta como noite sem dormir), ou mais de
// 4 dias em qualquer altura.
export const isUnknownLongCycle = (startMs, endMs) =>
  endMs - startMs > MAX_SLEEP_CYCLE_MS
  && (startMs >= NO_SLEEP_BUTTON_SINCE_MS || endMs - startMs > MAX_NO_SLEEP_RUN_MS);

/**
 * mg POR CICLO (de acordar a acordar), que é o "dia" vivido — consumir às 3h
 * antes de dormir conta no ciclo em que se está, não no dia seguinte.
 * - Só ciclos FECHADOS (já se acordou outra vez).
 * - Mais de 36h entre dois acordares, depois de 1 out 2026: falta registar um
 *   acordar (quem não dorme carrega em "Não dormi") → não se sabe. Antes
 *   dessa data não havia o botão: um ciclo longo é uma noite sem dormir e conta.
 * - Ciclo que passa por um dia atípico ou "não registei" → fica de fora.
 * - mg escrito à mão ("Registar mg", ou o campo antigo do ciclo) manda: conta
 *   no ciclo que COMEÇA no dia do registo (o dia em que se acordou). Os
 *   registos antigos eram totais POR DIA: pô-los pela hora fazia um ciclo que
 *   passa por dois meios-dias somar dois dias (o dobro). Se nesse dia não se
 *   registou nenhum acordar, vai para o ciclo onde cai o meio-dia desse dia.
 * - Senão, soma dos toques do ciclo; se algum toque não tiver mg, não se sabe
 *   (nunca se inventam mg). Sem toques nem mg à mão → não entra.
 * @param {Array} doseMg   saída de deriveDoseMg
 * @param {Array} sleepCycles registos de ciclo (acordar = timestamp)
 * @returns {Array<{ day, start, end, mg, manual }>} mais recente primeiro
 */
export function mgBySleepCycle(doseMg = [], sleepCycles = [], { dailyLogs = [], excludedDates } = {}) {
  const excluded = toDateSet(excludedDates);
  const localDay = (ms) => datesBetween(ms, ms)[0];
  const wakes = sleepCycles
    .map(c => ({ ms: c ? toMs(c.timestamp || c.createdAt || c.date) : null, mg: c && c.mg }))
    .filter(w => w.ms != null)
    .sort((a, b) => a.ms - b.ms);
  // Cada registo à mão vai para UM ciclo: o 1.º que começa no dia dele; senão,
  // o que contém o meio-dia desse dia (ou a hora, se não tiver dia).
  const manualByCycle = new Map(); // índice do ciclo → soma
  const firstStartByDay = new Map();
  for (let i = 0; i + 1 < wakes.length; i++) {
    const d = localDay(wakes[i].ms);
    if (!firstStartByDay.has(d)) firstStartByDay.set(d, i);
  }
  for (const l of dailyLogs || []) {
    const v = l && l.mg != null && l.mg !== '' ? parseFloat(l.mg) : NaN;
    if (isNaN(v)) continue;
    let ci = l.date != null ? firstStartByDay.get(l.date) : undefined;
    if (ci == null) {
      const ms = l.date ? toMs(`${l.date}T12:00:00`) : toMs(l.timestamp);
      if (ms == null) continue;
      for (let i = 0; i + 1 < wakes.length; i++) {
        if (ms >= wakes[i].ms && ms < wakes[i + 1].ms) { ci = i; break; }
      }
    }
    if (ci != null) manualByCycle.set(ci, (manualByCycle.get(ci) || 0) + v);
  }
  const doses = [...doseMg].sort((a, b) => a.ms - b.ms);
  const out = [];
  let j = 0;
  for (let i = 0; i + 1 < wakes.length; i++) {
    const start = wakes[i].ms, end = wakes[i + 1].ms;
    while (j < doses.length && doses[j].ms < start) j++;
    const day = localDay(start);
    if (isUnknownLongCycle(start, end)) continue;
    if (excluded && datesBetween(start, end - 1).some(d => excluded.has(d))) continue;
    // Manual: o "Registar mg" deste ciclo; senão o campo antigo do ciclo.
    let manual = manualByCycle.has(i) ? manualByCycle.get(i) : null;
    if (manual == null && wakes[i].mg != null && wakes[i].mg !== '' && !isNaN(parseFloat(wakes[i].mg))) manual = parseFloat(wakes[i].mg);
    if (manual != null) { out.push({ day, start, end, mg: Math.round(manual), manual: true }); continue; }
    let mg = 0, n = 0, unknown = false;
    for (let k = j; k < doses.length && doses[k].ms < end; k++) {
      n++;
      if (doses[k].mg == null) { unknown = true; break; }
      mg += doses[k].mg;
    }
    if (n === 0 || unknown) continue;
    out.push({ day, start, end, mg: Math.round(mg), manual: false });
  }
  return out.reverse();
}

/**
 * Buracos entre ciclos: mais de 36h entre dois acordares registados, depois
 * de existir o botão "Não dormi". Aí a app não sabe se a pessoa não dormiu ou
 * só não registou — por isso pergunta (lista no Histórico) em vez de adivinhar.
 * Não pergunta o que a pessoa já disse: buracos que passam por um dia marcado
 * "não registei" ficam fora da lista. Mais recente primeiro.
 * @returns {Array<{ start:number, end:number }>}
 */
export function sleepCycleGaps(sleepCycles = [], { unloggedDates } = {}) {
  const unlogged = toDateSet(unloggedDates);
  const wakes = sleepCycles
    .map(c => (c ? toMs(c.timestamp || c.createdAt || c.date) : null))
    .filter(ms => ms != null)
    .sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i + 1 < wakes.length; i++) {
    if (!isUnknownLongCycle(wakes[i], wakes[i + 1])) continue;
    if (unlogged && datesBetween(wakes[i], wakes[i + 1]).some(d => unlogged.has(d))) continue;
    out.push({ start: wakes[i], end: wakes[i + 1] });
  }
  return out.reverse();
}

/**
 * Deteção de APOIO de refills esquecidos: ciclos PESADOS cujo mg/dose está muito
 * abaixo do típico da própria utilizadora (na análise real da Dory, 2–7 vs ~25).
 * SÓ SUGERE — nunca decide. Ignora ciclos já confirmados (forgottenRefill /
 * confirmedLow) e precisa de histórico suficiente para o típico ser fiável.
 *
 * @returns {Array} suspeitas: { closingId, startTs, endTs, mgPerDose, typical, dates:[], doseCount }
 */
export function detectForgottenRefills(weighings = [], consumptions = [], typical = null, { unsureDates } = {}) {
  const unsureSet = toDateSet(unsureDates);
  if (typical == null || isNaN(typical) || typical <= 0) return [];

  const ws = prepWeighings(weighings);
  const doses = prepDoses(consumptions);

  // Precisa de pelo menos 3 ciclos bem pesados para o típico assentar.
  const cycles = buildCycles(ws);
  const measuredCount = cycles.filter(c => c.measured).length;
  if (measuredCount < 3) return [];

  // Doses agrupadas por ciclo numa passagem (em vez de varrer tudo por ciclo).
  const owner = assignDoses(cycles, doses);
  const datesByCycle = cycles.map(() => null);
  const counts = countDosesByCycle(owner, cycles.length);
  for (let di = 0; di < doses.length; di++) {
    const ci = owner[di];
    if (ci < 0) continue;
    (datesByCycle[ci] || (datesByCycle[ci] = new Set())).add(doses[di].day);
  }

  const RATIO = 0.4; // < 40% do típico → suspeito
  const out = [];
  for (let ci = 0; ci < cycles.length; ci++) {
    const cy = cycles[ci];
    if (!cy.measured) continue;
    if (cy.closing?.confirmedLow || cy.closing?.forgottenRefill) continue;
    // A pessoa já disse que não sabe se encheu: não voltar a perguntar.
    if (unsureInCycle(cy, unsureSet).length > 0) continue;
    const n = counts[ci];
    if (n < 2) continue; // pouca informação
    const mgPerDose = cy.consumed / n;
    if (mgPerDose < typical * RATIO) {
      out.push({
        closingId: cy.closing?.id || null,
        startTs: cy.start, endTs: cy.end,
        mgPerDose: Math.round(mgPerDose), typical: Math.round(typical),
        dates: [...(datesByCycle[ci] || [])].filter(Boolean),
        doseCount: n,
        // Os mg que saíram do saco nesse período: sem este número a pergunta
        // não dá para responder — não se sabe DE QUE período se está a falar.
        consumed: Math.round(cy.consumed),
      });
    }
  }
  return out;
}

/**
 * Lista dos PERÍODOS PESADOS (entre duas pesagens) com o que saiu do saco em
 * cada um. Este total vem só da balança — não depende de haver toques
 * registados — por isso continua fiável mesmo quando não dá para repartir por
 * dia. É a forma honesta de ver o consumo quando faltam toques.
 * @returns {Array<{start:number,end:number,consumed:number,doseCount:number,mgPerDose:number|null,days:number}>}
 */
export function measuredPeriods(weighings = [], consumptions = [], opts = {}) {
  const unloggedSet = toDateSet(opts.unloggedDates);
  const unsureSet = toDateSet(opts.unsureDates);
  const ws = prepWeighings(weighings);
  const doses = opts._doses || prepDoses(consumptions);

  const cycles = buildCycles(ws);
  const counts = countDosesByCycle(assignDoses(cycles, doses), cycles.length);

  const out = [];
  for (let ci = 0; ci < cycles.length; ci++) {
    const cy = cycles[ci];
    if (!cy.measured || cy.consumed == null) continue;
    const doseCount = counts[ci];
    // Nº de dias de calendário que o período toca (início e fim inclusive).
    const dayStart = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
    const days = Math.max(1, Math.round((dayStart(cy.end) - dayStart(cy.start)) / 86400000) + 1);
    const unloggedDays = unloggedInCycle(cy, unloggedSet);
    out.push({
      start: cy.start,
      end: cy.end,
      consumed: Math.round(cy.consumed),
      doseCount,
      mgPerDose: doseCount > 0 ? Math.round(cy.consumed / doseCount) : null,
      days,
      // Dias dentro do período que a pessoa marcou como "não registei": aí
      // pode ter havido um enchimento por registar, por isso o total é só um
      // MÍNIMO ("pelo menos"), e o mg/toque não se sabe.
      unloggedDays,
      // Dias "não sei se enchi o saco": o mesmo — o total é só um MÍNIMO.
      unsureDays: unsureInCycle(cy, unsureSet),
    });
  }
  return out.sort((a, b) => b.end - a.end); // mais recente primeiro
}

/**
 * MÉDIA PELA BALANÇA: tudo o que saiu do saco ÷ o tempo que as pesagens cobrem,
 * dentro de [fromMs, toMs]. Ao contrário do "por dia", não reparte pelos toques
 * (não supõe toques todos iguais) — mas também não mostra picos: é o nível
 * geral, para ver AO LADO do dia a dia da meta, nunca em vez dele.
 * Um período só em parte dentro do intervalo (ou a passar por um dia atípico)
 * conta na proporção do tempo. Um período que passa por um dia "não registei"
 * (ou "não sei se enchi o saco") fica de fora: nesse dia pode ter havido um
 * enchimento por registar, e então a balança só diz "pelo menos" — um mínimo
 * não entra numa média.
 * Com menos de 2 dias cobertos não se sabe → null (a app diz que não sabe).
 * @param {Array} periods saída de measuredPeriods
 * @returns {null | { mgPerDay:number, coveredDays:number, spanDays:number }}
 */
export function balanceAverage(periods = [], fromMs = null, toMs = null, { excludedDates } = {}) {
  const DAY = 86400000;
  const lo = fromMs ?? -Infinity;
  const hi = toMs ?? Date.now();
  const excluded = toDateSet(excludedDates);
  let mg = 0, ms = 0, first = null;
  for (const p of periods) {
    if (p.unloggedDays && p.unloggedDays.length > 0) continue;
    if (p.unsureDays && p.unsureDays.length > 0) continue;
    const len = p.end - p.start;
    const a = Math.max(p.start, lo), b = Math.min(p.end, hi);
    if (!(len > 0) || b <= a) continue;
    let inside = b - a;
    if (excluded) {
      for (const d of datesBetween(a, b)) {
        if (!excluded.has(d)) continue;
        const dayStart = new Date(`${d}T00:00:00`).getTime();
        inside -= Math.max(0, Math.min(b, dayStart + DAY) - Math.max(a, dayStart));
      }
    }
    if (inside <= 0) continue;
    mg += p.consumed * (inside / len);
    ms += inside;
    first = first == null ? a : Math.min(first, a);
  }
  const coveredDays = ms / DAY;
  if (coveredDays < 2) return null;
  const spanStart = Number.isFinite(lo) ? lo : first;
  return {
    mgPerDay: Math.round(mg / coveredDays),
    coveredDays: Math.round(coveredDays),
    spanDays: Math.max(Math.round(coveredDays), Math.round((hi - spanStart) / DAY)),
  };
}

/**
 * Detalhe do período fechado por uma pesagem — para a app poder MOSTRAR os
 * números em vez de pedir à pessoa que confie de olhos fechados (ex.: ao
 * decidir se desmarca um "enchimento esquecido"). Calcula o consumo COMO SE o
 * período fosse fiável, ignorando de propósito a marca de esquecido.
 * @returns {null | { start:number, end:number, doseCount:number, consumed:number|null, mgPerDose:number|null }}
 */
export function periodInfoForClosing(weighings = [], consumptions = [], closingId = null) {
  if (!closingId) return null;
  const ws = prepWeighings(weighings);
  const i = ws.findIndex(w => w.id === closingId);
  if (i <= 0) return null;
  const prev = ws[i - 1];
  const curr = ws[i];
  const start = toMs(prev.timestamp);
  const end = toMs(curr.timestamp);

  let consumed = null;
  if (curr.isNewBag) {
    const oldTare = (prev.empty != null && !isNaN(prev.empty)) ? prev.empty
      : (curr.empty != null && !isNaN(curr.empty)) ? curr.empty : null;
    if (prev.full != null && oldTare != null) {
      const lp = curr.leftoverPrev;
      consumed = (lp != null && !isNaN(lp) && lp > oldTare) ? prev.full - lp : prev.full - oldTare;
    }
  } else if (prev.full != null && curr.before != null) {
    consumed = prev.full - curr.before;
  }
  if (consumed != null && consumed < 0) consumed = null;

  const doses = consumptions.filter(c => {
    const t = toMs(c && c.timestamp);
    return t != null && t > start && t <= end;
  });
  const mgPerDose = (consumed != null && doses.length > 0) ? consumed / doses.length : null;

  return {
    start, end,
    doseCount: doses.length,
    consumed: consumed != null ? Math.round(consumed) : null,
    mgPerDose: mgPerDose != null ? Math.round(mgPerDose) : null,
  };
}

/**
 * mg/dose típico da utilizadora (mediana das doses de ciclos pesados). Serve de
 * base para o design anti-culpa (mostrar padrões) e, mais tarde, para estimativas
 * e para detetar refills esquecidos (mg/dose muito abaixo do típico).
 */
export function typicalMgPerDose(weighings = [], consumptions = [], opts = {}) {
  const unloggedSet = toDateSet(opts.unloggedDates);
  const unsureSet = toDateSet(opts.unsureDates);
  const ws = prepWeighings(weighings);
  const doses = opts._doses || prepDoses(consumptions);

  // Usa TODOS os ciclos medidos, incluindo os fechados por troca de saco (desde
  // que a tara é descontada, esses também são fiáveis). Antes eram ignorados, o
  // que deixava o "típico" apoiado em pouquíssimos ciclos para quem troca de
  // saco com frequência. Ciclos "não pesei"/refill esquecido ficam de fora
  // (buildCycles já os marca como não medidos).
  const cycles = buildCycles(ws);
  const counts = countDosesByCycle(assignDoses(cycles, doses), cycles.length);
  const clean = [];  // períodos sem dias "não registei" pelo meio
  const all = [];    // todos os períodos medidos (rede de segurança)
  for (let ci = 0; ci < cycles.length; ci++) {
    const cy = cycles[ci];
    if (!cy.measured || cy.consumed == null || cy.consumed < 0) continue;
    const n = counts[ci];
    if (n <= 0) continue;
    const perDose = cy.consumed / n;
    all.push(perDose);
    // Períodos que atravessam dias "não registei" têm toques a menos por
    // construção — usá-los empurrava o "típico" artificialmente para cima.
    // Os "não sei se enchi" também: se houve enchimento, o mg/toque real é outro.
    if (unloggedInCycle(cy, unloggedSet).length === 0 && unsureInCycle(cy, unsureSet).length === 0) clean.push(perDose);
  }

  // ⚠️ NUNCA devolver null só porque TODOS os períodos apanham um dia marcado.
  // O "típico" é a referência que liga o aviso de "faltam toques" (mg/toque
  // muito acima do normal). Sem ele, esse aviso desaparecia em silêncio e os
  // dias inflacionados voltavam a ser apresentados como facto — o oposto do que
  // marcar dias devia fazer. Se não houver períodos limpos, usa-se o que há.
  const perDoseValues = clean.length > 0 ? clean : all;
  if (perDoseValues.length === 0) return null;
  perDoseValues.sort((a, b) => a - b);
  const mid = Math.floor(perDoseValues.length / 2);
  return perDoseValues.length % 2
    ? perDoseValues[mid]
    : (perDoseValues[mid - 1] + perDoseValues[mid]) / 2;
}
