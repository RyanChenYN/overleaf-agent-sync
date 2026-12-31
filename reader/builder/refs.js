'use strict';
// Numbers and references from the compile outputs: output.aux and output.bbl.
const { group } = require('./latex.js');

function parseAux(text) {
  const labels = {}, cites = {};
  const reL = /\\newlabel\{([^}]+)\}\{/g;
  let m;
  while ((m = reL.exec(text))) {
    if (m[1].endsWith('@cref')) continue;
    const [body] = group(text, m.index + m[0].length - 1);
    const parts = [];
    let i = 0;
    while (i < body.length && parts.length < 4) {
      if (body[i] === '{') { const [g, k] = group(body, i); parts.push(g); i = k; } else i++;
    }
    labels[m[1]] = { num: clean(parts[0] || ''), page: parseInt(parts[1], 10) || null, anchor: parts[3] || '' };
  }
  // natbib writes \bibcite{key}{{1}{2016}{...}}, the standard styles \bibcite{key}{1}
  const reC = /\\bibcite\{([^}]+)\}\{(?:\{([^}]*)\}|([^{}]*)\})/g;
  while ((m = reC.exec(text))) { const n = m[2] !== undefined ? m[2] : m[3]; cites[m[1]] = parseInt(n, 10) || n; }
  return { labels, cites };
}

function clean(s) {
  return s.replace(/\\[a-zA-Z]+\s*/g, '').replace(/[{}]/g, '').trim();
}

// Replace \cmd{a}{b} with b (keep the n-th argument).
function keepArg(s, cmd, nth) {
  const re = new RegExp(`\\\\${cmd}\\s*\\{`);
  let m;
  while ((m = re.exec(s))) {
    let i = m.index + m[0].length - 1;
    const args = [];
    for (let k = 0; k <= nth; k++) {
      while (s[i] === ' ') i++;
      if (s[i] !== '{') break;
      const [g, n] = group(s, i); args.push(g); i = n;
    }
    s = s.slice(0, m.index) + `{${args[nth] !== undefined ? args[nth] : ''}}` + s.slice(i);
  }
  return s;
}

function parseBbl(text, converter) {
  const out = [];
  const chunks = text.split(/\\bibitem/).slice(1);
  for (let ch of chunks) {
    ch = ch.replace(/\\end\{thebibliography\}[\s\S]*$/, '');
    let i = 0;
    if (ch[0] === '[') { let d = 0; for (; i < ch.length; i++) { if (ch[i] === '{') d++; else if (ch[i] === '}') d--; else if (ch[i] === ']' && d === 0) { i++; break; } } }
    ch = ch.slice(i).replace(/^%?\s*/, '');
    const [key, k] = group(ch, ch.indexOf('{'));
    let body = ch.slice(k);
    body = keepArg(body, 'bibinfo', 1);
    body = keepArg(body, 'bibfield', 1);
    body = keepArg(body, 'href', 1);
    body = body.replace(/\\showarticletitle\s*/g, '').replace(/\\showISBNx?\s*\{[^}]*\}|\\showISSN\s*\{[^}]*\}|\\showeprint(\[[^\]]*\])?\s*\{[^}]*\}|\\showDOI\s*\{[^}]*\}|\\showURL\s*\{[^}]*\}/g, '')
      .replace(/\\natexlab\{[^}]*\}/g, '').replace(/\\newblock/g, ' ').replace(/\\bibitemdeclare\{[^}]*\}\{[^}]*\}/g, '')
      .replace(/\\mbox\{\.\}/g, '.').replace(/\\&/g, '&amp;');
    const html = converter.inline(body.replace(/\s+/g, ' ')).replace(/\s+([.,])/g, '$1').replace(/\s{2,}/g, ' ').trim();
    out.push({ key, html });
  }
  return out;
}

module.exports = { parseAux, parseBbl };
