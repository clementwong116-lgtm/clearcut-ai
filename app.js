// ClearCut AI — High-Accuracy Client-Side AI Background Remover
// Multi-engine (ORMBG / BEN2 / RMBG-1.4) + WebGPU + Color Decontamination + Manual Touch-Up Brush

const worker = new Worker('./worker.js', { type: 'module' });
const vectorWorker = new Worker('./vector-worker.js', { type: 'module' });

const state = {
  items: [], // { id, name, file, objectUrl, img, width, height, aiMask, maskData, undoStack, crop, vectorSvg, vectorImg, vectorUrl, vectorMeta, vectorBusy, status, durationMs, engineLabel, error }
  activeId: null,
  viewMode: 'compare', // 'compare' | 'result' | 'original' | 'brush' | 'crop'
  splitPercent: 50,
  modelReady: false,
  aiEngine: 'rmbg-fp32', // 'rmbg-fp32' | 'modnet-fp32' | 'ben2-fp16'
  bg: {
    type: 'transparent', // 'transparent' | 'color' | 'gradient' | 'image'
    value: null,
    image: null,
  },
  styleMode: 'none', // 'none' | 'lineart' | 'vector'
  lineart: {
    thickness: 3, // 1..10
    intensity: 62, // 10..100
    binary: false,
    transparentWhite: false,
  },
  vector: {
    style: 'color', // 'color' | 'lineart-svg' | 'silhouette'
    colors: 12, // 2..24
    smoothness: 2, // 1..5
  },
  decontamStrength: 65, // 0..100
  edgeStrength: 0, // -40..40
  edgeSmooth: 0, // 0..6
  brushMode: 'restore', // 'restore' | 'erase'
  brushSize: 32, // px in image coordinates
  cropRatio: 'free', // 'free' | '1:1' | '4:3' | '3:4' | '16:9' | '9:16'
  cropDraft: null, // { x, y, w, h } in original image pixels
  exportFormat: 'image/png',
};

// Offscreen reusable canvases for fast compositing
const cutoutCanvas = document.createElement('canvas');
const cutoutCtx = cutoutCanvas.getContext('2d', { willReadFrequently: true });
const smoothMaskCanvas = document.createElement('canvas');
const smoothMaskCtx = smoothMaskCanvas.getContext('2d');

// DOM refs
const els = {
  uploadStage: document.getElementById('uploadStage'),
  workspace: document.getElementById('workspace'),
  dropzone: document.getElementById('dropzone'),
  fileInput: document.getElementById('fileInput'),
  browseBtn: document.getElementById('browseBtn'),
  sampleBtn: document.getElementById('sampleBtn'),
  topUploadBtn: document.getElementById('topUploadBtn'),
  filmstripAddBtn: document.getElementById('filmstripAddBtn'),
  filmstripList: document.getElementById('filmstripList'),

  modelStatusDot: document.getElementById('modelStatusDot'),
  modelStatusText: document.getElementById('modelStatusText'),
  devicePill: document.getElementById('devicePill'),

  compareStage: document.getElementById('compareStage'),
  originalCanvas: document.getElementById('originalCanvas'),
  resultCanvas: document.getElementById('resultCanvas'),
  originalOverlay: document.getElementById('originalOverlay'),
  splitHandle: document.getElementById('splitHandle'),
  brushCursor: document.getElementById('brushCursor'),
  cropOverlay: document.getElementById('cropOverlay'),
  cropBox: document.getElementById('cropBox'),
  cropDimsBadge: document.getElementById('cropDimsBadge'),
  tagLeft: document.getElementById('tagLeft'),
  tagRight: document.getElementById('tagRight'),
  imageMetaInfo: document.getElementById('imageMetaInfo'),

  brushToolbar: document.getElementById('brushToolbar'),
  brushRestoreBtn: document.getElementById('brushRestoreBtn'),
  brushEraseBtn: document.getElementById('brushEraseBtn'),
  brushSizeSlider: document.getElementById('brushSizeSlider'),
  brushSizeVal: document.getElementById('brushSizeVal'),
  undoBrushBtn: document.getElementById('undoBrushBtn'),
  resetBrushBtn: document.getElementById('resetBrushBtn'),

  cropToolbar: document.getElementById('cropToolbar'),
  ratioBtns: document.querySelectorAll('.ratio-btn'),
  autoCropBtn: document.getElementById('autoCropBtn'),
  resetCropBtn: document.getElementById('resetCropBtn'),
  applyCropBtn: document.getElementById('applyCropBtn'),

  processingOverlay: document.getElementById('processingOverlay'),
  processingTitle: document.getElementById('processingTitle'),
  processingDesc: document.getElementById('processingDesc'),
  progressTrack: document.getElementById('progressTrack'),
  progressBar: document.getElementById('progressBar'),
  progressMeta: document.getElementById('progressMeta'),

  modeBtns: document.querySelectorAll('.seg-btn'),
  engineRadios: document.querySelectorAll('input[name="aiEngine"]'),
  bgTabs: document.querySelectorAll('.bg-tab[data-bgtab]'),
  bgTabContents: document.querySelectorAll('.bg-tab-content'),
  swatches: document.querySelectorAll('.swatch[data-bg-type]'),
  customColorInput: document.getElementById('customColorInput'),
  resetBgBtn: document.getElementById('resetBgBtn'),
  uploadBgImageBtn: document.getElementById('uploadBgImageBtn'),
  bgImageInput: document.getElementById('bgImageInput'),
  bgImageHint: document.getElementById('bgImageHint'),

  decontamSlider: document.getElementById('decontamSlider'),
  decontamVal: document.getElementById('decontamVal'),
  edgeStrengthSlider: document.getElementById('edgeStrengthSlider'),
  edgeStrengthVal: document.getElementById('edgeStrengthVal'),
  edgeSmoothSlider: document.getElementById('edgeSmoothSlider'),
  edgeSmoothVal: document.getElementById('edgeSmoothVal'),
  resetEdgeBtn: document.getElementById('resetEdgeBtn'),

  styleTabs: document.querySelectorAll('.style-tab'),
  resetStyleBtn: document.getElementById('resetStyleBtn'),
  panelLineart: document.getElementById('panelLineart'),
  panelVector: document.getElementById('panelVector'),
  lineThicknessSlider: document.getElementById('lineThicknessSlider'),
  lineThicknessVal: document.getElementById('lineThicknessVal'),
  lineIntensitySlider: document.getElementById('lineIntensitySlider'),
  lineIntensityVal: document.getElementById('lineIntensityVal'),
  lineBinaryToggle: document.getElementById('lineBinaryToggle'),
  lineTransparentToggle: document.getElementById('lineTransparentToggle'),
  lineartToVectorBtn: document.getElementById('lineartToVectorBtn'),
  vectorStyleRadios: document.querySelectorAll('input[name="vectorStyle"]'),
  vectorColorsGroup: document.getElementById('vectorColorsGroup'),
  vectorColorsSlider: document.getElementById('vectorColorsSlider'),
  vectorColorsVal: document.getElementById('vectorColorsVal'),
  vectorSmoothSlider: document.getElementById('vectorSmoothSlider'),
  vectorSmoothVal: document.getElementById('vectorSmoothVal'),
  vectorStatusBox: document.getElementById('vectorStatusBox'),
  vectorStatusText: document.getElementById('vectorStatusText'),
  downloadSvgBtn: document.getElementById('downloadSvgBtn'),
  copySvgBtn: document.getElementById('copySvgBtn'),

  formatRadios: document.querySelectorAll('input[name="exportFormat"]'),
  downloadBtn: document.getElementById('downloadBtn'),
  copyBtn: document.getElementById('copyBtn'),
  toast: document.getElementById('toast'),
};

