// Browser-only rough image text-like region heuristic.
// Distinct from overlay-copy bounding boxes: this inspects the creative pixels in
// the browser canvas to give a rough "text-like edge clusters" estimate. It is not
// OCR, not a platform rule and must not be treated as proof that text exists or not.
// No media bytes leave the browser; the bridge and headless preflight report unknown.

export const IMAGE_TEXT_LIKE_METHOD = "Browser canvas pixel heuristic: downscale (max 256 px), grayscale Sobel edge + 3x3 local-contrast mask, then 8x8 block edge-density clustering. Rough text-like region estimate only; not OCR. Bright/textured photos can be misestimated.";

const MAX_DIM = 256;
const BLOCK = 8;
const EDGE_GRADIENT_MIN = 90;
const EDGE_CONTRAST_MIN = 42;
const BLOCK_DENSITY_MIN = 0.07;
const BLOCK_DENSITY_MAX = 0.88;

export function analyzeImageTextLike(source, width, height) {
  if (!source || !Number.isFinite(Number(width)) || !Number.isFinite(Number(height)) || width <= 0 || height <= 0) {
    return null;
  }
  const scale = Math.min(1, MAX_DIM / Math.max(width, height));
  const w = Math.max(BLOCK * 2, Math.round(width * scale));
  const h = Math.max(BLOCK * 2, Math.round(height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  try {
    ctx.drawImage(source, 0, 0, w, h);
    const pixels = ctx.getImageData(0, 0, w, h).data;
    const gray = new Float32Array(w * h);
    for (let i = 0, p = 0; i < gray.length; i += 1, p += 4) {
      gray[i] = 0.299 * pixels[p] + 0.587 * pixels[p + 1] + 0.114 * pixels[p + 2];
    }
    const edges = new Uint8Array(w * h);
    let edgePixels = 0;
    for (let y = 1; y < h - 1; y += 1) {
      for (let x = 1; x < w - 1; x += 1) {
        const i = y * w + x;
        const tl = gray[i - w - 1];
        const tc = gray[i - w];
        const tr = gray[i - w + 1];
        const ml = gray[i - 1];
        const mr = gray[i + 1];
        const bl = gray[i + w - 1];
        const bc = gray[i + w];
        const br = gray[i + w + 1];
        const gx = (tr + 2 * mr + br) - (tl + 2 * ml + bl);
        const gy = (bl + 2 * bc + br) - (tl + 2 * tc + tr);
        const mag = Math.abs(gx) + Math.abs(gy);
        if (mag < EDGE_GRADIENT_MIN) continue;
        let mn = 255;
        let mx = 0;
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            const v = gray[(y + dy) * w + (x + dx)];
            if (v < mn) mn = v;
            if (v > mx) mx = v;
          }
        }
        if (mx - mn >= EDGE_CONTRAST_MIN) {
          edges[i] = 1;
          edgePixels += 1;
        }
      }
    }
    const cols = Math.ceil(w / BLOCK);
    const rows = Math.ceil(h / BLOCK);
    let flaggedBlocks = 0;
    let totalBlocks = 0;
    for (let by = 0; by < rows; by += 1) {
      for (let bx = 0; bx < cols; bx += 1) {
        const x0 = bx * BLOCK;
        const y0 = by * BLOCK;
        const bw = Math.min(BLOCK, w - x0);
        const bh = Math.min(BLOCK, h - y0);
        if (bw < 3 || bh < 3) continue;
        totalBlocks += 1;
        let count = 0;
        for (let y = y0; y < y0 + bh; y += 1) {
          for (let x = x0; x < x0 + bw; x += 1) {
            if (edges[y * w + x]) count += 1;
          }
        }
        const density = count / (bw * bh);
        if (density >= BLOCK_DENSITY_MIN && density <= BLOCK_DENSITY_MAX) flaggedBlocks += 1;
      }
    }
    const estimatePct = totalBlocks ? (flaggedBlocks / totalBlocks) * 100 : 0;
    return {
      analysed: true,
      estimatePct: Number(estimatePct.toFixed(2)),
      method: IMAGE_TEXT_LIKE_METHOD,
      stats: {
        analysisWidth: w,
        analysisHeight: h,
        edgePixels,
        flaggedBlocks,
        totalBlocks,
        blockSize: BLOCK,
        thresholds: {
          edgeGradientMin: EDGE_GRADIENT_MIN,
          edgeContrastMin: EDGE_CONTRAST_MIN,
          blockDensityMin: BLOCK_DENSITY_MIN,
          blockDensityMax: BLOCK_DENSITY_MAX,
        },
      },
    };
  } catch {
    return null;
  }
}
