import { renderPaper, element, math, notice } from './paper.js';
import { renderReviews, refreshDecisions } from './review.js';

const $ = selector => document.querySelector(selector);
const root = document.documentElement;
const diff = $('#diff');
const toc = $('#toc');
const changes = $('#changes');
const preview = $('#preview');
const fold = $('#fold');
const mobile = matchMedia('(max-width: 1000px)');
let data, sections = [], active, view = 'both';
try {
  const saved = localStorage.getItem('reader.language');
  if (['en', 'zh', 'both'].includes(saved)) view = saved;
} catch { /* Local storage may be disabled. */ }

function menu(open) {
  root.classList.toggle('drawer', open);
  $('#menu').setAttribute('aria-expanded', open);
  $('#shade').hidden = !open;
  if (open) toc.querySelector('[aria-current]')?.focus();
}
$('#menu').onclick = () => menu(!root.classList.contains('drawer'));
$('#close-menu').onclick = $('#shade').onclick = () => menu(false);
mobile.onchange = () => menu(false);

function list(open) {
  changes.hidden = !open;
  $('#count').setAttribute('aria-expanded', open);
}
$('#count').onclick = () => list(changes.hidden);

function setBranch(branch, expanded) {
  branch.hidden = !expanded;
  branch.previousElementSibling.querySelector('button').setAttribute('aria-expanded', expanded);
}
function foldState() {
  const expanded = !!toc.querySelector('.branch') && !toc.querySelector('.branch[hidden]');
  fold.title = expanded ? '折叠全部' : '展开全部';
  fold.setAttribute('aria-label', fold.title);
  fold.setAttribute('aria-expanded', expanded);
}
fold.onclick = () => {
  const expand = fold.getAttribute('aria-expanded') !== 'true';
  for (const branch of toc.querySelectorAll('.branch')) setBranch(branch, expand);
  foldState();
};

function outline(edits) {
  const expanded = new Set(Array.from(toc.querySelectorAll('[aria-expanded=true]'), btn => btn.previousSibling.hash));
  toc.replaceChildren();
  const levels = [toc];
  for (const s of sections) {
    if (!levels[s.level - 1]) {
      const parent = levels[s.level - 2];
      const row = parent.lastElementChild;
      const btn = element('button', 'branch-toggle');
      btn.setAttribute('aria-label', '展开或折叠 ' + row.textContent);
      row.append(btn);
      const branch = element('div', 'branch');
      parent.append(branch);
      levels.push(branch);
      btn.onclick = () => {
        setBranch(branch, branch.hidden);
        foldState();
      };
      setBranch(branch, expanded.has(row.firstChild.hash));
    }
    levels.length = s.level;
    const row = element('div', 'toc-row');
    const link = element('a');
    link.href = '#' + s.id;
    if (s.num) link.append(element('span', 'toc-num', s.num));
    const label = element('span', 'toc-label');
    if (view !== 'en') label.innerHTML = s.zh;
    if (view !== 'zh' && (view === 'en' || s.en !== s.zh)) {
      const en = element('span');
      en.lang = 'en';
      en.innerHTML = s.en;
      label.append(en);
    }
    link.append(label);
    if (s.changed && diff.checked) link.append(element('i', 'dot'));
    row.append(link);
    levels.at(-1).append(row);
    s.link = link;
  }
  math(toc, data.macros);
  foldState();
  $('#review').hidden = !edits.length;
  $('#version').textContent = data.prevLabel ? '（相对 ' + data.prevLabel + '）' : '';
  $('#count span').textContent = edits.length;
  $('#count').setAttribute('aria-label', '改动列表，共 ' + edits.length + ' 处');
  changes.replaceChildren(element('strong', '', '改动列表'));
  for (const { block, id, section } of edits) {
    const link = element('a');
    link.href = '#' + id;
    link.append(element('span', 'tag', block.change.type === 'added' ? '新增' : '修改'));
    const where = element('b');
    if (section) where.innerHTML = [section.num, section[view === 'en' ? 'en' : 'zh']].filter(Boolean).join(' ');
    link.append(where, element('span', 'reason', block.note));
    changes.append(link);
  }
  math(changes, data.macros);
}

