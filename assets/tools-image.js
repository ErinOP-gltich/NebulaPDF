/* Nebula: PDF metadata tools and the image tools. Loaded after engine.js; adds to its TOOLS and GROUPS.
   Everything here runs on the device. The two machine-learning tools (background removal, upscaling) download an
   open-source model the first time and keep it in the browser's cache. */

GROUPS.push(['image', 'Image tools']);

/* ---------- image helpers ---------- */
const IMG = 'image/*,.heic,.heif';
const isHeic = f => /\.(heic|heif)$/i.test(f.name) || /image\/hei[cf]/.test(f.type);
const IMG_EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const FORMATS = [['same', 'Same as the original'], ['jpeg', 'JPG'], ['png', 'PNG'], ['webp', 'WebP']];

// Any image the browser (or, for HEIC, the converter) can read, as an ImageBitmap.
async function decodeImage(f) {
  try { return await createImageBitmap(f); } catch { /* not natively readable: try the HEIC converter */ }
  if (isHeic(f)) {
    await need('heic2any');
    try {
      const out = await heic2any({ blob: f, toType: 'image/png' });
      return await createImageBitmap(Array.isArray(out) ? out[0] : out);
    } catch { throw new UserError(`${f.name} couldn't be read. It may be damaged, or use a HEIC feature the converter doesn't support.`); }
  }
  throw new UserError(`${f.name} isn't an image this browser can open.`);
}
function canvasOf(src, w = src.width, h = src.height, bg = null) {
  const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) });
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (bg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, c.width, c.height); }
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, c.width, c.height);
  return c;
}
// Shrinking by more than half in one step looks soft and aliased: halve repeatedly, then do the last step.
function resample(src, w, h) {
  let cur = src;
  while (cur.width / 2 >= w * 1.0001 && cur.height / 2 >= h * 1.0001) cur = canvasOf(cur, cur.width / 2, cur.height / 2);
  return canvasOf(cur, w, h);
}
const outType = (f, choice) => choice && choice !== 'same' ? `image/${choice}` : (IMG_EXT[f.type] ? f.type : 'image/jpeg');
// JPG has no transparency: paint a background first, or transparent areas turn black.
const flatten = (c, type, bg = '#ffffff') => type === 'image/jpeg' ? canvasOf(c, c.width, c.height, bg) : c;
async function encodeImage(c, type, q = .9) {
  const blob = await new Promise(r => flatten(c, type).toBlob(r, type, q));
  if (!blob) throw new UserError('This image is too large for the browser to save. Try a smaller size.');
  return blob; // a browser that can't write the format falls back to PNG; blob.type says which
}
const saveImage = (blob, f, suffix) => save(blob, `${stem(f)}${suffix}.${IMG_EXT[blob.type] || 'png'}`);
const qualityField = (id = 'o-q', value = 85) => `<label class="field"><span class="field-label">Quality <b class="mono" id="${id}-v">${value}</b></span><input id="${id}" type="range" min="10" max="100" value="${value}" oninput="$('${id}-v').textContent = this.value"></label>`;
const pct = (a, b) => `${Math.round(100 - b / a * 100)}%`;
const fitOrPct = () => segValue('o-unit') !== 'pct' && ($('o-fit')?.value || 'fit') === 'fit'; // a percentage is an explicit scale, so it may enlarge
const RESIZE_PRESETS = [['', 'None: type a size'], ['ig', 'Instagram post, 1080 × 1080', 1080, 1080], ['igp', 'Instagram portrait, 1080 × 1350', 1080, 1350], ['story', 'Story or Reel, 1080 × 1920', 1080, 1920],
  ['yt', 'YouTube thumbnail, 1280 × 720', 1280, 720], ['hd', 'Full HD, 1920 × 1080', 1920, 1080], ['li', 'LinkedIn banner, 1584 × 396', 1584, 396], ['x', 'X (Twitter) header, 1500 × 500', 1500, 500],
  ['pp', 'Profile picture, 400 × 400', 400, 400], ['passport', 'Passport photo (35 × 45 mm, 300 dpi), 413 × 531', 413, 531]];

// Before/after comparison: drag the handle to wipe between the two.
function compareView(before, after) {
  const box = document.createElement('div');
  box.className = 'compare';
  box.innerHTML = `<div class="compare-frame"><div class="compare-before"></div><div class="compare-after"></div><div class="compare-handle"><span></span></div></div>
    <div class="row compare-legend"><span class="label">Before</span><span class="label">After</span></div>`;
  const frameEl = box.firstElementChild, b = canvasOf(before), a = canvasOf(after);
  frameEl.style.aspectRatio = `${after.width} / ${after.height}`;
  box.querySelector('.compare-before').append(b);
  box.querySelector('.compare-after').append(a);
  const set = x => { frameEl.style.setProperty('--cut', `${Math.min(100, Math.max(0, x))}%`); };
  set(50);
  frameEl.onpointerdown = e => {
    try { frameEl.setPointerCapture(e.pointerId); } catch { /* synthetic event */ }
    const move = ev => { const r = frameEl.getBoundingClientRect(); set((ev.clientX - r.left) / r.width * 100); };
    move(e);
    frameEl.onpointermove = move;
    frameEl.onpointerup = () => { frameEl.onpointermove = null; };
  };
  frameEl.dataset.cursor = 'cross';
  return box;
}

/* ---------- on-device machine learning (transformers.js, Apache-2.0) ---------- */
let TJS = null;
const transformers = () => TJS ??= import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/+esm')
  .then(T => { T.env.allowLocalModels = false; return T; })
  .catch(() => { TJS = null; throw new UserError('The image AI library failed to load. Check your connection and try again.'); });
let gpuOk;
const hasWebGPU = async () => gpuOk ??= !!(navigator.gpu && await navigator.gpu.requestAdapter().catch(() => null));
// One progress line for a model that downloads as several files.
function downloadProgress(label) {
  const files = {};
  return p => {
    if (p.status === 'progress' && p.total) {
      files[p.file] = [p.loaded, p.total];
      const [l, t] = Object.values(files).reduce((a, [x, y]) => [a[0] + x, a[1] + y], [0, 0]);
      progress(`${label} ${Math.round(l / t * 100)}% (${kb(t)}, first time only)`, l / t);
    }
  };
}

/* ---------- background removal: ormbg (Apache-2.0, an ISNet trained for this) ----------
   (BiRefNet needs 11 storage buffers per shader, more than Apple GPUs allow, and runs out of memory on the CPU.) */
let rmbg = null;
async function removeBackground(canvas) {
  const T = await transformers(), gpu = await hasWebGPU();
  rmbg ??= (async () => {
    const id = 'onnx-community/ormbg-ONNX';
    const model = await T.AutoModel.from_pretrained(id, { dtype: gpu ? 'fp16' : 'q8', device: gpu ? 'webgpu' : 'wasm', progress_callback: downloadProgress('Downloading the model') });
    const processor = await T.AutoProcessor.from_pretrained(id);
    return { model, processor };
  })().catch(e => { rmbg = null; throw e; });
  const { model, processor } = await rmbg;
  progress('Finding the subject');
  const { alphas } = await model(await processor(T.RawImage.fromCanvas(canvas)));
  const mask = await T.RawImage.fromTensor(alphas[0].mul(255).to('uint8')).resize(canvas.width, canvas.height);
  const out = canvasOf(canvas), ctx = out.getContext('2d'), px = ctx.getImageData(0, 0, out.width, out.height);
  for (let i = 0; i < mask.data.length; i++) px.data[i * 4 + 3] = mask.data[i];
  ctx.putImageData(px, 0, 0);
  return out;
}

/* ---------- upscaling: Swin2SR real-world 4× (Apache-2.0), done in tiles so big images don't run out of memory ----------
   (The older Xenova/swin2SR-classical exports fail in current onnxruntime with "Shape mismatch attempting to re-use buffer".) */