// Toast helper
let toastTimer = null;
function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 3000);
}

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '';
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(1)} MB`;
}

function getActiveItem() {
  return state.items.find((item) => item.id === state.activeId) || null;
}

function updateBrushActionButtons() {
  const item = getActiveItem();
  const hasUndo = Boolean(item && item.undoStack.length > 0);
  els.undoBrushBtn.disabled = !hasUndo;
  els.resetBrushBtn.disabled = !hasUndo;
}

// Worker message handling
worker.addEventListener('message', (event) => {
  const msg = event.data;
  if (!msg) return;

  if (msg.type === 'model-progress') {
    els.modelStatusDot.className = 'status-dot loading';
    els.modelStatusText.textContent = `載入 AI 模型 ${msg.percent}%`;

    const active = getActiveItem();
    if (active && active.status === 'processing') {
      els.processingTitle.textContent = '首次載入高精準 AI 模型';
      els.processingDesc.textContent = '模型下載後會自動快取於瀏覽器，下次開啟免重抓';
      els.progressTrack.hidden = false;
      els.progressBar.style.width = `${msg.percent}%`;
      const sizeStr =
        msg.total > 0 ? `${formatBytes(msg.loaded)} / ${formatBytes(msg.total)}` : '';
      els.progressMeta.textContent = `${msg.percent}% ${sizeStr}`.trim();
    }
  } else if (msg.type === 'model-ready') {
    state.modelReady = true;
    const isGpu = msg.device === 'webgpu';
    els.modelStatusDot.className = 'status-dot ready';
    els.modelStatusText.textContent = `${msg.label} 就緒・${isGpu ? 'WebGPU 加速' : '本機 WASM'}`;
    els.devicePill.textContent = isGpu ? 'WebGPU 加速' : 'WASM 運算';
    els.devicePill.classList.toggle('webgpu', isGpu);
  } else if (msg.type === 'status') {
    if (msg.stage === 'loading-model') {
      els.modelStatusDot.className = 'status-dot loading';
      els.modelStatusText.textContent = '正在載入 AI 模型…';
    }
    const active = getActiveItem();
    if (active && (!msg.id || msg.id === active.id) && active.status === 'processing') {
      els.processingTitle.textContent =
        msg.stage === 'inferring' ? 'AI 正在精準去背中…' : '載入高精準 AI 模型中…';
      els.processingDesc.textContent = msg.message;
      if (msg.stage === 'inferring') {
        els.progressTrack.hidden = true;
        els.progressMeta.textContent = '正在辨識主體輪廓與髮絲細節…';
      }
    }
  } else if (msg.type === 'result') {
    const item = state.items.find((it) => it.id === msg.id);
    if (!item) return;

    const rawMask = new Uint8ClampedArray(msg.maskBuffer);
    item.aiMask = rawMask;
    item.maskData = new Uint8ClampedArray(rawMask);
    item.undoStack = [];
    item.vectorSvg = null;
    item.vectorImg = null;
    item.vectorMeta = null;
    item.status = 'done';
    item.durationMs = msg.durationMs;
    item.engineLabel = `${msg.label} ${msg.device === 'webgpu' ? 'WebGPU' : 'WASM'}`;

    renderFilmstrip();
    if (state.activeId === item.id) {
      renderActiveItem();
      if (state.styleMode === 'vector') {
        scheduleVectorTrace(item, 0);
      }
    }
    showToast(`${msg.label} 去背完成！（耗時 ${(msg.durationMs / 1000).toFixed(1)} 秒）`);
  } else if (msg.type === 'error') {
    const item = state.items.find((it) => it.id === msg.id);
    if (item) {
      item.status = 'error';
      item.error = msg.message;
      renderFilmstrip();
      if (state.activeId === item.id) {
        renderActiveItem();
      }
    }
    showToast(`發生錯誤：${msg.message}`);
  }
});

// Load HTMLImageElement from File/Blob
function loadImageFromBlob(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('無法讀取圖片格式'));
    };
    img.src = url;
  });
}

// Handle incoming files
async function handleFiles(fileList) {
  const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
  if (!files.length) {
    showToast('請選擇圖片檔案（PNG、JPG、WebP）');
    return;
  }

  els.uploadStage.hidden = true;
  els.workspace.hidden = false;
  els.topUploadBtn.hidden = false;

  for (const file of files) {
    try {
      const { img, url } = await loadImageFromBlob(file);
      const id = `img_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const item = {
        id,
        name: file.name || 'image.png',
        file,
        objectUrl: url,
        img,
        width: img.naturalWidth,
        height: img.naturalHeight,
        aiMask: null,
        maskData: null,
        undoStack: [],
        crop: null,
        vectorSvg: null,
        vectorImg: null,
        vectorUrl: null,
        vectorMeta: null,
        vectorBusy: false,
        status: 'processing',
        durationMs: null,
        engineLabel: null,
        error: null,
      };
      state.items.push(item);
      state.activeId = id;
      state.cropDraft = null;
      renderFilmstrip();
      renderActiveItem();

      worker.postMessage({
        type: 'remove-bg',
        id,
        blob: file,
        engine: state.aiEngine,
      });
    } catch (err) {
      showToast(err.message || '圖片讀取失敗');
    }
  }
}

// Render bottom thumbnail strip
function renderFilmstrip() {
  els.filmstripList.innerHTML = '';
  for (const item of state.items) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `thumb-item${item.id === state.activeId ? ' active' : ''}`;
    btn.title = item.name;
    btn.addEventListener('click', () => {
      state.activeId = item.id;
      state.cropDraft = null;
      renderFilmstrip();
      renderActiveItem();
      if (state.styleMode === 'vector' && item.status === 'done' && !item.vectorSvg) {
        scheduleVectorTrace(item, 0);
      }
    });

    const img = document.createElement('img');
    img.src = item.objectUrl;
    img.alt = item.name;
    btn.appendChild(img);

    const badge = document.createElement('span');
    if (item.status === 'done') {
      badge.className = 'thumb-badge';
      badge.textContent = '✓';
    } else if (item.status === 'error') {
      badge.className = 'thumb-badge error';
      badge.textContent = '!';
    } else {
      badge.className = 'thumb-badge pending';
      badge.textContent = '…';
    }
    btn.appendChild(badge);
    els.filmstripList.appendChild(btn);
  }
}

// Parse CSS linear-gradient into canvas gradient
function drawCssGradient(ctx, cssGrad, width, height) {
  const match = cssGrad.match(/linear-gradient\(\s*([\d.]+)deg\s*,\s*(.+)\)/i);
  if (!match) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    return;
  }

  const angleDeg = parseFloat(match[1]);
  const angleRad = ((angleDeg - 90) * Math.PI) / 180;
  const cx = width / 2;
  const cy = height / 2;
  const halfDiag = Math.hypot(width, height) / 2;
  const x0 = cx - Math.cos(angleRad) * halfDiag;
  const y0 = cy - Math.sin(angleRad) * halfDiag;
  const x1 = cx + Math.cos(angleRad) * halfDiag;
  const y1 = cy + Math.sin(angleRad) * halfDiag;

  const grad = ctx.createLinearGradient(x0, y0, x1, y1);
  const stops = match[2].split(',').map((s) => s.trim());
  stops.forEach((stop, idx) => {
    const parts = stop.split(/\s+/);
    const color = parts[0];
    const pos = parts[1] ? parseFloat(parts[1]) / 100 : idx / Math.max(1, stops.length - 1);
    grad.addColorStop(Math.max(0, Math.min(1, pos)), color);
  });

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);
}

// Draw cover-fit background image
function drawCoverImage(ctx, img, width, height) {
  const imgRatio = img.naturalWidth / img.naturalHeight;
  const canvasRatio = width / height;
  let drawW, drawH, offsetX, offsetY;

  if (imgRatio > canvasRatio) {
    drawH = height;
    drawW = height * imgRatio;
    offsetX = (width - drawW) / 2;
    offsetY = 0;
  } else {
    drawW = width;
    drawH = width / imgRatio;
    offsetX = 0;
    offsetY = (height - drawH) / 2;
  }

  ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
}

// Fast Edge Color Decontamination (removes old background color spill / white halos on semi-transparent borders)
const DECONTAM_OFFSETS = [
  [-2, 0], [2, 0], [0, -2], [0, 2],
  [-4, -4], [4, -4], [-4, 4], [4, 4],
  [-6, 0], [6, 0], [0, -6], [0, 6],
  [-10, -5], [10, 5], [-5, 10], [5, -10],
];

function applyColorDecontamination(pixels, alphaArr, width, height, strengthPercent) {
  const strength = Math.max(0, Math.min(1, strengthPercent / 100));
  if (strength <= 0) return;

  // Snapshot original RGB so neighbor reads are never biased by already-modified pixels
  const src = new Uint8ClampedArray(pixels);
  const maxX = width - 1;
  const maxY = height - 1;

  for (let y = 0; y < height; y++) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x++) {
      const pIdx = rowOffset + x;
      const a = alphaArr[pIdx];
      // Only process semi-transparent boundary pixels
      if (a <= 4 || a >= 245) continue;

      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let wSum = 0;

      for (let k = 0; k < DECONTAM_OFFSETS.length; k++) {
        let nx = x + DECONTAM_OFFSETS[k][0];
        let ny = y + DECONTAM_OFFSETS[k][1];
        if (nx < 0) nx = 0;
        else if (nx > maxX) nx = maxX;
        if (ny < 0) ny = 0;
        else if (ny > maxY) ny = maxY;

        const nIdx = ny * width + nx;
        const na = alphaArr[nIdx];
        if (na < 190) continue;

        const normA = na / 255;
        const w = normA * normA * normA;
        const nByte = nIdx * 4;
        rSum += src[nByte] * w;
        gSum += src[nByte + 1] * w;
        bSum += src[nByte + 2] * w;
        wSum += w;
      }

      if (wSum > 0.05) {
        const fgR = rSum / wSum;
        const fgG = gSum / wSum;
        const fgB = bSum / wSum;
        const blend = strength * (1 - a / 255);
        const inv = 1 - blend;
        const byteIdx = pIdx * 4;
        pixels[byteIdx] = Math.round(src[byteIdx] * inv + fgR * blend);
        pixels[byteIdx + 1] = Math.round(src[byteIdx + 1] * inv + fgG * blend);
        pixels[byteIdx + 2] = Math.round(src[byteIdx + 2] * inv + fgB * blend);
      }
    }
  }
}

