import React, { useState, useEffect, useMemo, lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { useData } from '../contexts/DataContext';
import { useUI } from '../contexts/UIContext';
import { logUrgeEvent } from '../utils/urgeLog';
import { safeToISODate, getTodayKey, genId, meetsGoal, keepGoalZone, readTolerance, goalOffersUrge } from '../utils/helpers';
import { getUserStats, updateUserStats } from '../utils/userStats';

import { OnboardingWelcome } from '../components/OnboardingWelcome';
import { useSubstances } from '../hooks/useSubstances';
import { cleanEntries, routeFor } from '../utils/substances';
import { SubstancePicker } from '../components/SubstancePicker';
import { HomeRelogio } from '../demo/HomeRelogio';
import { RegisteredBar, IntentionSheet, OutcomeCard, customIntentionsFrom } from '../components/Intention';

const UrgeSurfingModal = lazy(() => import('../components/modals/UrgeSurfingModal').then(m => ({ default: m.UrgeSurfingModal })));

export function HomeViewRefactored({
  currentReflection,
  markConsumption,
  openEditConsumption,
  openEditCycle,
  openEditWellbeingLog,
  deleteItem,
  showToast
}) {
  const { t, i18n } = useTranslation();
  const { consumptions, allConsumptions, goals, cycles, dailyLogs, weighings, addUrgeEvent, addConsumption, updateItem } = useData();
  const { setShowThoughtsModal, setShowReflectionModal } = useUI();
  const [cachedAlerts, setCachedAlerts] = useState([]);
  const [showUrgeSurfing, setShowUrgeSurfing] = useState(false);
  // "Uma pausa" aberta à mão, a qualquer hora (sem meta, não regista nada).
  const [urgeFree, setUrgeFree] = useState(false);
  const openFreePause = () => { setUrgeWarnings([]); setPendingConsumption(false); setUrgeFree(true); setShowUrgeSurfing(true); };
  const [pendingConsumption, setPendingConsumption] = useState(false);
  const [urgeWarnings, setUrgeWarnings] = useState([]);

  // Intenção: DEPOIS do registo (que continua a ser um toque), uma barra
  // pequena "Registado · ＋ intenção" que some sozinha. Só se a pessoa tocar
  // é que abre a folha com as duas filas. Ignorar = nunca mais se pergunta.
  const [justLoggedId, setJustLoggedId] = useState(null);
  const [intentionFor, setIntentionFor] = useState(null);
  const closeBar = React.useCallback(() => setJustLoggedId(null), []);
  const closeSheet = React.useCallback(() => setIntentionFor(null), []);
  const customIntentions = useMemo(() => customIntentionsFrom(allConsumptions || consumptions), [allConsumptions, consumptions]);
  const registerNow = async () => {
    const id = await markConsumption({ quiet: true });
    if (id) setJustLoggedId(id);
  };
  const intentionTarget = useMemo(() => (allConsumptions || consumptions || []).find(c => c && c.id === intentionFor) || null, [allConsumptions, consumptions, intentionFor]);
  const saveIntention = async ({ intentions, how, route }) => {
    const id = intentionFor;
    setIntentionFor(null);
    if (!id) return;
    const updates = {};
    if (intentions.length) updates.intentions = intentions;
    if (how.length) updates.how = how;
    if ((route || null) !== (intentionTarget?.route || null)) updates.route = route || null;
    if (!Object.keys(updates).length) return;
    try {
      await updateItem('consumptions', id, updates);
      showToast(t('intention.saved', 'Intenção guardada'), 'success');
    } catch {
      showToast(t('messages.consumptionEditError'), 'error');
    }
  };
  // "↺ igual à última vez": copia a intenção e o "à volta" do consumo anterior
  // mais recente que os tenha (os consumos vêm em séries: o dia no trabalho, a
  // noite em casa). Um toque; muda-se depois no Histórico se não for igual.
  const lastMarked = useMemo(() => {
    let best = null, bestT = -Infinity;
    (allConsumptions || consumptions || []).forEach(c => {
      if (!c || c.deleted || c.id === justLoggedId) return;
      const has = (Array.isArray(c.intentions) && c.intentions.length) || (Array.isArray(c.how) && c.how.length);
      if (!has) return;
      const ts = new Date(c.timestamp || c.createdAt).getTime();
      if (Number.isFinite(ts) && ts > bestT) { best = c; bestT = ts; }
    });
    return best;
  }, [allConsumptions, consumptions, justLoggedId]);
  const sameAsLast = async () => {
    const id = justLoggedId;
    setJustLoggedId(null);
    if (!id || !lastMarked) return;
    const updates = {};
    if (Array.isArray(lastMarked.intentions) && lastMarked.intentions.length) updates.intentions = [...lastMarked.intentions];
    if (Array.isArray(lastMarked.how) && lastMarked.how.length) updates.how = [...lastMarked.how];
    if (lastMarked.route) updates.route = lastMarked.route;
    try {
      await updateItem('consumptions', id, updates);
      showToast(t('intention.sameSaved', 'Igual à última vez'), 'success');
    } catch {
      showToast(t('messages.consumptionEditError'), 'error');
    }
  };
  const saveEvaluation = async (id, evaluation) => {
    try { await updateItem('consumptions', id, { evaluation }); }
    catch { showToast(t('messages.consumptionEditError'), 'error'); }
  };

  // Acolhimento de 1.ª vez: só para quem ainda não tem registos e nunca o viu.
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);
  const showOnboarding = typeof window !== 'undefined'
    && localStorage.getItem('nep_onboarding_seen') !== 'true'
    && !onboardingDismissed
    && (consumptions?.length ?? 0) === 0;
  const dismissOnboarding = () => {
    try { localStorage.setItem('nep_onboarding_seen', 'true'); } catch { /* best-effort */ }
    setOnboardingDismissed(true);
  };

  // Registo RETROATIVO (consumo passado): guarda na hora escolhida, SEM abrir o
  // surfar e SEM contar como impulso. É o caminho calmo para "esqueci-me de
  // registar na altura" — deixa de poluir as estatísticas do impulso.
  const nowLocalInput = () => {
    const d = new Date(Date.now() - new Date().getTimezoneOffset() * 60000);
    return d.toISOString().slice(0, 16); // 'YYYY-MM-DDTHH:mm' na hora local
  };
  const [showPastModal, setShowPastModal] = useState(false);
  const [pastDatetime, setPastDatetime] = useState('');
  const [pastNotes, setPastNotes] = useState('');
  const { substances: substanceList, addSubstance, defaultEntries: defaultSubstanceEntries } = useSubstances();
  const [pastSubstances, setPastSubstances] = useState([]);
  const openPastModal = () => { setPastDatetime(nowLocalInput()); setPastNotes(''); setPastSubstances(defaultSubstanceEntries); setShowPastModal(true); };
  const savePastConsumption = async () => {
    if (!pastDatetime) return;
    const d = new Date(pastDatetime);
    if (isNaN(d)) return;
    try {
      const item = { id: genId(), timestamp: d.toISOString(), date: safeToISODate(d), notes: pastNotes || '' };
      const chosen = cleanEntries(pastSubstances);
      if (chosen.length) item.substances = chosen;
      const route = routeFor(chosen, substanceList);
      if (route) item.route = route;
      await addConsumption(item);
      setJustLoggedId(item.id);
    } catch {
      showToast(t('messages.consumptionSaveError'), 'error');
    }
    setShowPastModal(false);
  };

  const urgeExerciseEnabled = typeof window !== 'undefined'
    ? localStorage.getItem('nep_urge_exercise') !== 'false'
    : true;

  // Modo demonstração: quem está só a experimentar não tem metas definidas, por
  // isso o "Surfar o Impulso" nunca chegava a aparecer — e é das partes mais
  // úteis da app. No demo, mostra-se sempre ao marcar um consumo.
  const isDemoMode = typeof window !== 'undefined'
    && localStorage.getItem('nep_demo') === '1';

  // Verifica NA HORA se consumir agora te põe fora de uma meta de CONSUMO que
  // definiste (intervalo, frequência, hora-limite). As metas de sono/deitar não
  // entram aqui — não têm a ver com o ato de consumir.
  const computeLiveGoalBreaches = () => {
    const reasons = [];
    const allGoals = goals || [];
    const cons = consumptions || [];
    const now = new Date();

    // 1) Intervalo: consumir cedo demais desde o último consumo
    const intervalGoal = allGoals.find(g => g.type === 'increase_interval');
    if (intervalGoal && cons.length > 0) {
      let lastTime = 0;
      cons.forEach(c => { const tt = new Date(c.timestamp || c.createdAt).getTime(); if (tt > lastTime) lastTime = tt; });
      if (lastTime > 0) {
        const hoursSince = (now.getTime() - lastTime) / 3600000;
        if (meetsGoal('increase_interval', hoursSince, intervalGoal.target) === false) {
          reasons.push({ text: t('alerts.shortInterval', { hours: parseFloat(hoursSince.toFixed(1)) }), emoji: '⏱️', color: 'orange', type: 'negative', urge: true, goalId: intervalGoal.id, goalType: intervalGoal.type });
        }
      }
    }

    // 2) Frequência: já atingiste o limite de hoje
    const freqGoal = allGoals.find(g => g.type === 'reduce_frequency');
    if (freqGoal) {
      const todayKey = getTodayKey();
      const todayCount = cons.filter(c => (c.date || safeToISODate(c.timestamp)) === todayKey).length;
      // Consumir agora passaria a meta? (o próximo consumo já não cabe)
      if (meetsGoal('reduce_frequency', todayCount + 1, freqGoal.target) === false) {
        reasons.push({ text: t('alerts.highFrequency', { count: todayCount }), emoji: '🔢', color: 'orange', type: 'negative', urge: true, goalId: freqGoal.id, goalType: freqGoal.type });
      }
    }

    // 2b) Manter a frequência (X ± Y): só avisa quando ESTE consumo põe o dia
    // ACIMA de X+Y. Abaixo ou dentro do intervalo não se diz nada aqui — a
    // app nunca empurra para consumir mais.
    const keepFreqGoal = allGoals.find(g => g.type === 'keep_frequency');
    if (keepFreqGoal) {
      const todayKey = getTodayKey();
      const todayCount = cons.filter(c => (c.date || safeToISODate(c.timestamp)) === todayKey).length;
      if (keepGoalZone(todayCount + 1, keepFreqGoal.target, keepFreqGoal.tolerance) === 'above') {
        const tg = parseFloat(keepFreqGoal.target), tol = readTolerance(keepFreqGoal.tolerance);
        reasons.push({ text: t('alerts.keepFreqAbove', { count: todayCount, hi: tg + tol }), emoji: '⚠️', color: 'orange', type: 'negative', urge: true, goalId: keepFreqGoal.id, goalType: keepFreqGoal.type });
      }
    }
    // (Quantidade — reduce_quantity e keep_quantity: não há aviso ao vivo. Os
    // mg de hoje só se sabem com pesagem; não se inventam mg para o consumo
    // que se está a registar.)

    // 3) Hora-limite: consumir agora é depois da hora que definiste
    const limitGoal = allGoals.find(g => g.type === 'limit_last');
    if (limitGoal) {
      const targetStr = typeof limitGoal.target === 'string' ? limitGoal.target : '00:00';
      const [th, tm] = targetStr.split(':').map(Number);
      const targetMinRaw = (th === 0 && (tm || 0) === 0) ? 1440 : th * 60 + (tm || 0);
      // Alvo no MESMO frame de "noite alargada" que a hora atual (madrugada = +1440),
      // senão uma meta de madrugada (ex.: 01:30) disparava sempre. Igual = OK.
      const targetMin = targetMinRaw < 360 ? targetMinRaw + 1440 : targetMinRaw;
      let nowMin = now.getHours() * 60 + now.getMinutes();
      if (nowMin < 360) nowMin += 1440; // madrugada conta como fim do dia
      if (nowMin > targetMin) {
        const nowStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        reasons.push({ text: t('alerts.limitLastFail', { time: nowStr, target: targetStr }), emoji: '⏰', color: 'orange', type: 'negative', urge: true, goalId: limitGoal.id, goalType: limitGoal.type });
      }
    }

    // 4) Não consumir logo ao acordar (first_not_before): consumir agora seria
    // o 1º consumo do dia e ainda é cedo demais desde que acordaste
    const firstGoal = allGoals.find(g => g.type === 'first_not_before');
    if (firstGoal && (cycles || []).length > 0) {
      const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
      const lastCycleWithSleep = [...cycles]
        .filter(c => c.bedtime && c.sleep)
        .sort((a, b) => new Date(b.timestamp || b.createdAt) - new Date(a.timestamp || a.createdAt))[0];
      const lastCycleTs = lastCycleWithSleep ? new Date(lastCycleWithSleep.timestamp || lastCycleWithSleep.createdAt) : null;
      const cycleLoggedToday = lastCycleTs !== null && lastCycleTs >= todayStart;
      if (lastCycleWithSleep && cycleLoggedToday) {
        const [bh, bm] = lastCycleWithSleep.bedtime.split(':').map(Number);
        let wakeupMinutes = bh * 60 + bm + parseFloat(lastCycleWithSleep.sleep) * 60;
        if (wakeupMinutes >= 1440) wakeupMinutes -= 1440;
        const targetMinutes = (wakeupMinutes + parseFloat(firstGoal.target) * 60) % 1440;
        // Já houve algum consumo depois de acordar hoje? Se sim, este já não é o 1º.
        const consumedAfterWake = cons.some(c => {
          const d = new Date(c.timestamp || c.createdAt);
          if (d < todayStart) return false;
          return (d.getHours() * 60 + d.getMinutes()) >= wakeupMinutes;
        });
        const nowMinutes = now.getHours() * 60 + now.getMinutes();
        if (!consumedAfterWake && nowMinutes >= wakeupMinutes && nowMinutes < targetMinutes) {
          const nowStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
          reasons.push({ text: t('alerts.firstNotBeforeFail', { time: nowStr, hours: firstGoal.target }), emoji: '⏰', color: 'orange', type: 'negative', urge: true, goalId: firstGoal.id, goalType: firstGoal.type });
        }
      }
    }

    return reasons;
  };

  // Os exercícios só abrem se PELO MENOS UMA das metas ultrapassadas os pediu
  // (offerUrge, escolhido em cada meta; metas antigas sem escolha = sim, como
  // sempre foi). O modal mostra todas as razões. Sem nenhuma meta a pedir, o
  // registo é um toque só — nada fica à frente.
  const handleMarkConsumption = () => {
    const reasons = computeLiveGoalBreaches();
    const byId = new Map((goals || []).map(g => [g.id, g]));
    const someGoalAsks = reasons.some(r => goalOffersUrge(byId.get(r.goalId), urgeExerciseEnabled));
    if ((someGoalAsks || isDemoMode) && urgeExerciseEnabled) {
      setUrgeWarnings(reasons);
      setUrgeFree(false);
      setPendingConsumption(true);
      setShowUrgeSurfing(true);
    } else {
      registerNow();
    }
  };

  // Quando os dados mudam, ler alertas da cache (o contexto já recalculou)
  useEffect(() => {
    getUserStats().then(stats => {
      setCachedAlerts(stats.alerts && stats.alerts.length > 0 ? stats.alerts : []);
    });
  }, [consumptions, cycles, dailyLogs, goals]);

  // Quando a língua muda, regenerar alertas no idioma correcto (só isso)
  useEffect(() => {
    if (!consumptions || consumptions.length === 0) return;
    updateUserStats(consumptions, cycles, dailyLogs, goals, null, null, null, weighings)
      .catch(() => {})
      .finally(() => {
        getUserStats().then(stats => {
          setCachedAlerts(stats.alerts && stats.alerts.length > 0 ? stats.alerts : []);
        });
      });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i18n.language]);

  return (
    <>
    {/* "Correu como querias?" — só com o interruptor das Definições ligado
        (desligado por defeito). Um cartão, discreto, no topo. */}
    <div className="mb-4 empty:hidden"><OutcomeCard consumptions={allConsumptions || consumptions} onSave={saveEvaluation} /></div>
    <HomeRelogio
      onMarkConsumption={handleMarkConsumption}
      onLogPast={openPastModal}
      onOpenPause={openFreePause}
      currentReflection={currentReflection}
      alerts={cachedAlerts}
      onEdit={{ consumption: openEditConsumption, cycle: openEditCycle, wellbeing: openEditWellbeingLog }}
      onDelete={deleteItem}
    />

    {showUrgeSurfing && (
      <Suspense fallback={null}>
        <UrgeSurfingModal
          onClose={() => { setShowUrgeSurfing(false); setPendingConsumption(false); setUrgeFree(false); }}
          free={urgeFree}
          onOpenThoughts={() => setShowThoughtsModal(true)}
          onOpenReflection={() => setShowReflectionModal(true)}
          onProceed={pendingConsumption ? () => registerNow() : null}
          onLog={(payload) => {
            // Guardar o momento na base cifrada. Devolve o id (para o modal
            // poder atualizar o mesmo registo depois). Se falhar (ou não houver
            // função), não se perde: fica no telemóvel (localStorage), que a
            // contagem do "Surfar o impulso" também lê — e avisa-se.
            const item = { id: genId(), timestamp: new Date().toISOString(), ...(payload?.kind === 'free' ? { date: getTodayKey() } : {}), ...payload };
            const fallback = (err) => {
              // Pausa livre: o registo antigo no telemóvel só sabe guardar
              // impulsos (contava como "adiado"). Aqui não se guarda lá.
              if (payload?.kind === 'free') { if (err) console.warn('[pausa] não guardei:', err?.message || err); return null; }
              try { logUrgeEvent(payload); } catch { /* sem storage */ }
              if (err) console.warn('[urge] não guardei na base, fica no telemóvel:', err?.message || err);
              showToast?.(t('urge.savedLocalOnly', 'Guardei o impulso só neste telemóvel (a base deu erro).'), 'info');
              return null;
            };
            try {
              if (!addUrgeEvent) return fallback();
              return Promise.resolve(addUrgeEvent(item)).then(() => item.id, fallback);
            } catch (err) { return fallback(err); }
          }}
          onUpdate={(id, updates) => updateItem ? updateItem('urgeEvents', id, updates) : null}
          warnings={urgeWarnings}
        />
      </Suspense>
    )}

    {justLoggedId && !intentionFor && (
      <RegisteredBar
        onAdd={() => { setIntentionFor(justLoggedId); setJustLoggedId(null); }}
        onSame={lastMarked ? sameAsLast : undefined}
        onDone={closeBar}
      />
    )}
    <IntentionSheet open={!!intentionFor} onClose={closeSheet} onSave={saveIntention} customOptions={customIntentions} initialRoute={intentionTarget?.route || null} />

    {showOnboarding && <OnboardingWelcome onDone={dismissOnboarding} />}


    {showPastModal && (
      <div
        className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
        role="dialog"
        aria-modal="true"
        onClick={(e) => { if (e.target === e.currentTarget) setShowPastModal(false); }}
      >
        <div className="w-full max-w-sm bg-gray-800 border border-gray-700 rounded-2xl shadow-2xl p-5 max-h-[90vh] overflow-y-auto motion-safe:animate-scaleIn"
          style={{ paddingBottom: 'max(20px, env(safe-area-inset-bottom))' }}>
          <div className="flex items-center justify-between mb-1">
            <h3 className="text-base font-bold text-white">🕓 {t('home.logPastTitle')}</h3>
            <button aria-label={t('common.cancel')} onClick={() => setShowPastModal(false)} className="text-gray-400 hover:text-gray-200 text-xl leading-none">✕</button>
          </div>
          <p className="text-xs text-gray-400 mb-4">{t('home.logPastHint')}</p>

          <label className="block text-sm font-medium text-gray-300 mb-1">{t('home.logPastWhen')}</label>
          <input
            type="datetime-local"
            value={pastDatetime}
            max={nowLocalInput()}
            onChange={(e) => setPastDatetime(e.target.value)}
            className="bg-gray-700 border border-gray-600 text-white w-full p-3 rounded-lg focus:ring-2 focus:ring-purple-400 mb-3"
          />

          <div className="mb-3">
            <SubstancePicker
              value={pastSubstances}
              onChange={setPastSubstances}
              substances={substanceList}
              onAddSubstance={addSubstance}
            />
          </div>

          <label className="block text-sm font-medium text-gray-300 mb-1">{t('home.logPastNotes')}</label>
          <textarea
            value={pastNotes}
            onChange={(e) => setPastNotes(e.target.value)}
            rows={2}
            className="bg-gray-700 border border-gray-600 text-white w-full p-3 rounded-lg focus:ring-2 focus:ring-purple-400 mb-4 resize-none"
          />

          <div className="flex gap-3">
            <button onClick={() => setShowPastModal(false)} className="flex-1 py-2.5 rounded-xl text-sm font-medium text-gray-300 bg-gray-700 hover:bg-gray-600 transition-colors">
              {t('common.cancel')}
            </button>
            <button onClick={savePastConsumption} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white bg-purple-600 hover:bg-purple-700 transition-colors">
              {t('common.save')}
            </button>
          </div>
        </div>
      </div>
    )}
    </>
  );
}
