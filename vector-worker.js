import ImageTracerModule from 'https://cdn.jsdelivr.net/npm/imagetracerjs@1.2.6/+esm';

const ImageTracer = ImageTracerModule?.imagedataToSVG
  ? ImageTracerModule
  : ImageTracerModule?.default;

function stripTransparentPaths(svgStr) {
  // Remove paths whose fill/stroke opacity is 0 (transparent background regions)
  return svgStr.replace(/<path\b[^>]*\bopacity="0(?:\.0+)?"[^>]*\/?>/gi, '');
}

function normalizeSvgHeader(svgStr, traceW, traceH, targetW, targetH) {
  return svgStr.replace(
    /<svg\b[^>]*>/i,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${targetW}" height="${targetH}" viewBox="0 0 ${traceW} ${traceH}">`
  );
}

self.addEventListener('message', (event) => {
  const {
    id,
    requestId,
    buffer,
    width,
    height,
    targetWidth,
    targetHeight,
    mode = 'color', // 'color' | 'lineart-svg' | 'silhouette'
    colors = 12,
    smoothness = 2, // 1..5
  } = event.data || {};

  try {
    if (!ImageTracer || typeof ImageTracer.imagedataToSVG !== 'function') {
      throw new Error('SVG 向量引擎載入失敗');
    }

    const startTime = performance.now();
    const data = new Uint8ClampedArray(buffer);

    // Clean alpha so transparent background pixels share exact (0,0,0,0) for clean stripping
    let hasTransparency = false;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) {
        data[i] = 0;
        data[i + 1] = 0;
        data[i + 2] = 0;
        data[i + 3] = 0;
        hasTransparency = true;
      } else {
        data[i + 3] = 255;
      }
    }

    // Map smoothness (1=detailed .. 5=very smooth) to ImageTracer tolerances
    const smoothMap = {
      1: { ltres: 0.5, qtres: 0.5, pathomit: 4, blur: 0 },
      2: { ltres: 1.0, qtres: 1.0, pathomit: 8, blur: 0 },
      3: { ltres: 1.6, qtres: 1.6, pathomit: 12, blur: 1 },
      4: { ltres: 2.5, qtres: 2.5, pathomit: 18, blur: 2 },
      5: { ltres: 4.0, qtres: 4.0, pathomit: 28, blur: 3 },
    };
    const sm = smoothMap[Math.max(1, Math.min(5, Math.round(smoothness)))] || smoothMap[2];

    let options;
    if (mode === 'lineart-svg') {
      const pal = [
        { r: 17, g: 24, b: 39, a: 255 },
        { r: 255, g: 255, b: 255, a: 255 },
      ];
      if (hasTransparency) pal.push({ r: 0, g: 0, b: 0, a: 0 });
      options = {
        ltres: sm.ltres,
        qtres: sm.qtres,
        pathomit: Math.max(3, Math.round(sm.pathomit * 0.6)),
        rightangleenhance: false,
        colorsampling: 0,
        numberofcolors: pal.length,
        pal,
        mincolorratio: 0,
        colorquantcycles: 1,
        strokewidth: 0,
        linefilter: false,
        scale: 1,
        roundcoords: 1,
        viewbox: true,
        desc: false,
        blurradius: 0,
      };
    } else if (mode === 'silhouette') {
      // Collapse all visible pixels to solid dark ink for crisp logo/icon silhouette vector
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] >= 128) {
          data[i] = 17;
          data[i + 1] = 24;
          data[i + 2] = 39;
          data[i + 3] = 255;
        }
      }
      const pal = [{ r: 17, g: 24, b: 39, a: 255 }];
      if (hasTransparency) pal.push({ r: 0, g: 0, b: 0, a: 0 });
      options = {
        ltres: sm.ltres,
        qtres: sm.qtres,
        pathomit: sm.pathomit,
        rightangleenhance: false,
        colorsampling: 0,
        numberofcolors: pal.length,
        pal,
        mincolorratio: 0,
        colorquantcycles: 1,
        strokewidth: 0,
        scale: 1,
        roundcoords: 1,
        viewbox: true,
        desc: false,
        blurradius: 0,
      };
    } else {
      // Multi-color vector illustration
      const numColors = Math.max(2, Math.min(28, Number(colors) || 12)) + (hasTransparency ? 1 : 0);
      options = {
        ltres: sm.ltres,
        qtres: sm.qtres,
        pathomit: sm.pathomit,
        rightangleenhance: false,
        colorsampling: 2,
        numberofcolors: numColors,
        mincolorratio: 0,
        colorquantcycles: 3,
        strokewidth: 0.5,
        linefilter: false,
        scale: 1,
        roundcoords: 1,
        viewbox: true,
        desc: false,
        blurradius: sm.blur,
        blurdelta: 20,
      };
    }

    const rawSvg = ImageTracer.imagedataToSVG({ width, height, data }, options);
    let cleanSvg = stripTransparentPaths(rawSvg);
    cleanSvg = normalizeSvgHeader(cleanSvg, width, height, targetWidth || width, targetHeight || height);

    const pathMatches = cleanSvg.match(/<path\b/gi);
    const pathCount = pathMatches ? pathMatches.length : 0;
    const byteLength = new TextEncoder().encode(cleanSvg).length;
    const durationMs = Math.round(performance.now() - startTime);

    self.postMessage({
      type: 'vector-result',
      id,
      requestId,
      svg: cleanSvg,
      pathCount,
      byteLength,
      durationMs,
    });
  } catch (err) {
    console.error('[Vector Worker Error]', err);
    self.postMessage({
      type: 'vector-error',
      id,
      requestId,
      message: err?.message || '轉換向量圖時發生錯誤',
    });
  }
});
