import { element, math, notice } from './paper.js';

const toggle = document.querySelector('#review-toggle');
const panel = document.querySelector('#proposals');
const list = document.querySelector('#proposal-list');
const handoffButton = document.querySelector('#handoff');
const copy = document.querySelector('#copy-handoff');
const statusLine = document.querySelector('#submit-status');
const popup = document.querySelector('#proposal-popover');
const labels = {
  pending: '待审', accept: '已接受', reject: '已拒绝',
  conflict: '冲突', applied: '已写入 Overleaf'
};
const items = new Map();
const drafts = new Map();
const saving = new Set();
let decisions = {}, guides = [], submission = { seq: 0, handled: 0 };
let submittedWork, readVersion = 0, reading = false, refreshNeeded = false;
let view, macros, anchor, hideTimer, flashTimer;

// Treat legacy rewrite requests as instructions without changing the saved record.
function currentTask(p) {
  const entry = decisions[p.id];
  if (p.applied || p.conflict || entry?.rev !== p.rev) return null;
  if (entry.decision === 'accept' || entry.decision === 'reject') return { id: p.id, ...entry };
  if (entry.decision === 'revise' && entry.comment) return { id: p.id, text: entry.comment, at: entry.at };
  return null;
}

function state(p) {
  if (p.applied) return 'applied';
  if (p.conflict) return 'conflict';
  return currentTask(p)?.decision || 'pending';
}

const reader = new Worker(new URL('./review-data.js', import.meta.url));
reader.onmessage = ({ data }) => {
  if (data.version !== readVersion) return;
  reading = false;
  if (data.error) return notice('读取审阅结果失败');
  decisions = data.decisions;
  guides = data.guides;
  if (submission.seq !== data.submission.seq) submittedWork = undefined;
  submission = data.submission;
  sync();
};

export function refreshDecisions() {
  if (saving.size) {
    refreshNeeded = true;
    return;
  }
  reading = true;
  reader.postMessage(++readVersion);
}

async function save(endpoint, body, item) {
  const key = item?.p.id ?? 'submit';
  if (saving.has(key)) return;
  // Reconcile full snapshots if a read or another write overlaps this request.
  if (reading || saving.size) refreshNeeded = true;
  ++readVersion;
  reading = false;
  const snapshot = endpoint === 'submit' ? JSON.stringify(currentWork()) : null;
  saving.add(key);
  sync();
  try {
    const response = await fetch('/api/' + endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!response.ok) {
      refreshNeeded = true;
      throw new Error();
    }
    const next = await response.json();
    if (endpoint === 'submit') {
      submission = next;
      submittedWork = snapshot;
    } else {
      if (endpoint === 'guide') guides = next.items;
      else decisions = next;
      if (!body.remove) drafts.delete(item.key);
    }
  } catch {
    notice(endpoint === 'submit' ? '提交失败，请重试' : '保存失败，请重试');
  } finally {
    saving.delete(key);
    sync();
    if (refreshNeeded && !saving.size) {
      refreshNeeded = false;
      refreshDecisions();
    }
  }
}

function decide(item, decision) {
  const { id, rev } = item.p;
  return save('decision', { id, rev, decision }, item);
}

function currentWork() {
  const work = [];
  for (const { p } of items.values()) {
    const task = currentTask(p);
    if (task) work.push(task);
  }
  return work.concat(guides.filter(g => !g.done));
}

function handoff(work) {
  const groups = { accept: [], reject: [] };
  const instructions = [];
  for (const task of work) {
    if (task.decision) groups[task.decision].push('#' + task.id);
    else instructions.push('#' + task.id + ' 指导：' + task.text);
  }
  const parts = [];
  for (const [status, verb] of [['accept', '接受'], ['reject', '拒绝']]) {
    if (groups[status].length) parts.push(verb + ' ' + groups[status].join(' '));
  }
  parts.push(...instructions);
  if (!parts.length) return '';
  return '我在阅读页上审完了：' + parts.join('；') + '。' +
    (groups.accept.length ? '请把接受的改动写回 Overleaf。' : '');
}

handoffButton.onclick = () => save('submit', {});

