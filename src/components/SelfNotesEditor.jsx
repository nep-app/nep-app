import React, { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useSelfNotes } from '../hooks/useSelfNotes';
import { NOTE_IDS, NOTE_MAX, REGISTER_WINDOW_MIN, NIGHT_ENDS_H, noteReminder } from '../utils/selfNotes';
import { formatDate } from '../utils/helpers';

const hhmm = (r) => `${String(r.hour).padStart(2, '0')}:${String(r.minute).padStart(2, '0')}`;

// As "notas para mim": escrever, escolher quando aparecem, apagar. É o mesmo
// nas Config e no botão "As minhas notas" do Início.
export function SelfNotesEditor() {
  const { t } = useTranslation();
  const { available, notes, reminders, saveNote, setReminder, deleteNote } = useSelfNotes();
  const [drafts, setDrafts] = useState({});
  // O rascunho segue o que está guardado, a não ser que se esteja a escrever.
  useEffect(() => {
    setDrafts(prev => {
      const next = {};
      for (const id of NOTE_IDS) next[id] = prev[id]?.editing ? prev[id] : { text: notes[id]?.text || '', editing: false };
      return next;
    });
  }, [notes]);

  if (!available) return <p className="text-xs text-gray-400">{t('selfNotes.needPin')}</p>;

  return (
    <div className="space-y-3">
      <p className="text-xs text-gray-400">{t('selfNotes.desc')}</p>
      {NOTE_IDS.map((id, i) => {
        const n = notes[id];
        const r = noteReminder(id, reminders);
        const draft = drafts[id]?.text ?? '';
        const has = !!n?.text;
        const reg = n?.onRegister || null;
        const setReg = (patch) => saveNote(id, { onRegister: { ...(reg || { after: '', nth: 0, gapMin: 0 }), ...patch } });
        const dis = !has;
        return (
          <div key={id} className="bg-gray-900/40 border border-gray-700 rounded-lg p-3 space-y-2">
            <textarea value={draft} maxLength={NOTE_MAX} rows={2}
              aria-label={t('selfNotes.noteN', { n: i + 1 })}
              placeholder={t('selfNotes.placeholder')}
              onChange={(e) => { const v = e.target.value; setDrafts(p => ({ ...p, [id]: { text: v, editing: true } })); }}
              onBlur={async () => {
                setDrafts(p => ({ ...p, [id]: { text: draft, editing: false } }));
                if (draft.trim() !== (n?.text || '')) await saveNote(id, { text: draft });
              }}
              className="w-full bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-sm text-white placeholder-gray-500" />
            {has && n.createdAt && (
              <p className="text-xs text-gray-400">
                {t('selfNotes.writtenOn', { date: formatDate(n.createdAt) })}
                {n.updatedAt && <> · {t('selfNotes.changedOn', { date: formatDate(n.updatedAt) })}</>}
              </p>
            )}

            <fieldset disabled={dis} className={'space-y-2 ' + (dis ? 'opacity-40' : '')}>
              <legend className="text-xs font-semibold text-gray-300">{t('selfNotes.whenTitle')}</legend>

              {/* A uma hora */}
              <div className="space-y-1">
                <label className="flex items-center gap-2 text-sm text-gray-200">
                  <input type="checkbox" className="w-4 h-4 accent-purple-600" checked={has && !!r.enabled}
                    onChange={(e) => setReminder(id, { enabled: e.target.checked })} />
                  <span className="flex-1">{t('selfNotes.atTime')}</span>
                  <input type="time" value={hhmm(r)} aria-label={t('selfNotes.atTime')}
                    onChange={(e) => { const [h, m] = e.target.value.split(':').map(Number); setReminder(id, { hour: h || 0, minute: m || 0 }); }}
                    className="bg-gray-800 border border-gray-600 rounded px-2 py-1 text-sm text-white" />
                </label>
                {has && r.enabled && (
                  <div className="ml-6 space-y-1 text-xs text-gray-300">
                    <label className="flex items-start gap-2">
                      <input type="radio" name={`${id}-push`} checked={!r.push} onChange={() => setReminder(id, { push: false })} className="mt-0.5" />
                      <span>{t('selfNotes.onlyOpen')}</span>
                    </label>
                    <label className="flex items-start gap-2">
                      <input type="radio" name={`${id}-push`} checked={!!r.push} onChange={() => setReminder(id, { push: true })} className="mt-0.5" />
                      <span>{t('selfNotes.alsoClosed')}</span>
                    </label>
                    {r.push && <p className="text-gray-400">{t('selfNotes.alsoClosedHint')}</p>}
                  </div>
                )}
              </div>

              {/* Depois de registar */}
              <div className="space-y-1">
                <label className="flex items-center gap-2 text-sm text-gray-200">
                  <input type="checkbox" className="w-4 h-4 accent-purple-600" checked={has && !!reg}
                    onChange={(e) => saveNote(id, { onRegister: e.target.checked ? { after: '', nth: 0, gapMin: 0 } : null })} />
                  <span>{t('selfNotes.onRegister')}</span>
                </label>
                {has && reg && (
                  <div className="ml-6 space-y-1.5 text-xs text-gray-300">
                    <p className="text-gray-400">{t('selfNotes.conditionsIntro')}</p>
                    <label className="flex items-center gap-2">
                      <span className="flex-1">{t('selfNotes.condAfter', { end: NIGHT_ENDS_H })}</span>
                      <input type="time" value={reg.after || ''} onChange={(e) => setReg({ after: e.target.value || '' })}
                        className="bg-gray-800 border border-gray-600 rounded px-2 py-1 text-white" />
                    </label>
                    <label className="flex items-center gap-2">
                      <span className="flex-1">{t('selfNotes.condNth')}</span>
                      <input type="number" min="0" max="99" inputMode="numeric" value={reg.nth || ''} placeholder="—"
                        onChange={(e) => setReg({ nth: Number(e.target.value) || 0 })}
                        className="w-16 bg-gray-800 border border-gray-600 rounded px-2 py-1 text-white" />
                    </label>
                    <label className="flex items-center gap-2">
                      <span className="flex-1">{t('selfNotes.condGap')}</span>
                      <input type="number" min="0" max="1440" inputMode="numeric" value={reg.gapMin || ''} placeholder="—"
                        onChange={(e) => setReg({ gapMin: Number(e.target.value) || 0 })}
                        className="w-16 bg-gray-800 border border-gray-600 rounded px-2 py-1 text-white" />
                    </label>
                    <p className="text-gray-400">{t('selfNotes.registerWindow', { min: REGISTER_WINDOW_MIN })}</p>
                  </div>
                )}
              </div>

              {/* Repetir */}
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-300">
                <span className="text-gray-400">{t('selfNotes.repeatLabel')}</span>
                <label className="flex items-center gap-1">
                  <input type="radio" name={`${id}-rep`} checked={(n?.repeat || 'daily') === 'daily'} onChange={() => saveNote(id, { repeat: 'daily' })} />
                  {t('selfNotes.repeatDaily')}
                </label>
                <label className="flex items-center gap-1">
                  <input type="radio" name={`${id}-rep`} checked={n?.repeat === 'once'} onChange={() => saveNote(id, { repeat: 'once' })} />
                  {t('selfNotes.repeatOnce')}
                </label>
              </div>
            </fieldset>

            {has && !r.enabled && !reg && <p className="text-xs text-gray-400">{t('selfNotes.onlyHere')}</p>}
            {has && (
              <button type="button" onClick={() => deleteNote(id)} className="text-xs text-gray-400 underline hover:text-gray-200">
                {t('selfNotes.delete')}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
