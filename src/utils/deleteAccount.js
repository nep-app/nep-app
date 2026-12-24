// Apagar a conta e os dados. Os Termos de Uso prometem que a pessoa pode apagar
// os seus dados quando quiser; isto é o botão que faltava.
//
// ORDEM (importa): 1) confirmar a password — se estiver errada, nada foi tocado;
// 2) apagar tudo o que é dela na nuvem; 3) apagar a conta; 4) só então limpar o
// aparelho. Se falhar a meio de 2), a conta continua a existir e dá para repetir.
//
// O que NÃO se consegue apagar, e o ecrã diz: os resumos semanais de investigação
// já enviados (não estão ligados à conta — é o que os torna pseudónimos, e as
// regras do Firestore negam a eliminação) e o que estiver noutros aparelhos.
import { EmailAuthProvider, reauthenticateWithCredential, deleteUser } from 'firebase/auth';
import { collection, getDocs, writeBatch, doc, deleteDoc } from 'firebase/firestore';
import { clearAllData } from '../db/localDB';
import { clearNotes } from './selfNotes';
import { clearKeyCache } from './encryption';

// Tudo o que pode existir em users/{uid}/…: as coleções sincronizadas (ver
// COLLECTIONS em services/syncService.js), as que já o foram em versões antigas,
// e os documentos de sistema (salt, validação, caminho antigo dos lembretes).
const USER_COLLECTIONS = [
  'consumptions', 'dailyLogs', 'reflections', 'wellbeingLogs', 'cycles', 'goals',
  'thoughts', 'weighings', 'urgeEvents', 'substances',
  'copingStrategies', 'healthLogs',
  'push', '_system', 'settings', // o salt (settings) por último: sem ele nada se lê
];

const classify = (error) => {
  const code = (error && error.code) || '';
  if (/wrong-password|invalid-credential|invalid-login|missing-password/.test(code)) return 'password';
  if (/network|unavailable|offline/.test(code) || (typeof navigator !== 'undefined' && navigator.onLine === false)) return 'network';
  return 'partial';
};

/**
 * @returns {Promise<{ok: true} | {ok: false, reason: 'password'|'network'|'partial'}>}
 */
export async function deleteAccountAndData({ auth, db, password }) {
  const user = auth && auth.currentUser;
  if (!user || !user.email || !db) return { ok: false, reason: 'partial' };

  try {
    await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password));
  } catch (error) {
    return { ok: false, reason: classify(error) === 'network' ? 'network' : 'password' };
  }

  try {
    for (const name of USER_COLLECTIONS) {
      const snap = await getDocs(collection(db, 'users', user.uid, name));
      const refs = snap.docs.map(d => d.ref);
      for (let i = 0; i < refs.length; i += 400) {
        const batch = writeBatch(db);
        refs.slice(i, i + 400).forEach(ref => batch.delete(ref));
        await batch.commit();
      }
    }
    await deleteDoc(doc(db, 'pushPrefs', user.uid));
    await deleteUser(user);
  } catch (error) {
    return { ok: false, reason: classify(error) };
  }

  // A partir daqui a conta já não existe: limpar o aparelho é "o melhor possível".
  try { await clearAllData(); } catch { /* segue */ }
  try { clearNotes(); } catch { /* segue */ }
  try { clearKeyCache(); } catch { /* segue */ }
  try {
    // Só as chaves da NEP: o endereço é partilhado com outras páginas do mesmo sítio.
    Object.keys(localStorage)
      .filter(k => /^_?nep[_-]/i.test(k) || ['app_version', 'bagWeighAlarmHour', 'dailyLogsMigrationV2'].includes(k))
      .forEach(k => localStorage.removeItem(k));
  } catch { /* segue */ }
  return { ok: true };
}
