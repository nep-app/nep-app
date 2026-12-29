import { getGoalAchievement } from '../services/analyticsService';
import { getTodayKey, goalFirstDay, isKeepGoal, nightClockMinutes, NEAR_IN_MINUTES, GOAL_DIRECTION } from './helpers';
import { blockPermutation } from './stats';

// ===== «MAIS PERTO» =====
// Compara o princípio com agora, em relação à meta DE AGORA da pessoa:
//  - princípio = as 4 semanas antes de a meta existir; sem registos que
//    cheguem aí, as primeiras 4 semanas da meta;
//  - agora = as últimas 4 semanas (nunca por cima do princípio).
// Compara-se com o princípio, e não com a semana passada, para que estabilizar
// não apague o caminho feito.
// Só diz "mais perto" se a diferença for a favor da meta E se distinguir do
// acaso. Se se afastou, mostra os números e mais nada (regra do elogio).
export const PROXIMITY_DAYS = 28;
export const PROXIMITY_MIN_DAYS = 10;

const addDays = (key, n) => { const d = new Date(`${key}T12:00:00`); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const mean = (v) => v.reduce((s, x) => s + x, 0) / v.length;

// Arredonda como se mostra (5 min, 1 casa, mg inteiros): a diferença faz-se com
// os números que a pessoa vê, para bater certo.
const roundShown = (type, v) => (NEAR_IN_MINUTES.includes(type) ? Math.round(v / 5) * 5 : type === 'reduce_quantity' ? Math.round(v) : Math.round(v * 10) / 10);

// O alvo na mesma unidade das médias.
const targetNumber = (goal) => {
  if (goal.type === 'limit_last' || goal.type === 'bedtime_before') return nightClockMinutes(goal.target);
  const n = parseFloat(goal.target);
  if (!Number.isFinite(n)) return null;
  return NEAR_IN_MINUTES.includes(goal.type) ? n * 60 : n;
};

/**
 * @returns null (não se aplica) ou { status, ... }:
 *   'few'    — poucos dias de um dos lados: não dá para saber;
 *   'chance' — há números, mas a diferença pode ser acaso;
 *   'closer' — mais perto da meta (gain = quanto);
 *   'inside' — a média de agora já está dentro da meta (e no princípio não estava);
 *   'other'  — mudou, mas não para mais perto: só números.
 */
export const goalProximity = (goal, { consumptions, dailyLogs, cycles, wellbeingLogs, ...opts }) => {
  const first = goalFirstDay(goal);
  const tg = targetNumber(goal);
  if (!first || tg == null || isKeepGoal(goal.type)) return null;
  const today = getTodayKey();
  const all = getGoalAchievement(goal, consumptions, dailyLogs, cycles, wellbeingLogs, { ...opts, fromDate: addDays(first, -PROXIMITY_DAYS), toDate: today })
    .days.filter(x => Number.isFinite(x.n)).reverse(); // do mais antigo para o mais recente
  const between = (a, b) => all.filter(x => x.d >= a && x.d <= b);

  let before = between(addDays(first, -PROXIMITY_DAYS), addDays(first, -1));
  let kind = 'before';
  let free = first; // primeiro dia que "agora" pode usar
  if (before.length < PROXIMITY_MIN_DAYS) {
    free = addDays(first, PROXIMITY_DAYS);
    before = between(first, addDays(first, PROXIMITY_DAYS - 1));
    kind = 'first';
  }
  const from28 = addDays(today, -PROXIMITY_DAYS);
  const now = between(from28 > free ? from28 : free, today);
  const base = { kind, nBefore: before.length, nNow: now.length };
  const test = before.length >= PROXIMITY_MIN_DAYS && now.length >= PROXIMITY_MIN_DAYS ? blockPermutation(before.map(x => x.n), now.map(x => x.n)) : null;
  if (!test) return { status: 'few', ...base };

  const a = roundShown(goal.type, mean(before.map(x => x.n)));
  const b = roundShown(goal.type, mean(now.map(x => x.n)));
  const max = GOAL_DIRECTION[goal.type] !== 'min'; // as metas de hora também são "no máximo até"
  const away = (v) => Math.max(0, max ? v - tg : tg - v);
  const gain = away(a) - away(b);
  const sig = Number(test.p.toFixed(3)) < 0.05;
  const status = !sig ? 'chance' : gain > 0 ? (away(b) === 0 ? 'inside' : 'closer') : 'other';
  return { status, ...base, before: a, now: b, gain, p: test.p, beforeFrom: before[0].d, beforeTo: before[before.length - 1].d, nowFrom: now[0].d };
};