let upscaler = null;
async function upscale4(src, done, share) {
  const T = await transformers(), gpu = await hasWebGPU(), scale = 4;
  upscaler ??= T.pipeline('image-to-image', 'onnx-community/swin2SR-realworld-sr-x4-64-bsrgan-psnr-ONNX',
    { dtype: gpu ? 'fp32' : 'q8', device: gpu ? 'webgpu' : 'wasm', progress_callback: downloadProgress('Downloading the model') }) // its fp16 files return wrong colours
    .catch(e => { upscaler = null; throw e; });
  const run = await upscaler;
  const TILE = 128, PAD = 8, W = src.width, H = src.height;
  const out = Object.assign(document.createElement('canvas'), { width: W * scale, height: H * scale }), octx = out.getContext('2d');
  const cols = Math.ceil(W / TILE), rows = Math.ceil(H / TILE);
  for (let ty = 0; ty < rows; ty++) for (let tx = 0; tx < cols; tx++) {
    // each tile is read with a margin so the seams match, then only its core is kept
    const x0 = tx * TILE, y0 = ty * TILE, w = Math.min(TILE, W - x0), h = Math.min(TILE, H - y0);
    const ax = Math.max(0, x0 - PAD), ay = Math.max(0, y0 - PAD), aw = Math.min(W, x0 + w + PAD) - ax, ah = Math.min(H, y0 + h + PAD) - ay;
    const piece = Object.assign(document.createElement('canvas'), { width: aw, height: ah });
    piece.getContext('2d').drawImage(src, ax, ay, aw, ah, 0, 0, aw, ah);
    const res = await run(T.RawImage.fromCanvas(piece));
    const img = (Array.isArray(res) ? res[0] : res).toCanvas();
    octx.drawImage(img, (x0 - ax) * scale, (y0 - ay) * scale, w * scale, h * scale, x0 * scale, y0 * scale, w * scale, h * scale);
    done.n++;
    progress(`Upscaling ${Math.round(done.n / share * 100)}%`, done.n / share);
  }
  return out;
}

// Enlarge a picture 2×, 4× or 8× with the AI model (used by the upscaler and the enhancer).
async function aiEnlarge(b, scale) {
  const gpu = await hasWebGPU();
  // keep the result under about 36 megapixels, and the work reasonable (the CPU is around 8× slower than a GPU)
  const maxIn = Math.min(Math.floor(Math.sqrt(36e6 / (scale * scale))), gpu ? 1200 : 400);
  const k = Math.min(1, maxIn / Math.max(b.width, b.height)), src = resample(b, Math.round(b.width * k), Math.round(b.height * k));
  if (k * scale < 1) throw new UserError(`At ${b.width} × ${b.height} this picture is already larger than ${scale}× AI enlarging can make it on this device (it works from up to ${maxIn} px). Save it without enlarging${gpu ? '' : ', or try a browser with WebGPU'}.`);
  if (k < 1) showToast(`Large image: working from a ${src.width} × ${src.height} copy${gpu ? '' : ' (this browser has no WebGPU, so the AI runs on the slower CPU)'}.`);
  const done = { n: 0 }, x4 = await upscale4(src, done, Math.ceil(src.width / 128) * Math.ceil(src.height / 128));
  // one AI pass at 4×; 2× is that result scaled down (sharper than a 2× model), 8× is it scaled up smoothly
  return { src, cur: scale === 4 ? x4 : scale === 2 ? resample(x4, src.width * 2, src.height * 2) : canvasOf(x4, src.width * 8, src.height * 8) };
}

