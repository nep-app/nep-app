// "Notas para mim": a pessoa escreve uma nota para si própria e escolhe quando
// a quer ver: a uma hora, depois de registar um consumo, ou só quando a abre.
//
// Privacidade (de propósito):
// - O texto NUNCA sai do aparelho: fica cifrado com a chave do PIN em
//   localStorage. Só se a pessoa escolher "também com a app fechada" é que a
//   HORA vai para a nuvem (pushPrefs: id, hora, ligado) — o servidor manda o
//   aviso neutro "Lembrete." e não sabe o que está escrito.
// - "Só quando abro a app" (por defeito) e "depois de registar" não mandam
//   nada para a nuvem: tudo se decide no telemóvel.
// - O texto só aparece dentro da app, depois do PIN — nunca no ecrã bloqueado
//   nem na calculadora do disfarce.
// - Sem localização, nunca: um histórico de onde a pessoa estava é prova.
// - Não sincroniza entre aparelhos (fica onde foi escrita).
import { encrypt, decrypt } from './encryption';
import { getTodayKey, getDateKeyFromItem, safeDate } from './helpers';

export const NOTE_IDS = ['note-1', 'note-2', 'note-3'];
export const NOTE_MAX = 200;
export const isNoteId = (id) => NOTE_IDS.includes(id);
// "Depois de registar" só conta se o registo é feito perto do consumo: um
// consumo das 3h registado às 10h faria aparecer a nota fora de contexto.
export const REGISTER_WINDOW_MIN = 30;
// "A partir das HH:MM" conta até esta hora da manhã (a noite atravessa a meia-noite).
export const NIGHT_ENDS_H = 6;

const NOTES_KEY = 'nep_self_notes';      // { iv, data } cifrado
const SEEN_KEY = 'nep_self_notes_seen';  // { 'note-1': 'YYYY-MM-DD', 'note-1@reg': … } — só ids e dias
export const REMINDERS_KEY = 'nep_push_reminders';
export const REMINDERS_EVENT = 'nep:reminders-changed';
export const CONSUMPTION_EVENT = 'nep:consumption-added';

const readJson = (key, fallback) => {
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch { return fallback; }
};

// ===== Formato de cada nota (dentro do bloco cifrado) =====
// { text, createdAt, updatedAt, repeat: 'daily'|'once',
//   onRegister: null | { after: 'HH:MM'|'', nth: n|0, gapMin: n|0 } }
// As notas da v9.10.0 eram só texto: passam a { text } sem data.
const toInt = (v, max) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n > 0 ? Math.min(n, max) : 0; };
const cleanTime = (v) => (typeof v === 'string' && /^\d{2}:\d{2}$/.test(v) ? v : '');

export function normalizeNote(raw) {
  if (typeof raw === 'string') raw = { text: raw };
  if (!raw || typeof raw !== 'object') return null;
  const text = typeof raw.text === 'string' ? raw.text.trim().slice(0, NOTE_MAX) : '';
  if (!text) return null;
  const r = raw.onRegister;
  return {
    text,
    createdAt: raw.createdAt || null,
    updatedAt: raw.updatedAt || null,
    repeat: raw.repeat === 'once' ? 'once' : 'daily',
    onRegister: r && typeof r === 'object'
      ? { after: cleanTime(r.after), nth: toInt(r.nth, 99), gapMin: toInt(r.gapMin, 24 * 60) }
      : null,
  };
}

export async function readNotes(pin, salt) {
  const blob = readJson(NOTES_KEY, null);
  if (!blob || !blob.data || !blob.iv || !pin || !salt) return {};
  try {
    const obj = await decrypt(blob.data, blob.iv, pin, salt);
    if (!obj || typeof obj !== 'object') return {};
    const out = {};
    for (const id of NOTE_IDS) { const n = normalizeNote(obj[id]); if (n) out[id] = n; }
    return out;
  } catch {
    return {}; // cifrado com outra chave (ex.: PIN reposto) — fica como sem notas
  }
}

export async function writeNotes(notes, pin, salt) {
  const clean = {};
  for (const id of NOTE_IDS) { const n = normalizeNote(notes?.[id]); if (n) clean[id] = n; }
  try {
    if (Object.keys(clean).length === 0) localStorage.removeItem(NOTES_KEY);
    else localStorage.setItem(NOTES_KEY, JSON.stringify(await encrypt(clean, pin, salt)));
  } catch { /* sem storage — a nota não fica guardada */ }
  try { window.dispatchEvent(new CustomEvent(REMINDERS_EVENT)); } catch { /* nada */ }
}

