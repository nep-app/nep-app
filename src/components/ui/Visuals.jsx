import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';

// ===== PEÇAS VISUAIS DOS PADRÕES E DAS ANÁLISES (v9.18.0) =====
// Uma ideia por cartão: uma frase, um desenho, e a app a dizer se a diferença é
// clara ou não. Quem chama decide se há número para mostrar (regra do «não sei»):
// estas peças só desenham o que recebem.
//
// Cores (testadas para daltonismo no fundo escuro):
// - violeta: a cor dos dados, sem juízo nenhum;
// - azul / laranja: SÓ com uma meta da pessoa (dentro / acima) ou com uma
//   resposta dela («correu como querias?»: sim / não);
// - cinzento: o resto.
export const VIOLET = '#8b5cf6';
export const BLUE = '#3987e5';
export const ORANGE = '#d95926';
export const GREY = '#8a867f';
export const REST = 'rgb(var(--c-gray-600, 75 85 99))';
const TRACK = 'rgb(var(--c-gray-700, 55 65 81))';
export const CARD = 'bg-gray-800 border-gray-700 rounded-xl p-5 border';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// «diferença clara» / «sem diferença clara» — ou outro texto curto.
export const Pill = ({ on, children }) => (
    <span className={'inline-block text-xs leading-tight rounded-full px-2.5 py-1 whitespace-nowrap ' + (on ? 'bg-sky-900/70 text-sky-100' : 'border border-gray-600 text-gray-300')}>{children}</span>
);
export const ClearPill = ({ sig }) => {
    const { t } = useTranslation();
    return <Pill on={sig}>{sig ? t('visuals.clear', 'diferença clara') : t('visuals.unclear', 'sem diferença clara')}</Pill>;
};
// A frase de baixo de um cartão, com a etiqueta à direita.
export const Conclusion = ({ text, sig, muted }) => (
    <div className="flex items-center justify-between gap-3 mt-3 flex-wrap">
        <span className={'text-sm ' + (muted ? 'text-gray-400' : 'text-gray-100')}>{text}</span>
        {sig != null && <ClearPill sig={sig} />}
    </div>
);

// Uma linha que abre ao tocar, dentro de um cartão.
export const Fold = ({ label, children, open }) => (
    <details className="group mt-3 pt-3 border-t border-gray-700" open={open}>
        <summary className="cursor-pointer list-none flex items-center justify-between gap-3 text-sm text-gray-300">
            <span>{label}</span>
            <span className="text-gray-400 group-open:rotate-180 transition-transform">▾</span>
        </summary>
        <div className="mt-3">{children}</div>
    </details>
);

// Barra dividida em partes: [{ n, color }].
export const SegBar = ({ parts, h = 14 }) => (
    <div className="flex gap-0.5 w-full" style={{ height: h }}>
        {parts.filter(p => p.n > 0).map((p, i) => <div key={i} style={{ flex: p.n, minWidth: 3, background: p.color, borderRadius: 4 }} />)}
    </div>
);

// Barras deitadas lado a lado (duas ou mais), na mesma escala a partir do zero.
export const CompareBars = ({ rows, max }) => {
    const top = max || Math.max(1e-9, ...rows.map(r => r.v));
    return (
        <div className="space-y-1.5">
            {rows.map((r, i) => (
                <div key={i} className="flex items-center gap-2.5">
                    <span className="w-28 shrink-0 text-[13px] leading-tight text-gray-300">{r.label}</span>
                    <span className="flex-1 h-3 rounded overflow-hidden" style={{ background: TRACK }}>
                        <span className="block h-full rounded" style={{ width: `${clamp((r.v / top) * 100, 0, 100)}%`, background: r.color || VIOLET }} />
                    </span>
                    <span className="w-11 shrink-0 text-right text-[13px] font-bold font-mono-theme text-white">{r.text}</span>
                </div>
            ))}
        </div>
    );
};

// Bolinhas: cada uma é um dia. As primeiras `k` levam a cor.
export const DotRow = ({ n, k, color = ORANGE }) => {
    const size = n > 80 ? 9 : 13;
    return (
        <div className="flex flex-wrap" style={{ gap: n > 80 ? 4 : 6 }} aria-hidden="true">
            {Array.from({ length: n }, (_, i) => <span key={i} className="rounded-full" style={{ width: size, height: size, background: i < k ? color : REST }} />)}
        </div>
    );
};

