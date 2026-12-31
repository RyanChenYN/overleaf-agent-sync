import { element, math, notice } from './paper.js';

const marksToggle = document.querySelector('#marks-toggle');
const toggle = document.querySelector('#review-toggle');
const countBadge = toggle.querySelector('span');
const panel = document.querySelector('#proposals');
const list = document.querySelector('#proposal-list');
const handoffButton = document.querySelector('#handoff');
const more = document.querySelector('#more-handoff');
const copy = document.querySelector('#copy-handoff');
const statusLine = document.querySelector('#submit-status');
const popup = document.querySelector('#proposal-popover');
const labels = {
  pending: '待审', accept: '已接受', reject: '已拒绝',
  conflict: '冲突', applied: '已写入 Overleaf'
};
const symbols = { accept: '✓', reject: '✕' };
const items = new Map();
const drafts = new Map();
const saving = new Set();
let decisions = {}, guides = [], submission = { seq: 0, handled: 0 };
let submittedWork, readVersion = 0, reading = false, refreshNeeded = false;
let view, macros, anchor, hideTimer, flashTimer;
let marksVisible = true;
try { marksVisible = localStorage.getItem('reader.marks') !== 'false'; } catch {}

function updateMarks() {
  marksToggle.setAttribute('aria-pressed', marksVisible);
  marksToggle.title = marksVisible ? '隐藏改动标记' : '显示改动标记';
  document.querySelector('article').classList.toggle('marks-hidden', !marksVisible);
  for (const { marks, p, status, waiting } of items.values()) {
    for (const mark of marks) {
      mark.dataset.state = status;
      if (!marksVisible) {
        for (const attr of ['tabindex', 'role', 'aria-haspopup', 'aria-expanded', 'aria-label']) {
          mark.removeAttribute(attr);
        }
        continue;
      }
      const badge = mark.querySelector('.prop-badge');
      badge.dataset.number = p.id + (waiting ? ' …' : symbols[status] || '');
      if (waiting) badge.title = '等待助手处理指导';
      else badge.removeAttribute('title');
      mark.tabIndex = 0;
      mark.setAttribute('role', 'button');
      mark.setAttribute('aria-haspopup', 'dialog');
      mark.setAttribute('aria-expanded', mark === anchor);
      mark.setAttribute('aria-label', '改动 #' + p.id + '，' + (badge.title || labels[status]));
    }
  }
}

function showMarks(visible) {
  if (marksVisible === visible) return;
  if (!visible) closePopup();
  marksVisible = visible;
  updateMarks();
  try { localStorage.setItem('reader.marks', visible); } catch {}
}
marksToggle.onclick = () => showMarks(!marksVisible);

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

function showMenu(open) {
  copy.hidden = !open;
  more.setAttribute('aria-expanded', open);
}
more.onclick = () => showMenu(copy.hidden);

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
  const time = new Date(processing ? at : handledAt || at);
  const stamp = Number.isNaN(time.getTime()) ? '' : '（' + time.toTimeString().slice(0, 5) + '）';
  statusLine.textContent = !seq ? '' : processing ? '已提交' + stamp + '，助手处理中…' : '助手已处理' + stamp;
  const field = list.querySelector('.manual-copy');
  if (field && field.value !== handoff(work)) field.remove();
}

copy.onclick = async () => {
  showMenu(false);
  more.focus();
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
  const entries = guides.filter(g => Number(g.id) === Number(item.p.id));
  const content = JSON.stringify(entries);
  if (item.guideContent !== content) {
    item.guideContent = content;
    box.replaceChildren();
    for (const g of entries) {
      const row = element('div', 'instruction');
      const message = element('div', '', '指导：' + g.text);
      message.title = g.text;
      row.append(message);
      if (g.done) {
        const reply = element('div', 'reply', '助手：' + (g.reply || '已处理'));
        reply.title = reply.textContent;
        row.append(reply);
      } else {
        if (!item.card.classList.contains('panel-card')) row.append(element('span', 'waiting', '等待助手处理'));
        row.append(action('撤回', 'withdraw', () => save('guide', { gid: g.gid, remove: true }, item)));
      }
      box.append(row);
    }
  }
  for (const button of box.querySelectorAll('button')) button.disabled = saving.has(item.p.id);
}