/* ---------- enhancement: classic image processing, no model ---------- */
// Box blur of radius r on one channel array (two passes of a running sum).
function boxBlur(src, w, h, r) {
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length), n = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let s = 0; const o = y * w;
    for (let x = -r; x <= r; x++) s += src[o + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) { tmp[o + x] = s / n; s += src[o + Math.min(w - 1, x + r + 1)] - src[o + Math.max(0, x - r)]; }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = -r; y <= r; y++) s += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) { out[y * w + x] = s / n; s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x]; }
  }
  return out;
}
// Per-channel low/high points (0.5% / 99.5%) for an automatic levels and colour-balance fix.
function autoLevels(d) {
  const hist = [0, 1, 2].map(() => new Uint32Array(256)), n = d.length / 4;
  for (let i = 0; i < d.length; i += 4) { hist[0][d[i]]++; hist[1][d[i + 1]]++; hist[2][d[i + 2]]++; }
  return hist.map(hs => {
    let lo = 0, hi = 255, acc = 0;
    for (; lo < 255 && (acc += hs[lo]) < n * .005; lo++);
    acc = 0;
    for (; hi > 0 && (acc += hs[hi]) < n * .005; hi--);
    if (hi - lo < 32) return [0, 255]; // don't stretch a nearly flat channel
    const half = Math.max(hi - lo, 255 / 1.8) / 2, mid = (lo + hi) / 2; // at most 1.8× per channel, so low-contrast photos don't turn a colour
    return [mid - half, mid + half];
  });
}
function enhance(canvas, s) {
  const c = canvasOf(canvas), ctx = c.getContext('2d'), img = ctx.getImageData(0, 0, c.width, c.height), d = img.data, w = c.width, h = c.height, N = w * h;
  const ch = [0, 1, 2].map(k => { const a = new Float32Array(N); for (let i = 0; i < N; i++) a[i] = d[i * 4 + k]; return a; });
  if (s.auto) {
    const lv = autoLevels(d);
    ch.forEach((a, k) => { const [lo, hi] = lv[k], f = 255 / (hi - lo); for (let i = 0; i < N; i++) a[i] = (a[i] - lo) * f; });
  }
  const r = Math.max(1, Math.round(Math.min(w, h) / 600));
  if (s.denoise > 0) { // smooth only where neighbours are similar, so edges stay crisp
    const t = 6 + s.denoise * .4, k = s.denoise / 100;
    ch.forEach((a, i) => { const b = boxBlur(a, w, h, r); for (let j = 0; j < N; j++) { const diff = Math.abs(a[j] - b[j]); if (diff < t) a[j] += (b[j] - a[j]) * k * (1 - diff / t); } ch[i] = a; });
  }
  if (s.sharpen > 0) { // unsharp mask
    const k = s.sharpen / 50;
    ch.forEach(a => { const b = boxBlur(a, w, h, r); for (let j = 0; j < N; j++) a[j] += (a[j] - b[j]) * k; });
  }
  const bright = s.brightness * 1.6, con = (100 + s.contrast) / 100, sat = s.mono ? 0 : (100 + s.saturation) / 100, warm = s.warmth * .8;
  for (let i = 0; i < N; i++) {
    let R = ch[0][i] + warm, G = ch[1][i], B = ch[2][i] - warm;
    const L = .2126 * R + .7152 * G + .0722 * B;
    R = L + (R - L) * sat; G = L + (G - L) * sat; B = L + (B - L) * sat;
    if (s.paper) { // document scan: push light greys (paper, shadows on it) to white, keep ink dark
      const v = Math.min(255, Math.max(0, (L - 128) * 1.6 + 150)), white = v > 200 ? 255 : v;
      R = G = B = white;
    }
    d[i * 4] = (R - 128) * con + 128 + bright;
    d[i * 4 + 1] = (G - 128) * con + 128 + bright;
    d[i * 4 + 2] = (B - 128) * con + 128 + bright;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}
const ENHANCE_SLIDERS = [['brightness', 'Brightness', -50, 50], ['contrast', 'Contrast', -50, 50], ['saturation', 'Colour', -100, 100], ['warmth', 'Warmth', -50, 50], ['sharpen', 'Sharpen', 0, 100], ['denoise', 'Reduce noise', 0, 100]];
const enhanceSettings = () => Object.fromEntries([['auto', $('o-auto').checked], ['mono', $('o-preset-k')?.value === 'bw'], ['paper', $('o-preset-k')?.value === 'doc'], ...ENHANCE_SLIDERS.map(([k]) => [k, +val(`o-${k}`)])]);
// One-click starting points; the sliders still fine-tune them.
const ENHANCE_PRESETS = { none: {}, vivid: { contrast: 15, saturation: 35, sharpen: 25 }, warm: { warmth: 25, saturation: 10 }, cool: { warmth: -25 }, bw: { contrast: 20 }, doc: { sharpen: 40, denoise: 30 }, old: { denoise: 60, sharpen: 30, contrast: 10, saturation: 15 } };

/* ---------- interactive crop box on an image ---------- */
const imgCrop = { bmp: null, box: null, ratio: 0 };
function drawCropBox() {
  const { bmp, box } = imgCrop, el = $('o-cropbox');
  if (!bmp || !el) return;
  Object.assign(el.style, { left: `${box.x / bmp.width * 100}%`, top: `${box.y / bmp.height * 100}%`, width: `${box.w / bmp.width * 100}%`, height: `${box.h / bmp.height * 100}%` });
  ['x', 'y', 'w', 'h'].forEach(k => { const i = $(`o-c${k}`); if (document.activeElement !== i) i.value = Math.round(box[k]); });
}
function cropFromInputs() {
  const { bmp } = imgCrop, v = k => Math.max(0, parseInt(val(`o-c${k}`)) || 0);
  let x = Math.min(v('x'), bmp.width - 1), y = Math.min(v('y'), bmp.height - 1), w = Math.max(1, v('w')), h = Math.max(1, v('h'));
  imgCrop.box = { x, y, w: Math.min(w, bmp.width - x), h: Math.min(h, bmp.height - y) };
  drawCropBox();
}
function setCropRatio(r) {
  imgCrop.ratio = r;
  const { bmp } = imgCrop;
  if (!r) return;
  let w = bmp.width, h = w / r;
  if (h > bmp.height) { h = bmp.height; w = h * r; }
  imgCrop.box = { x: (bmp.width - w) / 2, y: (bmp.height - h) / 2, w, h };
  drawCropBox();
}

/* ---------- the tools ---------- */
Object.assign(TOOLS, {
  pdfmeta: {
    group: 'security', name: 'View metadata', icon: 'info', keys: 'metadata properties info author title producer creator dates version details inspect exif gps location camera photo xmp iptc lens iso fonts',
    desc: 'See everything a PDF or photo says about itself: author, software, dates, fonts, camera, settings, and where a photo was taken.',
    accept: `${PDF},${IMG}`, drop: 'Drop a PDF or photo here', note: 'A PDF, or a JPG, PNG, WebP or HEIC photo', btn: 'Download as JSON', btnIcon: 'download', libs: ['pdflib'], wide: true,
    options: () => `<div id="o-meta" class="mt"><p class="hint">Reading…</p></div>
      <div class="row"><button type="button" class="chip" onclick="navigator.clipboard.writeText(JSON.stringify(window.lastMeta, null, 2)).then(() => showToast('Copied'))">${icon('copy')}Copy everything as JSON</button></div>`,
    async ready([f]) {
      try {
        const m = window.lastMeta = isPdf(f) ? await inspectPdf(f) : await inspectImage(f);
        $('o-meta').innerHTML = metaView(m, f);
        $('o-meta').onclick = async e => {
          const b = e.target.closest('[data-mt]');
          if (!b) return;
          if (b.dataset.mt === 'copy') navigator.clipboard.writeText(b.dataset.v).then(() => showToast('Coordinates copied'));
          if (b.dataset.mt === 'strip') { // a clean copy: re-saving through a canvas keeps the pixels and nothing else
            try {
              setLoading(true, 'Saving a clean copy');
              const blob = await encodeImage(canvasOf(await decodeImage(f)), outType(f, 'same'), .95);
              saveImage(blob, f, '-clean');
              showToast('Saved a copy without location, camera or any other metadata');
            } finally { setLoading(false); }
          }
          if (b.dataset.mt === 'pdfclean') openTool('pdfclean', null, [f]);
        };
      } catch (e) { $('o-meta').innerHTML = `<p class="hint">${esc(e.message || 'This file’s details couldn’t be read.')}</p>`; }
    },
    async run([f]) {
      const m = window.lastMeta || (isPdf(f) ? await inspectPdf(f) : await inspectImage(f));
      save(new Blob([JSON.stringify(m, (k, v) => v instanceof Uint8Array || ArrayBuffer.isView(v) ? `${v.byteLength} bytes` : v, 2)], { type: 'application/json' }), `${stem(f)}-metadata.json`);
      return 'Metadata saved';
    },
  },
  pdfclean: {
    group: 'security', name: 'Remove PDF metadata', icon: 'broom', keys: 'metadata strip clean privacy author remove anonymize scrub xmp',
    desc: 'Save a privacy-clean copy, without the title, author, software, dates or hidden XMP data.',
    accept: PDF, btn: 'Remove metadata', libs: ['pdflib'], batch: true,
    options: () => hint('Removes the document info (title, author, subject, keywords, creator, producer, dates), XMP metadata streams and editing-app leftovers. The pages themselves are unchanged.'),
    async run([f]) {
      const before = await readMeta(f);
      const doc = await PDFLib.PDFDocument.load(await f.arrayBuffer(), { updateMetadata: false }).catch(e => {
        throw new UserError(/encrypt/i.test(e.message) ? `${f.name} is password-protected. Remove the password with Unlock PDF first.` : `${f.name} couldn't be read.`);
      });
      const { PDFName, PDFDict, PDFRawStream } = PDFLib, ctx = doc.context, META = PDFName.of('Metadata'), PIECE = PDFName.of('PieceInfo');
      let removed = 0;
      const info = ctx.lookup(ctx.trailerInfo.Info);
      if (info instanceof PDFDict) { removed += info.keys().length; for (const k of info.keys()) info.delete(k); }
      delete ctx.trailerInfo.Info;
      for (const [ref, obj] of [...ctx.enumerateIndirectObjects()]) {
        const dict = obj instanceof PDFDict ? obj : obj instanceof PDFRawStream ? obj.dict : null;
        if (!dict) continue;
        if (dict.get(PDFName.of('Type'))?.toString() === '/Metadata') { ctx.delete(ref); removed++; continue; }
        if (dict.has(META)) { dict.delete(META); removed++; }
        if (dict.has(PIECE)) { dict.delete(PIECE); removed++; }
      }
      save(await doc.save({ updateMetadata: false }), `${stem(f)}-clean.pdf`);
      const named = ['Title', 'Author', 'Subject', 'Keywords', 'Creator', 'Producer'].filter(k => before[k]);
      return removed ? `Removed ${named.length ? named.join(', ').toLowerCase() + ' and other ' : ''}metadata` : 'This PDF had no metadata; saved a clean copy';
    },
  },

  imgresize: {
    group: 'image', name: 'Resize image', icon: 'resize', keys: 'resize scale dimensions width height pixels smaller bigger',
    desc: 'Resize images to exact pixels, by percentage, or to a ready-made size like an Instagram post.',
    accept: IMG, batch: true, drop: 'Drop images here', note: 'JPG, PNG, WebP, HEIC… Add several to resize them all.', btn: 'Resize',
    options: () => `<div class="seg" role="group" id="o-unit"><button type="button" class="seg-btn" data-k="px" aria-pressed="true" onclick="segPick(this)">Pixels</button><button type="button" class="seg-btn" data-k="pct" aria-pressed="false" onclick="segPick(this)">Percent</button></div>
      <div id="o-unit-px" class="options-sub">${sel('o-preset', 'Ready-made size', RESIZE_PRESETS.map(([k, l]) => [k, l]))}
        ${row(inp('o-w', 'Width (px)', 'type="number" min="1" inputmode="numeric"'), inp('o-h', 'Height (px)', 'type="number" min="1" inputmode="numeric"'))}
        ${sel('o-fit', 'Shape', [['fit', 'Keep proportions: fit inside this size'], ['fill', 'Fill this size exactly: trim the edges'], ['stretch', 'Stretch to this size']])}</div>
      <div id="o-unit-pct" class="options-sub hidden">${inp('o-pct', 'Scale (%)', 'type="number" min="1" max="1000" value="50" inputmode="numeric"')}</div>
      ${check('o-noup', 'Don’t enlarge images that are already smaller', true)}
      ${row(sel('o-fmt', 'Save as', FORMATS), qualityField())}`,
    async ready([f]) {
      const b = await decodeImage(f), ratio = b.width / b.height;
      $('o-w').value = b.width; $('o-h').value = b.height;
      $('o-w').oninput = () => { $('o-preset').value = ''; if (val('o-fit') === 'fit' && +val('o-w')) $('o-h').value = Math.round(val('o-w') / ratio); };
      $('o-h').oninput = () => { $('o-preset').value = ''; if (val('o-fit') === 'fit' && +val('o-h')) $('o-w').value = Math.round(val('o-h') * ratio); };
      $('o-preset').onchange = () => { const p = RESIZE_PRESETS.find(([k]) => k === val('o-preset')); if (p?.[2]) { $('o-w').value = p[2]; $('o-h').value = p[3]; $('o-fit').value = 'fill'; } };
    },
    async run([f]) {
      const b = await decodeImage(f);
      let w, h;
      if (segValue('o-unit') === 'pct') { const k = (parseFloat(val('o-pct')) || 100) / 100; w = b.width * k; h = b.height * k; }
      else {
        const W = parseInt(val('o-w')) || 0, H = parseInt(val('o-h')) || 0, fit = $('o-fit')?.value || 'fit';
        if (!W && !H) throw new UserError('Enter a width or a height.');
        if (fit === 'fill' && W && H) { // cover the size, then trim what sticks out, centred
          let k = Math.max(W / b.width, H / b.height);
          if ($('o-noup')?.checked) k = Math.min(1, k);
          const sw = W / k, sh = H / k, c = Object.assign(document.createElement('canvas'), { width: Math.round(Math.min(sw, b.width)), height: Math.round(Math.min(sh, b.height)) });
          c.getContext('2d').drawImage(b, (b.width - c.width) / 2, (b.height - c.height) / 2, c.width, c.height, 0, 0, c.width, c.height);
          const ow = Math.max(1, Math.round(c.width * k)), oh = Math.max(1, Math.round(c.height * k));
          saveImage(await encodeImage(resample(c, ow, oh), outType(f, val('o-fmt')), val('o-q') / 100), f, `-${ow}x${oh}`);
          return `Resized to ${ow} × ${oh}`;
        }
        if (fit !== 'stretch') { const k = Math.min(W ? W / b.width : Infinity, H ? H / b.height : Infinity); w = b.width * k; h = b.height * k; }
        else { w = W || b.width; h = H || b.height; }
      }
      if ($('o-noup')?.checked && (w > b.width || h > b.height) && fitOrPct()) { const k = Math.min(b.width / w, b.height / h); w *= k; h *= k; }
      w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
      if (w * h > 100e6) throw new UserError('That size is too large for the browser (over 100 megapixels).');
      const blob = await encodeImage(resample(b, w, h), outType(f, val('o-fmt')), val('o-q') / 100);
      saveImage(blob, f, `-${w}x${h}`);
      return `Resized to ${w} × ${h}`;
    },
  },
  imgcrop: {
    group: 'image', name: 'Crop image', icon: 'crop-img', keys: 'crop trim cut aspect ratio square',
    desc: 'Crop an image by dragging a box, or by typing an exact size.', wide: true,
    accept: IMG, drop: 'Drop an image here', note: 'JPG, PNG, WebP, HEIC…', btn: 'Crop image',
    options: () => `${row(sel('o-ratio', 'Shape', [['0', 'Free'], ['1', 'Square 1:1'], ['1.3333', '4:3'], ['1.5', '3:2'], ['1.7778', '16:9'], ['0.75', '3:4'], ['0.5625', '9:16']]), sel('o-fmt', 'Save as', FORMATS))}
      <div class="row"><button type="button" class="chip" data-turn="-90">${icon('rotate-cw', 'flip')}Turn left</button><button type="button" class="chip" data-turn="90">${icon('rotate-cw')}Turn right</button>
        <button type="button" class="chip" data-turn="h">${icon('split')}Flip across</button><button type="button" class="chip" data-turn="v">${icon('split', 'turn90')}Flip upside down</button>
        ${check('o-circle', 'Circle (for profile pictures; saves as PNG)', false)}</div>
      <div class="img-stage" id="o-istage" data-cursor="cross"><div class="crop-box" id="o-cropbox"></div></div>
      ${row(inp('o-cx', 'X', 'type="number" min="0" inputmode="numeric"'), inp('o-cy', 'Y', 'type="number" min="0" inputmode="numeric"'), inp('o-cw', 'Width', 'type="number" min="1" inputmode="numeric"'), inp('o-ch', 'Height', 'type="number" min="1" inputmode="numeric"'))}
      ${hint('Drag across the image to draw the area to keep, or type exact numbers (in pixels).')}`,
    async ready([f]) {
      let bmp = imgCrop.bmp = await decodeImage(f);
      const st = $('o-istage');
      const show = () => {
        imgCrop.box = { x: 0, y: 0, w: bmp.width, h: bmp.height };
        st.querySelector('canvas')?.remove();
        st.prepend(canvasOf(bmp, Math.min(bmp.width, 1600), Math.min(bmp.width, 1600) * bmp.height / bmp.width));
        st.style.aspectRatio = `${bmp.width} / ${bmp.height}`;
        st.style.setProperty('--ar', bmp.width / bmp.height); // tall photos stay within the screen
        $('o-cropbox').classList.toggle('round', $('o-circle').checked);
        if (imgCrop.ratio) setCropRatio(imgCrop.ratio); else drawCropBox();
      };
      show();
      // turning and flipping change the picture itself; the crop box starts again over the whole of it
      $('tool-options').querySelectorAll('[data-turn]').forEach(b => { b.onclick = () => {
        const t = b.dataset.turn, side = t === '90' || t === '-90', c = Object.assign(document.createElement('canvas'), { width: side ? bmp.height : bmp.width, height: side ? bmp.width : bmp.height }), ctx = c.getContext('2d');
        ctx.translate(c.width / 2, c.height / 2);
        if (side) ctx.rotate(+t * Math.PI / 180); else ctx.scale(t === 'h' ? -1 : 1, t === 'v' ? -1 : 1);
        ctx.drawImage(bmp, -bmp.width / 2, -bmp.height / 2);
        bmp = imgCrop.bmp = c;
        show();
      }; });
      $('o-circle').onchange = () => { if ($('o-circle').checked && !imgCrop.ratio) { $('o-ratio').value = '1'; setCropRatio(1); } $('o-cropbox').classList.toggle('round', $('o-circle').checked); };
      ['x', 'y', 'w', 'h'].forEach(k => { $(`o-c${k}`).oninput = cropFromInputs; });
      $('o-ratio').onchange = () => setCropRatio(+val('o-ratio'));
      drawCropBox();
      st.onpointerdown = e => {
        const r = st.getBoundingClientRect(), at = ev => [Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)) * bmp.width, Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height)) * bmp.height];
        const [ax, ay] = at(e);
        try { st.setPointerCapture(e.pointerId); } catch { /* synthetic event */ }
        st.onpointermove = ev => {
          let [bx, by] = at(ev), w = Math.abs(bx - ax), h = Math.abs(by - ay);
          if (imgCrop.ratio) { h = w / imgCrop.ratio; if (ay + (by < ay ? -h : h) < 0 || ay + (by < ay ? -h : h) > bmp.height) { h = by < ay ? ay : bmp.height - ay; w = h * imgCrop.ratio; } }
          const x = bx < ax ? ax - w : ax, y = by < ay ? ay - h : ay;
          imgCrop.box = { x: Math.max(0, x), y: Math.max(0, y), w: Math.min(w, bmp.width - Math.max(0, x)), h: Math.min(h, bmp.height - Math.max(0, y)) };
          drawCropBox();
        };
        st.onpointerup = () => { st.onpointermove = null; if (imgCrop.box.w < 2 || imgCrop.box.h < 2) { imgCrop.box = { x: 0, y: 0, w: bmp.width, h: bmp.height }; drawCropBox(); } };
      };
    },
    async run([f]) {
      const { bmp, box } = imgCrop;
      if (!bmp) throw new UserError('The image is still loading. Try again in a moment.');
      const c = Object.assign(document.createElement('canvas'), { width: Math.round(box.w), height: Math.round(box.h) }), ctx = c.getContext('2d'), round = $('o-circle')?.checked;
      if (round) { ctx.beginPath(); ctx.ellipse(c.width / 2, c.height / 2, c.width / 2, c.height / 2, 0, 0, Math.PI * 2); ctx.clip(); }
      ctx.drawImage(bmp, box.x, box.y, box.w, box.h, 0, 0, c.width, c.height);
      saveImage(await encodeImage(c, round ? 'image/png' : outType(f, val('o-fmt')), .92), f, round ? '-circle' : '-cropped');
      return `Cropped to ${c.width} × ${c.height}`;
    },
  },
  imgcompress: {
    group: 'image', name: 'Compress image', icon: 'compress-img', keys: 'compress reduce shrink file size smaller optimize jpg webp',
    desc: 'Make images smaller for the web, email and uploads, with a quality slider, or aim for a size like under 100 KB.',
    accept: IMG, batch: true, drop: 'Drop images here', note: 'Add several to compress them all.', btn: 'Compress',
    options: () => row(sel('o-fmt', 'Save as', [['webp', 'WebP (smallest)'], ['jpeg', 'JPG'], ['same', 'Same as the original']]),
      sel('o-max', 'Largest side', [['0', 'Keep the size'], ['3840', '3840 px (4K)'], ['2560', '2560 px'], ['1920', '1920 px'], ['1280', '1280 px'], ['800', '800 px']])) + qualityField('o-q', 72) +
      sel('o-target', 'Or aim for a size (overrides quality)', [['0', 'No target'], ['20', 'Under 20 KB'], ['50', 'Under 50 KB (many online forms)'], ['100', 'Under 100 KB'], ['200', 'Under 200 KB'], ['500', 'Under 500 KB'], ['1024', 'Under 1 MB']]) +
      hint('Lower quality means a smaller file. Around 70 is usually hard to tell from the original. Saving also drops hidden photo details like GPS location and camera model.'),
    async run([f]) {
      const b = await decodeImage(f), max = +val('o-max'), k = max ? Math.min(1, max / Math.max(b.width, b.height)) : 1, target = +($('o-target')?.value || 0) * 1024;
      let type = outType(f, val('o-fmt'));
      if (target && type === 'image/png') type = 'image/jpeg'; // PNG has no quality setting to turn down
      if (target) { // find the best quality that fits, then shrink the picture if even the lowest won't
        // a JPG/WebP at low quality needs roughly 0.08 bytes per pixel; start from a size that can fit, so one search usually does
        const fitK = Math.min(1, Math.sqrt(target / (.08 * b.width * k * b.height * k)));
        let c = resample(b, Math.max(1, Math.round(b.width * k * fitK)), Math.max(1, Math.round(b.height * k * fitK))), best = null;
        for (let round = 0; round < 8 && !best; round++) {
          let lo = .3, hi = .95, fit = null;
          for (let i = 0; i < 7; i++) { const q = (lo + hi) / 2, blob = await encodeImage(c, type, q); if (blob.size <= target) { fit = blob; lo = q; } else hi = q; }
          if (!fit) { const low = await encodeImage(c, type, .3); if (low.size <= target) fit = low; }
          if (fit) best = fit; else c = resample(c, Math.max(1, Math.round(c.width * .8)), Math.max(1, Math.round(c.height * .8)));
        }
        if (!best) throw new UserError(`${f.name} can't get under ${kb(target)} without becoming unrecognisable.`);
        saveImage(best, f, '-compressed');
        return `${kb(f.size)} → ${kb(best.size)}, under ${kb(target)}`;
      }
      const blob = await encodeImage(resample(b, Math.round(b.width * k), Math.round(b.height * k)), type, val('o-q') / 100);
      if (blob.size >= f.size && k === 1 && blob.type === f.type) throw new UserError(`${f.name} is already compact: compressing it would make it bigger. Try a lower quality or WebP.`);
      saveImage(blob, f, '-compressed');
      return `${kb(f.size)} → ${kb(blob.size)}${blob.size < f.size ? `, ${pct(f.size, blob.size)} smaller` : ''}`;
    },
  },
  imgconvert: {
    group: 'image', name: 'Convert image', icon: 'convert', keys: 'convert change format png jpg jpeg webp gif bmp',
    desc: 'Convert images between JPG, PNG and WebP.',
    accept: IMG, batch: true, drop: 'Drop images here', note: 'Add several to convert them all.', btn: 'Convert',
    options: () => row(sel('o-fmt', 'Convert to', [['jpeg', 'JPG'], ['png', 'PNG'], ['webp', 'WebP']]), qualityField('o-q', 90)) +
      `<label class="field"><span class="field-label">Background for transparent areas (JPG only)</span><input id="o-bg" type="color" value="#ffffff" class="input color-pick"></label>`,
    async run([f]) {
      const type = `image/${val('o-fmt')}`, c = canvasOf(await decodeImage(f));
      const blob = await new Promise(r => (type === 'image/jpeg' ? canvasOf(c, c.width, c.height, val('o-bg')) : c).toBlob(r, type, val('o-q') / 100));
      saveImage(blob, f, '');
      return `Converted to ${(IMG_EXT[blob.type] || 'png').toUpperCase()}`;
    },
  },
  heic2jpg: {
    group: 'image', name: 'HEIC to JPG', icon: 'camera', keys: 'heic heif iphone photo convert jpg jpeg apple',
    desc: 'Turn iPhone HEIC photos into JPGs that open everywhere.',
    accept: '.heic,.heif,image/heic,image/heif', batch: true, drop: 'Drop HEIC photos here', note: '.heic or .heif files. Add several to convert them all.', btn: 'Convert to JPG',
    options: () => row(sel('o-fmt', 'Convert to', [['jpeg', 'JPG'], ['png', 'PNG']]), qualityField('o-q', 90)),
    async run([f]) {
      progress(`Reading ${f.name}`);
      const blob = await encodeImage(canvasOf(await decodeImage(f)), `image/${val('o-fmt')}`, val('o-q') / 100);
      saveImage(blob, f, '');
      return 'Converted';
    },
  },
  removebg: {
    group: 'image', also: ['ai'], name: 'Remove background', icon: 'cutout', keys: 'remove background cutout transparent png ai erase backdrop subject product',
    desc: 'Cut out the subject of a photo as a transparent PNG, with an AI model on your device.',
    accept: IMG, drop: 'Drop a photo here', note: 'JPG, PNG, WebP, HEIC…', btn: 'Remove background', ai: 'device',
    options: () => row(sel('o-bgmode', 'New background', [['none', 'Transparent'], ['blur', 'The original, blurred (portrait look)'], ['#ffffff', 'White'], ['#000000', 'Black'], ['custom', 'A colour…']]),
      `<label class="field hidden" id="o-bgc-box"><span class="field-label">Colour</span><input id="o-bgc" type="color" value="#2fe0d0" class="input color-pick"></label>`) +
      `<div id="o-out"></div>` + hint('The first time, this downloads an open-source AI model (ormbg: 88 MB with a GPU, 44 MB without) and keeps it in your browser. Your photo never leaves your device.'),
    afterOptions() { $('o-bgmode').onchange = () => $('o-bgc-box').classList.toggle('hidden', val('o-bgmode') !== 'custom'); },
    async run([f]) {
      const src = await decodeImage(f), k = Math.min(1, 4096 / Math.max(src.width, src.height)), c = resample(src, Math.round(src.width * k), Math.round(src.height * k));
      let out = await removeBackground(c);
      const mode = val('o-bgmode'), bg = mode === 'custom' ? val('o-bgc') : mode;
      if (mode === 'blur') { // shrink and grow the original for a soft blur that works in every browser, then put the subject back
        const soft = canvasOf(resample(c, Math.max(1, Math.round(c.width / 24)), Math.max(1, Math.round(c.height / 24))), c.width, c.height);
        soft.getContext('2d').drawImage(out, 0, 0);
        out = soft;
      } else if (bg !== 'none') out = canvasOf(out, out.width, out.height, bg);
      $('o-out').replaceChildren(compareView(c, out));
      saveImage(await encodeImage(out, mode === 'blur' ? 'image/jpeg' : 'image/png', .92), f, mode === 'blur' ? '-portrait' : '-cutout');
      return 'Background removed';
    },
  },
  upscale: {
    group: 'ai', also: ['image'], name: 'AI image upscaler', icon: 'upscale', keys: 'upscale enlarge super resolution enhance bigger sharper 2x 4x 8x ai',
    desc: 'Enlarge images 2×, 4× or 8× with an AI model that adds real detail, not blur.',
    accept: IMG, drop: 'Drop an image here', note: 'Works best on small images, up to about 1000 px.', btn: 'Upscale', ai: 'device',
    options: () => row(sel('o-scale', 'Enlarge', [['2', '2×'], ['4', '4×'], ['8', '8× (4× AI, then smooth 2×)']]), sel('o-fmt', 'Save as', [['png', 'PNG'], ['jpeg', 'JPG'], ['webp', 'WebP']])) +
      `<div id="o-out"></div>` + hint('Uses Swin2SR, an open-source super-resolution model trained on real photos (54 MB with a GPU, 19 MB without, downloaded once). It works through the picture in small tiles: a few seconds per tile with a GPU (WebGPU), much longer without one.'),
    async run([f]) {
      const scale = +val('o-scale'), { src, cur } = await aiEnlarge(await decodeImage(f), scale);
      const preview = resample(src, Math.min(cur.width, 1600), Math.min(cur.width, 1600) * src.height / src.width);
      $('o-out').replaceChildren(compareView(preview, resample(cur, preview.width, preview.height)));
      saveImage(await encodeImage(cur, `image/${val('o-fmt')}`, .92), f, `-${scale}x`);
      return `Upscaled to ${cur.width} × ${cur.height}`;
    },
  },
  enhance: {
    group: 'image', also: ['ai'], name: 'Image enhancer', icon: 'enhance', keys: 'enhance upscale enlarge bigger resolution improve fix photo brightness contrast sharpen denoise noise colour color auto correct old ai',
    desc: 'Fix dull, dark or noisy photos in one click, fine-tune light, colour and sharpness, and enlarge them 2× or 4× with AI.', wide: true,
    accept: IMG, drop: 'Drop a photo here', note: 'JPG, PNG, WebP, HEIC…', btn: 'Save image', ai: 'device',
    options: () => `<div class="row" id="o-presets" role="group" aria-label="Looks">${[['none', 'Natural'], ['vivid', 'Vivid'], ['warm', 'Warm'], ['cool', 'Cool'], ['bw', 'Black & white'], ['doc', 'Document scan'], ['old', 'Old photo']].map(([k, l]) => `<button type="button" class="chip" data-p="${k}" aria-pressed="${k === 'none'}">${l}</button>`).join('')}<input type="hidden" id="o-preset-k" value="none"></div>
      ${check('o-auto', 'Automatic levels and colour balance')}
      <div class="sliders">${ENHANCE_SLIDERS.map(([k, label, min, max]) => `<label class="field"><span class="field-label">${label} <b class="mono" id="o-${k}-v">0</b></span><input id="o-${k}" type="range" min="${min}" max="${max}" value="0"></label>`).join('')}</div>
      <div class="row"><button type="button" class="chip" id="o-reset">${icon('rotate-cw')}Reset</button></div>
      ${sel('o-enlarge', 'Enlarge when saving', [['1', 'Keep the size'], ['2', '2× larger, with AI upscaling'], ['4', '4× larger, with AI upscaling']])}
      <div id="o-out"></div>${hint('Light, colour and sharpness use classic image processing on your device and don’t invent detail. Enlarging uses the same AI model as the AI image upscaler (Swin2SR, downloaded once), which adds real detail.')}`,
    async ready([f]) {
      const b = await decodeImage(f), small = resample(b, Math.min(b.width, 900), Math.min(b.width, 900) * b.height / b.width);
      let queued = false;
      const redraw = () => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => {
          queued = false;
          ENHANCE_SLIDERS.forEach(([k]) => { $(`o-${k}-v`).textContent = val(`o-${k}`); });
          $('o-out').replaceChildren(compareView(small, enhance(small, enhanceSettings())));
        });
      };
      $('tool-options').querySelector('.sliders').oninput = redraw;
      $('o-auto').onchange = redraw;
      $('o-reset').onclick = () => { ENHANCE_SLIDERS.forEach(([k]) => { $(`o-${k}`).value = 0; }); $('o-auto').checked = true; $('o-preset-k').value = 'none'; $('o-presets').querySelectorAll('[data-p]').forEach(b => b.setAttribute('aria-pressed', b.dataset.p === 'none')); redraw(); };
      $('o-presets').onclick = e => {
        const b = e.target.closest('[data-p]');
        if (!b) return;
        $('o-preset-k').value = b.dataset.p;
        $('o-presets').querySelectorAll('[data-p]').forEach(x => x.setAttribute('aria-pressed', x === b));
        const p = ENHANCE_PRESETS[b.dataset.p];
        ENHANCE_SLIDERS.forEach(([k]) => { $(`o-${k}`).value = p[k] || 0; });
        $('o-auto').checked = true;
        redraw();
      };
      redraw();
    },
    async run([f]) {
      progress('Enhancing');
      let out = enhance(canvasOf(await decodeImage(f)), enhanceSettings());
      const scale = +($('o-enlarge')?.value || 1);
      if (scale > 1) out = (await aiEnlarge(out, scale)).cur;
      saveImage(await encodeImage(out, outType(f, 'same'), .92), f, scale > 1 ? `-enhanced-${scale}x` : '-enhanced');
      return scale > 1 ? `Enhanced and enlarged to ${out.width} × ${out.height}` : 'Enhanced image saved';
    },
  },
});
SUGGEST.image = ['removebg', 'imgcompress', 'imgresize', 'imgcrop', 'enhance', 'upscale', 'pdfmeta', 'imgconvert', 'jpg2pdf', 'ocr'];
SUGGEST.pdf.push('pdfmeta', 'pdfclean');

