import React, { createContext, useContext, useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { logger } from '../utils/logger';
import { useAuth } from './AuthContext';
import { db } from '../db/localDB';
import { countedConsumptions } from '../utils/substances';
import {
  encryptItem,
  decryptItem,
  encryptItems,
  decryptItems
} from '../utils/dexieEncryption';
import { updateUserStats, updateAppUsageStreak } from '../utils/userStats';

// Helper functions (using localDB instead of dexieDB)
const addItemWithSync = async (collection, item) => {
  const itemWithSync = {
    ...item,
    syncStatus: 'pending',
    lastModified: new Date().toISOString(),
    deleted: false
  };
  await db[collection].put(itemWithSync);
  logger.log(`[LocalData] ✅ Item adicionado: ${collection}/${item.id} - syncStatus: pending`);
  return itemWithSync;
};

const updateItemWithSync = async (collection, id, updates) => {
  const existing = await db[collection].get(id);
  if (!existing) throw new Error(`Item ${id} não encontrado em ${collection}`);

  const updated = {
    ...existing,
    ...updates,
    syncStatus: 'pending',
    lastModified: new Date().toISOString()
  };
  await db[collection].put(updated);
  logger.log(`[LocalData] ✏️ Item atualizado: ${collection}/${id} - syncStatus: pending`);
  return updated;
};

const deleteItemWithSync = async (collection, id) => {
  const existing = await db[collection].get(id);
  if (!existing) throw new Error(`Item ${id} não encontrado em ${collection}`);

  const deleted = {
    ...existing,
    deleted: true,
    syncStatus: 'pending',
    lastModified: new Date().toISOString()
  };
  await db[collection].put(deleted);
  logger.log(`[LocalData] 🗑️ Item marcado como deleted: ${collection}/${id}`, { deleted: deleted.deleted, syncStatus: deleted.syncStatus });
  return deleted;
};

const getAllItems = async (collection) => {
  const all = await db[collection].toArray();
  const filtered = all.filter(item => !item.deleted);
  const deletedCount = all.length - filtered.length;
  if (deletedCount > 0) {
    logger.log(`[LocalData] 🗑️ ${collection}: ${deletedCount} deleted items filtrados (${filtered.length} ativos de ${all.length} total)`);
  }
  return filtered;
};

const getPendingSync = async (collection) => {
  return await db[collection].where('syncStatus').equals('pending').toArray();
};

const markAsSynced = async (collection, id) => {
  await db[collection].update(id, { syncStatus: 'synced' });
};

const LocalDataContext = createContext();

export const useLocalData = () => {
  const context = useContext(LocalDataContext);
  if (!context) {
    throw new Error('useLocalData must be used within LocalDataProvider');
  }
  return context;
};

/**
 * LocalDataProvider - Gere dados locais usando Dexie (IndexedDB)
 *
 * Funcionalidades:
 * - CRUD operations com encriptação automática
 * - Dados persistem localmente (10-20x mais rápido que Firebase)
 * - Sync status tracking (pending/synced/conflict)
 * - Funciona offline
 *
 * IMPORTANTE: Requer autenticação com PIN (usa encryptionKey do AuthContext)
 */
export const LocalDataProvider = ({ children }) => {
  const { encryptionKey, getUserSalt } = useAuth();

  // Cache do salt para evitar 8+ chamadas IndexedDB desnecessárias por boot
  const saltCache = useRef(null);
  useEffect(() => { saltCache.current = null; }, [encryptionKey]);
  const getCachedSalt = useCallback(async () => {
    if (!saltCache.current) saltCache.current = await getUserSalt();
    return saltCache.current;
  }, [getUserSalt]);

  // Estado para cada coleção
  const [consumptions, setConsumptions] = useState([]);
  const [dailyLogs, setDailyLogs] = useState([]);
  const [reflections, setReflections] = useState([]);
  const [wellbeingLogs, setWellbeingLogs] = useState([]);
  const [cycles, setCycles] = useState([]);
  const [goals, setGoals] = useState([]);
  const [thoughts, setThoughts] = useState([]);
  const [healthLogs, setHealthLogs] = useState([]);
  const [weighings, setWeighings] = useState([]);
  const [urgeEvents, setUrgeEvents] = useState([]);
  const [substances, setSubstances] = useState([]);
  const [loading, setLoading] = useState(true);
  const [backgroundLoading, setBackgroundLoading] = useState(false);
  const [allDataLoaded, setAllDataLoaded] = useState(false);
  const [fullDataLoaded, setFullDataLoaded] = useState(false); // True quando FASE 3 completa
  // Trava: fica true assim que a FASE 3 (40 dias/tudo) arranca, para a FASE 2
  // (7 dias) não escrever os seus dados mais pequenos por cima dos da FASE 3.
  const phase3StartedRef = useRef(false);
  // Trava: evita que a FASE 3 corra duas vezes ao mesmo tempo (pré-aquecimento + navegação).
  const loadingFullRef = useRef(false);

  /**
   * Carregar dados de uma coleção (com desencriptação)
   *
   * OTIMIZAÇÃO: Por defeito carrega apenas últimos 30 dias para evitar
   * desencriptar 1000+ items no boot (+ rápido 5-10x)
   *
   * @param {string} collectionName - Nome da coleção
   * @param {number} maxAgeDays - Idade máxima dos items a carregar (default: 30 dias)
   */
  const loadCollection = useCallback(async (collectionName, maxAgeDays = 30) => {
    if (!encryptionKey) {
      return [];
    }

    try {
      const salt = await getCachedSalt();
      const allItems = await getAllItems(collectionName);

      // 🚀 OTIMIZAÇÃO: Filtrar items recentes ANTES de desencriptar
      // Isto evita desencriptar 1000+ items antigos ou zombies
      const cutoffDate = new Date();
      cutoffDate.setDate(cutoffDate.getDate() - maxAgeDays);
      const cutoffTime = cutoffDate.getTime();

      const recentItems = allItems.filter(item => {
        // Usar timestamp (data de criação) em vez de lastModified (data de sync)
        // Isto garante que filtramos por IDADE REAL do item, não quando foi sincronizado
        const itemDate = item.timestamp || item.createdAt || item.date || item.lastModified;
        if (!itemDate) return true; // Items sem data - carregar sempre (segurança)
        const itemTime = new Date(itemDate).getTime();
        return itemTime >= cutoffTime;
      });

      logger.log(`[LocalData] 📦 ${collectionName}: ${recentItems.length} recentes (últimos ${maxAgeDays}d) de ${allItems.length} total`);

      // Desencriptar apenas items recentes (MUITO mais rápido!)
      const decrypted = await decryptItems(collectionName, recentItems, encryptionKey, salt);

      // Ordenar por timestamp desc (mais recente primeiro)
      const sorted = decrypted.sort((a, b) => {
        const timeA = new Date(a.timestamp || a.createdAt || 0).getTime();
        const timeB = new Date(b.timestamp || b.createdAt || 0).getTime();
        return timeB - timeA;
      });

      return sorted;
    } catch (error) {
      logger.error(`[LocalData] Erro ao carregar ${collectionName}:`, error);
      return [];
    }
  }, [encryptionKey, getUserSalt]);

  /**
   * Carregar coleção com PRIMEIRO item (para métricas corretas)
   *
   * Carrega últimos N dias + o PRIMEIRO item ever (mais antigo)
   * Isto garante que métricas tipo "Usas a app há X dias" ficam corretas
   *
   * @param {string} collectionName - Nome da coleção
   * @param {number} maxAgeDays - Últimos N dias a carregar
   * @returns {Array} Items recentes + primeiro item
   */
  const loadCollectionWithFirst = useCallback(async (collectionName, maxAgeDays = 7) => {
    if (!encryptionKey) {
      return { items: [], total: 0 };
    }

    try {
      const salt = await getCachedSalt();
      const allItems = await getAllItems(collectionName);

      if (allItems.length === 0) {
        return { items: [], total: 0 };
      }

      // Filtrar items recentes
      const cutoffDate = new Date();
      cutoffDate.setDate(cutoffDate.getDate() - maxAgeDays);
      const cutoffTime = cutoffDate.getTime();

      const recentItems = allItems.filter(item => {
        // Usar timestamp (data de criação) em vez de lastModified (data de sync)
        const itemDate = item.timestamp || item.createdAt || item.date || item.lastModified;
        if (!itemDate) return true;
        const itemTime = new Date(itemDate).getTime();
        return itemTime >= cutoffTime;
      });

      // Encontrar PRIMEIRO item ever (mais antigo por timestamp/createdAt)
      const oldestItem = allItems.reduce((oldest, item) => {
        const itemDate = item.timestamp || item.createdAt || item.date || item.lastModified;
        if (!itemDate) return oldest;
        if (!oldest) return item;

        const oldestDate = oldest.timestamp || oldest.createdAt || oldest.date || oldest.lastModified;
        if (!oldestDate) return item;

        if (new Date(itemDate).getTime() < new Date(oldestDate).getTime()) {
          return item;
        }
        return oldest;
      }, null);

      // Combinar: items recentes + primeiro item (se não estiver já incluído)
      const itemsToLoad = [...recentItems];
      if (oldestItem && !recentItems.find(i => i.id === oldestItem.id)) {
        itemsToLoad.push(oldestItem);
      }

      logger.log(`[LocalData] 📦 ${collectionName}: ${recentItems.length} recentes (últimos ${maxAgeDays}d) + primeiro item de ${allItems.length} total`);

      // Desencriptar
      const decrypted = await decryptItems(collectionName, itemsToLoad, encryptionKey, salt);

      // Ordenar por timestamp desc (mais recente primeiro)
      const sorted = decrypted.sort((a, b) => {
        const timeA = new Date(a.timestamp || a.createdAt || 0).getTime();
        const timeB = new Date(b.timestamp || b.createdAt || 0).getTime();
        return timeB - timeA;
      });

      return { items: sorted, total: allItems.length };
    } catch (error) {
      logger.error(`[LocalData] Erro ao carregar ${collectionName}:`, error);
      return { items: [], total: 0 };
    }
  }, [encryptionKey, getUserSalt]);

  /**
   * Carregar todas as coleções (com LAZY LOADING em 3 fases)
   *
   * FASE 1 (INSTANTÂNEO <500ms): App pronta logo (stats do cache)
   * FASE 2 (BACKGROUND ~1-2s): Carrega últimos 7 dias (lista aparece)
   * FASE 3 (BACKGROUND ~10s): Carrega resto dos dados + actualiza stats
   *
   * Isto garante que a app abre INSTANTÂNEA e depois carrega dados progressivamente
   */
  const loadAllCollections = useCallback(async () => {
    if (!encryptionKey) {
      return;
    }

    setLoading(true);
    setAllDataLoaded(false); // Reset quando começar novo load

    try {
      // ⚡ FASE 1: App pronta IMEDIATAMENTE (sem desencriptar nada!)
      // Stats aparecem do cache (via useAnalysis), resto carrega em background
      logger.log('[LocalData] ⚡ FASE 1: App pronta instantânea (stats do cache)...');

      setLoading(false); // App PRONTA já!
      updateAppUsageStreak(); // Registar abertura da app (streak de utilização)

      // Carregar METAS (todas) e CICLOS recentes o mais cedo possível, em paralelo e
      // sem esperar pela FASE 2. Assim o modal de aviso de consumo (intervalo,
      // frequência, hora-limite e "não consumir ao acordar") já tem o que precisa
      // logo no arranque, sem ser preciso ir aos Padrões para forçar o carregamento.
      loadCollectionWithFirst('goals', 999999)
        .then(({ items }) => setGoals(items))
        .catch(err => logger.error('[LocalData] Erro ao carregar metas cedo:', err));
      loadCollectionWithFirst('cycles', 7)
        .then(({ items }) => { if (!phase3StartedRef.current) setCycles(items); })
        .catch(err => logger.error('[LocalData] Erro ao carregar ciclos cedo:', err));
      // Pesagens SEM filtro de data (poucas, como as metas): o motor dos mg precisa
      // de TODAS para ligar cada refill às doses ao longo dos dias.
      loadCollectionWithFirst('weighings', 999999)
        .then(({ items }) => setWeighings(items))
        .catch(err => logger.error('[LocalData] Erro ao carregar pesagens cedo:', err));
      // Lista de substâncias (poucas, sem filtro de data): é precisa logo para o
      // registo rápido levar a substância por defeito.
      loadCollection('substances', 999999)
        .then(items => setSubstances(items))
        .catch(err => logger.error('[LocalData] Erro ao carregar substâncias:', err));

      logger.log('[LocalData] ✅ FASE 1 completa - App pronta (<500ms)!');

      // 🔄 FASE 2: Carregar últimos 7 dias em background (lista aparece)
      setTimeout(async () => {
        try {
          setBackgroundLoading(true);
          logger.log('[LocalData] 🔄 FASE 2: Carregando últimos 7 dias (lista aparece)...');

          const [
            { items: consumptionsData, total: totalC },
            { items: dailyLogsData,    total: totalD },
            { items: reflectionsData,  total: totalR },
            { items: wellbeingLogsData,total: totalW },
            { items: cyclesData,       total: totalCy },
            { items: goalsData,        total: totalG },
            { items: thoughtsData,     total: totalT },
            { items: healthLogsData,   total: totalH },
            { items: weighingsData },
            { items: urgeEventsData }
          ] = await Promise.all([
            loadCollectionWithFirst('consumptions', 7),
            loadCollectionWithFirst('dailyLogs', 7),
            loadCollectionWithFirst('reflections', 7),
            loadCollectionWithFirst('wellbeingLogs', 7),
            loadCollectionWithFirst('cycles', 7),
            // Metas SEM filtro de data: uma meta criada há meses continua ativa e é
            // precisa logo no arranque para o modal de aviso disparar. São poucas,
            // logo carregá-las todas é instantâneo.
            loadCollectionWithFirst('goals', 999999),
            loadCollectionWithFirst('thoughts', 7),
            loadCollectionWithFirst('healthLogs', 7),
            // Pesagens SEM filtro de data (poucas): o motor dos mg precisa de todas
            // para os avisos da dose refletirem os mg derivados da pesagem.
            loadCollectionWithFirst('weighings', 999999),
            // Impulsos surfados SEM filtro de data (poucos): as estatísticas mostram
            // "desde sempre" e por período, logo é preciso o histórico todo.
            loadCollectionWithFirst('urgeEvents', 999999)
          ]);

          // Se a FASE 3 (40 dias/tudo) já arrancou entretanto, NÃO escrever os
          // 7 dias por cima — senão a página "encolhe" e volta a crescer (piscar).
          if (phase3StartedRef.current) {
            logger.log('[LocalData] ⏭️ FASE 2: dados ignorados (FASE 3 já em curso)');
            setAllDataLoaded(true);
            setBackgroundLoading(false);
            return;
          }

          setConsumptions(consumptionsData);
          setDailyLogs(dailyLogsData);
          setReflections(reflectionsData);
          setWellbeingLogs(wellbeingLogsData);
          setCycles(cyclesData);
          setGoals(goalsData);
          setThoughts(thoughtsData);
          setHealthLogs(healthLogsData);
          setUrgeEvents(urgeEventsData);

          // Totais já vêm da loadCollectionWithFirst — sem queries extra à DB
          const totalInDB = totalC + totalD + totalR + totalW + totalCy + totalG + totalT + totalH;
          const totalLoaded = consumptionsData.length + dailyLogsData.length + reflectionsData.length + wellbeingLogsData.length + cyclesData.length + goalsData.length + thoughtsData.length + healthLogsData.length;

          logger.log('[LocalData] ✅ FASE 2 completa - Lista apareceu!');
          setAllDataLoaded(true); // FASE 2 chega para o auto-pull check
          setBackgroundLoading(false);

          if (totalLoaded >= totalInDB) {
            // FASE 2 carregou tudo — actualizar stats e marcar Phase 3 como feita
            logger.log('[LocalData] ⚡ FASE 2 já carregou TUDO - stats actualizadas, skip FASE 3');
            updateUserStats(consumptionsData, cyclesData, dailyLogsData, goalsData, wellbeingLogsData, thoughtsData, reflectionsData, weighingsData)
              .catch(err => logger.error('[LocalData] Erro ao actualizar stats FASE 2:', err));
            setFullDataLoaded(true);
          }
          // Se há dados históricos, NÃO actualizar stats agora — o cache anterior tem o valor completo correcto.
          // Phase 3 (sob-demanda) actualizará quando o utilizador abrir Padrões/Análises/Histórico.

        } catch (error) {
          logger.error('[LocalData] Erro na FASE 2:', error);
          setBackgroundLoading(false);
        }
      }, 0); // Ceder ao event loop para UI renderizar, depois carregar dados

    } catch (error) {
      logger.error('[LocalData] Erro ao carregar dados (FASE 1):', error);
      setLoading(false);
    }
  }, [encryptionKey, loadCollectionWithFirst]);

  /**
   * FASE 3 (sob-demanda): Carregar TODOS os dados históricos
   * Chamado apenas quando o utilizador navega para Padrões/Análises/Histórico
   */
  // force: reler mesmo já carregado (ex.: depois de chegarem dados da nuvem).
  const loadFullData = useCallback(async ({ force = false } = {}) => {
    if ((fullDataLoaded && !force) || loadingFullRef.current || !encryptionKey) return;

    // Travas: não correr duas vezes em simultâneo; e a FASE 2 (7 dias) não deve
    // escrever por cima a partir daqui.
    loadingFullRef.current = true;
    phase3StartedRef.current = true;
    logger.log('[LocalData] 🔄 FASE 3: Carregando dados históricos...');
    setBackgroundLoading(true);

    try {
      // Carregar o histórico COMPLETO (um só passo). Mostrar dados parciais
      // primeiro dava gráficos/insights errados nos dias da fronteira da janela.
      const [
        consumptionsFullData,
        dailyLogsFullData,
        reflectionsFullData,
        wellbeingLogsFullData,
        cyclesFullData,
        goalsFullData,
        thoughtsFullData,
        healthLogsFullData,
        weighingsFullData,
        urgeEventsFullData,
        substancesFullData
      ] = await Promise.all([
        loadCollection('consumptions', 999999),
        loadCollection('dailyLogs', 999999),
        loadCollection('reflections', 999999),
        loadCollection('wellbeingLogs', 999999),
        loadCollection('cycles', 999999),
        loadCollection('goals', 999999),
        loadCollection('thoughts', 999999),
        loadCollection('healthLogs', 999999),
        loadCollection('weighings', 999999),
        loadCollection('urgeEvents', 999999),
        loadCollection('substances', 999999)
      ]);

      setConsumptions(consumptionsFullData);
      setDailyLogs(dailyLogsFullData);
      setReflections(reflectionsFullData);
      setWellbeingLogs(wellbeingLogsFullData);
      setCycles(cyclesFullData);
      setGoals(goalsFullData);
      setThoughts(thoughtsFullData);
      setHealthLogs(healthLogsFullData);
      setWeighings(weighingsFullData);
      setUrgeEvents(urgeEventsFullData);
      setSubstances(substancesFullData);

      await updateUserStats(countedConsumptions(consumptionsFullData, substancesFullData), cyclesFullData, dailyLogsFullData, goalsFullData, wellbeingLogsFullData, thoughtsFullData, reflectionsFullData, weighingsFullData);
      setFullDataLoaded(true);
      logger.log('[LocalData] ✅ FASE 3 completa - Todos os dados carregados!');
    } catch (error) {
      logger.error('[LocalData] Erro na FASE 3:', error);
    } finally {
      setBackgroundLoading(false);
      loadingFullRef.current = false;
    }
  }, [encryptionKey, fullDataLoaded, loadCollection]);

  // Carregar dados quando encryptionKey estiver disponível
  useEffect(() => {
    if (encryptionKey) {
      phase3StartedRef.current = false; // nova chave: FASE 2 volta a poder escrever
      loadAllCollections();
      setFullDataLoaded(false); // Reset Phase 3 quando chave muda
    }
  }, [encryptionKey, loadAllCollections]);

  /**
   * Helper: Recalcular stats pré-calculadas usando dados atuais
   */
  const recalculateStats = useCallback(() => {
    // Ler estados atuais e recalcular (async mas não esperamos)
    updateUserStats(countedConsumptions(consumptions, substances), cycles, dailyLogs, goals, wellbeingLogs, thoughts, reflections, weighings).catch(err =>
      logger.error('[LocalData] Erro ao recalcular stats:', err)
    );
  }, [consumptions, substances, cycles, dailyLogs, goals, wellbeingLogs, thoughts, reflections, weighings]);

  /**
   * CRUD: Adicionar item
   */
  const addItem = useCallback(async (collectionName, item) => {
    if (!encryptionKey) {
      throw new Error('PIN não disponível - faça login primeiro');
    }

    const salt = await getCachedSalt();

    // Encriptar campos sensíveis
    const encrypted = await encryptItem(collectionName, item, encryptionKey, salt);

    // Adicionar ao Dexie com metadados de sync
    const saved = await addItemWithSync(collectionName, encrypted);

    // Desencriptar para retornar
    const decrypted = await decryptItem(collectionName, saved, encryptionKey, salt);

    // Atualizar estado local
    const setterMap = {
      consumptions: setConsumptions,
      dailyLogs: setDailyLogs,
      reflections: setReflections,
      wellbeingLogs: setWellbeingLogs,
      cycles: setCycles,
      goals: setGoals,
      thoughts: setThoughts,
      healthLogs: setHealthLogs,
      weighings: setWeighings,
      urgeEvents: setUrgeEvents,
      substances: setSubstances
    };

    const setter = setterMap[collectionName];
    if (setter) {
      // Prevenir duplicados: se ID já existe, substituir em vez de adicionar
      setter(prev => {
        const existingIndex = prev.findIndex(item => item.id === decrypted.id);
        return existingIndex >= 0
          ? prev.map((item, i) => i === existingIndex ? decrypted : item)
          : [decrypted, ...prev];
      });

      // Recalcular stats para collections que afetam avisos (boot rápido futuro)
      if (['consumptions', 'cycles', 'dailyLogs', 'goals', 'wellbeingLogs', 'weighings'].includes(collectionName)) {
        // Usar queueMicrotask para recalcular DEPOIS do setState completar (mais rápido que setTimeout!)
        queueMicrotask(() => recalculateStats());
      }
    }


    return decrypted;
  }, [encryptionKey, getCachedSalt, recalculateStats]);

  /**
   * CRUD: Atualizar item
   */
  const updateItem = useCallback(async (collectionName, id, updates) => {
    if (!encryptionKey) {
      throw new Error('PIN não disponível');
    }

    const salt = await getCachedSalt();

    // ⚠️ Os campos sensíveis são cifrados TODOS juntos num único envelope
    // (_encrypted). Por isso um update parcial (ex.: só 'full') NÃO pode ser
    // cifrado sozinho e fundido no Dexie: isso substituiria o envelope inteiro e
    // apagaria os restantes campos (before/empty/…), corrompendo o registo.
    // Fundimos primeiro ao nível dos campos DESencriptados e só depois voltamos a
    // cifrar o item completo.
    const existingRaw = await db[collectionName].get(id);
    if (!existingRaw) {
      throw new Error(`Item ${id} não encontrado em ${collectionName}`);
    }
    const existingDecrypted = await decryptItem(collectionName, existingRaw, encryptionKey, salt);
    if (existingDecrypted._decryptionError) {
      // Não conseguimos ler o item — abortar para não corromper dados.
      throw new Error(`Não foi possível desencriptar ${collectionName}/${id} para atualizar`);
    }
    const mergedPlain = { ...existingDecrypted, ...updates };

    // Encriptar o item COMPLETO (não só os campos alterados)
    const encryptedUpdates = await encryptItem(collectionName, mergedPlain, encryptionKey, salt);

    // Atualizar no Dexie
    const updated = await updateItemWithSync(collectionName, id, encryptedUpdates);

    // Desencriptar para retornar
    const decrypted = await decryptItem(collectionName, updated, encryptionKey, salt);

    // Atualizar estado local
    const setterMap = {
      consumptions: setConsumptions,
      dailyLogs: setDailyLogs,
      reflections: setReflections,
      wellbeingLogs: setWellbeingLogs,
      cycles: setCycles,
      goals: setGoals,
      thoughts: setThoughts,
      healthLogs: setHealthLogs,
      weighings: setWeighings,
      urgeEvents: setUrgeEvents,
      substances: setSubstances
    };

    const setter = setterMap[collectionName];
    if (setter) {
      setter(prev => prev.map(item => item.id === id ? decrypted : item));

      // Recalcular stats para collections que afetam avisos (boot rápido futuro)
      if (['consumptions', 'cycles', 'dailyLogs', 'goals', 'wellbeingLogs', 'weighings'].includes(collectionName)) {
        // Usar queueMicrotask para recalcular DEPOIS do setState completar (mais rápido que setTimeout!)
        queueMicrotask(() => recalculateStats());
      }
    }


    return decrypted;
  }, [encryptionKey, getCachedSalt, recalculateStats]);

  /**
   * Marcar de uma vez os consumos SEM substância com uma substância (ex.: todos
   * os registos antigos, de antes de existir a lista). Lê a base toda — não
   * depende do que já foi carregado para o ecrã — e grava num só passo.
   * Registos que não se conseguem decifrar não são tocados.
   * Com { dryRun: true } só conta. Devolve o número de registos (a) mudar.
   * `name` pode ser uma função (registo → nome ou null): assim cada registo
   * leva a principal do SEU dia, e os de dias sem principal ficam como estão.
   */
  const tagConsumptionsWithoutSubstance = useCallback(async (name, { dryRun = false } = {}) => {
    if (!encryptionKey) throw new Error('PIN não disponível');
    const salt = await getCachedSalt();
    const raw = await getAllItems('consumptions');
    const plain = await decryptItems('consumptions', raw, encryptionKey, salt);
    const pick = typeof name === 'function' ? name : () => name;
    const targets = plain.filter(c => !c._decryptionError && !(Array.isArray(c.substances) && c.substances.length > 0) && pick(c));
    if (dryRun || targets.length === 0) return targets.length;

    const now = new Date().toISOString();
    const changed = targets.map(c => ({ ...c, substances: [{ name: pick(c) }] }));
    const toStore = [];
    for (const c of changed) {
      // eslint-disable-next-line no-unused-vars
      const { _decryptionError, syncStatus, lastModified, ...clean } = c;
      const enc = await encryptItem('consumptions', clean, encryptionKey, salt);
      toStore.push({ ...enc, syncStatus: 'pending', lastModified: now });
    }
    await db.consumptions.bulkPut(toStore);

    const byId = new Map(changed.map(c => [c.id, c]));
    setConsumptions(prev => prev.map(c => (byId.has(c.id) ? { ...c, substances: byId.get(c.id).substances } : c)));
    queueMicrotask(() => recalculateStats());
    return changed.length;
  }, [encryptionKey, getCachedSalt, recalculateStats]);

  /**
   * CRUD: Deletar item (soft delete)
   */
  const deleteItem = useCallback(async (collectionName, id) => {
    if (!encryptionKey) {
      throw new Error('PIN não disponível');
    }

    // Soft delete (marca como deleted para sync)
    await deleteItemWithSync(collectionName, id);

    // Remover do estado local
    const setterMap = {
      consumptions: setConsumptions,
      dailyLogs: setDailyLogs,
      reflections: setReflections,
      wellbeingLogs: setWellbeingLogs,
      cycles: setCycles,
      goals: setGoals,
      thoughts: setThoughts,
      healthLogs: setHealthLogs,
      weighings: setWeighings,
      urgeEvents: setUrgeEvents,
      substances: setSubstances
    };

    const setter = setterMap[collectionName];
    if (setter) {
      setter(prev => {
        const filtered = prev.filter(item => item.id !== id);
        logger.log(`[LocalData] 🗑️ Removido do estado React: ${collectionName}/${id} (antes: ${prev.length}, depois: ${filtered.length})`);
        return filtered;
      });

      // Recalcular stats para collections que afetam avisos (boot rápido futuro)
      if (['consumptions', 'cycles', 'dailyLogs', 'goals', 'wellbeingLogs', 'weighings'].includes(collectionName)) {
        // Usar queueMicrotask para recalcular DEPOIS do setState completar (mais rápido que setTimeout!)
        queueMicrotask(() => recalculateStats());
      }
    } else {
      logger.warn(`[LocalData] ⚠️ Setter não encontrado para ${collectionName}`);
    }

  }, [encryptionKey, recalculateStats]);

  /**
   * Obter items pendentes de sync
   */
  const getPendingSyncItems = useCallback(async (collectionName) => {
    return await getPendingSync(collectionName);
  }, []);

  /**
   * Marcar item como sincronizado
   */
  const markItemAsSynced = useCallback(async (collectionName, id) => {
    await markAsSynced(collectionName, id);
  }, []);

  // ⚡ Memoizado: evita recriar o objeto a cada render (o que forçava todos os
  // consumidores a re-renderizar e a repetir as contas pesadas).
  const value = useMemo(() => ({
    // Estado
    loading,
    backgroundLoading,
    allDataLoaded,
    fullDataLoaded,
    consumptions,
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

    // CRUD operations
    addItem,
    updateItem,
    deleteItem,
    tagConsumptionsWithoutSubstance,

    // Sync helpers
    getPendingSyncItems,
    markItemAsSynced,

    // Reload
    loadAllCollections,
    loadFullData
  }), [
    loading, backgroundLoading, allDataLoaded, fullDataLoaded,
    consumptions, dailyLogs, reflections, wellbeingLogs, cycles, goals,
    thoughts, healthLogs, weighings, urgeEvents, substances,
    addItem, updateItem, deleteItem, tagConsumptionsWithoutSubstance, getPendingSyncItems, markItemAsSynced,
    loadAllCollections, loadFullData,
  ]);

  return <LocalDataContext.Provider value={value}>{children}</LocalDataContext.Provider>;
};
