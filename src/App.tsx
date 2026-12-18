import * as React from "react";
import type { KubaiIconComponent } from "kubai-icons-react";
import {
  CircleDashed,
  Copy,
  Download,
  Droplets,
  Eraser,
  Eye,
  Grid,
  Hexagon,
  ImagePlus,
  Minus,
  Moon,
  Paintbrush,
  Redo2,
  RotateCcw,
  Ruler,
  Scan,
  Sliders,
  Sparkles,
  SquareDashed,
  SquareSplitHorizontal,
  Sun,
  SwatchBook,
  Trash,
  Undo2,
  Upload,
  X,
} from "kubai-icons-react/line";
import { Toaster, toast } from "sonner";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Panel, PanelRow } from "@/components/ui/panel";
import { Separator } from "@/components/ui/separator";
import { Kbd } from "@/components/ui/kbd";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  AlgorithmInspector,
  LayerInspector,
} from "@/components/ParamControls";
import { CanvasWorkspace } from "@/components/CanvasWorkspace";
import { drawComposite } from "@/engine/composite";
import { runMosaicAlgorithm } from "@/engine/algorithms";
import { MosaicScheduler } from "@/engine/MosaicScheduler";
import {
  ALGORITHM_METAS,
  DEFAULT_LAYER_PARAMS,
  DEFAULT_MOSAIC_PARAMS,
  type ApplyMode,
  type EditorLayerParams,
  type MosaicAlgorithmId,
  type MosaicParamsMap,
} from "@/engine/types";

interface MosaicCacheEntry {
  source: HTMLCanvasElement;
  algorithm: MosaicAlgorithmId;
  params: MosaicParamsMap[MosaicAlgorithmId];
  canvas: HTMLCanvasElement;
  version: number;
}

const MAX_WORKING_DIM = 1920;
const MAX_HISTORY = 25;

const ALGO_ICONS: Record<MosaicAlgorithmId, KubaiIconComponent> = {
  pixelate: Grid,
  blur: Droplets,
  frosted: Sparkles,
  geometric: Hexagon,
  pattern: SwatchBook,
};

const TOOL_MODES: {
  id: ApplyMode;
  label: string;
  tip: string;
  shortcut: string;
  icon: KubaiIconComponent;
}[] = [
  { id: "brush", label: "画笔", tip: "涂抹打码 · Shift 画直线", shortcut: "B", icon: Paintbrush },
  { id: "eraser", label: "橡皮", tip: "擦除马赛克 · Shift 直线擦除", shortcut: "E", icon: Eraser },
  { id: "rect", label: "框选", tip: "拖拽矩形区域打码", shortcut: "R", icon: SquareDashed },
  { id: "ellipse", label: "椭圆", tip: "拖拽椭圆区域打码", shortcut: "O", icon: CircleDashed },
  { id: "full", label: "全图", tip: "对整张图片应用马赛克", shortcut: "F", icon: Scan },
];

function cloneCanvasToMaxDim(img: HTMLImageElement): HTMLCanvasElement {
  const { naturalWidth: rawW, naturalHeight: rawH } = img;
  const scale = Math.min(1, MAX_WORKING_DIM / Math.max(rawW, rawH));
  const w = Math.max(1, Math.round(rawW * scale));
  const h = Math.max(1, Math.round(rawH * scale));

  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  ctx.drawImage(img, 0, 0, w, h);
  return c;
}

function rubberband(overshoot: number, dimension = 220, constant = 0.45): number {
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
}

function getExportFilename(now: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  const date = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `mosaic-${date}-${time}.png`;
}

function getCoreSummary(algorithm: MosaicAlgorithmId, params: MosaicParamsMap): string {
  switch (algorithm) {
    case "pixelate":
      return params.pixelate.lockAspect
        ? `${params.pixelate.blockSize}px`
        : `${params.pixelate.blockWidth}×${params.pixelate.blockHeight}`;
    case "blur":
      return `${params.blur.radius}px`;
    case "frosted":
      return `${params.frosted.radius}px`;
    case "geometric":
      return `${params.geometric.cellSize}px`;
    case "pattern":
      return `${params.pattern.scale.toFixed(1)}×`;
  }
}

