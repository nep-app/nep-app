import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { logger } from '../utils/logger';
import i18n from '../i18n';
import { reencryptNotes, clearNotes } from '../utils/selfNotes';
import { clearCrossMountMemo } from '../hooks/useCrossMountMemo';
import { db, getMetadata, setMetadata, clearUserDataOnly, clearAllData } from '../db/localDB';
import {
  encrypt,
  decrypt,
  generateSalt,
  saltToBase64,
  base64ToSalt,
  verifyPassword,
  createPasswordVerificationData,
  clearKeyCache
} from '../utils/encryption';
import { decryptFromFirebase, decryptItems, encryptItems } from '../utils/dexieEncryption';
import {
  syncSalt,
  uploadSaltToFirebase,
  uploadPinVerificationToFirebase,
  downloadPinVerificationFromFirebase,
  checkPinAccountExistsInFirebase
} from '../utils/saltManager';
import { createControlItem, recoverSaltFromControlItem } from '../utils/syncValidation';
import { getAuth } from 'firebase/auth';
import { getFirestore, doc, getDoc } from 'firebase/firestore';
import { getFirebaseApp } from '../utils/firebase';

const AuthContext = createContext();
const SESSION_KEY = 'nep_auth_session';
// O modo "nunca bloquear" acabou na v9.12.0: guardava o PIN legível no aparelho,
// para sempre. Esta chave só se LÊ, para quem ainda vinha nesse modo entrar uma
// última vez, ver o PIN (pode já não se lembrar dele) e a seguir apagar-se.
const NEVER_PIN_KEY = 'nep_never_pin';
const RETIRED_MODE = 'never';
const FALLBACK_MODE = '60'; // o mais folgado dos que ficam
const timeoutOf = (mode) => (parseInt(mode, 10) || 60) * 60 * 1000;

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    // Demo mode: no AuthProvider in tree — return safe no-op defaults
    return {
      isAuthenticated: true,
      isInitialized: true,
      loading: false,
      userEmail: null,
      encryptionKey: null,
      lockMode: '15',
      setLockMode: () => {},
      hasAccount: async () => true,
      logout: () => {},
      createAccount: async () => {},
      login: async () => {},
      changePin: async () => {},
      getUserSalt: async () => null,
      checkRemoteAccount: async () => false,
      resetApp: async () => {},
    };
  }
  return context;
};

/**
 * AuthProvider - Gere autenticação local com PIN/Password
 *
 * Funcionalidades:
 * - Criar conta com email + PIN
 * - Login com PIN
 * - Encriptação E2E de todos os dados
 * - Salt sincronizado com Firebase (cross-device support)
 * - Auto-lock após inatividade
 * - Verificação biométrica (futuro)
 */
