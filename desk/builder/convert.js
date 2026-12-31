'use strict';
// Convert the LaTeX of one block into HTML for the reading page.
// Math is left as TeX inside <span class="m"> / <div class="md"> for KaTeX in the browser.
const { group, optional, skipSpaces } = require('./latex.js');

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const attr = s => esc(s).replace(/"/g, '&quot;');

// pifont \ding numbers used in papers
const DING = { 51: '✓', 52: '✔', 55: '✗', 56: '✘', 72: '★', 108: '●', 115: '▲', 116: '▼', 117: '◆' };
for (let k = 0; k < 10; k++) { DING[172 + k] = String.fromCharCode(0x2460 + k); DING[182 + k] = String.fromCharCode(0x2776 + k); }

const SYMBOLS = {
  dagger: '†', ddagger: '‡', S: '§', P: '¶', ldots: '…', dots: '…', textellipsis: '…', copyright: '©',
  textbackslash: '\\', textasciitilde: '~', textasciicircum: '^', textbar: '|', textless: '<', textgreater: '>',
  textendash: '–', textemdash: '—', textquoteleft: '‘', textquoteright: '’', textdegree: '°', times: '×',
  checkmark: '✓', LaTeX: 'LaTeX', TeX: 'TeX', 'textregistered': '®', 'texttrademark': '™', ae: 'æ', o: 'ø', ss: 'ß',
  quad: '\u2003', qquad: '\u2003\u2003', enspace: '\u2002', thinspace: '\u2009', newline: '<br>', linebreak: '<br>',
};
const ACCENTS = { "'": '\u0301', '`': '\u0300', '^': '\u0302', '"': '\u0308', '~': '\u0303', '=': '\u0304', '.': '\u0307', u: '\u0306', v: '\u030C', H: '\u030B', c: '\u0327', k: '\u0328', r: '\u030A' };
// commands whose argument is shown with a tag
const WRAP = {
  emph: 'em', textit: 'em', itshape: null, textsl: 'em', textbf: 'strong', nibf: 'strong', textsc: 'span class="sc"',
  texttt: 'code', textsf: 'span', textrm: 'span', textnormal: 'span', underline: 'u', mbox: 'span', text: 'span', hbox: 'span',
  textsuperscript: 'sup', textsubscript: 'sub',
};
// commands dropped together with their arguments
const DROP_ARGS = { label: 1, vspace: 1, hspace: 1, Description: 1, phantom: 1, hphantom: 1, vphantom: 1, setlength: 2, addtolength: 2,
  definecolor: 3, renewcommand: 2, newcommand: 2, colorbox: 0, rule: 2, raisebox: 1, settowidth: 2, sbox: 2, usebox: 1, index: 1 };
// commands dropped, argument kept as plain content
const PASS = new Set(['textcolor', 'color', 'resizebox', 'scalebox', 'parbox', 'makebox', 'framebox', 'fbox', 'centerline',
  'footnotesize', 'scriptsize', 'tiny', 'small', 'normalsize', 'large', 'Large', 'LARGE', 'huge', 'Huge',
  'centering', 'raggedright', 'raggedleft', 'noindent', 'indent', 'par', 'bfseries', 'itshape', 'mdseries', 'normalfont', 'sffamily',
  'rmfamily', 'ttfamily', 'upshape', 'em', 'protect', 'relax', 'leavevmode', 'nolinebreak', 'allowbreak', 'hfill', 'vfill', 'hline',
  'unskip', 'ignorespaces', 'xspace', 'smallskip', 'medskip', 'bigskip', 'item']);

const REFNAME = {
  en: { fig: 'Fig.', tab: 'Table', sec: 'Section', eq: 'Eq.', app: 'Appendix', alg: 'Algorithm' },
  zh: { fig: '图', tab: '表', sec: '第', eq: '式', app: '附录', alg: '算法' },
};

class Converter {
  constructor({ labels, cites, lang, eqCounter }) {
    this.labels = labels; this.cites = cites; this.lang = lang; this.eq = eqCounter || { n: 0 };
    this.missing = new Set();
  }

  num(key) { const l = this.labels[key]; if (!l) { this.missing.add(key); return '??'; } return l.num; }

  cite(keys) {
    const items = keys.split(',').map(k => k.trim()).filter(Boolean).map(k => {
      const n = this.cites[k];
      if (!n) this.missing.add('cite:' + k);
      return { k, n: n || 0 };
    }).sort((a, b) => a.n - b.n);
    const parts = items.map(({ k, n }) => n ? `<a class="cite" href="#ref-${attr(k)}" data-key="${attr(k)}">${n}</a>` : `<span class="cite missing">?</span>`);
    return `[${parts.join(', ')}]`;
  }

  ref(cmd, key) {
    const n = this.num(key);
    const link = `<a class="xref" href="#${attr(key)}">${esc(String(n))}</a>`;
    if (cmd === 'eqref') return `(${link})`;
    if (cmd === 'cref' || cmd === 'Cref') {
      const p = key.split(':')[0];
      const name = REFNAME[this.lang][p] || '';
      if (this.lang === 'zh' && p === 'sec') return `第 ${link} 节`;
      if (p === 'eq') return this.lang === 'zh' ? `式 (${link})` : `Eq. (${link})`;
      return name ? `${name}\u00a0${link}` : link;
    }
    return link;
  }

  // Inline text conversion.
  inline(s) {
    let out = '';
    let i = 0;
    while (i < s.length) {
      const c = s[i];
      if (c === '$') {
        const display = s[i + 1] === '$';
        const open = display ? 2 : 1;
        let j = i + open;
        while (j < s.length && !(s[j] === '$' && s[j - 1] !== '\\')) j++;
        const tex = s.slice(i + open, j);
        out += display ? `<span class="md" data-tex="${attr(tex)}"></span>` : `<span class="m" data-tex="${attr(tex)}"></span>`;
        i = j + open;
        continue;
      }
      if (c === '\\') {
        if (s[i + 1] === '(' || s[i + 1] === '[') {
          const close = s[i + 1] === '(' ? '\\)' : '\\]';
          const j = s.indexOf(close, i + 2);
          const tex = s.slice(i + 2, j < 0 ? s.length : j);
          out += s[i + 1] === '(' ? `<span class="m" data-tex="${attr(tex)}"></span>` : `<span class="md" data-tex="${attr(tex)}"></span>`;
          i = j < 0 ? s.length : j + 2;
          continue;
        }
        const m = /^\\([a-zA-Z@]+\*?|.)/.exec(s.slice(i));
        const cmd = m[1];
        let j = i + m[0].length;
        const r = this.command(cmd, s, j);
        out += r[0]; i = r[1];
        continue;
      }
      if (c === '{' || c === '}') { i++; continue; }
      if (c === '~') { out += '\u00a0'; i++; continue; }
      if (c === '-' && s[i + 1] === '-') {
        if (s[i + 2] === '-') { out += '—'; i += 3; } else { out += '–'; i += 2; }
        continue;
      }
      if (c === '`' && s[i + 1] === '`') { out += '“'; i += 2; continue; }
      if (c === "'" && s[i + 1] === "'") { out += '”'; i += 2; continue; }
      if (c === '`') { out += '‘'; i++; continue; }
      if (c === '&') { out += '&amp;'; i++; continue; }
      if (c === '<') { out += '&lt;'; i++; continue; }
      if (c === '>') { out += '&gt;'; i++; continue; }
      out += c; i++;
    }
    return out;
  }

  command(cmd, s, j) {
    const bare = cmd.replace(/\*$/, '');
    const arg = () => { j = skipSpaces(s, j); const [a, k] = group(s, j); if (a === null) { return ''; } j = k; return a; };
    const opt = () => { j = skipSpaces(s, j); const [a, k] = optional(s, j); if (a !== null) j = k; return a; };
    // escapes
    if (/^[%&#_$ {}]$/.test(cmd)) return [esc(cmd === ' ' ? ' ' : cmd), j];
    if (cmd === ',' || cmd === ';' || cmd === ':') return ['\u2009', j];
    if (cmd === '\\') { opt(); return ['<br>', j]; }
    if (cmd === '-' || cmd === '/') return ['', j];
    if (ACCENTS[cmd] !== undefined) {
      j = skipSpaces(s, j);
      let base;
      if (s[j] === '{') { base = arg(); } else { base = s[j]; j++; }
      base = base.replace(/^\\i$/, 'i').replace(/^\\j$/, 'j');
      return [(base + ACCENTS[cmd]).normalize('NFC'), j];
    }
    if (bare === 'cite' || bare === 'citep' || bare === 'citet' || bare === 'citealp') { opt(); opt(); return [this.cite(arg()), j]; }
    if (['ref', 'eqref', 'cref', 'Cref', 'autoref'].includes(bare)) return [this.ref(bare, arg()), j];
    if (bare === 'pageref') { const k = arg(); const l = this.labels[k]; if (!l) this.missing.add(k); return [l && l.page ? String(l.page) : '??', j]; }
    if (bare === 'par') return ['<br>', j];
    if (bare === 'label') { const k = arg(); return [`<a class="anchor" id="${attr(k)}"></a>`, j]; }
    if (bare === 'footnote') { const t = arg(); return [`<span class="fn">${this.inline(t)}</span>`, j]; }
    if (bare === 'url') { const u = arg(); return [`<a href="${attr(u)}">${esc(u)}</a>`, j]; }
    if (bare === 'href') { const u = arg(); const t = arg(); return [`<a href="${attr(u)}">${this.inline(t)}</a>`, j]; }
    // marks inserted by the builder around proposed edits (never in a real paper)
    if (bare === 'oasprop') { const id = arg(); return [`<span class="prop" data-prop="${attr(id)}">${this.inline(arg())}</span>`, j]; }
    if (bare === 'oasdel') return [`<del>${this.inline(arg())}</del>`, j];
    if (bare === 'oasins') return [`<ins>${this.inline(arg())}</ins>`, j];
    if (bare === 'ding') { const n = parseInt(arg(), 10); return [DING[n] || '•', j]; }
    if (bare === 'textcolor') { arg(); return [this.inline(arg()), j]; }
    if (bare === 'includegraphics') { opt(); arg(); return ['', j]; }
    if (WRAP[bare] !== undefined) {
      const tag = WRAP[bare];
      j = skipSpaces(s, j);
      if (s[j] !== '{') return ['', j];
      const a = arg();
      if (!tag) return [this.inline(a), j];
      const name = tag.split(' ')[0];
      return [`<${tag}>${this.inline(a)}</${name}>`, j];
    }
    if (DROP_ARGS[bare] !== undefined) { opt(); for (let k = 0; k < DROP_ARGS[bare]; k++) arg(); return ['', j]; }
    if (SYMBOLS[bare] !== undefined) { if (s[j] === '{' && s[j + 1] === '}') j += 2; return [SYMBOLS[bare], j]; }
    if (bare === 'begin') {
      const env = arg();
      return this.environment(env, s, j);
    }
    if (bare === 'end') { arg(); return ['', j]; }
    if (PASS.has(bare)) {
      if (bare === 'resizebox' || bare === 'scalebox') { arg(); if (bare === 'resizebox') arg(); }
      if (bare === 'parbox' || bare === 'makebox' || bare === 'framebox') { opt(); opt(); opt(); if (bare === 'parbox') arg(); }
      if (bare === 'item') { const o = opt(); return [o ? `<span class="item-label">${this.inline(o)}</span> ` : '', j]; }
      return ['', j];
    }
    // unknown command: keep its first argument's text if it has one
    j = skipSpaces(s, j);
    if (s[j] === '{') return [this.inline(arg()), j];
    return ['', j];
  }

  environment(env, s, j) {
    const name = env.replace(/\*$/, '');
    const endTag = `\\end{${env}}`;
    // find matching end, allowing nesting of the same environment
    let depth = 1, k = j;
    const beginTag = `\\begin{${env}}`;
    while (depth > 0) {
      const nb = s.indexOf(beginTag, k), ne = s.indexOf(endTag, k);
      if (ne < 0) { k = s.length; break; }
      if (nb >= 0 && nb < ne) { depth++; k = nb + beginTag.length; } else { depth--; k = ne + endTag.length; }
    }
    const body = s.slice(j, Math.max(j, k - endTag.length));
    const next = k;
    if (['equation', 'align', 'gather', 'multline', 'eqnarray', 'displaymath'].includes(name)) {
      const starred = env.endsWith('*') || name === 'displaymath';
      let label = null;
      const tex = body.replace(/\\label\{([^}]+)\}/g, (_, l) => { label = label || l; return ''; }).trim();
      const wrapped = name === 'equation' || name === 'displaymath' ? tex : `\\begin{aligned}${tex.replace(/&=/g, '&=')}\\end{aligned}`;
      let num = '';
      if (!starred) { this.eq.n++; num = label && this.labels[label] ? this.labels[label].num : String(this.eq.n); }
      return [`<span class="md"${label ? ` id="${attr(label)}"` : ''} data-tex="${attr(wrapped)}"${num ? ` data-num="${attr(num)}"` : ''}></span>`, next];
    }
    if (name === 'itemize' || name === 'enumerate') {
      const items = body.split(/\\item\b/).slice(1);
      const tag = name === 'itemize' ? 'ul' : 'ol';
      return [`<${tag}>${items.map(it => {
        let t = it.trim(); let label = '';
        if (t.startsWith('[')) { const [o, k2] = optional(t, 0); if (o !== null) { label = o; t = t.slice(k2); } }
        return `<li${label ? ' class="custom"' : ''}>${label ? `<span class="item-label">${this.inline(label)}</span> ` : ''}${this.inline(t)}</li>`;
      }).join('')}</${tag}>`, next];
    }
    if (name === 'quote' || name === 'quotation') return [`<blockquote>${this.inline(body)}</blockquote>`, next];
    if (name === 'center' || name === 'minipage' || name === 'small' || name === 'footnotesize') return [this.inline(body.replace(/^\s*(\[[^\]]*\])?\s*\{[^}]*\}/, name === 'minipage' ? '' : '$&')), next];
    // anything else (tabular, tikzpicture, ...) is not rendered inline
    return ['', next];
  }

  // Convert a whole block's LaTeX into HTML; paragraphs are already split.
  block(src) {
    return this.inline(src.replace(/\n/g, ' ')).replace(/[ \t]{2,}/g, ' ').trim();
  }
}

module.exports = { Converter, esc, attr };
