import React, { useState, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../../i18n';
import * as Icons from '../Icons';
import { useData } from '../../contexts/DataContext';
import { useMetrics } from '../../contexts/MetricsContext';
import { safeDate, safeToISODate, getTodayKey } from '../../utils/helpers';
import { EMOTION_CATEGORIES, emotionLabel } from '../../constants/emotions';
import { blockPermutation } from '../../utils/stats';

// Textos nas duas línguas, aqui mesmo (sem mexer nos ficheiros de tradução).
// A língua lê-se no momento em que o texto é pedido, nunca ao carregar o
// ficheiro: assim mudar de língua não precisa de recarregar a página.
const isEN = () => (i18n.language || '').startsWith('en');
const L = (pt, en) => (isEN() ? en : pt);
const dateLocale = () => (isEN() ? 'en-GB' : 'pt-PT');
// As emoções ficam guardadas em português; em inglês mostra-se o nome traduzido.
const emo = (e) => (isEN() ? emotionLabel(e, 'en') : e);
// O mesmo para os gatilhos (o que a pessoa escreveu por palavras suas fica como está).
const trig = (g) => (isEN() ? i18n.t('triggers.' + g, g) : g);

const SECTIONS = [
  { id: 'consumptions', label: () => L('Consumos individuais', 'Individual uses'), emoji: '💊' },
  { id: 'dailyLogs',    label: () => L('mg por dia', 'mg per day'), emoji: '📋' },
  { id: 'cycles',       label: () => L('Ciclos / Pausas', 'Cycles / Breaks'), emoji: '🌙' },
  { id: 'wellbeing',    label: () => L('Estado de bem-estar', 'Wellbeing'), emoji: '💚' },
  { id: 'reflections',  label: () => L('Reflexões / Diário', 'Reflections / Journal'), emoji: '📝' },
  { id: 'thoughts',     label: () => L('Pensamentos', 'Thoughts'), emoji: '💭' },
];

const PERIODS = [
  { id: '7d',     label: () => L('Últimos 7 dias', 'Last 7 days') },
  { id: '30d',    label: () => L('Últimos 30 dias', 'Last 30 days') },
  { id: '90d',    label: () => L('Últimos 3 meses', 'Last 3 months') },
  { id: '180d',   label: () => L('Últimos 6 meses', 'Last 6 months') },
  { id: '365d',   label: () => L('Último ano', 'Last year') },
  { id: 'all',    label: () => L('Tudo', 'Everything') },
  { id: 'custom', label: () => L('Período personalizado', 'Custom period') },
];

const fmtDate = (val) => {
  const d = safeDate(val);
  return d ? d.toLocaleDateString(dateLocale()) : '—';
};

const fmtDateTime = (val) => {
  const d = safeDate(val);
  if (!d) return '—';
  return `${d.toLocaleDateString(dateLocale())} ${d.toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' })}`;
};

const filterByPeriod = (items, period, customFrom, customTo, dateField = 'timestamp') => {
  const now = new Date();
  let from, to;

  if (period === 'all') return items;

  if (period === 'custom') {
    from = customFrom ? new Date(customFrom) : null;
    to   = customTo   ? new Date(customTo + 'T23:59:59') : null;
  } else {
    const days = parseInt(period);
    from = new Date(now);
    from.setDate(from.getDate() - days);
    to = now;
  }

  return items.filter(item => {
    const d = safeDate(item[dateField] || item.timestamp || item.date);
    if (!d) return false;
    if (from && d < from) return false;
    if (to   && d > to)   return false;
    return true;
  });
};

// ─── CSV helpers ────────────────────────────────────────────────────────────

const csvCell = (val) => {
  if (val === null || val === undefined) return '';
  let s = String(val);
  // Neutralizar injeção de fórmulas (CSV injection): uma célula que comece por = + - @
  // (ou tab/CR) seria executada como fórmula no Excel/Sheets. Prefixar com aspa simples.
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  s = s.replace(/"/g, '""');
  return s.includes(',') || s.includes('"') || s.includes('\n') ? `"${s}"` : s;
};

const csvRow = (cols) => cols.map(csvCell).join(',');

const downloadCSV = (filename, rows) => {
  const bom = '\uFEFF'; // UTF-8 BOM for Excel
  const content = bom + rows.join('\r\n');
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
};

// Compute cycle end dates: each cycle ends when the next one starts
const computeCycleEnds = (cycles) => {
  const sorted = [...cycles].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
  return sorted.map((c, i) => ({
    ...c,
    _computedEnd: i < sorted.length - 1 ? sorted[i + 1].timestamp : null,
  }));
};

const buildCSVs = (data, selected) => {
  const files = [];

  if (selected.consumptions && data.consumptions.length > 0) {
    const rows = [csvRow([L('Data', 'Date'), L('Hora', 'Time'), L('Quantidade', 'Amount'), L('Notas', 'Notes'), L('Intenção', 'Intention'), L('Como', 'How'), L('Correu como querias', 'Went as you wanted'), L('Nota', 'Note')])];
    data.consumptions.forEach(c => {
      const d = safeDate(c.timestamp);
      const ev = c.evaluation && c.evaluation.outcome !== 'dismissed' ? c.evaluation : null;
      rows.push(csvRow([
        d ? d.toLocaleDateString(dateLocale()) : '',
        d ? d.toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' }) : '',
        c.amount ? `${c.amount} ${c.unit || 'mg'}` : '',
        c.notes || '',
        (c.intentions || []).join('; '),
        (c.how || []).join('; '),
        ev ? ev.outcome : '',
        ev?.note || '',
      ]));
    });
    files.push({ name: L('consumos.csv', 'consumptions.csv'), rows });
  }

  if (selected.dailyLogs && data.dailyLogs.length > 0) {
    const rows = [csvRow([L('Data', 'Date'), L('Dose (mg)', 'Dose (mg)'), L('Origem', 'Source'), L('Nº consumos', 'No. of uses'), L('Notas', 'Notes')])];
    data.dailyLogs.forEach(l => {
      rows.push(csvRow([
        fmtDate(l.date || l.timestamp),
        l.mg || '',
        l.source === 'weighing' ? L('pesagem', 'weighing') : L('registo à mão', 'entered by hand'),
        l.times != null ? l.times : '',
        l.notes || '',
      ]));
    });
    files.push({ name: L('registos_diarios.csv', 'daily_logs.csv'), rows });
  }

  if (selected.cycles && data.cycles.length > 0) {
    const cyclesWithEnd = computeCycleEnds(data.cycles);
    const rows = [csvRow([L('Início', 'Start'), L('Fim', 'End'), L('Duração (dias)', 'Duration (days)'), L('Hora deitar', 'Bedtime'), L('Horas sono', 'Hours of sleep'), L('Gatilhos', 'Triggers'), L('Notas', 'Notes')])];
    cyclesWithEnd.forEach(c => {
      const start = safeDate(c.timestamp);
      const end   = c._computedEnd ? safeDate(c._computedEnd) : null;
      const days  = (start && end) ? Math.round((end - start) / 86400000) : '';
      rows.push(csvRow([
        start ? start.toLocaleDateString(dateLocale()) : '',
        end   ? end.toLocaleDateString(dateLocale())   : L('Em curso', 'Ongoing'),
        days,
        c.bedtime || '',
        c.sleep != null ? `${c.sleep}h` : '',
        (c.triggers || []).map(trig).join('; '),
        c.notes || '',
      ]));
    });
    files.push({ name: L('ciclos.csv', 'cycles.csv'), rows });
  }

  if (selected.wellbeing && data.wellbeingLogs.length > 0) {
    const rows = [csvRow([L('Data', 'Date'), L('Humor (1-10)', 'Mood (1-10)'), L('Energia (1-10)', 'Energy (1-10)'), L('Água (ml)', 'Water (ml)'), L('Exercício (tipo)', 'Exercise (type)'), L('Duração (min)', 'Duration (min)'), L('Sesta (min)', 'Nap (min)'), L('Sintomas', 'Symptoms'), L('Alimentação', 'Food'), L('Social', 'Social'), L('Emoções', 'Emotions'), L('Notas', 'Notes')])];
    data.wellbeingLogs.forEach(w => {
      const symptoms = [
        ...(w.symptoms || []),
        ...(w.customSymptom ? [w.customSymptom] : [])
      ].join('; ');
      const waterMl = w.waterGlasses != null
        ? (w.waterGlasses >= 50 ? w.waterGlasses : w.waterGlasses * 250)
        : (w.water ? 250 : 0);
      rows.push(csvRow([
        fmtDateTime(w.timestamp || w.date),
        w.mood   || '',
        w.energy || '',
        waterMl || '',
        w.exerciseType || w.exercise || (w.rest ? L('Sim', 'Yes') : ''),
        w.exerciseDuration || '',
        w.napDuration || '',
        symptoms,
        w.food   ? L('Sim', 'Yes') : L('Não', 'No'),
        w.social ? L('Sim', 'Yes') : L('Não', 'No'),
        (w.emotions || []).map(emo).join('; '),
        w.notes || '',
      ]));
    });
    files.push({ name: L('bem_estar.csv', 'wellbeing.csv'), rows });
  }

  if (selected.reflections && data.reflections.length > 0) {
    const rows = [csvRow([L('Data', 'Date'), L('Pergunta', 'Question'), L('Resposta', 'Answer')])];
    data.reflections.forEach(r => {
      rows.push(csvRow([fmtDateTime(r.timestamp || r.date), r.question || '', r.answer || '']));
    });
    files.push({ name: L('reflexoes.csv', 'reflections.csv'), rows });
  }

  if (selected.thoughts && data.thoughts.length > 0) {
    const rows = [csvRow([L('Data', 'Date'), L('Conteúdo', 'Content')])];
    data.thoughts.forEach(t => {
      rows.push(csvRow([fmtDateTime(t.timestamp || t.date), t.content || '']));
    });
    files.push({ name: L('pensamentos.csv', 'thoughts.csv'), rows });
  }

  return files;
};

// ─── PDF / printable HTML ────────────────────────────────────────────────────

// Escapa texto controlado pelo utilizador antes de o inserir no HTML do relatório.
// Sem isto, uma nota como `<img src=x onerror=...>` correria código na janela de impressão.
const escapeHtml = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

const buildPrintHTML = (data, selected, period, customFrom, customTo) => {
  const periodLabel = PERIODS.find(p => p.id === period)?.label() || period;
  const now = new Date().toLocaleDateString(dateLocale(), { year: 'numeric', month: 'long', day: 'numeric' });

  const rangeLabel = period === 'custom'
    ? `${customFrom ? new Date(customFrom + 'T12:00:00').toLocaleDateString(dateLocale()) : '…'} — ${customTo ? new Date(customTo + 'T12:00:00').toLocaleDateString(dateLocale()) : '…'}`
    : periodLabel;

  // ── Summary stats ──────────────────────────────────────────────────────────
  const avg = (arr) => arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : null;
  const fmtN = (v, dec = 1) => v != null ? v.toFixed(dec) : null;

  const moodVals   = selected.wellbeing ? data.wellbeingLogs.map(w => parseFloat(w.mood)).filter(v => !isNaN(v)) : [];
  const energyVals = selected.wellbeing ? data.wellbeingLogs.map(w => parseFloat(w.energy)).filter(v => !isNaN(v)) : [];
  const sleepVals  = selected.cycles    ? data.cycles.map(c => parseFloat(c.sleep)).filter(v => !isNaN(v) && v >= 0) : [];
  const mgVals     = selected.dailyLogs ? data.dailyLogs.map(l => parseFloat(l.mg)).filter(v => !isNaN(v) && v > 0) : [];

  const avgMood   = fmtN(avg(moodVals));
  const avgEnergy = fmtN(avg(energyVals));
  const avgSleep  = fmtN(avg(sleepVals));
  const avgMg     = mgVals.length ? Math.round(avg(mgVals)) : null;

  const emotionCounts = {};
  if (selected.wellbeing) {
    data.wellbeingLogs.forEach(w => (w.emotions || []).forEach(e => { emotionCounts[e] = (emotionCounts[e] || 0) + 1; }));
  }
  const topNegEmotions = Object.entries(emotionCounts)
    .filter(([e]) => EMOTION_CATEGORIES.negative.includes(e) && e !== '🔥 Com craving')
    .sort((a, b) => b[1] - a[1]).slice(0, 3).map(([e]) => emo(e));
  const topPosEmotions = Object.entries(emotionCounts)
    .filter(([e]) => EMOTION_CATEGORIES.positive.includes(e))
    .sort((a, b) => b[1] - a[1]).slice(0, 3).map(([e]) => emo(e));

  const scTotal = selected.wellbeing ? data.wellbeingLogs.length : 0;
  const scDays  = selected.wellbeing ? data.wellbeingLogs.filter(w => (w.water || w.waterGlasses > 0) || (w.rest || w.exercise) || w.food || w.social).length : 0;
  const scPct   = scTotal > 0 ? Math.round((scDays / scTotal) * 100) : null;

  // ── Self-care breakdown ───────────────────────────────────────────────────
  const scItems = ['water', 'rest', 'food', 'social'];
  const scLabels = { water: L('água', 'water'), rest: L('exercício', 'exercise'), food: L('alimentação', 'food'), social: L('apoio social', 'social support') };
  const scItemPct = {};
  if (scTotal > 0) {
    scItems.forEach(k => {
      let n;
      if (k === 'water') n = data.wellbeingLogs.filter(w => w.water || (w.waterGlasses > 0)).length;
      else if (k === 'rest') n = data.wellbeingLogs.filter(w => w.rest || (w.exercise && w.exercise.trim())).length;
      else n = data.wellbeingLogs.filter(w => w[k]).length;
      scItemPct[k] = Math.round((n / scTotal) * 100);
    });
  }
  const mostMissedSC = scTotal > 0
    ? scItems.reduce((a, b) => scItemPct[a] < scItemPct[b] ? a : b)
    : null;

  // ── Craving & low mood days ───────────────────────────────────────────────
  const cravingDates = selected.wellbeing ? [...new Set(
    data.wellbeingLogs
      .filter(w => (w.emotions || []).includes('🔥 Com craving'))
      .map(w => safeDate(w.timestamp || w.date))
      .filter(Boolean)
      .map(d => d.toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short' }))
  )] : [];

  const lowMoodDates = selected.wellbeing ? [...new Set(
    data.wellbeingLogs
      .filter(w => parseFloat(w.mood) <= 4 && !isNaN(parseFloat(w.mood)))
      .map(w => safeDate(w.timestamp || w.date))
      .filter(Boolean)
      .map(d => d.toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short' }))
  )] : [];

  // ── Sleep quality ─────────────────────────────────────────────────────────
  const shortNights = sleepVals.filter(v => v < 6).length;
  const longNights  = sleepVals.filter(v => v >= 8).length;

  // ── Antes e depois: 1.ª contra 2.ª metade dos DIAS, por ordem de data ─────
  // Um valor por dia (a média do dia) e o mesmo teste do «Mudou?». Antes
  // dividiam-se os registos pela ordem em que vinham (do mais novo para o mais
  // velho: a seta saía ao contrário), sem teste, e com verde e vermelho.
  const trendFor = (items, field, min = -Infinity) => {
    const byDay = {};
    items.forEach(x => { const d = x.date || safeToISODate(x.timestamp); const v = parseFloat(x[field]); if (d && !isNaN(v) && v >= min) (byDay[d] = byDay[d] || []).push(v); });
    const vals = Object.keys(byDay).sort().map(d => avg(byDay[d]));
    const h = Math.floor(vals.length / 2);
    const test = blockPermutation(vals.slice(0, h), vals.slice(h));
    if (!test) return null; // poucos dias: não se sabe, não se mostra
    const first = avg(vals.slice(0, h)).toFixed(1), last = avg(vals.slice(h)).toFixed(1);
    return { first, last, up: test.diff > 0, sig: Number(test.p.toFixed(3)) < 0.05 };
  };
  const moodTrend   = selected.wellbeing ? trendFor(data.wellbeingLogs, 'mood') : null;
  const energyTrend = selected.wellbeing ? trendFor(data.wellbeingLogs, 'energy') : null;
  const sleepTrend  = selected.cycles ? trendFor(data.cycles, 'sleep', 0) : null;
  const hasTrend = !!(moodTrend || energyTrend || sleepTrend);

  const trendHTML = (t, unit = '') => {
    if (!t) return '';
    const nums = `${t.first} → ${t.last}${unit}`;
    return `<span style="color:#6b7280"> ${t.first === t.last ? `(${nums})` : t.sig ? `${t.up ? '↑' : '↓'} ${nums}` : `(${nums}, ${L('pode ser acaso', 'could be chance')})`}</span>`;
  };

  // ── Build stats rows ───────────────────────────────────────────────────────
  const statsRows = [
    selected.consumptions && data.consumptions.length > 0
      ? `<tr><td>💊 ${L('Consumos', 'Uses')}</td><td><b>${data.consumptions.length}</b></td></tr>` : '',
    avgMg != null
      ? `<tr><td>📋 ${L('Dose média/dia', 'Average dose/day')}</td><td><b>${avgMg}mg</b></td></tr>` : '',
    avgMood != null
      ? `<tr><td>😊 ${L('Humor médio', 'Average mood')}</td><td><b>${avgMood}/10</b>${trendHTML(moodTrend)}</td></tr>` : '',
    avgEnergy != null
      ? `<tr><td>⚡ ${L('Energia média', 'Average energy')}</td><td><b>${avgEnergy}/10</b>${trendHTML(energyTrend)}</td></tr>` : '',
    avgSleep != null
      ? `<tr><td>🌙 ${L('Sono médio', 'Average sleep')}</td><td><b>${avgSleep}h</b>${trendHTML(sleepTrend, 'h')}${shortNights > 0 ? `<span style="color:#9ca3af;font-size:7.5pt"> · ${shortNights}× ${L('abaixo de 6h', 'under 6h')}</span>` : ''}</td></tr>` : '',
    scPct != null
      ? `<tr><td>💚 ${L('Autocuidado', 'Self-care')}</td><td><b>${scPct}%</b>${mostMissedSC ? `<span style="font-size:7.5pt;color:#9ca3af"> · ${L('mais em falta', 'most often missing')}: ${scLabels[mostMissedSC]} (${scItemPct[mostMissedSC]}%)</span>` : ''}</td></tr>` : '',
    cravingDates.length > 0
      ? `<tr><td>🔥 ${L('Dias com craving', 'Days with craving')}</td><td><b>${cravingDates.length}</b><span style="font-size:7.5pt;color:#9ca3af"> · ${cravingDates.slice(0,5).join(', ')}${cravingDates.length > 5 ? '…' : ''}</span></td></tr>` : '',
    lowMoodDates.length > 0
      ? `<tr><td>😔 ${L('Dias com humor ≤4', 'Days with mood ≤4')}</td><td><b>${lowMoodDates.length}</b><span style="font-size:7.5pt;color:#9ca3af"> · ${lowMoodDates.slice(0,5).join(', ')}${lowMoodDates.length > 5 ? '…' : ''}</span></td></tr>` : '',
  ].filter(Boolean);

  // ── Patterns section ──────────────────────────────────────────────────────
  const patternRows = [
    topPosEmotions.length > 0
      ? `<tr><td>🌱 ${L('Emoções positivas', 'Positive emotions')}</td><td>${topPosEmotions.join(' · ')}</td></tr>` : '',
    topNegEmotions.length > 0
      ? `<tr><td>⚠️ ${L('Emoções negativas', 'Negative emotions')}</td><td>${topNegEmotions.join(' · ')}</td></tr>` : '',
    scTotal > 0
      ? `<tr><td>💧 ${L('Hidratação', 'Hydration')}</td><td>${scItemPct.water}%</td></tr>` : '',
    scTotal > 0
      ? `<tr><td>🏃 ${L('Exercício', 'Exercise')}</td><td>${scItemPct.rest}%</td></tr>` : '',
    scTotal > 0
      ? `<tr><td>🍽️ ${L('Alimentação', 'Food')}</td><td>${scItemPct.food}%</td></tr>` : '',
    scTotal > 0
      ? `<tr><td>👥 ${L('Apoio social', 'Social support')}</td><td>${scItemPct.social}%</td></tr>` : '',
  ].filter(Boolean);

  const patternsHTML = patternRows.length > 0 ? `
  <section class="summary" style="margin-top:10px">
    <div class="section-label">${L('Padrões emocionais e autocuidado', 'Emotional patterns and self-care')}</div>
    <table class="stats-table">
      <tbody>${patternRows.join('')}</tbody>
    </table>
    <p class="trend-note">${L('Percentagem dos registos em que cada item foi assinalado', 'Percentage of entries in which each item was ticked')}</p>
  </section>` : '';

  const statsHTML = statsRows.length > 0 ? `
  <section class="summary">
    <div class="section-label">${L('Resumo', 'Summary')} · ${rangeLabel}</div>
    <table class="stats-table">
      <tbody>${statsRows.join('')}</tbody>
    </table>
    ${hasTrend ? `<p class="trend-note">${L('Os dois números são as médias da primeira e da segunda metade dos dias. Seta: a diferença distingue-se do acaso.', 'The two numbers are the averages of the first and second half of the days. Arrow: the difference stands out from chance.')}</p>` : ''}
  </section>${patternsHTML}` : '';

  // ── Build timeline ─────────────────────────────────────────────────────────
  const cyclesWithEnd = computeCycleEnds(data.cycles || []);

  // Group raw data by date
  const rawByDate = {};
  const ensureRaw = (dk) => {
    if (!rawByDate[dk]) rawByDate[dk] = { consumptions: [], dailyLogs: [], cycles: [], wellbeing: [], reflections: [], thoughts: [] };
  };

  if (selected.consumptions) {
    data.consumptions.forEach(c => {
      const d = safeDate(c.timestamp); if (!d) return;
      const dk = safeToISODate(d);
      ensureRaw(dk); rawByDate[dk].consumptions.push({ d, c });
    });
  }
  if (selected.dailyLogs) {
    data.dailyLogs.forEach(l => {
      const d = safeDate(l.date || l.timestamp); if (!d) return;
      const dk = l.date || safeToISODate(d);
      ensureRaw(dk); rawByDate[dk].dailyLogs.push(l);
    });
  }
  if (selected.cycles) {
    cyclesWithEnd.forEach(c => {
      const d = safeDate(c.timestamp); if (!d) return;
      ensureRaw(safeToISODate(d)); rawByDate[safeToISODate(d)].cycles.push({ d, c });
    });
  }
  if (selected.wellbeing) {
    data.wellbeingLogs.forEach(w => {
      const d = safeDate(w.timestamp || w.date); if (!d) return;
      const dk = safeToISODate(d);
      ensureRaw(dk); rawByDate[dk].wellbeing.push({ d, w });
    });
  }
  if (selected.reflections) {
    data.reflections.forEach(r => {
      const d = safeDate(r.timestamp || r.date); if (!d) return;
      const dk = safeToISODate(d);
      ensureRaw(dk); rawByDate[dk].reflections.push({ d, r });
    });
  }
  if (selected.thoughts) {
    data.thoughts.forEach(t => {
      const d = safeDate(t.timestamp || t.date); if (!d) return;
      const dk = safeToISODate(d);
      ensureRaw(dk); rawByDate[dk].thoughts.push({ d, t });
    });
  }

  const TC = {
    consumption: { bg: '#f3e8ff', border: '#7c3aed', text: '#5b21b6' },
    daily:       { bg: '#dbeafe', border: '#2563eb', text: '#1d4ed8' },
    cycle:       { bg: '#fef3c7', border: '#d97706', text: '#92400e' },
    wellbeing:   { bg: '#dcfce7', border: '#16a34a', text: '#14532d' },
    reflection:  { bg: '#fce7f3', border: '#db2777', text: '#831843' },
    thought:     { bg: '#f3f4f6', border: '#6b7280', text: '#374151' },
  };
  const badge = (type, label) => { const c = TC[type]; return `<span class="badge" style="background:${c.bg};border-color:${c.border};color:${c.text}">${label}</span>`; };
  const fmt = (d) => d.toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' });
  const entryLine = (type, badgeLabel, detail) => `<div class="entry">${badge(type, badgeLabel)}<span class="detail">${escapeHtml(detail)}</span></div>`;
  const gapLine = (text) => `<div class="entry"><span class="gap">⚠️ ${escapeHtml(text)}</span></div>`;

  const sortedDates = Object.keys(rawByDate).sort((a, b) => b.localeCompare(a));

  let timelineHTML = '';
  if (sortedDates.length === 0) {
    timelineHTML = `<p style="color:#888;font-style:italic;padding:12px 0;">${L('Sem dados para o período selecionado.', 'No data for the selected period.')}</p>`;
  } else {
    sortedDates.forEach(dk => {
      const raw = rawByDate[dk];
      const dayLabel = new Date(dk + 'T12:00:00').toLocaleDateString(dateLocale(), { weekday: 'long', day: 'numeric', month: 'long' });
      let rows = '';

      // Consumptions — grouped into one line
      if (selected.consumptions) {
        if (raw.consumptions.length > 0) {
          const sorted = raw.consumptions.sort((a, b) => a.d - b.d);
          const times = sorted.map(({ d, c }) => c.notes ? `${fmt(d)} (${c.notes})` : fmt(d));
          rows += entryLine('consumption', `💊 ${sorted.length}×`, times.join(' · '));
        } else {
          rows += gapLine(L('Sem consumos registados', 'No uses logged'));
        }
      }

      // Daily log
      if (selected.dailyLogs) {
        if (raw.dailyLogs.length > 0) {
          raw.dailyLogs.forEach(l => {
            const parts = [l.mg ? `${l.mg}mg total${l.source === 'weighing' ? ` (${L('medido pelas pesagens', 'measured from the weighings')})` : ''}` : null, l.notes || null].filter(Boolean);
            rows += entryLine('daily', '📋 Dose', parts.join(' · ') || '—');
          });
        } else {
          rows += gapLine(L('Sem dose diária registada', 'No daily dose logged'));
        }
      }

      // Cycles
      if (selected.cycles) {
        if (raw.cycles.length > 0) {
          raw.cycles.forEach(({ c }) => {
            const endD = c._computedEnd ? safeDate(c._computedEnd) : null;
            const parts = [
              c.bedtime ? `${L('Deitou', 'Went to bed')} ${c.bedtime}` : null,
              c.sleep != null ? `${L('Sono', 'Sleep')} ${c.sleep}h` : null,
              endD      ? `${L('até', 'until')} ${endD.toLocaleDateString(dateLocale())}` : L('em curso', 'ongoing'),
              (c.triggers || []).length ? c.triggers.map(trig).join(', ') : null,
              c.notes || null,
            ].filter(Boolean);
            rows += entryLine('cycle', `🌙 ${L('Ciclo', 'Cycle')}`, parts.join(' · '));
          });
        } else {
          rows += gapLine(L('Sem ciclo registado', 'No cycle logged'));
        }
      }

      // Wellbeing — compact single line per entry
      if (selected.wellbeing) {
        if (raw.wellbeing.length > 0) {
          raw.wellbeing.forEach(({ d, w }) => {
            const timeStr = fmt(d);
            const waterMl = w.waterGlasses >= 50 ? w.waterGlasses : (w.waterGlasses > 0 ? w.waterGlasses * 250 : 0);
            const waterStr = waterMl > 0 ? `💧${waterMl}ml` : (w.water ? '💧' : null);
            const exStr = w.exerciseType ? `🏃${w.exerciseType}${w.exerciseDuration ? ` ${w.exerciseDuration}min` : ''}` : ((w.rest || w.exercise) ? '🏃' : null);
            const napStr = w.napDuration > 0 ? `🛌${w.napDuration}min` : null;
            const sympStr = (() => {
              const all = [...(w.symptoms || []), ...(w.customSymptom ? [w.customSymptom] : [])];
              return all.length ? `🩺${all.join(', ')}` : null;
            })();
            const parts = [
              timeStr,
              w.mood   != null ? `😊${w.mood}/10` : null,
              w.energy != null ? `⚡${w.energy}/10` : null,
              waterStr,
              exStr,
              napStr,
              w.food   ? '🍽️' : null,
              w.social ? '👥' : null,
              sympStr,
              (w.emotions || []).map(emo).join(' ') || null,
              w.notes || null,
            ].filter(Boolean);
            rows += entryLine('wellbeing', `💚 ${L('Bem-estar', 'Wellbeing')}`, parts.join(' · ') || '—');
          });
        } else {
          rows += gapLine(L('Sem bem-estar registado', 'No wellbeing logged'));
        }
      }

      // Reflections
      if (selected.reflections) {
        if (raw.reflections.length > 0) {
          raw.reflections.forEach(({ r }) => {
            rows += entryLine('reflection', `📝 ${L('Reflexão', 'Reflection')}`, [r.question, r.answer].filter(Boolean).join(': ') || '—');
          });
        } else {
          rows += gapLine(L('Sem reflexão registada', 'No reflection logged'));
        }
      }

      // Thoughts
      if (selected.thoughts) {
        if (raw.thoughts.length > 0) {
          raw.thoughts.forEach(({ t }) => {
            rows += entryLine('thought', `💭 ${L('Pensamento', 'Thought')}`, t.content || '—');
          });
        } else {
          rows += gapLine(L('Sem pensamento registado', 'No thought logged'));
        }
      }

      timelineHTML += `<div class="day"><div class="day-header">${dayLabel}</div><div class="entries">${rows}</div></div>`;
    });
  }

  return `<!DOCTYPE html>
<html lang="${L('pt', 'en')}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>N.E.P. · ${L('Relatório', 'Report')}</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:9.5pt;color:#1a1a2e;background:#fff;padding:12mm 16mm}
  .hdr{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #7c3aed;padding-bottom:8px;margin-bottom:14px}
  .hdr-l h1{font-size:15pt;font-weight:900;color:#7c3aed;letter-spacing:-0.5px}
  .hdr-l p{font-size:8.5pt;color:#6b7280;margin-top:1px}
  .hdr-r{text-align:right;font-size:8pt;color:#9ca3af;line-height:1.4}
  .summary{background:#f9f6ff;border:1px solid #ddd6fe;border-radius:6px;padding:9px 12px;margin-bottom:14px;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  .section-label{font-size:7pt;font-weight:700;text-transform:uppercase;letter-spacing:0.9px;color:#7c3aed;margin-bottom:7px}
  .stats-table{width:100%;border-collapse:collapse;font-size:8.5pt}
  .stats-table td{padding:2px 6px 2px 0;vertical-align:top;line-height:1.5}
  .stats-table td:first-child{color:#374151;white-space:nowrap;padding-right:12px}
  .stats-table td:last-child{color:#111827}
  .trend-note{font-size:7pt;color:#9ca3af;margin-top:6px}
  .tl-label{font-size:7pt;font-weight:700;text-transform:uppercase;letter-spacing:0.9px;color:#7c3aed;margin-bottom:10px}
  .day{margin-bottom:12px;page-break-inside:avoid}
  .day-header{font-size:8.5pt;font-weight:700;color:#374151;padding-bottom:3px;border-bottom:1px solid #e5e7eb;margin-bottom:5px;text-transform:capitalize}
  .entries{display:flex;flex-direction:column;gap:3px}
  .entry{display:flex;align-items:baseline;gap:6px;font-size:8.5pt}
  .badge{display:inline-block;font-size:7pt;font-weight:600;padding:1px 6px;border-radius:20px;border:1px solid;white-space:nowrap;flex-shrink:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  .time{color:#9ca3af;font-size:7.5pt;flex-shrink:0;min-width:32px}
  .detail{color:#374151;flex:1;line-height:1.4}
  .gap{font-size:7.5pt;color:#9ca3af;font-style:italic}
  @page{size:A4 portrait;margin:8mm 10mm}
  @media print{body{padding:0!important}.no-print{display:none!important}.day{page-break-inside:avoid}.summary{page-break-inside:avoid}}
  @media screen and (max-width:600px){body{padding:4vw 5vw;font-size:10pt}.entry{flex-wrap:wrap}.hdr{flex-direction:column;gap:4px}.hdr-r{text-align:left}}
  .print-btn{display:block;margin:20px auto 0;padding:10px 28px;background:#7c3aed;color:#fff;border:none;border-radius:7px;font-size:10pt;font-weight:600;cursor:pointer;-webkit-tap-highlight-color:transparent}
  .print-btn:hover{background:#6d28d9}
</style>
</head>
<body>
<div class="hdr">
  <div class="hdr-l">
    <h1>N.E.P.</h1>
    <p>${L('Relatório de saúde', 'Health report')} · ${rangeLabel}</p>
  </div>
  <div class="hdr-r">
    ${now}<br>
    <span style="font-size:7pt">${L('gerado localmente · partilha com o teu profissional de saúde', 'generated locally · share with your health professional')}</span>
  </div>
</div>

${statsHTML}

${sortedDates.length > 0 ? `<div class="tl-label">${L('Registos por dia', 'Entries by day')}</div>` : ''}
${timelineHTML}

<div class="no-print">
  <button class="print-btn" onclick="window.print()">🖨️ ${L('Imprimir / Guardar como PDF', 'Print / Save as PDF')}</button>
</div>
</body>
</html>`;
};

// ─── Component ───────────────────────────────────────────────────────────────

export const ExportModal = ({ isOpen, onClose }) => {
  const { consumptions, dailyLogs, cycles, wellbeingLogs, reflections, thoughts } = useData();
  const metrics = useMetrics();
  // Só chamar o hook já chega para o modal se redesenhar quando a língua muda.
  useTranslation();

  // mg por dia: o "Registar mg" à mão manda; nos outros dias, os mg MEDIDOS
  // pelas pesagens (só dias 100% medidos — nunca estimativas). Antes só
  // entrava o registo à mão: quem pesa via "0 registos" e nenhum mg.
  const mgDays = useMemo(() => {
    const manual = (dailyLogs || []).filter(l => !l?.notLogged && l.mg != null && l.mg !== '');
    const manualDates = new Set(manual.map(l => l.date || safeToISODate(l.timestamp)));
    const measured = Object.entries(metrics?.weighingMeasuredMgByDate || {})
      .filter(([d, mg]) => !manualDates.has(d) && mg > 0)
      .map(([d, mg]) => ({ id: `w-${d}`, date: d, mg: Math.round(mg), source: 'weighing' }));
    return [...manual, ...measured].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  }, [dailyLogs, metrics?.weighingMeasuredMgByDate]);

  const [period,     setPeriod]     = useState('30d');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo,   setCustomTo]   = useState('');
  const [selected,   setSelected]   = useState({
    consumptions: true,
    dailyLogs:    true,
    cycles:       true,
    wellbeing:    true,
    reflections:  false,
    thoughts:     false,
  });

  const toggleSection = (id) => setSelected(s => ({ ...s, [id]: !s[id] }));

  const filteredData = useMemo(() => ({
    consumptions: filterByPeriod(consumptions,  period, customFrom, customTo, 'timestamp'),
    dailyLogs:    filterByPeriod(mgDays,        period, customFrom, customTo, 'date'),
    cycles:       filterByPeriod(cycles,        period, customFrom, customTo, 'timestamp'),
    wellbeingLogs:filterByPeriod(wellbeingLogs, period, customFrom, customTo, 'timestamp'),
    reflections:  filterByPeriod(reflections,   period, customFrom, customTo, 'timestamp'),
    thoughts:     filterByPeriod(thoughts,      period, customFrom, customTo, 'timestamp'),
  }), [consumptions, mgDays, cycles, wellbeingLogs, reflections, thoughts, period, customFrom, customTo]);

  const counts = {
    consumptions: filteredData.consumptions.length,
    dailyLogs:    filteredData.dailyLogs.length,
    cycles:       filteredData.cycles.length,
    wellbeing:    filteredData.wellbeingLogs.length,
    reflections:  filteredData.reflections.length,
    thoughts:     filteredData.thoughts.length,
  };

  const handlePDF = () => {
    const html = buildPrintHTML(filteredData, selected, period, customFrom, customTo);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const win = window.open(url, '_blank');
    if (!win) window.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 120000);
  };

  const handleDownloadHTML = () => {
    const html = buildPrintHTML(filteredData, selected, period, customFrom, customTo);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${L('nep-relatorio', 'nep-report')}-${getTodayKey()}.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCSV = () => {
    const csvData = {
      consumptions:  filteredData.consumptions,
      dailyLogs:     filteredData.dailyLogs,
      cycles:        filteredData.cycles,
      wellbeingLogs: filteredData.wellbeingLogs,
      reflections:   filteredData.reflections,
      thoughts:      filteredData.thoughts,
    };
    const files = buildCSVs(csvData, {
      consumptions: selected.consumptions,
      dailyLogs:    selected.dailyLogs,
      cycles:       selected.cycles,
      wellbeing:    selected.wellbeing,
      reflections:  selected.reflections,
      thoughts:     selected.thoughts,
    });
    files.forEach((f, i) => {
      setTimeout(() => downloadCSV(f.name, f.rows), i * 300);
    });
  };

  const anySelected = Object.values(selected).some(Boolean);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-[60]" onClick={onClose}>
      <div
        className="bg-gray-800 border-gray-700 rounded-2xl p-6 max-w-lg w-full max-h-[90dvh] overflow-y-auto border"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex justify-between items-center mb-5 pb-3 border-b border-gray-700">
          <h3 className="text-xl font-bold text-white">📤 {L('Exportar dados', 'Export data')}</h3>
          <button onClick={onClose} className="text-gray-400 hover:opacity-70 transition-opacity">
            <Icons.X className="w-6 h-6" />
          </button>
        </div>

        {/* Period */}
        <div className="mb-5">
          <label className="block text-sm font-medium text-gray-300 mb-2">{L('Período', 'Period')}</label>
          <select
            value={period}
            onChange={e => setPeriod(e.target.value)}
            className="w-full bg-gray-700 border border-gray-600 text-white rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-purple-500"
          >
            {PERIODS.map(p => (
              <option key={p.id} value={p.id}>{p.label()}</option>
            ))}
          </select>

          {period === 'custom' && (
            <div className="flex gap-3 mt-3">
              <div className="flex-1">
                <label className="block text-xs text-gray-400 mb-1">{L('De', 'From')}</label>
                <input
                  type="date"
                  value={customFrom}
                  onChange={e => setCustomFrom(e.target.value)}
                  className="w-full bg-gray-700 border border-gray-600 text-white rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-purple-500"
                />
              </div>
              <div className="flex-1">
                <label className="block text-xs text-gray-400 mb-1">{L('Até', 'To')}</label>
                <input
                  type="date"
                  value={customTo}
                  onChange={e => setCustomTo(e.target.value)}
                  className="w-full bg-gray-700 border border-gray-600 text-white rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-purple-500"
                />
              </div>
            </div>
          )}
        </div>

        {/* Sections */}
        <div className="mb-6">
          <label className="block text-sm font-medium text-gray-300 mb-2">{L('O que incluir', 'What to include')}</label>
          <div className="space-y-2">
            {SECTIONS.map(s => {
              const count = counts[s.id === 'wellbeing' ? 'wellbeing' : s.id];
              return (
                <label key={s.id} className="flex items-center gap-3 cursor-pointer group">
                  <input
                    type="checkbox"
                    checked={selected[s.id]}
                    onChange={() => toggleSection(s.id)}
                    className="w-4 h-4 accent-purple-500 cursor-pointer"
                  />
                  <span className="flex-1 text-sm text-gray-300 group-hover:text-white transition-colors">
                    {s.emoji} {s.label()}
                  </span>
                  <span className="text-xs text-gray-500 tabular-nums">
                    {count} {count === 1 ? L('registo', 'entry') : L('registos', 'entries')}
                  </span>
                </label>
              );
            })}
          </div>
        </div>

        {/* Actions */}
        <div className="flex flex-col gap-3">
          <button
            onClick={handlePDF}
            disabled={!anySelected}
            className="w-full py-3 rounded-xl font-semibold text-sm transition-colors bg-purple-600 hover:bg-purple-700 text-white disabled:opacity-40 disabled:cursor-not-allowed"
          >
            🖨️ {L('Gerar relatório PDF', 'Generate PDF report')}
          </button>
          <button
            onClick={handleCSV}
            disabled={!anySelected}
            className="w-full py-3 rounded-xl font-semibold text-sm transition-colors bg-gray-600 hover:bg-gray-500 text-white disabled:opacity-40 disabled:cursor-not-allowed"
          >
            📊 {L('Exportar CSV (Excel)', 'Export CSV (Excel)')}
          </button>
          <button
            onClick={handleDownloadHTML}
            disabled={!anySelected}
            className="w-full py-3 rounded-xl font-semibold text-sm transition-colors bg-gray-700 hover:bg-gray-600 text-gray-300 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            &lt;/&gt; {L('Descarregar HTML', 'Download HTML')}
          </button>
          <p className="text-xs text-gray-500 text-center">
            {L('PDF: abre uma página para imprimir ou guardar como PDF.', 'PDF: opens a page to print or save as PDF.')}<br />
            {L('CSV: faz download de ficheiros para abrir no Excel.', 'CSV: downloads files to open in Excel.')}<br />
            {L('HTML: ficheiro do relatório para editar ou partilhar.', 'HTML: the report file, to edit or share.')}
          </p>
        </div>
      </div>
    </div>
  );
};
