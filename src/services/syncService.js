import { collection, getDocs, doc, setDoc, deleteDoc, query, where, onSnapshot, serverTimestamp, Timestamp } from 'firebase/firestore';
import { logger } from '../utils/logger';
import { db as dexieDB, getMetadata, setMetadata } from '../db/localDB';
import { encryptForFirebase, decryptFromFirebase } from '../utils/dexieEncryption';
import { validateKey, validateSalt, createControlItem, SyncCircuitBreaker, SyncErrorLogger } from '../utils/syncValidation';
import { detectCorrectSalt, analyzeSaltConflict, diagnoseSaltSituation } from '../utils/saltManager';

// Helper functions (moved from dexieDB.js to use correct DB)
const getAllItems = async (collectionName) => {
  const all = await dexieDB[collectionName].toArray();
  return all.filter(item => !item.deleted);
};

const markAsSynced = async (collectionName, id) => {
  await dexieDB[collectionName].update(id, { syncStatus: 'synced' });
};

// ── Quando a nuvem traz uma versão "mais recente" que não deve ganhar ──────
// A 8-12-2026 o antigo "Sincronizar Agora" carimbava TUDO o que o aparelho
// tinha com a hora do clique e escrevia por cima da nuvem. Um PC parado desde
// julho pôs assim versões velhas por cima das do telemóvel, todas com data
// desse dia. Para registos que este aparelho já tem, essas versões não ganham:
// fica a local e volta a subir (só se for diferente).
const FORCED_FROM = '2026-12-08T00:00:00.000Z';
const FORCED_TO = '2026-12-09T00:00:00.000Z';
const inForcedWindow = (remote) => {
  const t = remote?.lastModified;
  return typeof t === 'string' && t >= FORCED_FROM && t < FORCED_TO;
};

const timeOf = (item) => new Date(item?.lastModified || '1970-01-01').getTime();

// Conteúdo sem os campos de controlo da sincronização.
const sameContent = (a, b) => {
  const norm = (o) => {
    const out = {};
    Object.keys(o || {}).sort().forEach(k => {
      if (k === 'syncStatus' || k === 'lastModified') return;
      if (k === 'deleted' && !o[k]) return;
      out[k] = o[k];
    });
    return JSON.stringify(out);
  };
  return norm(a) === norm(b);
};

/**
 * Decide o que fazer quando a nuvem traz um registo que já existe cá.
 *   'pull'   → fica a versão da nuvem
 *   'repush' → fica a local, e volta a subir
 *   'skip'   → nada a fazer
 * Regras: apagar apaga (um registo apagado cá não volta por vir vivo da
 * nuvem — a app não tem "desapagar"); versões do clique de 8-12 não ganham.
 */
export const resolveRemote = (local, remote) => {
  if (!local) return 'pull';
  if (timeOf(remote) <= timeOf(local)) return timeOf(remote) === timeOf(local) ? 'skip' : 'repush';
  if (local.deleted && !remote.deleted) return 'repush';
  // Só protege um registo que este aparelho não tocou nesse dia. Se o aparelho
  // também carregou no botão antigo (a cópia local tem data desse dia), vale
  // a data mais recente, como sempre.
  if (inForcedWindow(remote) && timeOf(local) < new Date(FORCED_FROM).getTime()) {
    return sameContent(local, remote) ? 'skip' : 'repush';
  }
  return 'pull';
};

const getLocal = async (collectionName, id) => {
  let item = await dexieDB[collectionName].get(id);
  if (!item && /^\d+$/.test(id)) item = await dexieDB[collectionName].get(Number(id));
  return item;
};

const markForRepush = async (collectionName, id) => {
  await dexieDB[collectionName].update(id, { syncStatus: 'pending', lastModified: new Date().toISOString() });
};

/**
 * SyncService - Sincronização bidirecional Dexie ↔ Firebase
 *
 * Estratégia:
 * 1. PULL (Firebase → Dexie): Na primeira vez, importar todos os dados do Firebase
 * 2. PUSH (Dexie → Firebase): Quando há mudanças locais, enviar para Firebase (encriptado)
 * 3. REALTIME: Listener do Firebase para mudanças de outros dispositivos
 *
 * Encriptação:
 * - Dados no Dexie: Campos sensíveis encriptados
 * - Dados no Firebase: TUDO encriptado (item completo)
 *
 * Resolução de conflitos:
 * - Last-write-wins (baseado em lastModified timestamp)
 */

const COLLECTIONS = [
  'consumptions',
  'dailyLogs',
  'reflections',
  'wellbeingLogs',
  'cycles',
  'goals',
  'thoughts',
  'weighings',
  'urgeEvents',
  // Lista de substâncias. Em último de propósito: enquanto as regras do
  // Firestore não forem publicadas com 'substances', só esta falha (cada item
  // tem o seu try/catch) e fica pendente até lá — o resto sincroniza igual.
  'substances'
];

/**
 * 🧭 "Até onde já li" da nuvem, por coleção (metadata 'syncCursors').
 *
 * `lastModified` diz quando o registo foi FEITO; `syncedAt` (hora do servidor)
 * diz quando CHEGOU à nuvem. Perguntar só "o que foi feito desde a última vez?"
 * perdia para sempre o que é feito sem rede e sobe mais tarde: o outro aparelho
 * já tinha sincronizado depois dessa hora e nunca mais o ia buscar.
 * `syncedAt` serve SÓ para saber o que ir buscar — quem ganha num conflito
 * continua a ser decidido pela data real (resolveRemote).
 */