// Mudança de PIN: decifra com o antigo e volta a cifrar com o novo.
export async function reencryptNotes(oldPin, newPin, salt) {
  const notes = await readNotes(oldPin, salt);
  if (Object.keys(notes).length === 0) return;
  await writeNotes(notes, newPin, salt);
}

export function clearNotes() {
  try { localStorage.removeItem(NOTES_KEY); localStorage.removeItem(SEEN_KEY); } catch { /* nada */ }
}

// ===== Lembretes à hora (lista local, partilhada com os outros lembretes) =====
// Cada nota tem { id, hour, minute, enabled, push }. `push` = também com a app
// fechada; só essas vão para a nuvem.
export const NOTE_DEFAULT = { hour: 22, minute: 0, enabled: false, push: false };

export function readReminders() {
  const list = readJson(REMINDERS_KEY, []);
  return Array.isArray(list) ? list : [];
}

export function noteReminder(id, list = readReminders()) {
  return { id, ...NOTE_DEFAULT, ...(list.find(r => r && r.id === id) || {}) };
}

// O que vai para a nuvem: das notas, só a hora E só se for "com a app fechada".
export function cloudReminders(list) {
  return (list || []).map(r => (r && isNoteId(r.id)
    ? { id: r.id, hour: r.hour, minute: r.minute, enabled: !!(r.enabled && r.push) }
    : r));
}

export function writeReminders(list) {
  try { localStorage.setItem(REMINDERS_KEY, JSON.stringify(list)); } catch { /* nada */ }
  try { window.dispatchEvent(new CustomEvent(REMINDERS_EVENT)); } catch { /* nada */ }
}

// Muda só uma nota na lista guardada (sem mexer nos outros lembretes).
export function setNoteReminder(id, patch) {
  const list = readReminders();
  const cur = noteReminder(id, list);
  const next = [...list.filter(r => r && r.id !== id), { ...cur, ...patch, id }];
  writeReminders(next);
  return next;
}

// ===== Quando aparece =====
const seenMap = () => readJson(SEEN_KEY, {});
const seenToday = (key) => seenMap()[key] === getTodayKey();
export const regKey = (id) => `${id}@reg`;

// Notas cuja hora de hoje já passou e que ainda não se viram hoje.
export function dueNoteIds(now = new Date()) {
  const nowMin = now.getHours() * 60 + now.getMinutes();
  return readReminders()
    .filter(r => r && isNoteId(r.id) && r.enabled)
    .filter(r => nowMin >= (Number(r.hour) || 0) * 60 + (Number(r.minute) || 0))
    .filter(r => !seenToday(r.id))
    .map(r => r.id);
}

export function markNotesSeen(keys) {
  const seen = seenMap();
  const today = getTodayKey();
  for (const k of keys) seen[k] = today;
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(seen)); } catch { /* nada */ }
}

const parseHM = (s) => { const [h, m] = String(s).split(':').map(Number); return (h || 0) * 60 + (m || 0); };

// "A partir das HH:MM": da hora escolhida até às 6h da manhã seguinte.
export function isAfter(time, d) {
  if (!time) return true;
  const start = parseHM(time);
  const end = NIGHT_ENDS_H * 60;
  const m = d.getHours() * 60 + d.getMinutes();
  if (start === end) return true;
  return start < end ? (m >= start && m < end) : (m >= start || m < end);
}

// Que notas aparecem depois de registar `item`. `counted` = consumos que
// contam (já filtrados pela principal), com ou sem o novo lá dentro.
// Todas as condições escolhidas têm de se cumprir; nenhuma = sempre.
export function registerDueIds(notes, item, counted, now = new Date()) {
  const when = safeDate(item?.timestamp);
  if (!when) return [];
  if (Math.abs(now - when) > REGISTER_WINDOW_MIN * 60000) return [];
  const others = (counted || []).filter(c => c && c.id !== item.id);
  const day = getDateKeyFromItem(item);
  const nth = others.filter(c => getDateKeyFromItem(c) === day && (safeDate(c.timestamp) || 0) <= when).length + 1;
  const prev = others.map(c => safeDate(c.timestamp)).filter(d => d && d <= when).sort((a, b) => b - a)[0];
  const gapMin = prev ? (when - prev) / 60000 : null;
  return NOTE_IDS.filter(id => {
    const r = notes?.[id]?.onRegister;
    if (!r) return false;
    if (seenToday(regKey(id))) return false;
    if (r.after && !isAfter(r.after, when)) return false;
    if (r.nth && nth < r.nth) return false;
    if (r.gapMin && (gapMin == null || gapMin >= r.gapMin)) return false;
    return true;
  });
}
