import { getTextureTile } from "./textures";
import type {
  BlurParams,
  FrostedParams,
  GeometricParams,
  MosaicAlgorithmId,
  MosaicParamsMap,
  PatternParams,
  PixelateParams,
} from "./types";

function parseHexColor(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").trim();
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16) || 0,
      parseInt(clean[1] + clean[1], 16) || 0,
      parseInt(clean[2] + clean[2], 16) || 0,
    ];
  }
  const num = parseInt(clean.slice(0, 6), 16);
  if (Number.isNaN(num)) return [0, 0, 0];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function clampCoord(v: number, max: number): number {
  return v < 0 ? 0 : v >= max ? max - 1 : v;
}

function reflectCoord(v: number, max: number): number {
  if (max <= 1) return 0;
  let x = v;
  while (x < 0 || x >= max) {
    if (x < 0) x = -x - 1;
    if (x >= max) x = 2 * max - x - 1;
  }
  return x;
}

function hash2D(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * 1. 方格像素化 — 区块均值法 (Block Averaging)
 * 标准图像编辑软件实现：预乘 Alpha 累加求平均，无偏色、无跳色。
 */
export function applyPixelate(src: ImageData, params: PixelateParams): ImageData {
  const { width, height, data } = src;
  const out = new Uint8ClampedArray(data.length);

  const bw = Math.max(2, Math.round(params.lockAspect ? params.blockSize : params.blockWidth));
  const bh = Math.max(2, Math.round(params.lockAspect ? params.blockSize : params.blockHeight));
  const ox = ((Math.round(params.offsetX) % bw) + bw) % bw;
  const oy = ((Math.round(params.offsetY) % bh) + bh) % bh;
  const lineW = Math.max(0, Math.round(params.gridLineWidth));
  const [lr, lg, lb] = parseHexColor(params.gridLineColor);

  const startY = oy === 0 ? 0 : oy - bh;
  const startX = ox === 0 ? 0 : ox - bw;

  for (let by = startY; by < height; by += bh) {
    const y0 = Math.max(0, by);
    const y1 = Math.min(height, by + bh);
    for (let bx = startX; bx < width; bx += bw) {
      const x0 = Math.max(0, bx);
      const x1 = Math.min(width, bx + bw);

      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;
      let count = 0;

      for (let y = y0; y < y1; y++) {
        let idx = (y * width + x0) * 4;
        for (let x = x0; x < x1; x++) {
          const a = data[idx + 3];
          sumR += data[idx] * a;
          sumG += data[idx + 1] * a;
          sumB += data[idx + 2] * a;
          sumA += a;
          count++;
          idx += 4;
        }
      }

      const avgA = count > 0 ? Math.round(sumA / count) : 0;
      const avgR = sumA > 0 ? Math.round(sumR / sumA) : 0;
      const avgG = sumA > 0 ? Math.round(sumG / sumA) : 0;
      const avgB = sumA > 0 ? Math.round(sumB / sumA) : 0;

      for (let y = y0; y < y1; y++) {
        const isRowBorder = lineW > 0 && y - by < lineW;
        let idx = (y * width + x0) * 4;
        for (let x = x0; x < x1; x++) {
          if (isRowBorder || (lineW > 0 && x - bx < lineW)) {
            out[idx] = lr;
            out[idx + 1] = lg;
            out[idx + 2] = lb;
            out[idx + 3] = 255;
          } else {
            out[idx] = avgR;
            out[idx + 1] = avgG;
            out[idx + 2] = avgB;
            out[idx + 3] = avgA;
          }
          idx += 4;
        }
      }
    }
  }

  return new ImageData(out, width, height);
}

/**
 * 2. 模糊马赛克 — 可分离高斯模糊 (Separable Gaussian Blur)
 * 水平 1D 卷积 + 垂直 1D 卷积，使用 Float32Array 中间缓冲防止量化色带。
 */
export function applyGaussianBlur(src: ImageData, params: BlurParams): ImageData {
  const { width, height, data } = src;
  const radius = Math.max(0, Math.round(params.radius));
  if (radius === 0) {
    return new ImageData(new Uint8ClampedArray(data), width, height);
  }

  const sigma = params.autoSigma
    ? Math.max(0.5, radius / 3)
    : Math.max(0.3, params.sigma);

  const kSize = radius * 2 + 1;
  const kernel = new Float32Array(kSize);
  const twoSigmaSq = 2 * sigma * sigma;
  let weightSum = 0;
  for (let i = -radius; i <= radius; i++) {
    const w = Math.exp(-(i * i) / twoSigmaSq);
    kernel[i + radius] = w;
    weightSum += w;
  }
  for (let i = 0; i < kSize; i++) {
    kernel[i] /= weightSum;
  }

  const iterations = Math.max(1, Math.min(3, Math.round(params.iterations)));
  const useMirror = params.edgeMode === "mirror";
  const current = new Uint8ClampedArray(data);
  const temp = new Float32Array(data.length);

  for (let iter = 0; iter < iterations; iter++) {
    // Horizontal pass
    for (let y = 0; y < height; y++) {
      const rowOffset = y * width;
      for (let x = 0; x < width; x++) {
        let r = 0;
        let g = 0;
        let b = 0;
        let a = 0;
        for (let k = -radius; k <= radius; k++) {
          const sx = useMirror
            ? reflectCoord(x + k, width)
            : clampCoord(x + k, width);
          const idx = (rowOffset + sx) * 4;
          // Premultiply before filtering so transparent pixels cannot darken edges.
          const weight = kernel[k + radius] * current[idx + 3];
          r += current[idx] * weight;
          g += current[idx + 1] * weight;
          b += current[idx + 2] * weight;
          a += weight;
        }
        const outIdx = (rowOffset + x) * 4;
        temp[outIdx] = r;
        temp[outIdx + 1] = g;
        temp[outIdx + 2] = b;
        temp[outIdx + 3] = a;
      }
    }

    // Vertical pass
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let r = 0;
        let g = 0;
        let b = 0;
        let a = 0;
        for (let k = -radius; k <= radius; k++) {
          const sy = useMirror
            ? reflectCoord(y + k, height)
            : clampCoord(y + k, height);
          const idx = (sy * width + x) * 4;
          const w = kernel[k + radius];
          r += temp[idx] * w;
          g += temp[idx + 1] * w;
          b += temp[idx + 2] * w;
          a += temp[idx + 3] * w;
        }
        const outIdx = (y * width + x) * 4;
        current[outIdx] = a > 0 ? Math.round(r / a) : 0;
        current[outIdx + 1] = a > 0 ? Math.round(g / a) : 0;
        current[outIdx + 2] = a > 0 ? Math.round(b / a) : 0;
        current[outIdx + 3] = Math.round(a);
      }
    }
  }

  return new ImageData(current, width, height);
}

