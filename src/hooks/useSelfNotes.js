import { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { safeLocalStorage } from '../utils/storage';
import { saveReminderConfig } from '../utils/pushNotifications';
import { logger } from '../utils/logger';
import { readNotes, writeNotes, readReminders, cloudReminders, setNoteReminder, REMINDERS_EVENT } from '../utils/selfNotes';

// As notas só existem com o PIN (a chave está em memória). No demo não há
// chave, por isso não há notas.
const isDemoMode = () => { try { return localStorage.getItem('nep_demo') === '1'; } catch { return false; } };

// Manda à nuvem a lista de lembretes — das notas só a hora, e só as que são
// "também com a app fechada" (cloudReminders). Só se as notificações estiverem ativas.
// As gravações vão em fila: ler → mudar → cifrar → guardar demora um pouco, e
// duas seguidas (ex.: escrever "12" num número) podiam apagar-se uma à outra.
let queue = Promise.resolve();
const inQueue = (fn) => { const run = queue.then(fn, fn); queue = run.catch(() => {}); return run; };

export function pushRemindersToCloud(list = readReminders()) {
  if (!safeLocalStorage.get('nep_push_enabled', false)) return;
  saveReminderConfig(cloudReminders(list)).catch(e => logger.error('[Push] guardar config:', e));
}

// Só para saber se há notas (sem as decifrar): botão "As minhas notas".
export function useSelfNotesAvailable() {
  const { encryptionKey } = useAuth();
  return !!encryptionKey && !isDemoMode();
}

export function useSelfNotes() {
  const { encryptionKey, getUserSalt: rawGetSalt } = useAuth();
  const available = !!encryptionKey && !isDemoMode();
  const [notes, setNotes] = useState({});
  const [reminders, setReminders] = useState(() => readReminders());
  // Fora do AuthProvider (demo) o getUserSalt é uma função nova a cada desenho:
  // guardá-lo numa ref evita que o carregamento corra sem parar.
  const saltRef = useRef(rawGetSalt);
  saltRef.current = rawGetSalt;
  const getUserSalt = useCallback(() => saltRef.current(), []);

  const reload = useCallback(async () => {
    const list = readReminders();
    setReminders(prev => (JSON.stringify(prev) === JSON.stringify(list) ? prev : list));
    if (!available) return {};
    try {
      const n = await readNotes(encryptionKey, await getUserSalt());
      setNotes(n);
      return n;
    } catch { return {}; }
  }, [available, encryptionKey, getUserSalt]);

  useEffect(() => {
    reload();
    const on = () => reload();
    window.addEventListener(REMINDERS_EVENT, on);
    return () => window.removeEventListener(REMINDERS_EVENT, on);
  }, [reload]);

  const saveAll = useCallback(async (next) => {
    if (!available) return;
    try { await writeNotes(next, encryptionKey, await getUserSalt()); } catch (e) { logger.error('[Notas] guardar:', e); }
  }, [available, encryptionKey, getUserSalt]);

  const setReminder = useCallback((id, patch) => {
    const list = setNoteReminder(id, patch);
    pushRemindersToCloud(list);
  }, []);

  // Muda uma nota. Lê o que está guardado (e não o estado do ecrã), para não
  // apagar o que outro ecrã acabou de mudar.
  const saveNote = useCallback((id, patch) => inQueue(async () => {
    if (!available) return;
    const cur = await readNotes(encryptionKey, await getUserSalt());
    const prev = cur[id] || {};
    const now = new Date().toISOString();
    const textChanged = patch.text != null && patch.text.trim() !== (prev.text || '');
    const merged = { ...prev, ...patch };
    if (textChanged) {
      if (!prev.createdAt && !prev.text) merged.createdAt = now;
      else merged.updatedAt = now;
    }
    await saveAll({ ...cur, [id]: merged });
    // Sem texto, a nota deixa de existir: desliga também a hora.
    if (patch.text != null && !patch.text.trim()) setReminder(id, { enabled: false });
  }), [available, encryptionKey, getUserSalt, saveAll, setReminder]);

  // Apagar: o texto sai do aparelho e a hora desliga-se (também na nuvem).
  const deleteNote = useCallback((id) => inQueue(async () => {
    if (!available) return;
    const cur = await readNotes(encryptionKey, await getUserSalt());
    delete cur[id];
    await saveAll(cur);
    setReminder(id, { enabled: false });
  }), [available, encryptionKey, getUserSalt, saveAll, setReminder]);

  // Desligar tudo o que a faz aparecer, mas guardar o texto (para "só uma vez").
  const retireNote = useCallback(async (id) => {
    setReminder(id, { enabled: false });
    await saveNote(id, { onRegister: null });
  }, [setReminder, saveNote]);

  return { available, notes, reminders, reload, saveNote, setReminder, deleteNote, retireNote };
}
