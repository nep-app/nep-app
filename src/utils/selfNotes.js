// "Notas para mim": a pessoa escreve uma nota para si própria e escolhe a hora.
//
// Privacidade (de propósito):
// - O texto NUNCA sai do aparelho: fica cifrado com a chave do PIN em
//   localStorage. O lembrete que vai para a nuvem (pushPrefs) só leva id, hora e
//   ligado/desligado — o servidor manda a notificação neutra "Lembrete." e não
//   sabe o que está escrito (nem conseguiria: os dados são cifrados no aparelho).
// - O texto só aparece dentro da app, depois do PIN — nunca no ecrã bloqueado
//   nem na calculadora do disfarce.
// - Sem localização, nunca: um histórico de onde a pessoa estava é prova.
// - Não sincroniza entre aparelhos (fica onde foi escrita).
import { encrypt, decrypt } from './encryption';
import { getTodayKey } from './helpers';

export const NOTE_IDS = ['note-1', 'note-2', 'note-3'];
export const NOTE_MAX = 200;
export const isNoteId = (id) => NOTE_IDS.includes(id);

const NOTES_KEY = 'nep_self_notes';      // { iv, data } cifrado
const SEEN_KEY = 'nep_self_notes_seen';  // { 'note-1': 'YYYY-MM-DD' } — só ids e dias
const REMINDERS_KEY = 'nep_push_reminders';

const readJson = (key, fallback) => {
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch { return fallback; }
};

export async function readNotes(pin, salt) {
  const blob = readJson(NOTES_KEY, null);
  if (!blob || !blob.data || !blob.iv || !pin || !salt) return {};
  try {
    const obj = await decrypt(blob.data, blob.iv, pin, salt);
    return obj && typeof obj === 'object' ? obj : {};
  } catch {
    return {}; // cifrado com outra chave (ex.: PIN reposto) — fica como sem notas
  }
}

const cleanNotes = (notes) => {
  const out = {};
  for (const id of NOTE_IDS) {
    const txt = typeof notes?.[id] === 'string' ? notes[id].trim().slice(0, NOTE_MAX) : '';
    if (txt) out[id] = txt;
  }
  return out;
};

export async function writeNotes(notes, pin, salt) {
  const clean = cleanNotes(notes);
  try {
    if (Object.keys(clean).length === 0) { localStorage.removeItem(NOTES_KEY); return; }
    const blob = await encrypt(clean, pin, salt);
    localStorage.setItem(NOTES_KEY, JSON.stringify(blob));
  } catch { /* sem storage — a nota não fica guardada */ }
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

// Notas cuja hora de hoje já passou e que ainda não se viram hoje.
export function dueNoteIds(now = new Date()) {
  const reminders = readJson(REMINDERS_KEY, []);
  if (!Array.isArray(reminders)) return [];
  const seen = readJson(SEEN_KEY, {});
  const today = getTodayKey();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  return reminders
    .filter(r => r && isNoteId(r.id) && r.enabled)
    .filter(r => nowMin >= (Number(r.hour) || 0) * 60 + (Number(r.minute) || 0))
    .filter(r => seen[r.id] !== today)
    .map(r => r.id);
}

export function markNotesSeen(ids) {
  const seen = readJson(SEEN_KEY, {});
  const today = getTodayKey();
  for (const id of ids) seen[id] = today;
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(seen)); } catch { /* nada */ }
}
