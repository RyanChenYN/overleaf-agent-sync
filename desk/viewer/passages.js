import { element } from './paper.js';

const formula = '.m[data-tex], .md[data-tex]';
const skip = 'button, [hidden], .fn, .prop-badge, .guide-badge, .prop-hint, .tag';
const hiddenEdit = '.prop[data-state=accept] del, .prop[data-state=reject] ins';
const proposed = '.prop:not([data-state=accept]) ins';
const omit = [skip, hiddenEdit, '.katex-mathml', '.eq-num'].join(', ');
const parent = node => node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;

// Leave the browser's selection alone, including when an endpoint is inside KaTeX.
export function selectedPassage() {
  const selection = getSelection();
  if (selection.rangeCount !== 1 || selection.isCollapsed) return;
  const range = selection.getRangeAt(0).cloneRange();
  const start = parent(range.startContainer);
  const end = parent(range.endContainer);
  const column = start.closest('article [data-block] .column');
  if (!column || !column.contains(end) || start.closest(skip) || end.closest(skip)) return;
  const exclude = column.closest('.marks-hidden') ? omit + ', ' + proposed : omit;
  const unit = column.lang === 'en' ? formula + ', a.cite' : formula;
  const first = start.closest(unit);
  const last = end.closest(unit);
  if (first) range.setStartBefore(first);
  if (last) range.setEndAfter(last);
  if (column.lang === 'en') expandWords(range, pieces(column, exclude));
  let fragment = range.cloneContents();
  // cloneContents omits common ancestors. Restore the proposal state when
  // both endpoints are inside the same diff, so hidden edits stay excluded.
  const prop = parent(range.commonAncestorContainer).closest('.prop');
  if (prop) {
    const wrapper = prop.cloneNode(false);
    wrapper.append(fragment);
    fragment = wrapper;
  }
  for (const math of fragment.querySelectorAll(formula)) math.replaceWith('$' + math.dataset.tex + '$');
  for (const node of fragment.querySelectorAll(exclude)) node.remove();
  for (const br of fragment.querySelectorAll('br')) br.replaceWith(' ');
  const quote = fragment.textContent.replace(/\s+/g, ' ').trim();
  if (!quote) return;
  const block = column.closest('[data-block]').dataset.block;
  return { range, body: { block, lang: column.lang, quote } };
}

// Index text and whole formulas in document order. Each piece can be wrapped
// independently, even when a quote crosses emphasis, links or proposal edits.
function pieces(column, exclude) {
  const parts = [];
  let text = '';
  function add(node, value) {
    parts.push({ node, text: value, offset: text.length });
    text += value;
  }
  function visit(node) {
    if (node.nodeType === Node.TEXT_NODE) add(node, node.data);
    else if (node.nodeType !== Node.ELEMENT_NODE || node.matches(exclude)) return;
    else if (node.matches(formula)) add(node, '$' + node.dataset.tex + '$');
    else if (node.matches('br')) add(node, ' ');
    else node.childNodes.forEach(visit);
  }
  visit(column);
  return { parts, text };
}

// Join words across inline formatting and overlapping marks, but keep
// adjacent deletions and insertions separate even when neither has spaces.
function englishWords(parts) {
  const words = [];
  let run = '', start = 0, owner;
  function flush() {
    if (!run) return;
    for (const match of run.matchAll(/[\p{L}\p{M}\p{N}_]+(?:['’‐‑-][\p{L}\p{M}\p{N}_]+)*/gu)) {
      const from = start + match.index;
      words.push({ from, to: from + match[0].length });
    }
    run = '';
  }
  for (const { node, text, offset } of parts) {
    if (node.nodeType !== Node.TEXT_NODE) {
      flush();
      words.push({ from: offset, to: offset + text.length });
      continue;
    }
    const group = node.parentElement.closest('.prose, ins, del, a.cite');
    if (owner !== group) flush();
    if (!run) start = offset;
    owner = group;
    run += text;
  }
  flush();
  return offset => words.find(w => w.from < offset && offset < w.to);
}

function expandWords(range, { parts }) {
  const inside = englishWords(parts);
  const first = parts.find(p => range.intersectsNode(p.node));
  if (!first) return;
  const last = parts.findLast(p => range.intersectsNode(p.node));
  const left = inside(first.offset + (first.node === range.startContainer ? range.startOffset : 0));
  const right = inside(last.offset + (last.node === range.endContainer ? range.endOffset : last.text.length));
  if (left) {
    const part = parts.find(p => p.offset + p.text.length > left.from);
    range.setStart(part.node, left.from - part.offset);
  }
  if (right) {
    const part = parts.find(p => p.offset + p.text.length >= right.to);
    range.setEnd(part.node, right.to - part.offset);
  }
}

function findQuote(column, pattern) {
  let fallback;
  // A reader can also select the original wording with proposal marks hidden.
  for (const exclude of [omit, omit + ', ' + proposed]) {
    const { parts, text } = pieces(column, exclude);
    const inside = column.lang === 'en' && englishWords(parts);
    for (const match of text.matchAll(pattern)) {
      const start = match.index, end = start + match[0].length;
      if (!inside) return { parts, start, end };
      // Prefer "trained" over the suffix of "pretrained". Older partial
      // quotes still get a whole-word highlight if no exact word matches.
      const left = inside(start), right = inside(end);
      if (!left && !right) return { parts, start, end };
      fallback ??= { parts, start: left?.from ?? start, end: right?.to ?? end };
    }
  }
  return fallback;
}

export function guideNumber(gid) {
  return '#g' + gid;
}

export function markPassage(column, guide) {
  const pattern = new RegExp(guide.quote.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'), 'g');
  const marks = [];
  const match = findQuote(column, pattern);
  if (match) {
    const { parts, start, end } = match;
    for (const { node, text, offset } of parts) {
      const from = Math.max(0, start - offset);
      const to = Math.min(text.length, end - offset);
      if (from >= to || node.nodeName === 'BR') continue;
      const range = document.createRange();
      if (node.nodeType === Node.TEXT_NODE) {
        range.setStart(node, from);
        range.setEnd(node, to);
      } else range.selectNode(node);
      const mark = element('span', 'guide-mark');
      range.surroundContents(mark);
      marks.push(mark);
    }
  }
  // The badge also gives a changed passage (or overlapping guides) a target.
  const badge = element('span', 'guide-badge');
  badge.dataset.number = guideNumber(guide.gid);
  if (marks.length) (marks[0].closest('a') || marks[0]).before(badge);
  else column.querySelector('.prose').prepend(badge);
  marks.unshift(badge);
  for (const mark of marks) mark.dataset.gid = guide.gid;
  return marks;
}

export function clearPassages() {
  for (const badge of document.querySelectorAll('article .guide-badge')) badge.remove();
  for (const mark of document.querySelectorAll('article .guide-mark')) {
    const parent = mark.parentNode;
    mark.replaceWith(...mark.childNodes);
    parent.normalize();
  }
}
