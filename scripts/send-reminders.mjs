/**
 * "Carteiro" dos lembretes push — corre no GitHub Actions (cron).
 *
 * Lê as preferências de lembretes de cada utilizador em users/{uid}/push/prefs,
 * vê quais estão na hora (no fuso horário do utilizador) e ainda não foram enviados
 * hoje, e envia a notificação push via Firebase Cloud Messaging.
 *
 * Autentica-se com a service account (secret FIREBASE_SERVICE_ACCOUNT). Como é admin,
 * lê o Firestore diretamente. NÃO consegue ler os dados cifrados do utilizador (não
 * tem o PIN), por isso o lembrete dispara à hora marcada — texto sempre discreto.
 */
import admin from 'firebase-admin';
import { reminderDay } from './reminder-day.mjs';

const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
if (!raw) {
  console.error('Falta o secret FIREBASE_SERVICE_ACCOUNT.');
  process.exit(1);
}
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(raw)) });
const db = admin.firestore();

// Mensagens DISCRETAS de propósito — nunca revelam consumo/detalhes no ecrã bloqueado.
// O título é "Lembrete" (não "NEP"): no ecrã bloqueado o nome da substância
// denunciava a app, mesmo com o disfarce de calculadora ligado.
const MESSAGES = {
  'log-mg':         { title: 'Lembrete', body: 'Tens um registo pendente para hoje. 🙂' },
  'log-emotions':   { title: 'Lembrete', body: 'Um momento para ti — como te sentes?' },
  'log-wellbeing':  { title: 'Lembrete', body: 'Tens um registo pendente para hoje. 🙂' },
  'log-reflection': { title: 'Lembrete', body: 'Um momento para pensar no teu dia.' },
  'bedtime':        { title: 'Lembrete', body: 'Hora de começar a abrandar para dormir. 🌙' },
  'custom':         { title: 'Lembrete', body: 'Lembrete.' },
};

// Hora atual no fuso do utilizador → { date: 'YYYY-MM-DD', minutes: h*60+m }
function nowInTz(tz) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz || 'Europe/Lisbon', hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date());
  const g = (t) => parts.find(p => p.type === t)?.value;
  const date = `${g('year')}-${g('month')}-${g('day')}`;
  let hh = parseInt(g('hour'), 10);
  if (hh === 24) hh = 0; // alguns ambientes devolvem 24 à meia-noite
  return { date, minutes: hh * 60 + parseInt(g('minute'), 10) };
}

// O cron grátis do GitHub é estrangulado e corre ~de hora a hora, ÀS VEZES COM
// BURACOS DE 3H. Por isso NÃO usamos uma janela curta (que perdia o lembrete se
// o buraco fosse maior): o lembrete dispara na PRIMEIRA corrida que aconteça
// DEPOIS da hora marcada, uma vez por dia (o dedup 'sent' diário evita repetir).
// Assim chega sempre — pode é chegar mais tarde do que a hora exata.

// Modo de teste: FORCE=true ignora a hora e o dedup diário (envia todos os
// lembretes ligados, uma vez). Ativado pelo input 'force' do workflow_dispatch.
const FORCE = process.env.FORCE === 'true';