function updateHandoff() {
  const { seq, handled, at, handledAt } = submission;
  const processing = seq > handled;
  const work = currentWork();
  // On reload or submission from another tab, changes newer than the round are unsent.
  if (processing && submittedWork === undefined) {
    submittedWork = JSON.stringify(work.filter(task => !(task.at > at)));
  }
  copy.disabled = saving.size > 0 || !work.length;
  handoffButton.disabled = copy.disabled || (processing && JSON.stringify(work) === submittedWork);
  toggle.classList.toggle('processing', processing);
  toggle.title = processing ? '助手处理中…' : '';
  const time = new Date(processing ? at : handledAt || at);
  const stamp = Number.isNaN(time.getTime()) ? '' : '（' + time.toTimeString().slice(0, 5) + '）';
  statusLine.textContent = !seq ? '' : processing ? '已提交' + stamp + '，助手处理中…' : '助手已处理' + stamp;
  const field = list.querySelector('.manual-copy');
  if (field && field.value !== handoff(work)) field.remove();
}

copy.onclick = async () => {
  const text = handoff(currentWork());
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    notice('已复制');
  } catch {
    const field = list.querySelector('.manual-copy') || element('textarea', 'manual-copy');
    field.readOnly = true;
    field.value = text;
    list.prepend(field);
    field.focus();
    field.select();
    notice('请手动复制');
  }
};

function action(label, style, handler) {
  const button = element('button', style, label);
  button.type = 'button';
  button.onclick = handler;
  return button;
}

function showGuides(item) {
  const box = item.card.querySelector('.guides');
  const entries = guides.filter(g => g.id === item.p.id);
  const content = JSON.stringify(entries);
  if (item.guideContent !== content) {
    item.guideContent = content;
    box.replaceChildren();
    for (const g of entries) {
      const row = element('div', 'instruction');
      row.append(element('div', '', '指导：' + g.text));
      if (g.done) {
        row.append(element('div', 'reply', '助手：' + (g.reply || '已处理')));
      } else {
        row.append(element('span', 'waiting', '等待助手处理'),
          action('撤回', 'withdraw', () => save('guide', { gid: g.gid, remove: true }, item)));
      }
      box.append(row);
    }
  }
  for (const button of box.querySelectorAll('button')) button.disabled = saving.has(item.p.id);
}

function actions(item, status) {
  const { p, key, card } = item;
  const controls = card.querySelector('fieldset');
  controls.disabled = saving.has(p.id);
  if (card.dataset.state !== status) {
    card.dataset.state = status;
    card.querySelector('.chip').textContent = labels[status];
  }
  const feedback = card.querySelector('.current-feedback');
  const comment = currentTask(p)?.text;
  feedback.hidden = !comment;
  feedback.textContent = comment ? '意见：' + comment : '';
  showGuides(item);

  const draft = drafts.get(key);
  // Keep the editor and its selection across live updates, even if the decision changes.
  const mode = draft ? 'guide' : 'actions-' + status;
  if (controls.dataset.mode === mode) return;
  controls.dataset.mode = mode;
  controls.replaceChildren();

  function edit(open) {
    if (open) drafts.set(key, { text: '' });
    else drafts.delete(key);
    actions(item, state(p));
    position();
    controls.querySelector(open ? 'textarea' : '.guide')?.focus();
  }
  if (!draft) {
    if (status === 'pending') {
      controls.append(
        action('接受', 'primary', () => decide(item, 'accept')),
        action('拒绝', '', () => decide(item, 'reject'))
      );
    } else if (status === 'accept' || status === 'reject') {
      const undo = action('退回', '', () => decide(item, 'clear'));
      undo.title = '撤回这条决定，回到待审';
      controls.append(undo);
    }
    controls.append(action('指导', 'guide', () => edit(true)));
    return;
  }
  const input = element('textarea');
  input.maxLength = 4000;
  input.rows = 3;
  input.placeholder = '告诉助手接下来怎么改，例如：再精简一点；其他章节同类句子也这样改';
  input.setAttribute('aria-label', '指导');
  input.value = draft.text;
  const send = action('发送', 'primary', () => {
    const text = input.value.trim();
    if (!text) return;
    save('guide', { id: p.id, rev: p.rev, text }, item);
  });
  send.disabled = !input.value.trim();
  input.oninput = () => {
    draft.text = input.value;
    send.disabled = !input.value.trim();
  };
  controls.append(input, send, action('取消', '', () => edit(false)));
}

