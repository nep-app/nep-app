import React, { useEffect, useState, useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useSelfNotes } from '../hooks/useSelfNotes';
import { useData } from '../contexts/DataContext';
import { countedConsumptions } from '../utils/substances';
import { formatDate } from '../utils/helpers';
import {
  dueNoteIds, markNotesSeen, registerDueIds, regKey, NOTE_MAX, CONSUMPTION_EVENT,
} from '../utils/selfNotes';

// Depois de registar, a nota espera um pouco: o registo já está guardado e o
// "＋ intenção" (5 s) não fica tapado. Registar continua a ser um toque.
const AFTER_REGISTER_MS = 5500;

// Mostra as "notas para mim" quando chega a hora ou depois de registar um
// consumo (se as condições da nota se cumprirem). Só existe dentro da app
// autenticada (depois do PIN e do disfarce): o aviso no telemóvel, se houver,
// diz apenas "Lembrete"; o texto aparece aqui.
export function SelfNotePopup() {
  const { t } = useTranslation();
  const { available, reload, saveNote, deleteNote, retireNote } = useSelfNotes();
  const { consumptions, substances } = useData();
  const [shown, setShown] = useState([]); // [{ id, text, createdAt, repeat }]
  const [editing, setEditing] = useState(null); // { id, text }
  const latest = useRef({ consumptions, substances });
  latest.current = { consumptions, substances };

  const load = useCallback(async () => (available ? reload() : null), [available, reload]);

  const add = useCallback((ids, notes) => {
    const list = ids.filter(id => notes[id]).map(id => ({ id, ...notes[id] }));
    if (list.length) setShown(prev => [...prev.filter(p => !ids.includes(p.id)), ...list]);
  }, []);

  // À hora.
  const check = useCallback(async () => {
    if (!available) return;
    const ids = dueNoteIds();
    if (ids.length === 0) return;
    const notes = await load();
    if (!notes) return;
    // Hora ligada sem texto (ou escrita noutro aparelho): marca e não mostra nada.
    markNotesSeen(ids);
    add(ids, notes);
  }, [available, load, add]);

  useEffect(() => {
    check();
    const onVis = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('focus', check);
    const iv = setInterval(check, 60 * 1000);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('focus', check);
      clearInterval(iv);
    };
  }, [check]);

  // Depois de registar um consumo que conta.
  useEffect(() => {
    if (!available) return undefined;
    const timers = [];
    const onAdded = (e) => {
      const item = e?.detail;
      if (!item) return;
      timers.push(setTimeout(async () => {
        const { consumptions: all, substances: subs } = latest.current;
        if (countedConsumptions([item], subs).length === 0) return;
        const notes = await load();
        if (!notes) return;
        const ids = registerDueIds(notes, item, all);
        if (ids.length === 0) return;
        markNotesSeen(ids.map(regKey));
        add(ids, notes);
      }, AFTER_REGISTER_MS));
    };
    window.addEventListener(CONSUMPTION_EVENT, onAdded);
    return () => { window.removeEventListener(CONSUMPTION_EVENT, onAdded); timers.forEach(clearTimeout); };
  }, [available, load, add]);

  const close = (id) => setShown(prev => prev.filter(p => p.id !== id));
  const ok = async (n) => {
    close(n.id);
    if (n.repeat === 'once') await retireNote(n.id);
  };
  const gone = async (n) => { close(n.id); await deleteNote(n.id); };
  const saveEdit = async () => {
    const { id, text } = editing;
    setEditing(null);
    await saveNote(id, { text });
    if (!text.trim()) close(id);
    else setShown(prev => prev.map(p => (p.id === id ? { ...p, text: text.trim() } : p)));
  };

  if (shown.length === 0) return null;
  return (
    <div className="fixed inset-0 z-[90] bg-black/60 flex items-center justify-center p-5" role="dialog" aria-modal="true" aria-label={t('selfNotes.popupTitle')}>
      <div className="w-full max-w-sm bg-gray-800 border border-gray-600 rounded-2xl p-5 space-y-4 max-h-[90dvh] overflow-y-auto">
        <p className="text-sm font-semibold text-gray-300">📝 {t('selfNotes.popupTitle')}</p>
        {shown.map(n => (
          <div key={n.id} className="space-y-2">
            {editing?.id === n.id ? (
              <>
                <textarea value={editing.text} maxLength={NOTE_MAX} rows={3} autoFocus
                  aria-label={t('selfNotes.edit')}
                  onChange={(e) => setEditing({ id: n.id, text: e.target.value })}
                  className="w-full bg-gray-900 border border-gray-600 rounded px-2 py-1.5 text-white" />
                <div className="flex gap-2">
                  <button type="button" onClick={() => setEditing(null)} className="flex-1 py-2 rounded-xl bg-gray-700 text-gray-200 text-sm">{t('common.cancel')}</button>
                  <button type="button" onClick={saveEdit} className="flex-1 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-sm font-semibold">{t('selfNotes.save')}</button>
                </div>
              </>
            ) : (
              <>
                <p className="text-lg text-white whitespace-pre-wrap break-words">{n.text}</p>
                {n.createdAt && <p className="text-xs text-gray-400">{t('selfNotes.writtenOn', { date: formatDate(n.createdAt) })}</p>}
                <div className="flex gap-2">
                  <button type="button" onClick={() => ok(n)}
                    className="flex-1 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-sm font-semibold">{t('selfNotes.ok')}</button>
                  <button type="button" onClick={() => setEditing({ id: n.id, text: n.text })}
                    className="flex-1 py-2 rounded-xl bg-gray-700 text-gray-200 text-sm">{t('selfNotes.edit')}</button>
                  <button type="button" onClick={() => gone(n)}
                    className="flex-1 py-2 rounded-xl bg-gray-700 text-gray-200 text-sm leading-tight">{t('selfNotes.noLonger')}</button>
                </div>
                {n.repeat === 'once' && <p className="text-xs text-gray-400">{t('selfNotes.onceHint')}</p>}
              </>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