// Everything a PDF's metadata says, as one plain object.
async function readMeta(f) {
  await need('pdflib');
  const bytes = new Uint8Array(await f.arrayBuffer()), head = new TextDecoder('latin1').decode(bytes.slice(0, 1024));
  const doc = await PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false }).catch(() => { throw new UserError(`${f.name} couldn't be read.`); });
  const { PDFName } = PDFLib, cat = doc.catalog, sizes = new Map();
  let pages = 0;
  try {
    for (const p of doc.getPages()) {
      pages++;
      const { width, height } = p.getSize(), key = `${Math.round(width)} × ${Math.round(height)} pt`;
      const name = [[595, 842, 'A4'], [612, 792, 'US Letter'], [612, 1008, 'US Legal'], [420, 595, 'A5'], [842, 1191, 'A3']].find(([w, h]) => Math.abs(Math.min(width, height) - w) < 3 && Math.abs(Math.max(width, height) - h) < 3);
      sizes.set(key + (name ? ` (${name[2]}${width > height ? ', landscape' : ''})` : ''), 1);
    }
  } catch { pages = doc.getPageCount(); }
  let fields = 0;
  try { fields = doc.getForm().getFields().length; } catch { /* no form */ }
  const get = fn => { try { return fn() ?? null; } catch { return null; } };
  return {
    File: f.name, 'File size': kb(f.size), Title: get(() => doc.getTitle()), Author: get(() => doc.getAuthor()), Subject: get(() => doc.getSubject()),
    Keywords: get(() => doc.getKeywords()), Creator: get(() => doc.getCreator()), Producer: get(() => doc.getProducer()),
    Created: get(() => doc.getCreationDate()), Modified: get(() => doc.getModificationDate()),
    'PDF version': cat.get(PDFName.of('Version'))?.toString().replace('/', '') || head.match(/%PDF-(\d\.\d)/)?.[1] || null,
    Pages: pages, 'Page sizes': [...sizes.keys()], Encrypted: doc.isEncrypted, 'Form fields': fields,
    'XMP metadata': cat.has(PDFName.of('Metadata')), Tagged: cat.has(PDFName.of('MarkInfo')),
    'Has attachments': !!get(() => cat.lookup(PDFName.of('Names'))?.has(PDFName.of('EmbeddedFiles'))),
    'Has JavaScript': !!get(() => cat.lookup(PDFName.of('Names'))?.has(PDFName.of('JavaScript'))) || cat.has(PDFName.of('OpenAction')),
  };
}

