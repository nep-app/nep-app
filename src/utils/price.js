// Preço por grama — OPCIONAL, guardado na SUBSTÂNCIA (coleção cifrada
// `substances`, sincroniza entre aparelhos e nunca vai para a investigação).
//
// Porquê aqui e não em cada enchimento: quem compra uma quantidade grande
// enche o saco várias vezes com a mesma compra. E um preço por grama não é uma
// lista de compras (datas + quantidades), que noutros países pode ser prova.
//
// Formato: substance.prices = [{ from: 'YYYY-MM-DD' | null, perGram: number, cur: '€' }]
// (from null = desde sempre). Um dia usa o preço mais recente com from <= dia.
// As contas só usam mg MEDIDOS (entre duas pesagens) — nunca mg estimados.
import { sameName, principalPeriods, principalNameOn } from './substances';

export const MAX_CUR = 4;

export const sortedPrices = (s) => [...(s?.prices || [])]
  .filter(p => p && typeof p.perGram === 'number' && p.perGram > 0)
  .sort((a, b) => String(a.from || '').localeCompare(String(b.from || '')));

export const priceOn = (s, day) => {
  const list = sortedPrices(s).filter(p => !p.from || !day || p.from <= day);
  return list.length ? list[list.length - 1] : null;
};

// Preço da substância `name` no dia `day`: { perMg, cur } ou null.
export const pricePerMgOn = (substances, name, day) => {
  if (!name) return null;
  const s = (substances || []).find(x => x && !x.deleted && sameName(x.name, name));
  const p = s ? priceOn(s, day) : null;
  return p ? { perMg: p.perGram / 1000, cur: p.cur || '€' } : null;
};

// Gasto de um conjunto de dias MEDIDOS ([[dia, mg]]), ao preço da substância
// principal em cada dia. Dias sem preço ficam de fora. Por moeda (podem ter
// mudado de país): [{ cur, total, n }]. Vazio = não há nada para dizer.
export const costOfDays = (substances, days) => {
  const periods = principalPeriods(substances);
  const by = {};
  for (const [day, mg] of days || []) {
    const pr = pricePerMgOn(substances, principalNameOn(periods, day), day);
    if (!pr || !(mg > 0)) continue;
    const b = (by[pr.cur] = by[pr.cur] || { cur: pr.cur, total: 0, n: 0 });
    b.total += mg * pr.perMg; b.n += 1;
  }
  return Object.values(by);
};

// exact = preço que a pessoa escreveu (mostra os cêntimos tal como estão).
export const fmtMoney = (v, cur = '€', lang = 'pt', exact = false) => {
  if (v == null || !isFinite(v)) return '';
  const opts = exact
    ? { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 }
    : { minimumFractionDigits: v < 10 ? 2 : 0, maximumFractionDigits: v < 10 ? 2 : 0 };
  return `${v.toLocaleString(lang === 'en' ? 'en-GB' : 'pt-PT', opts)} ${cur || '€'}`;
};