/**
 * 3. 毛玻璃马赛克 — 邻域随机偏移采样 (Random Neighbor Offset)
 * 确定性像素哈希保证调参不闪烁，可选轻微前置平滑模拟细腻磨砂玻璃。
 */
export function applyFrostedGlass(src: ImageData, params: FrostedParams): ImageData {
  const base =
    params.smoothness > 0
      ? applyGaussianBlur(src, {
          radius: Math.round(params.smoothness),
          autoSigma: true,
          sigma: Math.max(0.5, params.smoothness / 2),
          edgeMode: "clamp",
          iterations: 1,
        })
      : src;

  const { width, height, data } = base;
  const out = new Uint8ClampedArray(data.length);
  const radius = Math.max(1, params.radius);
  const seed = Math.round(params.seed);
  const isCircle = params.samplingShape === "circle";

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const h1 = hash2D(x, y, seed);
      const h2 = hash2D(x + 9973, y + 6151, seed ^ 0x9e3779b9);
      const u1 = (h1 & 0xffff) / 65535;
      const u2 = (h2 & 0xffff) / 65535;

      let dx: number;
      let dy: number;
      if (isCircle) {
        const angle = u1 * Math.PI * 2;
        const dist = Math.sqrt(u2) * radius;
        dx = Math.round(Math.cos(angle) * dist);
        dy = Math.round(Math.sin(angle) * dist);
      } else {
        dx = Math.round((u1 * 2 - 1) * radius);
        dy = Math.round((u2 * 2 - 1) * radius);
      }

      const sx = clampCoord(x + dx, width);
      const sy = clampCoord(y + dy, height);
      const srcIdx = (sy * width + sx) * 4;
      const dstIdx = (y * width + x) * 4;

      out[dstIdx] = data[srcIdx];
      out[dstIdx + 1] = data[srcIdx + 1];
      out[dstIdx + 2] = data[srcIdx + 2];
      out[dstIdx + 3] = data[srcIdx + 3];
    }
  }

  return new ImageData(out, width, height);
}