function getActiveCropRect(item, ignoreCrop = false) {
  if (ignoreCrop || !item.crop) {
    return { x: 0, y: 0, w: item.width, h: item.height };
  }
  const x = Math.max(0, Math.min(item.width - 1, Math.round(item.crop.x)));
  const y = Math.max(0, Math.min(item.height - 1, Math.round(item.crop.y)));
  const w = Math.max(1, Math.min(item.width - x, Math.round(item.crop.w)));
  const h = Math.max(1, Math.min(item.height - y, Math.round(item.crop.h)));
  return { x, y, w, h };
}

// Fast O(1)-per-pixel separable box blur for grayscale Float32Array/Uint8ClampedArray
function boxBlurPass(src, dst, width, height, radius) {
  const temp = new Float32Array(width * height);
  const windowSize = radius * 2 + 1;
  const invWindow = 1 / windowSize;

  // Horizontal pass
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let sum = src[row] * (radius + 1);
    for (let k = 1; k <= radius; k++) {
      sum += src[row + Math.min(width - 1, k)];
    }
    for (let x = 0; x < width; x++) {
      temp[row + x] = sum * invWindow;
      const removeIdx = Math.max(0, x - radius);
      const addIdx = Math.min(width - 1, x + radius + 1);
      sum += src[row + addIdx] - src[row + removeIdx];
    }
  }

  // Vertical pass
  for (let x = 0; x < width; x++) {
    let sum = temp[x] * (radius + 1);
    for (let k = 1; k <= radius; k++) {
      sum += temp[Math.min(height - 1, k) * width + x];
    }
    for (let y = 0; y < height; y++) {
      dst[y * width + x] = sum * invWindow;
      const removeY = Math.max(0, y - radius);
      const addY = Math.min(height - 1, y + radius + 1);
      sum += temp[addY * width + x] - temp[removeY * width + x];
    }
  }
}

// High-quality B&W Line Art (Gaussian Color Dodge Sketch + Sobel Contour Boost)
function applyLineArtEffect(pixels, alphaArr, width, height, opts) {
  const len = width * height;
  const gray = new Float32Array(len);

  for (let i = 0; i < len; i++) {
    if (alphaArr[i] < 16) {
      gray[i] = 255;
    } else {
      const b = i * 4;
      gray[i] = 0.299 * pixels[b] + 0.587 * pixels[b + 1] + 0.114 * pixels[b + 2];
    }
  }

  // Scale blur radius proportionally with image size so line thickness feels consistent
  const dimScale = Math.max(width, height) / 720;
  const radius = Math.max(1, Math.min(18, Math.round(opts.thickness * dimScale)));

  const blur1 = new Float32Array(len);
  const blurred = new Float32Array(len);
  boxBlurPass(gray, blur1, width, height, radius);
  boxBlurPass(blur1, blurred, width, height, radius);

  const intensity = Math.max(10, Math.min(100, opts.intensity));
  const whiteCut = 252 - (intensity - 10) * 0.34;
  const blackCut = Math.max(0, (intensity - 35) * 1.45);
  const range = Math.max(12, whiteCut - blackCut);
  const gamma = 1 + (intensity - 40) * 0.012;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    const ym1 = Math.max(0, y - 1) * width;
    const yp1 = Math.min(height - 1, y + 1) * width;

    for (let x = 0; x < width; x++) {
      const i = row + x;
      const a = alphaArr[i];
      const b = i * 4;
      if (a === 0) {
        pixels[b + 3] = 0;
        continue;
      }

      // 1. Color dodge sketch
      const g = gray[i];
      const bl = blurred[i];
      const dodge = bl <= 1 ? 0 : Math.min(255, (g * 255) / bl);

      // 2. Gentle 3x3 Sobel contour boost
      const xm1 = Math.max(0, x - 1);
      const xp1 = Math.min(width - 1, x + 1);
      const gx =
        -gray[ym1 + xm1] + gray[ym1 + xp1]
        - 2 * gray[row + xm1] + 2 * gray[row + xp1]
        - gray[yp1 + xm1] + gray[yp1 + xp1];
      const gy =
        -gray[ym1 + xm1] - 2 * gray[ym1 + x] - gray[ym1 + xp1]
        + gray[yp1 + xm1] + 2 * gray[yp1 + x] + gray[yp1 + xp1];
      const grad = Math.min(255, (Math.abs(gx) + Math.abs(gy)) * 0.42);

      let val = Math.min(dodge, 255 - grad * 0.62);

      // 3. Contrast & ink darkness stretch
      let norm = (val - blackCut) / range;
      norm = norm <= 0 ? 0 : norm >= 1 ? 1 : norm;
      if (gamma > 0.2) {
        norm = Math.pow(norm, Math.max(0.45, gamma));
      }
      val = Math.round(norm * 255);

      // 4. Optional crisp comic binarization with smooth anti-aliasing
      if (opts.binary) {
        if (val <= 155) val = 0;
        else if (val >= 205) val = 255;
        else val = Math.round(((val - 155) / 50) * 255);
      }

      if (opts.transparentWhite) {
        const inkAlpha = Math.round(((255 - val) * a) / 255);
        pixels[b] = 17;
        pixels[b + 1] = 24;
        pixels[b + 2] = 39;
        pixels[b + 3] = inkAlpha;
      } else {
        pixels[b] = val;
        pixels[b + 1] = val;
        pixels[b + 2] = val;
        pixels[b + 3] = a;
      }
    }
  }
}

// Render the cutout + style (color / lineart / vector) + chosen background onto resultCanvas
function compositeResult(
  item,
  targetCanvas = els.resultCanvas,
  { forceWhiteForJpeg = false, fastPreview = false, ignoreCrop = false, forceStyle = null } = {}
) {
  const { width: fullW, img, maskData } = item;
  const rect = getActiveCropRect(item, ignoreCrop);
  const { x: cx, y: cy, w: width, h: height } = rect;
  const activeStyle = forceStyle !== null ? forceStyle : state.styleMode;

  targetCanvas.width = width;
  targetCanvas.height = height;
  const ctx = targetCanvas.getContext('2d');
  ctx.clearRect(0, 0, width, height);

  if (!maskData) {
    ctx.drawImage(img, cx, cy, width, height, 0, 0, width, height);
    return;
  }

  // 1. Draw chosen background layer
  if (state.bg.type === 'color' && state.bg.value) {
    ctx.fillStyle = state.bg.value;
    ctx.fillRect(0, 0, width, height);
  } else if (state.bg.type === 'gradient' && state.bg.value) {
    drawCssGradient(ctx, state.bg.value, width, height);
  } else if (state.bg.type === 'image' && state.bg.image) {
    drawCoverImage(ctx, state.bg.image, width, height);
  } else if (forceWhiteForJpeg) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
  }

  // If in Vector mode and traced SVG image is ready (and not editing full uncropped box), draw real SVG!
  if (activeStyle === 'vector' && !ignoreCrop && !fastPreview && item.vectorImg) {
    ctx.drawImage(item.vectorImg, 0, 0, width, height);
    return;
  }

  // 2. Prepare foreground cutout (for cropped region)
  cutoutCanvas.width = width;
  cutoutCanvas.height = height;
  cutoutCtx.clearRect(0, 0, width, height);
  cutoutCtx.drawImage(img, cx, cy, width, height, 0, 0, width, height);

  const imgData = cutoutCtx.getImageData(0, 0, width, height);
  const pixels = imgData.data;

  // Compute adjusted alpha array for cropped region
  const shift = state.edgeStrength; // -40..40
  const contrast = 1 + Math.abs(shift) * 0.015;
  const adjustedAlpha = new Uint8ClampedArray(width * height);

  if (shift === 0 && cx === 0 && cy === 0 && width === fullW && height === item.height) {
    adjustedAlpha.set(maskData);
  } else {
    for (let row = 0; row < height; row++) {
      const srcRowStart = (cy + row) * fullW + cx;
      const dstRowStart = row * width;
      for (let col = 0; col < width; col++) {
        let a = maskData[srcRowStart + col];
        if (shift !== 0) {
          a = (a - 128) * contrast + 128 - shift * 2.2;
          if (a < 0) a = 0;
          else if (a > 255) a = 255;
        }
        adjustedAlpha[dstRowStart + col] = a;
      }
    }
  }

  // Apply B&W Line Art or Color Decontamination
  if (activeStyle === 'lineart') {
    applyLineArtEffect(pixels, adjustedAlpha, width, height, state.lineart);
    cutoutCtx.putImageData(imgData, 0, 0);
  } else {
    if (!fastPreview && state.decontamStrength > 0) {
      applyColorDecontamination(pixels, adjustedAlpha, width, height, state.decontamStrength);
    }

    if (state.edgeSmooth > 0 && !fastPreview) {
      cutoutCtx.putImageData(imgData, 0, 0);

      smoothMaskCanvas.width = width;
      smoothMaskCanvas.height = height;
      const rawMaskImg = smoothMaskCtx.createImageData(width, height);
      const md = rawMaskImg.data;
      for (let i = 0; i < adjustedAlpha.length; i++) {
        md[i * 4 + 3] = adjustedAlpha[i];
      }
      smoothMaskCtx.putImageData(rawMaskImg, 0, 0);

      const tempCanvas = document.createElement('canvas');
      tempCanvas.width = width;
      tempCanvas.height = height;
      const tempCtx = tempCanvas.getContext('2d');
      tempCtx.filter = `blur(${state.edgeSmooth}px)`;
      tempCtx.drawImage(smoothMaskCanvas, 0, 0);

      cutoutCtx.globalCompositeOperation = 'destination-in';
      cutoutCtx.drawImage(tempCanvas, 0, 0);
      cutoutCtx.globalCompositeOperation = 'source-over';
    } else {
      for (let i = 0; i < adjustedAlpha.length; i++) {
        pixels[i * 4 + 3] = adjustedAlpha[i];
      }
      cutoutCtx.putImageData(imgData, 0, 0);
    }
  }

  // 3. Draw foreground over background
  ctx.drawImage(cutoutCanvas, 0, 0);
}

