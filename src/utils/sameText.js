// ===== JUNTAR O QUE É O MESMO ESCRITO DE OUTRA MANEIRA =====
// Os sintomas e o exercício escrevem-se à mão: «feridas no nariz», «narina
// ferida» e «nariz ferido» são a mesma coisa, e «limpar casa» é «limpar a casa».
// Compara as palavras sem acentos, sem as pequenas (o, a, no, da…), sem plural nem
// género, e por qualquer ordem. Só junta para CONTAR: os registos não mudam.
const SMALL = new Set(['o', 'a', 'os', 'as', 'um', 'uma', 'no', 'na', 'nos', 'nas', 'do', 'da', 'dos', 'das', 'de', 'e', 'em', 'com', 'the', 'of', 'in', 'my', 'and']);
const SAME = { narina: 'nariz', narinas: 'nariz', narizes: 'nariz' };

export function textKey(s) {
    const words = String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/)
        .filter(w => w && !SMALL.has(w))
        .map(w => SAME[w] || (w.length > 4 ? w.replace(/(as|os|a|o|s)$/, '') : w));
    return [...new Set(words)].sort().join(' ') || String(s).trim().toLowerCase();
}

// { texto: contagem } → [[texto mais usado, soma], …], do mais registado para o menos.
export function sameText(freq) {
    const groups = {};
    Object.entries(freq).forEach(([text, n]) => {
        const g = (groups[textKey(text)] = groups[textKey(text)] || { n: 0, best: 0, text });
        g.n += n;
        if (n > g.best) { g.best = n; g.text = text; }
    });
    return Object.values(groups).map(g => [g.text, g.n]).sort((a, b) => b[1] - a[1]);
}
