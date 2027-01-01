import { element, math, notice } from './paper.js';
import { selectedPassage, findQuote, markPassage, clearPassages, guideNumber, editChanges } from './passages.js';

const marksToggle = document.querySelector('#marks-toggle');
const toggle = document.querySelector('#review-toggle');
const countBadge = toggle.querySelector('span');
const panel = document.querySelector('#proposals');
const list = document.querySelector('#proposal-list');
const openPassages = element('section', 'passage-list');
const handledPassages = element('details', 'passage-list');
const handoffButton = document.querySelector('#handoff');
const more = document.querySelector('#more-handoff');
const copy = document.querySelector('#copy-handoff');
const statusLine = document.querySelector('#submit-status');
const popup = document.querySelector('#proposal-popover');
const selectionActions = document.querySelector('#selection-actions');
const guideButton = document.querySelector('#selection-guide');
const editor = document.querySelector('#guide-editor');
const passageInput = editor.querySelector('textarea');
const editNote = editor.querySelector('#edit-note');
const passageSend = editor.querySelector('.primary');
const passages = new Map();
let selection, locations, passageVersion, panelGuides;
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
  const key = item?.p.id ?? endpoint;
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
      if (item && !body.remove) drafts.delete(item.key);
    }
    return true;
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

function guideLabel(gid) {
  if (gid == null) return '指导';
  const guide = guides.find(g => String(g.gid) === String(gid));
  return (guide?.edit ? '改写 ' : '指导 ') + guideNumber(gid);
}

// Older assistant notes can refer to a guide as “指导 g4”.
function assistantNote(text) {
  return (text || '').replace(/指导\s*g(\d+)\b/g, (_, gid) => guideLabel(gid));
}