function actions(item) {
  const { p, key, card, status, waiting } = item;
  if (symbols[status]) {
    card.querySelector('.decision-undo').disabled = saving.has(p.id);
    return;
  }
  const controls = card.querySelector('fieldset');
  controls.disabled = saving.has(p.id);
  const feedback = card.querySelector('.current-feedback');
  const comment = currentTask(p)?.text;
  feedback.hidden = !comment;
  feedback.textContent = comment ? '意见：' + comment : '';
  showGuides(item);

  const draft = drafts.get(key);
  // While an instruction for this version waits for the agent, accepting or rejecting
  // the version it is about to replace makes no sense, so only 指导 stays.
  // Keep the editor and its selection across refreshes of the same card.
  const mode = draft ? 'guide' : 'actions-' + status + (waiting ? '-waiting' : '');
  if (controls.dataset.mode === mode) return;
  controls.dataset.mode = mode;
  controls.replaceChildren();

  function edit(open) {
    if (open) drafts.set(key, { text: '' });
    else drafts.delete(key);
    actions(item);
    position();
    controls.querySelector(open ? 'textarea' : '.guide')?.focus();
  }
  if (!draft) {
    if (status === 'pending' && !waiting) {
      controls.append(
        action('接受', 'primary', () => decide(item, 'accept')),
        action('拒绝', '', () => decide(item, 'reject'))
      );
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

// Ignore formatting boundaries, but never pair edits across unchanged content.
function isReplacement(before, after) {
  if (!before.matches('del') || !after?.matches('ins')) return false;
  const gap = document.createRange();
  gap.setStartAfter(before);
  gap.setEndBefore(after);
  return !gap.toString().trim() && !gap.cloneContents().querySelector('[data-tex], br');
}

// In “与…一致” → “复现…”, show the two predicates together. Leave the
// preposition in the full inline diff, and never consume a separate replacement.
function isSplitPredicate(before, after, tail, following) {
  const object = after.nextSibling;
  return tail?.matches('del') && /^[与跟同]$/.test(before.textContent) && object?.nodeType === Node.TEXT_NODE &&
    /^\p{Script=Han}+$/u.test(object.data) && object.nextSibling === tail &&
    /^(一致|相符|相同|匹配|对应)$/.test(tail.textContent) &&
    !isReplacement(tail, following);
}

function changeSummary(html, lang) {
  if (!html) return null;
  const source = element('template');
  source.innerHTML = html;
  const edits = [...source.content.querySelectorAll('del, ins')].filter(node =>
    node.textContent.trim() || node.querySelector('[data-tex]'));
  if (!edits.length) return null;

  const summary = element('div', 'change-summary');
  summary.lang = lang;
  for (const edit of edits) {
    if (edit.firstChild?.nodeType === Node.TEXT_NODE) edit.firstChild.data = edit.firstChild.data.trimStart();
    if (edit.lastChild?.nodeType === Node.TEXT_NODE) edit.lastChild.data = edit.lastChild.data.trimEnd();
  }
  for (let i = 0; i < edits.length; i++) {
    let before = edits[i];
    const after = edits[i + 1];
    if (summary.childElementCount) summary.append(lang === 'zh' ? '，' : ', ');
    if (!isReplacement(before, after)) {
      summary.append(before);
      continue;
    }
    i++;
    if (lang === 'zh' && isSplitPredicate(before, after, edits[i + 1], edits[i + 2])) {
      before = edits[++i];
    }
    summary.append(before, ' → ', after);
  }
  for (const node of summary.querySelectorAll('[id]')) node.removeAttribute('id');
  math(summary, macros);
  return summary;
}

function makeCard(item, inPanel) {
  const { p, location, status } = item;
  const symbol = symbols[status];
  const card = element('section', 'review-card');
  card.dataset.state = status;
  card.classList.toggle('panel-card', inPanel);
  item.card = card;
  const line = element('div', 'review-line');
  line.append(element('span', 'proposal-id', '#' + p.id));
  card.append(line);

  if (symbol) {
    card.classList.add('decided');
    line.append(element('span', 'decision-status', symbol + ' ' + labels[status]));
  }
  const section = location?.sections.at(-1);
  if (inPanel ? location : section && !symbol) {
    const title = inPanel ? action('', 'section-link', () => reveal(item)) : element('span', 'section-name');
    if (section) title.innerHTML = view === 'en' ? section.en : section.zh;
    else title.textContent = '查看原文';
    if (inPanel) title.title = '定位改动 #' + p.id;
    for (const node of title.querySelectorAll('[id]')) node.removeAttribute('id');
    math(title, macros);
    line.append(title);
  }
  if (symbol) {
    const undo = action('撤回', 'decision-undo withdraw', () => decide(item, 'clear'));
    undo.title = '撤回这条决定，回到待审';
    line.append(undo);
    actions(item);
    return card;
  }

  if (p.rev > 1) line.append(element('span', 'revision', '第 ' + p.rev + ' 版'));
  if (inPanel && location) {
    card.classList.add('jumpable');
    card.onclick = event => {
      if (event.target.closest('a,button,textarea,.guides') || !getSelection().isCollapsed) return;
      reveal(item);
    };
  }
  const reason = element('div', 'explanation', p.reason);
  reason.title = p.reason || '';
  card.append(reason);
  const summary = (view !== 'en' && changeSummary(p.zhDiff, 'zh')) || changeSummary(p.enDiff, 'en');
  if (summary) card.append(summary);
  if (p.conflict && !p.applied) card.append(element('div', 'conflict', p.conflict));
  for (const old of p.history || []) {
    card.append(element('div', 'feedback', '第 ' + old.rev + ' 版意见：' + old.comment));
  }
  card.append(element('div', 'instruction current-feedback'), element('div', 'guides'), element('fieldset'));
  item.guideContent = null;
  actions(item);
  return card;
}

function orderPanel() {
  // Keep the cards themselves (including open editors) across live updates.
  const cards = Array.from(items.values(), item => item.card).filter(card => card.parentNode === list);
  const decided = card => Number(!!symbols[card.dataset.state]);
  cards.sort((a, b) => decided(a) - decided(b));
  let next = list.querySelector(':scope > details');
  for (const card of cards.reverse()) {
    if (card.nextElementSibling !== next) {
      if (list.moveBefore) list.moveBefore(card, next);
      else list.insertBefore(card, next);
    }
    next = card;
  }
}

function sync() {
  let count = 0;
  const pending = new Set();
  for (const item of items.values()) {
    const { p, location, card } = item;
    const waiting = !p.applied && !p.conflict && guides.some(g =>
      !g.done && Number(g.id) === Number(p.id) && Number(g.rev) === Number(p.rev));
    const status = waiting ? 'pending' : state(p);
    item.status = status;
    item.waiting = waiting;
    if (status === 'pending') {
      count++;
      for (const section of location?.sections || []) pending.add(section);
    }
    if (!card) continue;
    if (card.dataset.state === status) actions(item);
    else card.replaceWith(makeCard(item, card.classList.contains('panel-card')));
  }
  updateMarks();
  if (!panel.hidden) orderPanel();
  for (const dot of document.querySelectorAll('.proposal-dot')) dot.remove();
  for (const section of pending) {
    const dot = element('i', 'dot proposal-dot');
    dot.title = '有待审改动';
    section.link.append(dot);
  }
  countBadge.textContent = count;
  countBadge.hidden = !count;
  document.querySelector('#pending-count').textContent = count;
  const waiting = guides.filter(g => !g.done).length;
  document.querySelector('#waiting-guides').textContent = waiting ? '指导 ' + waiting + ' 条等待助手' : '';
  updateHandoff();
  position();
}

function showPanel(open) {
  closePopup();
  if (!open) {
    showMenu(false);
    for (const item of items.values()) item.card = null;
    list.replaceChildren();
  }
  panel.hidden = !open;
  toggle.setAttribute('aria-expanded', open);
  if (!open || list.childElementCount) return;
  const applied = element('details');
  for (const item of items.values()) {
    (item.p.applied ? applied : list).append(makeCard(item, true));
  }
  if (applied.childElementCount) {
    applied.prepend(element('summary', '', labels.applied + ' ' + applied.childElementCount));
    list.append(applied);
  }
  orderPanel();
}
toggle.onclick = () => {
  if (panel.hidden) showMarks(true);
  showPanel(panel.hidden);
};
document.querySelector('#close-panel').onclick = () => showPanel(false);

function reveal(item) {
  showMarks(true);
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
  if (!marksVisible || anchor === mark || !panel.hidden) return;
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
  if (!path.includes(more) && !path.includes(copy)) showMenu(false);
  const outside = !path.includes(panel) && !path.includes(toggle) && !path.includes(marksToggle) && !event.target.closest('[data-lang]');
  if (!panel.hidden && (outside || event.target.closest('#proposals .xref'))) {
    showPanel(false);
  }
  if (!path.includes(popup) && !path.includes(anchor)) closePopup();
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (!copy.hidden) {
      showMenu(false);
      more.focus();
      return;
    }
    if (!panel.hidden) toggle.focus();
    if (anchor && popup.contains(document.activeElement)) anchor.focus({ preventScroll: true });
    showPanel(false);
    return;
  }
  if (marksVisible && event.target.matches('article .prop') && ['Enter', ' '].includes(event.key)) {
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
  marksToggle.hidden = toggle.hidden = !items.size;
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
    badge.setAttribute('aria-hidden', 'true');
    mark.prepend(badge);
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
