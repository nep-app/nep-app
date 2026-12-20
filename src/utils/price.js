// Preço no enchimento — OPCIONAL e DESLIGADO por defeito.
//
// Porque assim: um registo de compras (quanto, quando, quanto custou) pode ser
// usado como prova noutros países. Por isso não há "lista de compras": só um
// número opcional dentro da pesagem em que se enche (que já é cifrada como o
// resto). Nunca entra no modo de investigação.
//
// As contas só usam mg MEDIDOS (entre duas pesagens) — nunca mg estimados.
export const PRICE_SETTING_KEY = 'nep_track_price';
export const CURRENCY_KEY = 'nep_currency';

export const isPriceOn = () => {
  try { return localStorage.getItem(PRICE_SETTING_KEY) === 'true'; } catch { return false; }
};
export const currencySymbol = () => {
  try { const c = (localStorage.getItem(CURRENCY_KEY) || '').trim(); return c || '€'; } catch { return '€'; }
};

// Preço por mg de UM enchimento (pago ÷ mg postos). null se não se sabe.
export const pricePerMg = (w) => {
  if (!w || !(typeof w.price === 'number' && w.price > 0)) return null;
  const added = (typeof w.full === 'number' && typeof w.before === 'number') ? w.full - w.before : null;
  return added != null && added > 0 ? w.price / added : null;
};

export const fmtMoney = (v, lang = 'pt') => {
  if (v == null || !isFinite(v)) return '';
  const digits = v < 10 ? 2 : 0;
  return `${v.toLocaleString(lang === 'en' ? 'en-GB' : 'pt-PT', { minimumFractionDigits: digits, maximumFractionDigits: digits })} ${currencySymbol()}`;
};