const CURSORS_KEY = 'syncCursors';
const CURSOR_OVERLAP_MS = 60 * 1000;
/** Sem rede, getDocs responde com a cópia local (vazia) em vez de falhar: isso não é "nada de novo". */
const getDocsOnline = async (q) => {
  const snap = await getDocs(q);
  if (snap.metadata?.fromCache) throw new Error('Sem ligação à nuvem');
  return snap;
};
const cursorMs = (v) => (v && typeof v.toMillis === 'function' ? v.toMillis() : 0);

class SyncService {
  constructor() {
    this.firebaseDB = null;
    this.firebaseUser = null;
    this.pin = null;
    this.salt = null;
    this.listeners = {}; // Realtime listeners
    this.isSyncing = false;  // Para fullSync apenas
    this.isPushing = false;  // Para pushToFirebase apenas
    this.syncQueue = [];
  }

  /**
   * Inicializar sync service
   */
  async init(firebaseDB, firebaseUser, pin, salt) {
    this.firebaseDB = firebaseDB;
    this.firebaseUser = firebaseUser;
    this.pin = pin;
    this.salt = salt;

  }

  /**
   * PULL: Importar dados do Firebase para Dexie (primeira vez)
   *
   * Verifica se já existe dados locais. Se não, importa tudo do Firebase.
   * Se o UID mudou, LIMPA Dexie e FAZ PULL (novo user logado).
   */
  async pullFromFirebase(forcePull = false) {
    if (!this.firebaseDB || !this.firebaseUser || !this.pin || !this.salt) {
      return;
    }


    try {
      for (const collectionName of COLLECTIONS) {
        // Se forcePull, pula a verificação local
        if (!forcePull) {
          // Verificar se já existe dados locais
          const localItems = await getAllItems(collectionName);

          if (localItems.length > 0) {
            continue;
          }
        } else {
        }

        // Buscar do Firebase
        const firebasePath = `users/${this.firebaseUser.uid}/${collectionName}`;
        const firebaseCollection = collection(this.firebaseDB, firebasePath);
        const snapshot = await getDocs(firebaseCollection);


        // Importar para Dexie
        for (const docSnap of snapshot.docs) {
          const firebaseData = docSnap.data();

          // Firebase pode ter dados encriptados (novos) ou não-encriptados (antigos)
          let item;

          if (firebaseData.encrypted === true && firebaseData.data && firebaseData.iv) {
            // Dados encriptados (novo formato)
            item = await decryptFromFirebase(firebaseData.data, firebaseData.iv, this.pin, this.salt);
          } else {
            // Dados não-encriptados (formato antigo - compatibilidade)
            item = { ...firebaseData };
          }

          // Adicionar metadados de sync
          item.syncStatus = 'synced';
          item.lastModified = item.lastModified || new Date().toISOString();
          item.deleted = false;

          // Guardar no Dexie
          await dexieDB[collectionName].put(item);
        }

      }

    } catch (error) {
      logger.error('[Sync] ❌ Erro no PULL:', error);
      throw error;
    }
  }

  /**
   * PUSH: Enviar dados pendentes do Dexie para Firebase (encriptados)
   */
  async pushToFirebase() {
    if (!this.firebaseDB || !this.firebaseUser || !this.pin || !this.salt) {
      logger.log('[Sync] ⚠️ pushToFirebase: não inicializado');
      return;
    }

    if (this.isPushing) {
      logger.log('[Sync] ⚠️ pushToFirebase: já em curso');
      return;
    }

    this.isPushing = true;
    logger.log('[Sync] 🔄 pushToFirebase INICIADO');

    try {

      let totalPushed = 0;

      for (const collectionName of COLLECTIONS) {
        // Buscar items pendentes
        const pendingItems = await dexieDB[collectionName]
          .where('syncStatus')
          .equals('pending')
          .toArray();

        // LOG: Mostrar TODAS as coleções, mesmo se 0 pending
        logger.log(`[Sync] 📊 ${collectionName}: ${pendingItems.length} pendentes`);

        if (pendingItems.length === 0) {
          continue;
        }

        logger.log(`[Sync] 📤 ${collectionName}: Enviando ${pendingItems.length} items...`);

        for (const item of pendingItems) {
          try {
            const firebasePath = `users/${this.firebaseUser.uid}/${collectionName}`;

            // 🪦 TOMBSTONE: Sempre usar setDoc, nunca deleteDoc
            // Items deletados são marcados como deleted:true no Firebase
            // Isso previne ressurreição quando outros dispositivos fazem sync

            // 🔐 APAGAR APAGA. Antes a lápide continuava a carregar o envelope
            // cifrado (data + iv): o conteúdo do registo apagado ficava no
            // servidor para sempre, e a interface dizia que tinha sido apagado.
            // Agora a lápide guarda só o necessário para não ressuscitar o item
            // noutro dispositivo — o id, a data e a marca de apagado.
            let firebaseData;
            if (item.deleted) {
              firebaseData = {
                encrypted: false,
                lastModified: item.lastModified || new Date().toISOString(),
                deleted: true,
                syncedAt: serverTimestamp()
              };
            } else {
              const { data, iv } = await encryptForFirebase(item, this.pin, this.salt);
              firebaseData = {
                encrypted: true,
                data,
                iv,
                lastModified: item.lastModified || new Date().toISOString(),
                deleted: false,
                syncedAt: serverTimestamp()
              };
            }

            // Salvar no Firebase (mesmo se deleted)
            const docRef = doc(this.firebaseDB, firebasePath, String(item.id));
            await setDoc(docRef, firebaseData);

            if (item.deleted) {
              logger.log(`[Sync] 🪦 Tombstone enviado: ${collectionName}/${item.id}`);
            } else {
              logger.log(`[Sync] ✅ Enviado: ${collectionName}/${item.id}`);
            }

            // Marcar como sincronizado
            await markAsSynced(collectionName, item.id);
            totalPushed++;
          } catch (error) {
            logger.error(`[Sync] ❌ Erro ao sincronizar item ${item.id}:`, error);
          }
        }
      }

      logger.log(`[Sync] ✅ pushToFirebase COMPLETO - ${totalPushed} items enviados`);
      return totalPushed;

    } catch (error) {
      logger.error('[Sync] ❌ Erro no PUSH:', error);
    } finally {
      this.isPushing = false;
    }
  }