// Anel com uma parte cheia (0–1) e um emoji no meio.
export const Ring = ({ share, emoji, big, small, color = BLUE }) => {
    const r = 30, C = 2 * Math.PI * r, p = clamp(share, 0, 1);
    return (
        <div className="text-center flex-1 min-w-0">
            <svg viewBox="0 0 76 76" className="mx-auto w-full" style={{ maxWidth: 76 }} aria-hidden="true">
                <circle cx="38" cy="38" r={r} fill="none" stroke={TRACK} strokeWidth="8" />
                {p > 0 && <circle cx="38" cy="38" r={r} fill="none" stroke={color} strokeWidth="8" strokeDasharray={`${C * p} ${C}`} transform="rotate(-90 38 38)" />}
                <text x="38" y="46" textAnchor="middle" style={{ fontSize: 22 }}>{emoji}</text>
            </svg>
            <div className="mt-1 text-sm font-bold font-mono-theme text-white">{big}</div>
            {small && <div className="text-[11px] leading-tight text-gray-400">{small}</div>}
        </div>
    );
};

// ===== RÉGUA DE UMA META =====
// A linha, a marca da meta, onde a pessoa estava (vazia) e onde está (cheia).
// `minSpan`: largura mínima da régua, para uma diferença pequena não parecer
// enorme. Os nomes que se tapariam descem uma linha.
export const GoalRuler = ({ goal, before, now, goalText, beforeText, nowText, minSpan }) => {
    const W = 340, X0 = 12, X1 = W - 12, Y = 34;
    const lo = Math.min(goal, before, now), hi = Math.max(goal, before, now);
    const span = Math.max((hi - lo) * 1.3, minSpan || 0, 1e-6), mid = (lo + hi) / 2;
    const x = (v) => X0 + ((v - (mid - span / 2)) / span) * (X1 - X0);
    const gx = x(goal), bx = x(before), nx = x(now);
    const w = (s) => s.length * 6.6;
    const place = (px, s) => clamp(px, w(s) / 2 + 2, W - w(s) / 2 - 2);
    const nt = place(nx, nowText), bt = place(bx, beforeText);
    const clash = Math.abs(nt - bt) < (w(nowText) + w(beforeText)) / 2 + 8;
    const same = Math.abs(nx - bx) < 12;
    return (
        <svg viewBox={`0 0 ${W} ${clash ? 84 : 66}`} className="w-full" role="img" aria-label={`${goalText}; ${beforeText}; ${nowText}`}>
            <line x1={X0} x2={X1} y1={Y} y2={Y} stroke={REST} strokeWidth="3" strokeLinecap="round" />
            <line x1={gx} x2={gx} y1={Y - 14} y2={Y + 14} className="stroke-gray-100" strokeWidth="2" />
            <text x={place(gx, goalText)} y="13" textAnchor="middle" className="fill-gray-300" fontSize="12">{goalText}</text>
            <circle cx={bx} cy={Y} r={same ? 12 : 7} className={same ? 'stroke-gray-400' : 'stroke-gray-400 fill-gray-800'} fill={same ? 'none' : undefined} strokeWidth="2.5" />
            <circle cx={nx} cy={Y} r="8" fill={VIOLET} />
            <text x={nt} y="62" textAnchor="middle" className="fill-white" fontSize="12.5" fontWeight="700">{nowText}</text>
            <text x={bt} y={clash ? 79 : 62} textAnchor="middle" className="fill-gray-400" fontSize="12">{beforeText}</text>
        </svg>
    );
};

