import React from 'react';
import { useTranslation } from 'react-i18next';
import * as Icons from '../Icons';
import { useModalKeyboard } from '../../hooks/useModalKeyboard';
import { SelfNotesEditor } from '../SelfNotesEditor';

// "As minhas notas": ler e mudar as notas para mim sem ir às Config.
export const SelfNotesModal = ({ isOpen, onClose }) => {
  const { t } = useTranslation();
  useModalKeyboard(isOpen, onClose, null);
  if (!isOpen) return null;
  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-[60]" onClick={onClose}>
      <div className="bg-gray-800 rounded-2xl p-6 max-w-md w-full max-h-[90dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex justify-between items-center mb-3">
          <h3 className="text-xl font-bold text-white">📝 {t('selfNotes.myNotes')}</h3>
          <button onClick={onClose} aria-label={t('common.cancel')} className="text-gray-400 hover:text-gray-300">
            <Icons.X />
          </button>
        </div>
        <SelfNotesEditor />
      </div>
    </div>
  );
};