export const AuthProvider = ({ children }) => {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isInitialized, setIsInitialized] = useState(false);
  const [userEmail, setUserEmail] = useState(null);
  const [encryptionKey, setEncryptionKey] = useState(null); // PIN do utilizador (em memória apenas)
  const [loading, setLoading] = useState(true);

  // Inicializar Firebase (singleton - safe to call multiple times)
  const [firebaseInstances] = useState(() => {
    const app = getFirebaseApp();
    return {
      auth: getAuth(app),
      firestore: getFirestore(app)
    };
  });

  // ── Lock mode ──────────────────────────────────────────────────────────────
  // 'never'    → RETIRADO (v9.12.0). Só existe até a pessoa fechar o aviso.
  // 'on_hide'  → bloquear quando a app vai para segundo plano (tab escondida)
  // '5'/'15'/'30'/'60' → minutos de inatividade
  const [lockMode, setLockModeState] = useState(
    () => localStorage.getItem('nep_lock_mode') || '15'
  );

  const setLockMode = useCallback((requested) => {
    const mode = requested === RETIRED_MODE ? FALLBACK_MODE : requested;
    localStorage.setItem('nep_lock_mode', mode);
    localStorage.removeItem(NEVER_PIN_KEY);
    setLockModeState(mode);
    if (mode === 'on_hide') {
      sessionStorage.removeItem(SESSION_KEY);
    } else {
      setEncryptionKey(prev => {
        if (prev) {
          sessionStorage.setItem(SESSION_KEY, JSON.stringify({ pin: btoa(prev), ts: Date.now() }));
        }
        return prev;
      });
    }
  }, []);

  // Auto-lock state
  const [lastActivity, setLastActivity] = useState(Date.now());

  /**
   * Logout EXPLÍCITO — limpa sessão guardada + dados em memória.
   * Usar quando o utilizador carrega em "Terminar sessão".
   */
  const logout = useCallback(async () => {
    clearSession();
    localStorage.removeItem(NEVER_PIN_KEY);
    await clearUserDataOnly();
    logger.log('[Auth] 🗑️ Logout explícito — sessão apagada');
    clearKeyCache();
    clearCrossMountMemo();
    setEncryptionKey(null);
    setIsAuthenticated(false);
    setUserEmail(null);
  }, []);

  /**
   * Auto-lock — bloqueia o ecrã mas MANTÉM a sessão guardada.
   * Usar para bloqueio por inatividade ou ao minimizar.
   * Na próxima abertura, se dentro do timeout, auto-login funciona.
   */
  const autoLock = useCallback(async () => {
    // Modo retirado, com o aviso por fechar: não trancar quem pode não saber o PIN.
    if (localStorage.getItem('nep_lock_mode') === RETIRED_MODE) return;
    updateSessionTs(); // Atualizar timestamp antes de bloquear
    // Trancar NÃO apaga registos (v9.16.2). Apagava-os e contava com a nuvem
    // para os trazer de volta, mas a sincronização só pede o que mudou: a app
    // ficava vazia, e o que ainda não tinha subido perdia-se. O que está no
    // aparelho já está cifrado com o PIN; basta esquecer a chave.
    logger.log('[Auth] 🔒 Auto-lock — sessão mantida');
    clearKeyCache();
    clearCrossMountMemo();
    setEncryptionKey(null);
    setIsAuthenticated(false);
    setUserEmail(null);
  }, []);

  // ── Sessão persistida ────────────────────────────────────────────────────
  const saveSession = (pin) => {
    const mode = localStorage.getItem('nep_lock_mode') || '15';
    if (mode === 'on_hide') return; // "ao minimizar" nunca guarda sessão
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ pin: btoa(pin), ts: Date.now() }));
  };

  const clearSession = () => sessionStorage.removeItem(SESSION_KEY);

  const updateSessionTs = () => {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return;
    try {
      const data = JSON.parse(raw);
      sessionStorage.setItem(SESSION_KEY, JSON.stringify({ ...data, ts: Date.now() }));
    } catch (e) { /* ignorar */ }
  };

  /**
   * Verifica se a app já foi inicializada (conta criada)
   * Tenta auto-login silencioso se o lockMode permitir
   */
  const checkInitialization = useCallback(async () => {
    try {
      const email = await getMetadata('userEmail');
      const saltBase64 = await getMetadata('salt');
      const pinVerificationJSON = await getMetadata('pinVerification');

      setUserEmail(email);
      setIsInitialized(!!email);

      // ── Tentar auto-login silencioso ──────────────────────────────────
      // Migração: remover SESSION_KEY antigo do localStorage (versões anteriores)
      localStorage.removeItem(SESSION_KEY);
      const mode = localStorage.getItem('nep_lock_mode') || '15';
      const sessionRaw = sessionStorage.getItem(SESSION_KEY);

      // Escrever debug info para diagnóstico (visível nas Definições)
      localStorage.setItem('_nep_dbg', JSON.stringify({
        mode, hasSession: !!sessionRaw, hasEmail: !!email, v: '9.12.0'
      }));

      const neverPinEncoded = localStorage.getItem(NEVER_PIN_KEY);

      if (mode === RETIRED_MODE && neverPinEncoded) {
        // Modo retirado: entra, e o aviso (LockModeRetired) trata do resto.
        try {
          const pin = atob(neverPinEncoded);
          setEncryptionKey(pin);
          setIsAuthenticated(true);
          setLastActivity(Date.now());
          logger.log('[Auth] ✅ Entrada com o modo retirado (nunca bloquear)');
        } catch (e) {
          // Limpar entrada corrompida para não bloquear arranques futuros
          sessionStorage.removeItem(SESSION_KEY);
          setLockMode(FALLBACK_MODE);
          logger.warn('[Auth] ⚠️ Auto-login falhou (modo retirado):', e);
        }
      } else if (email && saltBase64 && pinVerificationJSON && mode !== 'on_hide' && sessionRaw) {
        try {
          const { pin: encodedPin, ts } = JSON.parse(sessionRaw);

          // Verificar se a sessão ainda é válida (para modos de timeout)
          const timeoutMs = timeoutOf(mode);
          if (Date.now() - ts > timeoutMs) {
            clearSession();
            return;
          }

          const pin = atob(encodedPin);
          const salt = base64ToSalt(saltBase64);
          const verification = JSON.parse(pinVerificationJSON);

          // Verificar PIN localmente (sem Firebase) — rápido e silencioso
          await decrypt(verification.data, verification.iv, pin, salt);

          // ✅ Auto-login bem-sucedido
          setEncryptionKey(pin);
          setIsAuthenticated(true);
          setLastActivity(Date.now());
          sessionStorage.setItem(SESSION_KEY, JSON.stringify({ pin: encodedPin, ts: Date.now() }));
          logger.log('[Auth] ✅ Auto-login silencioso (lockMode:', mode, ')');
        } catch (e) {
          clearSession();
          logger.warn('[Auth] ⚠️ Auto-login falhou, a pedir PIN manualmente');
        }
      }
    } catch (error) {
      logger.error('Error checking initialization:', error);
    } finally {
      setLoading(false);
    }
  }, []);

  // Verificar se já existe conta criada
  useEffect(() => {
    checkInitialization();
  }, [checkInitialization]);

  // Garantir que a sessão é sempre guardada enquanto autenticado (exceto on_hide)
  useEffect(() => {
    if (isAuthenticated && encryptionKey) {
      saveSession(encryptionKey);
    }
  }, [isAuthenticated, encryptionKey, lockMode]);

  // Auto-lock por inatividade (modos '5', '15', '30', '60')
  useEffect(() => {
    if (!isAuthenticated) return;
    if (lockMode === RETIRED_MODE || lockMode === 'on_hide') return;

    const timeoutMs = timeoutOf(lockMode);
    const checkInactivity = setInterval(() => {
      if (Date.now() - lastActivity > timeoutMs) {
        autoLock(); // mantém sessão → pode auto-login se reabrir dentro do timeout
      }
    }, 10000);

    return () => clearInterval(checkInactivity);
  }, [isAuthenticated, lastActivity, lockMode, autoLock]);

  // Auto-lock ao esconder a app (modo 'on_hide')
  useEffect(() => {
    if (!isAuthenticated || lockMode !== 'on_hide') return;

    const handleVisibility = () => {
      if (document.hidden) autoLock();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [isAuthenticated, lockMode, autoLock]);

  // Atualizar lastActivity em qualquer interação + gravar timestamp na sessão
  useEffect(() => {
    if (!isAuthenticated) return;
    const updateActivity = () => setLastActivity(Date.now());

    // Actualizar timestamp guardado periodicamente (a cada 60s)
    const tsInterval = setInterval(updateSessionTs, 60_000);

    // Guardar ao esconder a página (reload, fechar tab, etc.)
    const handleHide = () => { if (document.hidden) updateSessionTs(); };
    document.addEventListener('visibilitychange', handleHide);
    window.addEventListener('pagehide', updateSessionTs);

    window.addEventListener('mousedown', updateActivity);
    window.addEventListener('keydown', updateActivity);
    window.addEventListener('touchstart', updateActivity);

    return () => {
      clearInterval(tsInterval);
      document.removeEventListener('visibilitychange', handleHide);
      window.removeEventListener('pagehide', updateSessionTs);
      window.removeEventListener('mousedown', updateActivity);
      window.removeEventListener('keydown', updateActivity);
      window.removeEventListener('touchstart', updateActivity);
    };
  }, [isAuthenticated]);

  /**
   * Criar nova conta (primeiro uso)
   *
   * @param {string} email - Email do utilizador
   * @param {string} pin - PIN de 4-6 dígitos
   */
  const createAccount = useCallback(async (email, pin) => {
    try {
      // Validações
      if (email && !email.includes('@')) {
        throw new Error('Email inválido');
      }
      if (!pin || !/^\d{4,6}$/.test(pin)) {
        throw new Error('PIN deve ter 4 a 6 dígitos numéricos');
      }
      const WEAK_PINS = ['0000','1111','2222','3333','4444','5555','6666','7777','8888','9999','1234','4321','1230','0123'];
      if (WEAK_PINS.includes(pin)) {
        throw new Error(i18n.t('pin.tooEasy'));
      }

      logger.log('[AuthContext] 🔧 Criando conta...');

      // Obter Firebase user atual
      const firebaseUser = firebaseInstances.auth.currentUser;
      if (!firebaseUser) {
        logger.warn('[AuthContext] ⚠️ Nenhum Firebase user - usando salt local');
      }

      let salt;

      if (firebaseUser) {
        // SYNC com Firebase: buscar salt existente ou criar novo
        logger.log('[AuthContext] 🔄 Sincronizando salt com Firebase...');
        salt = await syncSalt(firebaseInstances.firestore, firebaseUser.uid);
      } else {
        // Fallback: gerar salt local (caso não tenha Firebase user)
        logger.log('[AuthContext] ⚠️ Gerando salt local (sem Firebase)');
        salt = generateSalt();
      }

      const saltBase64 = saltToBase64(salt);

      // Criar dados de verificação do PIN
      const verification = await createPasswordVerificationData(pin, salt);

      // Guardar metadados LOCALMENTE
      await setMetadata('userEmail', email || 'sem-email');
      await setMetadata('salt', saltBase64);
      await setMetadata('pinVerification', JSON.stringify(verification));
      await setMetadata('createdAt', new Date().toISOString());

      // SYNC com Firebase: guardar pinVerification na nuvem
      if (firebaseUser) {
        try {
          logger.log('[AuthContext] 📤 Guardando pinVerification no Firebase...');
          await uploadPinVerificationToFirebase(firebaseInstances.firestore, firebaseUser.uid, verification);
          logger.log('[AuthContext] ✅ pinVerification guardado no Firebase');
        } catch (error) {
          logger.error('[AuthContext] ⚠️ Erro ao guardar pinVerification no Firebase (não crítico):', error);
          // Não falhar a criação da conta se sync falhar
        }

        // Criar item de controlo para validação futura
        try {
          logger.log('[AuthContext] 🔧 Criando item de controlo para validação...');
          await createControlItem(firebaseInstances.firestore, firebaseUser.uid, pin, salt);
          logger.log('[AuthContext] ✅ Item de controlo criado');
        } catch (error) {
          logger.error('[AuthContext] ⚠️ Erro ao criar item de controlo (não crítico):', error);
        }
      }

      // Guardar data de criação de conta (nova conta — não editável)
      await setMetadata('firstUseDate', new Date().toISOString());
      await setMetadata('firstUseDateLocked', true);

      // Atualizar estado
      setUserEmail(email || 'sem-email');
      setEncryptionKey(pin);
      setIsInitialized(true);
      setIsAuthenticated(true);
      setLastActivity(Date.now());
      saveSession(pin);

      logger.log('[AuthContext] ✅ Conta criada com sucesso');
      return { success: true };
    } catch (error) {
      logger.error('[AuthContext] ❌ Erro ao criar conta:', error);
      return { success: false, error: error.message };
    }
  }, [firebaseInstances]);

  /**
   * Login com PIN
   *
   * @param {string} pin - PIN do utilizador
   */
  const login = useCallback(async (pin) => {
    try {
      logger.log('[AuthContext] 🔓 Fazendo login...');

      // Bloquear após demasiadas tentativas falhadas
      const _failData = JSON.parse(localStorage.getItem('nep_login_fails') || '{"count":0}');
      if (_failData.lockedUntil && Date.now() < _failData.lockedUntil) {
        const secsLeft = Math.ceil((_failData.lockedUntil - Date.now()) / 1000);
        const msg = secsLeft < 60 ? `Demasiadas tentativas. Aguarda ${secsLeft}s.` : `Demasiadas tentativas. Aguarda ${Math.ceil(secsLeft / 60)} min.`;
        throw new Error(msg);
      }

      // Obter Firebase user atual
      const firebaseUser = firebaseInstances.auth.currentUser;

      // RECUPERAÇÃO DE SALT COM FALLBACKS MÚLTIPLOS
      let saltBase64 = await getMetadata('salt');
      let salt;
      let saltFromFirebase = null;

      // 🔥 SEMPRE buscar salt do Firebase PRIMEIRO (fonte da verdade)
      if (firebaseUser) {
        logger.log('[AuthContext] 🔄 Buscando salt do Firebase (fonte da verdade)...');

        try {
          saltFromFirebase = await syncSalt(firebaseInstances.firestore, firebaseUser.uid);
          logger.log('[AuthContext] ✅ Salt do Firebase obtido');
        } catch (error) {
          logger.warn('[AuthContext] ⚠️ Não foi possível buscar salt do Firebase:', error);
        }
      }

      // Se temos salt do Firebase E salt local, comparar
      if (saltFromFirebase && saltBase64) {
        const saltLocal = base64ToSalt(saltBase64);

        // Comparar byte a byte
        let isDifferent = saltLocal.length !== saltFromFirebase.length;
        if (!isDifferent) {
          for (let i = 0; i < saltLocal.length; i++) {
            if (saltLocal[i] !== saltFromFirebase[i]) {
              isDifferent = true;
              break;
            }
          }
        }

        if (isDifferent) {
          logger.warn('[AuthContext] ⚠️ SALT LOCAL DIFERENTE DO FIREBASE!');
          logger.warn('[AuthContext] 🔄 Substituindo salt local pelo salt do Firebase (correto)...');

          salt = saltFromFirebase;
          saltBase64 = saltToBase64(salt);
          await setMetadata('salt', saltBase64);

          logger.log('[AuthContext] ✅ Salt local SUBSTITUÍDO pelo salt do Firebase');

          // 🔥 CRÍTICO: Se salt mudou, precisamos RE-BAIXAR pinVerification do Firebase!
          // (porque o pinVerification local foi criado com o salt antigo)
          logger.warn('[AuthContext] 🔄 Salt mudou - apagando pinVerification local (será re-baixado do Firebase)...');
          await setMetadata('pinVerification', null);
        } else {
          logger.log('[AuthContext] ✅ Salt local coincide com Firebase');
          salt = saltLocal;
        }
      } else if (saltFromFirebase) {
        // Só temos Firebase salt
        logger.log('[AuthContext] 📥 Usando salt do Firebase (local não existe)');
        salt = saltFromFirebase;
        saltBase64 = saltToBase64(salt);
        await setMetadata('salt', saltBase64);
      } else if (saltBase64) {
        // ✅ FALLBACK: Salt local existe mas Firebase não respondeu
        salt = base64ToSalt(saltBase64);
        logger.log('[AuthContext] 📦 Usando salt local (Firebase indisponível)');
      } else if (firebaseUser) {
        // ⚠️ Salt local NÃO existe → tentar recuperar do Firebase
        logger.log('[AuthContext] ⚠️ Salt local não encontrado - tentando recuperar do Firebase...');

        // ✅ FALLBACK 2: Buscar do Firebase settings/encryption
        try {
          salt = await syncSalt(firebaseInstances.firestore, firebaseUser.uid);
          logger.log('[AuthContext] ✅ Salt recuperado do Firebase (settings/encryption)');
        } catch (error) {
          logger.error('[AuthContext] ❌ Falha ao buscar salt de settings/encryption:', error);

          // ✅ FALLBACK 3: Buscar do item de controlo
          logger.log('[AuthContext] 🔄 Tentando recuperar salt do item de controlo...');
          const recoveredSalt = await recoverSaltFromControlItem(
            firebaseInstances.firestore,
            firebaseUser.uid
          );

          if (recoveredSalt) {
            salt = recoveredSalt;
            logger.log('[AuthContext] ✅ Salt recuperado do item de controlo!');

            // Guardar nos outros locais para sincronização
            try {
              await uploadSaltToFirebase(firebaseInstances.firestore, firebaseUser.uid, salt);
              logger.log('[AuthContext] ✅ Salt re-sincronizado para settings/encryption');
            } catch (uploadError) {
              logger.warn('[AuthContext] ⚠️ Não foi possível re-sincronizar salt:', uploadError);
            }
          } else {
            throw new Error(
              'SALT IRRECUPERÁVEL!\n\n' +
              'Salt não encontrado em:\n' +
              '- LocalStorage\n' +
              '- Firebase settings/encryption\n' +
              '- Firebase _system/validation\n\n' +
              'Sem o salt original, é impossível desencriptar os dados.\n' +
              'Pode ser necessário criar uma nova conta.'
            );
          }
        }

        saltBase64 = saltToBase64(salt);

        // Guardar localmente para próximas vezes
        await setMetadata('salt', saltBase64);
        logger.log('[AuthContext] ✅ Salt guardado localmente');
      } else {
        throw new Error('Salt não encontrado e nenhum Firebase user disponível');
      }

      // Obter dados de verificação do PIN
      let verificationJSON = await getMetadata('pinVerification');
      let verification;

      if (!verificationJSON && firebaseUser) {
        // Não tem local → buscar do Firebase
        logger.log('[AuthContext] 📥 PIN verification não encontrado localmente, buscando do Firebase...');
        verification = await downloadPinVerificationFromFirebase(firebaseInstances.firestore, firebaseUser.uid);

        if (!verification) {
          throw new Error('Conta PIN não encontrada. Cria uma conta primeiro.');
        }

        // Guardar localmente para próximas vezes
        await setMetadata('pinVerification', JSON.stringify(verification));
        logger.log('[AuthContext] ✅ PIN verification sincronizado do Firebase');
      } else if (verificationJSON) {
        verification = JSON.parse(verificationJSON);
      } else {
        throw new Error('Dados de verificação do PIN não encontrados');
      }

      // Verificar PIN - TENTAR DIRETO COM DECRYPT PARA CAPTURAR ERRO
      let isValid = false;
      let needsPinVerificationRecovery = false;
      let verifyError = null;

      // 🔧 TENTAR DESENCRIPTAR DIRETAMENTE (em vez de verifyPassword que engole o erro)
      try {
        await decrypt(verification.data, verification.iv, pin, salt);
        isValid = true;
      } catch (error) {
        verifyError = error;
        logger.warn('[AuthContext] ⚠️ Erro ao verificar PIN:', error.name);
      }

      // 🚨 RECUPERAÇÃO AUTOMÁTICA: Se PIN falhar, tentar validar com item de controlo
      if (!isValid && verifyError && firebaseUser) {
        logger.log('[AuthContext] 🔧 Tentando recuperação automática...');

        try {
          // Buscar item de controlo do Firebase
          const controlDoc = await getDoc(doc(firebaseInstances.firestore, `users/${firebaseUser.uid}/_system/validation`));

          if (controlDoc.exists()) {
            const controlData = controlDoc.data();

            // 🔑 SALT RECOVERY: Item de controlo guarda o salt ORIGINAL (não encriptado!)
            if (controlData.salt) {
              const correctSalt = new Uint8Array(controlData.salt);
              logger.log('[AuthContext] 🔍 Salt original encontrado no item de controlo!');
              logger.log('[AuthContext] 🧪 Testando PIN com salt do item de controlo...');

              try {
                await decryptFromFirebase(controlData.data, controlData.iv, pin, correctSalt);

                // ✅ PIN está CORRETO com o salt do item de controlo!
                logger.log('[AuthContext] ✅ PIN VALIDADO com salt do item de controlo!');
                logger.log('[AuthContext] 🔧 Atualizando salt local e Firebase...');

                // Atualizar salt para o correto
                salt = correctSalt;
                saltBase64 = saltToBase64(salt);
                await setMetadata('salt', saltBase64);

                // 🔥 CRÍTICO: Atualizar salt no Firebase também!
                try {
                  await uploadSaltToFirebase(firebaseInstances.firestore, firebaseUser.uid, salt);
                  logger.log('[AuthContext] ✅ Salt correto sincronizado para Firebase');
                } catch (uploadError) {
                  logger.warn('[AuthContext] ⚠️ Não foi possível atualizar salt no Firebase:', uploadError);
                }

                isValid = true;
                needsPinVerificationRecovery = true;
              } catch (decryptError) {
                logger.error('[AuthContext] ❌ PIN incorreto mesmo com salt do item de controlo');
              }
            } else {
              logger.warn('[AuthContext] ⚠️ Item de controlo não tem salt guardado');
            }
          } else {
            logger.warn('[AuthContext] ⚠️ Item de controlo não encontrado no Firebase');
          }
        } catch (recoveryError) {
          logger.error('[AuthContext] ❌ Recuperação automática falhou:', recoveryError.name);
          // PIN realmente está incorreto
        }
      }

      if (!isValid) {
        const _fd = JSON.parse(localStorage.getItem('nep_login_fails') || '{"count":0}');
        const _newCount = (_fd.count || 0) + 1;
        // 5 falhas→30s, 6→2min, 7→10min, 8+→1h
        const _lockMs = [0, 0, 0, 0, 30000, 120000, 600000, 3600000][Math.min(_newCount - 1, 7)];
        localStorage.setItem('nep_login_fails', JSON.stringify({
          count: _newCount,
          lockedUntil: _lockMs > 0 ? Date.now() + _lockMs : null
        }));
        throw new Error('PIN incorreto');
      }

      // 🔧 Se pinVerification estava corrompido mas PIN é válido, recriá-lo
      if (needsPinVerificationRecovery) {
        try {
          logger.log('[AuthContext] 🔧 Recriando pinVerification com salt correto...');
          const newVerification = await createPasswordVerificationData(pin, salt);

          // Guardar localmente
          await setMetadata('pinVerification', JSON.stringify(newVerification));

          // Guardar no Firebase
          if (firebaseUser) {
            await uploadPinVerificationToFirebase(firebaseInstances.firestore, firebaseUser.uid, newVerification);
          }

          logger.log('[AuthContext] ✅ pinVerification recuperado com sucesso!');
        } catch (recreateError) {
          logger.error('[AuthContext] ⚠️ Erro ao recriar pinVerification (não crítico):', recreateError);
          // Não falhar o login por causa disto
        }
      }

      // Login bem-sucedido — limpar contador de tentativas falhadas
      localStorage.removeItem('nep_login_fails');
      // Guardar data de primeiro uso (só na primeira vez)
      if (!(await getMetadata('firstUseDate'))) {
        await setMetadata('firstUseDate', new Date().toISOString());
      }
      setEncryptionKey(pin);
      setIsAuthenticated(true);
      setLastActivity(Date.now());
      saveSession(pin);
      // Vinha do modo retirado mas acabou de escrever o PIN: sabe-o, muda-se já.
      if (localStorage.getItem('nep_lock_mode') === RETIRED_MODE) setLockMode(FALLBACK_MODE);

      // MIGRAÇÃO/SYNC: Garantir que pinVerification está no Firebase
      // (importante para contas antigas criadas antes do sync existir)
      if (firebaseUser && verificationJSON) {
        try {
          logger.log('[AuthContext] 🔄 Verificando sync de pinVerification com Firebase...');
          await uploadPinVerificationToFirebase(firebaseInstances.firestore, firebaseUser.uid, verification);
          logger.log('[AuthContext] ✅ pinVerification sincronizado com Firebase');
        } catch (error) {
          logger.error('[AuthContext] ⚠️ Erro ao sincronizar pinVerification (não crítico):', error);
          // Não falhar o login se sync falhar
        }

        // Criar/atualizar item de controlo para validação futura
        try {
          logger.log('[AuthContext] 🔧 Criando/atualizando item de controlo...');
          await createControlItem(firebaseInstances.firestore, firebaseUser.uid, pin, salt);
          logger.log('[AuthContext] ✅ Item de controlo criado/atualizado');
        } catch (error) {
          logger.error('[AuthContext] ⚠️ Erro ao criar item de controlo (não crítico):', error);
        }
      }

      logger.log('[AuthContext] ✅ Login bem-sucedido');
      return { success: true };
    } catch (error) {
      logger.error('[AuthContext] ❌ Erro no login:', error);
      return { success: false, error: error.message };
    }
  }, [firebaseInstances]);

  /**
   * Alterar PIN
   *
   * @param {string} currentPin - PIN atual
   * @param {string} newPin - Novo PIN
   */
  const changePin = useCallback(async (currentPin, newPin) => {
    try {
      // Verificar PIN atual — guardar e restaurar o contador de falhas para que
      // tentativas erradas no ecrã de alterar PIN não bloqueiem o login normal
      const savedFails = localStorage.getItem('nep_login_fails');
      const loginResult = await login(currentPin);
      if (!loginResult.success) {
        if (savedFails !== null) localStorage.setItem('nep_login_fails', savedFails);
        else localStorage.removeItem('nep_login_fails');
        throw new Error(loginResult.error || 'PIN atual incorreto');
      }

      // Validar novo PIN
      if (!newPin || newPin.length < 4) {
        throw new Error('Novo PIN deve ter pelo menos 4 dígitos');
      }

      // Obter salt
      const saltBase64 = await getMetadata('salt');
      const salt = base64ToSalt(saltBase64);

      // Todas as coleções com dados encriptados em repouso. Inclui copingStrategies e
      // healthLogs (sintomas) — senão ficariam indecifráveis após a mudança de PIN.
      // Faltavam as pesagens e os impulsos surfados (ficavam cifrados com o PIN
      // antigo e deixavam de se conseguir ler); entram agora, com as substâncias.
      const collections = ['consumptions', 'dailyLogs', 'reflections', 'wellbeingLogs', 'cycles', 'goals', 'copingStrategies', 'thoughts', 'healthLogs', 'weighings', 'urgeEvents', 'substances'];

      // 1) Re-encriptar TUDO em memória primeiro. A criptografia tem yields assíncronos
      //    (setTimeout) que fechariam uma transação Dexie — por isso fica FORA da transação.
      logger.log('[AuthContext] 🔐 Re-encriptando dados com novo PIN...');
      const reencryptedByCollection = {};
      for (const collectionName of collections) {
        const encryptedItems = await db[collectionName].toArray();
        if (encryptedItems.length === 0) continue;
        const decryptedItems = await decryptItems(collectionName, encryptedItems, currentPin, salt);
        reencryptedByCollection[collectionName] = await encryptItems(collectionName, decryptedItems, newPin, salt);
      }

      // 2) Novos dados de verificação (também criptografia → fora da transação)
      const verification = await createPasswordVerificationData(newPin, salt);

      // 3) Escrever TUDO atomicamente: dados re-encriptados + pinVerification por ÚLTIMO.
      //    Só operações Dexie aqui dentro (sem cripto) para a transação não fechar antes do tempo.
      //    Se algo falhar, há rollback e o utilizador permanece no PIN antigo — nunca trancado.
      await db.transaction('rw', [
        db.consumptions, db.dailyLogs, db.reflections, db.wellbeingLogs,
        db.cycles, db.goals, db.copingStrategies, db.thoughts, db.healthLogs,
        db.weighings, db.urgeEvents, db.substances, db.metadata
      ], async () => {
        for (const [collectionName, items] of Object.entries(reencryptedByCollection)) {
          await db[collectionName].bulkPut(items);
        }
        await db.metadata.put({ key: 'pinVerification', value: JSON.stringify(verification) });
      });

      logger.log('[AuthContext] ✅ PIN alterado e dados re-encriptados atomicamente');

      // "Notas para mim" (localStorage, cifradas com o PIN) — senão ficavam ilegíveis.
      try { await reencryptNotes(currentPin, newPin, salt); } catch (e) { logger.error('[AuthContext] notas:', e); }

      // 4) Só agora atualizar a chave em memória (com o novo PIN)
      setEncryptionKey(newPin);

      return { success: true };
    } catch (error) {
      logger.error('Error changing PIN:', error);
      return { success: false, error: error.message };
    }
  }, [login]);

  /**
   * Obter salt do utilizador (necessário para encriptação/desencriptação)
   */
  const getUserSalt = useCallback(async () => {
    const saltBase64 = await getMetadata('salt');
    if (!saltBase64) {
      throw new Error('Salt não encontrado - utilizador não inicializado');
    }
    return base64ToSalt(saltBase64);
  }, []);

  /**
   * Resetar app (apagar tudo - CUIDADO!)
   */
  const resetApp = useCallback(async () => {
    await clearAllData();
    clearNotes();
    clearKeyCache();
    clearCrossMountMemo();
    setUserEmail(null);
    setEncryptionKey(null);
    setIsInitialized(false);
    setIsAuthenticated(false);
  }, []);

  /**
   * Verifica se já existe conta (helper para AuthScreen)
   * Verificar não só email, mas também salt e pinVerification
   */
  const hasAccount = useCallback(async () => {
    try {
      const email = await getMetadata('userEmail');
      const salt = await getMetadata('salt');
      const pinVerification = await getMetadata('pinVerification');

      // Conta só existe se tiver TODOS os dados necessários
      const accountExists = !!email && !!salt && !!pinVerification;


      return accountExists;
    } catch (error) {
      logger.error('[hasAccount] Error:', error);
      return false;
    }
  }, []);

  /**
   * Verifica se existe conta PIN no Firebase
   * (auto-detecção para reconhecimento de perfil)
   */
  const checkRemoteAccount = useCallback(async () => {
    try {
      const firebaseUser = firebaseInstances.auth.currentUser;
      if (!firebaseUser) {
        return false;
      }

      return await checkPinAccountExistsInFirebase(firebaseInstances.firestore, firebaseUser.uid);
    } catch (error) {
      logger.error('[checkRemoteAccount] Error:', error);
      return false;
    }
  }, [firebaseInstances]);

  const value = {
    // Estado
    isAuthenticated,
    isInitialized,
    loading,
    userEmail,
    encryptionKey, // PIN do utilizador (só disponível quando autenticado)
    lockMode,      // modo de bloqueio automático

    // Métodos
    createAccount,
    login,
    logout,
    changePin,
    getUserSalt,
    setLockMode,
    hasAccount,
    checkRemoteAccount, // Verificar conta no Firebase (auto-detecção)
    resetApp
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