  /**
   * Sync completo: PULL + PUSH
   */
  async sync() {
    await this.pullFromFirebase();
    await this.pushToFirebase();
  }

  /**
   * Sincronização completa bidirecional com merge de dados
   * Usa timestamps para resolver conflitos (last-write-wins)
   *
   * @param {Object} options - Opções de sync
   * @param {boolean} options.skipZombies - Se true, ignora items que falham desencriptação (padrão: true)
   * @param {boolean} options.incremental - Se true, sincroniza apenas desde último sync (padrão: true)
   * @param {number} options.maxAge - Idade máxima em dias para sincronizar (padrão: calculado automaticamente se incremental)
   */
  async fullSync(options = {}) {
    const { skipZombies = true, incremental = true, maxAge = null } = options;

    // 🚀 SYNC INCREMENTAL: Usar timestamp EXATO do último sync (não dias!)
    let lastSyncTimestamp = null;
    if (incremental && maxAge === null) {
      try {
        const lastSyncStr = await getMetadata('lastSyncTimestamp');
        if (lastSyncStr) {
          lastSyncTimestamp = lastSyncStr;
          const lastSync = new Date(lastSyncStr);
          logger.log(`[Sync] 🎯 INCREMENTAL: Sincronizando apenas mudanças desde ${lastSync.toLocaleString()}`);
        } else {
          logger.log('[Sync] 🚀 Primeiro sync - sincronizando tudo');
        }
      } catch (error) {
        logger.warn('[Sync] ⚠️ Erro ao calcular incremental, fazendo full sync:', error);
        lastSyncTimestamp = null;
      }
    }

    // Sem cursores (1.ª vez com esta versão) lê-se tudo uma vez: é também o que
    // recupera os registos que tinham ficado perdidos na nuvem.
    let cursors = null;
    try { cursors = await getMetadata(CURSORS_KEY); } catch { /* lê tudo */ }
    if (!cursors) lastSyncTimestamp = null;
    const nextCursors = { ...(cursors || {}) };

    // Fallback para maxAge se especificado manualmente (backward compatibility)
    let effectiveMaxAge = maxAge;

    if (!this.firebaseDB || !this.firebaseUser || !this.pin || !this.salt) {
      throw new Error('Sync não inicializado');
    }

    if (this.isSyncing) {
      throw new Error('Sincronização já em curso');
    }

    this.isSyncing = true;

    try {
      // ✅ PASSO 1: VALIDAR CHAVE COM ITEM DE CONTROLO (CRÍTICO)
      logger.log('[Sync] 🔐 Validando PIN e Salt antes de desencriptar dados...');

      // validateKey agora LANÇA ERRO se validação falhar
      await validateKey(
        this.firebaseDB,
        this.firebaseUser.uid,
        this.pin,
        this.salt
      );

      logger.log('[Sync] ✅ Chave validada! Prosseguindo com sync...');

      if (skipZombies) {
        logger.log('[Sync] 🧟 MODO SKIP ZOMBIES ATIVADO');
        logger.log('[Sync]    Items que falham desencriptação serão IGNORADOS');
        logger.log('[Sync]    Sync vai continuar mesmo com erros\n');
      }

      if (lastSyncTimestamp) {
        logger.log(`[Sync] 📅 Sincronizando apenas mudanças desde: ${lastSyncTimestamp}\n`);
      } else if (effectiveMaxAge) {
        const cutoffDate = new Date();
        cutoffDate.setDate(cutoffDate.getDate() - effectiveMaxAge);
        logger.log(`[Sync] 📅 Sincronizando apenas items desde: ${cutoffDate.toISOString()}\n`);
      }

      // Inicializar circuit breaker e error logger
      // Se skipZombies = true, aumentar limite do circuit breaker para valor alto (basicamente desativa)
      const circuitBreaker = new SyncCircuitBreaker(skipZombies ? 9999 : 5);
      const errorLogger = new SyncErrorLogger();

      let totalMerged = 0;
      let totalPushed = 0;
      let totalPulled = 0;
      let totalSkipped = 0;
      let totalZombies = 0; // Items zombies ignorados
      let totalKept = 0;    // A nuvem trazia versão que não devia ganhar (fica a local)

      // Guardar primeiro item que falhou para análise posterior
      let firstFailedItem = null;

      for (const collectionName of COLLECTIONS) {
        // ⛔ CIRCUIT BREAKER CHECK: Verificar ANTES de processar collection
        if (circuitBreaker.shouldStop()) {
          logger.error(
            `[Sync] ⛔ SYNC COMPLETAMENTE INTERROMPIDO!\n` +
            `Circuit breaker aberto. Parando TODAS as operações.\n` +
            `Coleção atual: ${collectionName}\n` +
            `Verifique PIN e Salt.`
          );
          break; // Sair IMEDIATAMENTE do loop de collections
        }

        // 1. Buscar dados do Firebase (com filtro server-side se effectiveMaxAge definido)
        const firebasePath = `users/${this.firebaseUser.uid}/${collectionName}`;
        const firebaseCollection = collection(this.firebaseDB, firebasePath);

        let snapshot;
        let queryTime;
        const queryStart = performance.now();

        // 🎯 PRIORIDADE 1: Usar timestamp EXATO do último sync (incremental perfeito)
        if (lastSyncTimestamp) {
          const q = query(
            firebaseCollection,
            where('lastModified', '>', lastSyncTimestamp)
          );
          // Duas perguntas: o que CHEGOU à nuvem desde a última leitura, e o que
          // foi feito desde então (aparelhos ainda na versão antiga, que não
          // escrevem `syncedAt`).
          const since = Math.max(0, (cursors[collectionName] || 0) - CURSOR_OVERLAP_MS);
          const arrived = query(firebaseCollection, where('syncedAt', '>', Timestamp.fromMillis(since)));
          const [byArrival, byDate] = await Promise.all([getDocsOnline(arrived), getDocsOnline(q)]);
          const merged = new Map();
          [...byDate.docs, ...byArrival.docs].forEach(d => merged.set(d.id, d));
          snapshot = { docs: [...merged.values()], size: merged.size };
          queryTime = (performance.now() - queryStart).toFixed(0);
          logger.log(`[Sync] 🎯 ${collectionName}: ${snapshot.size} docs baixados em ${queryTime}ms (mudanças desde último sync)`);
        }
        // 🚀 PRIORIDADE 2: Usar maxAge em dias (se especificado manualmente)
        else if (effectiveMaxAge) {
          const cutoffDate = new Date();
          cutoffDate.setDate(cutoffDate.getDate() - effectiveMaxAge);
          const q = query(
            firebaseCollection,
            where('lastModified', '>=', cutoffDate.toISOString())
          );
          snapshot = await getDocsOnline(q);
          queryTime = (performance.now() - queryStart).toFixed(0);
          logger.log(`[Sync] 🚀 ${collectionName}: ${snapshot.size} docs baixados em ${queryTime}ms (últimos ${effectiveMaxAge} dias)`);
        }
        // 📥 PRIORIDADE 3: Primeiro sync = buscar tudo
        else {
          snapshot = await getDocsOnline(firebaseCollection);
          queryTime = (performance.now() - queryStart).toFixed(0);
          logger.log(`[Sync] 📥 ${collectionName}: ${snapshot.size} docs baixados em ${queryTime}ms (TODOS - primeiro sync)`);
        }

        // 0 = ainda nada com hora do servidor (a próxima pergunta apanha tudo o que a tiver).
        nextCursors[collectionName] = snapshot.docs.reduce(
          (max, d) => Math.max(max, cursorMs(d.data().syncedAt)), nextCursors[collectionName] || 0);

        const firebaseItems = new Map();
        const decryptStart = performance.now();

        // Desencriptar documentos (sequencial - mais rápido que paralelo com Web Crypto API)
        for (const docSnap of snapshot.docs) {
          // ⛔ CIRCUIT BREAKER CHECK
          if (circuitBreaker.shouldStop()) {
            logger.error(
              `[Sync] ⛔ Circuit breaker aberto durante processamento!\n` +
              `Coleção: ${collectionName}\n` +
              `PARANDO IMEDIATAMENTE.`
            );
            break;
          }

          try {
            const firebaseData = docSnap.data();

            // Desencriptar
            let item;
            if (firebaseData.encrypted === true && firebaseData.data && firebaseData.iv) {
              item = await decryptFromFirebase(firebaseData.data, firebaseData.iv, this.pin, this.salt);
            } else {
              // Sem payload cifrado: é uma lápide (item apagado, conteúdo removido
              // do servidor) ou um registo antigo em claro. O id vem do documento —
              // sem ele, o Dexie criaria um registo novo com id automático.
              item = { ...firebaseData, id: docSnap.id };
            }
            delete item.syncedAt; // só interessa na nuvem

            item.lastModified = firebaseData.lastModified || item.lastModified || new Date().toISOString();
            firebaseItems.set(docSnap.id, item);

            // ✅ Sucesso
            circuitBreaker.recordSuccess();

          } catch (error) {
            // 🧟 MODO SKIP ZOMBIES: Ignorar SILENCIOSAMENTE
            if (skipZombies) {
              totalZombies++;
              continue;
            }

            // ❌ Erro - registar no logger
            errorLogger.logError(collectionName, docSnap.id, error.name || 'DecryptError');
            totalSkipped++;

            // Guardar primeiro item que falhou
            if (!firstFailedItem) {
              const firebaseData = docSnap.data();
              if (firebaseData.encrypted) {
                firstFailedItem = {
                  collection: collectionName,
                  id: docSnap.id,
                  data: firebaseData.data,
                  iv: firebaseData.iv,
                  error: error.name
                };
              }
            }

            // Circuit breaker
            const shouldStop = circuitBreaker.recordError();
            if (shouldStop) {
              logger.error(
                `[Sync] ⛔ CIRCUIT BREAKER ABERTO!\n` +
                `${circuitBreaker.consecutiveErrors} erros consecutivos.\n` +
                `Item: ${collectionName}/${docSnap.id}\n` +
                `PARANDO SYNC AGORA!`
              );
              break;
            }
          }
        }

        const decryptTime = (performance.now() - decryptStart).toFixed(0);
        if (firebaseItems.size > 0) {
          logger.log(`[Sync] 🔓 ${collectionName}: ${firebaseItems.size} docs desencriptados em ${decryptTime}ms (${(decryptTime / firebaseItems.size).toFixed(1)}ms/doc)`);
        }

        // ⛔ CRITICAL: Se circuit breaker abriu, PARAR TUDO (não processar merge)
        if (circuitBreaker.shouldStop()) {
          logger.error(
            `[Sync] ⛔ SYNC ABORTADO - Circuit breaker aberto.\n` +
            `NÃO vou processar merge de dados locais.\n` +
            `Motivo: Erros sistemáticos de desencriptação.`
          );
          break; // Sair do loop de collections IMEDIATAMENTE
        }

        // 2. Buscar dados locais (com filtro de idade se incremental)
        let localItems = await dexieDB[collectionName].toArray();

        // 🎯 FILTRO LOCAL: Aplicar mesmo filtro que usamos no Firebase
        if (lastSyncTimestamp) {
          // Filtrar por timestamp exato
          const beforeFilter = localItems.length;
          localItems = localItems.filter(item => {
            if (!item.lastModified) return true; // Sem timestamp = incluir
            return item.lastModified > lastSyncTimestamp;
          });

          const filtered = beforeFilter - localItems.length;
          if (filtered > 0) {
            logger.log(`[Sync] 🧹 ${collectionName}: Ignorados ${filtered} items locais já sincronizados (${localItems.length} novos/modificados)`);
          }
        } else if (effectiveMaxAge) {
          // Filtrar por dias (fallback)
          const cutoffDate = new Date();
          cutoffDate.setDate(cutoffDate.getDate() - effectiveMaxAge);

          const beforeFilter = localItems.length;
          localItems = localItems.filter(item => {
            if (!item.lastModified) return true;
            return new Date(item.lastModified) >= cutoffDate;
          });

          const filtered = beforeFilter - localItems.length;
          if (filtered > 0) {
            logger.log(`[Sync] 🧹 ${collectionName}: Ignorados ${filtered} items locais antigos (${localItems.length} recentes)`);
          }
        }

        // 3. Merge: comparar timestamps e manter versão mais recente
        const mergeStart = performance.now();
        for (const localItem of localItems) {
          const itemId = String(localItem.id); // Firebase requires string IDs
          const firebaseItem = firebaseItems.get(itemId);

          try {
            if (!firebaseItem) {
              // Item só existe localmente → PUSH para Firebase
              if (!localItem.deleted) {
                const { data, iv } = await encryptForFirebase(localItem, this.pin, this.salt);
                const firebaseData = {
                  encrypted: true,
                  data,
                  iv,
                  lastModified: localItem.lastModified || new Date().toISOString(),
                  syncedAt: serverTimestamp()
                };
                const docRef = doc(this.firebaseDB, firebasePath, itemId);
                await setDoc(docRef, firebaseData);
                await markAsSynced(collectionName, localItem.id);
                totalPushed++;
              }
            } else {
              // Item existe em ambos → comparar timestamps
              const localTime = new Date(localItem.lastModified || '1970-01-01');
              const firebaseTime = new Date(firebaseItem.lastModified || '1970-01-01');

              const decision = firebaseTime > localTime ? resolveRemote(localItem, firebaseItem) : null;
              if (decision === 'pull') {
                // Firebase mais recente → atualizar local
                firebaseItem.syncStatus = 'synced';
                await dexieDB[collectionName].put(firebaseItem);
                totalPulled++;
              } else if (decision === 'repush') {
                await markForRepush(collectionName, localItem.id);
                totalKept++;
              } else if (decision === 'skip') {
                totalMerged++;
              } else if (localTime > firebaseTime) {
                // Local mais recente → atualizar Firebase.
                // Apagado = lápide sem conteúdo (ver acima): o envelope cifrado
                // do item apagado não fica no servidor.
                let firebaseData;
                if (localItem.deleted) {
                  firebaseData = { encrypted: false, lastModified: localItem.lastModified, deleted: true, syncedAt: serverTimestamp() };
                } else {
                  const { data, iv } = await encryptForFirebase(localItem, this.pin, this.salt);
                  firebaseData = {
                    encrypted: true,
                    data,
                    iv,
                    lastModified: localItem.lastModified,
                    deleted: false,
                    syncedAt: serverTimestamp()
                  };
                }
                const docRef = doc(this.firebaseDB, firebasePath, itemId);
                await setDoc(docRef, firebaseData);
                await markAsSynced(collectionName, localItem.id);
                totalPushed++;
              } else {
                totalMerged++;
              }

              // Remover do Map para saber quais items só existem no Firebase
              firebaseItems.delete(itemId);
            }
          } catch (itemError) {
            logger.error(`[Sync] ❌ Erro ao processar item ${collectionName}/${localItem.id}:`, itemError);
          }
        }

        const mergeTime = (performance.now() - mergeStart).toFixed(0);

        // 4. Items que só existem no Firebase → PULL para local
        const pullStart = performance.now();
        for (const [itemId, firebaseItem] of firebaseItems) {
          // Pode existir cá (no sync incremental os registos locais antigos não
          // entram na lista acima) — então decide-se, não se escreve às cegas.
          const local = await getLocal(collectionName, itemId);
          const decision = resolveRemote(local, firebaseItem);
          if (decision === 'pull') {
            firebaseItem.syncStatus = 'synced';
            // Preservar o flag deleted do Firebase (não forçar false — tombstones devem manter-se)
            await dexieDB[collectionName].put(firebaseItem);
            totalPulled++;
          } else if (decision === 'repush') {
            await markForRepush(collectionName, local.id);
            totalKept++;
          }
        }

        const pullTime = (performance.now() - pullStart).toFixed(0);
        const collectionTotal = (performance.now() - queryStart).toFixed(0);
        logger.log(`[Sync] ⏱️ ${collectionName}: TOTAL ${collectionTotal}ms (query: ${queryTime}ms, decrypt: ${decryptTime}ms, merge: ${mergeTime}ms, pull: ${pullTime}ms)`);
      }

      // Imprimir resumo de erros (apenas uma vez, limpo)
      if (errorLogger.getSummary().totalErrors > 0) {
        errorLogger.printSummary();
      }

      // Verificar se circuit breaker foi ativado
      const breakerSummary = circuitBreaker.getSummary();
      if (breakerSummary.isOpen) {
        logger.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
        logger.log('🔍 EXECUTANDO DIAGNÓSTICO DE SALT...');
        logger.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

        // PASSO 1: DIAGNÓSTICO - Verificar se recuperação é possível
        const diagnosis = await diagnoseSaltSituation(
          this.firebaseDB,
          this.firebaseUser.uid
        );

        logger.log(`\n${diagnosis.message}\n`);

        // Se dados IRRECUPERÁVEIS → avisar e parar
        if (!diagnosis.canRecover) {
          throw new Error(
            `❌ DADOS HISTÓRICOS IRRECUPERÁVEIS!\n\n` +
            `Salt original não encontrado no Firebase.\n` +
            `Sem o salt, é IMPOSSÍVEL desencriptar os dados (AES-GCM).\n\n` +
            `OPÇÕES:\n` +
            `1. Recuperar salt do localStorage do dispositivo original\n` +
            `2. Limpar dados históricos e recomeçar\n` +
            `3. Aceitar perda permanente dos dados\n\n` +
            `Total de items afetados: ~${totalSkipped}`
          );
        }

        // Se PODE ser recuperável → tentar Salt Detective
        if (diagnosis.canRecover === true || diagnosis.canRecover === 'maybe') {
          logger.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
          logger.log('🕵️ EXECUTANDO SALT DETECTIVE...');
          logger.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

          // Analisar conflito
          const conflictAnalysis = await analyzeSaltConflict(
            this.firebaseDB,
            this.firebaseUser.uid,
            this.pin,
            COLLECTIONS
          );

          if (conflictAnalysis.hasConflict || diagnosis.canRecover === 'maybe') {
            // Tentar detectar salt correto com item que falhou
            if (firstFailedItem) {
              logger.log(`🧪 Testando salts com item: ${firstFailedItem.collection}/${firstFailedItem.id}\n`);

              const detection = await detectCorrectSalt(
                this.firebaseDB,
                this.firebaseUser.uid,
                this.pin,
                firstFailedItem
              );

              if (detection.found) {
                logger.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
                logger.log('✅ SALT CORRETO ENCONTRADO!');
                logger.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
                logger.log(`Fonte: ${detection.label}`);
                logger.log(`Local: ${detection.source}\n`);

                throw new Error(
                  `✅ SALT CORRETO IDENTIFICADO!\n\n` +
                  `Fonte: ${detection.label} (${detection.source})\n\n` +
                  `O salt atual é DIFERENTE do que encriptou os dados históricos.\n` +
                  `Sistema detectou o salt correto automaticamente.\n\n` +
                  `PRÓXIMO PASSO:\n` +
                  `Substituir salt em uso pelo salt correto e tentar sync novamente.`
                );
              } else {
                logger.log('\n❌ Nenhum salt conseguiu desencriptar.');
                logger.log('Possíveis causas: PIN incorreto, dados corrompidos, ou salt perdido.\n');
              }
            }
          }
        }

        throw new Error(
          `Sync interrompido por Circuit Breaker!\n` +
          `${breakerSummary.consecutiveErrors} erros consecutivos detectados.\n` +
          `Total de erros: ${breakerSummary.totalErrors}\n` +
          `Verifica PIN e Salt!`
        );
      }

      // Log final com estatísticas
      logger.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
      logger.log('✅ SYNC COMPLETO');
      logger.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
      logger.log(`📤 Pushed:  ${totalPushed}`);
      logger.log(`📥 Pulled:  ${totalPulled}`);
      logger.log(`🔄 Merged:  ${totalMerged}`);
      logger.log(`⏭️  Skipped: ${totalSkipped}`);
      if (totalZombies > 0) {
        logger.log(`🧟 Zombies: ${totalZombies} (ignorados)`);
      }
      logger.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

      // Guardar timestamp do sync bem-sucedido (sempre, incremental ou não)
      // Isto garante que o próximo sync é incremental, mesmo após um full sync
      try {
        // 10 min para trás: os relógios dos aparelhos não batem certo ao
        // segundo; um registo do telemóvel carimbado "antes" do fim deste sync
        // não pode ficar de fora do próximo.
        await setMetadata('lastSyncTimestamp', new Date(Date.now() - 10 * 60 * 1000).toISOString());
        if (!effectiveMaxAge) await setMetadata(CURSORS_KEY, nextCursors);
      } catch (error) {
        logger.warn('[Sync] ⚠️ Erro ao guardar lastSyncTimestamp:', error);
      }

      return {
        success: true,
        pushed: totalPushed,
        pulled: totalPulled,
        merged: totalMerged,
        skipped: totalSkipped,
        zombies: totalZombies,
        kept: totalKept,
        errors: errorLogger.getSummary()
      };

    } catch (error) {
      logger.error('[Sync] ❌ Erro na sincronização completa:', error.message);
      throw error;
    } finally {
      this.isSyncing = false;
    }
  }