/**
 * 4. 六边形 / 三角形马赛克 — 解析网格映射 + 两遍遍历求均值
 */
export function applyGeometricMosaic(src: ImageData, params: GeometricParams): ImageData {
  const { width, height, data } = src;
  const total = width * height;
  const cellIds = new Int32Array(total);
  const groutMask = params.groutWidth > 0 ? new Uint8Array(total) : null;

  const size = Math.max(4, params.cellSize);
  const aspect = Math.max(0.5, Math.min(2.0, params.aspectRatio));
  const groutHalf = params.groutWidth * 0.5;
  const [gr, gg, gb] = parseHexColor(params.groutColor);

  const SQRT3 = Math.sqrt(3);

  // Map (key) -> dense integer index for accumulation
  const idToIndex = new Map<number, number>();
  let nextIdx = 0;

  if (params.shape === "triangle") {
    const cw = size;
    const ch = size * aspect;
    const cols = Math.ceil(width / cw) + 2;

    for (let y = 0; y < height; y++) {
      const gy = Math.floor(y / ch);
      const v = (y - gy * ch) / ch;
      for (let x = 0; x < width; x++) {
        const gx = Math.floor(x / cw);
        const u = (x - gx * cw) / cw;

        let flipDiag = false;
        if (params.triOrientation === "diag-left") {
          flipDiag = true;
        } else if (params.triOrientation === "alternating") {
          flipDiag = ((gx + gy) & 1) === 1;
        }

        const tri = flipDiag ? (u > v ? 1 : 0) : (u + v > 1 ? 1 : 0);
        const key = (gy * cols + gx) * 2 + tri;
        let idx = idToIndex.get(key);
        if (idx === undefined) {
          idx = nextIdx++;
          idToIndex.set(key, idx);
        }
        const pIdx = y * width + x;
        cellIds[pIdx] = idx;

        if (groutMask) {
          const dxEdge = Math.min(u, 1 - u) * cw;
          const dyEdge = Math.min(v, 1 - v) * ch;
          const diagDist = flipDiag
            ? Math.abs(u - v) / Math.hypot(1 / cw, 1 / ch)
            : Math.abs(u + v - 1) / Math.hypot(1 / cw, 1 / ch);
          if (Math.min(dxEdge, dyEdge, diagDist) < groutHalf) {
            groutMask[pIdx] = 1;
          }
        }
      }
    }
  } else {
    // Hexagon analytical nearest-center mapping
    const flatTop = params.hexOrientation === "flat-top";
    const r = size;

    for (let y = 0; y < height; y++) {
      const py = y / aspect;
      for (let x = 0; x < width; x++) {
        let bestKey = 0;
        let bestDistSq = Infinity;
        let secondDistSq = Infinity;

        if (flatTop) {
          const qApprox = Math.round(x / (1.5 * r));
          const rApprox = Math.round(py / (SQRT3 * r));
          for (let dq = -1; dq <= 1; dq++) {
            const q = qApprox + dq;
            const cx = q * 1.5 * r;
            const yShift = (q & 1) !== 0 ? (SQRT3 * r) / 2 : 0;
            for (let dr = -1; dr <= 1; dr++) {
              const row = rApprox + dr;
              const cy = row * SQRT3 * r + yShift;
              const dx = x - cx;
              const dy = py - cy;
              const dSq = dx * dx + dy * dy;
              if (dSq < bestDistSq) {
                secondDistSq = bestDistSq;
                bestDistSq = dSq;
                bestKey = (row + 4096) * 16384 + (q + 4096);
              } else if (dSq < secondDistSq) {
                secondDistSq = dSq;
              }
            }
          }
        } else {
          const rowApprox = Math.round(py / (1.5 * r));
          const colApprox = Math.round(x / (SQRT3 * r));
          for (let dr = -1; dr <= 1; dr++) {
            const row = rowApprox + dr;
            const cy = row * 1.5 * r;
            const xShift = (row & 1) !== 0 ? (SQRT3 * r) / 2 : 0;
            for (let dc = -1; dc <= 1; dc++) {
              const col = colApprox + dc;
              const cx = col * SQRT3 * r + xShift;
              const dx = x - cx;
              const dy = py - cy;
              const dSq = dx * dx + dy * dy;
              if (dSq < bestDistSq) {
                secondDistSq = bestDistSq;
                bestDistSq = dSq;
                bestKey = (row + 4096) * 16384 + (col + 4096);
              } else if (dSq < secondDistSq) {
                secondDistSq = dSq;
              }
            }
          }
        }

        let idx = idToIndex.get(bestKey);
        if (idx === undefined) {
          idx = nextIdx++;
          idToIndex.set(bestKey, idx);
        }
        const pIdx = y * width + x;
        cellIds[pIdx] = idx;

        if (groutMask && secondDistSq < Infinity) {
          const edgeDist = (Math.sqrt(secondDistSq) - Math.sqrt(bestDistSq)) * 0.5;
          if (edgeDist < groutHalf) {
            groutMask[pIdx] = 1;
          }
        }
      }
    }
  }

  // Pass 1: accumulate sums per cell
  const sumR = new Float64Array(nextIdx);
  const sumG = new Float64Array(nextIdx);
  const sumB = new Float64Array(nextIdx);
  const sumA = new Float64Array(nextIdx);
  const counts = new Int32Array(nextIdx);

  for (let i = 0; i < total; i++) {
    const cid = cellIds[i];
    const p4 = i * 4;
    const a = data[p4 + 3];
    sumR[cid] += data[p4] * a;
    sumG[cid] += data[p4 + 1] * a;
    sumB[cid] += data[p4 + 2] * a;
    sumA[cid] += a;
    counts[cid]++;
  }

  const avgR = new Uint8Array(nextIdx);
  const avgG = new Uint8Array(nextIdx);
  const avgB = new Uint8Array(nextIdx);
  const avgA = new Uint8Array(nextIdx);

  for (let c = 0; c < nextIdx; c++) {
    const aSum = sumA[c];
    avgA[c] = counts[c] > 0 ? Math.round(aSum / counts[c]) : 0;
    if (aSum > 0) {
      avgR[c] = Math.round(sumR[c] / aSum);
      avgG[c] = Math.round(sumG[c] / aSum);
      avgB[c] = Math.round(sumB[c] / aSum);
    }
  }

  // Pass 2: write back averaged cell colors (+ optional grout)
  const out = new Uint8ClampedArray(data.length);
  for (let i = 0; i < total; i++) {
    const p4 = i * 4;
    if (groutMask && groutMask[i] === 1) {
      out[p4] = gr;
      out[p4 + 1] = gg;
      out[p4 + 2] = gb;
      out[p4 + 3] = 255;
    } else {
      const cid = cellIds[i];
      out[p4] = avgR[cid];
      out[p4 + 1] = avgG[cid];
      out[p4 + 2] = avgB[cid];
      out[p4 + 3] = avgA[cid];
    }
  }

  return new ImageData(out, width, height);
}

