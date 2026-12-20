import React, { useEffect, useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../contexts/AuthContext';
import { readNotes, dueNoteIds, markNotesSeen } from '../utils/selfNotes';

// Mostra as "notas para mim" cuja hora já chegou hoje. Só existe dentro da app
// autenticada (depois do PIN e do disfarce) — o aviso no telemóvel diz apenas
// "Lembrete"; o texto aparece aqui.
export function SelfNotePopup() {
  const { t } = useTranslation();
  const { encryptionKey, getUserSalt } = useAuth();
  const [shown, setShown] = useState([]); // [{ id, text }]

  const check = useCallback(async () => {
    if (!encryptionKey) return;
    const ids = dueNoteIds();
    if (ids.length === 0) return;
    let salt;
    try { salt = await getUserSalt(); } catch { return; }
    const notes = await readNotes(encryptionKey, salt);
    const list = ids.filter(id => notes[id]).map(id => ({ id, text: notes[id] }));
    // Lembrete ligado sem texto (ou escrito noutro aparelho): marca e não mostra nada.
    markNotesSeen(ids);
    if (list.length) setShown(prev => [...prev.filter(p => !ids.includes(p.id)), ...list]);
  }, [encryptionKey, getUserSalt]);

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

  if (shown.length === 0) return null;
  return (
    <div className="fixed inset-0 z-[90] bg-black/60 flex items-center justify-center p-5" role="dialog" aria-modal="true" aria-label={t('selfNotes.popupTitle')}>
      <div className="w-full max-w-sm bg-gray-800 border border-gray-600 rounded-2xl p-5 space-y-3">
        <p className="text-sm font-semibold text-gray-300">📝 {t('selfNotes.popupTitle')}</p>
        {shown.map(n => (
          <p key={n.id} className="text-lg text-white whitespace-pre-wrap break-words">{n.text}</p>
        ))}
        <button type="button" onClick={() => setShown([])}
          className="w-full py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-semibold">
          {t('selfNotes.ok')}
        </button>
      </div>
    </div>
  );
}