// Render the active item to the workspace
function renderActiveItem() {
  const item = getActiveItem();
  if (!item) return;

  const isCrop = state.viewMode === 'crop';
  const rect = getActiveCropRect(item, isCrop);

  els.originalCanvas.width = rect.w;
  els.originalCanvas.height = rect.h;
  const origCtx = els.originalCanvas.getContext('2d');
  origCtx.clearRect(0, 0, rect.w, rect.h);
  origCtx.drawImage(item.img, rect.x, rect.y, rect.w, rect.h, 0, 0, rect.w, rect.h);

  const outRect = getActiveCropRect(item, false);
  const cropTag = item.crop ? ' 已裁剪' : '';
  const metaParts = [`${item.name} (${outRect.w} × ${outRect.h}${cropTag})`];
  if (item.engineLabel) metaParts.push(item.engineLabel);
  if (item.durationMs) metaParts.push(`${(item.durationMs / 1000).toFixed(1)}s`);
  els.imageMetaInfo.textContent = metaParts.join('・');

  if (item.status === 'processing') {
    els.processingOverlay.hidden = false;
    els.downloadBtn.disabled = true;
    els.copyBtn.disabled = true;
    if (!state.modelReady) {
      els.processingTitle.textContent = '正在載入高精準 AI 模型…';
      els.processingDesc.textContent = '首次使用會下載模型並快取在瀏覽器，之後開啟即可直接使用';
    } else {
      els.processingTitle.textContent = 'AI 正在精準去背中…';
      els.processingDesc.textContent = '正在分析主體輪廓與髮絲細節，請稍候';
      els.progressTrack.hidden = true;
      els.progressMeta.textContent = '';
    }
    compositeResult(item, els.resultCanvas, { ignoreCrop: isCrop });
  } else if (item.status === 'error') {
    els.processingOverlay.hidden = true;
    els.downloadBtn.disabled = true;
    els.copyBtn.disabled = true;
    compositeResult(item, els.resultCanvas, { ignoreCrop: isCrop });
  } else {
    els.processingOverlay.hidden = true;
    els.downloadBtn.disabled = false;
    els.copyBtn.disabled = false;
    compositeResult(item, els.resultCanvas, { ignoreCrop: isCrop });
  }

  updateBrushActionButtons();
  updateVectorStatusUI();
  updateViewModeUI();
  if (isCrop) {
    ensureCropDraft(item);
    syncCropBoxUI();
  }
}

// Update split comparison / view mode / brush / crop UI
function updateViewModeUI() {
  els.modeBtns.forEach((btn) => {
    const isActive = btn.dataset.mode === state.viewMode;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-selected', String(isActive));
  });

  const isBrush = state.viewMode === 'brush';
  const isCrop = state.viewMode === 'crop';
  els.brushToolbar.hidden = !isBrush;
  els.cropToolbar.hidden = !isCrop;
  els.cropOverlay.hidden = !isCrop;
  els.compareStage.classList.toggle('brush-active', isBrush);
  if (!isBrush) {
    els.brushCursor.hidden = true;
  }

  if (state.viewMode === 'compare') {
    els.originalOverlay.hidden = false;
    els.splitHandle.hidden = false;
    els.tagLeft.hidden = false;
    els.tagRight.hidden = false;
    applySplitPosition(state.splitPercent);
  } else if (state.viewMode === 'result' || isBrush || isCrop) {
    els.originalOverlay.hidden = true;
    els.splitHandle.hidden = true;
    els.tagLeft.hidden = true;
    els.tagRight.hidden = true;
  } else if (state.viewMode === 'original') {
    els.originalOverlay.hidden = false;
    els.originalOverlay.style.clipPath = 'inset(0 0% 0 0)';
    els.splitHandle.hidden = true;
    els.tagLeft.hidden = false;
    els.tagRight.hidden = true;
  }
}

function applySplitPosition(percent) {
  const clamped = Math.max(0, Math.min(100, percent));
  state.splitPercent = clamped;
  els.originalOverlay.style.clipPath = `inset(0 ${100 - clamped}% 0 0)`;
  els.splitHandle.style.left = `${clamped}%`;
  els.splitHandle.setAttribute('aria-valuenow', String(Math.round(clamped)));
}

// Manual Brush Painting Logic
let isDraggingSplit = false;
let isBrushing = false;
let lastBrushPt = null;
let brushRafPending = false;

function getImageCoordsFromPointer(clientX, clientY) {
  const item = getActiveItem();
  if (!item) return null;
  const rect = els.resultCanvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  const cropRect = getActiveCropRect(item, state.viewMode === 'crop');
  const x = cropRect.x + ((clientX - rect.left) / rect.width) * cropRect.w;
  const y = cropRect.y + ((clientY - rect.top) / rect.height) * cropRect.h;
  return {
    x,
    y,
    scale: rect.width / cropRect.w,
    localX: clientX - rect.left,
    localY: clientY - rect.top,
  };
}

function updateBrushCursorVisual(clientX, clientY) {
  if (state.viewMode !== 'brush') return;
  const pt = getImageCoordsFromPointer(clientX, clientY);
  if (!pt) return;
  const displayDiameter = Math.max(6, state.brushSize * pt.scale);
  els.brushCursor.style.width = `${displayDiameter}px`;
  els.brushCursor.style.height = `${displayDiameter}px`;
  els.brushCursor.style.left = `${pt.localX}px`;
  els.brushCursor.style.top = `${pt.localY}px`;
  els.brushCursor.classList.toggle('erase', state.brushMode === 'erase');
  els.brushCursor.hidden = false;
}

function dabMask(item, cx, cy) {
  const { width, height, maskData } = item;
  const radius = state.brushSize / 2;
  const innerR = radius * 0.65;
  const r2 = radius * radius;
  const minX = Math.max(0, Math.floor(cx - radius));
  const maxX = Math.min(width - 1, Math.ceil(cx + radius));
  const minY = Math.max(0, Math.floor(cy - radius));
  const maxY = Math.min(height - 1, Math.ceil(cy + radius));
  const isRestore = state.brushMode === 'restore';

  for (let y = minY; y <= maxY; y++) {
    const dy = y - cy;
    const dy2 = dy * dy;
    const row = y * width;
    for (let x = minX; x <= maxX; x++) {
      const dx = x - cx;
      const dist2 = dx * dx + dy2;
      if (dist2 > r2) continue;

      const dist = Math.sqrt(dist2);
      // Soft feather falloff at outer 35% of brush radius
      const weight = dist <= innerR ? 1 : 1 - (dist - innerR) / Math.max(1, radius - innerR);
      const idx = row + x;
      const cur = maskData[idx];
      if (isRestore) {
        const target = Math.round(cur + (255 - cur) * weight);
        if (target > cur) maskData[idx] = target;
      } else {
        const target = Math.round(cur * (1 - weight));
        if (target < cur) maskData[idx] = target;
      }
    }
  }
}

function paintBrushSegment(item, x0, y0, x1, y1) {
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const step = Math.max(1, state.brushSize * 0.18);
  const steps = Math.max(1, Math.ceil(dist / step));
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    dabMask(item, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t);
  }
  if (!brushRafPending) {
    brushRafPending = true;
    requestAnimationFrame(() => {
      brushRafPending = false;
      compositeResult(item, els.resultCanvas, { fastPreview: true });
    });
  }
}

function updateSplitFromClientX(clientX) {
  const rect = els.compareStage.getBoundingClientRect();
  if (rect.width <= 0) return;
  const pct = ((clientX - rect.left) / rect.width) * 100;
  applySplitPosition(pct);
}

els.splitHandle.addEventListener('pointerdown', (e) => {
  if (state.viewMode !== 'compare') return;
  isDraggingSplit = true;
  els.splitHandle.setPointerCapture(e.pointerId);
  updateSplitFromClientX(e.clientX);
});

els.compareStage.addEventListener('pointerdown', (e) => {
  const item = getActiveItem();
  if (!item || item.status !== 'done') return;

  if (state.viewMode === 'compare') {
    isDraggingSplit = true;
    updateSplitFromClientX(e.clientX);
  } else if (state.viewMode === 'brush') {
    const pt = getImageCoordsFromPointer(e.clientX, e.clientY);
    if (!pt) return;
    // Save snapshot for Undo
    item.undoStack.push(new Uint8ClampedArray(item.maskData));
    if (item.undoStack.length > 20) item.undoStack.shift();
    updateBrushActionButtons();

    isBrushing = true;
    lastBrushPt = { x: pt.x, y: pt.y };
    els.compareStage.setPointerCapture(e.pointerId);
    paintBrushSegment(item, pt.x, pt.y, pt.x, pt.y);
  }
});

