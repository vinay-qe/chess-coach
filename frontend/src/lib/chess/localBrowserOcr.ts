"use client";

type TesseractWorkerLike = {
  recognize: (image: string) => Promise<{ data: { text: string } }>;
};

let cachedWorkerPromise: Promise<TesseractWorkerLike> | null = null;
let activeProgressCb: ((label: string) => void) | null = null;

/**
 * Preprocesses a scoresheet photo client-side for higher offline OCR accuracy:
 * scales up small images (up to 2x, capped at 1800px), converts to luminance
 * grayscale, applies 2nd-98th percentile contrast stretching, and gently
 * pushes faint ruled background paper toward white while keeping ink dark.
 */
export async function preprocessScoresheetForLocalOcr(
  imageDataUrl: string,
): Promise<string> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("Could not decode image for local OCR."));
    el.src = imageDataUrl;
  });

  const srcW = Math.max(1, img.naturalWidth || 1);
  const srcH = Math.max(1, img.naturalHeight || 1);
  const maxSrc = Math.max(srcW, srcH);
  const rawScale = maxSrc < 900 ? Math.min(2, 1800 / maxSrc) : Math.min(1, 1800 / maxSrc);
  const width = Math.max(1, Math.round(srcW * rawScale));
  const height = Math.max(1, Math.round(srcH * rawScale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return imageDataUrl;

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;
  const totalPixels = width * height;
  const lum = new Uint8Array(totalPixels);
  const hist = new Uint32Array(256);

  let sum = 0;
  for (let i = 0; i < totalPixels; i += 1) {
    const offset = i * 4;
    const y = Math.round(
      0.299 * data[offset] + 0.587 * data[offset + 1] + 0.114 * data[offset + 2],
    );
    lum[i] = y;
    hist[y] += 1;
    sum += y;
  }

  // 2nd–98th percentile contrast stretch
  const lowTarget = Math.floor(totalPixels * 0.02);
  const highTarget = Math.floor(totalPixels * 0.98);
  let cumulative = 0;
  let low = 0;
  let high = 255;
  for (let v = 0; v < 256; v += 1) {
    cumulative += hist[v];
    if (cumulative >= lowTarget) {
      low = v;
      break;
    }
  }
  cumulative = 0;
  for (let v = 0; v < 256; v += 1) {
    cumulative += hist[v];
    if (cumulative >= highTarget) {
      high = v;
      break;
    }
  }
  const span = Math.max(16, high - low);
  const meanLum = sum / Math.max(1, totalPixels);
  const stretchedMean = Math.min(240, Math.max(60, ((meanLum - low) / span) * 255));
  const softThreshold = stretchedMean * 0.72;

  for (let i = 0; i < totalPixels; i += 1) {
    const stretched = Math.max(0, Math.min(255, ((lum[i] - low) / span) * 255));
    // Gentle soft-thresholding: keep dark ink crisp and fade light grid paper toward white
    let out: number;
    if (stretched >= stretchedMean * 0.96) {
      out = 255;
    } else if (stretched <= softThreshold) {
      out = Math.max(0, Math.round(stretched * 0.45));
    } else {
      const t = (stretched - softThreshold) / Math.max(1, stretchedMean * 0.96 - softThreshold);
      out = Math.round(stretched * 0.45 + (255 - stretched * 0.45) * t);
    }
    const offset = i * 4;
    data[offset] = out;
    data[offset + 1] = out;
    data[offset + 2] = out;
    data[offset + 3] = 255;
  }

  ctx.putImageData(imageData, 0, 0);
  return canvas.toDataURL("image/png");
}

async function getOrCreateWorker(): Promise<TesseractWorkerLike> {
  if (!cachedWorkerPromise) {
    cachedWorkerPromise = (async () => {
      const tesseractMod = await import("tesseract.js");
      const worker = await tesseractMod.createWorker("eng", 1, {
        logger: (msg: { status?: string; progress?: number }) => {
          if (!activeProgressCb) return;
          const pct =
            typeof msg.progress === "number"
              ? Math.round(Math.max(0, Math.min(1, msg.progress)) * 100)
              : null;
          if (msg.status === "recognizing text" && pct !== null) {
            activeProgressCb(`Offline OCR ${pct}%…`);
          } else if (msg.status && pct !== null) {
            activeProgressCb(`Loading OCR engine ${pct}%…`);
          }
        },
      });
      return worker;
    })().catch((err) => {
      cachedWorkerPromise = null;
      throw err;
    });
  }
  return cachedWorkerPromise;
}

/**
 * Runs offline client-side Tesseract WASM OCR on a scoresheet photo using a
 * lazily loaded, cached worker so initial page bundles stay small.
 */
export async function runLocalBrowserOcr(
  imageDataUrl: string,
  onProgress?: (label: string) => void,
): Promise<string> {
  activeProgressCb = onProgress ?? null;
  try {
    onProgress?.("Preparing image for OCR…");
    const preprocessed = await preprocessScoresheetForLocalOcr(imageDataUrl);
    onProgress?.("Loading offline OCR engine…");
    const worker = await getOrCreateWorker();
    onProgress?.("Offline OCR 0%…");
    const result = await worker.recognize(preprocessed);
    return result.data.text ?? "";
  } finally {
    activeProgressCb = null;
  }
}