function blendOverlayChannel(base: number, top: number): number {
  const b = base / 255;
  const t = top / 255;
  const res = b < 0.5 ? 2 * b * t : 1 - 2 * (1 - b) * (1 - t);
  return Math.round(res * 255);
}

/**
 * 5. 图案纹理马赛克 — 无缝纹理平铺 + 混合模式
 */
export function applyPatternMosaic(src: ImageData, params: PatternParams): ImageData {
  const { width, height, data } = src;
  const tile = getTextureTile(params.textureId);
  const tw = tile.width;
  const th = tile.height;
  const tData = tile.data;

  // For color-adaptive blend modes, pre-pixelate base image so original details stay obscured
  const baseData =
    params.blendMode === "normal"
      ? data
      : applyPixelate(src, {
          blockSize: Math.max(4, Math.round(params.colorAdaptSize)),
          lockAspect: true,
          blockWidth: params.colorAdaptSize,
          blockHeight: params.colorAdaptSize,
          offsetX: 0,
          offsetY: 0,
          gridLineWidth: 0,
          gridLineColor: "#000000",
        }).data;

  const out = new Uint8ClampedArray(data.length);
  const invScale = 1 / Math.max(0.2, params.scale);
  const rad = (params.rotation * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const ox = params.offsetX;
  const oy = params.offsetY;
  const mode = params.blendMode;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const rx = (x - ox) * invScale;
      const ry = (y - oy) * invScale;
      const ux = rx * cosA + ry * sinA;
      const uy = -rx * sinA + ry * cosA;

      const tx = ((Math.floor(ux) % tw) + tw) % tw;
      const ty = ((Math.floor(uy) % th) + th) % th;
      const tIdx = (ty * tw + tx) * 4;
      const pIdx = (y * width + x) * 4;

      const tr = tData[tIdx];
      const tg = tData[tIdx + 1];
      const tb = tData[tIdx + 2];

      if (mode === "normal") {
        out[pIdx] = tr;
        out[pIdx + 1] = tg;
        out[pIdx + 2] = tb;
        out[pIdx + 3] = data[pIdx + 3];
      } else if (mode === "multiply") {
        out[pIdx] = Math.round((baseData[pIdx] * tr) / 255);
        out[pIdx + 1] = Math.round((baseData[pIdx + 1] * tg) / 255);
        out[pIdx + 2] = Math.round((baseData[pIdx + 2] * tb) / 255);
        out[pIdx + 3] = data[pIdx + 3];
      } else {
        out[pIdx] = blendOverlayChannel(baseData[pIdx], tr);
        out[pIdx + 1] = blendOverlayChannel(baseData[pIdx + 1], tg);
        out[pIdx + 2] = blendOverlayChannel(baseData[pIdx + 2], tb);
        out[pIdx + 3] = data[pIdx + 3];
      }
    }
  }

  return new ImageData(out, width, height);
}

export function runMosaicAlgorithm<K extends MosaicAlgorithmId>(
  algorithm: K,
  src: ImageData,
  params: MosaicParamsMap[K],
): ImageData {
  switch (algorithm) {
    case "pixelate":
      return applyPixelate(src, params as PixelateParams);
    case "blur":
      return applyGaussianBlur(src, params as BlurParams);
    case "frosted":
      return applyFrostedGlass(src, params as FrostedParams);
    case "geometric":
      return applyGeometricMosaic(src, params as GeometricParams);
    case "pattern":
      return applyPatternMosaic(src, params as PatternParams);
  }
}