// Treat math and links as single objects, even inside emphasis or a change.
function sentenceText(node) {
  if (node.nodeType === Node.TEXT_NODE) return node.data;
  if (node.matches?.('.m, .md, a')) return '\uFFFC';
  return Array.from(node.childNodes, sentenceText).join('');
}

// Split only top-level text. Keep each inline subtree intact.
function excerpt(full) {
  if (!full.querySelector('ins, del')) return null;
  const short = full.cloneNode(false);
  const sentence = document.createDocumentFragment();
  let omitted = false;
  let inGap = false;
  function finish() {
    if (sentence.querySelector('ins, del')) {
      short.append(sentence);
      inGap = false;
      return;
    }
    if (!inGap && (sentence.childElementCount || sentence.textContent.trim())) {
      const space = short.hasChildNodes() && /^\s/.test(sentence.textContent);
      short.append(space ? ' …' : '…');
      omitted = true;
      inGap = true;
    }
    sentence.replaceChildren();
  }

  const end = /[。？！；]|[.?!](?=\s)/g;
  for (const node of full.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) {
      let start = 0;
      for (const match of node.data.matchAll(end)) {
        sentence.append(node.data.slice(start, match.index + 1));
        finish();
        start = match.index + 1;
      }
      sentence.append(node.data.slice(start));
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      sentence.append(node.cloneNode(true));
      // Allow a boundary at a closing tag, as in <strong>Intro.</strong> Text.
      const space = /^\s/.test(node.nextSibling?.nodeValue || '');
      const text = sentenceText(node) + (space ? ' ' : '');
      for (const match of text.matchAll(end)) {
        if (!text.slice(match.index + 1).trim()) finish();
        else if (!node.matches('ins, del')) return null;
      }
    } else return null;
  }
  finish();
  return omitted ? short : null;
}

function appendDiff(card, lang, html) {
  const full = element('div', 'proposal-diff');
  full.lang = lang;
  full.innerHTML = html;
  for (const node of full.querySelectorAll('[id]')) node.removeAttribute('id');
  const short = excerpt(full);
  card.append(short || full);
  if (!short) return;

  let rendered = false;
  const expand = action('展开全文', 'expand-diff', () => {
    const opening = short.isConnected;
    if (opening && !rendered) {
      math(full, macros);
      rendered = true;
    }
    if (opening) short.replaceWith(full);
    else full.replaceWith(short);
    expand.textContent = opening ? '收起' : '展开全文';
    expand.setAttribute('aria-expanded', opening);
  });
  expand.setAttribute('aria-expanded', 'false');
  card.append(expand);
}

function makeCard(item, full) {
  const { p, location } = item;
  const card = element('section', 'review-card');
  const line = element('div', 'review-line');
  const title = '#' + p.id + ' · 第 ' + p.rev + ' 版';
  line.append(element('strong', '', title), element('span', 'chip'));
  card.append(line);
  if (full && location) {
    const section = location.sections.at(-1);
    const jump = action('', 'section-link', () => reveal(item));
    if (section) jump.innerHTML = [section.num, view === 'en' ? section.en : section.zh].filter(Boolean).join(' ');
    else jump.textContent = '查看原文';
    jump.setAttribute('aria-label', '定位改动 #' + p.id);
    line.append(jump);
    card.classList.add('jumpable');
    card.onclick = event => {
      if (!event.target.closest('a,button,fieldset,.guides') && getSelection().isCollapsed) reveal(item);
    };
  }
  card.append(element('div', 'explanation', p.reason));
  if (p.conflict && !p.applied) card.append(element('div', 'conflict', p.conflict));
  for (const old of p.history || []) {
    card.append(element('div', 'feedback', '第 ' + old.rev + ' 版意见：' + old.comment));
  }
  card.append(element('div', 'instruction current-feedback'), element('div', 'guides'), element('fieldset'));
  item.card = card;
  item.guideContent = null;
  actions(item, state(p));
  if (full) {
    for (const node of line.querySelectorAll('[id]')) node.removeAttribute('id');
    if (p.enDiff && (view !== 'zh' || !p.zhDiff)) appendDiff(card, 'en', p.enDiff);
    if (p.zhDiff && view !== 'en') appendDiff(card, 'zh', p.zhDiff);
    math(card, macros);
  }
  return card;
}