function handoff(work) {
  const groups = { accept: [], reject: [] };
  const instructions = [];
  for (const task of work) {
    if (task.decision) groups[task.decision].push('#' + task.id);
    else if (task.block != null) {
      const change = task.edit ? ' → 「' + task.edit + '」' : '';
      const note = task.text ? '：' + task.text : '';
      instructions.push(guideLabel(task.gid) + '（' + task.block + '）「' + task.quote + '」' + change + note);
    } else instructions.push('#' + task.id + ' ' + guideLabel(task.gid) + '：' + task.text);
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
  const entries = guides.filter(g => g.id != null && Number(g.id) === Number(item.p.id));
  const content = JSON.stringify(entries);
  if (item.guideContent !== content) {
    item.guideContent = content;
    box.replaceChildren();
    for (const g of entries) {
      const row = element('div', 'instruction');
      const message = element('div', '', guideLabel(g.gid) + '：' + g.text);
      message.title = g.text;
      row.append(message);
      if (g.done) {
        const reply = element('div', 'reply', '助手：' + assistantNote(g.reply || '已处理'));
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

function sectionTitle(location, jump) {
  const section = location?.sections.at(-1);
  const title = jump ? action('', 'section-link', jump) : element('span', 'section-name');
  if (section) title.innerHTML = view === 'en' ? section.en : section.zh;
  else title.textContent = '查看原文';
  for (const node of title.querySelectorAll('[id]')) node.removeAttribute('id');
  math(title, macros);
  return title;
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
  if (p.guide != null) {
    card.append(action('回应' + guideLabel(p.guide), 'guide-link', () => revealPassage(p.guide)));
  }

  if (symbol) {
    card.classList.add('decided');
    line.append(element('span', 'decision-status', symbol + ' ' + labels[status]));
  }
  if (inPanel ? location : location?.sections.length && !symbol) {
    const title = sectionTitle(location, inPanel ? () => reveal(item) : null);
    if (inPanel) title.title = '定位改动 #' + p.id;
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
  const reason = element('div', 'explanation', assistantNote(p.reason));
  reason.title = reason.textContent;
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

function syncPanelPassages() {
  const entries = guides.filter(g => g.block != null);
  const version = JSON.stringify(entries);
  if (panelGuides !== version) {
    panelGuides = version;
    openPassages.replaceChildren();
    handledPassages.replaceChildren();
    for (const g of entries) {
      (g.done ? handledPassages : openPassages).append(passageCard(g, true));
    }
    if (openPassages.childElementCount) {
      openPassages.prepend(element('h3', '', '选文指导'));
      if (!openPassages.isConnected) list.prepend(openPassages);
    } else openPassages.remove();
    if (handledPassages.childElementCount) {
      handledPassages.prepend(element('summary', '', '已处理的选文指导 ' + handledPassages.childElementCount));
      if (!handledPassages.isConnected) list.append(handledPassages);
    } else handledPassages.remove();
  }
  for (const button of openPassages.querySelectorAll('.withdraw')) button.disabled = saving.has('guide');
}

function orderPanel() {
  syncPanelPassages();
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
      !g.done && g.id != null && Number(g.id) === Number(p.id) && Number(g.rev) === Number(p.rev));
    const status = waiting ? 'pending' : state(p);
    item.status = status;
    item.waiting = waiting;
    if (status === 'pending') {
      count++;
      for (const section of location?.sections || []) pending.add(section);
    }
    if (!card) continue;
    if (card.dataset.state === status) {
      // The guide snapshot can arrive after the proposal card is already open.
      if (p.guide != null) card.querySelector('.guide-link').textContent = '回应' + guideLabel(p.guide);
      actions(item);
    } else card.replaceWith(makeCard(item, card.classList.contains('panel-card')));
  }
  updateMarks();
  syncPassages();
  marksToggle.hidden = toggle.hidden = !items.size && !guides.length;
  if (toggle.hidden && !panel.hidden) showPanel(false);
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
    panelGuides = undefined;
    handledPassages.open = false;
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

function revealPassage(gid) {
  const guide = guides.find(g => g.block != null && String(g.gid) === String(gid));
  if (!guide) return notice('未找到这条选文指导');
  // Switching language rebuilds the columns and their marks synchronously.
  if (locations.has(guide.block) && view !== 'both' && view !== guide.lang && !passages.has(String(gid))) {
    showPanel(false);
    document.querySelector(guide.lang === 'zh' ? '#views [data-lang=zh]' : '#views [data-lang=en]').click();
  }
  const passage = passages.get(String(gid));
  if (passage) reveal(passage);
  else if (locations.has(guide.block)) reveal({ location: locations.get(guide.block), marks: [] });
  else notice('未找到这条指导对应的' + (guide.lang === 'zh' ? '中文' : '英文') + '段落');
}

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

const pointers = new Set();
let selectionTimer;

function dismissSelection() {
  clearTimeout(selectionTimer);
  selectionTimer = null;
  selectionActions.hidden = editor.hidden = true;
  selection = null;
}

function positionSelection() {
  if (!selection) return;
  const edge = document.querySelector('#toolbar').offsetHeight;
  const rects = Array.from(selection.range.getClientRects()).filter(r => r.width && r.bottom > edge && r.top < innerHeight);
  const floating = editor.hidden ? selectionActions : editor;
  if (!rects.length) {
    selectionActions.hidden = true;
    return;
  }
  floating.hidden = false;
  const first = rects[0], last = rects.at(-1);
  const gap = 8;
  const width = document.documentElement.clientWidth;
  const height = floating.offsetHeight;
  const above = first.top - edge, below = innerHeight - last.bottom;
  const down = below >= height + gap || below >= above;
  const x = (down ? last.right : first.left) - (editor.hidden ? guideButton : editor).offsetWidth / 2;
  const y = down ? last.bottom + gap : first.top - height - gap;
  floating.style.left = Math.max(gap, Math.min(width - floating.offsetWidth - gap, x)) + 'px';
  floating.style.top = Math.max(edge, Math.min(innerHeight - height - gap, y)) + 'px';
}
addEventListener('scroll', positionSelection);
addEventListener('resize', positionSelection);

function showSelection() {
  selectionTimer = null;
  if (!editor.hidden || pointers.size) return;
  selection = selectedPassage();
  selectionActions.hidden = !selection;
  if (selection) {
    selection.source = getSelection().getRangeAt(0);
    closePopup();
    positionSelection();
  }
}
document.addEventListener('pointerdown', event => {
  if (selectionActions.contains(event.target) || editor.contains(event.target)) return;
  pointers.add(event.pointerId);
  dismissSelection();
});
function endPointer(event) {
  if (pointers.delete(event.pointerId)) showSelection();
}
document.addEventListener('pointerup', endPointer);
document.addEventListener('pointercancel', endPointer);
document.addEventListener('selectionchange', () => {
  if (!editor.hidden || pointers.size) return;
  const current = getSelection();
  if (!current.isCollapsed && current.getRangeAt(0) === selection?.source) return;
  dismissSelection();
  if (!current.isCollapsed) selectionTimer = setTimeout(showSelection, 250);
});
selectionActions.onmousedown = event => event.preventDefault();
guideButton.onclick = () => openEditor(false);
document.querySelector('#selection-edit').onclick = () => openEditor(true);

function openEditor(editing) {
  if (!selection) return;
  showPanel(false);
  selectionActions.hidden = true;
  editor.hidden = false;
  const { quote, lang } = selection.body;
  selection.editing = editing;
  editor.setAttribute('aria-label', editing ? '改写' : '选文指导');
  editor.querySelector('strong').hidden = editNote.hidden = !editing;
  editor.querySelector('#edit-hint').hidden = !editing || lang !== 'zh';
  const original = editor.querySelector('.guide-quote');
  original.hidden = editing;
  original.textContent = quote;
  editNote.value = '';
  passageInput.setAttribute('aria-label', editing ? '改写' : '指导');
  passageInput.placeholder = editing ? '输入修改后的文字' : '告诉助手这里要怎么改';
  passageInput.value = editing ? quote : '';
  passageSend.disabled = true;
  positionSelection();
  passageInput.focus({ preventScroll: true });
  passageInput.setSelectionRange(passageInput.value.length, passageInput.value.length);
}

function passageValue() {
  const value = passageInput.value.trim();
  if (!selection?.editing) return value;
  const edit = value.replace(/\s+/g, ' ');
  return edit === selection.body.quote ? '' : edit;
}
passageInput.oninput = () => passageSend.disabled = !passageValue();
editor.onkeydown = event => {
  if (event.ctrlKey && event.key === 'Enter' && !event.isComposing) {
    event.preventDefault();
    if (!passageSend.disabled) editor.requestSubmit();
  }
};
editor.querySelector('[type=button]').onclick = dismissSelection;
editor.onsubmit = async event => {
  event.preventDefault();
  const value = passageValue();
  if (!selection || !value || saving.has('guide')) return;
  const current = selection;
  const fields = current.editing ? { edit: value, text: editNote.value.trim() } : { text: value };
  const saved = await save('guide', { ...current.body, ...fields });
  if (selection !== current) return;
  if (saved) {
    dismissSelection();
    showMarks(true);
  } else passageInput.focus();
};

function editSummary(g) {
  const summary = element('div', 'change-summary edit-summary');
  summary.lang = g.lang;
  let cursor = 0;
  for (const { start, before, after } of editChanges(g)) {
    if (start > cursor) summary.append(g.quote.slice(cursor, start));
    if (before) summary.append(element('del', '', before));
    if (after) summary.append(element('ins', '', after));
    cursor = start + before.length;
  }
  summary.append(g.quote.slice(cursor));

  const toggle = action('展开全文', 'edit-toggle', () => {
    const expanded = summary.classList.toggle('expanded');
    toggle.textContent = expanded ? '收起' : '展开全文';
    toggle.setAttribute('aria-expanded', expanded);
    position();
  });
  toggle.hidden = true;
  toggle.setAttribute('aria-expanded', 'false');
  // Handled cards may first become measurable when their group is opened.
  new ResizeObserver(() => {
    toggle.hidden = !summary.classList.contains('expanded') && summary.scrollHeight <= summary.clientHeight;
  }).observe(summary);
  const container = element('div');
  container.append(summary, toggle);
  return container;
}

function quoteMissing(g) {
  const passage = passages.get(String(g.gid));
  if (passage) return !passage.marks.length;
  // In single-language view, check the other language without changing the view.
  const column = locations.get(g.block)?.column(g.lang);
  if (!column || column.lang !== g.lang) return true;
  for (const mark of column.querySelectorAll('.prop')) {
    const item = activeProposal(mark);
    if (item) mark.dataset.state = item.status;
  }
  return !findQuote(column, g.quote);
}

function passageCard(g, inPanel = false) {
  const card = element('section', 'review-card');
  const line = element('div', 'review-line');
  card.append(line);
  if (inPanel) {
    card.classList.add('panel-card', 'jumpable');
    const title = sectionTitle(locations.get(g.block), () => revealPassage(g.gid));
    title.title = '定位' + guideLabel(g.gid);
    title.setAttribute('aria-label', title.title + '，' + title.textContent);
    line.append(element('span', 'proposal-id', guideNumber(g.gid)), title);
    if (!g.done && quoteMissing(g)) line.append(element('span', 'quote-missing', '原文已变化'));
    card.onclick = event => {
      if (!event.target.closest('button') && getSelection().isCollapsed) revealPassage(g.gid);
    };
  } else {
    line.append(element('span', 'proposal-id', guideLabel(g.gid)),
      element('span', 'waiting', g.done ? '助手已处理' : '等待助手'));
  }
  if (g.edit) card.append(editSummary(g));
  else if (inPanel) {
    const quote = element('div', 'guide-quote', g.quote);
    quote.lang = g.lang;
    quote.title = g.quote;
    card.append(quote);
  }
  if (g.text) card.append(element('div', 'guide-message', g.text));
  if (!g.done) {
    (inPanel ? card : line).append(action('撤回', 'withdraw', () => save('guide', { gid: g.gid, remove: true })));
  }
  if (g.done && g.reply) card.append(element('div', 'guide-message reply', '助手：' + assistantNote(g.reply)));
  return card;
}

function syncPassages() {
  editor.querySelector('fieldset').disabled = saving.has('guide');
  const entries = guides.filter(g => g.block != null);
  // Reindex only when the passages or visible edits change. Unrelated live
  // updates must not split selected text nodes or close an open hover card.
  const version = JSON.stringify([entries.map(g => [g.gid, g.block, g.lang, g.quote, g.edit]),
    entries.length && Array.from(items.values(), item => item.status)]);
  if (passageVersion !== version) {
    if (anchor?.dataset.gid) closePopup();
    passageVersion = version;
    panelGuides = undefined;
    clearPassages();
    passages.clear();
    for (const g of entries) {
      const location = locations?.get(g.block);
      const column = location && [...location.row.querySelectorAll('.column')].find(c => c.lang === g.lang);
      if (!column) continue;
      const marks = markPassage(column, g);
      marks.forEach(bindMark);
      passages.set(String(g.gid), { location, marks });
    }
  }
  for (const g of entries) {
    const item = passages.get(String(g.gid));
    if (!item?.marks.length) continue;
    if (JSON.stringify(item.guide) !== JSON.stringify(g)) {
      item.guide = g;
      for (const mark of item.marks) mark.classList.toggle('handled', !!g.done);
      const badge = item.marks[0];
      badge.tabIndex = 0;
      badge.setAttribute('role', 'button');
      badge.setAttribute('aria-haspopup', 'dialog');
      badge.setAttribute('aria-expanded', item.marks.includes(anchor));
      badge.setAttribute('aria-label', guideLabel(g.gid) + '，' + (g.done ? '助手已处理' : '等待助手'));
      if (anchor?.dataset.gid === String(g.gid)) popup.replaceChildren(passageCard(g));
    }
  }
  if (anchor?.dataset.gid) {
    const withdraw = popup.querySelector('.withdraw');
    if (withdraw) withdraw.disabled = saving.has('guide');
  }
}

function bindMark(mark) {
  mark.onpointerenter = event => {
    if (event.pointerType !== 'touch' && !event.buttons && !popup.contains(document.activeElement)) openPopup(mark);
  };
  mark.onpointerleave = event => { if (event.pointerType !== 'touch') leave(); };
  mark.onfocus = () => openPopup(mark);
  mark.onblur = leave;
  mark.onclick = event => {
    if (!event.target.closest('a, button') && event.target.closest('.prop, [data-gid]') === mark) openPopup(mark);
  };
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
  // A passage can fill the viewport. Let its card overlap the highlight
  // when there is no usable space around it.
  if (anchor.dataset.gid && height < Math.min(h, 150)) {
    height = innerHeight - 2 * gap;
  }
  popup.style.maxHeight = Math.max(0, height) + 'px';
  popup.style.left = Math.max(gap, Math.min(width - w - gap, x)) + 'px';
  popup.style.top = Math.max(gap, Math.min(innerHeight - popup.offsetHeight - gap, y)) + 'px';
}

function closePopup() {
  clearTimeout(hideTimer);
  if (!anchor) return;
  const item = markItem(anchor);
  if (item.p) item.card = null;
  for (const mark of item.marks) {
    mark.classList.remove('linked');
    mark.setAttribute('aria-expanded', 'false');
  }
  anchor = null;
  popup.hidden = true;
  popup.replaceChildren();
}
function markItem(mark) {
  return mark.dataset.gid ? passages.get(mark.dataset.gid) : items.get(mark.dataset.prop);
}
function openPopup(mark) {
  clearTimeout(hideTimer);
  if (!marksVisible || anchor === mark || !panel.hidden || !editor.hidden || !selectionActions.hidden) return;
  closePopup();
  anchor = mark;
  const item = markItem(mark);
  for (const node of item.marks) node.classList.add('linked');
  (item.guide ? item.marks[0] : mark).setAttribute('aria-expanded', 'true');
  popup.setAttribute('aria-label', item.guide?.edit ? '改写' : item.guide ? '选文指导' : '审阅改动');
  popup.replaceChildren(item.guide ? passageCard(item.guide) : makeCard(item, false));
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
    if (selection || selectionTimer) {
      dismissSelection();
      return;
    }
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
  if (marksVisible && event.target.matches('article .prop, article .guide-badge') && ['Enter', ' '].includes(event.key)) {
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

function activeProposal(mark) {
  const item = items.get(mark.dataset.prop);
  if (item && !item.p.applied && !item.p.conflict) return item;
  for (const node of mark.querySelectorAll(item?.p.applied ? 'del' : 'ins')) node.remove();
  for (const node of mark.querySelectorAll('ins, del')) node.replaceWith(...node.childNodes);
  mark.replaceWith(...mark.childNodes);
}

export function renderReviews(data, language, blockLocations) {
  const reopen = !panel.hidden;
  dismissSelection();
  showPanel(false);
  items.clear();
  locations = blockLocations;
  passageVersion = undefined;
  view = language;
  macros = data.macros;
  for (const p of [...(data.proposals || [])].sort((a, b) => a.id - b.id)) {
    const location = locations.get(p.blockId);
    items.set(String(p.id), { p, key: p.id + '/' + p.rev, location, marks: [], card: null });
  }
  for (const mark of document.querySelectorAll('article .prop')) {
    const item = activeProposal(mark);
    if (!item) continue;
    item.marks.push(mark);
    const badge = element('span', 'prop-badge');
    badge.setAttribute('aria-hidden', 'true');
    mark.prepend(badge);
    bindMark(mark);
  }
  sync();
  if (reopen && !toggle.hidden) showPanel(true);
}