// ===== RELÓGIO DE 24 HORAS =====
// 0h em cima. Quanto mais cheia a fatia, mais consumos (a ÁREA cheia é que é
// proporcional, não o raio). Tocar numa fatia mostra-a no meio.
// parts: [{ from, to, n, name, text }] (horas); total e nome no centro.
export const Clock24 = ({ parts, total, totalLabel, ticks }) => {
    const [sel, setSel] = useState(null);
    const CX = 150, CY = 136, R0 = 40, R = 108, T = Math.PI * 2, gap = 0.02;
    const top = Math.max(1, ...parts.map(p => p.n));
    const pol = (r, a) => [CX + r * Math.sin(a), CY - r * Math.cos(a)];
    const arc = (r1, a0, a1) => {
        const [x0, y0] = pol(r1, a0), [x1, y1] = pol(r1, a1), [x2, y2] = pol(R0, a1), [x3, y3] = pol(R0, a0);
        return `M${x0} ${y0}A${r1} ${r1} 0 0 1 ${x1} ${y1}L${x2} ${y2}A${R0} ${R0} 0 0 0 ${x3} ${y3}Z`;
    };
    const s = sel != null ? parts[sel] : null;
    return (
        <svg viewBox="0 0 300 276" className="w-full mx-auto block" style={{ maxWidth: 320 }}>
            {parts.map((p, i) => {
                const a0 = (p.from / 24) * T + gap, a1 = (p.to / 24) * T - gap;
                const r = Math.sqrt(R0 * R0 + (p.n / top) * (R * R - R0 * R0));
                const [tx, ty] = pol(parts.length > 4 ? 82 : 73, (a0 + a1) / 2);
                return (
                    <g key={i} role="button" tabIndex={0} aria-label={`${p.name}: ${p.n}`} onClick={() => setSel(c => (c === i ? null : i))} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSel(c => (c === i ? null : i)); } }} style={{ cursor: 'pointer', outline: 'none' }}>
                        <path d={arc(R, a0, a1)} fill={TRACK} />
                        {p.n > 0 && <path d={arc(r, a0, a1)} fill={VIOLET} opacity={sel == null || sel === i ? 1 : 0.55} />}
                        {parts.length <= 4 && <text x={tx} y={ty - 3} textAnchor="middle" fill="#fff" fontSize="10.5">{p.name}</text>}
                        <text x={tx} y={ty + (parts.length <= 4 ? 12 : 4)} textAnchor="middle" fill="#fff" fontSize="13" fontWeight="700" className="font-mono-theme">{p.text}</text>
                    </g>
                );
            })}
            {ticks.map(h => {
                const [x, y] = pol(R + 14, (h / 24) * T);
                return <text key={h} x={x} y={y + 4} textAnchor="middle" className="fill-gray-300" fontSize="12">{h}h</text>;
            })}
            <text x={CX} y={CY - 1} textAnchor="middle" className="fill-white font-mono-theme" fontSize="15" fontWeight="700">{s ? s.n : total}</text>
            <text x={CX} y={CY + 13} textAnchor="middle" className="fill-gray-300" fontSize="10">{s ? s.name : totalLabel}</text>
        </svg>
    );
};

// ===== SETE COLUNAS (dias da semana) =====
// cols: [{ label, v (null = não se sabe), text }]; hi: índices em destaque.
export const WeekColumns = ({ cols, hi = [] }) => {
    const top = Math.max(1e-9, ...cols.map(c => c.v || 0)), H = 104, W = 340, step = W / cols.length, bw = step - 14;
    return (
        <svg viewBox={`0 0 ${W} ${H + 42}`} className="w-full" role="img" aria-label={cols.map(c => `${c.label} ${c.text}`).join(', ')}>
            {cols.map((c, i) => {
                const h = c.v != null ? Math.max(3, (c.v / top) * H) : 0, x = i * step + 7, y = H + 18;
                const strong = hi.length === 0 || hi.includes(i);
                return (
                    <g key={i}>
                        {h > 0 && <path d={`M${x} ${y}v${-h + 4}a4 4 0 0 1 4 -4h${bw - 8}a4 4 0 0 1 4 4v${h - 4}z`} fill={VIOLET} opacity={strong ? 1 : 0.5} />}
                        <text x={x + bw / 2} y={y - h - 5} textAnchor="middle" className={(strong ? 'fill-white' : 'fill-gray-400') + ' font-mono-theme'} fontSize="12" fontWeight="700">{c.text}</text>
                        <text x={x + bw / 2} y={y + 18} textAnchor="middle" className="fill-gray-300" fontSize="12">{c.label}</text>
                    </g>
                );
            })}
            <line x1="0" x2={W} y1={H + 18} y2={H + 18} stroke={REST} />
        </svg>
    );
};

// ===== OS 31 DIAS DO MÊS =====
// cells: { [dia]: { v, text } }. Mais vivo = mais. Tocar num dia diz o número.
export const MonthGrid = ({ cells, hint }) => {
    const [sel, setSel] = useState(null);
    const vals = Object.values(cells).map(c => c.v), lo = Math.min(...vals), hi = Math.max(...vals);
    return (
        <div>
            <div className="grid grid-cols-7 gap-1">
                {Array.from({ length: 31 }, (_, i) => i + 1).map(d => {
                    const c = cells[d];
                    const a = c ? (hi > lo ? 0.2 + 0.7 * ((c.v - lo) / (hi - lo)) : 0.5) : 0;
                    return (
                        <button key={d} type="button" disabled={!c} onClick={() => setSel(s => (s === d ? null : d))} aria-label={c ? c.text : String(d)}
                            className={'rounded-md py-1.5 text-[13px] text-white ' + (sel === d ? 'ring-2 ring-white' : '')} style={{ background: c ? `rgba(139,92,246,${a.toFixed(2)})` : 'transparent', opacity: c ? 1 : 0.4 }}>{d}</button>
                    );
                })}
            </div>
            <p className="text-xs text-gray-400 mt-2 min-h-[1rem]">{sel && cells[sel] ? cells[sel].text : hint}</p>
        </div>
    );
};

