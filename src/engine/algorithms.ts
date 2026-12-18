import { getTextureTile } from "./textures.ts";
import type {
  BlurParams,
  FrostedParams,
  GeometricParams,
  MosaicAlgorithmId,
  MosaicParamsMap,
  PatternParams,
  PixelateParams,
} from "./types.ts";

export interface TextureTileData {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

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
    const y0 = by < 0 ? 0 : by;
    const y1 = by + bh > height ? height : by + bh;
    for (let bx = startX; bx < width; bx += bw) {
      const x0 = bx < 0 ? 0 : bx;
      const x1 = bx + bw > width ? width : bx + bw;

      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;
      const count = (y1 - y0) * (x1 - x0);

      for (let y = y0; y < y1; y++) {
        let idx = (y * width + x0) * 4;
        for (let x = x0; x < x1; x++) {
          const a = data[idx + 3];
          sumR += data[idx] * a;
          sumG += data[idx + 1] * a;
          sumB += data[idx + 2] * a;
          sumA += a;
          idx += 4;
        }
      }

      const avgA = count > 0 ? Math.round(sumA / count) : 0;
      const avgR = sumA > 0 ? Math.round(sumR / sumA) : 0;
      const avgG = sumA > 0 ? Math.round(sumG / sumA) : 0;
      const avgB = sumA > 0 ? Math.round(sumB / sumA) : 0;

      if (lineW === 0) {
        for (let y = y0; y < y1; y++) {
          let idx = (y * width + x0) * 4;
          for (let x = x0; x < x1; x++) {
            out[idx] = avgR;
            out[idx + 1] = avgG;
            out[idx + 2] = avgB;
            out[idx + 3] = avgA;
            idx += 4;
          }
        }
      } else {
        for (let y = y0; y < y1; y++) {
          const isRowBorder = y - by < lineW;
          let idx = (y * width + x0) * 4;
          for (let x = x0; x < x1; x++) {
            if (isRowBorder || x - bx < lineW) {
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

  // Resolve edges once per column, then walk contiguous pixels in both passes.
  const coord = useMirror ? reflectCoord : clampCoord;
  const offsets = new Int32Array(width + radius * 2);
  for (let i = 0; i < offsets.length; i++) offsets[i] = coord(i - radius, width) * 4;
  const stride = width * 4;
  // Keep JS number precision until the same rounding points as direct convolution.
  const row = new Float64Array(stride);
  for (let iter = 0; iter < iterations; iter++) {
    for (let y = 0; y < height; y++) {
      const start = y * stride;
      for (let x = 0; x < width; x++) {
        let r = 0, g = 0, b = 0, a = 0;
        for (let k = 0; k < kSize; k++) {
          const i = start + offsets[x + k];
          const w = kernel[k] * current[i + 3];
          r += current[i] * w;
          g += current[i + 1] * w;
          b += current[i + 2] * w;
          a += w;
        }
        const dst = start + x * 4;
        temp[dst] = r;
        temp[dst + 1] = g;
        temp[dst + 2] = b;
        temp[dst + 3] = a;
      }
    }

    for (let y = 0; y < height; y++) {
      row.fill(0);
      for (let k = 0; k < kSize; k++) {
        const start = coord(y + k - radius, height) * stride;
        const w = kernel[k];
        for (let i = 0; i < stride; i++) row[i] += temp[start + i] * w;
      }
      for (let i = 0; i < stride; i += 4) {
        const dst = y * stride + i;
        const a = row[i + 3];
        current[dst] = a > 0 ? Math.round(row[i] / a) : 0;
        current[dst + 1] = a > 0 ? Math.round(row[i + 1] / a) : 0;
        current[dst + 2] = a > 0 ? Math.round(row[i + 2] / a) : 0;
        current[dst + 3] = Math.round(a);
      }
    }
  }

  return new ImageData(current, width, height);
}

// Index every possible 16-bit angle, without quantizing the original sample.
let frostAngles: { cos: Float64Array; sin: Float64Array } | undefined;
function getFrostAngles() {
  if (!frostAngles) {
    const cos = new Float64Array(65536);
    const sin = new Float64Array(65536);
    for (let i = 0; i < cos.length; i++) {
      const angle = (i / 65535) * Math.PI * 2;
      cos[i] = Math.cos(angle);
      sin[i] = Math.sin(angle);
    }
    frostAngles = { cos, sin };
  }
  return frostAngles;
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
  const angles = isCircle ? getFrostAngles() : null;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const h1 = hash2D(x, y, seed);
      const h2 = hash2D(x + 9973, y + 6151, seed ^ 0x9e3779b9);
      const u1 = (h1 & 0xffff) / 65535;
      const u2 = (h2 & 0xffff) / 65535;

      let dx: number;
      let dy: number;
      if (angles) {
        const index = h1 & 0xffff;
        const dist = Math.sqrt(u2) * radius;
        dx = Math.round(angles.cos[index] * dist);
        dy = Math.round(angles.sin[index] * dist);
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

  let numCells: number;

  if (params.shape === "triangle") {
    const cw = size;
    const ch = size * aspect;
    const cols = Math.ceil(width / cw) + 2;
    numCells = cols * (Math.ceil(height / ch) + 1) * 2;
    const diagonal = Math.hypot(1 / cw, 1 / ch);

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
        const pIdx = y * width + x;
        cellIds[pIdx] = key;

        if (groutMask) {
          const dxEdge = Math.min(u, 1 - u) * cw;
          const dyEdge = Math.min(v, 1 - v) * ch;
          const diagDist = flipDiag
            ? Math.abs(u - v) / diagonal
            : Math.abs(u + v - 1) / diagonal;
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
    // The nearest-center search visits one extra row/column on each side.
    const cols = Math.ceil(width / ((flatTop ? 1.5 : SQRT3) * r)) + 4;
    const rows = Math.ceil(height / aspect / ((flatTop ? SQRT3 : 1.5) * r)) + 4;
    numCells = cols * rows;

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
                bestKey = (row + 1) * cols + q + 1;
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
                bestKey = (row + 1) * cols + col + 1;
              } else if (dSq < secondDistSq) {
                secondDistSq = dSq;
              }
            }
          }
        }

        const pIdx = y * width + x;
        cellIds[pIdx] = bestKey;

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
  const sumR = new Float64Array(numCells);
  const sumG = new Float64Array(numCells);
  const sumB = new Float64Array(numCells);
  const sumA = new Float64Array(numCells);
  const counts = new Int32Array(numCells);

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

  const avgR = new Uint8Array(numCells);
  const avgG = new Uint8Array(numCells);
  const avgB = new Uint8Array(numCells);
  const avgA = new Uint8Array(numCells);

  for (let c = 0; c < numCells; c++) {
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

/**
 * 5. 图案纹理马赛克 — 无缝纹理平铺 + 混合模式
 */
export function applyPatternMosaic(
  src: ImageData,
  params: PatternParams,
  tileOverride?: TextureTileData,
): ImageData {
  const { width, height, data } = src;
  const tile = tileOverride ?? getTextureTile(params.textureId);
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
  const noRotation = params.rotation === 0;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const ox = params.offsetX;
  const oy = params.offsetY;
  const mode = params.blendMode;
  const inv255 = 1 / 255;

  if (noRotation) {
    // Fast path when rotation === 0 (default): precompute tx lookup per x
    const txRow = new Int32Array(width);
    for (let x = 0; x < width; x++) {
      txRow[x] = ((Math.floor((x - ox) * invScale) % tw) + tw) % tw;
    }

    for (let y = 0; y < height; y++) {
      const ty = ((Math.floor((y - oy) * invScale) % th) + th) % th;
      const tRowOffset = ty * tw;
      const pRow = y * width * 4;

      if (mode === "normal") {
        for (let x = 0; x < width; x++) {
          const tIdx = (tRowOffset + txRow[x]) * 4;
          const pIdx = pRow + x * 4;
          out[pIdx] = tData[tIdx];
          out[pIdx + 1] = tData[tIdx + 1];
          out[pIdx + 2] = tData[tIdx + 2];
          out[pIdx + 3] = data[pIdx + 3];
        }
      } else if (mode === "multiply") {
        for (let x = 0; x < width; x++) {
          const tIdx = (tRowOffset + txRow[x]) * 4;
          const pIdx = pRow + x * 4;
          out[pIdx] = (baseData[pIdx] * tData[tIdx] * inv255 + 0.5) | 0;
          out[pIdx + 1] = (baseData[pIdx + 1] * tData[tIdx + 1] * inv255 + 0.5) | 0;
          out[pIdx + 2] = (baseData[pIdx + 2] * tData[tIdx + 2] * inv255 + 0.5) | 0;
          out[pIdx + 3] = data[pIdx + 3];
        }
      } else {
        for (let x = 0; x < width; x++) {
          const tIdx = (tRowOffset + txRow[x]) * 4;
          const pIdx = pRow + x * 4;
          for (let c = 0; c < 3; c++) {
            const b = baseData[pIdx + c] * inv255;
            const t = tData[tIdx + c] * inv255;
            const res = b < 0.5 ? 2 * b * t : 1 - 2 * (1 - b) * (1 - t);
            out[pIdx + c] = (res * 255 + 0.5) | 0;
          }
          out[pIdx + 3] = data[pIdx + 3];
        }
      }
    }

    return new ImageData(out, width, height);
  }

  for (let y = 0; y < height; y++) {
    const ry = (y - oy) * invScale;
    const rySin = ry * sinA;
    const ryCos = ry * cosA;
    const pRow = y * width * 4;

    for (let x = 0; x < width; x++) {
      const rx = (x - ox) * invScale;
      const ux = rx * cosA + rySin;
      const uy = -rx * sinA + ryCos;

      const tx = ((Math.floor(ux) % tw) + tw) % tw;
      const ty = ((Math.floor(uy) % th) + th) % th;
      const tIdx = (ty * tw + tx) * 4;
      const pIdx = pRow + x * 4;

      const tr = tData[tIdx];
      const tg = tData[tIdx + 1];
      const tb = tData[tIdx + 2];

      if (mode === "normal") {
        out[pIdx] = tr;
        out[pIdx + 1] = tg;
        out[pIdx + 2] = tb;
        out[pIdx + 3] = data[pIdx + 3];
      } else if (mode === "multiply") {
        out[pIdx] = (baseData[pIdx] * tr * inv255 + 0.5) | 0;
        out[pIdx + 1] = (baseData[pIdx + 1] * tg * inv255 + 0.5) | 0;
        out[pIdx + 2] = (baseData[pIdx + 2] * tb * inv255 + 0.5) | 0;
        out[pIdx + 3] = data[pIdx + 3];
      } else {
        for (let c = 0; c < 3; c++) {
          const b = baseData[pIdx + c] * inv255;
          const t = tData[tIdx + c] * inv255;
          const res = b < 0.5 ? 2 * b * t : 1 - 2 * (1 - b) * (1 - t);
          out[pIdx + c] = (res * 255 + 0.5) | 0;
        }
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
  tileOverride?: TextureTileData,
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
      return applyPatternMosaic(src, params as PatternParams, tileOverride);
  }
}
