import { element } from './paper.js';

const formula = '.m[data-tex], .md[data-tex]';
const word = /[\p{L}\p{M}\p{N}_]+(?:['’‐‑-][\p{L}\p{M}\p{N}_]+)*/gu;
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
  const column = start.closest('article [data-block] .column');
  if (!column || start.closest(skip)) return;
  // Triple-click can end at the start of the next column.
  if (!column.contains(range.endContainer)) {
    if (range.endOffset !== 0) return;
    const tail = range.cloneRange();
    tail.setStartAfter(column);
    if (tail.toString()) return;
    range.setEnd(column, column.childNodes.length);
  }
  const end = parent(range.endContainer);
  if (end.closest(skip)) return;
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
    for (const match of run.matchAll(word)) {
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

export function findQuote(column, quote) {
  const pattern = new RegExp(quote.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'), 'g');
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

// Keep offsets in the original quote so the same diff can decorate the page
// and both review cards.
const diffs = new WeakMap();
const englishToken = new RegExp(word.source + '|.', 'gsu');
export function editChanges(guide) {
  if (diffs.has(guide)) return diffs.get(guide);
  const tokens = text => guide.lang === 'zh' ? Array.from(text) : text.match(englishToken);
  const a = tokens(guide.quote), b = tokens(guide.edit);
  const n = a.length, m = b.length;
  // Longest common subsequence, as in the proposal builder.
  const lengths = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lengths[i][j] = a[i] === b[j] ? lengths[i + 1][j + 1] + 1 :
        Math.max(lengths[i + 1][j], lengths[i][j + 1]);
    }
  }
  const changes = [];
  let i = 0, j = 0, offset = 0;
  while (i < n || j < m) {
    if (a[i] === b[j]) {
      offset += a[i++].length;
      j++;
      continue;
    }
    // Keep short shared Chinese fragments inside the replacement, e.g. 有自己 → 自.
    let change = changes.at(-1);
    const gap = change && guide.quote.slice(change.start + change.before.length, offset);
    if (!change || (gap.trim() && (guide.lang !== 'zh' || Array.from(gap).length > 2))) {
      change = { start: offset, before: '', after: '' };
      changes.push(change);
    } else {
      change.before += gap;
      change.after += gap;
    }
    if (i < n && (j === m || lengths[i + 1][j] >= lengths[i][j + 1])) {
      change.before += a[i];
      offset += a[i++].length;
    } else change.after += b[j++];
  }
  diffs.set(guide, changes);
  return changes;
}

function previewEdit(marks, guide) {
  // Only split ordinary text with exact offsets. Keep links, formulas and
  // existing diffs intact when their rendered text differs from the quote.
  if (marks.some(mark => mark.childElementCount || mark.closest('a, ins, del, .edit-preview')) ||
      marks.map(mark => mark.textContent).join('') !== guide.quote) return;
  const changes = editChanges(guide);
  let offset = 0;
  for (const mark of marks) {
    const original = mark.textContent;
    const end = offset + original.length;
    const content = document.createDocumentFragment();
    let cursor = offset;
    for (const { start, before, after } of changes) {
      const stop = start + before.length;
      if (start > end || stop < offset || (stop === offset && offset > 0)) continue;
      if (start > cursor) content.append(guide.quote.slice(cursor, start));
      const removed = guide.quote.slice(Math.max(start, offset), Math.min(stop, end));
      if (removed) content.append(element('span', 'edit-old', removed));
      if (after && stop <= end) {
        // Generated content stays out of native copy and subsequent selections.
        const added = element('span', 'edit-new');
        added.dataset.insert = after;
        content.append(added);
      }
      cursor = stop;
    }
    if (cursor < end) content.append(guide.quote.slice(cursor, end));
    mark.classList.add('edit-preview');
    mark.replaceChildren(content);
    offset = end;
  }
}

export function markPassage(column, guide) {
  const marks = [];
  const match = findQuote(column, guide.quote);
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
  if (!marks.length) return marks;
  if (guide.edit) previewEdit(marks, guide);
  const badge = element('span', 'guide-badge');
  badge.dataset.number = guideNumber(guide.gid);
  (marks[0].closest('a') || marks[0]).before(badge);
  marks.unshift(badge);
  for (const mark of marks) mark.dataset.gid = guide.gid;
  return marks;
}

export function clearPassages() {
  for (const node of document.querySelectorAll('article .guide-badge, article .edit-new')) node.remove();
  for (const mark of document.querySelectorAll('article .guide-mark, article .edit-old')) {
    const parent = mark.parentNode;
    mark.replaceWith(...mark.childNodes);
    parent.normalize();
  }
}