function updatePosition() {
  const progress = scrollY / Math.max(1, root.scrollHeight - innerHeight);
  $('#progress').style.transform = 'scaleX(' + progress + ')';
  const limit = $('#toolbar').offsetHeight + 64;
  const current = sections.findLast(s => s.row.getBoundingClientRect().top <= limit) || sections[0];
  if (!current || current === active) return;
  active?.link.removeAttribute('aria-current');
  active = current;
  active.link.setAttribute('aria-current', 'location');
  let branch = active.link.closest('.branch');
  while (branch) {
    setBranch(branch, true);
    branch = branch.parentElement.closest('.branch');
  }
  foldState();
  const rect = active.link.getBoundingClientRect();
  const panel = toc.getBoundingClientRect();
  if (rect.bottom > panel.bottom || rect.top < panel.top) toc.scrollTop += rect.top - panel.top - panel.height / 3;
}

let frame;
function track() {
  if (!frame) frame = requestAnimationFrame(() => { frame = null; updatePosition(); });
}
addEventListener('scroll', track);
addEventListener('resize', track);
new ResizeObserver(track).observe($('main'));

function place() {
  const edge = $('#toolbar').offsetHeight;
  if (!$('article').children.length || $('article').getBoundingClientRect().top > edge) return;
  const blocks = Array.from(document.querySelectorAll('.block:not(.references), .references h2, .entry'));
  const index = blocks.findIndex(node => node.getBoundingClientRect().bottom > edge);
  const node = blocks[index];
  if (node) return { id: node.id, index, top: node.getBoundingClientRect().top };
}
function render() {
  const anchor = place();
  hidePreview();
  list(false);
  if (!data.blocks.some(b => b.change)) diff.checked = false;
  root.dataset.view = view;
  root.classList.toggle('reviewing', diff.checked);
  for (const button of document.querySelectorAll('[data-lang]')) {
    button.setAttribute('aria-pressed', button.dataset.lang === view);
  }
  const result = renderPaper(data, view, diff.checked);
  sections = result.sections;
  outline(result.edits);
  renderReviews(data, view, result.locations);
  const date = new Date(data.builtAt);
  $('#updated').textContent = '更新于 ' + date.toLocaleString('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false
  });
  const pending = data.blocks.filter(b => b.status === 'pending').length;
  $('#pending').textContent = pending > 0 ? pending + ' 段待翻译' : '';
  if (anchor) {
    const node = document.getElementById(anchor.id) ||
      document.querySelectorAll('.block:not(.references), .references h2, .entry')[anchor.index];
    if (node) window.scrollBy(0, node.getBoundingClientRect().top - anchor.top);
  }
  updatePosition();
}
$('#views').onclick = event => {
  const lang = event.target.dataset.lang;
  if (!data || !lang || view === lang) return;
  view = lang;
  try { localStorage.setItem('reader.language', view); } catch {}
  render();
};
diff.onchange = render;

function jump(hash) {
  const node = document.getElementById(decodeURIComponent(hash.slice(1)));
  if (!node) return;
  if (node.id === 'top') scrollTo(0, 0);
  else {
    node.scrollIntoView({ block: 'start' });
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      node.animate([{ backgroundColor: 'rgba(76,194,74,.15)' }, { backgroundColor: 'transparent' }], 1300);
    }
  }
  updatePosition();
}