els.compareStage.addEventListener('pointermove', (e) => {
  if (state.viewMode === 'brush') {
    updateBrushCursorVisual(e.clientX, e.clientY);
  }
});

els.compareStage.addEventListener('pointerleave', () => {
  if (!isBrushing) {
    els.brushCursor.hidden = true;
  }
});

window.addEventListener('pointermove', (e) => {
  if (isDraggingSplit) {
    updateSplitFromClientX(e.clientX);
  } else if (isBrushing) {
    const item = getActiveItem();
    const pt = getImageCoordsFromPointer(e.clientX, e.clientY);
    if (item && pt && lastBrushPt) {
      updateBrushCursorVisual(e.clientX, e.clientY);
      paintBrushSegment(item, lastBrushPt.x, lastBrushPt.y, pt.x, pt.y);
      lastBrushPt = { x: pt.x, y: pt.y };
    }
  }
});

window.addEventListener('pointerup', () => {
  isDraggingSplit = false;
  if (isBrushing) {
    isBrushing = false;
    lastBrushPt = null;
    const item = getActiveItem();
    if (item && item.status === 'done') {
      // Full high-quality re-composite with color decontamination after stroke finishes
      invalidateItemVector(item);
      compositeResult(item);
      if (state.styleMode === 'vector') {
        scheduleVectorTrace(item, 80);
      }
    }
  }
});

els.splitHandle.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowLeft') {
    applySplitPosition(state.splitPercent - 4);
  } else if (e.key === 'ArrowRight') {
    applySplitPosition(state.splitPercent + 4);
  }
});

// Brush controls
els.brushRestoreBtn.addEventListener('click', () => {
  state.brushMode = 'restore';
  els.brushRestoreBtn.classList.add('active');
  els.brushEraseBtn.classList.remove('active');
});

els.brushEraseBtn.addEventListener('click', () => {
  state.brushMode = 'erase';
  els.brushEraseBtn.classList.add('active');
  els.brushRestoreBtn.classList.remove('active');
});

els.brushSizeSlider.addEventListener('input', (e) => {
  state.brushSize = Number(e.target.value);
  els.brushSizeVal.textContent = `${state.brushSize} px`;
});

function undoBrushStroke() {
  const item = getActiveItem();
  if (!item || !item.undoStack.length) return;
  item.maskData = item.undoStack.pop();
  invalidateItemVector(item);
  updateBrushActionButtons();
  compositeResult(item);
  if (state.styleMode === 'vector') scheduleVectorTrace(item, 80);
  showToast('已復原上一筆修補');
}

els.undoBrushBtn.addEventListener('click', undoBrushStroke);

els.resetBrushBtn.addEventListener('click', () => {
  const item = getActiveItem();
  if (!item || !item.aiMask) return;
  item.maskData = new Uint8ClampedArray(item.aiMask);
  item.undoStack = [];
  invalidateItemVector(item);
  updateBrushActionButtons();
  compositeResult(item);
  if (state.styleMode === 'vector') scheduleVectorTrace(item, 80);
  showToast('已重設為 AI 原始去背結果');
});

// Keyboard shortcut: Cmd/Ctrl + Z for Undo in brush mode
window.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
    const item = getActiveItem();
    if (item && item.undoStack.length > 0 && state.viewMode === 'brush') {
      e.preventDefault();
      undoBrushStroke();
    }
  }
});

// Upload triggers
els.browseBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  els.fileInput.click();
});

els.dropzone.addEventListener('click', () => {
  els.fileInput.click();
});

els.dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    els.fileInput.click();
  }
});

els.topUploadBtn.addEventListener('click', () => els.fileInput.click());
els.filmstripAddBtn.addEventListener('click', () => els.fileInput.click());

els.fileInput.addEventListener('change', (e) => {
  if (e.target.files?.length) {
    handleFiles(e.target.files);
    e.target.value = '';
  }
});

// Sample image button (uses real HF portrait/wildlife photo with clean local fallback)
function createFallbackSampleBlob() {
  return new Promise((resolve) => {
    const c = document.createElement('canvas');
    c.width = 800;
    c.height = 600;
    const ctx = c.getContext('2d');
    const bg = ctx.createLinearGradient(0, 0, 800, 600);
    bg.addColorStop(0, '#93c5fd');
    bg.addColorStop(1, '#fcd34d');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 800, 600);
    ctx.fillStyle = '#1f2937';
    ctx.beginPath();
    ctx.roundRect(260, 170, 260, 300, 32);
    ctx.fill();
    ctx.strokeStyle = '#1f2937';
    ctx.lineWidth = 34;
    ctx.beginPath();
    ctx.arc(525, 315, 72, -Math.PI / 2, Math.PI / 2);
    ctx.stroke();
    ctx.fillStyle = '#f97316';
    ctx.beginPath();
    ctx.arc(390, 320, 64, 0, Math.PI * 2);
    ctx.fill();
    c.toBlob((blob) => resolve(blob), 'image/png');
  });
}

els.sampleBtn.addEventListener('click', async (e) => {
  e.stopPropagation();
  const sampleUrls = [
    'https://huggingface.co/datasets/Xenova/transformers.js-docs/resolve/main/woman-with-afro_medium.jpg',
    'https://huggingface.co/datasets/Xenova/transformers.js-docs/resolve/main/lion.jpg',
  ];
  for (const sampleUrl of sampleUrls) {
    try {
      const res = await fetch(sampleUrl, { mode: 'cors' });
      if (!res.ok) continue;
      const blob = await res.blob();
      const fname = sampleUrl.split('/').pop() || 'sample.jpg';
      const file = new File([blob], fname, { type: blob.type || 'image/jpeg' });
      handleFiles([file]);
      return;
    } catch {
      // Try next sample URL
    }
  }
  const blob = await createFallbackSampleBlob();
  const file = new File([blob], 'sample-mug.png', { type: 'image/png' });
  handleFiles([file]);
});

// Global drag & drop
['dragenter', 'dragover'].forEach((ev) => {
  window.addEventListener(ev, (e) => {
    e.preventDefault();
    els.dropzone.classList.add('drag-over');
  });
});

['dragleave', 'drop'].forEach((ev) => {
  window.addEventListener(ev, (e) => {
    e.preventDefault();
    if (ev === 'drop' || e.target === document.documentElement) {
      els.dropzone.classList.remove('drag-over');
    }
  });
});

window.addEventListener('drop', (e) => {
  els.dropzone.classList.remove('drag-over');
  if (e.dataTransfer?.files?.length) {
    handleFiles(e.dataTransfer.files);
  }
});

// Paste from clipboard
window.addEventListener('paste', (e) => {
  const items = e.clipboardData?.items;
  if (!items) return;
  const imageFiles = [];
  for (const item of items) {
    if (item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) imageFiles.push(file);
    }
  }
  if (imageFiles.length) {
    handleFiles(imageFiles);
  }
});

// View mode tabs
els.modeBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    const nextMode = btn.dataset.mode;
    const prevMode = state.viewMode;
    if (nextMode === prevMode) return;
    state.viewMode = nextMode;

    const item = getActiveItem();
    if (nextMode === 'crop' && item) {
      state.cropDraft = item.crop
        ? { ...item.crop }
        : { x: 0, y: 0, w: item.width, h: item.height };
      renderActiveItem();
    } else if (prevMode === 'crop' && item) {
      renderActiveItem();
    } else {
      updateViewModeUI();
    }
  });
});

// ==================== Interactive Crop Logic ====================

function getRatioValue(ratioStr) {
  switch (ratioStr) {
    case '1:1': return 1;
    case '4:3': return 4 / 3;
    case '3:4': return 3 / 4;
    case '16:9': return 16 / 9;
    case '9:16': return 9 / 16;
    default: return null;
  }
}

function ensureCropDraft(item) {
  if (!state.cropDraft) {
    state.cropDraft = item.crop
      ? { ...item.crop }
      : { x: 0, y: 0, w: item.width, h: item.height };
  }
  // Clamp draft to current item dimensions
  const d = state.cropDraft;
  d.w = Math.max(16, Math.min(item.width, d.w));
  d.h = Math.max(16, Math.min(item.height, d.h));
  d.x = Math.max(0, Math.min(item.width - d.w, d.x));
  d.y = Math.max(0, Math.min(item.height - d.h, d.y));
}

function syncCropBoxUI() {
  const item = getActiveItem();
  if (!item || !state.cropDraft) return;
  const d = state.cropDraft;
  const leftPct = (d.x / item.width) * 100;
  const topPct = (d.y / item.height) * 100;
  const widthPct = (d.w / item.width) * 100;
  const heightPct = (d.h / item.height) * 100;

  els.cropBox.style.left = `${leftPct}%`;
  els.cropBox.style.top = `${topPct}%`;
  els.cropBox.style.width = `${widthPct}%`;
  els.cropBox.style.height = `${heightPct}%`;
  els.cropDimsBadge.textContent = `${Math.round(d.w)} × ${Math.round(d.h)} px`;
}