// ===== UM GRÁFICO DE DIAS (consumos OU mg — nunca os dois no mesmo) =====
// days: [{ key, label, v (null = sem valor), color, hollow (a meio/parcial), text }]
// goal: { line } (até X) ou { lo, hi } (X ± Y). `sel`/`onSel` são partilhados
// pelos gráficos empilhados, para o mesmo dia ficar marcado nos dois.
export const DayBars = ({ days, goal, name, goalText, sel, onSel, showLabels = true, h: H = 84 }) => {
    const W = 340, n = days.length, step = W / n, bw = Math.max(1.5, Math.min(34, step * (n > 14 ? 0.72 : 0.68)));
    const few = n <= 8;
    const top = Math.max(1, ...days.map(d => d.v || 0), goal?.line || 0, goal?.hi || 0) * 1.05;
    const y0 = H + 6, yOf = (v) => y0 - (v / top) * H;
    const every = few ? 1 : Math.ceil(n / 6);
    return (
        <div>
            <div className="flex justify-between items-baseline gap-2 mt-2">
                <span className="text-sm font-semibold text-white">{name}</span>
                {goalText && <span className="text-xs text-gray-300">┄ {goalText}</span>}
            </div>
            <svg viewBox={`0 0 ${W} ${H + (showLabels ? 26 : 10)}`} className="w-full" role="group" aria-label={name}>
                {goal?.hi != null && <rect x="0" width={W} y={yOf(goal.hi)} height={Math.max(1, yOf(goal.lo) - yOf(goal.hi))} className="fill-gray-400" opacity="0.16" />}
                {days.map((d, i) => {
                    const cx = i * step + step / 2, x = cx - bw / 2, bh = d.v > 0 ? Math.max(2, (d.v / top) * H) : 0, r = Math.min(4, bw / 3, bh);
                    return (
                        <g key={d.key} onClick={() => onSel && onSel(sel === d.key ? null : d.key)} style={{ cursor: onSel ? 'pointer' : 'default' }}>
                            <rect x={i * step} y="0" width={step} height={H + (showLabels ? 26 : 10)} fill={sel === d.key ? 'rgba(255,255,255,0.09)' : 'transparent'} />
                            {bh > 0 && <path d={`M${x} ${y0}v${-bh + r}a${r} ${r} 0 0 1 ${r} ${-r}h${bw - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${bh - r}z`} fill={d.hollow ? 'transparent' : d.color} stroke={d.hollow ? d.color : 'none'} strokeWidth="1.5" strokeDasharray={d.hollow ? '3 3' : undefined} />}
                            {few && <text x={cx} y={bh >= 20 ? y0 - 7 : y0 - bh - 5} textAnchor="middle" className="fill-white font-mono-theme" fontSize="11.5" fontWeight="700">{d.v == null ? (d.mark ?? '') : d.short}</text>}
                            {showLabels && (few || i % every === Math.floor(every / 2)) && <text x={clamp(cx, 16, W - 16)} y={H + 22} textAnchor="middle" className="fill-gray-300" fontSize="11">{d.label}</text>}
                        </g>
                    );
                })}
                <line x1="0" x2={W} y1={y0} y2={y0} stroke={REST} />
                {goal?.line != null && <line x1="0" x2={W} y1={yOf(goal.line)} y2={yOf(goal.line)} className="stroke-gray-200" strokeWidth="1.5" strokeDasharray="5 4" pointerEvents="none" />}
            </svg>
        </div>
    );
};

export const Legend = ({ items }) => (
    <p className="text-xs text-gray-400 flex flex-wrap gap-x-3.5 gap-y-1">
        {items.filter(Boolean).map(([color, text, hollow]) => (
            <span key={text} className="inline-flex items-center gap-1.5"><i className="inline-block w-2.5 h-2.5 rounded-sm" style={hollow ? { border: `1.5px dashed ${color}` } : { background: color }} />{text}</span>
        ))}
    </p>
);
