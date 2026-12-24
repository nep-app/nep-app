import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../contexts/AuthContext';

// O modo "nunca bloquear" acabou (v9.12.0). Quem vinha nele pode já não se
// lembrar do PIN, e sem PIN os registos não se recuperam: por isso o aviso
// deixa vê-lo. Só ao fechar é que o PIN guardado se apaga. Não tapa a app.
export function LockModeRetired() {
    const { t } = useTranslation();
    const { lockMode, setLockMode, encryptionKey } = useAuth();
    const [show, setShow] = useState(false);
    if (lockMode !== 'never' || !encryptionKey) return null;
    return (
        <div role="status" className="max-w-2xl mx-auto mb-3 bg-purple-900/25 border border-purple-600/40 rounded-xl p-4">
            <p className="font-semibold text-white">🔒 {t('lockRetired.title')}</p>
            <p className="text-sm text-gray-300 mt-1">{t('lockRetired.body')}</p>
            {show && <p className="mt-3 text-center text-2xl font-bold tracking-widest text-white">{encryptionKey}</p>}
            <div className="flex gap-2 mt-3">
                <button onClick={() => setShow(v => !v)} className="flex-1 py-2 rounded-lg text-sm bg-gray-700 text-gray-200">
                    {show ? t('lockRetired.hide') : t('lockRetired.show')}
                </button>
                <button onClick={() => setLockMode('60')} className="flex-1 py-2 rounded-lg text-sm font-semibold bg-purple-600 text-white">
                    {t('lockRetired.ok')}
                </button>
            </div>
        </div>
    );
}
