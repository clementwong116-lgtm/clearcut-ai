import {
  pipeline,
  AutoModel,
  AutoProcessor,
  RawImage,
  env,
} from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3';

env.allowLocalModels = false;
env.useBrowserCache = true;

const ENGINE_CONFIGS = {
  'rmbg-fp32': {
    label: 'RMBG-1.4 FP32',
    mode: 'custom-rmbg',
    modelId: 'briaai/RMBG-1.4',
    dtype: 'fp32',
    fallbackDtypes: ['q8'],
    sizeHint: '約 176 MB',
  },
  'modnet-fp32': {
    label: 'MODNet 人像',
    mode: 'pipeline',
    modelId: 'Xenova/modnet',
    dtype: 'fp32',
    fallbackDtypes: ['q8'],
    sizeHint: '約 25 MB',
  },
  'ben2-fp16': {
    label: 'BEN2 髮絲',
    mode: 'pipeline',
    modelId: 'onnx-community/BEN2-ONNX',
    dtype: 'fp16',
    fallbackDtypes: ['fp32'],
    sizeHint: '約 235 MB',
  },
};

let loadedKey = null;
let enginePromise = null;
let activeDevice = 'wasm';
let activeDtype = 'fp16';
let webgpuChecked = false;
let webgpuAvailable = false;

const fileProgressMap = new Map();

async function detectWebGPU() {
  if (webgpuChecked) return webgpuAvailable;
  webgpuChecked = true;
  try {
    if (typeof navigator !== 'undefined' && navigator.gpu) {
      const adapter = await navigator.gpu.requestAdapter();
      webgpuAvailable = Boolean(adapter);
    }
  } catch {
    webgpuAvailable = false;
  }
  return webgpuAvailable;
}

function emitDownloadProgress(info) {
  if (!info || !info.file) return;

  if (info.status === 'initiate') {
    fileProgressMap.set(info.file, { loaded: 0, total: 0 });
  } else if (info.status === 'progress') {
    fileProgressMap.set(info.file, {
      loaded: info.loaded || 0,
      total: info.total || 0,
    });
  } else if (info.status === 'done') {
    const prev = fileProgressMap.get(info.file) || { loaded: 0, total: 0 };
    const total = info.total || prev.total || prev.loaded || 1;
    fileProgressMap.set(info.file, { loaded: total, total });
  }

  let totalLoaded = 0;
  let totalBytes = 0;
  for (const entry of fileProgressMap.values()) {
    totalLoaded += entry.loaded;
    totalBytes += entry.total;
  }

  const percent =
    totalBytes > 0
      ? Math.min(99, Math.round((totalLoaded / totalBytes) * 100))
      : Math.round(info.progress || 0);

  self.postMessage({
    type: 'model-progress',
    file: info.file,
    status: info.status,
    loaded: totalLoaded,
    total: totalBytes,
    percent,
  });
}

async function loadPipelineWithFallback(cfg, preferWebGPU) {
  const devicesToTry = preferWebGPU ? ['webgpu', 'wasm'] : ['wasm'];
  const dtypesToTry = [cfg.dtype, ...cfg.fallbackDtypes];
  let lastErr = null;

  for (const device of devicesToTry) {
    for (const dtype of dtypesToTry) {
      // On WASM, fp16 ONNX models sometimes lack fp16 kernels; try requested dtype first,
      // then fall back gracefully to fp32/q8 if runtime rejects it.
      try {
        fileProgressMap.clear();
        const seg = await pipeline('background-removal', cfg.modelId, {
          device,
          dtype,
          progress_callback: emitDownloadProgress,
        });
        activeDevice = device;
        activeDtype = dtype;
        return { kind: 'pipeline', seg };
      } catch (err) {
        console.warn(`[Engine ${cfg.label}] Failed on ${device}/${dtype}:`, err?.message || err);
        lastErr = err;
      }
    }
  }
  throw lastErr || new Error(`無法載入 ${cfg.label} 模型`);
}

async function loadRmbgWithFallback(cfg, preferWebGPU) {
  const devicesToTry = preferWebGPU ? ['webgpu', 'wasm'] : ['wasm'];
  const dtypesToTry = [cfg.dtype, ...cfg.fallbackDtypes];
  let lastErr = null;

  const processor = await AutoProcessor.from_pretrained(cfg.modelId, {
    config: {
      do_normalize: true,
      do_pad: false,
      do_rescale: true,
      do_resize: true,
      image_mean: [0.5, 0.5, 0.5],
      image_std: [1, 1, 1],
      resample: 2,
      rescale_factor: 0.00392156862745098,
      size: { width: 1024, height: 1024 },
    },
  });

  for (const device of devicesToTry) {
    for (const dtype of dtypesToTry) {
      try {
        fileProgressMap.clear();
        const model = await AutoModel.from_pretrained(cfg.modelId, {
          config: { model_type: 'custom' },
          device,
          dtype,
          progress_callback: emitDownloadProgress,
        });
        activeDevice = device;
        activeDtype = dtype;
        return { kind: 'custom-rmbg', model, processor };
      } catch (err) {
        console.warn(`[Engine ${cfg.label}] Failed on ${device}/${dtype}:`, err?.message || err);
        lastErr = err;
      }
    }
  }
  throw lastErr || new Error(`無法載入 ${cfg.label} 模型`);
}