  /**
   * Criar item de controlo (deve ser chamado após login bem-sucedido)
   */
  async createControlItem() {
    if (!this.firebaseDB || !this.firebaseUser || !this.pin || !this.salt) {
      logger.warn('[Sync] ⚠️ Não é possível criar item de controlo (não inicializado)');
      return false;
    }

    return await createControlItem(
      this.firebaseDB,
      this.firebaseUser.uid,
      this.pin,
      this.salt
    );
  }

  /**
   * Limpar items zombies (que não conseguem ser desencriptados)
   * ATENÇÃO: Isto vai DELETAR permanentemente items do Firebase!
   *
   * @param {number} maxAge - Deletar items com mais de X dias (padrão: 90). Use 0 para TODOS os items (sem filtro de idade)
   * @param {boolean} dryRun - Se true, apenas lista items sem deletar (padrão: true)
   */
  async cleanZombies(maxAge = 90, dryRun = true) {
    if (!this.firebaseDB || !this.firebaseUser || !this.pin || !this.salt) {
      throw new Error('Sync não inicializado');
    }

    logger.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    logger.log('🧟 LIMPEZA DE ITEMS ZOMBIES');
    logger.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

    if (dryRun) {
      logger.log('🔍 MODO DRY-RUN: Apenas listar, SEM deletar\n');
    } else {
      logger.log('⚠️  MODO ATIVO: Vai DELETAR items do Firebase!\n');
    }

    if (maxAge === 0 || maxAge === null) {
      logger.log(`📅 TODOS OS ITEMS (sem filtro de idade)\n`);
    } else {
      const cutoffDate = new Date();
      cutoffDate.setDate(cutoffDate.getDate() - maxAge);
      logger.log(`📅 Data de corte: ${cutoffDate.toISOString()}`);
      logger.log(`   (items mais antigos que ${maxAge} dias)\n`);
    }

    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - maxAge);

