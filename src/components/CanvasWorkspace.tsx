import * as React from "react";
import { Maximize, Minus, Plus, SquareSplitHorizontal, Upload } from "kubai-icons-react/line";
import { cn } from "@/lib/utils";
import { CanvasGesture, pinchTransform } from "@/lib/touchGesture";
import { Button } from "@/components/ui/button";
import { drawComposite } from "@/engine/composite";
import type { ApplyMode } from "@/engine/types";

interface DragShape {
  kind: "rect" | "ellipse";
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface PinchState {
  zoom: number;
  pan: { x: number; y: number };
  center: { x: number; y: number };
}

interface CanvasWorkspaceProps {
  sourceCanvas: HTMLCanvasElement | null;
  mosaicCanvas: HTMLCanvasElement | null;
  mosaicVersion: number;
  maskCanvas: HTMLCanvasElement | null;
  maskVersion: number;
  applyMode: ApplyMode;
  opacity: number;
  brushSize: number;
  feather: number;
  straightLineLock: boolean;
  compareSplit: boolean;
  peekingOriginal: boolean;
  onStrokeCommit: () => void;
  onFileDrop: (file: File) => void;
}

function snapAngleIfClose(
  start: { x: number; y: number },
  end: { x: number; y: number },
  thresholdDeg = 7,
): { x: number; y: number } {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 10) return end;

  const rad = Math.abs(Math.atan2(dy, dx));
  const thresholdRad = (thresholdDeg * Math.PI) / 180;
  // Near horizontal (0° or 180°)
  if (rad <= thresholdRad || Math.abs(rad - Math.PI) <= thresholdRad) {
    return { x: end.x, y: start.y };
  }
  // Near vertical (90°)
  if (Math.abs(rad - Math.PI / 2) <= thresholdRad) {
    return { x: start.x, y: end.y };
  }
  return end;
}