let trigger, hideTimer;
function hidePreview() {
  preview.hidden = true;
  trigger = null;
}
function showPreview(link) {
  clearTimeout(hideTimer);
  if (trigger === link) return;
  const ref = link.classList.contains('cite');
  const source = ref ? document.getElementById('ref-' + link.dataset.key) : link.nextElementSibling;
  if (!source) return;
  trigger = link;
  preview.innerHTML = source.innerHTML;
  preview.lang = source.lang || link.closest('[lang]').lang;
  if (ref) {
    const go = element('a', '', '查看参考文献 ↗');
    go.href = link.hash;
    preview.append(go);
  }
  preview.hidden = false;
  const rect = link.getBoundingClientRect();
  const x = rect.left + rect.width / 2 - preview.offsetWidth / 2;
  const y = rect.bottom + 9 + preview.offsetHeight < innerHeight ? rect.bottom + 9 : rect.top - preview.offsetHeight - 9;
  preview.style.left = Math.max(10, Math.min(x, root.clientWidth - preview.offsetWidth - 10)) + 'px';
  preview.style.top = Math.max(8, y) + 'px';
}
document.addEventListener('pointerover', e => {
  if (e.pointerType !== 'mouse') return;
  const link = e.target.closest('.cite, .foot');
  if (link) showPreview(link);
  if (preview.contains(e.target)) clearTimeout(hideTimer);
});
document.addEventListener('pointerout', e => {
  if (e.pointerType === 'mouse' && e.target.closest('.cite, .foot, #preview')) {
    hideTimer = setTimeout(hidePreview, 220);
  }
});
addEventListener('scroll', hidePreview);
addEventListener('resize', hidePreview);
document.addEventListener('click', e => {
  if (!e.target.closest('#count')) list(false);
  const marker = e.target.closest('.cite, .foot');
  if (marker) {
    e.preventDefault();
    showPreview(marker);
    return;
  }
  const link = e.target.closest('a[href^="#"]');
  if (!preview.contains(e.target) || link) hidePreview();
  if (!link || e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  const hash = link.hash;
  if (changes.contains(link) && !diff.checked) {
    diff.checked = true;
    render();
  }
  menu(false);
  if (location.hash !== hash) history.pushState(null, '', hash);
  jump(hash);
});
addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    list(false);
    menu(false);
    hidePreview();
  }
});
addEventListener('hashchange', () => jump(location.hash || '#top'));

$('.masthead').append($('#outline .pdf-links').cloneNode(true));
const pdfLinks = document.querySelectorAll('.pdf-links .pdf');
const zhLinks = document.querySelectorAll('.pdf-links .zh-pdf');
let pdfVersion = 0;
async function refreshPdfs() {
  const version = Math.max(Date.now(), pdfVersion + 1);
  pdfVersion = version;
  for (const link of pdfLinks) link.search = '?v=' + version;
  let available = false;
  try {
    const response = await fetch('/data/zh.pdf', { method: 'HEAD', cache: 'no-store' });
    available = response.ok;
  } catch { /* Keep the original PDF accessible if the check fails. */ }
  if (version !== pdfVersion) return;
  for (const link of zhLinks) link.hidden = !available;
}

let sequence = 0, retry = false;
async function refresh(force = false) {
  const request = ++sequence;
  let next;
  try {
    const response = await fetch('/data/paper.json', { cache: 'no-store' });
    if (!response.ok) throw new Error(response.statusText);
    next = await response.json();
  } catch (error) {
    if (request !== sequence) return;
    retry = true;
    $('#updated').textContent = '加载失败，正在重试';
    startPolling();
    return;
  }
  if (request !== sequence || (!force && !retry && data?.builtAt === next.builtAt)) return;
  retry = false;
  const first = !data;
  data = next;
  render();
  refreshDecisions();
  if (first) {
    if (location.hash) jump(location.hash);
  } else {
    notice('已更新');
  }
}
let poll;
function startPolling() {
  poll ??= setInterval(() => {
    refresh();
    refreshPdfs();
    refreshDecisions();
  }, 10000);
}
refresh();
refreshPdfs();
if ('EventSource' in window) {
  const events = new EventSource('/events');
  events.addEventListener('update', () => {
    refresh(true);
    refreshPdfs();
  });
  events.addEventListener('pdf', refreshPdfs);
  events.addEventListener('decisions', refreshDecisions);
  events.onerror = () => {
    events.close();
    startPolling();
  };
} else startPolling();