/* ---------- View metadata: every kind of detail a PDF or photo carries, grouped, with where a photo was taken ---------- */
const MT_ICON = { File: 'file-text', 'Document details': 'info', 'XMP (extended details)': 'stack', Structure: 'layout-grid', Fonts: 'type', Pictures: 'image', Annotations: 'chat',
  Attachments: 'file-up', JavaScript: 'bolt', Camera: 'camera', 'How it was taken': 'enhance', Location: 'compass', Dates: 'text-cursor-input', 'Software and author': 'edit', 'Colour profile': 'sparkles' };
const mtVal = v => v == null || v === '' ? '—' : v instanceof Date ? (isNaN(v) ? '—' : v.toLocaleString()) : Array.isArray(v) ? v.map(mtVal).join(', ')
  : ArrayBuffer.isView(v) ? `${v.byteLength} bytes of data` : typeof v === 'object' ? Object.entries(v).map(([k, x]) => `${k}: ${mtVal(x)}`).join(' · ') : v === true ? 'Yes' : v === false ? 'No' : String(v);
const mtRows = o => !o ? '' : Object.entries(o).filter(([, v]) => v != null && v !== '' && !(Array.isArray(v) && !v.length)).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(mtVal(v))}</dd></div>`).join('');
function metaView(m, f) {
  const sec = (title, rows, extra = '') => rows ? `<section class="mt-sec"><h3>${icon(MT_ICON[title] || 'info')}${esc(title)}</h3>${extra}<dl class="meta-table">${rows}</dl></section>` : '';
  let html = '';
  if (m.findings?.length) html += `<div class="mt-flags">${m.findings.map(([level, text]) => `<span class="mt-flag ${level}">${icon(level === 'warn' ? 'eye' : 'check')}${esc(text)}</span>`).join('')}</div>`;
  if (m.Location) {
    const { latitude: la, longitude: lo } = m.Location, at = `${la.toFixed(6)}, ${lo.toFixed(6)}`;
    html += `<section class="mt-sec mt-loc"><h3>${icon('compass')}Where it was taken</h3>
      <p class="mt-where"><b class="mono">${esc(at)}</b>${m.Location.Altitude != null ? ` <span class="hint">· ${esc(mtVal(m.Location.Altitude))} above sea level</span>` : ''}</p>
      <p class="hint">Anyone you send this photo to can see this. The map opens on openstreetmap.org, only if you click it.</p>
      <div class="row"><a class="chip" href="https://www.openstreetmap.org/?mlat=${la}&mlon=${lo}#map=16/${la}/${lo}" target="_blank" rel="noopener noreferrer">${icon('open')}Open on a map</a>
        <button type="button" class="chip" data-mt="copy" data-v="${esc(at)}">${icon('copy')}Copy coordinates</button>
        <button type="button" class="chip" data-mt="strip">${icon('broom')}Save a copy without location or metadata</button></div>
      <dl class="meta-table">${mtRows(m.Location)}</dl></section>`;
  }
  for (const [title, rows] of Object.entries(m.sections || {})) html += sec(title, mtRows(rows));
  if (m.kind === 'image' && !m.Location) html += `<div class="row"><button type="button" class="chip" data-mt="strip">${icon('broom')}Save a copy without any metadata</button></div>`;
  if (m.kind === 'pdf') html += `<div class="row"><button type="button" class="chip" data-mt="pdfclean">${icon('broom')}Remove this PDF’s metadata</button></div>`;
  for (const [title, obj] of Object.entries(m.raw || {})) {
    if (!obj) continue;
    const rows = mtRows(obj);
    if (rows) html += `<details class="mt-raw"><summary>${icon('stack')}All ${esc(title)} tags <span class="mono">${Object.keys(obj).length}</span></summary><dl class="meta-table">${rows}</dl></details>`;
  }
  if (m.xmpText) html += `<details class="mt-raw"><summary>${icon('file-text')}Raw XMP <span class="mono">${kb(m.xmpText.length)}</span></summary><pre class="mt-pre">${esc(m.xmpText.slice(0, 20000))}</pre></details>`;
  return html || `<p class="hint">No details found.</p>`;
}
// XMP is XML: every leaf element and attribute becomes "prefix:name: value".
function xmpPairs(text) {
  const out = {}, doc = new DOMParser().parseFromString(text.replace(/^[^<]*/, ''), 'application/xml');
  if (doc.querySelector('parsererror')) return out;
  const walk = el => {
    for (const a of el.attributes || []) if (!/^(xmlns|rdf:about|xml:)/.test(a.name)) out[a.name] = a.value;
    const kids = [...el.children];
    if (!kids.length && el.textContent.trim() && el.prefix !== 'rdf') out[el.tagName] = el.textContent.trim();
    else if (kids.length && kids.every(k => k.tagName === 'rdf:li' || k.localName === 'Seq' || k.localName === 'Alt' || k.localName === 'Bag')) {
      const vals = [...el.querySelectorAll('li')].map(li => li.textContent.trim()).filter(Boolean);
      if (vals.length) { out[el.tagName] = vals.join(', '); return; }
    }
    kids.forEach(walk);
  };
  walk(doc.documentElement);
  return out;
}
async function inspectPdf(f) {
  await need('pdflib');
  const flat = await readMeta(f), bytes = new Uint8Array(await f.arrayBuffer());
  const doc = await PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  const { PDFName, PDFDict, PDFRawStream, PDFStream, PDFArray } = PDFLib, ctx = doc.context, N = PDFName.of, cat = doc.catalog;
  const str = v => v?.decodeText?.() ?? v?.asString?.() ?? v?.toString?.().replace(/^\//, '') ?? null;
  // every key in the document info, including custom ones apps add
  const info = {}, infoDict = ctx.lookup(ctx.trailerInfo.Info);
  if (infoDict instanceof PDFDict) for (const [k, v] of infoDict.entries()) { const key = k.toString().slice(1); let val = str(ctx.lookup(v) || v); if (/Date$/.test(key) && /^D:/.test(val || '')) { const d = PDFLib.PDFString?.of?.(val)?.decodeDate?.(); val = d && !isNaN(d) ? d : val; } info[{ CreationDate: 'Created', ModDate: 'Modified', Creator: 'Made with', Producer: 'Converted to PDF by', Trapped: 'Trapped (print prep)' }[key] || key] = val; }
  // XMP, fonts, pictures and attachments, from the objects themselves
  let xmpText = null;
  const fonts = new Map(), pics = [];
  for (const [, obj] of ctx.enumerateIndirectObjects()) {
    const dict = obj instanceof PDFDict ? obj : obj instanceof PDFRawStream || obj instanceof PDFStream ? obj.dict : null;
    if (!dict) continue;
    const type = dict.get(N('Type'))?.toString(), sub = dict.get(N('Subtype'))?.toString();
    if (type === '/Metadata' && sub === '/XML' && !xmpText) { try { xmpText = new TextDecoder().decode(PDFLib.decodePDFRawStream ? PDFLib.decodePDFRawStream(obj).decode() : obj.getContents()); } catch { try { xmpText = new TextDecoder().decode(obj.getContents()); } catch { /* compressed oddly */ } } }
    if (type === '/Font' && dict.get(N('BaseFont'))) {
      const name = dict.get(N('BaseFont')).toString().slice(1).replace(/^[A-Z]{6}\+/, ''), fd = ctx.lookup(dict.get(N('FontDescriptor')));
      const embedded = fd instanceof PDFDict && ['FontFile', 'FontFile2', 'FontFile3'].some(k => fd.has(N(k)));
      if (!fonts.has(name) || embedded) fonts.set(name, `${(sub || '').slice(1)}${embedded ? ', embedded' : ', not embedded'}`);
    }
    if (sub === '/Image' && dict.get(N('Width'))) pics.push(`${dict.get(N('Width'))} × ${dict.get(N('Height'))}`);
  }
  const annots = {};
  let links = 0;
  for (const page of doc.getPages()) {
    const arr = page.node.lookup(N('Annots'));
    if (!(arr instanceof PDFArray)) continue;
    for (const r of arr.asArray()) { const t = ctx.lookup(r)?.get?.(N('Subtype'))?.toString().slice(1) || 'Other'; if (t === 'Link') links++; else annots[t] = (annots[t] || 0) + 1; }
  }
  const names = ctx.lookup(cat.get(N('Names'))), files = [], scripts = [];
  const leafNames = (tree, into) => { // a name tree's entries, as [name, value] pairs
    if (!(tree instanceof PDFDict)) return;
    const pairs = ctx.lookup(tree.get(N('Names')));
    if (pairs instanceof PDFArray) for (let i = 0; i < pairs.size(); i += 2) into.push([str(ctx.lookup(pairs.get(i))), ctx.lookup(pairs.get(i + 1))]);
    const kids = ctx.lookup(tree.get(N('Kids')));
    if (kids instanceof PDFArray) kids.asArray().forEach(k => leafNames(ctx.lookup(k), into));
  };
  if (names instanceof PDFDict) { leafNames(ctx.lookup(names.get(N('EmbeddedFiles'))), files); leafNames(ctx.lookup(names.get(N('JavaScript'))), scripts); }
  const outline = ctx.lookup(cat.get(N('Outlines'))), ocp = ctx.lookup(cat.get(N('OCProperties')));
  const layers = ocp instanceof PDFDict ? (ctx.lookup(ocp.get(N('OCGs')))?.asArray?.() || []).map(r => str(ctx.lookup(r)?.get?.(N('Name')))).filter(Boolean) : [];
  const head = new TextDecoder('latin1').decode(bytes.slice(0, 1200));
  const findings = [];
  if (info.Author) findings.push(['warn', `Author: ${info.Author}`]);
  if (files.length) findings.push(['warn', `${plural(files.length, 'attached file')}`]);
  if (scripts.length || cat.has(N('OpenAction'))) findings.push(['warn', 'Contains JavaScript or an action that runs on opening']);
  if (Object.keys(annots).length) findings.push(['warn', `${plural(Object.values(annots).reduce((a, b) => a + b, 0), 'comment or mark')}`]);
  if (!findings.length) findings.push(['ok', 'No author, attachments, scripts or comments']);
  const xmp = xmpText ? xmpPairs(xmpText) : {};
  return {
    kind: 'pdf', findings, xmpText,
    sections: {
      File: { Name: f.name, Size: kb(f.size), 'Last changed on this device': f.lastModified ? new Date(f.lastModified) : null, 'PDF version': flat['PDF version'], 'Fast web view (linearized)': /\/Linearized/.test(head) },
      'Document details': info,
      'XMP (extended details)': Object.fromEntries(Object.entries(xmp).filter(([k]) => /^(dc|xmp|pdf|xmpMM|photoshop|pdfx|xmpRights):/.test(k)).slice(0, 40)),
      Structure: { Pages: flat.Pages, 'Page sizes': flat['Page sizes'], Encrypted: flat.Encrypted, 'Tagged for accessibility': flat.Tagged, 'Form fields': flat['Form fields'], Bookmarks: outline instanceof PDFDict ? 'Yes' : 'No', Layers: layers, Links: links },
      Fonts: Object.fromEntries([...fonts].slice(0, 60)),
      Pictures: pics.length ? { Count: pics.length, Sizes: [...new Set(pics)].slice(0, 12) } : null,
      Annotations: annots,
      Attachments: Object.fromEntries(files.map(([n, spec]) => { const ef = ctx.lookup(spec?.get?.(N('EF'))), st = ctx.lookup(ef?.get?.(N('F'))); const size = ctx.lookup(st?.dict?.get?.(N('Params')))?.get?.(N('Size')); return [n || 'Unnamed', size ? kb(+size.toString()) : 'attached']; })),
      JavaScript: scripts.length ? Object.fromEntries(scripts.map(([n]) => [n || 'Script', 'Runs inside the PDF viewer'])) : null,
    },
    raw: { XMP: xmp },
  };
}
async function inspectImage(f) {
  await need('exifr');
  const opts = { tiff: true, ifd0: true, ifd1: false, exif: true, gps: true, interop: false, xmp: true, iptc: true, icc: true, jfif: true, ihdr: true, makerNote: false, userComment: true, translateValues: true, reviveValues: true, sanitize: true, mergeOutput: false };
  const [all, gps, bmp] = await Promise.all([exifr.parse(f, opts).catch(() => null), exifr.gps(f).catch(() => null), decodeImage(f).catch(() => null)]);
  const d = all || {}, ifd0 = d.ifd0 || {}, exif = d.exif || {}, g = d.gps || {};
  const findings = [];
  if (gps?.latitude != null) findings.push(['warn', 'Shows where it was taken']);
  if (ifd0.Make || ifd0.Model) findings.push(['warn', `Names the camera: ${[ifd0.Make, ifd0.Model].filter(Boolean).join(' ')}`]);
  if (ifd0.Artist || d.iptc?.Byline || d.xmp?.creator) findings.push(['warn', 'Names a person']);
  if (exif.DateTimeOriginal) findings.push(['warn', 'Says when it was taken']);
  if (!findings.length) findings.push(['ok', 'No location, camera or personal details']);
  const fmtExp = t => t ? (t >= 1 ? `${t} s` : `1/${Math.round(1 / t)} s`) : null;
  return {
    kind: 'image', findings,
    Location: gps?.latitude != null ? { latitude: gps.latitude, longitude: gps.longitude, Latitude: gps.latitude.toFixed(6), Longitude: gps.longitude.toFixed(6), Altitude: g.GPSAltitude != null ? `${Math.round(g.GPSAltitude)} m` : null,
      Direction: g.GPSImgDirection != null ? `${Math.round(g.GPSImgDirection)}°` : null, Speed: g.GPSSpeed ?? null, 'GPS time': g.GPSDateStamp ? `${g.GPSDateStamp} ${Array.isArray(g.GPSTimeStamp) ? g.GPSTimeStamp.join(':') : g.GPSTimeStamp || ''} UTC` : null } : null,
    sections: {
      File: { Name: f.name, Size: kb(f.size), Type: f.type || f.name.split('.').pop().toUpperCase(), Dimensions: bmp ? `${bmp.width} × ${bmp.height} px (${(bmp.width * bmp.height / 1e6).toFixed(1)} MP)` : null, 'Last changed on this device': f.lastModified ? new Date(f.lastModified) : null },
      Camera: { Make: ifd0.Make, Model: ifd0.Model, Lens: exif.LensModel || exif.LensMake, 'Body serial number': exif.BodySerialNumber, 'Lens serial number': exif.LensSerialNumber },
      'How it was taken': { Exposure: fmtExp(exif.ExposureTime), Aperture: exif.FNumber ? `f/${exif.FNumber}` : null, ISO: exif.ISO, 'Focal length': exif.FocalLength ? `${exif.FocalLength} mm${exif.FocalLengthIn35mmFormat ? ` (${exif.FocalLengthIn35mmFormat} mm full-frame)` : ''}` : null,
        Flash: exif.Flash, 'White balance': exif.WhiteBalance, 'Exposure mode': exif.ExposureProgram, Metering: exif.MeteringMode, 'Scene type': exif.SceneCaptureType, Orientation: ifd0.Orientation },
      Dates: { Taken: exif.DateTimeOriginal, Digitized: exif.CreateDate, Modified: ifd0.ModifyDate, 'Time zone': exif.OffsetTimeOriginal },
      'Software and author': { Software: ifd0.Software, Artist: ifd0.Artist, Copyright: ifd0.Copyright, 'Edited with': d.xmp?.CreatorTool, Creator: d.xmp?.creator, Caption: d.iptc?.Caption || ifd0.ImageDescription, Keywords: d.iptc?.Keywords, 'Comment': exif.UserComment },
      'Colour profile': d.icc ? { Profile: d.icc.ProfileDescription, 'Colour space': d.icc.ColorSpaceData, Made: d.icc.ProfileCreator } : null,
    },
    raw: { EXIF: { ...ifd0, ...exif }, GPS: g, XMP: d.xmp || {}, IPTC: d.iptc || {}, 'Colour profile (ICC)': d.icc || {}, 'PNG header': d.ihdr || {}, JFIF: d.jfif || {} },
  };
}
