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
import { sameName } from './substances';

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

// exact = preço que a pessoa escreveu (mostra os cêntimos tal como estão).
export const fmtMoney = (v, cur = '€', lang = 'pt', exact = false) => {
  if (v == null || !isFinite(v)) return '';
  const opts = exact
    ? { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 }
    : { minimumFractionDigits: v < 10 ? 2 : 0, maximumFractionDigits: v < 10 ? 2 : 0 };
  return `${v.toLocaleString(lang === 'en' ? 'en-GB' : 'pt-PT', opts)} ${cur || '€'}`;
};