function sync() {
  const counts = Object.fromEntries(Object.keys(labels).map(key => [key, 0]));
  const pending = new Set();
  for (const item of items.values()) {
    const { p, marks, location, card } = item;
    const status = state(p);
    counts[status]++;
    if (status === 'pending') {
      for (const section of location?.sections || []) pending.add(section);
    }
    for (const mark of marks) {
      mark.dataset.state = status;
      mark.setAttribute('aria-label', '改动 #' + p.id + '，' + labels[status]);
    }
    if (card) actions(item, status);
  }
  for (const dot of document.querySelectorAll('.proposal-dot')) dot.remove();
  for (const section of pending) {
    const dot = element('i', 'dot proposal-dot');
    dot.title = '有待审改动';
    section.link.append(dot);
  }
  toggle.querySelector('span').textContent = counts.pending;
  document.querySelector('#totals').textContent = Object.entries(counts)
    .map(([key, n]) => (key === 'applied' ? '已写入' : labels[key]) + ' ' + n)
    .concat('指导 ' + guides.filter(g => !g.done).length).join(' · ');
  updateHandoff();
  position();
}

function showPanel(open) {
  closePopup();
  if (!open) {
    for (const item of items.values()) item.card = null;
    list.replaceChildren();
  }
  panel.hidden = !open;
  toggle.setAttribute('aria-expanded', open);
  if (!open || list.childElementCount) return;
  const applied = element('details');
  applied.append(element('summary', '', labels.applied));
  for (const item of items.values()) {
    (item.p.applied ? applied : list).append(makeCard(item, true));
  }
  if (applied.childElementCount > 1) list.append(applied);
}
toggle.onclick = () => showPanel(panel.hidden);
document.querySelector('#close-panel').onclick = () => showPanel(false);

function reveal(item) {
  showPanel(false);
  const targets = item.marks.length ? item.marks : [item.location.row];
  targets[0].scrollIntoView({ block: 'center' });
  for (const node of document.querySelectorAll('.review-flash')) node.classList.remove('review-flash');
  for (const node of targets) node.classList.add('review-flash');
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => targets.forEach(node => node.classList.remove('review-flash')), 1600);
}

// Prefer the space below or above the whole inline range, including wrapped lines.
function position() {
  if (!anchor) return;
  const rect = anchor.getBoundingClientRect();
  const gap = 9;
  const width = document.documentElement.clientWidth;
  if (rect.bottom < 0 || rect.top > innerHeight) return closePopup();
  const below = innerHeight - rect.bottom - 2 * gap;
  const above = rect.top - 2 * gap;
  const w = popup.offsetWidth;
  const h = popup.scrollHeight + 2;
  const right = width - rect.right - 2 * gap;
  const left = rect.left - 2 * gap;
  let x = (rect.left + rect.right - w) / 2;
  let y, height;
  if (Math.max(above, below) < h && Math.max(left, right) >= w) {
    x = right >= w ? rect.right + gap : rect.left - gap - w;
    height = innerHeight - 2 * gap;
    y = (rect.top + rect.bottom - h) / 2;
  } else {
    const down = below >= h || below >= above;
    height = down ? below : above;
    y = down ? rect.bottom + gap : rect.top - gap - Math.min(h, above);
  }
  popup.style.maxHeight = Math.max(0, height) + 'px';
  popup.style.left = Math.max(gap, Math.min(width - w - gap, x)) + 'px';
  popup.style.top = Math.max(gap, Math.min(innerHeight - popup.offsetHeight - gap, y)) + 'px';
}