function fitRectToRatioCentered(cx, cy, maxW, maxH, ratio, imgW, imgH) {
  let w = maxW;
  let h = w / ratio;
  if (h > maxH) {
    h = maxH;
    w = h * ratio;
  }
  if (w > imgW) {
    w = imgW;
    h = w / ratio;
  }
  if (h > imgH) {
    h = imgH;
    w = h * ratio;
  }
  const x = Math.max(0, Math.min(imgW - w, cx - w / 2));
  const y = Math.max(0, Math.min(imgH - h, cy - h / 2));
  return { x, y, w, h };
}

function setCropRatioUI(ratioStr) {
  state.cropRatio = ratioStr;
  els.ratioBtns.forEach((b) => b.classList.toggle('active', b.dataset.ratio === ratioStr));
}

els.ratioBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    const item = getActiveItem();
    if (!item) return;
    ensureCropDraft(item);
    const ratioStr = btn.dataset.ratio;
    setCropRatioUI(ratioStr);
    const ratio = getRatioValue(ratioStr);
    if (ratio) {
      const d = state.cropDraft;
      const cx = d.x + d.w / 2;
      const cy = d.y + d.h / 2;
      state.cropDraft = fitRectToRatioCentered(cx, cy, d.w, d.h, ratio, item.width, item.height);
      syncCropBoxUI();
    }
  });
});

// Auto-fit crop box tightly around the AI-segmented subject
els.autoCropBtn.addEventListener('click', () => {
  const item = getActiveItem();
  if (!item || !item.maskData) {
    showToast('請等待 AI 去背完成後再使用「貼合主體」');
    return;
  }

  const { width, height, maskData } = item;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (maskData[row + x] > 20) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    showToast('未偵測到前景主體');
    return;
  }

  const subjW = maxX - minX + 1;
  const subjH = maxY - minY + 1;
  const padX = Math.round(subjW * 0.04);
  const padY = Math.round(subjH * 0.04);

  let x = Math.max(0, minX - padX);
  let y = Math.max(0, minY - padY);
  let w = Math.min(width - x, subjW + padX * 2);
  let h = Math.min(height - y, subjH + padY * 2);

  const ratio = getRatioValue(state.cropRatio);
  if (ratio) {
    const cx = x + w / 2;
    const cy = y + h / 2;
    // Expand the smaller dimension so the entire subject still fits inside the chosen aspect ratio
    let targetW = w;
    let targetH = h;
    if (targetW / targetH > ratio) {
      targetH = targetW / ratio;
    } else {
      targetW = targetH * ratio;
    }
    const fitted = fitRectToRatioCentered(cx, cy, targetW, targetH, ratio, width, height);
    state.cropDraft = fitted;
  } else {
    state.cropDraft = { x, y, w, h };
  }

  syncCropBoxUI();
  showToast(`已自動貼合主體（${Math.round(state.cropDraft.w)} × ${Math.round(state.cropDraft.h)} px）`);
});

els.resetCropBtn.addEventListener('click', () => {
  const item = getActiveItem();
  if (!item) return;
  item.crop = null;
  invalidateItemVector(item);
  setCropRatioUI('free');
  state.cropDraft = { x: 0, y: 0, w: item.width, h: item.height };
  syncCropBoxUI();
  showToast('已重設為完整原圖尺寸');
});

els.applyCropBtn.addEventListener('click', () => {
  const item = getActiveItem();
  if (!item || !state.cropDraft) return;

  const x = Math.max(0, Math.round(state.cropDraft.x));
  const y = Math.max(0, Math.round(state.cropDraft.y));
  const w = Math.max(16, Math.min(item.width - x, Math.round(state.cropDraft.w)));
  const h = Math.max(16, Math.min(item.height - y, Math.round(state.cropDraft.h)));

  if (x === 0 && y === 0 && w === item.width && h === item.height) {
    item.crop = null;
  } else {
    item.crop = { x, y, w, h };
  }

  state.viewMode = 'result';
  invalidateItemVector(item);
  renderActiveItem();
  if (state.styleMode === 'vector') {
    scheduleVectorTrace(item, 40);
  }
  showToast(item.crop ? `已套用裁剪（${w} × ${h} px）` : '已套用完整原圖尺寸');
});

// Crop box drag & 8-handle resize
let cropDrag = null;

els.cropOverlay.addEventListener('pointerdown', (e) => {
  const item = getActiveItem();
  if (!item || state.viewMode !== 'crop') return;
  const target = e.target.closest('[data-crop-action]');
  if (!target) return;

  e.preventDefault();
  e.stopPropagation();
  ensureCropDraft(item);

  const canvasRect = els.resultCanvas.getBoundingClientRect();
  if (canvasRect.width <= 0 || canvasRect.height <= 0) return;

  cropDrag = {
    action: target.dataset.cropAction,
    startX: e.clientX,
    startY: e.clientY,
    startBox: { ...state.cropDraft },
    scaleX: item.width / canvasRect.width,
    scaleY: item.height / canvasRect.height,
    maxW: item.width,
    maxH: item.height,
    minSize: Math.max(24, Math.round(Math.min(item.width, item.height) * 0.05)),
  };
  els.cropOverlay.setPointerCapture(e.pointerId);
});

els.cropOverlay.addEventListener('pointermove', (e) => {
  if (!cropDrag) return;
  const { action, startX, startY, startBox, scaleX, scaleY, maxW, maxH, minSize } = cropDrag;
  const dx = (e.clientX - startX) * scaleX;
  const dy = (e.clientY - startY) * scaleY;
  const ratio = getRatioValue(state.cropRatio);

  if (action === 'move') {
    const nx = Math.max(0, Math.min(maxW - startBox.w, startBox.x + dx));
    const ny = Math.max(0, Math.min(maxH - startBox.h, startBox.y + dy));
    state.cropDraft = { x: nx, y: ny, w: startBox.w, h: startBox.h };
    syncCropBoxUI();
    return;
  }

  let left = startBox.x;
  let top = startBox.y;
  let right = startBox.x + startBox.w;
  let bottom = startBox.y + startBox.h;

  const hasW = action.includes('w');
  const hasE = action.includes('e');
  const hasN = action.includes('n');
  const hasS = action.includes('s');

  if (!ratio) {
    if (hasW) left = Math.max(0, Math.min(right - minSize, left + dx));
    if (hasE) right = Math.min(maxW, Math.max(left + minSize, right + dx));
    if (hasN) top = Math.max(0, Math.min(bottom - minSize, top + dy));
    if (hasS) bottom = Math.min(maxH, Math.max(top + minSize, bottom + dy));
    state.cropDraft = { x: left, y: top, w: right - left, h: bottom - top };
    syncCropBoxUI();
    return;
  }

  // Aspect-ratio-locked resize anchored to the opposite edge/corner
  let newW = startBox.w;
  let newH = startBox.h;

  if ((hasW || hasE) && !(hasN || hasS)) {
    // Pure horizontal edge handle: keep vertical center
    newW = hasE ? startBox.w + dx : startBox.w - dx;
    const maxAvailW = hasE ? maxW - startBox.x : right;
    const maxWByH = maxH * ratio;
    newW = Math.max(minSize, Math.min(newW, maxAvailW, maxWByH));
    newH = newW / ratio;
    const cy = startBox.y + startBox.h / 2;
    top = Math.max(0, Math.min(maxH - newH, cy - newH / 2));
    left = hasE ? startBox.x : right - newW;
  } else if ((hasN || hasS) && !(hasW || hasE)) {
    // Pure vertical edge handle: keep horizontal center
    newH = hasS ? startBox.h + dy : startBox.h - dy;
    const maxAvailH = hasS ? maxH - startBox.y : bottom;
    const maxHByW = maxW / ratio;
    newH = Math.max(minSize, Math.min(newH, maxAvailH, maxHByW));
    newW = newH * ratio;
    const cx = startBox.x + startBox.w / 2;
    left = Math.max(0, Math.min(maxW - newW, cx - newW / 2));
    top = hasS ? startBox.y : bottom - newH;
  } else {
    // Corner handle: anchor opposite corner
    const candW = hasE ? startBox.w + dx : startBox.w - dx;
    const candH = hasS ? startBox.h + dy : startBox.h - dy;
    const maxAvailW = hasE ? maxW - startBox.x : right;
    const maxAvailH = hasS ? maxH - startBox.y : bottom;
    const maxWAllowed = Math.min(maxAvailW, maxAvailH * ratio);
    const minWAllowed = Math.max(minSize, minSize * ratio);

    if (Math.abs(candW - startBox.w) >= Math.abs(candH - startBox.h) * ratio) {
      newW = Math.max(minWAllowed, Math.min(maxWAllowed, candW));
    } else {
      newW = Math.max(minWAllowed, Math.min(maxWAllowed, candH * ratio));
    }
    newH = newW / ratio;
    left = hasE ? startBox.x : right - newW;
    top = hasS ? startBox.y : bottom - newH;
  }

  state.cropDraft = { x: left, y: top, w: newW, h: newH };
  syncCropBoxUI();
});

els.cropOverlay.addEventListener('pointerup', () => {
  cropDrag = null;
});

els.cropOverlay.addEventListener('pointercancel', () => {
  cropDrag = null;
});