export function CanvasWorkspace({
  sourceCanvas,
  mosaicCanvas,
  mosaicVersion,
  maskCanvas,
  maskVersion,
  applyMode,
  opacity,
  brushSize,
  feather,
  straightLineLock,
  compareSplit,
  peekingOriginal,
  onStrokeCommit,
  onFileDrop,
}: CanvasWorkspaceProps) {
  const containerRef = React.useRef<HTMLDivElement>(null);
  const stageFrameRef = React.useRef<HTMLDivElement>(null);
  const displayCanvasRef = React.useRef<HTMLCanvasElement>(null);
  const originalOverlayRef = React.useRef<HTMLCanvasElement>(null);
  const tempCompositeRef = React.useRef<HTMLCanvasElement | null>(null);

  // Direct DOM refs for 120Hz zero-re-render interactions (animation-performance)
  const cursorHaloRef = React.useRef<HTMLDivElement>(null);
  const cursorRingRef = React.useRef<HTMLDivElement>(null);
  const marqueeRef = React.useRef<HTMLDivElement>(null);
  const splitHandleRef = React.useRef<HTMLDivElement>(null);
  const splitKnobRef = React.useRef<HTMLDivElement>(null);
  const splitLineRef = React.useRef<HTMLDivElement>(null);
  const splitLabelLeftRef = React.useRef<HTMLDivElement>(null);
  const splitLabelRightRef = React.useRef<HTMLDivElement>(null);
  const zoomLabelRef = React.useRef<HTMLButtonElement>(null);

  const [spacePressed, setSpacePressed] = React.useState(false);
  const [isPanning, setIsPanning] = React.useState(false);
  const [isDraggingFile, setIsDraggingFile] = React.useState(false);
  const [straightSnapActive, setStraightSnapActive] = React.useState(false);

  // Mutable live gesture values (no React re-renders per pointermove)
  const zoomRef = React.useRef(1);
  const panRef = React.useRef({ x: 0, y: 0 });
  const splitPercentRef = React.useRef(50);
  const lastCursorRef = React.useRef<{ x: number; y: number } | null>(null);
  const isPaintingRef = React.useRef(false);
  const lastImgPtRef = React.useRef<{ x: number; y: number } | null>(null);
  const lastStrokeEndRef = React.useRef<{ x: number; y: number } | null>(null);
  const strokeStartPtRef = React.useRef<{ x: number; y: number } | null>(null);
  const strokeMaxDistRef = React.useRef(0);
  const preStrokeMaskRef = React.useRef<HTMLCanvasElement | null>(null);
  const liveStraightModeRef = React.useRef(false);
  const shiftAxisRef = React.useRef<"x" | "y" | null>(null);
  const shiftAnchorRef = React.useRef<{ x: number; y: number } | null>(null);
  const holdSnapTimerRef = React.useRef<number | null>(null);
  const holdLastMovePtRef = React.useRef<{ x: number; y: number } | null>(null);
  const panStartRef = React.useRef<{ px: number; py: number; panX: number; panY: number } | null>(null);
  const shapeStartRef = React.useRef<{ x: number; y: number } | null>(null);
  const dragShapeRef = React.useRef<DragShape | null>(null);
  const splitDraggingRef = React.useRef(false);
  const [gesture] = React.useState(() => new CanvasGesture());
  const pinchStateRef = React.useRef<PinchState | null>(null);

  const imgWidth = sourceCanvas?.width ?? 0;
  const imgHeight = sourceCanvas?.height ?? 0;

  // Keep volatile UI flags in a ref so DOM sync callbacks stay stable and never reset pan/zoom
  const cursorCfgRef = React.useRef({ applyMode, brushSize, isPanning, spacePressed });
  cursorCfgRef.current = { applyMode, brushSize, isPanning, spacePressed };

  const syncCursorDom = React.useCallback(() => {
    const ring = cursorRingRef.current;
    const halo = cursorHaloRef.current;
    if (!ring || !halo) return;
    const pt = lastCursorRef.current;
    const {
      applyMode: mode,
      brushSize: size,
      isPanning: panning,
      spacePressed: space,
    } = cursorCfgRef.current;
    const visible =
      !space &&
      !panning &&
      pt !== null &&
      (mode === "brush" || mode === "eraser");

    if (!visible || !pt) {
      ring.style.opacity = "0";
      halo.style.opacity = "0";
      return;
    }

    const diameter = Math.max(10, size * zoomRef.current);
    const transform = `translate3d(${pt.x - diameter / 2}px, ${pt.y - diameter / 2}px, 0)`;
    const borderStyle = mode === "eraser" ? "dashed" : "solid";

    halo.style.opacity = "1";
    halo.style.width = `${diameter}px`;
    halo.style.height = `${diameter}px`;
    halo.style.transform = transform;

    ring.style.opacity = "1";
    ring.style.width = `${diameter}px`;
    ring.style.height = `${diameter}px`;
    ring.style.borderStyle = borderStyle;
    ring.style.transform = transform;
    ring.dataset.active = isPaintingRef.current ? "true" : "false";
    ring.dataset.mode = mode;
  }, []);

  const syncSplitDom = React.useCallback(() => {
    const pct = splitPercentRef.current;
    const z = zoomRef.current;
    const invScale = `scale(${1 / z})`;

    if (originalOverlayRef.current) {
      originalOverlayRef.current.style.clipPath = `inset(0 ${100 - pct}% 0 0)`;
    }
    if (splitHandleRef.current) {
      splitHandleRef.current.style.left = `${pct}%`;
      if (displayCanvasRef.current) {
        displayCanvasRef.current.style.clipPath = `inset(0 0 0 ${pct}%)`;
      }
    }
    if (splitLineRef.current) {
      splitLineRef.current.style.width = `${Math.max(1.5, 2 / z)}px`;
    }
    if (splitKnobRef.current) {
      splitKnobRef.current.style.transform = `scale(${Math.max(0.75, 1 / z)})`;
    }
    if (splitLabelLeftRef.current) {
      splitLabelLeftRef.current.style.transform = invScale;
    }
    if (splitLabelRightRef.current) {
      splitLabelRightRef.current.style.transform = invScale;
    }
  }, []);

  const syncStageTransformDom = React.useCallback(() => {
    const z = zoomRef.current;
    const p = panRef.current;
    if (stageFrameRef.current) {
      stageFrameRef.current.style.transform = `translate3d(${p.x}px, ${p.y}px, 0) scale(${z})`;
    }
    if (zoomLabelRef.current) {
      zoomLabelRef.current.textContent = `${Math.round(z * 100)}%`;
    }
    syncSplitDom();
    syncCursorDom();
  }, [syncCursorDom, syncSplitDom]);

  const syncMarqueeDom = React.useCallback(() => {
    const el = marqueeRef.current;
    const shape = dragShapeRef.current;
    if (!el) return;
    if (!shape || !imgWidth || !imgHeight) {
      el.style.display = "none";
      return;
    }

    const leftPct = (Math.min(shape.x0, shape.x1) / imgWidth) * 100;
    const topPct = (Math.min(shape.y0, shape.y1) / imgHeight) * 100;
    const widthPct = (Math.abs(shape.x1 - shape.x0) / imgWidth) * 100;
    const heightPct = (Math.abs(shape.y1 - shape.y0) / imgHeight) * 100;

    el.style.display = "block";
    el.style.left = `${leftPct}%`;
    el.style.top = `${topPct}%`;
    el.style.width = `${widthPct}%`;
    el.style.height = `${heightPct}%`;
    el.style.borderWidth = `${Math.max(1.5, 2 / zoomRef.current)}px`;
    el.style.borderRadius = shape.kind === "ellipse" ? "50%" : "0px";
  }, [imgWidth, imgHeight]);

  // Fit image across the full-bleed canvas viewport
  const fitToViewport = React.useCallback(() => {
    const el = containerRef.current;
    if (!el || !imgWidth || !imgHeight) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const compact = rect.width < 768;
    const padX = compact ? 24 : 64;
    const padY = compact ? 200 : 128;
    const availW = Math.max(120, rect.width - padX);
    const availH = Math.max(120, rect.height - padY);
    const scaleX = availW / imgWidth;
    const scaleY = availH / imgHeight;
    zoomRef.current = Number(Math.min(1, Math.max(0.15, Math.min(scaleX, scaleY))).toFixed(3));
    panRef.current = { x: 0, y: compact ? -28 : 8 };
    syncStageTransformDom();
  }, [imgWidth, imgHeight, syncStageTransformDom]);

  // Only auto-fit when a new image is loaded (never override user pan/zoom during editing)
  React.useEffect(() => {
    lastStrokeEndRef.current = null;
    fitToViewport();
  }, [sourceCanvas, fitToViewport]);

  // Reset Shift two-point anchor when switching away from brush/eraser
  React.useEffect(() => {
    if (applyMode !== "brush" && applyMode !== "eraser") {
      lastStrokeEndRef.current = null;
    }
  }, [applyMode]);

  // Cleanup hold-to-snap timer on unmount
  React.useEffect(() => {
    return () => {
      if (holdSnapTimerRef.current !== null) {
        window.clearTimeout(holdSnapTimerRef.current);
      }
    };
  }, []);

  React.useEffect(() => {
    syncCursorDom();
  }, [applyMode, brushSize, isPanning, spacePressed, syncCursorDom]);

  React.useEffect(() => {
    if (compareSplit) {
      syncSplitDom();
    }
  }, [compareSplit, syncSplitDom]);

  // Spacebar pan listener (instant, no animation)
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Space" && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault();
        setSpacePressed(true);
      }
    };
    const resetSpace = () => setSpacePressed(false);
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        setSpacePressed(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", resetSpace);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", resetSpace);
    };
  }, []);

  // Composite source + (mosaic masked by maskCanvas) -> displayCanvas
  const renderComposite = React.useCallback(() => {
    const display = displayCanvasRef.current;
    if (!display || !sourceCanvas) return;
    tempCompositeRef.current ??= document.createElement("canvas");
    drawComposite(
      display,
      sourceCanvas,
      peekingOriginal ? null : mosaicCanvas,
      applyMode === "full" ? null : maskCanvas,
      opacity,
      tempCompositeRef.current,
    );
  }, [sourceCanvas, mosaicCanvas, maskCanvas, applyMode, opacity, peekingOriginal]);

  // Keep original overlay canvas synced for clip-path comparison curtain
  React.useEffect(() => {
    const ov = originalOverlayRef.current;
    if (!ov || !sourceCanvas) return;
    if (ov.width !== sourceCanvas.width || ov.height !== sourceCanvas.height) {
      ov.width = sourceCanvas.width;
      ov.height = sourceCanvas.height;
    }
    const ctx = ov.getContext("2d");
    if (ctx) {
      ctx.clearRect(0, 0, ov.width, ov.height);
      ctx.drawImage(sourceCanvas, 0, 0);
    }
  }, [sourceCanvas]);

  React.useLayoutEffect(() => {
    renderComposite();
  }, [renderComposite, maskVersion, mosaicVersion]);

  const clientToImage = (clientX: number, clientY: number, clamp = true) => {
    const canvas = displayCanvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const rawX = ((clientX - rect.left) / rect.width) * canvas.width;
    const rawY = ((clientY - rect.top) / rect.height) * canvas.height;
    if (!clamp && (rawX < 0 || rawX > canvas.width || rawY < 0 || rawY > canvas.height)) {
      return null;
    }
    return {
      x: Math.max(0, Math.min(canvas.width, rawX)),
      y: Math.max(0, Math.min(canvas.height, rawY)),
    };
  };

  const paintDab = (ctx: CanvasRenderingContext2D, x: number, y: number) => {
    const r = brushSize / 2;
    const innerR = r * (1 - feather / 100);
    ctx.save();
    ctx.globalCompositeOperation =
      applyMode === "eraser" ? "destination-out" : "source-over";

    if (feather <= 2) {
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    } else {
      const grad = ctx.createRadialGradient(x, y, Math.max(0, innerR), x, y, r);
      grad.addColorStop(0, "rgba(255,255,255,1)");
      grad.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  };

  const paintSegment = (
    ctx: CanvasRenderingContext2D,
    from: { x: number; y: number },
    to: { x: number; y: number },
  ) => {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dist = Math.hypot(dx, dy);
    const step = Math.max(1.5, brushSize * 0.14);
    const steps = Math.max(1, Math.ceil(dist / step));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      paintDab(ctx, from.x + dx * t, from.y + dy * t);
    }
  };

  const commitShapeToMask = (shape: DragShape) => {
    if (!maskCanvas) return;
    const ctx = maskCanvas.getContext("2d");
    if (!ctx) return;

    const x = Math.min(shape.x0, shape.x1);
    const y = Math.min(shape.y0, shape.y1);
    const w = Math.abs(shape.x1 - shape.x0);
    const h = Math.abs(shape.y1 - shape.y0);
    if (w < 2 || h < 2) return;

    ctx.save();
    ctx.globalCompositeOperation = "source-over";
    const blurPx = (feather / 100) * Math.min(36, Math.min(w, h) * 0.35);
    if (blurPx > 0.5) {
      ctx.filter = `blur(${blurPx.toFixed(1)}px)`;
    }
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    if (shape.kind === "rect") {
      ctx.rect(x, y, w, h);
    } else {
      ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    }
    ctx.fill();
    ctx.restore();
    renderComposite();
    onStrokeCommit();
  };

  const clearHoldSnapTimer = () => {
    if (holdSnapTimerRef.current !== null) {
      window.clearTimeout(holdSnapTimerRef.current);
      holdSnapTimerRef.current = null;
    }
  };

  const capturePreStrokeMask = () => {
    if (!maskCanvas) return;
    let snap = preStrokeMaskRef.current;
    if (!snap) {
      snap = document.createElement("canvas");
      preStrokeMaskRef.current = snap;
    }
    if (snap.width !== maskCanvas.width || snap.height !== maskCanvas.height) {
      snap.width = maskCanvas.width;
      snap.height = maskCanvas.height;
    }
    const sCtx = snap.getContext("2d");
    if (sCtx) {
      sCtx.clearRect(0, 0, snap.width, snap.height);
      sCtx.drawImage(maskCanvas, 0, 0);
    }
  };

  const redrawStraightStroke = (endPt: { x: number; y: number }) => {
    if (!maskCanvas || !preStrokeMaskRef.current || !strokeStartPtRef.current) return;
    const mCtx = maskCanvas.getContext("2d");
    if (!mCtx) return;
    const snappedEnd = snapAngleIfClose(strokeStartPtRef.current, endPt, 7);
    mCtx.clearRect(0, 0, maskCanvas.width, maskCanvas.height);
    mCtx.drawImage(preStrokeMaskRef.current, 0, 0);
    paintSegment(mCtx, strokeStartPtRef.current, snappedEnd);
    lastImgPtRef.current = snappedEnd;
    renderComposite();
  };

  const startPinch = () => {
    const frame = stageFrameRef.current?.getBoundingClientRect();
    if (!frame) return;
    clearHoldSnapTimer();
    // A resting first finger hasn't written anything. Its snapshot may still
    // belong to the previous stroke, so only restore after actual painting.
    if (isPaintingRef.current && lastImgPtRef.current && maskCanvas && preStrokeMaskRef.current) {
      const ctx = maskCanvas.getContext("2d")!;
      ctx.clearRect(0, 0, maskCanvas.width, maskCanvas.height);
      ctx.drawImage(preStrokeMaskRef.current, 0, 0);
      renderComposite();
    }
    panStartRef.current = null;
    setIsPanning(false);
    isPaintingRef.current = false;
    liveStraightModeRef.current = false;
    shiftAxisRef.current = null;
    shiftAnchorRef.current = null;
    setStraightSnapActive(false);
    lastImgPtRef.current = null;
    shapeStartRef.current = null;
    dragShapeRef.current = null;
    syncMarqueeDom();

    pinchStateRef.current = {
      zoom: zoomRef.current,
      pan: panRef.current,
      center: { x: frame.left + frame.width / 2, y: frame.top + frame.height / 2 },
    };
  };

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const touch = e.pointerType === "touch";
    const pan = e.button === 1 || spacePressed ||
      (applyMode === "full" && (touch || e.button === 0));
    if (!touch && !pan && e.button !== 0) return;

    const active = isPaintingRef.current ? "paint"
      : shapeStartRef.current ? "shape"
      : panStartRef.current ? "pan" : "none";
    const action = gesture.down(e, active);
    if (action === "ignore") return;
    e.currentTarget.setPointerCapture(e.pointerId);
    if (touch) {
      lastCursorRef.current = null;
      syncCursorDom();
    }
    if (action === "pinch") startPinch();
    if (action !== "primary") return;

    if (pan) {
      e.preventDefault();
      setIsPanning(true);
      panStartRef.current = {
        px: e.clientX,
        py: e.clientY,
        panX: panRef.current.x,
        panY: panRef.current.y,
      };
      return;
    }

    if (!sourceCanvas || !maskCanvas || applyMode === "full") return;

    const pt = clientToImage(e.clientX, e.clientY, false);
    if (!pt) return;

    if (applyMode === "brush" || applyMode === "eraser") {
      clearHoldSnapTimer();
      isPaintingRef.current = true;
      strokeStartPtRef.current = pt;
      lastImgPtRef.current = null;
      strokeMaxDistRef.current = 0;
      holdLastMovePtRef.current = pt;
      shiftAxisRef.current = null;
      shiftAnchorRef.current = e.shiftKey ? pt : null;
      liveStraightModeRef.current = straightLineLock && !e.shiftKey;
      setStraightSnapActive(liveStraightModeRef.current);

      // Don't flash a dot or copy a full mask while waiting for the other
      // finger. A single tap paints on release, a drag starts at the down point.
      if (touch && !e.shiftKey) return;
      capturePreStrokeMask();
      const mCtx = maskCanvas.getContext("2d");
      if (mCtx) {
        // Photoshop Mode A: Click start → Shift + Click end connects a straight line at any angle
        if (e.shiftKey && lastStrokeEndRef.current) {
          paintSegment(mCtx, lastStrokeEndRef.current, pt);
          lastImgPtRef.current = pt;
          strokeStartPtRef.current = pt;
          renderComposite();
        } else {
          paintDab(mCtx, pt.x, pt.y);
          lastImgPtRef.current = pt;
          renderComposite();
        }
      }
      syncCursorDom();
    } else if (applyMode === "rect" || applyMode === "ellipse") {
      shapeStartRef.current = pt;
      dragShapeRef.current = { kind: applyMode, x0: pt.x, y0: pt.y, x1: pt.x, y1: pt.y };
      syncMarqueeDom();
    }
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "touch") {
      const stageRect = containerRef.current?.getBoundingClientRect();
      if (stageRect) {
        lastCursorRef.current = {
          x: e.clientX - stageRect.left,
          y: e.clientY - stageRect.top,
        };
        syncCursorDom();
      }
    }

    const action = gesture.move(e);
    if (action === "ignore") return;
    if (action === "pinch") {
      if (!pinchStateRef.current) startPinch();
      const pinch = gesture.pinch;
      const view = pinchStateRef.current;
      if (!pinch || !view) return;
      const next = pinchTransform(pinch.start, pinch.current, view);
      zoomRef.current = next.zoom;
      panRef.current = next.pan;
      syncStageTransformDom();
      return;
    }

    if (panStartRef.current) {
      const dx = e.clientX - panStartRef.current.px;
      const dy = e.clientY - panStartRef.current.py;
      panRef.current = {
        x: panStartRef.current.panX + dx,
        y: panStartRef.current.panY + dy,
      };
      syncStageTransformDom();
      return;
    }

    if (isPaintingRef.current && maskCanvas && strokeStartPtRef.current) {
      const rawPt = clientToImage(e.clientX, e.clientY);
      if (!rawPt) return;
      if (!lastImgPtRef.current) {
        if (gesture.restingTouch) return;
        capturePreStrokeMask();
        lastImgPtRef.current = strokeStartPtRef.current;
      }

      // Mobile Ruler Lock or Draw-and-Hold snapped live straight line
      if (liveStraightModeRef.current) {
        redrawStraightStroke(rawPt);
        return;
      }

      // Photoshop Mode B: Hold Shift + Drag locks horizontal (0°) or vertical (90°)
      let pt = rawPt;
      if (e.shiftKey) {
        clearHoldSnapTimer();
        if (!shiftAnchorRef.current) {
          shiftAnchorRef.current = lastImgPtRef.current;
          shiftAxisRef.current = null;
        }
        const anchor = shiftAnchorRef.current;
        const dx = rawPt.x - anchor.x;
        const dy = rawPt.y - anchor.y;
        if (!shiftAxisRef.current && Math.hypot(dx, dy) >= 5) {
          shiftAxisRef.current = Math.abs(dx) >= Math.abs(dy) ? "x" : "y";
        }
        if (shiftAxisRef.current === "x") {
          pt = { x: rawPt.x, y: anchor.y };
        } else if (shiftAxisRef.current === "y") {
          pt = { x: anchor.x, y: rawPt.y };
        }
      } else {
        shiftAnchorRef.current = null;
        shiftAxisRef.current = null;
      }

      const mCtx = maskCanvas.getContext("2d");
      if (mCtx) {
        paintSegment(mCtx, lastImgPtRef.current, pt);
        lastImgPtRef.current = pt;
        renderComposite();
      }

      // Draw-and-Hold QuickLine (works on touch & mouse without Shift)
      if (!e.shiftKey && strokeStartPtRef.current) {
        const distFromStart = Math.hypot(
          pt.x - strokeStartPtRef.current.x,
          pt.y - strokeStartPtRef.current.y,
        );
        if (distFromStart > strokeMaxDistRef.current) {
          strokeMaxDistRef.current = distFromStart;
        }

        const prevHoldPt = holdLastMovePtRef.current;
        const stepDelta = prevHoldPt
          ? Math.hypot(pt.x - prevHoldPt.x, pt.y - prevHoldPt.y)
          : Infinity;

        // Only reset hold timer if pointer moved meaningfully (> 3.5px)
        if (stepDelta > 3.5) {
          holdLastMovePtRef.current = pt;
          clearHoldSnapTimer();
          if (strokeMaxDistRef.current >= 24) {
            const snapTarget = pt;
            holdSnapTimerRef.current = window.setTimeout(() => {
              if (!isPaintingRef.current || liveStraightModeRef.current) return;
              liveStraightModeRef.current = true;
              setStraightSnapActive(true);
              redrawStraightStroke(snapTarget);
              if (typeof navigator !== "undefined" && "vibrate" in navigator) {
                navigator.vibrate(12);
              }
            }, 380);
          }
        }
      }
      return;
    }

    if (shapeStartRef.current && (applyMode === "rect" || applyMode === "ellipse")) {
      const pt = clientToImage(e.clientX, e.clientY);
      if (!pt) return;
      dragShapeRef.current = {
        kind: applyMode,
        x0: shapeStartRef.current.x,
        y0: shapeStartRef.current.y,
        x1: pt.x,
        y1: pt.y,
      };
      syncMarqueeDom();
    }
  };

  const handleStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    // Up/cancel implicitly releases capture. A subsequent lostcapture is harmless.
    const singleTouch = e.type === "pointerup" && gesture.singleTouchTap;
    const restingTouch = gesture.restingTouch;
    const action = gesture.end(e.pointerId);
    if (action === "pinch") pinchStateRef.current = null;
    if (action !== "primary") return;

    if (panStartRef.current) {
      setIsPanning(false);
      panStartRef.current = null;
      return;
    }

    if (isPaintingRef.current) {
      clearHoldSnapTimer();
      const start = strokeStartPtRef.current;
      if (!lastImgPtRef.current && singleTouch && maskCanvas && start) {
        const ctx = maskCanvas.getContext("2d")!;
        // A few screen pixels can cover many image pixels when zoomed out.
        const pt = clientToImage(e.clientX, e.clientY) ?? start;
        if (pt.x === start.x && pt.y === start.y) {
          paintDab(ctx, start.x, start.y);
        } else {
          paintSegment(ctx, start, pt);
        }
        lastImgPtRef.current = pt;
        renderComposite();
      }
      const end = lastImgPtRef.current;
      if (end) lastStrokeEndRef.current = end;
      isPaintingRef.current = false;
      liveStraightModeRef.current = false;
      shiftAxisRef.current = null;
      shiftAnchorRef.current = null;
      setStraightSnapActive(false);
      lastImgPtRef.current = null;
      syncCursorDom();
      if (end) onStrokeCommit();
      return;
    }

    if (shapeStartRef.current && dragShapeRef.current) {
      const finished = dragShapeRef.current;
      shapeStartRef.current = null;
      dragShapeRef.current = null;
      syncMarqueeDom();
      if (!restingTouch || singleTouch) commitShapeToMask(finished);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    zoomRef.current = Number(
      Math.min(4, Math.max(0.15, zoomRef.current * factor)).toFixed(3),
    );
    syncStageTransformDom();
  };

  const stepZoom = (factor: number) => {
    zoomRef.current = Number(
      Math.min(4, Math.max(0.15, zoomRef.current * factor)).toFixed(3),
    );
    syncStageTransformDom();
  };

  const resetZoomToOne = () => {
    zoomRef.current = 1;
    panRef.current = { x: 0, y: 0 };
    syncStageTransformDom();
  };

  // Split comparison divider pointer capture (100% direct DOM updates, 0 React re-renders)
  const handleSplitPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    splitDraggingRef.current = true;
  };

  const handleSplitPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!splitDraggingRef.current || !displayCanvasRef.current) return;
    e.stopPropagation();
    const rect = displayCanvasRef.current.getBoundingClientRect();
    const pct = ((e.clientX - rect.left) / rect.width) * 100;
    splitPercentRef.current = Math.max(2, Math.min(98, pct));
    syncSplitDom();
  };

  const handleSplitPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!splitDraggingRef.current) return;
    e.stopPropagation();
    splitDraggingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  // Drag & Drop image file handling
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (!isDraggingFile) setIsDraggingFile(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setIsDraggingFile(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const file = Array.from(e.dataTransfer.files).find((f) =>
      f.type.startsWith("image/"),
    );
    if (file) onFileDrop(file);
  };

  const stageCursorClass = spacePressed || applyMode === "full"
    ? isPanning
      ? "cursor-grabbing"
      : "cursor-grab"
    : applyMode === "brush" || applyMode === "eraser"
      ? "cursor-none"
      : "cursor-crosshair";

  return (
    <div
      ref={containerRef}
      onPointerDown={handleStagePointerDown}
      onPointerMove={handleStagePointerMove}
      onPointerUp={handleStagePointerUp}
      onPointerCancel={handleStagePointerUp}
      onLostPointerCapture={(e) => {
        if (e.target === e.currentTarget) handleStagePointerUp(e);
      }}
      onPointerLeave={() => {
        lastCursorRef.current = null;
        syncCursorDom();
      }}
      onWheel={handleWheel}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={cn(
        "relative flex h-full w-full flex-1 items-center justify-center overflow-hidden bg-background select-none touch-none",
        stageCursorClass,
      )}
    >
      {/* Subtle architectural dot matrix behind canvas */}
      <div
        className="pointer-events-none absolute inset-0 opacity-35"
        style={{
          backgroundImage:
            "radial-gradient(circle, var(--border) 1px, transparent 1px)",
          backgroundSize: "24px 24px",
        }}
      />

      {/* Transformed Canvas Frame — shrink-0 prevents flexbox from squashing width & offsetting overlays */}
      {imgWidth > 0 && imgHeight > 0 && (
        <div
          ref={stageFrameRef}
          className="relative shrink-0 shadow-[0_24px_64px_-16px_rgba(0,0,0,0.45)]"
          style={{
            width: imgWidth,
            height: imgHeight,
            minWidth: imgWidth,
            minHeight: imgHeight,
            transform: `translate3d(${panRef.current.x}px, ${panRef.current.y}px, 0) scale(${zoomRef.current})`,
            transformOrigin: "center center",
          }}
        >
          <div className="canvas-checkerboard relative h-full w-full overflow-hidden rounded-[6px] ring-1 ring-border/80">
            {/* Main composited canvas */}
            <canvas
              ref={displayCanvasRef}
              className="block h-full w-full"
              style={{ clipPath: compareSplit ? `inset(0 0 0 ${splitPercentRef.current}%)` : undefined }}
            />

            {/* Before/After clip-path comparison overlay (emil-design-eng technique) */}
            <canvas
              ref={originalOverlayRef}
              className={cn(
                "pointer-events-none absolute inset-0 block h-full w-full",
                !compareSplit && "hidden",
              )}
              style={{
                clipPath: `inset(0 ${100 - splitPercentRef.current}% 0 0)`,
              }}
            />

            {/* Live marquee preview for Rect / Ellipse — direct DOM ref, zero React re-renders */}
            <div
              ref={marqueeRef}
              className="pointer-events-none absolute hidden box-border border-dashed border-white bg-white/10 shadow-[0_0_0_1px_rgba(0,0,0,0.55)]"
            />

            {/* Split comparison vertical handle */}
            {compareSplit && (
              <div
                ref={splitHandleRef}
                onPointerDown={handleSplitPointerDown}
                onPointerMove={handleSplitPointerMove}
                onPointerUp={handleSplitPointerUp}
                onPointerCancel={handleSplitPointerUp}
                className="group absolute inset-y-0 z-20 flex w-9 -translate-x-1/2 cursor-ew-resize items-center justify-center touch-none"
                style={{ left: `${splitPercentRef.current}%` }}
              >
                <div
                  ref={splitLineRef}
                  className="h-full bg-white shadow-[0_0_8px_rgba(0,0,0,0.5)]"
                  style={{ width: `${Math.max(1.5, 2 / zoomRef.current)}px` }}
                />
                <div
                  ref={splitKnobRef}
                  className="absolute flex size-9 items-center justify-center rounded-full border border-white/60 bg-black/75 text-white shadow-lg backdrop-blur-md transition-transform group-active:scale-95"
                  style={{ transform: `scale(${Math.max(0.75, 1 / zoomRef.current)})` }}
                >
                  <SquareSplitHorizontal size={16} strokeWidth={1.8} trigger="none" className="size-4" />
                </div>
                <div
                  ref={splitLabelLeftRef}
                  className="pointer-events-none absolute top-3 right-5 rounded bg-black/70 px-2 py-0.5 text-[11px] font-medium whitespace-nowrap text-white backdrop-blur-sm"
                  style={{
                    transform: `scale(${1 / zoomRef.current})`,
                    transformOrigin: "right top",
                  }}
                >
                  原图
                </div>
                <div
                  ref={splitLabelRightRef}
                  className="pointer-events-none absolute top-3 left-5 rounded bg-black/70 px-2 py-0.5 text-[11px] font-medium whitespace-nowrap text-white backdrop-blur-sm"
                  style={{
                    transform: `scale(${1 / zoomRef.current})`,
                    transformOrigin: "left top",
                  }}
                >
                  马赛克
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 1:1 Adaptive Brush / Eraser Cursor — dual-layer difference inversion + mid-gray safety halo */}
      <div
        ref={cursorHaloRef}
        className="brush-cursor-halo pointer-events-none absolute top-0 left-0 z-30 rounded-full opacity-0"
      />
      <div
        ref={cursorRingRef}
        className="brush-cursor-diff pointer-events-none absolute top-0 left-0 z-30 flex items-center justify-center rounded-full border-2 border-white opacity-0"
      >
        {/* Center precision crosshair (auto-inverts with background via difference blend) */}
        <span className="brush-crosshair relative block size-2.5">
          <span className="absolute top-1/2 left-0 h-[1.5px] w-full -translate-y-1/2 bg-white" />
          <span className="absolute top-0 left-1/2 h-full w-[1.5px] -translate-x-1/2 bg-white" />
        </span>
      </div>

      {/* Peek-original or live straight-line floating status badge */}
      {(peekingOriginal || straightSnapActive) && (
        <div
          className="glass-panel pointer-events-none absolute left-1/2 z-30 -translate-x-1/2 rounded-full px-3 py-1 text-[11.5px] font-medium whitespace-nowrap text-foreground"
          style={{
            top: "calc(max(0.5rem, env(safe-area-inset-top)) + 3.5rem)",
            backgroundColor: "var(--popover)",
          }}
        >
          {peekingOriginal ? "原图" : "直线"}
        </div>
      )}

      {/* Drag & Drop File Materialization Overlay */}
      {isDraggingFile && (
        <div className="pointer-events-none absolute inset-4 z-40 flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-brand/70 bg-popover/90 backdrop-blur-md">
          <div className="flex size-12 items-center justify-center rounded-full bg-brand/15 text-brand">
            <Upload size={20} strokeWidth={1.8} trigger="none" className="size-5" />
          </div>
          <p className="text-[14px] font-medium text-foreground">
            松开载入图片
          </p>
        </div>
      )}

      {/* Bottom Floating Solid Glass Zoom Pill (sits above mobile thumb dock on < md) */}
      <div
        onPointerDown={(e) => e.stopPropagation()}
        style={{ backgroundColor: "var(--popover)" }}
        className="glass-panel absolute bottom-[114px] left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] text-muted-foreground md:bottom-3.5 md:gap-1.5 md:px-2.5 md:py-1 md:text-[11.5px]"
      >
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="缩小"
          onClick={() => stepZoom(0.85)}
        >
          <Minus size={12} strokeWidth={1.8} trigger="auto" className="size-3" />
        </Button>
        <button
          ref={zoomLabelRef}
          type="button"
          onClick={resetZoomToOne}
          className="tactile-press min-w-[44px] rounded px-1 py-0.5 text-center font-mono text-[11px] tabular-nums text-foreground hover:bg-accent sm:text-[11.5px]"
          title="回到 100%"
        >
          100%
        </button>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="放大"
          onClick={() => stepZoom(1.18)}
        >
          <Plus size={12} strokeWidth={1.8} trigger="auto" className="size-3" />
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="适应窗口"
          title="适应窗口"
          onClick={fitToViewport}
        >
          <Maximize size={12} strokeWidth={1.8} trigger="auto" className="size-3" />
        </Button>
      </div>
    </div>
  );
}
