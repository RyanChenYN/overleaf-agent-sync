const dialog = document.querySelector('#zoom');
const body = dialog.querySelector('.zoom-body');
const pages = new Map();
let source, loading;

function getPage(number) {
  if (!loading) {
    loading = import('/vendor/pdfjs/pdf.min.mjs').then(pdf => {
      pdf.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
      return pdf.getDocument({
        url: source,
        wasmUrl: '/vendor/pdfjs-assets/wasm/',
        iccUrl: '/vendor/pdfjs-assets/iccs/',
        standardFontDataUrl: '/vendor/pdfjs-assets/standard_fonts/'
      });
    });
  }
  if (!pages.has(number)) {
    pages.set(number, loading.then(task => task.promise).then(doc => doc.getPage(number)));
  }
  return pages.get(number);
}

const crops = new WeakMap();
const queue = new Set();
let active;

// Recheck visibility between renders since the reader may have scrolled.
async function drain() {
  if (active) return;
  while (queue.size) {
    const box = Array.from(queue).find(target => {
      const rect = target.getBoundingClientRect();
      return rect.bottom > 0 && rect.top < innerHeight;
    }) || queue.values().next().value;
    queue.delete(box);
    if (!box.isConnected) continue;
    active = { box };
    try {
      await draw(box);
    } finally {
      active = null;
    }
  }
}

function stopDrawing(box) {
  resize.unobserve(box);
  queue.delete(box);
  if (active?.box === box) {
    active.cancelled = true;
    active.render?.cancel();
  }
}

async function draw(box) {
  const crop = crops.get(box);
  const width = Math.round(box.clientWidth * Math.max(devicePixelRatio, 1.5));
  if (!width || box.firstElementChild?.width === width) return;
  try {
    const page = await getPage(crop.page);
    if (active.cancelled || !box.isConnected) return;
    const scale = width / crop.w;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = Math.ceil(crop.h * scale);
    const viewport = page.getViewport({ scale, offsetX: -crop.x * scale, offsetY: -crop.y * scale });
    active.render = page.render({ canvas, viewport });
    await active.render.promise;
    if (!active.cancelled) box.replaceChildren(canvas);
  } catch (error) {
    if (box.isConnected && !active.cancelled && error.name !== 'RenderingCancelledException') {
      box.textContent = '图表加载失败，请查看原文 PDF';
    }
  }
}

const resize = new ResizeObserver(entries => {
  for (const { target } of entries) queue.add(target);
  drain();
});
const nearby = new IntersectionObserver(entries => {
  for (const { target, isIntersecting } of entries) {
    if (isIntersecting) resize.observe(target);
    else stopDrawing(target);
  }
}, { rootMargin: '700px 0px' });

export function resetFigures(url) {
  dialog.close();
  queue.clear();
  if (active) stopDrawing(active.box);
  nearby.disconnect();
  resize.disconnect();
  if (source !== url) {
    loading?.then(task => task.destroy()).catch(() => {});
    loading = null;
    source = url;
    pages.clear();
  }
}

function captionText(html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  for (const math of template.content.querySelectorAll('[data-tex]')) {
    math.textContent = math.dataset.tex;
  }
  return template.content.textContent.trim();
}

export function makeFigure({ crop }, name, caption) {
  const box = document.createElement('button');
  box.className = 'crop';
  box.type = 'button';
  box.style.aspectRatio = crop.w + ' / ' + crop.h;
  const alt = name + ' ' + captionText(caption);
  box.setAttribute('aria-label', '放大' + alt);
  if (crop.img) {
    const img = document.createElement('img');
    img.loading = 'lazy';
    img.alt = alt;
    img.src = '/data/' + crop.img;
    box.append(img);
  } else {
    box.textContent = '正在加载' + name + '…';
    crops.set(box, crop);
    nearby.observe(box);
  }
  box.onclick = () => {
    const big = document.createElement('div');
    big.className = 'crop';
    big.style.aspectRatio = box.style.aspectRatio;
    if (crop.img) big.append(box.firstElementChild.cloneNode());
    else {
      big.textContent = '正在加载' + name + '…';
      crops.set(big, crop);
    }
    body.replaceChildren(big);
    dialog.querySelector('strong').textContent = name;
    dialog.showModal();
    body.scrollTo(0, 0);
    if (!crop.img) resize.observe(big);
  };
  return box;
}

dialog.addEventListener('close', () => {
  if (body.firstChild) stopDrawing(body.firstChild);
  body.replaceChildren();
});
dialog.onclick = event => {
  if (event.target === dialog) dialog.close();
};