export function App() {
  const [theme, setTheme] = React.useState<"dark" | "light">("dark");
  const [algorithm, setAlgorithm] = React.useState<MosaicAlgorithmId>("pixelate");
  const [params, setParams] = React.useState<MosaicParamsMap>(DEFAULT_MOSAIC_PARAMS);
  const [layer, setLayer] = React.useState<EditorLayerParams>(DEFAULT_LAYER_PARAMS);
  const [advancedOpen, setAdvancedOpen] = React.useState(false);

  // Collapsible desktop sidebars + mobile drawer
  const [leftOpen, setLeftOpen] = React.useState(true);
  const [rightOpen, setRightOpen] = React.useState(true);
  const [mobileSheetOpen, setMobileSheetOpen] = React.useState(false);
  const [landingDragOver, setLandingDragOver] = React.useState(false);

  const [sourceCanvas, setSourceCanvas] = React.useState<HTMLCanvasElement | null>(null);
  const [maskCanvas, setMaskCanvas] = React.useState<HTMLCanvasElement | null>(null);
  const [mosaic, setMosaic] = React.useState<MosaicCacheEntry | null>(null);
  const [maskVersion, setMaskVersion] = React.useState(0);

  const [compareSplit, setCompareSplit] = React.useState(false);
  const [peekingOriginal, setPeekingOriginal] = React.useState(false);
  const [straightLineLock, setStraightLineLock] = React.useState(false);

  // Only alpha is used for compositing. Keep one byte per pixel per snapshot.
  const historyRef = React.useRef<Uint8ClampedArray[]>([]);
  const historyIndexRef = React.useRef<number>(-1);
  const [historyMeta, setHistoryMeta] = React.useState({ canUndo: false, canRedo: false });

  // Hold-to-clear mask state (emil-design-eng asymmetric hold pattern)
  const [holdingClear, setHoldingClear] = React.useState(false);
  const clearTimerRef = React.useRef<number | null>(null);
  const holdStartRef = React.useRef<number>(0);

  // Mobile sheet 1:1 drag-to-dismiss refs (apple-design + animation-performance)
  const sheetPanelRef = React.useRef<HTMLDivElement>(null);
  const sheetBackdropRef = React.useRef<HTMLDivElement>(null);
  const sheetDragRef = React.useRef<{
    pointerId: number;
    startY: number;
    lastY: number;
    lastTime: number;
    velocityY: number;
    offsetY: number;
  } | null>(null);

  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const loadIdRef = React.useRef(0);
  const sourceImageDataRef = React.useRef<ImageData | null>(null);

  const schedulerRef = React.useRef<MosaicScheduler | null>(null);
  const mosaicVersionRef = React.useRef(0);
  const mosaicCacheRef = React.useRef<Map<MosaicAlgorithmId, MosaicCacheEntry>>(new Map());
  const activeAlgorithmRef = React.useRef(algorithm);

  const handleSheetDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (sheetDragRef.current) return; // multi-touch protection
    e.currentTarget.setPointerCapture(e.pointerId);
    sheetDragRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      lastY: e.clientY,
      lastTime: performance.now(),
      velocityY: 0,
      offsetY: 0,
    };
    if (sheetPanelRef.current) {
      sheetPanelRef.current.style.transition = "none";
    }
    if (sheetBackdropRef.current) {
      sheetBackdropRef.current.style.transition = "none";
    }
  };

  const handleSheetDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = sheetDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const now = performance.now();
    const dt = Math.max(1, now - drag.lastTime);
    const dy = e.clientY - drag.startY;
    drag.velocityY = (e.clientY - drag.lastY) / dt;
    drag.lastY = e.clientY;
    drag.lastTime = now;

    // Downward 1:1 tracking; upward rubber-band boundary resistance (apple-design §9)
    const visualY = dy < 0 ? rubberband(dy, 220, 0.45) : dy;
    drag.offsetY = dy;

    if (sheetPanelRef.current) {
      sheetPanelRef.current.style.transform = `translate3d(0, ${visualY}px, 0)`;
    }
    if (sheetBackdropRef.current) {
      const progress = Math.max(0, Math.min(1, 1 - Math.max(0, dy) / 320));
      sheetBackdropRef.current.style.opacity = String(progress);
    }
  };

  const handleSheetDragEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = sheetDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const shouldDismiss = drag.offsetY >= 90 || drag.velocityY > 0.35;
    sheetDragRef.current = null;

    if (sheetPanelRef.current) {
      sheetPanelRef.current.style.transition = "";
      sheetPanelRef.current.style.transform = "";
    }
    if (sheetBackdropRef.current) {
      sheetBackdropRef.current.style.transition = "";
      sheetBackdropRef.current.style.opacity = "";
    }

    if (shouldDismiss) {
      setMobileSheetOpen(false);
    }
  };

  const hasImage = sourceCanvas !== null;

  // Sync dark class + mobile status bar theme-color meta tag
  React.useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (meta) {
      meta.content = theme === "dark" ? "#1a1a1a" : "#e4e5ea";
    }
  }, [theme]);

  const syncHistoryMeta = React.useCallback(() => {
    setHistoryMeta({
      canUndo: historyIndexRef.current > 0,
      canRedo: historyIndexRef.current < historyRef.current.length - 1,
    });
  }, []);

  const pushMaskSnapshot = React.useCallback(
    (mask: HTMLCanvasElement) => {
      const ctx = mask.getContext("2d");
      if (!ctx) return;
      const { data } = ctx.getImageData(0, 0, mask.width, mask.height);
      const snap = new Uint8ClampedArray(mask.width * mask.height);
      for (let i = 0; i < snap.length; i++) snap[i] = data[i * 4 + 3];
      const trimmed = historyRef.current.slice(0, historyIndexRef.current + 1);
      trimmed.push(snap);
      if (trimmed.length > MAX_HISTORY) {
        trimmed.shift();
      }
      historyRef.current = trimmed;
      historyIndexRef.current = trimmed.length - 1;
      syncHistoryMeta();
    },
    [syncHistoryMeta],
  );

  const writeImageDataToCache = React.useCallback(
    (
      algo: MosaicAlgorithmId,
      source: HTMLCanvasElement,
      algoParams: MosaicParamsMap[MosaicAlgorithmId],
      imageData: ImageData,
    ): MosaicCacheEntry => {
      const existing = mosaicCacheRef.current.get(algo);
      const canvas = existing?.canvas ?? document.createElement("canvas");
      if (canvas.width !== imageData.width || canvas.height !== imageData.height) {
        canvas.width = imageData.width;
        canvas.height = imageData.height;
      }
      canvas.getContext("2d")!.putImageData(imageData, 0, 0);
      const entry: MosaicCacheEntry = {
        source,
        algorithm: algo,
        params: algoParams,
        canvas,
        version: ++mosaicVersionRef.current,
      };
      mosaicCacheRef.current.set(algo, entry);
      return entry;
    },
    [],
  );

  const releaseMosaicCache = React.useCallback(() => {
    for (const entry of mosaicCacheRef.current.values()) {
      entry.canvas.width = 0;
      entry.canvas.height = 0;
    }
    mosaicCacheRef.current.clear();
  }, []);

  React.useLayoutEffect(() => {
    const src = sourceImageDataRef.current;
    if (!sourceCanvas || !src) return;
    const scheduler = new MosaicScheduler(
      src,
      (id, settings) => mosaicCacheRef.current.get(id)?.params === settings,
      (id, settings, image) => {
        const entry = writeImageDataToCache(id, sourceCanvas, settings, image);
        if (id === activeAlgorithmRef.current) setMosaic(entry);
      },
      () => toast.error("马赛克渲染失败，请调整参数后重试"),
    );
    schedulerRef.current = scheduler;
    return () => {
      scheduler.dispose();
      schedulerRef.current = null;
      releaseMosaicCache();
    };
  }, [sourceCanvas, writeImageDataToCache, releaseMosaicCache]);

  // Preserve the user's current applyMode when loading images
  const loadSourceCanvas = React.useCallback(
    (normalized: HTMLCanvasElement) => {
      const srcCtx = normalized.getContext("2d")!;
      const srcData = srcCtx.getImageData(0, 0, normalized.width, normalized.height);
      sourceImageDataRef.current = srcData;

      const nextMask = document.createElement("canvas");
      nextMask.width = normalized.width;
      nextMask.height = normalized.height;
      nextMask.getContext("2d", { willReadFrequently: true });

      historyRef.current = [];
      historyIndexRef.current = -1;
      pushMaskSnapshot(nextMask);

      setSourceCanvas(normalized);
      setMaskCanvas(nextMask);
      setMosaic(null);
      setPeekingOriginal(false);
      setCompareSplit(false);
      setMaskVersion((v) => v + 1);
    },
    [pushMaskSnapshot],
  );

  const activeAlgoParams = params[algorithm];
  const selectAlgorithm = (id: MosaicAlgorithmId) => {
    const cached = mosaicCacheRef.current.get(id);
    if (cached?.source === sourceCanvas && cached?.params === params[id]) {
      setMosaic(cached);
    }
    setAlgorithm(id);
  };

  React.useLayoutEffect(() => {
    activeAlgorithmRef.current = algorithm;
    schedulerRef.current?.select(algorithm, params);
  }, [algorithm, params, sourceCanvas]);

  const handleUpdateParams = React.useCallback(
    <K extends MosaicAlgorithmId>(algo: K, patch: Partial<MosaicParamsMap[K]>) => {
      setParams((prev) => ({
        ...prev,
        [algo]: { ...prev[algo], ...patch },
      }));
    },
    [],
  );

  const handleResetActiveParams = () => {
    setParams((prev) => ({
      ...prev,
      [algorithm]: { ...DEFAULT_MOSAIC_PARAMS[algorithm] },
    }));
    toast("已恢复默认参数");
  };

  const handleStrokeCommit = React.useCallback(() => {
    if (!maskCanvas) return;
    pushMaskSnapshot(maskCanvas);
    setMaskVersion((v) => v + 1);
  }, [maskCanvas, pushMaskSnapshot]);

  const moveHistory = React.useCallback(
    (delta: -1 | 1) => {
      const index = historyIndexRef.current + delta;
      const snap = historyRef.current[index];
      if (!maskCanvas || !snap || layer.applyMode === "full") return;
      const ctx = maskCanvas.getContext("2d")!;
      const mask = ctx.createImageData(maskCanvas.width, maskCanvas.height);
      for (let i = 0; i < snap.length; i++) mask.data[i * 4 + 3] = snap[i];
      ctx.putImageData(mask, 0, 0);
      historyIndexRef.current = index;
      setMaskVersion((v) => v + 1);
      syncHistoryMeta();
    },
    [maskCanvas, layer.applyMode, syncHistoryMeta],
  );

  const clearMaskNow = React.useCallback(() => {
    if (!maskCanvas) return;
    const ctx = maskCanvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, maskCanvas.width, maskCanvas.height);
    pushMaskSnapshot(maskCanvas);
    setMaskVersion((v) => v + 1);
    if (layer.applyMode === "full") {
      setLayer((prev) => ({ ...prev, applyMode: "brush" }));
    }
    toast("已清空涂抹");
  }, [maskCanvas, pushMaskSnapshot, layer.applyMode]);

  const startHoldClear = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.pointerType !== "touch" && e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    holdStartRef.current = performance.now();
    setHoldingClear(true);
    clearTimerRef.current = window.setTimeout(() => {
      setHoldingClear(false);
      clearTimerRef.current = null;
      clearMaskNow();
    }, 950);
  };

  const cancelHoldClear = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (clearTimerRef.current !== null) {
      window.clearTimeout(clearTimerRef.current);
      clearTimerRef.current = null;
      if (performance.now() - holdStartRef.current < 400) {
        toast("长按以清空涂抹", { id: "hold-clear-hint" });
      }
    }
    setHoldingClear(false);
  };

  // Load image from File (upload, drag-drop, or clipboard paste)
  const loadImageFile = React.useCallback(
    (file: File) => {
      const loadId = ++loadIdRef.current;
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        if (loadId !== loadIdRef.current) return;
        try {
          loadSourceCanvas(cloneCanvasToMaxDim(img));
          toast.success("已载入图片");
        } catch {
          toast.error("无法读取图片，请尝试其他图片");
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        if (loadId !== loadIdRef.current) return;
        toast.error("图片解析失败，请尝试 PNG 或 JPG 格式");
      };
      img.src = url;
    },
    [loadSourceCanvas],
  );

  // Keep export/copy controls steady while dragging sliders; if clicked before the
  // background worker finishes, compute the current mosaic synchronously so exports are never stale.
  const buildExportCanvas = () => {
    if (!sourceCanvas) return null;
    const cached = mosaicCacheRef.current.get(algorithm);
    const isFresh =
      cached !== undefined &&
      cached.source === sourceCanvas &&
      cached.params === activeAlgoParams;
    let effectCanvas = isFresh ? cached.canvas : null;
    if (!effectCanvas) {
      const srcData = sourceImageDataRef.current;
      if (!srcData) return null;
      const imageData = runMosaicAlgorithm(algorithm, srcData, activeAlgoParams);
      const entry = writeImageDataToCache(algorithm, sourceCanvas, activeAlgoParams, imageData);
      effectCanvas = entry.canvas;
      setMosaic(entry);
    }
    const out = document.createElement("canvas");
    drawComposite(
      out,
      sourceCanvas,
      effectCanvas,
      layer.applyMode === "full" ? null : maskCanvas,
      layer.opacity,
    );
    return out;
  };

  const handleDownloadPng = () => {
    const out = buildExportCanvas();
    if (!out) return;
    out.toBlob((blob) => {
      if (!blob) {
        toast.error("PNG 导出失败，请重试");
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = getExportFilename(new Date());
      a.click();
      URL.revokeObjectURL(url);
      toast.success("已导出 PNG");
    }, "image/png");
  };

  const handleCopyImage = async () => {
    const out = buildExportCanvas();
    if (!out) return;
    try {
      const blob = await new Promise<Blob | null>((resolve) =>
        out.toBlob(resolve, "image/png"),
      );
      if (!blob) throw new Error("Blob failed");
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      toast.success("已复制到剪贴板");
    } catch {
      toast.error("当前环境不支持复制图片，请使用导出 PNG");
    }
  };

  // Global keyboard shortcuts (instant, zero animation) & Ctrl+V paste
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }

      if (hasImage && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        moveHistory(e.shiftKey ? 1 : -1);
        return;
      }

      if (!hasImage || e.ctrlKey || e.metaKey || e.altKey) return;

      const k = e.key.toLowerCase();
      if (k === "b") setLayer((p) => ({ ...p, applyMode: "brush" }));
      else if (k === "e") setLayer((p) => ({ ...p, applyMode: "eraser" }));
      else if (k === "r") setLayer((p) => ({ ...p, applyMode: "rect" }));
      else if (k === "o") setLayer((p) => ({ ...p, applyMode: "ellipse" }));
      else if (k === "f") setLayer((p) => ({ ...p, applyMode: "full" }));
      else if (k === "[") {
        setLayer((p) => ({ ...p, brushSize: Math.max(8, p.brushSize - 8) }));
      } else if (k === "]") {
        setLayer((p) => ({ ...p, brushSize: Math.min(180, p.brushSize + 8) }));
      } else if (e.key === "\\") {
        setPeekingOriginal(true);
      } else if (e.key === "Escape") {
        setMobileSheetOpen(false);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "\\") setPeekingOriginal(false);
    };

    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            loadImageFile(file);
            break;
          }
        }
      }
    };

    const stopPeeking = () => setPeekingOriginal(false);
    window.addEventListener("blur", stopPeeking);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("blur", stopPeeking);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("paste", onPaste);
    };
  }, [hasImage, moveHistory, loadImageFile]);

  const activeMeta =
    ALGORITHM_METAS.find((m) => m.id === algorithm) ?? ALGORITHM_METAS[0];
  const ActiveAlgoIcon = ALGO_ICONS[algorithm];
  const coreSummary = getCoreSummary(algorithm, params);
  const canStraightLine = layer.applyMode === "brush" || layer.applyMode === "eraser";
  const straightLineActive = straightLineLock && canStraightLine;

  const renderInspectorBody = () => (
    <>
      <AlgorithmInspector
        algorithm={algorithm}
        params={params}
        onUpdate={handleUpdateParams}
        advancedOpen={advancedOpen}
        onToggleAdvanced={() => setAdvancedOpen((v) => !v)}
      />

      <div className="mt-5">
        <LayerInspector
          layer={layer}
          onChange={(patch) => setLayer((prev) => ({ ...prev, ...patch }))}
        />
      </div>
    </>
  );

  return (
    <TooltipProvider delay={320}>
      <div className="relative h-[100dvh] w-screen overflow-hidden bg-background text-foreground">
        {/* Hidden file input */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) loadImageFile(file);
            e.target.value = "";
          }}
        />

        {/* Full-Viewport Background Stage: Image Picker on Launch, or Infinite Canvas once loaded */}
        {!hasImage ? (
          <main
            onDragOver={(e) => {
              e.preventDefault();
              if (!landingDragOver) setLandingDragOver(true);
            }}
            onDragLeave={(e) => {
              if (e.currentTarget.contains(e.relatedTarget as Node)) return;
              setLandingDragOver(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setLandingDragOver(false);
              const file = Array.from(e.dataTransfer.files).find((f) =>
                f.type.startsWith("image/"),
              );
              if (file) loadImageFile(file);
            }}
            className="relative flex h-full w-full items-center justify-center overflow-hidden bg-background p-4"
          >
            <div
              className="pointer-events-none absolute inset-0 opacity-35"
              style={{
                backgroundImage:
                  "radial-gradient(circle, var(--border) 1px, transparent 1px)",
                backgroundSize: "24px 24px",
              }}
            />

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className={cn(
                "dropzone-card glass-panel tactile-press relative flex w-full max-w-[360px] cursor-pointer flex-col items-center justify-center gap-4 rounded-2xl px-8 py-12 text-center outline-none transition-[transform,border-color] duration-180",
                landingDragOver && "scale-[1.01] ring-2 ring-brand/60",
              )}
              style={{ transitionTimingFunction: "var(--ease-out)" }}
            >
              <div className="flex size-12 items-center justify-center rounded-xl bg-muted/80 text-foreground">
                {landingDragOver ? (
                  <Upload size={20} strokeWidth={1.8} trigger="none" className="size-5" />
                ) : (
                  <ImagePlus size={20} strokeWidth={1.8} trigger="auto" className="size-5" />
                )}
              </div>

              <div className="space-y-1.5">
                <div className="text-[15px] font-semibold tracking-[-0.015em] text-foreground">
                  {landingDragOver ? "松开载入图片" : "选择图片"}
                </div>
                <div className="flex items-center justify-center gap-1.5 text-[12px] text-muted-foreground">
                  <span>拖拽或</span>
                  <Kbd>Ctrl+V</Kbd>
                </div>
              </div>
            </button>
          </main>
        ) : (
          <div className="relative h-full w-full">
            <CanvasWorkspace
              sourceCanvas={sourceCanvas}
              mosaicCanvas={mosaic?.canvas ?? null}
              mosaicVersion={mosaic?.version ?? 0}
              maskCanvas={maskCanvas}
              maskVersion={maskVersion}
              applyMode={layer.applyMode}
              opacity={layer.opacity}
              brushSize={layer.brushSize}
              feather={layer.feather}
              straightLineLock={straightLineLock}
              compareSplit={compareSplit}
              peekingOriginal={peekingOriginal}
              onStrokeCommit={handleStrokeCommit}
              onFileDrop={loadImageFile}
            />
          </div>
        )}

        {/* Top Floating Solid Glass Header */}
        <header
          className="glass-panel absolute z-30 flex h-11 items-center justify-between gap-2 rounded-lg px-2.5 max-[360px]:gap-1 max-[360px]:px-1.5 sm:h-12 sm:gap-3 sm:px-3"
          style={{
            top: "max(0.625rem, env(safe-area-inset-top))",
            left: "max(0.625rem, env(safe-area-inset-left))",
            right: "max(0.625rem, env(safe-area-inset-right))",
            backgroundColor: "var(--popover)",
          }}
        >
          {/* Left: Brand + Prominent Replace Image Action */}
          <div className="flex min-w-0 items-center gap-2 sm:gap-2.5">
            <img src="./mosaic.svg" width="28" height="28" alt="" draggable={false} className="shrink-0" />
            <h1
              className={cn(
                "shrink-0 text-[15px] font-semibold tracking-tight text-foreground",
                hasImage && "max-sm:sr-only",
              )}
            >
              Mosaic
            </h1>
            {!hasImage && (
              <span className="text-xs text-muted-foreground">图像马赛克工作台</span>
            )}

            {hasImage && (
              <>
                <Separator
                  orientation="vertical"
                  className="hidden h-4 sm:block"
                />
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => fileInputRef.current?.click()}
                  className="gap-1.5 px-2.5 text-[12px] font-medium text-foreground ring-1 ring-border/70 max-[360px]:px-1.5"
                >
                  <ImagePlus size={14} strokeWidth={1.8} trigger="auto" className="size-3.5" />
                  <span className="max-[360px]:sr-only sm:hidden">换图</span>
                  <span className="hidden sm:inline">更换图片</span>
                </Button>
              </>
            )}

            {sourceCanvas && (
              <span className="hidden rounded bg-muted px-1.5 py-0.5 font-mono text-[10.5px] tabular-nums text-muted-foreground xl:inline-block">
                {sourceCanvas.width} × {sourceCanvas.height}
              </span>
            )}
          </div>

          {/* Center Tool Mode Bar (visible when image is loaded on md+) */}
          {hasImage && (
            <div className="hidden shrink-0 items-center gap-0.5 rounded-[var(--radius-control)] bg-muted/80 p-0.5 md:flex">
              {TOOL_MODES.map((mode) => {
                const Icon = mode.icon;
                const active = layer.applyMode === mode.id;
                return (
                  <Tooltip key={mode.id}>
                    <TooltipTrigger
                      render={
                        <button
                          type="button"
                          onClick={() =>
                            setLayer((prev) => ({ ...prev, applyMode: mode.id }))
                          }
                          className={cn(
                            "tactile-press flex h-7 items-center gap-1.5 rounded-[calc(var(--radius-control)-2px)] px-2.5 text-[12px] font-medium outline-none select-none",
                            active
                              ? "glass-chosen text-foreground"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        />
                      }
                    >
                      <Icon size={14} strokeWidth={1.8} trigger="auto" className="size-3.5" />
                      <span className="max-[940px]:sr-only">{mode.label}</span>
                    </TooltipTrigger>
                    <TooltipContent side="bottom" sideOffset={6}>
                      <span>{mode.tip}</span>
                      <Kbd>{mode.shortcut}</Kbd>
                    </TooltipContent>
                  </Tooltip>
                );
              })}
            </div>
          )}

          {/* Right Action Cluster */}
          <div className="flex shrink-0 items-center gap-0.5 max-[360px]:gap-0 sm:gap-1">
            {hasImage && (
              <>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        disabled={!historyMeta.canUndo || layer.applyMode === "full"}
                        onClick={() => moveHistory(-1)}
                        aria-label="撤销"
                      />
                    }
                  >
                    <Undo2 size={14} strokeWidth={1.8} trigger="auto" className="size-3.5" />
                  </TooltipTrigger>
                  <TooltipContent side="bottom" sideOffset={6}>
                    撤销上一步涂抹 <Kbd>Ctrl+Z</Kbd>
                  </TooltipContent>
                </Tooltip>

                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        disabled={!historyMeta.canRedo || layer.applyMode === "full"}
                        onClick={() => moveHistory(1)}
                        aria-label="重做"
                      />
                    }
                  >
                    <Redo2 size={14} strokeWidth={1.8} trigger="auto" className="size-3.5" />
                  </TooltipTrigger>
                  <TooltipContent side="bottom" sideOffset={6}>
                    重做 <Kbd>Ctrl+Shift+Z</Kbd>
                  </TooltipContent>
                </Tooltip>

                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="长按清空涂抹"
                        data-holding={holdingClear ? "true" : "false"}
                        onPointerDown={startHoldClear}
                        onPointerUp={cancelHoldClear}
                        onPointerCancel={cancelHoldClear}
                        className="hold-trigger relative overflow-hidden"
                      />
                    }
                  >
                    <span className="hold-overlay pointer-events-none absolute inset-0 bg-destructive/30" />
                    <Trash size={14} strokeWidth={1.8} trigger="auto" className="relative z-10 size-3.5" />
                  </TooltipTrigger>
                  <TooltipContent side="bottom" sideOffset={6}>
                    {holdingClear ? "继续按住以清空…" : "长按清空涂抹"}
                  </TooltipContent>
                </Tooltip>

                <Separator
                  orientation="vertical"
                  className="mx-0.5 hidden h-4 sm:mx-1 sm:block"
                />

                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        variant={peekingOriginal ? "secondary" : "ghost"}
                        size="icon-sm"
                        aria-label="按住对比原图"
                        onPointerDown={() => setPeekingOriginal(true)}
                        onPointerUp={() => setPeekingOriginal(false)}
                        onPointerLeave={() => setPeekingOriginal(false)}
                        onPointerCancel={() => setPeekingOriginal(false)}
                      />
                    }
                  >
                    <Eye size={14} strokeWidth={1.8} trigger="auto" className="size-3.5" />
                  </TooltipTrigger>
                  <TooltipContent side="bottom" sideOffset={6}>
                    按住预览原图 <Kbd>\</Kbd>
                  </TooltipContent>
                </Tooltip>

                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        variant={compareSplit ? "secondary" : "ghost"}
                        size="icon-sm"
                        aria-label="拉帘对比"
                        onClick={() => setCompareSplit((v) => !v)}
                        className={cn(compareSplit && "glass-chosen")}
                      />
                    }
                  >
                    <SquareSplitHorizontal size={14} strokeWidth={1.8} trigger="auto" className="size-3.5" />
                  </TooltipTrigger>
                  <TooltipContent side="bottom" sideOffset={6}>
                    {compareSplit ? "关闭拉帘对比" : "左右拉帘对比"}
                  </TooltipContent>
                </Tooltip>
              </>
            )}

            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="切换浅色/深色主题"
                    onClick={() =>
                      setTheme((t) => (t === "dark" ? "light" : "dark"))
                    }
                  />
                }
              >
                {theme === "dark" ? (
                  <Sun size={14} strokeWidth={1.8} trigger="auto" className="size-3.5" />
                ) : (
                  <Moon size={14} strokeWidth={1.8} trigger="auto" className="size-3.5" />
                )}
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={6}>
                {theme === "dark" ? "切换为浅色主题" : "切换为深色主题"}
              </TooltipContent>
            </Tooltip>

            {hasImage && (
              <>
                <Separator
                  orientation="vertical"
                  className="mx-0.5 hidden h-4 sm:mx-1 sm:block"
                />

                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        variant="secondary"
                        size="icon-sm"
                        aria-label="复制结果图"
                        onClick={handleCopyImage}
                        className="hidden sm:inline-flex"
                      />
                    }
                  >
                    <Copy size={14} strokeWidth={1.8} trigger="auto" className="size-3.5" />
                  </TooltipTrigger>
                  <TooltipContent side="bottom" sideOffset={6}>
                    复制图片
                  </TooltipContent>
                </Tooltip>

                <Button
                  size="sm"
                  onClick={handleDownloadPng}
                  aria-label="导出 PNG"
                  className="gap-1.5 px-2.5 text-[12px]"
                >
                  <Download size={14} strokeWidth={1.8} trigger="auto" className="size-3.5" />
                  <span className="hidden sm:inline">导出</span>
                </Button>
              </>
            )}
          </div>
        </header>

        {/* Floating Panels, Corner Pills & Mobile Dock (overlaying the full-bleed canvas) */}
        {hasImage && (
          <>
            {/* Left Floating Panel — folds directly into the top-left corner pill */}
            <Panel
              title="马赛克算法"
              data-side="left"
              data-open={leftOpen ? "true" : "false"}
              aria-hidden={!leftOpen}
              inert={!leftOpen}
              style={{
                top: "calc(max(0.625rem, env(safe-area-inset-top)) + 3.625rem)",
                left: "max(0.625rem, env(safe-area-inset-left))",
                maxHeight: "calc(100dvh - max(0.625rem, env(safe-area-inset-top)) - 4.75rem)",
              }}
              className="side-panel-popover absolute z-20 hidden w-[204px] lg:flex"
              actions={
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label="收起算法栏"
                  tabIndex={leftOpen ? 0 : -1}
                  onClick={() => setLeftOpen(false)}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <Minus size={14} strokeWidth={1.8} trigger="auto" className="size-3.5" />
                </Button>
              }
            >
              <div className="sg-scroll flex flex-1 flex-col overflow-y-auto p-2">
                <div className="space-y-1">
                  {ALGORITHM_METAS.map((meta) => {
                    const Icon = ALGO_ICONS[meta.id];
                    const active = meta.id === algorithm;
                    return (
                      <PanelRow
                        key={meta.id}
                        chosen={active}
                        tabIndex={leftOpen ? 0 : -1}
                        onClick={() => selectAlgorithm(meta.id)}
                        className="h-9"
                      >
                        <Icon
                          size={16}
                          strokeWidth={1.8}
                          trigger="auto"
                          className={cn(
                            "size-4 shrink-0",
                            active ? "text-foreground" : "text-muted-foreground",
                          )}
                        />
                        <span className="truncate text-[12.5px] font-medium">
                          {meta.name}
                        </span>
                      </PanelRow>
                    );
                  })}
                </div>
              </div>
            </Panel>

            {/* Left Corner Pill — exact anchor origin for the left panel */}
            <div
              data-side="left"
              data-visible={!leftOpen ? "true" : "false"}
              aria-hidden={leftOpen}
              style={{
                top: "calc(max(0.625rem, env(safe-area-inset-top)) + 3.625rem)",
                left: "max(0.625rem, env(safe-area-inset-left))",
              }}
              className="corner-pill-slot absolute z-20 hidden lg:block"
            >
              <button
                type="button"
                tabIndex={!leftOpen ? 0 : -1}
                onClick={() => setLeftOpen(true)}
                aria-label="展开算法栏"
                className="corner-pill-btn glass-panel tactile-press inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium text-foreground/85 hover:text-foreground"
              >
                <ActiveAlgoIcon size={14} strokeWidth={1.8} trigger="auto" className="size-3.5 text-muted-foreground" />
                <span>{activeMeta.shortName}</span>
              </button>
            </div>

            {/* Right Floating Inspector — folds directly into the top-right corner pill */}
            <Panel
              title="参数"
              data-side="right"
              data-open={rightOpen ? "true" : "false"}
              aria-hidden={!rightOpen}
              inert={!rightOpen}
              style={{
                top: "calc(max(0.625rem, env(safe-area-inset-top)) + 3.625rem)",
                right: "max(0.625rem, env(safe-area-inset-right))",
                maxHeight: "calc(100dvh - max(0.625rem, env(safe-area-inset-top)) - 4.75rem)",
              }}
              className="side-panel-popover absolute z-20 hidden w-[276px] md:flex lg:w-[288px]"
              actions={
                <>
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label="重置当前算法参数"
                          tabIndex={rightOpen ? 0 : -1}
                          onClick={handleResetActiveParams}
                          className="text-muted-foreground hover:text-foreground"
                        />
                      }
                    >
                      <RotateCcw size={12} strokeWidth={1.8} trigger="auto" className="size-3" />
                    </TooltipTrigger>
                    <TooltipContent side="bottom" sideOffset={6}>
                      恢复默认参数
                    </TooltipContent>
                  </Tooltip>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label="收起参数栏"
                    tabIndex={rightOpen ? 0 : -1}
                    onClick={() => setRightOpen(false)}
                    className="text-muted-foreground hover:text-foreground"
                  >
                    <Minus size={14} strokeWidth={1.8} trigger="auto" className="size-3.5" />
                  </Button>
                </>
              }
            >
              <div className="sg-scroll flex flex-1 flex-col overflow-y-auto p-3">
                {/* Compact algorithm tabs on tablet (md..lg) where left rail is not present */}
                <div className="mb-3 grid grid-cols-5 gap-1 rounded-[var(--radius-control)] bg-muted/80 p-0.5 lg:hidden">
                  {ALGORITHM_METAS.map((meta) => (
                    <button
                      key={meta.id}
                      type="button"
                      tabIndex={rightOpen ? 0 : -1}
                      onClick={() => selectAlgorithm(meta.id)}
                      className={cn(
                        "tactile-press h-7 rounded-[calc(var(--radius-control)-2px)] text-[11px] font-medium",
                        meta.id === algorithm
                          ? "glass-chosen text-foreground"
                          : "text-muted-foreground",
                      )}
                    >
                      {meta.shortName}
                    </button>
                  ))}
                </div>

                {renderInspectorBody()}
              </div>
            </Panel>

            {/* Right Corner Pill — exact anchor origin for the right panel */}
            <div
              data-side="right"
              data-visible={!rightOpen ? "true" : "false"}
              aria-hidden={rightOpen}
              style={{
                top: "calc(max(0.625rem, env(safe-area-inset-top)) + 3.625rem)",
                right: "max(0.625rem, env(safe-area-inset-right))",
              }}
              className="corner-pill-slot absolute z-20 hidden md:block"
            >
              <button
                type="button"
                tabIndex={!rightOpen ? 0 : -1}
                onClick={() => setRightOpen(true)}
                aria-label="展开参数栏"
                className="corner-pill-btn glass-panel tactile-press inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium text-foreground/85 hover:text-foreground"
              >
                <Sliders size={14} strokeWidth={1.8} trigger="auto" className="size-3.5 text-muted-foreground" />
                <span>参数</span>
              </button>
            </div>

            {/* Mobile Floating Bottom Thumb Dock (< md) */}
            <div
              className="glass-panel absolute z-20 flex flex-col gap-1.5 rounded-xl p-2 md:hidden"
              style={{
                bottom: "max(0.5rem, env(safe-area-inset-bottom))",
                left: "max(0.5rem, env(safe-area-inset-left))",
                right: "max(0.5rem, env(safe-area-inset-right))",
                backgroundColor: "var(--popover)",
              }}
            >
              <div className="flex items-center gap-1.5">
                <div className="no-scrollbar flex flex-1 items-center gap-1 overflow-x-auto">
                  {ALGORITHM_METAS.map((meta) => {
                    const Icon = ALGO_ICONS[meta.id];
                    const active = meta.id === algorithm;
                    return (
                      <button
                        key={meta.id}
                        type="button"
                        onClick={() => selectAlgorithm(meta.id)}
                        className={cn(
                          "tactile-press flex h-8 shrink-0 items-center gap-1.5 rounded-[var(--radius-control)] px-2.5 text-[12px] font-medium outline-none",
                          active
                            ? "glass-chosen text-foreground"
                            : "bg-muted/45 text-muted-foreground",
                        )}
                      >
                        <Icon size={14} strokeWidth={1.8} trigger="auto" className="size-3.5" />
                        <span>{meta.shortName}</span>
                      </button>
                    );
                  })}
                </div>

                <Button
                  variant={straightLineActive ? "default" : "secondary"}
                  size="icon"
                  aria-label={straightLineLock ? "关闭直线绘制" : "开启直线绘制"}
                  aria-pressed={straightLineActive}
                  disabled={!canStraightLine}
                  onClick={() => setStraightLineLock((v) => !v)}
                  className={cn(
                    "shrink-0 disabled:opacity-35",
                    !straightLineActive && "text-muted-foreground",
                  )}
                >
                  <Ruler size={14} strokeWidth={1.8} trigger="auto" className="size-3.5" />
                </Button>

                <Button
                  variant={mobileSheetOpen ? "default" : "secondary"}
                  size="sm"
                  onClick={() => setMobileSheetOpen(true)}
                  className="h-8 min-w-[74px] shrink-0 justify-center gap-1.5 px-2.5 text-[12px]"
                >
                  <Sliders size={14} strokeWidth={1.8} trigger="auto" className="size-3.5" />
                  <span className="font-mono text-[11px] tabular-nums">
                    {coreSummary}
                  </span>
                </Button>
              </div>

              <div className="grid grid-cols-5 gap-1 rounded-[var(--radius-control)] bg-muted/80 p-0.5">
                {TOOL_MODES.map((mode) => {
                  const Icon = mode.icon;
                  const active = layer.applyMode === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() =>
                        setLayer((prev) => ({ ...prev, applyMode: mode.id }))
                      }
                      className={cn(
                        "tactile-press flex h-9 flex-col items-center justify-center gap-0.5 rounded-[calc(var(--radius-control)-2px)] text-[10.5px] font-medium outline-none",
                        active
                          ? "glass-chosen text-foreground"
                          : "text-muted-foreground",
                      )}
                    >
                      <Icon size={14} strokeWidth={1.8} trigger="auto" className="size-3.5" />
                      <span>{mode.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        )}

        {/* Mobile Bottom Sheet Drawer for Parameters (< md) */}
        {hasImage && (
          <div
            className={cn(
              "fixed inset-0 z-50 md:hidden",
              mobileSheetOpen ? "pointer-events-auto" : "pointer-events-none",
            )}
            aria-hidden={!mobileSheetOpen}
            inert={!mobileSheetOpen}
          >
            <div
              ref={sheetBackdropRef}
              onClick={() => setMobileSheetOpen(false)}
              className={cn(
                "mobile-sheet-backdrop absolute inset-0 bg-black/45 backdrop-blur-[2px]",
                mobileSheetOpen ? "opacity-100" : "opacity-0",
              )}
            />

            <div
              ref={sheetPanelRef}
              role="dialog"
              aria-label="参数"
              className={cn(
                "mobile-sheet-panel glass-panel absolute inset-x-0 bottom-0 flex max-h-[76dvh] flex-col rounded-t-2xl shadow-2xl",
                mobileSheetOpen ? "translate-y-0" : "translate-y-full",
              )}
              style={{
                paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))",
              }}
            >
              {/* Drag-to-dismiss handle + header (1:1 pointer tracking + rubber-band) */}
              <div
                onPointerDown={handleSheetDragStart}
                onPointerMove={handleSheetDragMove}
                onPointerUp={handleSheetDragEnd}
                onPointerCancel={handleSheetDragEnd}
                className="drag-handle cursor-grab touch-none active:cursor-grabbing"
              >
                <div className="flex flex-col items-center pt-2.5 pb-1">
                  <div className="h-1 w-9 rounded-full bg-muted-foreground/30" />
                </div>
                <div className="flex h-9 shrink-0 items-center justify-between px-4">
                  <span className="text-[13.5px] font-semibold text-foreground">
                    {activeMeta.name}
                  </span>
                  <div
                    className="flex items-center gap-1"
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label="重置当前算法参数"
                      onClick={handleResetActiveParams}
                    >
                      <RotateCcw size={14} strokeWidth={1.8} trigger="auto" className="size-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label="关闭参数面板"
                      onClick={() => setMobileSheetOpen(false)}
                    >
                      <X size={16} strokeWidth={1.8} trigger="auto" className="size-4" />
                    </Button>
                  </div>
                </div>
              </div>
              <Separator className="opacity-60" />

              <div className="sg-scroll flex flex-1 flex-col overflow-y-auto px-4 pt-3 pb-2">
                {renderInspectorBody()}
              </div>
            </div>
          </div>
        )}

        {/* Single root Sonner Toaster matching active theme */}
        <Toaster
          theme={theme}
          position="bottom-right"
          mobileOffset={{ bottom: hasImage ? 112 : 24 }}
        />
      </div>
    </TooltipProvider>
  );
}

export default App;