    let totalZombies = 0;
    let totalDeleted = 0;
    const zombiesByCollection = {};

    for (const collectionName of COLLECTIONS) {
      const firebasePath = `users/${this.firebaseUser.uid}/${collectionName}`;
      const firebaseCollection = collection(this.firebaseDB, firebasePath);
      const snapshot = await getDocs(firebaseCollection);

      let collectionZombies = 0;

      for (const docSnap of snapshot.docs) {
        const firebaseData = docSnap.data();

        // Verificar idade (se maxAge foi especificado)
        let shouldCheck = false;
        let itemDate = null;

        if (firebaseData.lastModified) {
          itemDate = new Date(firebaseData.lastModified);

          // Se maxAge é 0 ou null, verificar TODOS os items (sem filtro de idade)
          if (maxAge === 0 || maxAge === null) {
            shouldCheck = true;
          } else if (itemDate < cutoffDate) {
            // Apenas items antigos (> maxAge dias)
            shouldCheck = true;
          }
        } else {
          // Item sem lastModified - sempre verificar
          shouldCheck = true;
        }

        if (shouldCheck) {
          // Tentar desencriptar
          let isZombie = false;

          if (firebaseData.encrypted === true && firebaseData.data && firebaseData.iv) {
            try {
              await decryptFromFirebase(firebaseData.data, firebaseData.iv, this.pin, this.salt);
              // Conseguiu desencriptar - NÃO é zombie
            } catch (error) {
              // Falhou desencriptação - É ZOMBIE!
              isZombie = true;
            }
          }

          if (isZombie) {
            totalZombies++;
            collectionZombies++;

            logger.log(`🧟 Zombie: ${collectionName}/${docSnap.id}`);
            logger.log(`   Data: ${firebaseData.lastModified || 'desconhecida'}`);
            if (itemDate) {
              logger.log(`   Idade: ${Math.floor((Date.now() - itemDate.getTime()) / (1000 * 60 * 60 * 24))} dias`);
            }

            if (!dryRun) {
              // DELETAR do Firebase
              const docRef = doc(this.firebaseDB, firebasePath, docSnap.id);
              await deleteDoc(docRef);
              totalDeleted++;
              logger.log(`   ❌ DELETADO\n`);
            } else {
              logger.log(`   (seria deletado em modo ativo)\n`);
            }
          }
        }
      }

      if (collectionZombies > 0) {
        zombiesByCollection[collectionName] = collectionZombies;
      }
    }

