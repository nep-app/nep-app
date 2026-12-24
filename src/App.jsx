import React, { useState, useEffect, useMemo, lazy, Suspense, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { SelfNotePopup } from './components/SelfNotePopup';
import { LockModeRetired } from './components/LockModeRetired';
import { getFirebaseAuth } from './utils/firebase';
import { getTodayKey, toLocalDatetimeInput, genId, safeToISODate, goalCountsFrom, safeDate, getTodayPT, getDateKeyFromItem, timestampToPT, formatDateTime, formatDateShort, formatDateWithWeekday, formatDateWithWeekdayFull, formatDateRange, subtractDays, getDateDaysAgo, meetsGoal, isKeepGoal, isConsumptionGoal, readTolerance } from './utils/helpers';
import * as analyticsService from './services/analyticsService';
import { exportAndDownloadAll, exportToCSV as exportToCSVNew, downloadCSV, parseImportJSON } from './services/exportService';
import * as Icons from './components/Icons';
import { useData } from './contexts/DataContext';
import { useMetrics } from './contexts/MetricsContext';
import { useUI } from './contexts/UIContext';
import { useAuth } from './contexts/AuthContext';
import { useToast } from './hooks/useToast';
import { customIntentionsFrom } from './components/Intention';
import { useAuth as useFirebaseAuth } from './hooks/useAuth';
import { useReminders } from './hooks/useReminders';
import { AuthScreen } from './components/AuthScreen';
import { useWordForm } from './hooks/useWordForm';
import { applyWordForm } from './constants/emotions';
import { FirebaseLoginScreen } from './components/FirebaseLoginScreen';
import { DataModeSelector } from './components/DataModeSelector';
import { CalculatorDecoy } from './components/CalculatorDecoy';
import { ConfirmModal } from './components/modals/ConfirmModal';
import { getDataMode } from './services/researchService';
import { countConsumptionsOnDate } from './db/localDB';

import { validateSleepHours, validateMoodEnergy, validateText, sanitizeText, MAX_NOTE_LENGTH, MAX_THOUGHT_LENGTH } from './utils/validation';
import { deriveDailyMg, typicalMgPerDose } from './utils/mgDerivation';
import { themeClasses, cn, cx } from './utils/classNames';
import { analyzeMultipleNotes, identifyThemes, getSentimentDescription, getTrendDescription } from './utils/sentimentAnalysis';
import { logger } from './utils/logger';
import { safeLocalStorage } from './utils/storage';

// Lazy load heavy components (reduces initial bundle)
const WellbeingChart = lazy(() => import('./components/WellbeingChart'));

// ⚡ HomeView: IMPORT NORMAL (12.6KB, user SEMPRE visita, boot instantâneo)
import { HomeViewRefactored } from './views/HomeViewRefactored';
import { useDemoPrefs } from './demo/DemoPrefsContext';
import { useSubstances } from './hooks/useSubstances';
import { applyDemoTheme, readAppTheme, subscribeAppTheme } from './demo/themes';
import { cleanEntries, routeFor } from './utils/substances';

// 🔥 Views pesadas: LAZY LOAD (só carrega quando user navega)
// - AnalysesView: 143KB + recharts 243KB = 386KB
// - PatternsView: 92KB + recharts
// - HistoryView, SettingsView: carregam sob demanda
const PatternsView = lazy(() => import('./views/PatternsView').then(module => ({ default: module.PatternsView })));
const AnalysesView = lazy(() => import('./views/AnalysesView').then(module => ({ default: module.AnalysesView })));
const HistoryView = lazy(() => import('./views/HistoryView').then(module => ({ default: module.HistoryView })));
const SettingsView = lazy(() => import('./views/SettingsView').then(module => ({ default: module.SettingsView })));

// Lazy load modals (only load when user opens them)
const DailyLogModal = lazy(() => import('./components/modals/DailyLogModal').then(module => ({ default: module.DailyLogModal })));
const WeighingModal = lazy(() => import('./components/modals/WeighingModal').then(module => ({ default: module.WeighingModal })));
const WellbeingModal = lazy(() => import('./components/modals/WellbeingModal').then(module => ({ default: module.WellbeingModal })));
const EmotionsModal = lazy(() => import('./components/modals/EmotionsModal').then(module => ({ default: module.EmotionsModal })));
const ReflectionModal = lazy(() => import('./components/modals/ReflectionModal').then(module => ({ default: module.ReflectionModal })));
const CycleModal = lazy(() => import('./components/modals/CycleModal').then(module => ({ default: module.CycleModal })));
const GoalModal = lazy(() => import('./components/modals/GoalModal').then(module => ({ default: module.GoalModal })));
const EditConsumptionModal = lazy(() => import('./components/modals/EditConsumptionModal').then(module => ({ default: module.EditConsumptionModal })));
const ThoughtsModal = lazy(() => import('./components/modals/ThoughtsModal').then(module => ({ default: module.ThoughtsModal })));
const LegalModal = lazy(() => import('./components/modals/LegalModal').then(module => ({ default: module.LegalModal })));
const ExportModal = lazy(() => import('./components/modals/ExportModal').then(module => ({ default: module.ExportModal })));

// PWA shortcut: read ?action= once at module load (outside component, avoids closure/mangling issues)
const _pwaAction = new URLSearchParams(window.location.search).get('action');
if (_pwaAction) {
  const _u = new URL(window.location.href);
  _u.searchParams.delete('action');
  window.history.replaceState(null, '', _u.toString());
}

function HarmReductionTracker() {
            const { t } = useTranslation();

            // Initialize Firebase (instância única partilhada — ver utils/firebase.js)
            const firebaseAuth = useMemo(() => getFirebaseAuth(), []);

            const [firebaseUser, setFirebaseUser] = useState(null);
            const [firebaseLoading, setFirebaseLoading] = useState(true);
            const { isAuthenticated: pinAuthenticated, loading: pinLoading, hasAccount, login } = useAuth();
            const [hasPinAccount, setHasPinAccount] = useState(null);
            const [dataModeSet, setDataModeSet] = useState(() => getDataMode() !== null);
            // Modo disfarce: se ligado, a app abre como calculadora até o PIN destrancar.
            const [disguiseUnlocked, setDisguiseUnlocked] = useState(
                () => safeLocalStorage.get('nep_disguise_enabled', false) !== true
            );
            // A calculadora tenta o PIN em silêncio. As tentativas NÃO contam para o
            // bloqueio (repomos o contador de falhas — só o ecrã normal do PIN bloqueia).
            const handleDisguisePin = async (pin) => {
                const savedFails = localStorage.getItem('nep_login_fails');
                let ok = false;
                try { const res = await login(pin); ok = !!(res && res.success); } catch { ok = false; }
                if (!ok) {
                    if (savedFails !== null) localStorage.setItem('nep_login_fails', savedFails);
                    else localStorage.removeItem('nep_login_fails');
                } else {
                    setDisguiseUnlocked(true);
                }
                return ok;
            };

            // 1. Listen to Firebase auth state
            useEffect(() => {
                const unsubscribe = firebaseAuth.onAuthStateChanged((user) => {
                    setFirebaseUser(user);
                    setFirebaseLoading(false);
                });
                return unsubscribe;
            }, [firebaseAuth]);

            // 2. Check if PIN account exists (only when Firebase user exists)
            useEffect(() => {
                const checkPinAccount = async () => {
                    if (firebaseUser && !firebaseLoading) {
                        const exists = await hasAccount();
                        setHasPinAccount(exists);
                    }
                };
                checkPinAccount();
            }, [firebaseUser, firebaseLoading, hasAccount]);

            // Render content based on auth state
            let content;

            // DISFARCE: se ligado e ainda não destrancado, mostra SÓ a calculadora
            // (esconde por completo que existe uma app privada por trás).
            if (!disguiseUnlocked) {
                content = <CalculatorDecoy onPinAttempt={handleDisguisePin} />;
            }
            // LOADING: Firebase auth state checking
            else if (firebaseLoading || pinLoading) {
                content = (
                    <div className="flex items-center justify-center min-h-screen bg-gradient-to-br from-purple-900 via-gray-900 to-blue-900">
                        <div className="text-center">
                            <Icons.RefreshCw className="w-12 h-12 text-purple-400 animate-spin mx-auto mb-4" />
                            <p className="text-purple-300">{t('auth.loading')}</p>
                        </div>
                    </div>
                );
            }
            // STEP 1: NO Firebase user → Show Firebase login
            else if (!firebaseUser) {
                content = <FirebaseLoginScreen auth={firebaseAuth} />;
            }
            // STEP 2: Checking PIN account
            else if (hasPinAccount === null) {
                content = (
                    <div className="flex items-center justify-center min-h-screen bg-gradient-to-br from-purple-900 via-gray-900 to-blue-900">
                        <div className="text-center">
                            <Icons.RefreshCw className="w-12 h-12 text-purple-400 animate-spin mx-auto mb-4" />
                            <p className="text-purple-300">{t('auth.verifyingPIN')}</p>
                        </div>
                    </div>
                );
            }
            // STEP 3: Firebase user exists but not PIN authenticated → Show PIN screen
            else if (!pinAuthenticated) {
                content = <AuthScreen firebaseEmail={firebaseUser.email} onFirebaseLogout={() => firebaseAuth.signOut()} />;
            }
            // STEP 3.5: PIN authenticated but data mode not chosen yet → Show selector
            else if (!dataModeSet) {
                content = <DataModeSelector onSelected={() => setDataModeSet(true)} />;
            }
            // STEP 4: Both Firebase AND PIN authenticated + mode chosen → Show app
            else {
                content = <AuthenticatedApp />;
            }

            return content;
        }

/**
 * AuthenticatedApp - Only renders when user is authenticated with PIN
 * This prevents Firebase/data hooks from running before authentication
 */
export function AuthenticatedApp() {
            // Data and UI contexts
            const { auth, db, user, loading: dataLoading, allDataLoaded, consumptions, allConsumptions, dailyLogs, reflections, wellbeingLogs, cycles, goals, copingStrategies: copingStrategiesData, thoughts, healthLogs, urgeEvents, addConsumption, deleteConsumption, addDailyLog, addReflection, addWellbeingLog, addCycle, updateCycle, deleteCycle, addGoal, updateGoal, deleteGoal, addThought, weighings, addWeighing, addItem, updateItem, deleteItem: deleteItemFromContext, manualSync, forcePushAll, isSyncing, lastSyncTime, loadFullData, fullDataLoaded } = useData();
            // Experiência do modo demo: Início com relógio e cabeçalho leve.
            const { layout: demoLayout } = useDemoPrefs();
            const slimHeader = demoLayout === 'relogio';
            // Com um tema de cores (letra mais larga) o cabeçalho grande ficava
            // enorme: usa-se o compacto também no Início de sempre.
            const appTheme = useSyncExternalStore(subscribeAppTheme, readAppTheme, () => 'riso');
            const compactHeader = slimHeader || appTheme !== 'atual';
            // Substâncias: a "por defeito" vai logo no registo rápido; escolhe-se
            // ao editar o registo (e no "consumo de outra hora").
            const { substances: substanceList, addSubstance, defaultEntries: defaultSubstanceEntries } = useSubstances();

            // Cores escolhidas nas Definições. Só com a app destrancada: ao
            // trancar (PIN/calculadora) este componente sai e as cores voltam
            // às de sempre. No demo quem manda é o selector do próprio demo.
            useEffect(() => {
                let demo = false;
                try { demo = localStorage.getItem('nep_demo') === '1'; } catch { /* sem storage */ }
                if (demo) return undefined;
                applyDemoTheme(readAppTheme());
                return () => applyDemoTheme('atual');
            }, []);
            const { darkMode, showDailyLogModal, setShowDailyLogModal, showWellbeingModal, setShowWellbeingModal, showEmotionsModal, setShowEmotionsModal, showReflectionModal, setShowReflectionModal, showCycleModal, setShowCycleModal, showGoalModal, setShowGoalModal, showEditConsumptionModal, setShowEditConsumptionModal, showThoughtsModal, setShowThoughtsModal, editingConsumption, setEditingConsumption, editingGoal, setEditingGoal, editingCycle, setEditingCycle } = useUI();

            // i18n
            const { t, i18n } = useTranslation();
            const wordForm = useWordForm(); // perdida · perdido · perdide (Definições)

            // Custom hooks
            const { toasts, showToast } = useToast();
            const { handleLogout } = useFirebaseAuth(auth); // Only need logout for settings
            const { notificationsEnabled, requestNotificationPermission, dismissReminder } = useReminders(user, wellbeingLogs, consumptions, cycles, reflections, dailyLogs, showToast, allDataLoaded);

            // Use metrics context for centralized analytics and computations
            const metrics = useMetrics();

            // App error state
            const [appError, setAppError] = useState(null);

            // Confirmação com estilo (substitui window.confirm). Guarda a mensagem
            // e o `resolve` da promessa; os botões resolvem true/false.
            const [confirmDialog, setConfirmDialog] = useState(null);
            const askConfirm = (message) => new Promise((resolve) => setConfirmDialog({ message, resolve }));

            // PWA shortcut: flag to trigger markConsumption after data loads
            const [pendingPwaConsume] = useState(_pwaAction === 'consume');

            // UI Navigation State
            const [currentView, setCurrentView] = useState('home');
            const [timeFilter, setTimeFilter] = useState('all');
            const [patternsPeriod, setPatternsPeriod] = useState('tudo'); // hoje, semana, mes, tudo
            const [patternsPeriodOffset, setPatternsPeriodOffset] = useState(0); // 0 = current, 1 = previous, etc
            const [historyPeriod, setHistoryPeriod] = useState('tudo');
            const [historyPeriodOffset, setHistoryPeriodOffset] = useState(0);
            const [historyTopic, setHistoryTopic] = useState('todos'); // todos, consumo, reflexoes, ciclos, bem-estar, dbt
            // Abrir o Histórico num dia certo (de "há um registo sozinho…").
            const openHistoryDay = (day) => {
                const days = Math.round((new Date(`${getTodayKey()}T12:00:00`) - new Date(`${day}T12:00:00`)) / 86400000);
                setHistoryTopic('todos'); setHistoryPeriod('hoje'); setHistoryPeriodOffset(Math.max(0, days));
                setCurrentView('history'); window.scrollTo(0, 0);
            };
            const [patternView, setPatternView] = useState('dashboard');
            const [patternsSubView, setPatternsSubView] = useState('temporal'); // For patterns tab: temporal, structural, correlations
            const [analysisSubView, setAnalysisSubView] = useState('correlacoes'); // For analyses tab: correlacoes, emocoes, gatilhos, coach

            // Carregar dados históricos quando o utilizador navega para views pesadas
            // loadFullData muda de identidade quando encryptionKey muda (re-login),
            // garantindo que Phase 3 re-corre mesmo que currentView não mude
            useEffect(() => {
                if (['patterns', 'analyses', 'history'].includes(currentView)) {
                    loadFullData();
                }
            }, [currentView, loadFullData]);

            // Regravar a "morada" das notificações em silêncio no arranque.
            // O telemóvel (sobretudo Xiaomi/MIUI) pode trocar a subscrição push por
            // conta própria; sem isto, o token na nuvem ficava morto e os lembretes
            // paravam até a utilizadora reativar à mão. Corre só se as notificações
            // já estiverem ligadas (é um melhor-esforço silencioso).
            useEffect(() => {
                if (!safeLocalStorage.get('nep_push_enabled', false)) return;
                import('./utils/pushNotifications')
                    .then(m => m.refreshPushTokenIfEnabled())
                    .catch(() => {});
            }, []);

            // Pagination States
            const [consumptionsToShow, setConsumptionsToShow] = useState(20);
            const [reflectionsToShow, setReflectionsToShow] = useState(10);
            const [wellbeingToShow, setWellbeingToShow] = useState(14);
            const [cyclesHistoryToShow, setCyclesHistoryToShow] = useState(10);
            const [thoughtsToShow, setThoughtsToShow] = useState(10);
            const [allItemsToShow, setAllItemsToShow] = useState(20); // Para tab "Tudo"

            // Legal Modal State
            const [showLegalModal, setShowLegalModal] = useState(false);
            const [showExportModal, setShowExportModal] = useState(false);
            const [legalDocType, setLegalDocType] = useState(null); // 'license', 'terms', 'governance'

            // Form States
            const [dailyForm, setDailyForm] = useState({ mg: 30, notes: '', date: getTodayKey() });
            // mg/dia DERIVADOS das pesagens (automático). Alimenta o "registar mg".
            // Tem de conhecer os dias "não registei", senão o modal oferecia um mg
            // de um dia que o Histórico e as Análises dizem não ser de confiança —
            // a app a contradizer-se a si própria.
            const derivedDailyMg = React.useMemo(() => {
                const unloggedDates = metrics?.unloggedDates;
                const unsureDates = metrics?.unsureRefillDates;
                const typical = typicalMgPerDose(weighings, consumptions, { unloggedDates, unsureDates });
                return deriveDailyMg(weighings, consumptions, { typical, unloggedDates, unsureDates });
            }, [weighings, consumptions, metrics?.unloggedDates, metrics?.unsureRefillDates]);
            // "Registar mg" = o total que a pessoa calculou (tara e contas feitas
            // por ela) — o mesmo que a balança faz pela app. Quem regista ciclos
            // escolhe DE QUE CICLO é o total (acordar → acordar); quem não regista,
            // escolhe o dia. Os 10 ciclos mais recentes, o atual primeiro.
            const mgCycleOptions = React.useMemo(() => {
                if (!metrics?.mgByCycleMode) return null;
                const wakes = cycles.map(c => new Date(c.timestamp || c.createdAt || c.date).getTime()).filter(ms => !isNaN(ms)).sort((a, b) => a - b);
                const out = [];
                for (let i = wakes.length - 1; i >= 0 && out.length < 10; i--) out.push({ start: wakes[i], end: i + 1 < wakes.length ? wakes[i + 1] : null });
                return out;
            }, [cycles, metrics?.mgByCycleMode]);
            const [wellbeingForm, setWellbeingForm] = useState({ mood: '', energy: '', waterGlasses: 0, exerciseType: '', exerciseDuration: '', napDuration: '', social: false, food: false, emotions: [], symptoms: [], customSymptom: '', notes: '', datetime: '', isAtypical: false, atypicalReason: '' });
            const [emotionsForm, setEmotionsForm] = useState({ datetime: '', emotions: [], notes: '' });
            const [reflectionAnswer, setReflectionAnswer] = useState('');
            const [reflectionDatetime, setReflectionDatetime] = useState('');
            const [cycleForm, setCycleForm] = useState({ bedtime: '', sleep: '', triggers: [], notes: '', createdAt: '' });
            const [goalForm, setGoalForm] = useState({ type: 'reduce_frequency', target: '', period: 'daily' });
            const [thoughtDatetime, setThoughtDatetime] = useState('');
            const [thoughtInitialContent, setThoughtInitialContent] = useState('');

            // Editing states for items that don't use UIContext
            const [editingDailyLog, setEditingDailyLog] = useState(null);
            const [showWeighingModal, setShowWeighingModal] = useState(false);
            const [editingWellbeingLog, setEditingWellbeingLog] = useState(null);
            const [editingReflection, setEditingReflection] = useState(null);
            const [editingThought, setEditingThought] = useState(null);

            // ===== 3. FIREBASE OPERATIONS (CRUD) =====
            const getCurrentCycleIndex = () => {
                if (cycles.length === 0) return 0;
                return cycles.length - 1;
            };

            const currentDbtQuestion = useMemo(() => {
                const questions = i18n.t('dbtQuestions', { returnObjects: true });
                // Rotate by day so the question changes daily (not per cycle)
                const dayNumber = Math.floor(Date.now() / (1000 * 60 * 60 * 24));
                return questions[dayNumber % questions.length];
            }, [i18n.language]);

            const currentReflection = useMemo(() => {
                const questions = i18n.t('reflectiveQuestions', { returnObjects: true });
                const dayNumber = Math.floor(Date.now() / (1000 * 60 * 60 * 24));
                return questions[dayNumber % questions.length];
            }, [i18n.language]);

            // Pergunta da reflexão baseada na data seleccionada (rotação diária)
            const reflectionQuestion = useMemo(() => {
                if (editingReflection) return editingReflection.question;
                const questions = i18n.t('dbtQuestions', { returnObjects: true });
                const baseDate = reflectionDatetime ? new Date(reflectionDatetime) : new Date();
                const dayNumber = Math.floor(baseDate.getTime() / (1000 * 60 * 60 * 24));
                return questions[dayNumber % questions.length];
            }, [editingReflection, reflectionDatetime, i18n.language]);

            // Global error handler
            useEffect(() => {
                const handleError = (event) => {
                    logger.error('Global error:', event.error);
                    setAppError(event.error?.message || 'Erro desconhecido');
                };
                const handleUnhandledRejection = (event) => {
                    logger.error('Unhandled rejection:', event.reason);
                    setAppError(event.reason?.message || 'Erro desconhecido');
                };
                window.addEventListener('error', handleError);
                window.addEventListener('unhandledrejection', handleUnhandledRejection);
                return () => {
                    window.removeEventListener('error', handleError);
                    window.removeEventListener('unhandledrejection', handleUnhandledRejection);
                };
            }, []);

            // Apply dark mode to body (permanent)
            useEffect(() => {
                document.body.classList.add('dark');
            }, []);

            // PWA shortcut: wait for Phase 2 data before calling markConsumption
            // allDataLoaded = true only after Phase 2 finishes (not Phase 1)
            useEffect(() => {
                if (pendingPwaConsume && allDataLoaded) markConsumption();
            // eslint-disable-next-line react-hooks/exhaustive-deps
            }, [pendingPwaConsume, allDataLoaded]);

            // ===== 3. FIREBASE OPERATIONS (CRUD) =====

            // Devolve o id do consumo guardado (ou null se falhou). Com
            // { quiet: true } não mostra o aviso verde: o Início mostra a sua
            // própria barra "Registado · ＋ intenção" no mesmo sítio.
            const markConsumption = async ({ quiet = false } = {}) => {
                try {
                    const now = new Date();
                    const item = { id: genId(), timestamp: now.toISOString(), date: getTodayKey(), notes: '' };
                    if (defaultSubstanceEntries.length) item.substances = defaultSubstanceEntries;
                    // Via habitual da substância (Config → Substâncias), se houver.
                    const route = routeFor(defaultSubstanceEntries, substanceList);
                    if (route) item.route = route;
                    await addConsumption(item);
                    if (!quiet) showToast(t('messages.consumptionSaved'), 'success');
                    return item.id;
                } catch (error) {
                    logger.error('❌ ERRO COMPLETO:', error);
                    logger.error('❌ Mensagem:', error.message);
                    logger.error('❌ Stack:', error.stack);
                    showToast(t('messages.consumptionSaveError'), 'error');
                    return null;
                }
            };

            const deleteItem = async (collectionName, id) => {
                // Confirm before deleting
                const itemNames = {
                    'consumptions': t('messages.deleteConsumption'),
                    'reflections': t('messages.deleteReflection'),
                    'wellbeingLogs': t('messages.deleteWellbeing'),
                    'dailyLogs': t('messages.deleteDailyLog'),
                    'cycles': t('messages.deleteCycle'),
                    'goals': t('messages.deleteGoal'),
                    'thoughts': t('messages.deleteThought')
                };
                const itemName = itemNames[collectionName] || t('messages.deleteItem');

                const confirmed = await askConfirm(t('messages.deleteConfirm', { item: itemName }));
                if (!confirmed) {
                    return;
                }

                try {
                    await deleteItemFromContext(collectionName, id);
                    showToast(t('messages.itemDeleted'), 'success');
                } catch (error) {
                    showToast(t('messages.itemDeleteError'), 'error');
                    logger.error('Erro ao apagar:', error);
                }
            };

            const openEditConsumption = (consumption) => { setEditingConsumption({...consumption}); setShowEditConsumptionModal(true); };

            const openEditCycle = (cycle) => { setEditingCycle({...cycle}); setShowCycleModal(true); };

            const openEditDailyLog = (log) => {
                setEditingDailyLog({...log});
                const dateStr = log.date || safeToISODate(log.timestamp) || getTodayKey();
                // Em que momento o registo está (a mesma regra do mgBySleepCycle):
                // a hora guardada se for do mesmo dia, senão o meio-dia do dia.
                const placed = log.timestamp && safeToISODate(log.timestamp) === dateStr ? new Date(log.timestamp).getTime() : new Date(`${dateStr}T12:00`).getTime();
                const cyc = (mgCycleOptions || []).find(o => placed >= o.start && (o.end == null || placed < o.end));
                // Fora dos ciclos da lista (registo antigo): mostra-se o dia.
                setDailyForm({ mg: log.mg ?? '', notes: log.notes || '', date: dateStr, cycleStart: cyc ? cyc.start : null, otherDay: !cyc && !!mgCycleOptions });
                setShowDailyLogModal(true);
            };

            const openEditWellbeingLog = (w) => {
                setEditingWellbeingLog({...w});
                const datetime = w.timestamp ? toLocalDatetimeInput(w.timestamp) : (w.date ? w.date + 'T12:00' : '');
                setWellbeingForm({
                    mood: w.mood != null ? String(w.mood) : '',
                    energy: w.energy != null ? String(w.energy) : '',
                    waterGlasses: w.waterGlasses || 0,
                    exerciseType: w.exerciseType || '',
                    exerciseDuration: w.exerciseDuration || '',
                    napDuration: w.napDuration || '',
                    social: w.social || false,
                    food: w.food || false,
                    emotions: w.emotions || [],
                    symptoms: w.symptoms || [],
                    customSymptom: w.customSymptom || '',
                    notes: w.notes || '',
                    datetime,
                    isAtypical: w.isAtypical || false,
                    atypicalReason: w.atypicalReason || ''
                });
                setShowWellbeingModal(true);
            };

            const openEditReflection = (r) => {
                setEditingReflection({...r});
                setReflectionAnswer(r.answer || '');
                const datetime = r.timestamp ? toLocalDatetimeInput(r.timestamp) : (r.date ? r.date + 'T12:00' : '');
                setReflectionDatetime(datetime);
                setShowReflectionModal(true);
            };

            const openEditThought = (thought) => {
                setEditingThought({...thought});
                setThoughtInitialContent(thought.content || '');
                const datetime = thought.timestamp ? toLocalDatetimeInput(thought.timestamp) : (thought.date ? thought.date + 'T12:00' : '');
                setThoughtDatetime(datetime);
                setShowThoughtsModal(true);
            };

            // Função para preencher gaps - pré-preenche formulários com a data selecionada e abre o modal correspondente
            const handleFillGap = (type, dateKey) => {
                // dateKey formato: YYYY-MM-DD
                switch (type) {
                    case 'consumption':
                        // Para consumos, não há formulário inicial - abre o modal de edição vazio ou apenas mostra mensagem
                        // Consumos são criados via botão + na home, então aqui podemos apenas navegar para lá
                        showToast(t('messages.consumptionHint'), 'info');
                        break;

                    case 'dailyLog':
                        setDailyForm({ mg: 30, notes: '', date: dateKey });
                        setShowDailyLogModal(true);
                        break;

                    case 'cycle':
                        // Para ciclos, o createdAt deve ser um datetime. Usamos o início do dia selecionado.
                        const cycleDate = new Date(dateKey + 'T08:00'); // 8h da manhã por defeito
                        const cycleDatetimeStr = toLocalDatetimeInput(cycleDate); // YYYY-MM-DDTHH:mm
                        setCycleForm({ bedtime: '', sleep: '', triggers: [], notes: '', createdAt: cycleDatetimeStr });
                        setShowCycleModal(true);
                        break;

                    case 'wellbeing':
                        // Para wellbeing (estado), o datetime deve ser completo
                        const wbDate = new Date(dateKey + 'T12:00'); // meio-dia por defeito
                        const wbDatetimeStr = toLocalDatetimeInput(wbDate); // YYYY-MM-DDTHH:mm
                        setWellbeingForm({ mood: '', energy: '', waterGlasses: 0, exerciseType: '',
                        exerciseDuration: '', napDuration: '', social: false, food: false, emotions: [], symptoms: [], customSymptom: '', notes: '', datetime: wbDatetimeStr, isAtypical: false, atypicalReason: '' });
                        setShowWellbeingModal(true);
                        break;

                    case 'emotions':
                        // Para emoções, pré-preencher datetime com a data selecionada
                        const emDate = new Date(dateKey + 'T12:00'); // meio-dia por defeito
                        const emDatetimeStr = toLocalDatetimeInput(emDate); // YYYY-MM-DDTHH:mm
                        setEmotionsForm({ datetime: emDatetimeStr, emotions: [], notes: '' });
                        setShowEmotionsModal(true);
                        break;

                    case 'reflection':
                        // Para reflexão DBT, pré-preencher datetime com a data selecionada
                        const reflDate = new Date(dateKey + 'T12:00'); // meio-dia por defeito
                        const reflDatetimeStr = toLocalDatetimeInput(reflDate); // YYYY-MM-DDTHH:mm
                        setReflectionDatetime(reflDatetimeStr);
                        setShowReflectionModal(true);
                        break;

                    case 'thought':
                        // Para pensamentos, pré-preencher datetime com a data selecionada
                        const thDate = new Date(dateKey + 'T12:00'); // meio-dia por defeito
                        const thDatetimeStr = toLocalDatetimeInput(thDate); // YYYY-MM-DDTHH:mm
                        setThoughtDatetime(thDatetimeStr);
                        setShowThoughtsModal(true);
                        break;

                    default:
                        break;
                }
            };

            const saveEditedConsumption = async () => {
                if (!editingConsumption) return;

                try {
                    const edited = { ...editingConsumption };
                    if (Array.isArray(edited.substances)) edited.substances = cleanEntries(edited.substances);
                    await updateItem('consumptions', edited.id, edited);
                    setShowEditConsumptionModal(false);
                    setEditingConsumption(null);
                    showToast(t('messages.consumptionEdited'), 'success');
                } catch (error) {
                    showToast(t('messages.consumptionEditError'), 'error');
                    logger.error('Erro ao editar:', error);
                }
            };

            const saveWeighing = async (record) => {
                try {
                    await addWeighing({ id: genId(), ...record });
                    setShowWeighingModal(false);
                    showToast(t('weighing.saved'), 'success');
                } catch (error) {
                    showToast(t('weighing.saveError'), 'error');
                    logger.error(error);
                }
            };

            // Marca "não pesei" para o dia escolhido no "Registar mg" (sem abrir o
            // modal de pesagem). NÃO fecha o modal — a dica de mg atualiza-se logo.
            const markNotWeighedForDay = async (date) => {
                try {
                    const d = date || getTodayKey();
                    const timestamp = new Date(d + 'T12:00:00').toISOString();
                    await addWeighing({ id: genId(), timestamp, date: d, notWeighed: true });
                    showToast(t('weighing.markedNotWeighedDay'), 'success');
                } catch (error) {
                    showToast(t('weighing.saveError'), 'error');
                    logger.error(error);
                }
            };

            const submitDailyLog = async () => {
                try {
                    if (editingDailyLog) {
                        await updateItem('dailyLogs', editingDailyLog.id, {
                            mg: dailyForm.mg !== '' ? parseFloat(dailyForm.mg) : null,
                            notes: sanitizeText(dailyForm.notes),
                            date: dailyForm.cycleStart && !dailyForm.otherDay ? safeToISODate(dailyForm.cycleStart) : dailyForm.date,
                            ...(dailyForm.cycleStart && !dailyForm.otherDay ? { timestamp: new Date(dailyForm.cycleStart + 60000).toISOString() }
                                : dailyForm.otherDay ? { timestamp: new Date(`${dailyForm.date}T12:00`).toISOString() } : {})
                        });
                        setEditingDailyLog(null);
                        setDailyForm({ mg: 30, notes: '', date: getTodayKey(), cycleStart: null, otherDay: false });
                        setShowDailyLogModal(false);
                        showToast(t('messages.dailyLogSaved'), 'success');
                        return;
                    }

                    // Com ciclos: o total é DO CICLO escolhido (por defeito, o atual) —
                    // guarda-se 1 minuto depois de acordar, para cair nesse ciclo.
                    // Sem ciclos: o dia escolhido (hoje → agora; outro dia → meio-dia).
                    // "Outro dia mais antigo": o dia escolhido ao meio-dia (cai no ciclo desse dia).
                    const cycleStart = mgCycleOptions && mgCycleOptions.length && !dailyForm.otherDay ? (dailyForm.cycleStart || mgCycleOptions[0].start) : null;
                    const selectedDate = cycleStart ? safeToISODate(cycleStart) : (dailyForm.date || getTodayKey());
                    const timestamp = cycleStart ? new Date(cycleStart + 60000).toISOString()
                        : selectedDate === getTodayKey() ? new Date().toISOString() : new Date(`${selectedDate}T12:00`).toISOString();

                    // Contar consumos do dia SELECIONADO pelas DUAS vias e ficar
                    // com a maior. Nenhuma das duas consegue contar a mais:
                    //  - a memória conta a menos para dias fora da janela já
                    //    carregada (fases 2/3 trazem o histórico aos poucos) — foi
                    //    isto que pôs 23 registos de junho/julho a `times: 0`;
                    //  - a base conta a menos no modo demonstração, onde os dados
                    //    vivem só em memória.
                    const emMemoria = consumptions.filter(c => c.date === selectedDate).length;
                    const naBase = await countConsumptionsOnDate(selectedDate);
                    const timesCount = naBase == null ? emMemoria : Math.max(emMemoria, naBase);

                    const item = {
                        id: genId(),
                        date: selectedDate,
                        timestamp: timestamp,
                        times: timesCount,
                        mg: dailyForm.mg !== '' ? parseFloat(dailyForm.mg) : null,
                        notes: sanitizeText(dailyForm.notes)
                    };
                    await addDailyLog(item);
                    setDailyForm({ mg: 30, notes: '', date: getTodayKey(), cycleStart: null, otherDay: false });
                    setShowDailyLogModal(false);
                    showToast(t('messages.dailyLogSaved'), 'success');
                } catch (error) {
                    showToast(t('messages.dailyLogSaveError'), 'error');
                    logger.error(error);
                }
            };

            // Função de migração para corrigir o campo "times" nos dailyLogs antigos
            const fixDailyLogsTimes = async () => {
                try {
                    let fixed = 0;
                    let errors = 0;

                    for (const log of dailyLogs) {
                        try {
                            // Contar na BASE, não em memória. Antes, esta migração
                            // corria 2 segundos após o arranque, quando só os últimos
                            // 7 dias estavam carregados — e ESCREVIA o que contasse.
                            // Ou seja: a função que existe para corrigir o `times`
                            // podia pôr a zero o histórico todo, e marcar-se como
                            // feita a seguir.
                            const naBase = await countConsumptionsOnDate(log.date);
                            if (naBase == null) continue; // não sei → não escrevo
                            const correctTimes = Math.max(
                                consumptions.filter(c => c.date === log.date).length,
                                naBase
                            );

                            // Se o times estiver errado, corrigir
                            if (log.times !== correctTimes) {
                                // Usar updateItem para atualizar Dexie + Firebase + React state
                                await updateItem('dailyLogs', log.id, { times: correctTimes });
                                fixed++;
                                logger.info(`Fixed dailyLog ${log.id}: ${log.times} -> ${correctTimes}`);
                            }
                        } catch (error) {
                            logger.error(`Error fixing dailyLog ${log.id}:`, error);
                            errors++;
                        }
                    }

                    // Marcar migração como completa
                    localStorage.setItem('dailyLogsMigrationV2', 'done');

                    if (fixed > 0) {
                        showToast(t('messages.mgFixed', { count: fixed }), 'success');
                        logger.info(`Migration completed: ${fixed} records fixed, ${errors} errors`);
                    }
                } catch (error) {
                    logger.error('Migration error:', error);
                }
            };

            // Executar migração automaticamente uma vez
            useEffect(() => {
                // V2: a V1 contava em memória e podia gravar zeros. Esta corre de
                // novo, já a ler da base, e repara os registos que ficaram errados.
                const migrationDone = localStorage.getItem('dailyLogsMigrationV2');

                if (!migrationDone && user && fullDataLoaded && dailyLogs.length > 0) {
                    // Esperar 2 segundos após carregar para não interferir com a UI
                    const timer = setTimeout(() => {
                        fixDailyLogsTimes();
                    }, 2000);

                    return () => clearTimeout(timer);
                }
            }, [user, fullDataLoaded, dailyLogs.length]);

            const submitWellbeing = async () => {
                try {

                    // Validate mood
                    if (wellbeingForm.mood !== '') {
                        const moodValidation = validateMoodEnergy(wellbeingForm.mood);
                        if (!moodValidation.valid) {
                            showToast('✗ ' + moodValidation.error, 'error');
                            return;
                        }
                    }

                    // Validate energy
                    if (wellbeingForm.energy !== '') {
                        const energyValidation = validateMoodEnergy(wellbeingForm.energy);
                        if (!energyValidation.valid) {
                            showToast('✗ ' + energyValidation.error, 'error');
                            return;
                        }
                    }

                    // Validate and sanitize notes
                    const notesValidation = validateText(wellbeingForm.notes, MAX_NOTE_LENGTH);
                    if (!notesValidation.valid) {
                        showToast('✗ ' + notesValidation.error, 'error');
                        return;
                    }

                    // Parse datetime or use current timestamp
                    let timestamp = new Date().toISOString();
                    let date = getTodayKey();
                    if (wellbeingForm.datetime) {
                        const selectedDate = new Date(wellbeingForm.datetime);
                        timestamp = selectedDate.toISOString();
                        const year = selectedDate.getFullYear();
                        const month = String(selectedDate.getMonth() + 1).padStart(2, '0');
                        const day = String(selectedDate.getDate()).padStart(2, '0');
                        date = `${year}-${month}-${day}`;
                    }

                    const updatedFields = {
                        date: date,
                        timestamp: timestamp,
                        mood: wellbeingForm.mood !== '' ? parseInt(wellbeingForm.mood) : null,
                        energy: wellbeingForm.energy !== '' ? parseInt(wellbeingForm.energy) : null,
                        waterGlasses: wellbeingForm.waterGlasses,
                        exerciseType: sanitizeText((wellbeingForm.exerciseType || '').trim().toLowerCase()) || null,
                        exerciseDuration: wellbeingForm.exerciseDuration !== '' ? parseInt(wellbeingForm.exerciseDuration) : null,
                        napDuration: wellbeingForm.napDuration !== '' ? parseInt(wellbeingForm.napDuration) : null,
                        social: wellbeingForm.social,
                        food: wellbeingForm.food,
                        emotions: wellbeingForm.emotions,
                        symptoms: (wellbeingForm.symptoms || []).map(s => s.trim().toLowerCase()).filter(Boolean),
                        customSymptom: sanitizeText((wellbeingForm.customSymptom || '').trim().toLowerCase()),
                        notes: sanitizeText(wellbeingForm.notes),
                        isAtypical: wellbeingForm.isAtypical || false,
                        atypicalReason: sanitizeText(wellbeingForm.atypicalReason || '')
                    };

                    if (editingWellbeingLog) {
                        await updateItem('wellbeingLogs', editingWellbeingLog.id, updatedFields);
                        setEditingWellbeingLog(null);
                    } else {
                        await addWellbeingLog({ id: genId(), ...updatedFields });
                    }
                    setWellbeingForm({ mood: '', energy: '', waterGlasses: 0, exerciseType: '',
                        exerciseDuration: '', napDuration: '', social: false, food: false, emotions: [], symptoms: [], customSymptom: '', notes: '', datetime: '', isAtypical: false, atypicalReason: '' });
                    setShowWellbeingModal(false);

                    // Reset wellbeing-consumption reminder so it can trigger again at next 2 consumptions
                    if (dismissReminder && !editingWellbeingLog) {
                        const dismissed = JSON.parse(localStorage.getItem('reminderDismissed') || '{}');
                        delete dismissed['wellbeing-consumption'];
                        localStorage.setItem('reminderDismissed', JSON.stringify(dismissed));
                    }

                    showToast(t('messages.wellbeingSaved'), 'success');
                } catch (error) {
                    logger.error('❌ ERRO COMPLETO:', error);
                    logger.error('❌ Mensagem:', error.message);
                    logger.error('❌ Stack:', error.stack);
                    showToast(t('messages.wellbeingSaveError'), 'error');
                }
            };

            const submitEmotions = async () => {
                try {
                    // Validate notes
                    const notesValidation = validateText(emotionsForm.notes, MAX_NOTE_LENGTH);
                    if (!notesValidation.valid) {
                        showToast('✗ ' + notesValidation.error, 'error');
                        return;
                    }

                    // Check if at least one emotion is selected
                    if (emotionsForm.emotions.length === 0) {
                        showToast(t('messages.emotionRequired'), 'error');
                        return;
                    }

                    // Parse datetime or use current timestamp
                    let timestamp = new Date().toISOString();
                    let date = getTodayKey();
                    if (emotionsForm.datetime) {
                        const selectedDate = new Date(emotionsForm.datetime);
                        timestamp = selectedDate.toISOString();
                        const year = selectedDate.getFullYear();
                        const month = String(selectedDate.getMonth() + 1).padStart(2, '0');
                        const day = String(selectedDate.getDate()).padStart(2, '0');
                        date = `${year}-${month}-${day}`;
                    }

                    const item = {
                        id: genId(),
                        date: date,
                        timestamp: timestamp,
                        mood: null,
                        energy: null,
                        waterGlasses: 0,
                        exerciseType: '',
                        exerciseDuration: '',
                        social: false,
                        food: false,
                        emotions: emotionsForm.emotions,
                        notes: sanitizeText(emotionsForm.notes)
                    };
                    await addWellbeingLog(item);
                    setEmotionsForm({ datetime: '', emotions: [], notes: '' });
                    setShowEmotionsModal(false);
                    showToast(t('messages.emotionsSaved'), 'success');
                } catch (error) {
                    logger.error('❌ ERRO ao guardar emoções:', error);
                    showToast(t('messages.emotionsSaveError'), 'error');
                }
            };

            const submitReflection = async () => {
                try {
                    // Se reflectionDatetime estiver preenchido, usar essa data; senão usar hoje
                    let timestamp, dateKey;
                    if (reflectionDatetime) {
                        const selectedDate = new Date(reflectionDatetime);
                        timestamp = selectedDate.toISOString();
                        dateKey = `${selectedDate.getFullYear()}-${String(selectedDate.getMonth()+1).padStart(2,'0')}-${String(selectedDate.getDate()).padStart(2,'0')}`;
                    } else {
                        timestamp = new Date().toISOString();
                        dateKey = getTodayKey();
                    }

                    if (editingReflection) {
                        await updateItem('reflections', editingReflection.id, { date: dateKey, timestamp, answer: sanitizeText(reflectionAnswer) });
                        setEditingReflection(null);
                    } else {
                        const item = { id: genId(), date: dateKey, timestamp, question: reflectionQuestion, answer: sanitizeText(reflectionAnswer) };
                        await addReflection(item);
                    }
                    setReflectionAnswer('');
                    setReflectionDatetime('');
                    setShowReflectionModal(false);
                    showToast(t('messages.reflectionSaved'), 'success');
                } catch (error) {
                    showToast(t('messages.reflectionSaveError'), 'error');
                    logger.error(error);
                }
            };

            const submitThoughts = async (thoughtsText) => {
                try {
                    // Validate and sanitize thoughts
                    const thoughtsValidation = validateText(thoughtsText, MAX_THOUGHT_LENGTH);
                    if (!thoughtsValidation.valid) {
                        showToast('✗ ' + thoughtsValidation.error, 'error');
                        return;
                    }

                    // Se thoughtDatetime estiver preenchido, usar essa data; senão usar hoje
                    let timestamp, dateKey;
                    if (thoughtDatetime) {
                        const selectedDate = new Date(thoughtDatetime);
                        timestamp = selectedDate.toISOString();
                        dateKey = `${selectedDate.getFullYear()}-${String(selectedDate.getMonth()+1).padStart(2,'0')}-${String(selectedDate.getDate()).padStart(2,'0')}`;
                    } else {
                        timestamp = new Date().toISOString();
                        dateKey = getTodayKey();
                    }

                    if (editingThought) {
                        await updateItem('thoughts', editingThought.id, { date: dateKey, timestamp, content: sanitizeText(thoughtsText) });
                        setEditingThought(null);
                        setThoughtInitialContent('');
                    } else {
                        const item = { id: genId(), date: dateKey, timestamp, content: sanitizeText(thoughtsText) };
                        await addThought(item);
                    }
                    setThoughtDatetime('');
                    setShowThoughtsModal(false);
                    showToast(t('messages.thoughtSaved'), 'success');
                } catch (error) {
                    showToast(t('messages.thoughtSaveError'), 'error');
                    logger.error(error);
                }
            };

            // Campo vazio = não se sabe (fica null e o ciclo não guarda `sleep`).
            // 0 = "não dormi", que é uma medição e tem de ser guardada como tal.
            const parseSleepField = (v) => {
                if (v === '' || v == null) return null;
                const n = parseFloat(v);
                return isNaN(n) ? null : n;
            };

            const submitCycle = async () => {
                try {
                    if (editingCycle) {
                        // UPDATE: Atualizar ciclo existente
                        // ⚠️ ZERO NÃO É VAZIO. A condição era `cycleForm.sleep && ...`,
                        // que só funcionava com '0' por acaso (string '0' é truthy).
                        // Explícito, porque "não dormi" tem de chegar à base como 0.
                        const sleepValueEdit = parseSleepField(cycleForm.sleep);

                        // A hora de acordar (createdAt) também se edita. Antes não era
                        // gravada ao editar: mudava-se no formulário e ficava a antiga.
                        const editedWake = cycleForm.createdAt ? new Date(cycleForm.createdAt) : null;
                        const wakeFields = editedWake && !isNaN(editedWake.getTime())
                            ? { timestamp: editedWake.toISOString(), date: safeToISODate(editedWake) }
                            : {};
                        const updatedData = {
                            bedtime: cycleForm.bedtime,
                            triggers: cycleForm.triggers,
                            notes: sanitizeText(cycleForm.notes),
                            ...(sleepValueEdit !== null ? { sleep: sleepValueEdit } : {}),
                            ...wakeFields
                        };
                        await updateCycle(editingCycle.id, updatedData);
                        setEditingCycle(null);
                        showToast(t('messages.cycleUpdated'), 'success');
                    } else {
                        // CREATE: Criar novo ciclo
                        // Se createdAt foi fornecido, usar esse; senão usar agora
                        const customDateTime = cycleForm.createdAt ? new Date(cycleForm.createdAt) : new Date();
                        const timestampISO = customDateTime.toISOString();
                        const dateKey = (() => { const d = new Date(timestampISO); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; })(); // YYYY-MM-DD local

                        const sleepValue = parseSleepField(cycleForm.sleep);

                        const item = {
                            id: genId(),
                            timestamp: timestampISO,
                            date: dateKey,
                            bedtime: cycleForm.bedtime,
                            triggers: cycleForm.triggers,
                            notes: sanitizeText(cycleForm.notes),
                            // Converter sleep para número (se tiver valor)
                            ...(sleepValue !== null ? { sleep: sleepValue } : {})
                        };
                        await addCycle(item);
                        // "Como acordaste?" (opcional, no ciclo novo): grava também um
                        // registo de bem-estar à hora de acordar, para contar onde o
                        // bem-estar conta (Análises, Sinais…). Só se a pessoa tocou.
                        const wm = cycleForm.wakeMood !== '' && cycleForm.wakeMood != null ? parseInt(cycleForm.wakeMood) : null;
                        const we = cycleForm.wakeEnergy !== '' && cycleForm.wakeEnergy != null ? parseInt(cycleForm.wakeEnergy) : null;
                        if (Number.isFinite(wm) || Number.isFinite(we)) {
                            await addWellbeingLog({
                                id: genId(), date: dateKey, timestamp: timestampISO,
                                mood: Number.isFinite(wm) ? wm : null, energy: Number.isFinite(we) ? we : null,
                                waterGlasses: 0, exerciseType: null, exerciseDuration: null, napDuration: null,
                                social: false, food: false, emotions: [], symptoms: [], customSymptom: '', notes: '',
                                isAtypical: false, atypicalReason: '', source: 'wake',
                            });
                        }
                        showToast(t('messages.cycleCreated'), 'success');
                    }

                    setCycleForm({ bedtime: '', sleep: '', triggers: [], notes: '', createdAt: '' });
                    setShowCycleModal(false);
                } catch (error) {
                    showToast(t('messages.cycleError', { action: t(editingCycle ? 'messages.cycleActionUpdate' : 'messages.cycleActionCreate') }), 'error');
                    logger.error(error);
                }
            };

            const submitGoal = async () => {
                try {
                    const target = goalForm.type.includes('delay') || goalForm.type.includes('limit') || goalForm.type.includes('bedtime') ? goalForm.target : parseFloat(goalForm.target);
                    const todayKey = getTodayKey();
                    // Mudar o valor de uma meta NÃO reescreve o passado: o alvo antigo
                    // fica em targetHistory com as datas em que valeu, e o novo conta a
                    // partir de countsFrom (por defeito hoje; a pessoa pode escolher).
                    // Metas de MANTER: a margem ±Y vai com o alvo (e para o histórico
                    // também — mudar só a margem também não reescreve o passado).
                    const keep = isKeepGoal(goalForm.type);
                    const tolerance = keep ? readTolerance(goalForm.tolerance) : undefined;
                    // "Surfar o impulso" meta a meta: só se grava se estiver escolhido
                    // (undefined numa meta antiga = continua como sempre funcionou).
                    const extra = {};
                    if (keep) extra.tolerance = tolerance;
                    if (isConsumptionGoal(goalForm.type) && goalForm.offerUrge !== undefined) extra.offerUrge = !!goalForm.offerUrge;
                    const withHistory = (old, newTarget, countsFrom) => {
                        const oldFrom = goalCountsFrom(old);
                        const from = countsFrom || todayKey;
                        const history = [...(old.targetHistory || [])];
                        const tolChanged = keep && readTolerance(old.tolerance) !== tolerance;
                        if ((String(old.target) !== String(newTarget) || tolChanged) && oldFrom && from > oldFrom) {
                            const to = safeToISODate(new Date(new Date(`${from}T12:00:00`).getTime() - 86400000));
                            history.push(keep ? { target: old.target, tolerance: readTolerance(old.tolerance), from: oldFrom, to } : { target: old.target, from: oldFrom, to });
                        }
                        return { type: goalForm.type, target: newTarget, countsFrom: from, targetHistory: history.filter(h => h.from < from), ...extra };
                    };

                    if (editingGoal) {
                        await updateGoal(editingGoal.id, withHistory(editingGoal, target, goalForm.countsFrom));
                        setEditingGoal(null);
                        showToast(t('messages.goalUpdated'), 'success');
                    } else {
                        // Check if goal of this type already exists
                        const existingGoal = goals.find(g => g.type === goalForm.type);

                        if (existingGoal) {
                            // Replace existing goal (o valor antigo fica no histórico)
                            await updateGoal(existingGoal.id, withHistory(existingGoal, target, todayKey));
                            showToast(t('messages.goalReplaced'), 'success');
                        } else {
                            // Create new goal
                            const item = { id: genId(), type: goalForm.type, target, createdAt: new Date().toISOString(), countsFrom: todayKey, completed: false, ...extra };
                            await addGoal(item);
                            showToast(t('messages.goalCreated'), 'success');
                        }
                    }

                    setGoalForm({ type: 'reduce_frequency', target: '', period: 'daily' });
                    setShowGoalModal(false);
                } catch (error) {
                    showToast(t('messages.goalError', { action: t(editingGoal ? 'messages.goalActionUpdate' : 'messages.goalActionCreate') }), 'error');
                    logger.error(error);
                }
            };

            // ===== 5. DATA PROCESSING & ANALYTICS =====
            // NOTE: All analytics metrics are now provided by MetricsContext (via useMetrics hook)
            // Available metrics: intervalStats, lastInterval, todayConsumptions, streaks,
            //                    temporalCorrelations, bidirectionalAnalysis, timeSinceLastConsumption,
            //                    last7Days, avgFrequencyLast7Days, getGoalProgress

            // Date range and filtering functions from analytics service
            const getDateRangeForPeriod = (period, offset = 0) => analyticsService.getDateRangeForPeriod(period, offset);
            const filterByDateRange = (items, dateRange, dateField = 'timestamp') => analyticsService.filterByDateRange(items, dateRange, dateField);
            const getPeriodLabel = (period, offset) => analyticsService.getPeriodLabel(period, offset);
            const excludeToday = (items, dateField = 'date') => analyticsService.excludeToday(items, dateField);

            // REMOVED: getLast7Days - now in MetricsContext as metrics.last7Days
            // REMOVED: getAvgFrequencyLast7Days - now in MetricsContext as metrics.avgFrequencyLast7Days
            // REMOVED: getGoalProgress - now in MetricsContext as metrics.getGoalProgress(goal)
            // REMOVED: getTimeSinceLastConsumption - now in MetricsContext as metrics.timeSinceLastConsumption

            // Export functions using new service
            const exportToCSV = () => {
                const allData = {
                    consumptions: allConsumptions || consumptions, // todos, não só os da principal
                    cycles,
                    dailyLogs,
                    wellbeingLogs,
                    reflections,
                    thoughts,
                    goals
                };
                const csvString = exportToCSVNew(allData);
                downloadCSV(csvString);
                showToast(t('messages.csvExported'), 'success');
            };

            const exportToJSON = () => {
                // ⚠️ TODAS as coleções de dados. Faltavam as PESAGENS (a principal
                // fonte de mg desde que existem), os registos de saúde e o "surfar
                // o impulso" — os backups pareciam completos e tinham meses sem
                // uma única dose. Ao criar uma tabela nova, acrescentar aqui e em
                // EXPORTED_COLLECTIONS (services/exportService.js).
                const allData = {
                    consumptions: allConsumptions || consumptions, // todos, não só os da principal
                    cycles,
                    dailyLogs,
                    weighings,
                    wellbeingLogs,
                    reflections,
                    thoughts,
                    goals,
                    urgeEvents,
                    substances: substanceList,
                    healthLogs,
                    copingStrategies: copingStrategiesData || [],
                };
                const result = exportAndDownloadAll(allData);
                showToast(t('messages.backupCreated', { count: result.totalRecords }), 'success');
            };

            // Importar (restaurar) um backup JSON. NÃO apaga nada: cada registo é
            // adicionado ou atualizado por id (reimportar o mesmo ficheiro não
            // duplica). Encripta e sincroniza pelos mesmos caminhos dos registos
            // normais. Devolve o número de registos importados.
            const importFromJSON = async (file) => {
                // ⚠️ Tem de cobrir as MESMAS coleções que o export. Um backup que
                // exporta mais do que consegue restaurar é tão inútil como um que
                // não exporta: faltavam aqui as pesagens, os registos de saúde, o
                // "surfar o impulso" e as estratégias de coping — os registos
                // passavam despercebidos no ficheiro e eram ignorados ao restaurar.
                const addByCollection = {
                    consumptions: addConsumption,
                    cycles: addCycle,
                    dailyLogs: addDailyLog,
                    weighings: addWeighing,
                    wellbeingLogs: addWellbeingLog,
                    reflections: addReflection,
                    thoughts: addThought,
                    goals: addGoal,
                    urgeEvents: (item) => addItem('urgeEvents', item),
                    substances: (item) => addItem('substances', item),
                    healthLogs: (item) => addItem('healthLogs', item),
                    copingStrategies: (item) => addItem('copingStrategies', item),
                };
                try {
                    const text = await file.text();
                    const { collections, total } = parseImportJSON(text);
                    let imported = 0;
                    for (const [name, items] of Object.entries(collections)) {
                        const add = addByCollection[name];
                        if (!add) continue;
                        for (const item of items) {
                            try { await add(item); imported++; }
                            catch (e) { logger.error('[Import] Falha num registo:', e); }
                        }
                    }
                    showToast(t('messages.importSuccess', { count: imported, total }), 'success');
                } catch (e) {
                    const key = e?.message === 'NO_RECORDS' ? 'messages.importEmpty'
                        : e?.message === 'INVALID_JSON' ? 'messages.importInvalid'
                        : 'messages.importError';
                    showToast(t(key), 'error');
                    logger.error('[Import] Erro ao importar:', e);
                }
            };

            // Streak calculation
            // getStreaks() removed - using metrics.streaks from useAnalysis hook

            const todayCount = metrics.todayConsumptions.length;
            const currentCycle = cycles.length > 0 ? cycles[0] : null;
            const today = getTodayKey();
            const currentCycleCount = consumptions.filter(c => getDateKeyFromItem(c) === today).length;
            // ===== PRE-RENDER DATA PREPARATION =====
            const last7 = metrics.last7Days;
            const streaks = metrics.streaks;

            // First day the user ever used the app (stored in metadata, editable for legacy users)
            const [firstUseDate, setFirstUseDate] = useState(null);
            const [firstUseDateLocked, setFirstUseDateLocked] = useState(false);
            useEffect(() => {
                const load = () => {
                    import('./db/localDB').then(({ getMetadata }) => {
                        Promise.all([getMetadata('firstUseDate'), getMetadata('firstUseDateLocked')]).then(([val, locked]) => {
                            setFirstUseDate(val ? new Date(val) : null);
                            setFirstUseDateLocked(!!locked);
                        });
                    });
                };
                load();
                window.addEventListener('firstUseDateChanged', load);
                return () => window.removeEventListener('firstUseDateChanged', load);
            }, []);

            // Se NÃO há "primeiro dia" guardado (ex.: depois de reinstalar), usar a
            // data do registo MAIS ANTIGO. Como os registos voltam da nuvem, a app
            // deixa de "achar" que é o primeiro dia depois de reinstalar — e fica
            // guardado outra vez localmente.
            useEffect(() => {
                if (firstUseDate) return;
                const dated = [
                    ...consumptions, ...dailyLogs, ...cycles,
                    ...wellbeingLogs, ...reflections, ...thoughts,
                ];
                let earliest = null;
                for (const it of dated) {
                    const d = it.date || (typeof it.timestamp === 'string' ? it.timestamp.split('T')[0] : null);
                    if (d && (!earliest || d < earliest)) earliest = d;
                }
                if (earliest) {
                    const dt = new Date(earliest + 'T12:00:00');
                    setFirstUseDate(dt);
                    import('./db/localDB').then(({ setMetadata }) => setMetadata('firstUseDate', dt.toISOString()));
                }
            }, [firstUseDate, consumptions, dailyLogs, cycles, wellbeingLogs, reflections, thoughts]);

            // Memoized coping strategies based on triggers
            const copingStrategies = useMemo(() => {
                const allTriggers = cycles.flatMap(c => c.triggers || []);
                const triggerCount = {};
                allTriggers.forEach(t => { triggerCount[t] = (triggerCount[t] || 0) + 1; });
                const topTriggers = Object.entries(triggerCount).sort((a,b) => b[1] - a[1]).slice(0, 3).map(([t]) => t);

                const strategies = i18n.t('copingStrategiesDetailed', { returnObjects: true });

                if (topTriggers.length === 0) {
                    return i18n.t('defaultStrategies', { returnObjects: true });
                }

                const selectedStrategies = [];
                topTriggers.forEach(trigger => {
                    if (strategies[trigger]) {
                        selectedStrategies.push(...strategies[trigger].slice(0, 1));
                    }
                });

                return selectedStrategies.length > 0 ? selectedStrategies : strategies['Stress'];
            }, [cycles, i18n.language]);

            // Memoized positive daily feedback
            const positiveFeedback = useMemo(() => {
                const messages = [];

                // Check streak
                if (streaks.current >= 7) messages.push(t('feedback.streakHigh', { count: streaks.current }));
                else if (streaks.current >= 3) messages.push(t('feedback.streakMid', { count: streaks.current }));

                // Intervalo entre consumos — SÓ se a pessoa tiver essa meta.
                // A app não pode decidir por si que intervalos maiores são
                // melhores: isso é assumir que menos consumo = melhor. Se ela
                // própria definiu a meta, reconhecer o progresso é apoiar a
                // escolha dela, não impor uma direcção.
                const intervalGoalMsg = (goals || []).find(g => g.type === 'increase_interval' && g.active !== false && !g.completed);
                if (intervalGoalMsg && consumptions.length >= 2) {
                    const lastIntervalData = metrics.lastInterval;
                    // Elogio só se o último intervalo (dentro do dia) chega à meta DELA
                    // (antes era um limite fixo de 2h, fosse qual fosse a meta).
                    if (lastIntervalData && meetsGoal('increase_interval', parseFloat(lastIntervalData.hours), parseFloat(intervalGoalMsg.target)) === true) {
                        messages.push(t('feedback.intervalGood', { hours: lastIntervalData.hours }));
                    }
                }

                // Check wellbeing completion
                if (wellbeingLogs.length > 0) {
                    const recent = wellbeingLogs[0];
                    const completedItems = [(recent.waterGlasses > 0 || recent.water), (recent.exerciseType || recent.exercise || recent.rest), recent.social, recent.food].filter(Boolean).length;
                    if (completedItems >= 3) messages.push(t('feedback.selfcareGood', { count: completedItems }));
                }

                // ⛔ REMOVIDO: "📉 Progresso visível! Menos X consumos que antes".
                // Chamava PROGRESSO a usar menos, sem a pessoa ter pedido nada.
                // É a linha vermelha do projeto: tom observacional, nunca assumir
                // que menos consumo = melhor. Quem tem uma meta de redução vê o
                // progresso dessa meta no sítio das metas — aí é a escolha dela.

                // Default positive messages
                if (messages.length === 0) {
                    const defaults = [
                        t('feedback.default1'),
                        t('feedback.default2'),
                        t('feedback.default3'),
                        t('feedback.default4')
                    ];
                    messages.push(defaults[Math.floor(Math.random() * defaults.length)]);
                }

                return messages[0];
            }, [streaks, consumptions, metrics.lastInterval, wellbeingLogs, goals, i18n.language]);

            // Render
            if (appError) return (
                <div className="min-h-screen bg-gradient-to-br from-purple-50 via-pink-50 to-blue-50 flex items-center justify-center p-4">
                    <div className="bg-white rounded-3xl shadow-xl p-8 max-w-md w-full">
                        <h1 className="text-3xl font-bold text-red-600 mb-4">{t('feedback.errorTitle')}</h1>
                        <p className="text-gray-700 mb-4">{t('feedback.errorLoading')}</p>
                        <div className="bg-red-50 text-red-700 p-3 rounded-lg text-sm mb-4 font-mono">{appError}</div>
                        <button
                            onClick={() => {window.location.reload();}}
                            className="w-full bg-gradient-to-r from-purple-500 to-pink-500 text-white py-3 rounded-lg hover:from-purple-600 hover:to-pink-600 transition-all font-medium"
                        >
                            {t('feedback.reloadPage')}
                        </button>
                        <p className="text-xs text-gray-500 mt-4">{t('feedback.loadingError')}</p>
                    </div>
                </div>
            );

            if (dataLoading) return (<div className="min-h-screen bg-gradient-to-br from-purple-50 via-pink-50 to-blue-50 flex items-center justify-center p-4"><div className="text-purple-600 text-xl">{t('feedback.loading')}</div></div>);

            // NOTE: Firebase auth check removed - now handled in HarmReductionTracker
            // AuthenticatedApp only renders when BOTH Firebase AND PIN are authenticated

            return (
                <div className='min-h-screen dark bg-gray-900 p-4 transition-colors pb-24 overflow-x-hidden'>
                    <SelfNotePopup />
                    <LockModeRetired />
                    <div className="max-w-2xl mx-auto">
                        {compactHeader && currentView !== 'home' ? (
                        // Fora do Início: cabeçalho de UMA linha (N·E·P + data + dias). O
                        // cartão completo ocupava ~1/8 do ecrã em todos os separadores, e a
                        // barra de baixo já diz onde estás. O contador de dias fica.
                        <div className='flex items-center justify-between gap-2 px-1 mb-2 text-xs'>
                            <span className='font-display font-black text-base leading-none tracking-tight'>
                                <span className='text-purple-400'>N</span><span className='text-pink-400'>E</span><span className='text-blue-400'>P</span>
                            </span>
                            <span className='text-gray-400 whitespace-nowrap'>
                                {new Date().toLocaleDateString(i18n.language, { weekday: 'short', day: 'numeric', month: 'short' })}
                                {streaks.current > 0 ? ` · 🔥 ${streaks.current} ${t('common.day', { count: streaks.current })}` : ''}
                            </span>
                        </div>
                        ) : compactHeader ? (
                        // Cabeçalho COMPACTO do Início relógio: o mesmo título N·E·P com as
                        // palavras à frente e o slogan, em menos de metade da altura. A
                        // Mensagem de Hoje é a primeira do cartão de mensagens, em baixo.
                        <div className='bg-gray-800/60 rounded-2xl px-3 py-2 mb-3'>
                            <div className='flex justify-between items-center gap-2'>
                                <div className='leading-none space-y-0.5'>
                                    <div className='flex items-baseline gap-1'><span className='text-lg font-black font-display text-purple-400 leading-none w-4'>N</span><span className='text-xs text-gray-300 whitespace-nowrap'>{t('home.acrosticN')}</span></div>
                                    <div className='flex items-baseline gap-1'><span className='text-lg font-black font-display text-pink-400 leading-none w-4'>E</span><span className='text-xs text-gray-300 whitespace-nowrap'>{t('home.acrosticE')}</span></div>
                                    <div className='flex items-baseline gap-1'><span className='text-lg font-black font-display text-blue-400 leading-none w-4'>P</span><span className='text-xs text-gray-300 whitespace-nowrap'>{t('home.acrosticP')}</span></div>
                                </div>
                                <div className='flex flex-col items-end text-right text-[10px] leading-snug'>
                                    <span className='text-gray-400 whitespace-nowrap'>
                                        <span className='text-purple-400 font-bold'>N</span>oticing. <span className='text-pink-400 font-bold'>E</span>xploring. <span className='text-blue-400 font-bold'>P</span>lanning.
                                    </span>
                                    <span className='italic text-gray-500 whitespace-nowrap'>{applyWordForm(t('home.motto'), wordForm)}</span>
                                    <span className='text-gray-400 whitespace-nowrap'>
                                        {new Date().toLocaleDateString(i18n.language, { weekday: 'short', day: 'numeric', month: 'short' })}
                                        {streaks.current > 0 ? ` · 🔥 ${streaks.current} ${t('common.day', { count: streaks.current })}` : ''}
                                    </span>
                                </div>
                            </div>
                            {/* No Início de sempre a Mensagem de Hoje vivia no cabeçalho grande;
                                no relógio é a primeira do cartão de mensagens, em baixo. */}
                            {!slimHeader && currentReflection && (
                                <p className='text-[11px] italic text-gray-300 mt-1.5 pt-1.5 border-t border-gray-700'>💜 {currentReflection}</p>
                            )}
                        </div>
                        ) : (
                        <div className='bg-gray-800 text-white rounded-3xl shadow-xl p-5 mb-6'>
                            <div className="flex justify-between items-center gap-8">
                                {/* Título - Esquerda */}
                                <div className="flex-1">
                                    <div className="space-y-0">
                                        <div className="flex items-baseline gap-1">
                                            <span className="text-5xl font-black font-display text-purple-600 leading-none">N</span>
                                            <span className='text-2xl font-light text-gray-300'>{t('home.acrosticN')}</span>
                                        </div>
                                        <div className="flex items-baseline gap-1">
                                            <span className="text-5xl font-black font-display text-pink-600 leading-none">E</span>
                                            <span className='text-2xl font-light text-gray-300'>{t('home.acrosticE')}</span>
                                        </div>
                                        <div className="flex items-baseline gap-1">
                                            <span className="text-5xl font-black font-display text-blue-600 leading-none">P</span>
                                            <span className='text-2xl font-light text-gray-300'>{t('home.acrosticP')}</span>
                                        </div>
                                    </div>
                                </div>

                                {/* Subtítulo e Slogan - Direita */}
                                <div className="flex flex-col items-end gap-3">
                                    <div className="text-right space-y-1">
                                        <p className='text-sm font-medium tracking-wide text-gray-400'>
                                            <span className="text-purple-600 font-bold">N</span>oticing. <span className="text-pink-600 font-bold">E</span>xploring. <span className="text-blue-600 font-bold">P</span>lanning.
                                        </p>
                                        <p className='text-xs italic text-gray-500'>
                                            {applyWordForm(t('home.motto'), wordForm).split(' ').map((word, i) => (
                                                <span key={i}>{i > 0 ? ' ' : ''}<span className={['text-purple-400','text-pink-400','text-blue-400'][i] || ''}>{word[0]}</span>{word.slice(1)}</span>
                                            ))}
                                        </p>
                                    </div>

                                    {streaks.current > 0 ? (
                                        <div className="flex flex-col items-end gap-1">
                                            <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-gradient-to-r from-orange-500 to-red-500 text-white text-xs font-semibold shadow-sm">
                                                <span>🔥</span>
                                                <span>{streaks.current} {t('common.day', {count: streaks.current})}</span>
                                            </div>
                                            {streaks.max > streaks.current && (
                                                <span className="text-xs text-white/60">
                                                    🏆 {t('home.record')}: {streaks.max} {t('common.day', {count: streaks.max})}
                                                </span>
                                            )}
                                        </div>
                                    ) : streaks.max > 0 && (
                                        <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-gray-700 text-white text-xs font-semibold shadow-sm">
                                            <span>💪</span>
                                            <span>{t('home.record')}: {streaks.max} {t('common.day', {count: streaks.max})}</span>
                                        </div>
                                    )}

                                    {/* Mensagem de Hoje - ABAIXO do streak */}
                                    <div className="text-right space-y-1">
                                        <p className='text-xs font-semibold text-gray-400'>
                                            💜 {t('home.dailyMessage')}
                                        </p>
                                        <p className='text-xs italic max-w-xs text-white'>
                                            {currentReflection}
                                        </p>
                                    </div>
                                </div>
                            </div>
                        </div>
                        )}

                        <div className={slimHeader ? 'mb-6' : 'bg-gray-800/50 rounded-3xl shadow-xl p-6 mb-6'}>
                            {currentView === 'home' && (
                                <HomeViewRefactored
                                    currentReflection={currentReflection}
                                    markConsumption={markConsumption}
                                    openEditConsumption={openEditConsumption}
                                    openEditCycle={openEditCycle}
                                    openEditWellbeingLog={openEditWellbeingLog}
                                    deleteItem={deleteItem}
                                    last7={last7}
                                    copingStrategies={copingStrategies}
                                    currentCycleCount={currentCycleCount}
                                    consumptionsToShow={consumptionsToShow}
                                    setConsumptionsToShow={setConsumptionsToShow}
                                    showToast={showToast}
                                />
                            )}
                            {currentView === 'patterns' && (
                                <Suspense fallback={<div className="text-center py-8">{t('messages.loadingView')}</div>}>
                                    <PatternsView
                                        patternsPeriod={patternsPeriod}
                                        setPatternsPeriod={setPatternsPeriod}
                                        patternsPeriodOffset={patternsPeriodOffset}
                                        setPatternsPeriodOffset={setPatternsPeriodOffset}
                                        patternView={patternView}
                                        setPatternView={setPatternView}
                                    />
                                </Suspense>
                            )}
                            {currentView === 'analyses' && (
                                <Suspense fallback={<div className="text-center py-8">{t('messages.loadingView')}</div>}>
                                    <AnalysesView
                                        analysisSubView={analysisSubView}
                                        setAnalysisSubView={setAnalysisSubView}
                                        patternsPeriod={patternsPeriod}
                                        setPatternsPeriod={setPatternsPeriod}
                                        patternsPeriodOffset={patternsPeriodOffset}
                                        setPatternsPeriodOffset={setPatternsPeriodOffset}
                                        onOpenDay={openHistoryDay}
                                    />
                                </Suspense>
                            )}
                            {currentView === 'history' && (
                                <Suspense fallback={<div className="text-center py-8">{t('messages.loadingView')}</div>}>
                                    <HistoryView
                                        historyPeriod={historyPeriod}
                                        setHistoryPeriod={setHistoryPeriod}
                                        historyPeriodOffset={historyPeriodOffset}
                                        setHistoryPeriodOffset={setHistoryPeriodOffset}
                                        historyTopic={historyTopic}
                                        setHistoryTopic={setHistoryTopic}
                                        reflectionsToShow={reflectionsToShow}
                                        setReflectionsToShow={setReflectionsToShow}
                                        wellbeingToShow={wellbeingToShow}
                                        setWellbeingToShow={setWellbeingToShow}
                                        cyclesHistoryToShow={cyclesHistoryToShow}
                                        setCyclesHistoryToShow={setCyclesHistoryToShow}
                                        thoughtsToShow={thoughtsToShow}
                                        setThoughtsToShow={setThoughtsToShow}
                                        allItemsToShow={allItemsToShow}
                                        setAllItemsToShow={setAllItemsToShow}
                                        openEditConsumption={openEditConsumption}
                                        openEditCycle={openEditCycle}
                                        openEditDailyLog={openEditDailyLog}
                                        openEditWellbeingLog={openEditWellbeingLog}
                                        openEditReflection={openEditReflection}
                                        openEditThought={openEditThought}
                                        deleteItem={deleteItem}
                                        handleFillGap={handleFillGap}
                                    />
                                </Suspense>
                            )}
                            {currentView === 'settings' && (
                                <Suspense fallback={<div className="text-center p-8">{t('messages.loadingView')}</div>}>
                                    <SettingsView
                                        user={user}
                                        handleLogout={handleLogout}
                                        notificationsEnabled={notificationsEnabled}
                                        requestNotificationPermission={requestNotificationPermission}
                                        onForceSync={forcePushAll}
                                        isSyncing={isSyncing}
                                        lastSyncTime={lastSyncTime}
                                        onOpenExport={() => setShowExportModal(true)}
                                        onExportJSON={exportToJSON}
                                        onImportJSON={importFromJSON}
                                        firstUseDate={firstUseDate}
                                        firstUseDateLocked={firstUseDateLocked}
                                        onOpenLegalDoc={(docType) => {
                                            setLegalDocType(docType);
                                            setShowLegalModal(true);
                                        }}
                                    />
                                </Suspense>
                            )}

                        </div>

                        {/* Modals - Lazy loaded with Suspense */}
                        <Suspense fallback={null}>
                            <DailyLogModal
                                isOpen={showDailyLogModal}
                                onClose={() => { setShowDailyLogModal(false); setEditingDailyLog(null); setDailyForm({ mg: 30, notes: '', date: getTodayKey(), cycleStart: null, otherDay: false }); }}
                                dailyForm={dailyForm}
                                setDailyForm={setDailyForm}
                                onSubmit={submitDailyLog}
                                onOpenWeighing={() => { setShowDailyLogModal(false); setShowWeighingModal(true); }}
                                cycleOptions={mgCycleOptions}
                                cycleMg={metrics?.mgCycles || []}
                                derivedMg={mgCycleOptions ? null : (derivedDailyMg[dailyForm.date || getTodayKey()] || null)}
                                onMarkNotWeighed={() => markNotWeighedForDay(dailyForm.date)}
                            />
                        </Suspense>

                        <Suspense fallback={null}>
                            <WeighingModal
                                isOpen={showWeighingModal}
                                onClose={() => setShowWeighingModal(false)}
                                weighings={weighings}
                                onSubmit={saveWeighing}
                            />
                        </Suspense>

                        <Suspense fallback={null}>
                            <WellbeingModal
                                isOpen={showWellbeingModal}
                                onClose={() => { setShowWellbeingModal(false); setEditingWellbeingLog(null); setWellbeingForm({ mood: '', energy: '', waterGlasses: 0, exerciseType: '', exerciseDuration: '', napDuration: '', social: false, food: false, emotions: [], symptoms: [], customSymptom: '', notes: '', datetime: '', isAtypical: false, atypicalReason: '' }); }}
                                wellbeingForm={wellbeingForm}
                                setWellbeingForm={setWellbeingForm}
                                onSubmit={submitWellbeing}
                                wellbeingLogs={wellbeingLogs}
                                editingId={editingWellbeingLog ? editingWellbeingLog.id : null}
                            />
                        </Suspense>

                        <Suspense fallback={null}>
                            <EmotionsModal
                                isOpen={showEmotionsModal}
                                onClose={() => { setShowEmotionsModal(false); setEmotionsForm({ datetime: '', emotions: [], notes: '' }); }}
                                emotionsForm={emotionsForm}
                                setEmotionsForm={setEmotionsForm}
                                onSubmit={submitEmotions}
                                wellbeingLogs={wellbeingLogs}
                            />
                        </Suspense>

                        <Suspense fallback={null}>
                            <ReflectionModal
                                isOpen={showReflectionModal}
                                onClose={() => { setShowReflectionModal(false); setEditingReflection(null); setReflectionAnswer(''); setReflectionDatetime(''); }}
                                currentDbtQuestion={reflectionQuestion}
                                reflectionAnswer={reflectionAnswer}
                                setReflectionAnswer={setReflectionAnswer}
                                reflectionDatetime={reflectionDatetime}
                                setReflectionDatetime={setReflectionDatetime}
                                onSubmit={submitReflection}
                            />
                        </Suspense>

                        <Suspense fallback={null}>
                            <CycleModal
                                isOpen={showCycleModal}
                                onClose={() => { setShowCycleModal(false); setEditingCycle(null); setCycleForm({ bedtime: '', sleep: '', triggers: [], notes: '', createdAt: '' }); }}
                                editingCycle={editingCycle}
                                cycleForm={cycleForm}
                                setCycleForm={setCycleForm}
                                onSubmit={submitCycle}
                            />
                        </Suspense>

                        <Suspense fallback={null}>
                            <GoalModal
                                isOpen={showGoalModal}
                                onClose={() => { setShowGoalModal(false); setEditingGoal(null); setGoalForm({ type: 'reduce_frequency', target: '', period: 'daily' }); }}
                                editingGoal={editingGoal}
                                goalForm={goalForm}
                                setGoalForm={setGoalForm}
                                onSubmit={submitGoal}
                                goals={goals}
                                onDelete={(id) => deleteGoal(id)}
                                onEdit={(g) => { setEditingGoal(g); setGoalForm({ type: g.type, target: g.target, period: g.period || 'daily', countsFrom: goalCountsFrom(g), originalTarget: g.target, originalFrom: goalCountsFrom(g), tolerance: g.tolerance ?? '', originalTolerance: g.tolerance ?? '', offerUrge: g.offerUrge }); }}
                                onClearEdit={() => { setEditingGoal(null); setGoalForm({ type: 'reduce_frequency', target: '', period: 'daily' }); }}
                            />
                        </Suspense>

                        <Suspense fallback={null}>
                            <EditConsumptionModal
                                isOpen={showEditConsumptionModal}
                                onClose={() => setShowEditConsumptionModal(false)}
                                editingConsumption={editingConsumption}
                                setEditingConsumption={setEditingConsumption}
                                onSubmit={saveEditedConsumption}
                                safeDate={safeDate}
                                substances={substanceList}
                                onAddSubstance={addSubstance}
                                customIntentions={showEditConsumptionModal ? customIntentionsFrom(allConsumptions || consumptions) : undefined}
                            />
                        </Suspense>

                        <Suspense fallback={null}>
                            <ThoughtsModal
                                isOpen={showThoughtsModal}
                                onClose={() => { setShowThoughtsModal(false); setEditingThought(null); setThoughtInitialContent(''); setThoughtDatetime(''); }}
                                thoughtDatetime={thoughtDatetime}
                                setThoughtDatetime={setThoughtDatetime}
                                onSubmit={submitThoughts}
                                initialContent={thoughtInitialContent}
                            />
                        </Suspense>

                        <Suspense fallback={null}>
                            <LegalModal
                                isOpen={showLegalModal}
                                onClose={() => setShowLegalModal(false)}
                                documentType={legalDocType}
                            />
                        </Suspense>

                        <Suspense fallback={null}>
                            <ExportModal
                                isOpen={showExportModal}
                                onClose={() => setShowExportModal(false)}
                            />
                        </Suspense>

                        {/* Barra de baixo fina: sem botões cheios; só o separador onde estás tem cor
                            (roxo). Antes eram 5 botões grandes com fundo. */}
                        <div className='bg-gray-900/95 backdrop-blur border-t border-gray-700 fixed bottom-0 left-0 right-0 pt-1 px-2 z-50' style={{paddingBottom:'max(6px, env(safe-area-inset-bottom))'}}>
                            <div className="max-w-2xl mx-auto">
                                <div className="grid grid-cols-5 gap-1">
                                    <button onClick={() => setCurrentView('home')} aria-current={currentView === 'home' ? 'page' : undefined} className={'py-1.5 px-1 rounded-xl transition-colors flex flex-col items-center ' + (currentView === 'home' ? 'text-[#b49cf5]' : 'text-gray-400 hover:text-gray-200')}>
                                        <Icons.Heart className="w-5 h-5" />
                                                        <div className="text-xs font-medium mt-1">{t('nav.home')}</div>
                                    </button>
                                    <button onClick={() => setCurrentView('patterns')} aria-current={currentView === 'patterns' ? 'page' : undefined} className={'py-1.5 px-1 rounded-xl transition-colors flex flex-col items-center ' + (currentView === 'patterns' ? 'text-[#b49cf5]' : 'text-gray-400 hover:text-gray-200')}>
                                        <Icons.BarChart3 className="w-5 h-5" />
                                        <div className="text-xs font-medium mt-1">{t('nav.patterns')}</div>
                                    </button>
                                    <button onClick={() => setCurrentView('analyses')} aria-current={currentView === 'analyses' ? 'page' : undefined} className={'py-1.5 px-1 rounded-xl transition-colors flex flex-col items-center ' + (currentView === 'analyses' ? 'text-[#b49cf5]' : 'text-gray-400 hover:text-gray-200')}>
                                        <Icons.Activity className="w-5 h-5" />
                                        <div className="text-xs font-medium mt-1">{t('nav.analyses')}</div>
                                    </button>
                                    <button onClick={() => setCurrentView('history')} aria-current={currentView === 'history' ? 'page' : undefined} className={'py-1.5 px-1 rounded-xl transition-colors flex flex-col items-center ' + (currentView === 'history' ? 'text-[#b49cf5]' : 'text-gray-400 hover:text-gray-200')}>
                                        <Icons.BookOpen className="w-5 h-5" />
                                        <div className="text-xs font-medium mt-1">{t('nav.history')}</div>
                                    </button>
                                    <button onClick={() => setCurrentView('settings')} aria-current={currentView === 'settings' ? 'page' : undefined} className={'py-1.5 px-1 rounded-xl transition-colors flex flex-col items-center ' + (currentView === 'settings' ? 'text-[#b49cf5]' : 'text-gray-400 hover:text-gray-200')}>
                                        <Icons.Settings className="w-5 h-5" />
                                        <div className="text-xs font-medium mt-1">{t('nav.settings')}</div>
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>

                    <ConfirmModal
                        isOpen={!!confirmDialog}
                        message={confirmDialog?.message}
                        onConfirm={() => { confirmDialog?.resolve(true); setConfirmDialog(null); }}
                        onCancel={() => { confirmDialog?.resolve(false); setConfirmDialog(null); }}
                    />

                    {/* Toast Notifications */}
                    <div className="fixed bottom-20 left-0 right-0 flex flex-col items-center gap-2 px-4 pointer-events-none z-[80]">
                        {toasts.map(toast => (
                            <div key={toast.id} className={'px-4 py-3 rounded-lg shadow-lg font-medium text-sm pointer-events-auto transform transition-all ' + (toast.type === 'success' ? 'bg-green-500 text-white' : toast.type === 'error' ? 'bg-red-500 text-white' : 'bg-blue-500 text-white')}>
                                {toast.message}
                            </div>
                        ))}
                    </div>
                </div>
            );
        }

export default HarmReductionTracker;