async function ensureEngineLoaded(engineKey = 'rmbg-fp32') {
  const key = ENGINE_CONFIGS[engineKey] ? engineKey : 'rmbg-fp32';
  const cfg = ENGINE_CONFIGS[key];

  if (loadedKey !== key || !enginePromise) {
    loadedKey = key;
    enginePromise = (async () => {
      const hasWebGPU = await detectWebGPU();
      self.postMessage({
        type: 'status',
        stage: 'loading-model',
        message: `正在載入 ${cfg.label} 高精準模型（首次下載${cfg.sizeHint}，之後會自動快取）…`,
      });

      if (cfg.mode === 'pipeline') {
        return await loadPipelineWithFallback(cfg, hasWebGPU);
      }
      return await loadRmbgWithFallback(cfg, hasWebGPU);
    })();
  }

  try {
    const engine = await enginePromise;
    self.postMessage({
      type: 'model-ready',
      engine: key,
      label: cfg.label,
      device: activeDevice,
      dtype: activeDtype,
    });
    return engine;
  } catch (err) {
    enginePromise = null;
    loadedKey = null;
    throw err;
  }
}

async function runInferenceWithEngine(engine, objectUrl) {
  if (engine.kind === 'pipeline') {
    const image = await RawImage.fromURL(objectUrl);
    const rawOut = await engine.seg(image);
    const outImg = Array.isArray(rawOut) ? rawOut[0] : rawOut;

    const resized =
      outImg.width === image.width && outImg.height === image.height
        ? outImg
        : await outImg.resize(image.width, image.height);

    const pixelCount = image.width * image.height;
    const maskData = new Uint8ClampedArray(pixelCount);

    if (resized.channels === 4) {
      for (let i = 0; i < pixelCount; i++) {
        maskData[i] = resized.data[i * 4 + 3];
      }
    } else if (resized.channels === 1) {
      maskData.set(resized.data);
    } else {
      const stride = resized.channels;
      for (let i = 0; i < pixelCount; i++) {
        maskData[i] = resized.data[i * stride];
      }
    }

    return { width: image.width, height: image.height, maskData };
  }

  // Custom RMBG-1.4 path
  const image = await RawImage.fromURL(objectUrl);
  const { pixel_values } = await engine.processor(image);
  const { output } = await engine.model({ input: pixel_values });

  const tensor = output[0];
  const dims = tensor.dims;
  const maskH = dims[dims.length - 2];
  const maskW = dims[dims.length - 1];
  const rawFloat = tensor.data;
  const clamped = new Uint8ClampedArray(maskW * maskH);
  for (let i = 0; i < clamped.length; i++) {
    const v = rawFloat[i];
    clamped[i] = v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255);
  }

  const maskRaw = await new RawImage(clamped, maskW, maskH, 1).resize(
    image.width,
    image.height
  );

  const pixelCount = image.width * image.height;
  const maskData = new Uint8ClampedArray(pixelCount);
  if (maskRaw.channels === 1) {
    maskData.set(maskRaw.data);
  } else {
    const stride = maskRaw.channels;
    for (let i = 0; i < pixelCount; i++) {
      maskData[i] = maskRaw.data[i * stride];
    }
  }

  return { width: image.width, height: image.height, maskData };
}

async function processImage(id, blob, engineKey = 'rmbg-fp32') {
  const startTime = performance.now();
  let engine = await ensureEngineLoaded(engineKey);

  const cfg = ENGINE_CONFIGS[loadedKey] || ENGINE_CONFIGS['rmbg-fp32'];
  self.postMessage({
    type: 'status',
    id,
    stage: 'inferring',
    message: `${cfg.label}（${activeDevice === 'webgpu' ? 'WebGPU 加速' : 'WASM'}）正在分析主體與細微邊緣…`,
  });

  const objectUrl = URL.createObjectURL(blob);
  try {
    let result;
    try {
      result = await runInferenceWithEngine(engine, objectUrl);
    } catch (inferErr) {
      // If WebGPU inference fails at runtime, seamlessly retry on WASM
      if (activeDevice === 'webgpu') {
        console.warn('WebGPU inference failed, retrying on WASM:', inferErr);
        webgpuAvailable = false;
        enginePromise = null;
        loadedKey = null;
        engine = await ensureEngineLoaded(engineKey);
        result = await runInferenceWithEngine(engine, objectUrl);
      } else if (loadedKey !== 'rmbg-fp32') {
        // Fallback to rock-solid RMBG-1.4 FP32 if an experimental engine hits an unsupported WASM op
        console.warn(`${loadedKey} failed on WASM, falling back to rmbg-fp32:`, inferErr);
        enginePromise = null;
        loadedKey = null;
        engine = await ensureEngineLoaded('rmbg-fp32');
        result = await runInferenceWithEngine(engine, objectUrl);
      } else {
        throw inferErr;
      }
    }

    const activeCfg = ENGINE_CONFIGS[loadedKey] || cfg;
    const durationMs = Math.round(performance.now() - startTime);

    self.postMessage(
      {
        type: 'result',
        id,
        width: result.width,
        height: result.height,
        maskBuffer: result.maskData.buffer,
        durationMs,
        engine: loadedKey,
        label: activeCfg.label,
        device: activeDevice,
        dtype: activeDtype,
      },
      [result.maskData.buffer]
    );
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

self.addEventListener('message', async (event) => {
  const { type, id, blob, engine } = event.data || {};

  try {
    if (type === 'preload') {
      await ensureEngineLoaded(engine);
    } else if (type === 'remove-bg') {
      await processImage(id, blob, engine);
    }
  } catch (err) {
    console.error('[AI Worker Error]', err);
    self.postMessage({
      type: 'error',
      id,
      message: err?.message || '處理圖片時發生未知錯誤，請稍後再試。',
    });
  }
});