    logger.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    logger.log('📊 RESUMO');
    logger.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    logger.log(`Total de zombies encontrados: ${totalZombies}`);

    if (Object.keys(zombiesByCollection).length > 0) {
      logger.log('\nPor coleção:');
      for (const [col, count] of Object.entries(zombiesByCollection)) {
        logger.log(`  ${col}: ${count}`);
      }
    }

    if (dryRun) {
      logger.log(`\n💡 Para DELETAR permanentemente, execute:`);
      logger.log(`   syncService.cleanZombies(${maxAge}, false)`);
    } else {
      logger.log(`\n❌ Items deletados: ${totalDeleted}`);
      logger.log(`✅ Limpeza concluída!`);
    }
    logger.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

    return {
      totalZombies,
      totalDeleted,
      zombiesByCollection,
      dryRun
    };
  }

  /**
   * Iniciar listeners em tempo real (para mudanças de outros dispositivos)
   */
  startRealtimeSync() {
    if (!this.firebaseDB || !this.firebaseUser) {
      return;
    }

    // Parar listeners existentes
    this.stopRealtimeSync();

    // Criar listener para cada coleção
    for (const collectionName of COLLECTIONS) {
      const firebasePath = `users/${this.firebaseUser.uid}/${collectionName}`;
      const firebaseCollection = collection(this.firebaseDB, firebasePath);

      // Listener em tempo real
      const unsubscribe = onSnapshot(firebaseCollection, async (snapshot) => {
        try {
          for (const change of snapshot.docChanges()) {
            const firebaseData = change.doc.data();
            const itemId = change.doc.id;

            // 🪦 TOMBSTONE: Com tombstones, 'removed' nunca acontece
            // Items deletados vêm como 'added'/'modified' com deleted:true

            if (change.type === 'added' || change.type === 'modified' || change.type === 'removed') {
              // Item novo, modificado, ou removido (legacy) no Firebase
              const localItem = await dexieDB[collectionName].get(itemId);

              // Só atualizar se: (1) não existe localmente OU (2) Firebase é mais recente
              const firebaseTime = new Date(firebaseData.lastModified || '1970-01-01').getTime();
              const localTime = localItem ? new Date(localItem.lastModified || '1970-01-01').getTime() : 0;
              const shouldUpdate = !localItem || firebaseTime > localTime;

              if (shouldUpdate) {
                try {
                  // Desencriptar dados do Firebase
                  let item;
                  if (firebaseData.encrypted === true && firebaseData.data && firebaseData.iv) {
                    item = await decryptFromFirebase(firebaseData.data, firebaseData.iv, this.pin, this.salt);
                  } else {
                    // Lápide (conteúdo já removido do servidor) ou registo antigo em
                    // claro — o id tem de vir do documento.
                    item = { ...firebaseData, id: itemId };
                  }

                  // Adicionar metadados
                  item.syncStatus = 'synced';
                  item.lastModified = firebaseData.lastModified || new Date().toISOString();

                  // 🪦 TOMBSTONE: Respeitar flag deleted do Firebase
                  item.deleted = firebaseData.deleted || false;

                  // Atualizar localmente
                  await dexieDB[collectionName].put(item);

                  if (item.deleted) {
                    logger.log(`[Sync] 🪦 Tombstone recebido: ${collectionName}/${itemId}`);
                  } else {
                    logger.log(`[Sync] ✅ Atualizado de outro dispositivo: ${collectionName}/${itemId}`);
                  }
                } catch (decryptError) {
                  // Ignorar SILENCIOSAMENTE zombies (items antigos não desencriptáveis)
                  // Não fazer log para evitar spam na consola
                }
              }
            }
          }
        } catch (error) {
          logger.error(`[Sync] ❌ Erro no listener de ${collectionName}:`, error);
        }
      });

      this.listeners[collectionName] = unsubscribe;
    }

  }

  /**
   * Parar listeners
   */
  stopRealtimeSync() {
    Object.values(this.listeners).forEach(unsubscribe => unsubscribe());
    this.listeners = {};
  }

  /**
   * Agendar sync automático (a cada X minutos)
   */
  startAutoSync(intervalMinutes = 5) {
    if (this.autoSyncInterval) {
      clearInterval(this.autoSyncInterval);
    }

    this.autoSyncInterval = setInterval(() => {
      this.pushToFirebase(); // Apenas PUSH automático
    }, intervalMinutes * 60 * 1000);

  }

  /**
   * Parar sync automático
   */
  stopAutoSync() {
    if (this.autoSyncInterval) {
      clearInterval(this.autoSyncInterval);
      this.autoSyncInterval = null;
    }
  }

  /**
   * Cleanup
   */
  destroy() {
    this.stopRealtimeSync();
    this.stopAutoSync();
    this.firebaseDB = null;
    this.firebaseUser = null;
    this.pin = null;
    this.salt = null;
  }
}

// Singleton instance
export const syncService = new SyncService();

// Expor globalmente para debug na consola do browser
if (typeof window !== 'undefined') {
  window.syncService = syncService;
  logger.log('[SyncService] Disponível globalmente como window.syncService');
}

export default syncService;