async function run() {
  if (FORCE) console.log('MODO FORÇADO: ignora hora e dedup (teste).');
  // 🔐 As preferências vivem agora em `pushPrefs/{uid}`, FORA da árvore do
  // utilizador (ver docs/SEGURANCA.md). Enquanto houver aparelhos por migrar,
  // lê-se também o caminho antigo `users/{uid}/push/prefs` — a app move cada
  // documento assim que o aparelho volta a registar a morada.
  const [newSnap, legacySnap] = await Promise.all([
    db.collection('pushPrefs').get(),
    db.collectionGroup('push').get(),
  ]);
  const docs = [
    ...newSnap.docs,
    ...legacySnap.docs.filter(d => d.id === 'prefs'),
  ];
  console.log(`Preferências: ${newSnap.size} novas + ${legacySnap.docs.filter(d => d.id === 'prefs').length} por migrar.`);
  let sentCount = 0;
  // 🔐 O repositório é PÚBLICO e o registo de cada volta também se lê de fora:
  // aqui só totais. Nunca uid, aparelho, tipo de lembrete nem e.message.
  const failCount = {};

  for (const docSnap of docs) {
    const data = docSnap.data() || {};
    const reminders = Array.isArray(data.reminders) ? data.reminders : [];

    // UMA morada por aparelho: o mapa `tokens` tem { <deviceId>: { token, ... } }.
    // Recuo para o formato antigo (campo único `token`) enquanto houver docs por migrar.
    // Cada destino leva a sua CHAVE, para podermos apagar só o que der erro.
    // A mesma morada pode lá estar mais do que uma vez (versões até à 9.11.6):
    // envia-se uma só vez, e se der erro apagam-se todas as cópias.
    const targets = []; // { keys, token }  (key '_legacy' = campo antigo `token`)
    const addTarget = (key, token) => {
      const same = targets.find(x => x.token === token);
      if (same) same.keys.push(key); else targets.push({ keys: [key], token });
    };
    if (data.tokens && typeof data.tokens === 'object') {
      for (const [devId, entry] of Object.entries(data.tokens)) {
        const tk = entry && entry.token;
        if (tk) addTarget(devId, tk);
      }
    }
    if (data.token) addTarget('_legacy', data.token);
    if (targets.length === 0 || reminders.length === 0) continue;

    const { date, minutes: nowMin } = nowInTz(data.tz);
    const sent = { ...(data.sent || {}) };
    let changed = false;

    for (const r of reminders) {
      if (!r || r.enabled === false) continue;
      const rMin = (parseInt(r.hour, 10) || 0) * 60 + (parseInt(r.minute, 10) || 0);
      const day = FORCE ? date : reminderDay(date, nowMin, rMin);
      if (!day) continue;
      if (!FORCE && sent[r.id] === day) continue; // já enviado nesse dia (ignorado em teste)

      const msg = MESSAGES[r.id] || MESSAGES.custom;

      // Enviar para TODAS as moradas deste utilizador (telemóvel, PC…). Uma falha
      // numa morada não impede as outras. O dedup diário é por lembrete (não por
      // aparelho): marcamos 'enviado hoje' se pelo menos uma morada aceitou.
      let anyOk = false;
      for (const target of targets) {
        try {
          // Payload 'notification' → o sistema mostra sozinho (fiável com a app fechada).
          // O service worker NÃO tem onBackgroundMessage, por isso NÃO há duplicado.
          await admin.messaging().send({
            token: target.token,
            notification: { title: msg.title, body: msg.body },
            webpush: {
              // Urgency: high — sem isto, o Android (sobretudo Xiaomi/MIUI) segura
              // as mensagens em segundo plano e "não chega nada". Lição de uma PWA
              // que funciona no mesmo aparelho (ver PUSH_NOTIFICATIONS.md).
              headers: { Urgency: 'high' },
              notification: {
                icon: 'https://nep-app.github.io/nep-app/icon-192.png',
                badge: 'https://nep-app.github.io/nep-app/icon-192.png',
                tag: `nep-${r.id}`,
              },
              fcmOptions: { link: 'https://nep-app.github.io/nep-app/' },
            },
          });
          anyOk = true;
          sentCount++;
        } catch (e) {
          failCount[e.code || 'outro'] = (failCount[e.code || 'outro'] || 0) + 1;
          // Morada morta → apagar SÓ essa entrada (não as outras), para não tentar sempre.
          if (e.code === 'messaging/registration-token-not-registered') {
            // Nota: para apagar um campo ANINHADO com set(merge), usa-se a forma de
            // objeto aninhado ({ tokens: { <key>: delete } }), não a chave com ponto.
            const field = {};
            for (const key of target.keys) {
              if (key === '_legacy') field.token = admin.firestore.FieldValue.delete();
              else (field.tokens = field.tokens || {})[key] = admin.firestore.FieldValue.delete();
            }
            await docSnap.ref.set(field, { merge: true }).catch(() => {});
          }
        }
      }
      if (anyOk && !FORCE) { sent[r.id] = day; changed = true; } // em teste não marca como enviado
    }

    if (changed) {
      await docSnap.ref.set({ sent }, { merge: true }).catch(() => {});
    }
  }

  console.log(`Concluído. ${sentCount} notificação(ões) enviada(s). Falhas: ${JSON.stringify(failCount)}`);
}

run().catch(e => { console.error('O carteiro parou:', e?.code || e?.name || 'erro'); process.exit(1); });
