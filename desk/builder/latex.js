'use strict';
// Turn a LaTeX project into a list of blocks (headings, paragraphs, floats),
// each keeping the source file and line range it came from.
const fs = require('node:fs');
const path = require('node:path');

// ---------- reading ----------

function stripComment(line) {
  // Remove an unescaped % and everything after it. Returns null for a comment-only line.
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\') { i++; continue; }
    if (line[i] === '%') {
      const kept = line.slice(0, i);
      return kept.trim() === '' ? null : kept;
    }
  }
  return line;
}

// Expand \input/\include starting from the main file. Returns [{text, file, line}].
function readLines(root, mainRel, { bodyOnly = true } = {}) {
  const out = [];
  const visit = (rel) => {
    let p = path.join(root, rel);
    if (!fs.existsSync(p) && fs.existsSync(p + '.tex')) { p += '.tex'; rel += '.tex'; }
    const lines = fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
    lines.forEach((raw, i) => {
      const t = stripComment(raw);
      if (t === null) return; // comment-only lines do not break paragraphs
      const m = t.match(/^\s*\\(?:input|include)\{([^}]+)\}\s*$/);
      if (m) { visit(m[1]); return; }
      out.push({ text: t, file: rel.replace(/\\/g, '/'), line: i + 1 });
    });
  };
  visit(mainRel);
  if (!bodyOnly) return out;
  const b = out.findIndex(l => /\\begin\{document\}/.test(l.text));
  const e = out.findIndex(l => /\\end\{document\}/.test(l.text));
  return out.slice(b + 1, e < 0 ? undefined : e);
}

// Preamble text (for title and macro definitions).
function readPreamble(root, mainRel) {
  const all = readLines(root, mainRel, { bodyOnly: false });
  const b = all.findIndex(l => /\\begin\{document\}/.test(l.text));
  return all.slice(0, b).map(l => l.text).join('\n');
}

// ---------- splitting into blocks ----------

const FLOATS = /^(figure|table)\*?$/;
const SKIP_ENVS = /^(CCSXML)$/;
const HEAD = /^\s*\\(section|subsection|subsubsection|paragraph)\*?\s*\{/;
const DROP_LINE = /^\s*\\(maketitle|clearpage|newpage|appendix|bibliographystyle|bibliography|ccsdesc|keywords|label\{ii:|noindent\s*$|newsavebox|setlength|vspace|medskip|bigskip|smallskip)/;

function splitBlocks(lines) {
  const blocks = [];
  let cur = null;
  const flush = () => { if (cur && cur.lines.some(l => l.text.trim())) blocks.push(cur); cur = null; };
  const start = (kind) => { flush(); cur = { kind, lines: [] }; };
  let i = 0;
  let appendix = false;
  while (i < lines.length) {
    const L = lines[i];
    const t = L.text;
    const env = t.match(/^\s*\\begin\{([^}]+)\}/);
    if (/^\s*\\appendix\b/.test(t)) { appendix = true; i++; continue; }
    if (env && (FLOATS.test(env[1]) || env[1] === 'abstract' || SKIP_ENVS.test(env[1]))) {
      const name = env[1];
      const kind = FLOATS.test(name) ? (name.startsWith('figure') ? 'figure' : 'table') : name === 'abstract' ? 'abstract' : 'skip';
      start(kind);
      let depth = 0;
      for (; i < lines.length; i++) {
        const x = lines[i].text;
        depth += (x.match(new RegExp(`\\\\begin\\{${name.replace('*', '\\*')}\\}`, 'g')) || []).length;
        depth -= (x.match(new RegExp(`\\\\end\\{${name.replace('*', '\\*')}\\}`, 'g')) || []).length;
        cur.lines.push(lines[i]);
        if (depth <= 0) { i++; break; }
      }
      if (kind === 'skip') cur = null; else flush();
      continue;
    }
    if (HEAD.test(t)) {
      start('heading');
      cur.lines.push(L); cur.appendix = appendix;
      // a \label on the next line belongs to the heading
      while (i + 1 < lines.length && /^\s*\\label\{[^}]+\}\s*$/.test(lines[i + 1].text)) cur.lines.push(lines[++i]);
      flush(); i++; continue;
    }
    if (DROP_LINE.test(t)) { i++; continue; }
    if (!t.trim()) { flush(); i++; continue; }
    if (!cur) start('para');
    cur.lines.push(L);
    i++;
  }
  flush();
  return blocks.map(b => ({
    kind: b.kind,
    appendix: !!b.appendix,
    file: b.lines[0].file,
    from: b.lines[0].line,
    to: b.lines[b.lines.length - 1].line,
    src: b.lines.map(l => l.text).join('\n'),
    oneFile: b.lines.every(l => l.file === b.lines[0].file),
  }));
}

// ---------- small brace helpers ----------

// Read a {group} starting at s[i] === '{'. Returns [content, nextIndex].
function group(s, i) {
  if (s[i] !== '{') return [null, i];
  let d = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === '\\') { j++; continue; }
    if (s[j] === '{') d++;
    else if (s[j] === '}') { d--; if (d === 0) return [s.slice(i + 1, j), j + 1]; }
  }
  return [s.slice(i + 1), s.length];
}
function optional(s, i) {
  if (s[i] !== '[') return [null, i];
  let d = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === '{') d++; else if (s[j] === '}') d--;
    else if (s[j] === ']' && d === 0) return [s.slice(i + 1, j), j + 1];
  }
  return [null, i];
}
function skipSpaces(s, i) { while (i < s.length && /[ \t\n]/.test(s[i])) i++; return i; }

// Find the first \cmd{...} argument in a source string.
function firstArg(src, cmd) {
  const re = new RegExp(`\\\\${cmd}\\*?\\s*(\\[[^\\]]*\\])?\\s*\\{`);
  const m = re.exec(src);
  if (!m) return null;
  return group(src, m.index + m[0].length - 1)[0];
}

module.exports = { readLines, readPreamble, splitBlocks, group, optional, skipSpaces, firstArg };
