import type { PatternTextureId } from "./types";

export interface TexturePreset {
  id: PatternTextureId;
  name: string;
  subtitle: string;
  getTile: () => ImageData;
  getPreviewUrl: () => string;
}

const tileCache = new Map<PatternTextureId, ImageData>();
const previewCache = new Map<PatternTextureId, string>();

function makeTileCanvas(size: number, draw: (ctx: CanvasRenderingContext2D, s: number) => void): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d")!;
  draw(ctx, size);
  return c;
}

function createTileCanvas(id: PatternTextureId): HTMLCanvasElement {
  switch (id) {
    case "color-tiles":
      return makeTileCanvas(64, (ctx, s) => {
        // Warm geometric mosaic tile pattern
        const palette = [
          "#d8d4cb",
          "#b9c4be",
          "#c9b8a8",
          "#9eb0b5",
          "#e4dfd7",
          "#8f9ea3",
          "#c6c9bc",
          "#b1a59b",
        ];
        const cell = s / 4;
        for (let gy = 0; gy < 4; gy++) {
          for (let gx = 0; gx < 4; gx++) {
            const idx = (gx * 3 + gy * 5) % palette.length;
            ctx.fillStyle = palette[idx];
            ctx.fillRect(gx * cell, gy * cell, cell, cell);
            // Subtle inner diagonal facet
            ctx.fillStyle = "rgba(255,255,255,0.16)";
            ctx.beginPath();
            if ((gx + gy) % 2 === 0) {
              ctx.moveTo(gx * cell, gy * cell);
              ctx.lineTo((gx + 1) * cell, gy * cell);
              ctx.lineTo(gx * cell, (gy + 1) * cell);
            } else {
              ctx.moveTo((gx + 1) * cell, gy * cell);
              ctx.lineTo((gx + 1) * cell, (gy + 1) * cell);
              ctx.lineTo(gx * cell, (gy + 1) * cell);
            }
            ctx.closePath();
            ctx.fill();
            // Hairline border
            ctx.strokeStyle = "rgba(0,0,0,0.08)";
            ctx.lineWidth = 1;
            ctx.strokeRect(gx * cell + 0.5, gy * cell + 0.5, cell - 1, cell - 1);
          }
        }
      });

    case "checker-grid":
      return makeTileCanvas(32, (ctx, s) => {
        const h = s / 2;
        ctx.fillStyle = "#e5e7eb";
        ctx.fillRect(0, 0, s, s);
        ctx.fillStyle = "#9ca3af";
        ctx.fillRect(0, 0, h, h);
        ctx.fillRect(h, h, h, h);
      });

    case "polka-dots":
      return makeTileCanvas(32, (ctx, s) => {
        ctx.fillStyle = "#f1f0ec";
        ctx.fillRect(0, 0, s, s);
        const pts = [
          [8, 8, "#334155", 5.2],
          [24, 24, "#334155", 5.2],
          [24, 8, "#94a3b8", 4.0],
          [8, 24, "#94a3b8", 4.0],
        ] as const;
        for (const [x, y, color, r] of pts) {
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
        }
      });

    case "woven-twill":
      return makeTileCanvas(32, (ctx, s) => {
        ctx.fillStyle = "#dadde2";
        ctx.fillRect(0, 0, s, s);
        ctx.strokeStyle = "#8d96a5";
        ctx.lineWidth = 4;
        for (let i = -s; i < s * 2; i += 8) {
          ctx.beginPath();
          ctx.moveTo(i, 0);
          ctx.lineTo(i + s, s);
          ctx.stroke();
        }
        ctx.strokeStyle = "rgba(255,255,255,0.45)";
        ctx.lineWidth = 1.5;
        for (let i = -s; i < s * 2; i += 8) {
          ctx.beginPath();
          ctx.moveTo(i + 3, 0);
          ctx.lineTo(i + s + 3, s);
          ctx.stroke();
        }
      });

    case "oil-grain":
      return makeTileCanvas(64, (ctx, s) => {
        ctx.fillStyle = "#d6d3ce";
        ctx.fillRect(0, 0, s, s);
        const strokes = [
          [6, 10, 26, 7, "#b4ada3"],
          [34, 8, 24, 9, "#e6e2dc"],
          [14, 24, 30, 8, "#9ea4ab"],
          [44, 26, 18, 8, "#c2b9ad"],
          [4, 42, 24, 9, "#e4e0d8"],
          [28, 44, 32, 8, "#a7afb5"],
          [10, 56, 28, 6, "#bdb5aa"],
          [42, 54, 20, 7, "#d9d6cf"],
        ] as const;
        for (const [x, y, w, h, color] of strokes) {
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.roundRect(x, y, w, h, h / 2);
          ctx.fill();
          // Wrap horizontally for seamless tiling
          if (x + w > s) {
            ctx.beginPath();
            ctx.roundRect(x - s, y, w, h, h / 2);
            ctx.fill();
          }
        }
      });
  }
}

export function getTextureTile(id: PatternTextureId): ImageData {
  const cached = tileCache.get(id);
  if (cached) return cached;
  const canvas = createTileCanvas(id);
  const ctx = canvas.getContext("2d")!;
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  tileCache.set(id, data);
  return data;
}

export function getTexturePreviewUrl(id: PatternTextureId): string {
  const cached = previewCache.get(id);
  if (cached) return cached;
  const canvas = createTileCanvas(id);
  const url = canvas.toDataURL("image/png");
  previewCache.set(id, url);
  return url;
}

export const TEXTURE_PRESETS: TexturePreset[] = [
  {
    id: "color-tiles",
    name: "彩格拼贴",
    subtitle: "经典花纹",
    getTile: () => getTextureTile("color-tiles"),
    getPreviewUrl: () => getTexturePreviewUrl("color-tiles"),
  },
  {
    id: "checker-grid",
    name: "灰白格纹",
    subtitle: "中性棋盘",
    getTile: () => getTextureTile("checker-grid"),
    getPreviewUrl: () => getTexturePreviewUrl("checker-grid"),
  },
  {
    id: "polka-dots",
    name: "点阵波点",
    subtitle: "圆点底纹",
    getTile: () => getTextureTile("polka-dots"),
    getPreviewUrl: () => getTexturePreviewUrl("polka-dots"),
  },
  {
    id: "woven-twill",
    name: "斜纹织布",
    subtitle: "细腻纹理",
    getTile: () => getTextureTile("woven-twill"),
    getPreviewUrl: () => getTexturePreviewUrl("woven-twill"),
  },
  {
    id: "oil-grain",
    name: "柔和肌理",
    subtitle: "笔触质感",
    getTile: () => getTextureTile("oil-grain"),
    getPreviewUrl: () => getTexturePreviewUrl("oil-grain"),
  },
];