// AI Engine selector
els.engineRadios.forEach((radio) => {
  radio.addEventListener('change', (e) => {
    if (!e.target.checked) return;
    state.aiEngine = e.target.value;
    state.modelReady = false;
    const active = getActiveItem();
    if (active && active.status !== 'processing') {
      active.status = 'processing';
      active.aiMask = null;
      active.maskData = null;
      active.undoStack = [];
      renderFilmstrip();
      renderActiveItem();
      worker.postMessage({
        type: 'remove-bg',
        id: active.id,
        blob: active.file,
        engine: state.aiEngine,
      });
    }
  });
});

// Background tabs
els.bgTabs.forEach((tab) => {
  tab.addEventListener('click', () => {
    const target = tab.dataset.bgtab;
    els.bgTabs.forEach((t) => t.classList.toggle('active', t === tab));
    els.bgTabContents.forEach((panel) => {
      panel.classList.toggle('active', panel.id === `tab${target[0].toUpperCase()}${target.slice(1)}`);
    });
  });
});

function setActiveSwatch(activeEl) {
  document.querySelectorAll('.swatch').forEach((s) => s.classList.remove('active'));
  if (activeEl) activeEl.classList.add('active');
}

function rerenderActiveComposite() {
  const item = getActiveItem();
  if (item && item.status === 'done') {
    compositeResult(item, els.resultCanvas, { ignoreCrop: state.viewMode === 'crop' });
  }
}

// ==================== Style Conversion: B&W Line Art & Vector SVG ====================

const SMOOTH_LABELS = {
  1: '極精細',
  2: '標準',
  3: '平順',
  4: '圓滑',
  5: '極簡',
};

let vectorRequestSeq = 0;
let vectorDebounceTimer = null;
const pendingSvgExports = new Map();

