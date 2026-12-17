export type MosaicAlgorithmId =
  | "pixelate"
  | "blur"
  | "frosted"
  | "geometric"
  | "pattern";

export type ApplyMode = "brush" | "eraser" | "rect" | "ellipse" | "full";

export interface PixelateParams {
  blockSize: number;
  lockAspect: boolean;
  blockWidth: number;
  blockHeight: number;
  offsetX: number;
  offsetY: number;
  gridLineWidth: number;
  gridLineColor: string;
}

export interface BlurParams {
  radius: number;
  autoSigma: boolean;
  sigma: number;
  edgeMode: "clamp" | "mirror";
  iterations: number;
}

export interface FrostedParams {
  radius: number;
  seed: number;
  smoothness: number;
  samplingShape: "circle" | "square";
}

export interface GeometricParams {
  shape: "hexagon" | "triangle";
  cellSize: number;
  hexOrientation: "flat-top" | "pointy-top";
  triOrientation: "alternating" | "diag-left" | "diag-right";
  aspectRatio: number;
  groutWidth: number;
  groutColor: string;
}

export type PatternTextureId =
  | "color-tiles"
  | "checker-grid"
  | "polka-dots"
  | "woven-twill"
  | "oil-grain";

export interface PatternParams {
  textureId: PatternTextureId;
  scale: number;
  rotation: number;
  blendMode: "normal" | "multiply" | "overlay";
  colorAdaptSize: number;
  offsetX: number;
  offsetY: number;
}

export interface MosaicParamsMap {
  pixelate: PixelateParams;
  blur: BlurParams;
  frosted: FrostedParams;
  geometric: GeometricParams;
  pattern: PatternParams;
}

export interface EditorLayerParams {
  applyMode: ApplyMode;
  opacity: number; // 0 - 100
  brushSize: number; // 8 - 180
  feather: number; // 0 - 100
}

export const DEFAULT_MOSAIC_PARAMS: MosaicParamsMap = {
  pixelate: {
    blockSize: 16,
    lockAspect: true,
    blockWidth: 16,
    blockHeight: 16,
    offsetX: 0,
    offsetY: 0,
    gridLineWidth: 0,
    gridLineColor: "#000000",
  },
  blur: {
    radius: 16,
    autoSigma: true,
    sigma: 5.3,
    edgeMode: "clamp",
    iterations: 1,
  },
  frosted: {
    radius: 12,
    seed: 42,
    smoothness: 1,
    samplingShape: "circle",
  },
  geometric: {
    shape: "hexagon",
    cellSize: 18,
    hexOrientation: "flat-top",
    triOrientation: "alternating",
    aspectRatio: 1.0,
    groutWidth: 0,
    groutColor: "#000000",
  },
  pattern: {
    textureId: "color-tiles",
    scale: 1.0,
    rotation: 0,
    blendMode: "normal",
    colorAdaptSize: 18,
    offsetX: 0,
    offsetY: 0,
  },
};

export const DEFAULT_LAYER_PARAMS: EditorLayerParams = {
  applyMode: "brush",
  opacity: 100,
  brushSize: 44,
  feather: 18,
};

export interface AlgorithmMeta {
  id: MosaicAlgorithmId;
  name: string;
  shortName: string;
  implementation: string;
  description: string;
}

export const ALGORITHM_METAS: AlgorithmMeta[] = [
  {
    id: "pixelate",
    name: "方格像素化",
    shortName: "方格",
    implementation: "区块均值法",
    description: "按网格累加像素求平均回填，色彩准确不跳色，通用打码标准。",
  },
  {
    id: "blur",
    name: "模糊马赛克",
    shortName: "模糊",
    implementation: "可分离高斯模糊",
    description: "水平与垂直两次一维高斯卷积，边缘柔和顺滑，无方向伪影。",
  },
  {
    id: "frosted",
    name: "毛玻璃马赛克",
    shortName: "毛玻璃",
    implementation: "邻域随机偏移",
    description: "在散射半径内确定性随机采样邻域像素，模拟磨砂玻璃折射颗粒感。",
  },
  {
    id: "geometric",
    name: "几何网格马赛克",
    shortName: "几何",
    implementation: "解析网格映射与均值填充",
    description: "公式化划分六边形蜂窝或交替三角形单元，两遍扫描精确求色块均值。",
  },
  {
    id: "pattern",
    name: "图案纹理马赛克",
    shortName: "图案",
    implementation: "无缝平铺纹理与遮罩合成",
    description: "平铺无缝底纹覆盖或与底图均色混合，支持彩格与多种风格底纹。",
  },
];