function closePopup() {
  clearTimeout(hideTimer);
  if (!anchor) return;
  const item = items.get(anchor.dataset.prop);
  item.card = null;
  for (const mark of item.marks) {
    mark.classList.remove('linked');
    mark.setAttribute('aria-expanded', 'false');
  }
  anchor = null;
  popup.hidden = true;
  popup.replaceChildren();
}
function openPopup(mark) {
  clearTimeout(hideTimer);
  if (anchor === mark || !panel.hidden || !document.querySelector('#changes').hidden) return;
  closePopup();
  anchor = mark;
  const item = items.get(mark.dataset.prop);
  for (const node of item.marks) node.classList.add('linked');
  mark.setAttribute('aria-expanded', 'true');
  popup.replaceChildren(makeCard(item, false));
  popup.hidden = false;
  popup.scrollTop = 0;
  position();
}
function leave() {
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => {
    if (!popup.matches(':hover, :focus-within') && !anchor?.matches(':hover, :focus-visible')) closePopup();
  }, 260);
}
popup.onpointerenter = () => clearTimeout(hideTimer);
popup.onpointerleave = leave;
popup.onfocusout = leave;
addEventListener('scroll', position);
addEventListener('resize', position);

document.addEventListener('click', event => {
  // The action may have replaced the clicked button with a comment editor.
  const path = event.composedPath();
  const outside = !path.includes(panel) && !path.includes(toggle) && !event.target.closest('[data-lang]');
  if (!panel.hidden && (outside || event.target.closest('#proposals .xref'))) {
    showPanel(false);
  }
  if (!path.includes(popup) && !path.includes(anchor)) closePopup();
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (!panel.hidden) toggle.focus();
    if (anchor && popup.contains(document.activeElement)) anchor.focus({ preventScroll: true });
    showPanel(false);
    return;
  }
  if (event.target.matches('article .prop') && ['Enter', ' '].includes(event.key)) {
    event.preventDefault();
    openPopup(event.target);
  }
  if (!anchor) return;
  if (event.target === anchor && ['Enter', ' ', 'Tab'].includes(event.key) && !event.shiftKey) {
    event.preventDefault();
    popup.querySelector('textarea, button')?.focus();
  } else if (event.key === 'Tab' && event.shiftKey && event.target === popup.querySelector('textarea, button')) {
    event.preventDefault();
    anchor.focus({ preventScroll: true });
  }
});

export function renderReviews(data, language, locations) {
  const reopen = !panel.hidden;
  showPanel(false);
  items.clear();
  view = language;
  macros = data.macros;
  for (const p of [...(data.proposals || [])].sort((a, b) => a.id - b.id)) {
    const location = locations.get(p.blockId);
    items.set(String(p.id), { p, key: p.id + '/' + p.rev, location, marks: [], card: null });
  }
  toggle.hidden = !items.size;
  for (const mark of document.querySelectorAll('article .prop')) {
    const item = items.get(mark.dataset.prop);
    if (!item || item.p.applied || item.p.conflict) {
      for (const node of mark.querySelectorAll(item?.p.applied ? 'del' : 'ins')) node.remove();
      for (const node of mark.querySelectorAll('ins, del')) node.replaceWith(...node.childNodes);
      mark.replaceWith(...mark.childNodes);
      continue;
    }
    item.marks.push(mark);
    const badge = element('span', 'prop-badge');
    badge.dataset.number = mark.dataset.prop;
    badge.setAttribute('aria-hidden', 'true');
    mark.prepend(badge);
    mark.tabIndex = 0;
    mark.setAttribute('role', 'button');
    mark.setAttribute('aria-haspopup', 'dialog');
    mark.setAttribute('aria-expanded', 'false');
    mark.onpointerenter = event => {
      if (event.pointerType !== 'touch' && !popup.contains(document.activeElement)) openPopup(mark);
    };
    mark.onpointerleave = event => { if (event.pointerType !== 'touch') leave(); };
    mark.onfocus = () => openPopup(mark);
    mark.onblur = leave;
    mark.onclick = event => { if (!event.target.closest('a, button')) openPopup(mark); };
  }
  sync();
  if (reopen && items.size) showPanel(true);
}
