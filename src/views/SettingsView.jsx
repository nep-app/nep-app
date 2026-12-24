import React, { useState, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import * as Icons from '../components/Icons';
import { PushRemindersSettings } from '../components/PushRemindersSettings';
import { isWellbeingNudgeOn, setWellbeingNudge } from '../hooks/useReminders';
import { isOutcomeAskOn, OUTCOME_SETTING_KEY, IntentionOptionsSettings } from '../components/Intention';
import { useData } from '../contexts/DataContext';
import { ResearchViewer, RESEARCH_ADMIN_UID } from '../components/ResearchViewer';
import { safeLocalStorage } from '../utils/storage';
import { useAuth } from '../contexts/AuthContext';
import { getDataMode, setDataMode } from '../services/researchService';
import { APP_THEMES, DEMO_THEMES, applyDemoTheme, readAppTheme, saveAppTheme, readDemoTheme, saveDemoTheme, exitDemo } from '../demo/themes';
import { useDemoPrefs, saveAppLayout } from '../demo/DemoPrefsContext';
import { setWordForm, applyWordForm } from '../constants/emotions';
import { useWordForm } from '../hooks/useWordForm';
import { deleteAccountAndData } from '../utils/deleteAccount';
import { getFirebaseAuth, getFirebaseDb } from '../utils/firebase';

// Género das palavras: "cansada" · "cansado" · "cansade" (a app mostra as duas
// formas, "cansada/o", como até agora). Só muda o que se lê; os dados gravam
// sempre a mesma palavra.
const WordFormSettings = () => {
    const { t } = useTranslation();
    const form = useWordForm();
    const opts = [
        ['a', t('settings.wordFormA', 'cansada')],
        ['o', t('settings.wordFormO', 'cansado')],
        ['e', t('settings.wordFormE', 'cansade')],
    ];
    return (
        <div>
            <p className="text-sm font-semibold text-white mb-1">🗣️ {t('settings.wordFormTitle', 'Como queres que a app fale de ti')}</p>
            <div className="flex gap-1 p-0.5 rounded-full bg-gray-700/50 w-max text-sm" role="radiogroup" aria-label={t('settings.wordFormTitle', 'Como queres que a app fale de ti')}>
                {opts.map(([id, lbl]) => (
                    <button key={id} type="button" role="radio" aria-checked={form === id} onClick={() => setWordForm(id)}
                        className={'px-3.5 py-1.5 rounded-full transition-colors ' + (form === id ? 'bg-purple-600 text-white font-semibold' : 'text-gray-300')}>{lbl}</button>
                ))}
            </div>
            <p className="text-xs text-gray-400 mt-1.5">{t('settings.wordFormDesc', 'Nas emoções, nas intenções e no lema do topo. Sem escolher nada, a app mostra as duas formas (cansada/o). Só muda o que lês: os teus registos ficam iguais.')}</p>
        </div>
    );
};
/* global __APP_VERSION__ */
// Versão vinda do package.json (injetada pelo Vite). Fonte única.
const APP_VERSION = __APP_VERSION__;

// Endereço fixo do fórum/comunidade (app separada, pública e anónima).
const COMMUNITY_URL = 'https://nep-app.github.io/naosei/';

// ── Secção que abre/fecha ───────────────────────────────────────────────────
// Cartão com cabeçalho clicável. Fechada por defeito para a página não ocupar
// tanto espaço — a pessoa abre só o que quer mexer.
function Section({ icon, title, subtitle, defaultOpen = false, flat = false, children }) {
    const [open, setOpen] = useState(defaultOpen);
    return (
        // flat: dentro de um grupo (uma só caixa com linhas entre as secções).
        <div className={flat ? '' : 'bg-gray-800 border-gray-700 rounded-xl border overflow-hidden'}>
            <button
                onClick={() => setOpen(v => !v)}
                className="w-full flex items-center justify-between p-4 text-left"
            >
                <span className="font-semibold text-white flex items-center gap-2">
                    {icon}
                    <span>{title}</span>
                </span>
                <Icons.ChevronRight className={'w-5 h-5 text-gray-400 transition-transform flex-shrink-0 ' + (open ? 'rotate-90' : '')} />
            </button>
            {open && (
                <div className="px-4 pb-4">
                    {subtitle && <p className="text-xs text-gray-400 mb-3">{subtitle}</p>}
                    {children}
                </div>
            )}
        </div>
    );
}

// ── Apagar a conta e os dados ───────────────────────────────────────────────
// Um link discreto no fim da Conta; o ecrã diz o que apaga e o que NÃO consegue
// apagar, e pede a password da conta (não o PIN) antes de tocar em nada.
function DeleteAccount() {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const [password, setPassword] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    let demo = false;
    try { demo = localStorage.getItem('nep_demo') === '1'; } catch { /* sem armazenamento */ }
    if (demo) return null;
    const K = 'settings.deleteAccount.';
    const run = async () => {
        if (!password || busy) return;
        setBusy(true); setError(null);
        const res = await deleteAccountAndData({ auth: getFirebaseAuth(), db: getFirebaseDb(), password });
        if (res.ok) { window.location.reload(); return; }
        setBusy(false);
        setError(res.reason === 'password' ? 'errPassword' : res.reason === 'network' ? 'errNetwork' : 'errPartial');
    };
    if (!open) {
        return (
            <button onClick={() => setOpen(true)} className="w-full text-xs text-gray-500 hover:text-gray-300 underline pt-1">
                {t(K + 'link')}
            </button>
        );
    }
    return (
        <div className="border border-red-800/60 bg-red-950/30 rounded-lg p-4 space-y-3 text-sm">
            <p className="font-semibold text-white">{t(K + 'title')}</p>
            <p className="text-gray-200 leading-relaxed">{t(K + 'what')}</p>
            <div>
                <p className="text-gray-300 font-medium">{t(K + 'notDeleted')}</p>
                <ul className="list-disc pl-5 mt-1 space-y-1 text-xs text-gray-400 leading-relaxed">
                    <li>{t(K + 'notOther')}</li>
                    <li>{t(K + 'notBackup')}</li>
                    <li>{t(K + 'notResearch')}</li>
                </ul>
            </div>
            <p className="text-xs text-gray-400">{t(K + 'tip')}</p>
            <label className="block">
                <span className="text-xs text-gray-300">{t(K + 'password')}</span>
                <input
                    type="password" autoComplete="current-password" value={password}
                    onChange={(e) => { setPassword(e.target.value); setError(null); }}
                    className="mt-1 w-full bg-gray-900 border border-gray-600 rounded-lg px-3 py-2 text-white"
                />
            </label>
            {error && <p role="alert" className="text-amber-300 text-xs">{t(K + error)}</p>}
            <div className="flex gap-2">
                <button onClick={() => { setOpen(false); setPassword(''); setError(null); }} disabled={busy}
                    className="flex-1 bg-gray-700 hover:bg-gray-600 text-gray-200 py-2 rounded-lg font-medium disabled:opacity-50">
                    {t(K + 'cancel')}
                </button>
                <button onClick={run} disabled={busy || !password}
                    className="flex-1 bg-red-700 hover:bg-red-600 text-white py-2 rounded-lg font-medium disabled:opacity-50">
                    {busy ? t(K + 'working') : t(K + 'confirm')}
                </button>
            </div>
        </div>
    );
}

// ── Página inicial (só fora do demo; o demo usa sempre o relógio) ───────────
function LayoutSettings() {
    const { t } = useTranslation();
    const { layout } = useDemoPrefs();
    const options = [
        { id: 'relogio', name: t('settings.layoutClock') },
        { id: 'atual', name: t('settings.layoutCurrent') },
    ];
    return (
        <div className="space-y-2">
            {options.map(o => (
                <button
                    key={o.id}
                    onClick={() => saveAppLayout(o.id)}
                    aria-pressed={layout === o.id}
                    className={'w-full text-left px-4 py-3 rounded-lg border-2 transition-all ' +
                        (layout === o.id
                            ? 'bg-purple-600 border-purple-500 text-white font-semibold'
                            : 'bg-gray-700 border-gray-600 text-gray-300 hover:bg-gray-600')}
                >
                    {layout === o.id ? '✓ ' : ''}{o.name}
                </button>
            ))}
            <p className="text-xs text-gray-400">{t('settings.layoutCurrentLeaving')}</p>
        </div>
    );
}

// ── Cores ───────────────────────────────────────────────────────────────────
// No demo a escolha guarda-se à parte (não mexe nas cores da app a sério deste
// dispositivo) e mostra todos os temas, para comparar.
function ThemeSettings({ demo = false }) {
    const { t } = useTranslation();
    const [theme, setTheme] = useState(demo ? readDemoTheme : readAppTheme);
    const choose = (id) => {
        setTheme(id);
        if (demo) saveDemoTheme(id); else saveAppTheme(id);
        applyDemoTheme(id);
    };
    const options = demo
        ? DEMO_THEMES.map(th => ({ id: th.id, name: th.name }))
        : [{ id: 'atual', name: t('settings.themeCurrent') }, ...APP_THEMES.map(th => ({ id: th.id, name: th.name }))];
    return (
        <div className="space-y-2">
            {options.map(o => (
                <button
                    key={o.id}
                    onClick={() => choose(o.id)}
                    aria-pressed={theme === o.id}
                    className={'w-full text-left px-4 py-3 rounded-lg border-2 transition-all ' +
                        (theme === o.id
                            ? 'bg-purple-600 border-purple-500 text-white font-semibold'
                            : 'bg-gray-700 border-gray-600 text-gray-300 hover:bg-gray-600')}
                >
                    {theme === o.id ? '✓ ' : ''}{t('themes.' + o.id, o.name)}
                </button>
            ))}
        </div>
    );
}

// ── Guia de utilização (só a lista; secção própria no topo das Definições) ──
function GuideAccordion() {
    const { t, i18n } = useTranslation();
    const [openIdx, setOpenIdx] = useState(null);
    const guideSections = i18n.t('settings.guide', { returnObjects: true });
    if (!Array.isArray(guideSections)) return null;
    return (
        <div className="space-y-2">
            <p className="text-xs text-gray-400 mb-1">{t('settings.guideTapToLearn')}</p>
            {guideSections.map((s, i) => (
                <div key={i} className="rounded-lg overflow-hidden border border-gray-700">
                    <button
                        onClick={() => setOpenIdx(openIdx === i ? null : i)}
                        className="w-full flex items-center justify-between px-4 py-3 text-left bg-gray-700 hover:bg-gray-600 transition-colors"
                    >
                        <span className="flex items-center gap-2 text-sm font-medium text-gray-200">
                            <span>{s.emoji}</span>
                            <span>{s.title}</span>
                        </span>
                        <Icons.ChevronRight className={'w-4 h-4 text-gray-400 transition-transform flex-shrink-0 ' + (openIdx === i ? 'rotate-90' : '')} />
                    </button>
                    {openIdx === i && (
                        <div className="px-4 py-3 bg-gray-800 text-sm text-gray-300 leading-relaxed">
                            {s.content}
                        </div>
                    )}
                </div>
            ))}
        </div>
    );
}

// Estado da sincronização neste aparelho: o que está por enviar e o que
// aconteceu na última ida à nuvem. Serve para ver, em cada aparelho, onde é
// que a coisa pára (não sobe? não desce? deu erro?).
const SyncDiag = ({ pt }) => {
    const { syncInfo, countPendingItems, isSyncing } = useData();
    const [pending, setPending] = useState(null);
    React.useEffect(() => {
        let alive = true;
        if (countPendingItems) countPendingItems().then(n => { if (alive) setPending(n); });
        return () => { alive = false; };
    }, [countPendingItems, syncInfo, isSyncing]);
    const hora = (d) => d ? new Date(d).toLocaleTimeString(pt ? 'pt-PT' : 'en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '';
    let ultima;
    if (isSyncing || syncInfo?.running) ultima = pt ? 'A ir à nuvem agora…' : 'Talking to the cloud now…';
    else if (!syncInfo) ultima = pt ? 'Ainda não foi à nuvem desde que abriste a app.' : 'Has not talked to the cloud since you opened the app.';
    else if (syncInfo.ok) ultima = pt
        ? `Última ida à nuvem: ${hora(syncInfo.at)} · vieram ${syncInfo.pulled} · subiram ${syncInfo.pushed}`
        : `Last cloud check: ${hora(syncInfo.at)} · ${syncInfo.pulled} came in · ${syncInfo.pushed} went up`;
    else ultima = pt
        ? `A última ida à nuvem falhou (${hora(syncInfo.at)}): ${syncInfo.error}`
        : `The last cloud check failed (${hora(syncInfo.at)}): ${syncInfo.error}`;
    return (
        <div className="text-xs text-gray-400 bg-gray-900/50 rounded p-2 space-y-1">
            <div>{ultima}</div>
            {pending != null && (
                <div>{pt ? `Neste aparelho, por enviar: ${pending}` : `On this device, waiting to go up: ${pending}`}</div>
            )}
        </div>
    );
};

export const SettingsView = ({
    user,
    handleLogout,
    notificationsEnabled,
    requestNotificationPermission,
    onOpenLegalDoc,
    onOpenExport,
    onExportJSON,
    onImportJSON,
    onForceSync,
    isSyncing,
    lastSyncTime,
    firstUseDate,
    firstUseDateLocked
}) => {
    const { t, i18n } = useTranslation();
    const wordForm = useWordForm();
    const pt = i18n.language !== 'en';
    const [syncStatus, setSyncStatus] = useState(null);
    const importInputRef = useRef(null);
    const [pendingImportFile, setPendingImportFile] = useState(null);
    const [importing, setImporting] = useState(false);
    const [currentLang, setCurrentLang] = useState(i18n.language || 'pt');

    const handleImportPicked = (e) => {
        const file = e.target.files && e.target.files[0];
        e.target.value = ''; // permite escolher o mesmo ficheiro outra vez
        if (file) setPendingImportFile(file);
    };
    const confirmImport = async () => {
        if (!pendingImportFile || !onImportJSON) return;
        setImporting(true);
        try {
            await onImportJSON(pendingImportFile);
        } finally {
            setImporting(false);
            setPendingImportFile(null);
        }
    };

    // Exercício "surfar o impulso" (gate do UrgeSurfingModal na Home). ON por defeito.
    const [urgeExerciseOn, setUrgeExerciseOn] = useState(() =>
        localStorage.getItem('nep_urge_exercise') !== 'false'
    );
    const handleUrgeExerciseToggle = (on) => {
        setUrgeExerciseOn(on);
        localStorage.setItem('nep_urge_exercise', on ? 'true' : 'false');
    };

    // "Correu como querias?" — cartão no Início horas depois de um consumo.
    // DESLIGADO por defeito (só 'true' liga).
    const { consumptions: dataConsumptions = [] } = useData();
    const [askOutcomeOn, setAskOutcomeOn] = useState(() => isOutcomeAskOn());
    const handleAskOutcomeToggle = (on) => {
        setAskOutcomeOn(on);
        try { localStorage.setItem(OUTCOME_SETTING_KEY, on ? 'true' : 'false'); } catch { /* best-effort */ }
    };

    // Aviso dentro da app: "X consumos desde o último registo de bem-estar".
    const [nudgeOn, setNudgeOn] = useState(() => isWellbeingNudgeOn());
    const handleNudgeToggle = (on) => { setNudgeOn(on); setWellbeingNudge(on); };

    const { lockMode, setLockMode } = useAuth();
    const isDemo = (() => { try { return localStorage.getItem('nep_demo') === '1'; } catch { return false; } })();

    const [dataMode, setDataModeState] = useState(() => getDataMode() || 'cloud');
    const handleDataModeChange = (mode) => {
        setDataMode(mode);
        setDataModeState(mode);
    };

    // Modo disfarce (calculadora — destranca com o PIN de sempre, sem código à parte)
    const [disguiseOn, setDisguiseOn] = useState(() => safeLocalStorage.get('nep_disguise_enabled', false) === true);
    const [showDisguiseConfirm, setShowDisguiseConfirm] = useState(false);
    const [disguiseAck, setDisguiseAck] = useState(false);
    const requestToggleDisguise = () => {
        if (disguiseOn) {
            // Desligar → direto.
            safeLocalStorage.set('nep_disguise_enabled', false);
            safeLocalStorage.set('nep_disguise_code', '');
            setDisguiseOn(false);
        } else {
            // Ligar → primeiro confirmar que percebeu o gesto (não se pode esquecer).
            setDisguiseAck(false);
            setShowDisguiseConfirm(true);
        }
    };
    const confirmEnableDisguise = () => {
        safeLocalStorage.set('nep_disguise_enabled', true);
        safeLocalStorage.set('nep_disguise_code', '');
        setDisguiseOn(true);
        setShowDisguiseConfirm(false);
    };

    const LOCK_OPTIONS = [
        { value: 'on_hide', label: t('settings.lockOnHide'),  desc: t('settings.lockOnHideDesc') },
        { value: '5',       label: t('settings.lock5min'),    desc: t('settings.lock5minDesc') },
        { value: '15',      label: t('settings.lock15min'),   desc: t('settings.lock15minDesc') },
        { value: '60',      label: t('settings.lock60min'),   desc: t('settings.lock60minDesc') },
    ];

    const handleChangeLang = (lang) => {
        i18n.changeLanguage(lang);
        localStorage.setItem('nep_lang', lang);
        setCurrentLang(lang);
    };

    return (
        <div className="space-y-4">
            <h2 className="text-2xl font-bold text-white">
                {t('settings.title')}
            </h2>

            {/* ── Modo demo: dizer que é o demo e como sair (a barra de cima saiu) ── */}
            {isDemo && (
                <div className="bg-gray-800 border-gray-700 rounded-xl p-4 border flex items-center justify-between gap-3">
                    <p className="text-sm text-gray-300">{t('firebase.demoBanner')}</p>
                    <button
                        onClick={exitDemo}
                        className="shrink-0 bg-purple-600 hover:bg-purple-500 text-white text-sm rounded-lg px-3 py-1.5"
                    >
                        {t('firebase.demoExit')}
                    </button>
                </div>
            )}

            {/* ── Idioma: uma linha, com um seletor pequeno PT/EN ── */}
            <div className="bg-gray-800 border-gray-700 rounded-xl px-4 py-3 border flex items-center justify-between gap-3">
                <span className="font-semibold text-white flex items-center gap-2">
                    <span aria-hidden="true">🌐</span>
                    {currentLang === 'en' ? 'Language' : 'Idioma'}
                </span>
                <div role="group" aria-label={t('settings.language')} className="flex gap-0.5 p-0.5 rounded-full bg-gray-700/60 text-sm font-semibold">
                    {[['pt', 'PT'], ['en', 'EN']].map(([code, lbl]) => (
                        <button
                            key={code}
                            type="button"
                            aria-pressed={currentLang === code}
                            onClick={() => handleChangeLang(code)}
                            className={'px-3 py-1 rounded-full transition-colors ' + (currentLang === code ? 'bg-purple-600 text-white' : 'text-gray-300 hover:text-white')}
                        >
                            {lbl}
                        </button>
                    ))}
                </div>
            </div>

            {/* ── Guia e redução de danos: é o conteúdo mais útil, por isso fica à
                 vista (estava dentro de "Sobre, ajuda e legal"). ── */}
            <Section
                icon={<span className="text-lg" aria-hidden="true">📖</span>}
                title={pt ? 'Guia e redução de danos' : 'Guide & harm reduction'}
            >
                <GuideAccordion />
            </Section>

            {/* ── Início, cores e notificações (tudo junto) ── */}
            <Section
                icon={<Icons.Bell className="w-5 h-5 text-gray-400" />}
                title={t('settings.screenTitle')}
            >
                {/* A página inicial não aparece no demo (lá é sempre o relógio). */}
                {!isDemo && (
                    <>
                        <p className="text-sm font-semibold text-white mb-1">🕐 {t('settings.layoutTitle')}</p>
                        <p className="text-xs text-gray-400 mb-2">{t('settings.layoutSubtitle')}</p>
                        <LayoutSettings />
                        <div className="border-t border-gray-700 my-4" />
                    </>
                )}
                <p className="text-sm font-semibold text-white mb-1">🎨 {t('settings.themeTitle')}</p>
                <p className="text-xs text-gray-400 mb-2">{t('settings.themeSubtitle')}</p>
                <ThemeSettings demo={isDemo} />
                <div className="border-t border-gray-700 my-4" />
                <p className="text-sm font-semibold text-white mb-1">🔔 {pt ? 'Notificações' : 'Notifications'}</p>
                <p className="text-xs text-gray-400 mb-2">{pt
                    ? 'Lembretes que chegam mesmo com a app fechada.'
                    : 'Reminders that arrive even when the app is closed.'}</p>
                <PushRemindersSettings />

                {/* Surfar o impulso — ligado às metas: aparece quando consumir agora
                    quebraria uma meta. Fica aqui, junto dos outros avisos/lembretes. */}
                <div className="border-t border-gray-700 my-4" />
                <div className="flex items-center justify-between gap-3">
                    <div>
                        <p className="text-sm font-semibold text-white flex items-center gap-2">
                            🌊 {t('settings.urgeExercise')}
                        </p>
                        <p className="text-xs text-gray-400 mt-0.5">{t('settings.urgeExerciseDesc')}</p>
                    </div>
                    <button
                        onClick={() => handleUrgeExerciseToggle(!urgeExerciseOn)}
                        aria-label={t('settings.urgeExercise')}
                        className={`relative w-12 h-6 rounded-full transition-colors flex-shrink-0 ${urgeExerciseOn ? 'bg-purple-500' : 'bg-gray-600'}`}
                    >
                        <span style={{ background: '#fff' }} className={`absolute top-1 left-0 w-4 h-4 rounded-full shadow transition-transform ${urgeExerciseOn ? 'translate-x-7' : 'translate-x-1'}`} />
                    </button>
                </div>

                {/* "Correu como querias?" — desligado por defeito. Sem notificações,
                    sem pendentes: só um cartão no Início ao abrir a app. */}
                <div className="border-t border-gray-700 my-4" />
                <div className="flex items-center justify-between gap-3">
                    <div>
                        <p className="text-sm font-semibold text-white flex items-center gap-2">
                            💭 {t('settings.askOutcome', 'Perguntar depois se correu como querias')}
                        </p>
                        <p className="text-xs text-gray-400 mt-0.5">{t('settings.askOutcomeDesc', 'Entre 3 e 36 horas depois de um consumo, aparece um cartão discreto no Início: «correu como querias?». Respondes ou dispensas. Sem notificações e nada fica por responder.')}</p>
                    </div>
                    <button
                        onClick={() => handleAskOutcomeToggle(!askOutcomeOn)}
                        role="switch"
                        aria-checked={askOutcomeOn}
                        aria-label={t('settings.askOutcome', 'Perguntar depois se correu como querias')}
                        className={`relative w-12 h-6 rounded-full transition-colors flex-shrink-0 ${askOutcomeOn ? 'bg-purple-500' : 'bg-gray-600'}`}
                    >
                        <span style={{ background: '#fff' }} className={`absolute top-1 left-0 w-4 h-4 rounded-full shadow transition-transform ${askOutcomeOn ? 'translate-x-7' : 'translate-x-1'}`} />
                    </button>
                </div>
                {/* Aviso do bem-estar — ligado por defeito, no máximo uma vez por dia. */}
                <div className="border-t border-gray-700 my-4" />
                <div className="flex items-center justify-between gap-3">
                    <div>
                        <p className="text-sm font-semibold text-white flex items-center gap-2">
                            💚 {t('settings.wellbeingNudge')}
                        </p>
                        <p className="text-xs text-gray-400 mt-0.5">{t('settings.wellbeingNudgeDesc')}</p>
                    </div>
                    <button
                        onClick={() => handleNudgeToggle(!nudgeOn)}
                        role="switch"
                        aria-checked={nudgeOn}
                        aria-label={t('settings.wellbeingNudge')}
                        className={`relative w-12 h-6 rounded-full transition-colors flex-shrink-0 ${nudgeOn ? 'bg-purple-500' : 'bg-gray-600'}`}
                    >
                        <span style={{ background: '#fff' }} className={`absolute top-1 left-0 w-4 h-4 rounded-full shadow transition-transform ${nudgeOn ? 'translate-x-7' : 'translate-x-1'}`} />
                    </button>
                </div>
                {/* Como a app fala de ti (cansada · cansado · cansade). Só visual:
                    os registos gravam sempre a palavra original. */}
                <div className="border-t border-gray-700 my-4" />
                <WordFormSettings />
                {/* Opções da intenção: esconder / mudar o nome de cada botão. */}
                <div className="border-t border-gray-700 my-4" />
                <details className="group">
                    <summary className="cursor-pointer list-none flex items-center justify-between text-sm font-semibold text-white">
                        <span>🏷️ {t('intention.optsTitle', 'Opções da intenção')}</span>
                        <span className="text-gray-400 group-open:rotate-180 transition-transform">▾</span>
                    </summary>
                    <div className="mt-3"><IntentionOptionsSettings consumptions={dataConsumptions} /></div>
                </details>
            </Section>

            {/* As secções que abrem/fecham ficam numa só caixa, separadas por linhas. */}
            <div className="bg-gray-800 border border-gray-700 rounded-xl overflow-hidden divide-y divide-gray-700">
            {/* ── Investigação: SÓ aparece na conta da investigadora. A porta a
                 sério é a regra do servidor (firestore.rules); isto é a montra. ── */}
            {!isDemo && user?.uid === RESEARCH_ADMIN_UID && (
                <Section flat
                    icon={<span className="text-lg" aria-hidden="true">🔬</span>}
                    title={pt ? 'Investigação' : 'Research'}
                    subtitle={pt ? 'As fichas semanais de quem contribui (só tu vês isto).' : 'Weekly records from contributors (only you see this).'}
                >
                    <ResearchViewer />
                </Section>
            )}
            {/* ── Os meus dados (abre/fecha): sincronizar + exportar/backup/importar ── */}
            <Section flat
                icon={<Icons.RefreshCw className="w-5 h-5 text-gray-400" />}
                title={pt ? 'Os meus dados' : 'My data'}
                subtitle={pt
                    ? 'Como são guardados, cópia de segurança, sincronizar e recuperar.'
                    : 'How they are stored, backup, sync and restore.'}
            >
                <div className="space-y-3 text-gray-300">
                    {/* Modo de dados (como são guardados/partilhados) */}
                    <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">{pt ? 'Como os dados são guardados' : 'How data is stored'}</p>
                    <div className="space-y-2">
                        {[
                            // As descrições aqui têm de dizer o mesmo que o ecrã de escolha
                            // inicial. Antes diziam "backup seguro, recomendado" e "resumos
                            // anónimos" — nenhuma das duas coisas é exacta (ver SEGURANCA.md,
                            // S-01 e S-04), e é aqui que a pessoa muda de ideias mais tarde.
                            { id: 'local', icon: '📱', label: pt ? 'Só local' : 'Local only', desc: pt ? 'Só neste dispositivo. Nada sai daqui — e não há backup.' : 'This device only. Nothing leaves it — and there is no backup.' },
                            { id: 'cloud', icon: '🔒', label: pt ? 'Cloud encriptado' : 'Cloud encrypted', desc: pt ? 'Backup cifrado no telemóvel antes de subir. Um PIN de 4 dígitos não trava quem consiga ler o servidor.' : 'Backup encrypted on your phone before upload. A 4-digit PIN does not stop anyone able to read the server.' },
                            { id: 'research', icon: '🔬', label: pt ? 'Partilhar investigação' : 'Share research', desc: pt ? 'Cloud + resumos semanais pseudonimizados (sem textos) para investigação.' : 'Cloud + pseudonymous weekly summaries (no text) for research.' },
                        ].map(opt => (
                            <button
                                key={opt.id}
                                onClick={() => handleDataModeChange(opt.id)}
                                className={
                                    'w-full text-left px-4 py-3 rounded-lg border-2 transition-all flex items-start gap-3 ' +
                                    (dataMode === opt.id
                                        ? 'bg-purple-900/40 border-purple-500'
                                        : 'bg-gray-700 border-gray-600 hover:bg-gray-600')
                                }
                            >
                                <span className="text-xl mt-0.5">{opt.icon}</span>
                                <div>
                                    <div className="font-medium text-sm text-white">{opt.label}</div>
                                    <div className="text-xs text-gray-400 mt-0.5">{opt.desc}</div>
                                </div>
                                {dataMode === opt.id && <span className="ml-auto text-purple-400 text-lg">✓</span>}
                            </button>
                        ))}
                    </div>

                    <div className="border-t border-gray-700 my-1" />
                    <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">{pt ? 'Cópia de segurança e sincronização' : 'Backup and sync'}</p>
                    <p className="text-sm">{t('settings.syncDescription')}</p>

                    {lastSyncTime && (
                        <div className="text-xs text-gray-400 bg-gray-900/50 rounded p-2">
                            {t('settings.lastSync')} {new Date(lastSyncTime).toLocaleString(currentLang === 'pt' ? 'pt-PT' : 'en-GB')}
                        </div>
                    )}

                    <button
                        onClick={async () => {
                            setSyncStatus({ type: 'loading', message: t('settings.syncing') });
                            try {
                                const result = await onForceSync();
                                const total = (result?.pushed || 0) + (result?.pulled || 0);
                                const okMsg = total > 0 ? t('settings.syncRecords', { count: total }) : t('settings.syncUpToDate');
                                // Registos que não abrem com este PIN não podem passar por "tudo certo".
                                const zomb = result?.zombies || 0;
                                setSyncStatus({ type: 'success', message: zomb > 0 ? `${okMsg} ${t('settings.syncZombies', { count: zomb })}` : okMsg });
                            } catch (error) {
                                setSyncStatus({ type: 'error', message: `❌ ${error?.message || t('common.error')}` });
                            }
                            setTimeout(() => setSyncStatus(null), 8000);
                        }}
                        disabled={isSyncing}
                        className={
                            'w-full py-3 rounded-lg transition-all font-medium flex items-center justify-center gap-2 ' +
                            (isSyncing
                                ? 'bg-gray-600 text-gray-300 cursor-not-allowed'
                                : 'bg-gradient-to-r from-orange-500 to-red-500 text-white hover:from-orange-600 hover:to-red-600')
                        }
                    >
                        <Icons.RefreshCw className={'w-4 h-4' + (isSyncing ? ' animate-spin' : '')} />
                        {isSyncing ? t('settings.syncing') : t('settings.syncNow')}
                    </button>

                    {syncStatus && (
                        <div className={
                            'rounded p-3 text-sm flex items-start justify-between gap-2 ' +
                            (syncStatus.type === 'success' ? 'bg-green-900/40 border border-green-600/50 text-green-300' :
                             syncStatus.type === 'loading' ? 'bg-gray-700 border border-gray-600 text-gray-300' :
                             'bg-red-900/40 border border-red-600/50 text-red-300')
                        }>
                            <span>{syncStatus.message}</span>
                            {syncStatus.type !== 'loading' && (
                                <button onClick={() => setSyncStatus(null)} className="text-current opacity-60 hover:opacity-100 shrink-0">✕</button>
                            )}
                        </div>
                    )}

                    <SyncDiag pt={pt} />

                    <div className="border-t border-gray-700 my-1" />

                    <button
                        onClick={onOpenExport}
                        className="w-full bg-gradient-to-r from-purple-500 to-indigo-500 text-white py-3 rounded-lg hover:from-purple-600 hover:to-indigo-600 transition-all font-medium flex items-center justify-center gap-2"
                    >
                        <Icons.Download className="w-4 h-4" />
                        {t('settings.exportButton')}
                    </button>
                    <button
                        onClick={onExportJSON}
                        className="w-full bg-gray-700 hover:bg-gray-600 text-gray-300 border border-gray-600 py-3 rounded-lg transition-all font-medium flex items-center justify-center gap-2"
                    >
                        <Icons.Download className="w-4 h-4" />
                        {t('settings.backupJSONButton')}
                    </button>
                    <p className="text-xs text-gray-500">{t('settings.backupJSONDescription')}</p>

                    {onImportJSON && (
                        <>
                            <div className="border-t border-gray-700 my-1" />
                            <button
                                onClick={() => importInputRef.current && importInputRef.current.click()}
                                className="w-full bg-gray-700 hover:bg-gray-600 text-gray-300 border border-gray-600 py-3 rounded-lg transition-all font-medium flex items-center justify-center gap-2"
                            >
                                <Icons.Upload className="w-4 h-4" />
                                {t('settings.importJSONButton')}
                            </button>
                            <p className="text-xs text-gray-500">{t('settings.importJSONDescription')}</p>
                            <input
                                ref={importInputRef}
                                type="file"
                                accept="application/json,.json"
                                onChange={handleImportPicked}
                                className="hidden"
                            />
                        </>
                    )}
                </div>
            </Section>

            {/* ── Segurança e bloqueio (bloqueio automático + modo disfarce juntos) ── */}
            <Section flat
                icon={<Icons.Shield className="w-5 h-5 text-gray-400" />}
                title={pt ? 'Segurança e bloqueio' : 'Security & lock'}
                subtitle={pt ? 'Bloqueio automático e modo disfarce.' : 'Auto-lock and disguise mode.'}
            >
                {/* Bloqueio automático */}
                <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">{t('settings.autoLock')}</p>
                <div className="space-y-2">
                    {LOCK_OPTIONS.map(opt => (
                        <button
                            key={opt.value}
                            onClick={() => setLockMode(opt.value)}
                            className={
                                'w-full text-left px-4 py-3 rounded-lg border-2 transition-all ' +
                                (lockMode === opt.value
                                    ? 'bg-purple-900/40 border-purple-500 text-white'
                                    : 'bg-gray-700 border-gray-600 text-gray-300 hover:bg-gray-600')
                            }
                        >
                            <div className="font-medium text-sm">{opt.label}</div>
                            <div className="text-xs text-gray-400 mt-0.5">{opt.desc}</div>
                        </button>
                    ))}
                </div>

                {/* Modo disfarce */}
                <div className="border-t border-gray-700 my-4" />
                <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1">🎭 {pt ? 'Modo disfarce' : 'Disguise mode'}</p>
                <p className="text-xs text-gray-500 mb-3">{pt ? 'A app abre como calculadora; só um gesto secreto revela a NEP.' : 'The app opens as a calculator; only a secret gesture reveals NEP.'}</p>
                <div className="space-y-3">
                    <div className="flex items-center justify-between gap-3">
                        <span className={'text-sm ' + (disguiseOn ? 'text-green-300' : 'text-gray-300')}>
                            {disguiseOn ? (pt ? '✅ Ativado' : '✅ Enabled') : (pt ? 'Desativado' : 'Disabled')}
                        </span>
                        <button
                            onClick={requestToggleDisguise}
                            aria-label={pt ? 'Modo disfarce' : 'Disguise mode'}
                            className={`relative w-12 h-6 rounded-full transition-colors flex-shrink-0 ${disguiseOn ? 'bg-purple-500' : 'bg-gray-600'}`}
                        >
                            <span style={{ background: '#fff' }} className={`absolute top-1 left-0 w-4 h-4 rounded-full shadow transition-transform ${disguiseOn ? 'translate-x-7' : 'translate-x-1'}`} />
                        </button>
                    </div>
                    {/* Como entrar (gesto fixo, não personalizável) */}
                    <div className="bg-gray-900/40 border border-gray-700 rounded-lg p-3 text-xs text-gray-300 leading-relaxed">
                        <p className="font-semibold text-white mb-1">{pt ? 'Como entrar na NEP:' : 'How to enter NEP:'}</p>
                        <p>{pt
                            ? 'Ao abrir, aparece uma calculadora. Carrega em AC 3 vezes → escreve o teu PIN (aparece escondido, ••••) → "=". É sempre este gesto (não muda). Uma conta normal nunca revela nada.'
                            : 'On open, a calculator appears. Press AC 3 times → type your PIN (shown hidden, ••••) → "=". It is always this gesture (it never changes). Normal maths reveals nothing.'}</p>
                    </div>

                    {/* Rede de segurança — deixar bem claro */}
                    <div className="bg-yellow-900/15 border border-yellow-700/40 rounded-lg p-3 text-xs text-yellow-300/90 leading-relaxed">
                        {pt
                            ? '🛟 Se ficares mesmo trancada fora: apagar os dados do site / reinstalar a app DESLIGA o disfarce. Os teus dados na nuvem ficam seguros — recuperas com o teu PIN.'
                            : '🛟 If you ever get locked out: clearing the site data / reinstalling the app TURNS OFF the disguise. Your cloud data stays safe — you recover it with your PIN.'}
                    </div>

                    {/* Ajuda por email */}
                    <a
                        href="mailto:nep.app@proton.me?subject=Ajuda%20NEP"
                        className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-gray-700 hover:bg-gray-600 text-gray-200 text-sm font-medium border border-gray-600"
                    >
                        ✉️ {pt ? 'Preciso de ajuda (enviar email)' : 'I need help (send email)'}
                    </a>

                    {disguiseOn && (
                        <p className="text-xs text-gray-500">
                            {pt ? 'Testa: fecha a app por completo, reabre, e confirma que entras com AC 3× + PIN + "=".' : 'Test it: fully close the app, reopen, and confirm you get in with AC 3× + PIN + "=".'}
                        </p>
                    )}
                </div>
            </Section>

            {/* ── Conta (no fim, abre/fecha) ── */}
            <Section flat
                icon={<Icons.User className="w-5 h-5 text-gray-400" />}
                title={t('settings.account')}
            >
                <div className="space-y-3 text-gray-300">
                    <div className="flex items-center gap-2">
                        <span className="text-sm font-medium">{t('settings.emailLabel')}</span>
                        <span className="text-sm">{user?.email || t('settings.emailNotAvailable')}</span>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-medium">📅 {t('settings.firstUseLabel')}</span>
                        {/* O "primeiro dia" é a data do registo mais antigo (recupera-se
                            sozinho após reinstalar) — é fixo, não se edita à mão. */}
                        <span className="text-sm">
                            {firstUseDate
                                ? firstUseDate.toLocaleDateString(pt ? 'pt-PT' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
                                : '—'}
                        </span>
                    </div>
                    <button
                        onClick={handleLogout}
                        className="bg-red-900/30 hover:bg-red-900/50 text-red-400 border-red-700/50 w-full py-3 rounded-lg transition-all font-medium border flex items-center justify-center gap-2"
                    >
                        <Icons.LogOut className="w-4 h-4" />
                        {t('settings.logout')}
                    </button>
                    <DeleteAccount />
                </div>
            </Section>

            {/* ── Sobre, ajuda e legal (tudo no mesmo dropdown) ── */}
            <Section flat
                icon={<Icons.Info className="w-5 h-5 text-gray-400" />}
                title={pt ? 'Sobre, contacto e legal' : 'About, contact & legal'}
            >
                <div className="space-y-4 text-sm text-gray-300">
                    {/* Sobre */}
                    <div className="space-y-1">
                        <p><strong>{t('settings.appName')}</strong></p>
                        <p className="text-xs italic">{t('settings.tagline')}</p>
                        <p className="text-xs italic">{applyWordForm(t('settings.motto'), wordForm)}</p>
                        <div className="mt-3 pt-3 border-t text-xs border-gray-700 text-gray-400">
                            <p>{t('settings.version', { version: APP_VERSION })}</p>
                            <p className="mt-1">{t('settings.copyright')}</p>
                        </div>
                    </div>

                    {/* Contacto */}
                    <div className="pt-2 border-t border-gray-700">
                        <p className="font-medium text-gray-200 mb-2 flex items-center gap-2">
                            ✉️ {pt ? 'Contacto e ajuda' : 'Contact & help'}
                        </p>
                        <p className="text-xs text-gray-400 mb-2">
                            {pt
                                ? 'Dúvidas, sugestões ou precisas de ajuda? Escreve para:'
                                : 'Questions, suggestions or need help? Write to:'}
                        </p>
                        <a
                            href="mailto:nep.app@proton.me?subject=Ajuda%20NEP"
                            className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-gray-700 hover:bg-gray-600 text-gray-200 text-sm font-medium border border-gray-600"
                        >
                            ✉️ nep.app@proton.me
                        </a>
                    </div>

                    {/* Legal e ética */}
                    <div className="pt-2 border-t border-gray-700">
                        <p className="font-medium text-gray-200 mb-2 flex items-center gap-2">
                            <Icons.FileText className="w-4 h-4 text-gray-400" />
                            {pt ? 'Legal e ética' : 'Legal & ethics'}
                        </p>
                        <div className="space-y-2">
                            <button
                                onClick={() => onOpenLegalDoc('license')}
                                className="bg-gray-700 hover:bg-gray-600 text-gray-200 border-gray-600 w-full py-3 px-4 rounded-lg transition-all font-medium border flex items-center justify-between"
                            >
                                <span className="flex items-center gap-2"><span>📜</span><span>{t('settings.license')}</span></span>
                                <Icons.ChevronRight className="w-4 h-4" />
                            </button>
                            <button
                                onClick={() => onOpenLegalDoc('terms')}
                                className="bg-gray-700 hover:bg-gray-600 text-gray-200 border-gray-600 w-full py-3 px-4 rounded-lg transition-all font-medium border flex items-center justify-between"
                            >
                                <span className="flex items-center gap-2"><span>📋</span><span>{t('settings.terms')}</span></span>
                                <Icons.ChevronRight className="w-4 h-4" />
                            </button>
                            <button
                                onClick={() => onOpenLegalDoc('governance')}
                                className="bg-gray-700 hover:bg-gray-600 text-gray-200 border-gray-600 w-full py-3 px-4 rounded-lg transition-all font-medium border flex items-center justify-between"
                            >
                                <span className="flex items-center gap-2"><span>⚖️</span><span>{t('settings.governance')}</span></span>
                                <Icons.ChevronRight className="w-4 h-4" />
                            </button>
                        </div>
                    </div>
                </div>
            </Section>

            </div>
            {/* ── Comunidade / Fórum (atalho externo; depois das definições, não no meio delas) ── */}
            <div className="bg-gray-800 border-gray-700 rounded-xl p-4 border">
                <h3 className="font-semibold text-white mb-1 flex items-center gap-2">
                    💬 {pt ? 'Comunidade' : 'Community'}
                </h3>
                <p className="text-xs text-gray-400 mb-3">
                    {pt
                        ? 'Um fórum anónimo de apoio entre pessoas — observar, não julgar.'
                        : 'An anonymous peer-support forum — notice, don\'t judge.'}
                </p>
                <a
                    href={COMMUNITY_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full bg-transparent border-2 border-purple-500 text-purple-300 py-3 rounded-lg hover:bg-purple-500/10 transition-all font-medium flex items-center justify-center gap-2"
                >
                    <span>💬</span>
                    {pt ? 'Abrir a Comunidade' : 'Open the Community'}
                    <span aria-hidden="true">↗</span>
                </a>
                <p className="text-xs text-gray-500 mt-2 leading-relaxed">
                    {pt
                        ? 'Abre num sítio à parte, no navegador. É público — o que escreveres lá pode ser lido por outras pessoas. O teu diário privado continua fechado à chave e não vai contigo.'
                        : 'Opens separately in your browser. It is public — what you write there can be read by others. Your private journal stays locked and does not go with you.'}
                </p>
            </div>

            {/* ── Privacidade e segurança (no fundo, sem repetir) ── */}
            <div className="bg-gray-800/40 border-gray-700 rounded-xl p-4 border border-gray-700">
                <div className="flex items-start gap-2">
                    <Icons.Shield className="w-5 h-5 text-gray-400 flex-shrink-0 mt-0.5" />
                    <div className="text-sm text-white">
                        <p className="font-medium mb-1">{t('settings.privacy')}</p>
                        <p className="text-xs opacity-90">{t('settings.privacyText')}</p>
                    </div>
                </div>
            </div>

            {/* Confirmação ao ATIVAR o modo disfarce — a pessoa tem de perceber o
                gesto e reconhecer que não se pode esquecer (não é personalizável). */}
            {showDisguiseConfirm && (
                <div className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center p-4 z-[60]" onClick={() => setShowDisguiseConfirm(false)}>
                    <div className="bg-gray-800 rounded-2xl p-6 max-w-md w-full max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
                        <h3 className="font-semibold text-white mb-3 flex items-center gap-2 text-lg">
                            <span>🎭</span>
                            {pt ? 'Antes de ativar o disfarce' : 'Before enabling the disguise'}
                        </h3>

                        <p className="text-sm text-gray-300 mb-3 leading-relaxed">
                            {pt
                                ? 'A partir de agora, a app abre como uma calculadora normal. Para entrares na NEP tens de fazer sempre este gesto:'
                                : 'From now on, the app opens as a normal calculator. To enter NEP you must always do this gesture:'}
                        </p>

                        <div className="bg-gray-900/50 border border-gray-700 rounded-lg p-4 text-sm text-white mb-3 leading-relaxed">
                            <p className="font-semibold mb-1">📱 {pt ? 'Calculadora' : 'Calculator'}</p>
                            <p className="whitespace-pre-line">{pt
                                ? '1) Carrega em AC 3 vezes seguidas.\n2) Escreve o teu PIN — vai aparecer escondido (••••).\n3) Carrega em "=".'
                                : '1) Press AC 3 times in a row.\n2) Type your PIN — it shows hidden (••••).\n3) Press "=".'}
                            </p>
                            <p className="mt-2 text-xs text-gray-400">{pt
                                ? 'É sempre este gesto — não muda e não é personalizável. Fazer contas normais nunca revela nada.'
                                : 'It is always this gesture — it never changes and can\'t be customized. Doing normal maths never reveals anything.'}</p>
                        </div>

                        <div className="bg-yellow-900/15 border border-yellow-700/40 rounded-lg p-3 text-xs text-yellow-300/90 mb-3 leading-relaxed">
                            {pt
                                ? '🛟 Rede de segurança: se alguma vez te esqueceres e ficares trancada fora, apagar os dados do site / reinstalar a app DESLIGA o disfarce. Os teus dados na nuvem ficam seguros — recuperas com o teu PIN.'
                                : '🛟 Safety net: if you ever forget and get locked out, clearing the site data / reinstalling the app TURNS OFF the disguise. Your cloud data stays safe — you recover it with your PIN.'}
                        </div>

                        <div className="bg-gray-900/50 border border-gray-700 rounded-lg p-3 text-xs text-gray-300 mb-4 leading-relaxed">
                            {pt
                                ? 'Guarda este email para pedires ajuda caso te esqueças do gesto: '
                                : 'Save this email to ask for help if you forget the gesture: '}
                            <span className="font-semibold text-white select-all">nep.app@proton.me</span>
                        </div>

                        <label className="flex items-start gap-3 mb-4 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={disguiseAck}
                                onChange={(e) => setDisguiseAck(e.target.checked)}
                                className="mt-0.5 w-5 h-5 accent-purple-500 flex-shrink-0"
                            />
                            <span className="text-sm text-gray-200">
                                {pt
                                    ? 'Percebi o gesto (AC 3× → PIN → =) e comprometo-me a não me esquecer.'
                                    : 'I understand the gesture (AC 3× → PIN → =) and I commit to not forgetting it.'}
                            </span>
                        </label>

                        <div className="flex gap-3">
                            <button
                                onClick={() => setShowDisguiseConfirm(false)}
                                className="flex-1 py-3 rounded-lg bg-gray-700 hover:bg-gray-600 text-gray-200 font-medium"
                            >
                                {pt ? 'Cancelar' : 'Cancel'}
                            </button>
                            <button
                                onClick={confirmEnableDisguise}
                                disabled={!disguiseAck}
                                className={
                                    'flex-1 py-3 rounded-lg font-medium transition-all ' +
                                    (disguiseAck
                                        ? 'bg-purple-500 hover:bg-purple-600 text-white'
                                        : 'bg-gray-700 text-gray-500 cursor-not-allowed')
                                }
                            >
                                {pt ? 'Ativar disfarce' : 'Enable disguise'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Confirmação de importação */}
            {pendingImportFile && (
                <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-[60]" onClick={() => !importing && setPendingImportFile(null)}>
                    <div className="bg-gray-800 rounded-2xl p-6 max-w-md w-full" onClick={(e) => e.stopPropagation()}>
                        <h3 className="font-semibold text-white mb-2 flex items-center gap-2">
                            <Icons.Upload className="w-5 h-5" />
                            {t('settings.importConfirmTitle')}
                        </h3>
                        <p className="text-sm text-gray-300 mb-1">
                            {t('settings.importConfirmBody', { file: pendingImportFile.name })}
                        </p>
                        <p className="text-xs text-gray-500 mb-4">
                            {t('settings.importConfirmNote')}
                        </p>
                        <div className="flex gap-3">
                            <button
                                onClick={() => setPendingImportFile(null)}
                                disabled={importing}
                                className="flex-1 bg-gray-700 hover:bg-gray-600 text-gray-300 py-2.5 rounded-lg transition-all font-medium disabled:opacity-50"
                            >
                                {t('common.cancel')}
                            </button>
                            <button
                                onClick={confirmImport}
                                disabled={importing}
                                className="flex-1 bg-gradient-to-r from-purple-500 to-indigo-500 text-white py-2.5 rounded-lg hover:from-purple-600 hover:to-indigo-600 transition-all font-medium disabled:opacity-50 flex items-center justify-center gap-2"
                            >
                                {importing ? t('settings.importing') : t('settings.importConfirmButton')}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};
