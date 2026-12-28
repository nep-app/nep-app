import React, { createContext, useContext, useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { getAuth, onAuthStateChanged } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import { getFirebaseApp } from '../utils/firebase';
import { useLocalData } from './LocalDataContext';
import { useAuth } from './AuthContext';
import { syncService } from '../services/syncService';
import { getDataMode, syncResearchData } from '../services/researchService';
import { getMetadata, setMetadata, clearDerivedStats } from '../db/localDB';
import { migrateUrgeEventsToDexie } from '../utils/urgeLog';
import { countedConsumptions } from '../utils/substances';
import { CONSUMPTION_EVENT } from '../utils/selfNotes';

export const DataContext = createContext();

export const useData = () => {
  const context = useContext(DataContext);
  if (!context) {
    throw new Error('useData must be used within DataProvider');
  }
  return context;
};

/**
 * DataProvider V2 - Usa LocalData (Dexie) + Firebase Sync
 *
 * Estratégia:
 * - Dados vêm do LocalDataContext (rápido, encriptado, offline)
 * - SyncService sincroniza com Firebase em background
 * - Mantém mesma interface que DataProvider antigo (compatibilidade)
 */
export const DataProvider = ({ children }) => {
  // Firebase init (instância única partilhada — ver utils/firebase.js)
  const { app, auth, db } = useMemo(() => {
    const firebaseApp = getFirebaseApp();
    return {
      app: firebaseApp,
      auth: getAuth(firebaseApp),
      db: getFirestore(firebaseApp)
    };
  }, []);

  // Firebase user state
  const [user, setUser] = useState(null);
  const [firebaseLoading, setFirebaseLoading] = useState(true);

  // Auth context (para PIN)
  const { encryptionKey: pin, getUserSalt } = useAuth();

  // LocalData context (dados locais encriptados)
  const {
    loading: localLoading,
    consumptions: allConsumptions,
    dailyLogs,
    reflections,
    wellbeingLogs,
    cycles,
    goals,
    thoughts,
    healthLogs,
    weighings,
    urgeEvents,
    substances,
    addItem,
    updateItem,
    deleteItem,
    loadAllCollections,
    loadFullData,
    getPendingSyncItems,
    allDataLoaded,
    fullDataLoaded,
    tagConsumptionsWithoutSubstance,
  } = useLocalData();

  // Para as CONTAS só entram os consumos da substância principal (ver
  // utils/substances.js). O Histórico mostra todos (allConsumptions).
  const consumptions = useMemo(() => countedConsumptions(allConsumptions, substances), [allConsumptions, substances]);

  // Coping strategies (legacy - vazio por agora)
  const [copingStrategies, setCopingStrategies] = useState([]);

  // Loading combinado (Firebase auth + LocalData)
  const loading = firebaseLoading || localLoading;

  // Sync status
  const [isSyncing, setIsSyncing] = useState(false);
  // Trinco síncrono (o estado do React só muda no render seguinte): impede
  // duas sincronizações ao mesmo tempo (automática + botão).
  const syncingRef = useRef(false);
  // O que aconteceu na última ida à nuvem (mostrado em Config, para se poder
  // ver em cada aparelho se a sincronização corre e o que trouxe/levou).
  const [syncInfo, setSyncInfo] = useState(null);
  const [lastSyncTime, setLastSyncTime] = useState(null);
  const [syncReady, setSyncReady] = useState(false);

  // Ref para dados actuais (usado no research sync sem stale closures)
  const currentDataRef = useRef({});
  useEffect(() => {
    currentDataRef.current = { consumptions, cycles, wellbeingLogs, reflections, thoughts, goals };
  }, [consumptions, cycles, wellbeingLogs, reflections, thoughts, goals]);

  // Research sync automático: uma vez por dia quando os dados estão carregados
  const researchSyncAttempted = useRef(false);
  useEffect(() => {
    if (getDataMode() !== 'research' || !allDataLoaded || !db) return;
    if (researchSyncAttempted.current) return;
    const last = localStorage.getItem('nep_research_last_sync');
    const oneDayAgo = Date.now() - 24 * 60 * 60 * 1000;
    if (last && new Date(last).getTime() > oneDayAgo) return;
    researchSyncAttempted.current = true;
    syncResearchData(db, currentDataRef.current);
  }, [allDataLoaded, db]);

  // Firebase auth listener
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setFirebaseLoading(false);
    });
    return unsubscribe;
  }, [auth]);

  // Firebase authentication is now handled in App.jsx before PIN
  // User must login with email/password FIRST, then enter PIN

  // Inicializar SyncService quando tudo estiver pronto
  useEffect(() => {
    const initSync = async () => {
      // Trancada (ou ainda sem PIN): não sincroniza, e ao destrancar volta a
      // fazer a verificação do arranque.
      if (!pin) {
        setSyncReady(false);
        autoSyncAttempted.current = false;
        bootSyncDone.current = false;
        return;
      }

      // Modo local-only: sem sync com Firebase
      if (getDataMode() === 'local') {
        setSyncReady(false);
        return;
      }

      // Aguardar Firebase auth state
      if (firebaseLoading) {
        return;
      }

      // Se não tem Firebase user, tentar novamente (auto-login deve ter falhado)
      if (!user) {
        return;
      }

      // Se tem user + pin, inicializa sync
      try {

        const salt = await getUserSalt();

        // Inicializar sync service
        await syncService.init(db, user, pin, salt);

        // Verificar se é um user diferente (UID mudou)
        const lastUID = await getMetadata('lastFirebaseUID');
        const currentUID = user.uid;

        if (lastUID && lastUID !== currentUID) {
          // User mudou → limpar estatísticas derivadas da conta ANTERIOR (streak,
          // contador de dias, resumos), senão a conta nova via os números da antiga
          // (ex.: "streak de 7 dias" numa conta acabada de criar).
          await clearDerivedStats();
          await setMetadata('lastFirebaseUID', currentUID);
        } else if (!lastUID) {
          await setMetadata('lastFirebaseUID', currentUID);
        }

        // 🔄 Uma vez por aparelho: esquecer "até onde já li" para a próxima
        // sincronização ler a nuvem toda. V2 (v9.16.2): recupera os aparelhos
        // onde o bloqueio automático tinha apagado registos que não voltaram.
        const migrationDone = await getMetadata('syncMigrationV2');
        if (!migrationDone) {
          await setMetadata('lastSyncTimestamp', null);
          await setMetadata('syncMigrationV2', 'done');
        }

        setSyncReady(true);

      } catch (error) {
        console.error('[DataContext] ❌ Erro ao inicializar sync:', error);
        setIsSyncing(false);
      }
    };

    initSync();

    // Cleanup
    return () => {
      if (syncService) {
        syncService.stopAutoSync();
        syncService.stopRealtimeSync();
      }
    };
  }, [user, pin, db, getUserSalt, loadAllCollections, firebaseLoading]);

  // Auto-pull quando Dexie está vazio após carregamento completo (ex: novo dispositivo)
  const autoSyncAttempted = useRef(false);
  useEffect(() => {
    if (!allDataLoaded || !syncReady || isSyncing || syncingRef.current) return;
    if (autoSyncAttempted.current) return;

    const total = consumptions.length + dailyLogs.length + wellbeingLogs.length +
                  cycles.length + reflections.length + thoughts.length;
    if (total > 0) {
      autoSyncAttempted.current = true; // tem dados, não precisa de auto-pull
      return;
    }

    autoSyncAttempted.current = true;
    console.log('[DataContext] 📥 Dexie vazio após boot — pull automático do Firebase...');
    syncingRef.current = true;
    setIsSyncing(true);
    syncService.fullSync({ skipZombies: true, incremental: false })
      .then(result => {
        if (result?.pulled > 0 || result?.pushed > 0) return loadAllCollections();
      })
      .catch(err => console.warn('[DataContext] Auto-pull falhou:', err.message))
      .finally(() => { syncingRef.current = false; setIsSyncing(false); });
  }, [allDataLoaded, syncReady, isSyncing, consumptions, dailyLogs, wellbeingLogs, cycles, reflections, thoughts, loadAllCollections]);

  /**
   * CRUD Operations - AUTO-PUSH para Firebase
   * - Dados vão para Dexie (local) IMEDIATAMENTE
   * - PUSH para Firebase acontece 1s depois (automático), também ao editar/apagar
   * - PULL: ao abrir a app e ao voltar a ela (só o que mudou), e no botão
   */

  // AUTO-PUSH com debounce: vários registos seguidos (ex: 5 consumos) reiniciam o
  // mesmo temporizador e resultam numa ÚNICA sincronização ~1s depois do último,
  // em vez de uma sincronização por registo.
  const pushTimerRef = useRef(null);
  const schedulePush = useCallback(() => {
    if (pushTimerRef.current) clearTimeout(pushTimerRef.current);
    pushTimerRef.current = setTimeout(() => {
      pushTimerRef.current = null;
      syncService.pushToFirebase();
    }, 1000);
  }, []);

  // Os genéricos (Histórico: editar/apagar, substâncias, marcas do dia,
  // restaurar cópia) também sobem sozinhos — antes ficavam à espera do
  // próximo registo novo.
  const addItemSynced = useCallback(async (col, item) => {
    const r = await addItem(col, item); schedulePush(); return r;
  }, [addItem, schedulePush]);
  const updateItemSynced = useCallback(async (col, id, updates) => {
    const r = await updateItem(col, id, updates); schedulePush(); return r;
  }, [updateItem, schedulePush]);
  const deleteItemSynced = useCallback(async (col, id) => {
    const r = await deleteItem(col, id); schedulePush(); return r;
  }, [deleteItem, schedulePush]);

  const addConsumption = useCallback(async (item) => {
    const result = await addItem('consumptions', item);
    console.log('[DataContext] ✅ Item adicionado:', item.id);
    // Para as "notas para mim" que aparecem depois de registar (SelfNotePopup).
    // Só depois de guardado: nada fica à frente do registo.
    try { window.dispatchEvent(new CustomEvent(CONSUMPTION_EVENT, { detail: item })); } catch { /* nada */ }
    // ✅ AUTO-PUSH (debounced)
    schedulePush();
    return result;
  }, [addItem, schedulePush]);

  const deleteConsumption = useCallback(async (id) => {
    await deleteItem('consumptions', id);
    // ✅ AUTO-PUSH (debounced)
    schedulePush();
  }, [deleteItem]);

  const addDailyLog = useCallback(async (item) => {
    const result = await addItem('dailyLogs', item);
    // ✅ AUTO-PUSH (debounced)
    schedulePush();
    return result;
  }, [addItem]);

  const addReflection = useCallback(async (item) => {
    const result = await addItem('reflections', item);
    // ✅ AUTO-PUSH (debounced)
    schedulePush();
    return result;
  }, [addItem]);

  const addWellbeingLog = useCallback(async (item) => {
    const result = await addItem('wellbeingLogs', item);
    console.log('[DataContext] ✅ Wellbeing adicionado:', item.id);
    // ✅ AUTO-PUSH (debounced)
    schedulePush();
    return result;
  }, [addItem]);

  const addCycle = useCallback(async (item) => {
    const result = await addItem('cycles', item);
    // ✅ AUTO-PUSH (debounced)
    schedulePush();
    return result;
  }, [addItem]);

  const updateCycle = useCallback(async (id, updates) => {
    const result = await updateItem('cycles', id, updates);
    // ✅ AUTO-PUSH (debounced)
    schedulePush();
    return result;
  }, [updateItem]);

  const deleteCycle = useCallback(async (id) => {
    await deleteItem('cycles', id);
    // ✅ AUTO-PUSH (debounced)
    schedulePush();
  }, [deleteItem]);

  const addGoal = useCallback(async (item) => {
    const result = await addItem('goals', item);
    // ✅ AUTO-PUSH (debounced)
    schedulePush();
    return result;
  }, [addItem]);

  const updateGoal = useCallback(async (id, updates) => {
    const result = await updateItem('goals', id, updates);
    // ✅ AUTO-PUSH (debounced)
    schedulePush();
    return result;
  }, [updateItem]);

  const deleteGoal = useCallback(async (id) => {
    await deleteItem('goals', id);
    // ✅ AUTO-PUSH (debounced)
    schedulePush();
  }, [deleteItem]);

  const addThought = useCallback(async (item) => {
    const result = await addItem('thoughts', item);
    // ✅ AUTO-PUSH (debounced)
    schedulePush();
    return result;
  }, [addItem]);

  const addWeighing = useCallback(async (item) => {
    const result = await addItem('weighings', item);
    schedulePush();
    return result;
  }, [addItem]);

  // Momento de "surfar o impulso" — cifrado e sincronizado como o resto.
  const addUrgeEvent = useCallback(async (item) => {
    const result = await addItem('urgeEvents', item);
    schedulePush();
    return result;
  }, [addItem, schedulePush]);

  // Migração única: os impulsos antigos viviam só em localStorage. Assim que a
  // app está pronta e autenticada, passam para a base cifrada/sincronizada.
  const urgeMigrationAttempted = useRef(false);
  useEffect(() => {
    if (!pin || !allDataLoaded || urgeMigrationAttempted.current) return;
    if (typeof localStorage !== 'undefined' && localStorage.getItem('nep_urge_migrated_v1') === 'true') {
      urgeMigrationAttempted.current = true;
      return;
    }
    urgeMigrationAttempted.current = true;
    migrateUrgeEventsToDexie(addUrgeEvent)
      .then(() => { try { localStorage.setItem('nep_urge_migrated_v1', 'true'); } catch { /* best-effort */ } })
      .catch(err => console.warn('[DataContext] Migração de impulsos falhou:', err?.message));
  }, [pin, allDataLoaded, addUrgeEvent]);

  const updateWeighing = useCallback(async (id, updates) => {
    const result = await updateItem('weighings', id, updates);
    schedulePush();
    return result;
  }, [updateItem]);

  const deleteWeighing = useCallback(async (id) => {
    await deleteItem('weighings', id);
    schedulePush();
  }, [deleteItem]);

  /**
   * Contar quantos items estão pendentes de sincronização
   */
  const countPendingItems = useCallback(async () => {
    try {
      const collections = ['consumptions', 'dailyLogs', 'reflections', 'wellbeingLogs', 'cycles', 'goals', 'thoughts', 'weighings', 'urgeEvents', 'substances'];
      let totalPending = 0;

      for (const collectionName of collections) {
        const pending = await getPendingSyncItems(collectionName);
        totalPending += pending.length;
      }

      return totalPending;
    } catch (error) {
      console.error('[DataContext] Erro ao contar pending items:', error);
      return 0;
    }
  }, [getPendingSyncItems]);

  // Depois de vir alguma coisa da nuvem, o ecrã relê TUDO. Antes só relia os
  // últimos 7 dias: o histórico ficava como estava até se fechar a app (os
  // dados já cá estavam, só não apareciam).
  const fullDataLoadedRef = useRef(fullDataLoaded);
  useEffect(() => { fullDataLoadedRef.current = fullDataLoaded; }, [fullDataLoaded]);
  const refreshAfterPull = useCallback(async () => {
    if (fullDataLoadedRef.current) await loadFullData({ force: true });
    else await loadAllCollections();
  }, [loadFullData, loadAllCollections]);

  /**
   * Uma sincronização: junta nuvem e aparelho registo a registo pela data real
   * de cada um (fica o mais recente; apagar apaga) e depois sobe o que ficou.
   * NUNCA carimba registos com a hora de agora nem escreve às cegas por cima
   * da nuvem — o antigo "Sincronizar Agora" fazia isso e um aparelho parado
   * há meses punha versões velhas por cima das novas.
   * full = vê tudo (não só o que mudou desde a última vez).
   */
  const runSync = useCallback(async ({ full = false } = {}) => {
    setSyncInfo(prev => ({ ...(prev || {}), running: true, startedAt: new Date() }));
    try {
      if (full) await setMetadata('lastSyncTimestamp', null);
      const result = await syncService.fullSync({ skipZombies: true, incremental: !full });
      const pushedAfter = await syncService.pushToFirebase();
      if (result?.pulled > 0) await refreshAfterPull();
      setLastSyncTime(new Date());
      setSyncInfo({
        running: false, ok: true, at: new Date(),
        pulled: result?.pulled || 0,
        pushed: (result?.pushed || 0) + (pushedAfter || 0),
        zombies: result?.zombies || 0,
      });
      return result;
    } catch (error) {
      setSyncInfo({ running: false, ok: false, at: new Date(), error: error?.message || String(error) });
      throw error;
    }
  }, [refreshAfterPull]);

  const withLock = useCallback(async (fn) => {
    if (syncingRef.current) throw new Error('Sincronização já em curso');
    syncingRef.current = true;
    setIsSyncing(true);
    try {
      return await fn();
    } finally {
      syncingRef.current = false;
      setIsSyncing(false);
    }
  }, []);

  /** Botão "Sincronizar" (Início, layout antigo): só o que mudou. */
  const manualSync = useCallback(() => withLock(async () => {
    if (getDataMode() === 'local') {
      await loadAllCollections();
      setLastSyncTime(new Date());
      return { pulled: 0, pushed: 0 };
    }
    const result = await runSync({ full: false });
    if (getDataMode() === 'research') syncResearchData(db, currentDataRef.current);
    return result;
  }), [withLock, runSync, loadAllCollections, db]);

  /**
   * Botão "Sincronizar Agora" (Config): revê TODOS os registos dos dois lados.
   * (O nome ficou por compatibilidade — já não força nada por cima.)
   */
  const forcePushAll = useCallback(() => withLock(async () => {
    const result = await runSync({ full: true });
    if (getDataMode() === 'research') syncResearchData(db, currentDataRef.current);
    return result;
  }), [withLock, runSync, db]);

  // Sincronização automática: ao abrir a app (quando está pronta), sempre que
  // se volta a ela (separador/janela), quando a internet volta, e de 2 em 2 min
  // enquanto está à vista (no PC clicar noutra janela não "esconde" a página,
  // por isso só o regresso não chegava). Só o que mudou; no máximo 1× por 30 s.
  const autoSyncRef = useRef(() => {});
  const lastAutoSyncRef = useRef(0);
  autoSyncRef.current = () => {
    if (!syncReady || !allDataLoaded || syncingRef.current) return;
    if (getDataMode() === 'local') return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    if (Date.now() - lastAutoSyncRef.current < 30 * 1000) return;
    lastAutoSyncRef.current = Date.now();
    withLock(() => runSync({ full: false }))
      .catch(err => console.warn('[DataContext] Sync automático falhou:', err?.message));
  };
  const bootSyncDone = useRef(false);
  useEffect(() => {
    if (!syncReady || !allDataLoaded || bootSyncDone.current) return;
    bootSyncDone.current = true;
    autoSyncRef.current();
  }, [syncReady, allDataLoaded]);
  useEffect(() => {
    const onBack = () => { if (!document.hidden) autoSyncRef.current(); };
    document.addEventListener('visibilitychange', onBack);
    window.addEventListener('focus', onBack);
    window.addEventListener('online', onBack);
    const timer = setInterval(onBack, 2 * 60 * 1000);
    return () => {
      document.removeEventListener('visibilitychange', onBack);
      window.removeEventListener('focus', onBack);
      window.removeEventListener('online', onBack);
      clearInterval(timer);
    };
  }, []);

  // ⚡ Memoizado: evita recriar o objeto (e re-renderizar todos os consumidores)
  // a cada render do provider. Só muda quando os dados/estado abaixo mudam mesmo.
  const value = useMemo(() => ({
    // Firebase (para compatibilidade)
    app,
    auth,
    db,
    user,
    loading,

    // Dados (do LocalData)
    consumptions,       // só os que contam (substância principal)
    allConsumptions,    // todos (Histórico)
    dailyLogs,
    reflections,
    wellbeingLogs,
    cycles,
    goals,
    copingStrategies,
    thoughts,
    healthLogs,
    weighings,
    urgeEvents,
    substances,

    // CRUD operations
    addConsumption,
    deleteConsumption,
    addDailyLog,
    addReflection,
    addWellbeingLog,
    addCycle,
    updateCycle,
    deleteCycle,
    addGoal,
    updateGoal,
    deleteGoal,
    addThought,
    addWeighing,
    updateWeighing,
    deleteWeighing,
    addUrgeEvent,
    tagConsumptionsWithoutSubstance,
    addItem: addItemSynced,       // Generic add (usado ao restaurar backups) — sobe sozinho
    updateItem: updateItemSynced, // Generic update — sobe sozinho
    deleteItem: deleteItemSynced, // Generic delete — sobe sozinho

    // Sync info
    isSyncing,
    lastSyncTime,
    manualSync,
    forcePushAll,
    countPendingItems,
    syncInfo,

    // Carregamento histórico sob-demanda
    loadFullData,
    fullDataLoaded,
  }), [
    app, auth, db, user, loading,
    consumptions, allConsumptions, tagConsumptionsWithoutSubstance, dailyLogs, reflections, wellbeingLogs, cycles, goals,
    copingStrategies, thoughts, healthLogs, weighings, urgeEvents, substances,
    addConsumption, deleteConsumption, addDailyLog, addReflection, addWellbeingLog,
    addCycle, updateCycle, deleteCycle, addGoal, updateGoal, deleteGoal,
    addThought, addWeighing, updateWeighing, deleteWeighing, addUrgeEvent,
    addItemSynced, updateItemSynced, deleteItemSynced,
    isSyncing, lastSyncTime, manualSync, forcePushAll, countPendingItems, syncInfo,
    loadFullData, fullDataLoaded,
  ]);

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
};
