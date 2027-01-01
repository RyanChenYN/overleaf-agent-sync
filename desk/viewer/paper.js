import { makeFigure, resetFigures } from './figures.js';

let noticeTimer;
export function notice(message) {
  const toast = document.querySelector('#toast');
  toast.textContent = message;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => toast.textContent = '', 2200);
}

export function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export function math(root, macros) {
  for (const span of root.querySelectorAll('[data-tex]')) {
    const displayMode = span.classList.contains('md');
    const content = element('span', 'formula');
    try {
      katex.render(span.dataset.tex, content, { displayMode, throwOnError: false, macros, strict: 'ignore' });
      // KaTeX can return an error node or color an unsupported command red.
      if (content.querySelector('.katex-error, [style*="#cc0000"], [style*="rgb(204, 0, 0)"]')) {
        throw new Error('Unsupported TeX');
      }
    } catch {
      content.classList.add('tex');
      content.textContent = span.dataset.tex;
    }
    span.replaceChildren(content);
    if (displayMode && span.dataset.num) span.append(element('span', 'eq-num', '(' + span.dataset.num + ')'));
  }
}

export function caption(block, lang) {
  const figure = block.kind === 'figure';
  return (lang === 'zh' ? (figure ? '图 ' : '表 ') : (figure ? 'Fig. ' : 'Table ')) + block.num;
}

function textColumn(block, lang, hasProposals) {
  const { kind, num } = block;
  const pending = lang === 'zh' && block.zhProp == null && (block.status === 'pending' || block.zh == null);
  const actual = pending ? 'en' : lang;
  const proposed = block[actual + 'Prop'];
  const float = !!block.crop;
  const column = element(float ? 'figcaption' : 'div', 'column');
  column.lang = actual;
  if (pending) column.append(element('span', 'tag', '待翻译'));
  const needsChinese = actual === 'zh' && hasProposals && proposed == null;
  if (needsChinese) column.append(element('span', 'prop-hint', '中文待更新'));
  if (kind === 'abstract') column.append(element('h2', '', actual === 'zh' ? '摘要' : 'Abstract'));
  const text = element(kind === 'heading' ? 'h' + (block.level + 1) : 'div', 'prose');
  text.innerHTML = proposed ?? block[actual];
  if (float) text.prepend(element('strong', 'number', caption(block, actual) + ' '));
  if (kind === 'heading' && num) text.prepend(element('span', 'number', num + ' '));
  column.append(text);
  return column;
}

export function renderPaper(data, view) {
  const langs = view === 'both' ? ['en', 'zh'] : [view];
  const title = document.querySelector('h1');
  title.replaceChildren();
  for (const lang of langs) {
    const line = element('span', '', lang === 'en' ? data.title : data.titleZh || data.title);
    line.lang = lang;
    title.append(line);
  }
  const titles = Array.from(title.children, line => line.textContent);
  document.title = [...new Set(titles)].join(' / ');
  resetFigures('/data/' + data.pdf + '?v=' + encodeURIComponent(data.builtAt));
  const fragment = document.createDocumentFragment();
  const sections = [];
  const ids = new Set();
  const parents = [];
  const locations = new Map();
  const proposedBlocks = new Set((data.proposals || []).filter(p => !p.applied && !p.conflict).map(p => p.blockId));
  let footnote = 0;
  for (const b of data.blocks) {
    const row = element(b.crop ? 'figure' : 'section', 'block ' + b.kind);
    row.id = b.label || 'block-' + b.id;
    row.dataset.block = b.id;
    const pair = element('div', 'pair');
    if (b.kind === 'heading' || b.kind === 'abstract') {
      const level = b.level || 1;
      const section = { id: row.id, num: b.num, level, row,
        en: b.kind === 'abstract' ? 'Abstract' : b.en,
        zh: b.kind === 'abstract' ? '摘要' : b.zh || b.en };
      parents.length = level - 1;
      parents.push(section);
      sections.push(section);
    }
    const column = lang => textColumn(b, lang, proposedBlocks.has(b.id));
    locations.set(b.id, { row, sections: parents.slice(), column });
    if (b.crop) {
      const name = langs.map(lang => caption(b, lang)).join(' / ');
      pair.append(makeFigure(b, name, view === 'zh' && b.zh ? b.zh : b.en));
      // The crop already includes the English caption.
      if (b.enProp && view !== 'zh') pair.append(column('en'));
      if (view !== 'en') pair.append(column('zh'));
    } else {
      for (const lang of langs) pair.append(column(lang));
    }
    for (const eq of pair.querySelectorAll('.md[id]')) {
      if (ids.has(eq.id)) eq.removeAttribute('id');
      else ids.add(eq.id);
    }
    for (const fn of pair.querySelectorAll('.fn')) {
      const marker = element('button', 'foot', String(++footnote));
      marker.setAttribute('aria-label', '脚注 ' + footnote);
      fn.hidden = true;
      fn.before(marker);
    }
    row.append(pair);
    fragment.append(row);
  }
  const refs = element('section', 'block references');
  refs.id = 'references';
  sections.push({ id: refs.id, row: refs, en: 'References', zh: '参考文献', level: 1 });
  refs.append(element('h2', '', langs.map(lang => sections.at(-1)[lang]).join(' / ')));
  for (const ref of data.references) {
    const entry = element('div', 'entry');
    entry.id = 'ref-' + ref.key;
    entry.lang = 'en';
    const body = element('div');
    body.innerHTML = ref.html;
    entry.append(element('span', '', '[' + ref.num + ']'), body);
    refs.append(entry);
  }
  fragment.append(refs);
  math(fragment, data.macros);
  document.querySelector('article').replaceChildren(fragment);
  // Subfigure labels may be absent from the exported block list.
  for (const link of document.querySelectorAll('article .xref')) {
    const id = link.hash.slice(1);
    const parent = id.replace(/_[a-z]$/, '');
    if (!document.getElementById(id) && document.getElementById(parent)?.matches('figure')) {
      link.setAttribute('href', '#' + parent);
    }
  }
  return { sections, locations };
}