function formatKb(bytes) {
  if (!bytes) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function invalidateItemVector(item) {
  if (!item) return;
  item.vectorSvg = null;
  item.vectorImg = null;
  item.vectorMeta = null;
  if (item.vectorUrl) {
    URL.revokeObjectURL(item.vectorUrl);
    item.vectorUrl = null;
  }
  updateVectorStatusUI();
}

function updateVectorStatusUI() {
  const item = getActiveItem();
  if (!item || item.status !== 'done') {
    els.vectorStatusBox.classList.remove('busy');
    els.vectorStatusText.textContent = '請先完成圖片去背以產生向量圖';
    els.downloadSvgBtn.disabled = true;
    els.copySvgBtn.disabled = true;
    return;
  }

  if (item.vectorBusy) {
    els.vectorStatusBox.classList.add('busy');
    els.vectorStatusText.textContent = '正在追蹤貝茲曲線並產生 SVG 向量圖…';
    els.downloadSvgBtn.disabled = true;
    els.copySvgBtn.disabled = true;
  } else if (item.vectorSvg && item.vectorMeta) {
    els.vectorStatusBox.classList.remove('busy');
    els.vectorStatusText.textContent = `已產生 ${item.vectorMeta.pathCount} 個向量路徑・${formatKb(item.vectorMeta.byteLength)}`;
    els.downloadSvgBtn.disabled = false;
    els.copySvgBtn.disabled = false;
  } else {
    els.vectorStatusBox.classList.remove('busy');
    els.vectorStatusText.textContent = '準備轉換為向量圖…';
    els.downloadSvgBtn.disabled = true;
    els.copySvgBtn.disabled = true;
  }
}

function buildTraceSourceData(item, vectorStyle) {
  const rect = getActiveCropRect(item, false);
  const fullCanvas = document.createElement('canvas');

  // Render transparent foreground (temporarily bypass chosen bg so SVG paths stay genuinely transparent)
  const savedBg = state.bg;
  state.bg = { type: 'transparent', value: null, image: null };
  try {
    if (vectorStyle === 'lineart-svg') {
      const savedLine = state.lineart;
      state.lineart = {
        ...savedLine,
        binary: true,
        transparentWhite: true,
      };
      try {
        compositeResult(item, fullCanvas, { ignoreCrop: false, forceStyle: 'lineart' });
      } finally {
        state.lineart = savedLine;
      }
    } else {
      compositeResult(item, fullCanvas, { ignoreCrop: false, forceStyle: 'none' });
    }
  } finally {
    state.bg = savedBg;
  }

  // Scale down cleanly to <= 760px for crisp, fast Bezier tracing
  const MAX_TRACE_DIM = 760;
  const scale = Math.min(1, MAX_TRACE_DIM / Math.max(rect.w, rect.h));
  const traceW = Math.max(32, Math.round(rect.w * scale));
  const traceH = Math.max(32, Math.round(rect.h * scale));

  const traceCanvas = document.createElement('canvas');
  traceCanvas.width = traceW;
  traceCanvas.height = traceH;
  const tctx = traceCanvas.getContext('2d', { willReadFrequently: true });
  tctx.drawImage(fullCanvas, 0, 0, traceW, traceH);

  const imgData = tctx.getImageData(0, 0, traceW, traceH);
  return {
    buffer: imgData.data.buffer,
    width: traceW,
    height: traceH,
    targetWidth: rect.w,
    targetHeight: rect.h,
  };
}

function requestVectorTrace(item, overrideStyle = null) {
  if (!item || item.status !== 'done') return null;

  const requestId = ++vectorRequestSeq;
  item.latestVectorReqId = requestId;
  item.vectorBusy = true;
  if (state.activeId === item.id) {
    updateVectorStatusUI();
  }

  const styleToRun = overrideStyle || state.vector.style;
  const payload = buildTraceSourceData(item, styleToRun);

  vectorWorker.postMessage(
    {
      id: item.id,
      requestId,
      buffer: payload.buffer,
      width: payload.width,
      height: payload.height,
      targetWidth: payload.targetWidth,
      targetHeight: payload.targetHeight,
      mode: styleToRun,
      colors: state.vector.colors,
      smoothness: state.vector.smoothness,
    },
    [payload.buffer]
  );

  return requestId;
}

function scheduleVectorTrace(item, delayMs = 140) {
  clearTimeout(vectorDebounceTimer);
  if (!item || item.status !== 'done') return;
  if (delayMs <= 0) {
    requestVectorTrace(item);
    return;
  }
  vectorDebounceTimer = setTimeout(() => {
    requestVectorTrace(item);
  }, delayMs);
}

function traceItemToSvgAsync(item, overrideStyle = null) {
  return new Promise((resolve, reject) => {
    const reqId = requestVectorTrace(item, overrideStyle);
    if (!reqId) {
      reject(new Error('圖片尚未去背完成'));
      return;
    }
    pendingSvgExports.set(reqId, { resolve, reject });
  });
}

function buildExportSvgWithBg(svgString) {
  if (state.bg.type === 'color' && state.bg.value) {
    return svgString.replace(
      /(<svg\b[^>]*>)/i,
      `$1<rect width="100%" height="100%" fill="${state.bg.value}"/>`
    );
  }
  return svgString;
}

vectorWorker.addEventListener('message', (event) => {
  const msg = event.data;
  if (!msg) return;

  const item = state.items.find((it) => it.id === msg.id);
  const pending = pendingSvgExports.get(msg.requestId);
  if (pending) pendingSvgExports.delete(msg.requestId);

  if (msg.type === 'vector-error') {
    if (item && item.latestVectorReqId === msg.requestId) {
      item.vectorBusy = false;
      if (state.activeId === item.id) updateVectorStatusUI();
    }
    if (pending) pending.reject(new Error(msg.message));
    showToast(`向量轉換失敗：${msg.message}`);
    return;
  }

  if (msg.type === 'vector-result') {
    if (pending) pending.resolve(msg.svg);
    if (!item || item.latestVectorReqId !== msg.requestId) return;

    item.vectorSvg = msg.svg;
    item.vectorMeta = {
      pathCount: msg.pathCount,
      byteLength: msg.byteLength,
      durationMs: msg.durationMs,
    };
    item.vectorBusy = false;

    const svgBlob = new Blob([msg.svg], { type: 'image/svg+xml;charset=utf-8' });
    const svgUrl = URL.createObjectURL(svgBlob);
    const svgImg = new Image();
    svgImg.onload = () => {
      if (item.vectorUrl) URL.revokeObjectURL(item.vectorUrl);
      item.vectorUrl = svgUrl;
      item.vectorImg = svgImg;
      if (state.activeId === item.id) {
        updateVectorStatusUI();
        rerenderActiveComposite();
      }
    };
    svgImg.onerror = () => {
      URL.revokeObjectURL(svgUrl);
      if (state.activeId === item.id) updateVectorStatusUI();
    };
    svgImg.src = svgUrl;
  }
});

function setStyleMode(mode) {
  state.styleMode = mode;
  els.styleTabs.forEach((tab) => {
    const active = tab.dataset.style === mode;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  });
  els.panelLineart.hidden = mode !== 'lineart';
  els.panelVector.hidden = mode !== 'vector';

  const item = getActiveItem();
  if (mode === 'vector') {
    if (item && item.status === 'done') {
      if (!item.vectorSvg) {
        scheduleVectorTrace(item, 0);
      } else {
        updateVectorStatusUI();
        rerenderActiveComposite();
      }
    } else {
      updateVectorStatusUI();
    }
  } else {
    rerenderActiveComposite();
  }
}

els.styleTabs.forEach((tab) => {
  tab.addEventListener('click', () => {
    setStyleMode(tab.dataset.style);
  });
});

els.resetStyleBtn.addEventListener('click', () => {
  state.lineart = { thickness: 3, intensity: 62, binary: false, transparentWhite: false };
  els.lineThicknessSlider.value = '3';
  els.lineThicknessVal.textContent = '3';
  els.lineIntensitySlider.value = '62';
  els.lineIntensityVal.textContent = '62%';
  els.lineBinaryToggle.checked = false;
  els.lineTransparentToggle.checked = false;
  setStyleMode('none');
  showToast('已還原為原圖彩色');
});

els.lineThicknessSlider.addEventListener('input', (e) => {
  state.lineart.thickness = Number(e.target.value);
  els.lineThicknessVal.textContent = String(state.lineart.thickness);
  rerenderActiveComposite();
});

els.lineIntensitySlider.addEventListener('input', (e) => {
  state.lineart.intensity = Number(e.target.value);
  els.lineIntensityVal.textContent = `${state.lineart.intensity}%`;
  rerenderActiveComposite();
});

els.lineBinaryToggle.addEventListener('change', (e) => {
  state.lineart.binary = e.target.checked;
  rerenderActiveComposite();
});

els.lineTransparentToggle.addEventListener('change', (e) => {
  state.lineart.transparentWhite = e.target.checked;
  rerenderActiveComposite();
});

els.lineartToVectorBtn.addEventListener('click', () => {
  state.vector.style = 'lineart-svg';
  els.vectorStyleRadios.forEach((r) => {
    r.checked = r.value === 'lineart-svg';
  });
  els.vectorColorsGroup.hidden = true;
  const item = getActiveItem();
  if (item) invalidateItemVector(item);
  setStyleMode('vector');
  if (item && item.status === 'done') {
    scheduleVectorTrace(item, 0);
  }
});

els.vectorStyleRadios.forEach((radio) => {
  radio.addEventListener('change', (e) => {
    if (!e.target.checked) return;
    state.vector.style = e.target.value;
    els.vectorColorsGroup.hidden = state.vector.style !== 'color';
    const item = getActiveItem();
    if (item && item.status === 'done') {
      scheduleVectorTrace(item, 0);
    }
  });
});

els.vectorColorsSlider.addEventListener('input', (e) => {
  state.vector.colors = Number(e.target.value);
  els.vectorColorsVal.textContent = `${state.vector.colors} 色`;
  const item = getActiveItem();
  if (state.styleMode === 'vector' && item && item.status === 'done') {
    scheduleVectorTrace(item, 180);
  }
});

els.vectorSmoothSlider.addEventListener('input', (e) => {
  state.vector.smoothness = Number(e.target.value);
  els.vectorSmoothVal.textContent = SMOOTH_LABELS[state.vector.smoothness] || '標準';
  const item = getActiveItem();
  if (state.styleMode === 'vector' && item && item.status === 'done') {
    scheduleVectorTrace(item, 180);
  }
});

function triggerSvgDownload(item, svgString) {
  const finalSvg = buildExportSvgWithBg(svgString);
  const baseName = item.name.replace(/\.[^.]+$/, '');
  const blob = new Blob([finalSvg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${baseName}-vector.svg`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(`已下載 ${baseName}-vector.svg`);
}

els.downloadSvgBtn.addEventListener('click', async () => {
  const item = getActiveItem();
  if (!item || item.status !== 'done') return;
  try {
    const svg = item.vectorSvg || (await traceItemToSvgAsync(item));
    triggerSvgDownload(item, svg);
  } catch (err) {
    showToast('下載 SVG 失敗：' + err.message);
  }
});

els.copySvgBtn.addEventListener('click', async () => {
  const item = getActiveItem();
  if (!item || !item.vectorSvg) return;
  try {
    await navigator.clipboard.writeText(buildExportSvgWithBg(item.vectorSvg));
    showToast('已複製 SVG 向量程式碼到剪貼簿！');
  } catch {
    showToast('複製失敗，請改用下載 SVG 按鈕');
  }
});

els.swatches.forEach((swatch) => {
  swatch.addEventListener('click', () => {
    state.bg.type = swatch.dataset.bgType;
    state.bg.value = swatch.dataset.bgValue || null;
    setActiveSwatch(swatch);
    rerenderActiveComposite();
  });
});

els.customColorInput.addEventListener('input', (e) => {
  state.bg.type = 'color';
  state.bg.value = e.target.value;
  setActiveSwatch(els.customColorInput.parentElement);
  rerenderActiveComposite();
});

els.resetBgBtn.addEventListener('click', () => {
  state.bg.type = 'transparent';
  state.bg.value = null;
  state.bg.image = null;
  els.bgImageHint.textContent = '將自動裁切填滿畫面比例（Cover）';
  setActiveSwatch(document.querySelector('.swatch-transparent'));
  rerenderActiveComposite();
});

els.uploadBgImageBtn.addEventListener('click', () => els.bgImageInput.click());

els.bgImageInput.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const { img } = await loadImageFromBlob(file);
    state.bg.type = 'image';
    state.bg.image = img;
    state.bg.value = null;
    els.bgImageHint.textContent = `已套用：${file.name}`;
    setActiveSwatch(null);
    rerenderActiveComposite();
  } catch {
    showToast('背景圖片讀取失敗');
  }
  e.target.value = '';
});

// Edge sliders
els.decontamSlider.addEventListener('input', (e) => {
  state.decontamStrength = Number(e.target.value);
  els.decontamVal.textContent = `${state.decontamStrength}%`;
  rerenderActiveComposite();
  if (state.styleMode === 'vector') scheduleVectorTrace(getActiveItem(), 200);
});

els.edgeStrengthSlider.addEventListener('input', (e) => {
  state.edgeStrength = Number(e.target.value);
  els.edgeStrengthVal.textContent = String(state.edgeStrength);
  rerenderActiveComposite();
  if (state.styleMode === 'vector') scheduleVectorTrace(getActiveItem(), 200);
});

els.edgeSmoothSlider.addEventListener('input', (e) => {
  state.edgeSmooth = Number(e.target.value);
  els.edgeSmoothVal.textContent = `${state.edgeSmooth} px`;
  rerenderActiveComposite();
});

els.resetEdgeBtn.addEventListener('click', () => {
  state.decontamStrength = 65;
  state.edgeStrength = 0;
  state.edgeSmooth = 0;
  els.decontamSlider.value = '65';
  els.edgeStrengthSlider.value = '0';
  els.edgeSmoothSlider.value = '0';
  els.decontamVal.textContent = '65%';
  els.edgeStrengthVal.textContent = '0';
  els.edgeSmoothVal.textContent = '0 px';
  rerenderActiveComposite();
});

// Export format
els.formatRadios.forEach((radio) => {
  radio.addEventListener('change', (e) => {
    if (e.target.checked) {
      state.exportFormat = e.target.value;
    }
  });
});

function renderExportBlob(item, mimeType) {
  return new Promise((resolve, reject) => {
    const exportCanvas = document.createElement('canvas');
    compositeResult(item, exportCanvas, { forceWhiteForJpeg: mimeType === 'image/jpeg' });
    exportCanvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('匯出失敗'));
      },
      mimeType,
      mimeType === 'image/png' ? undefined : 0.94
    );
  });
}

// Download
els.downloadBtn.addEventListener('click', async () => {
  const item = getActiveItem();
  if (!item || item.status !== 'done') return;

  try {
    const mime = state.exportFormat;
    if (mime === 'image/svg+xml') {
      showToast('正在產生 SVG 向量檔…');
      const autoStyle =
        state.styleMode === 'vector'
          ? state.vector.style
          : state.styleMode === 'lineart'
          ? 'lineart-svg'
          : 'color';
      const svg =
        state.styleMode === 'vector' && item.vectorSvg
          ? item.vectorSvg
          : await traceItemToSvgAsync(item, autoStyle);
      triggerSvgDownload(item, svg);
      return;
    }

    const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
    const baseName = item.name.replace(/\.[^.]+$/, '');
    const suffix =
      state.styleMode === 'lineart'
        ? 'lineart'
        : state.styleMode === 'vector'
        ? 'vector'
        : 'nobg';
    const blob = await renderExportBlob(item, mime);
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = `${baseName}-${suffix}.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`已下載 ${baseName}-${suffix}.${ext}`);
  } catch (err) {
    showToast('下載失敗：' + err.message);
  }
});

// Copy to clipboard
els.copyBtn.addEventListener('click', async () => {
  const item = getActiveItem();
  if (!item || item.status !== 'done') return;

  try {
    if (!navigator.clipboard || typeof ClipboardItem === 'undefined') {
      throw new Error('此瀏覽器不支援直接複製圖片，請使用下載按鈕');
    }
    const blob = await renderExportBlob(item, 'image/png');
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    showToast('已複製去背圖片（PNG）到剪貼簿！');
  } catch (err) {
    showToast(err.message || '複製失敗，請改用下載按鈕');
  }
});
