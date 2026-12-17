import * as React from "react";
import { ChevronDown, Dice, Link, Unlink } from "kubai-icons-react/line";
import { cn } from "@/lib/utils";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { TEXTURE_PRESETS } from "@/engine/textures";
import type {
  BlurParams,
  EditorLayerParams,
  FrostedParams,
  GeometricParams,
  MosaicAlgorithmId,
  MosaicParamsMap,
  PatternParams,
  PixelateParams,
} from "@/engine/types";

interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (value: number) => void;
}

export function SliderRow({
  label,
  value,
  min,
  max,
  step = 1,
  unit = "",
  onChange,
}: SliderRowProps) {
  const display =
    step < 1 ? value.toFixed(step <= 0.05 ? 2 : 1) : String(Math.round(value));

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] font-medium text-foreground/85">
          {label}
        </span>
        <span className="min-w-[44px] text-right font-mono text-[11.5px] tabular-nums text-muted-foreground">
          {display}
          {unit}
        </span>
      </div>
      <Slider
        aria-label={label}
        value={[value]}
        min={min}
        max={max}
        step={step}
        onValueChange={(vals) => {
          const next = Array.isArray(vals) ? vals[0] : vals;
          if (typeof next === "number" && !Number.isNaN(next)) {
            onChange(next);
          }
        }}
      />
    </div>
  );
}

interface SegmentedRowProps<T extends string> {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}

function SegmentedRow<T extends string>({
  label,
  value,
  options,
  onChange,
}: SegmentedRowProps<T>) {
  return (
    <div className="space-y-1.5">
      <div className="text-[12px] font-medium text-foreground/85">{label}</div>
      <div
        className="grid gap-1 rounded-[var(--radius-control)] bg-muted/80 p-0.5"
        style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
      >
        {options.map((opt) => {
          const active = opt.value === value;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => onChange(opt.value)}
              className={cn(
                "tactile-press h-7 rounded-[calc(var(--radius-control)-2px)] px-2 text-[11.5px] font-medium outline-none select-none",
                active
                  ? "glass-chosen text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

interface SwitchRowProps {
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}

function SwitchRow({ label, checked, onCheckedChange }: SwitchRowProps) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 py-0.5 select-none">
      <span className="text-[12px] font-medium text-foreground/85">{label}</span>
      <Switch checked={checked} onCheckedChange={onCheckedChange} />
    </label>
  );
}

interface ColorRowProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
}

const SWATCH_COLORS = ["#000000", "#ffffff", "#64748b", "#1e293b", "#e2e8f0"];

function ColorRow({ label, value, onChange }: ColorRowProps) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-[12px] font-medium text-foreground/85">{label}</span>
      <div className="flex items-center gap-1.5">
        {SWATCH_COLORS.map((hex) => (
          <button
            key={hex}
            type="button"
            aria-label={hex}
            onClick={() => onChange(hex)}
            className={cn(
              "tactile-press size-4 rounded-full border border-border transition-transform",
              value.toLowerCase() === hex && "ring-2 ring-foreground/60 ring-offset-1 ring-offset-background",
            )}
            style={{ backgroundColor: hex }}
          />
        ))}
        <label className="relative ml-0.5 flex h-5 cursor-pointer items-center rounded border border-border bg-muted/60 px-1.5 font-mono text-[10.5px] uppercase text-muted-foreground">
          {value}
          <input
            type="color"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className="absolute inset-0 cursor-pointer opacity-0"
          />
        </label>
      </div>
    </div>
  );
}

interface AdvancedSectionProps {
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}

function AdvancedSection({ open, onToggle, children }: AdvancedSectionProps) {
  return (
    <div className="pt-1">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="tactile-press flex h-7 w-full items-center justify-between rounded-[var(--radius-control)] px-1.5 text-[11.5px] font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
      >
        <span>进阶参数</span>
        <ChevronDown
          size={14}
          strokeWidth={1.8}
          trigger="none"
          className={cn(
            "size-3.5 transition-transform duration-200",
            open && "rotate-180",
          )}
          style={{ transitionTimingFunction: "var(--ease-out)" }}
        />
      </button>
      <div
        className="advanced-collapse"
        data-open={open ? "true" : "false"}
        aria-hidden={!open}
        inert={!open}
      >
        <div className="advanced-collapse-inner">
          <div className="mt-2.5 space-y-3.5 border-l border-border/70 pb-0.5 pl-2.5">
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}

interface AlgorithmInspectorProps {
  algorithm: MosaicAlgorithmId;
  params: MosaicParamsMap;
  onUpdate: <K extends MosaicAlgorithmId>(
    algo: K,
    patch: Partial<MosaicParamsMap[K]>,
  ) => void;
  advancedOpen: boolean;
  onToggleAdvanced: () => void;
}

export function AlgorithmInspector({
  algorithm,
  params,
  onUpdate,
  advancedOpen,
  onToggleAdvanced,
}: AlgorithmInspectorProps) {
  const texturePreviews = React.useMemo(
    () =>
      TEXTURE_PRESETS.map((preset) => ({
        ...preset,
        previewUrl: preset.getPreviewUrl(),
      })),
    [],
  );

  if (algorithm === "pixelate") {
    const p: PixelateParams = params.pixelate;
    return (
      <div className="space-y-4">
        {p.lockAspect ? (
          <SliderRow
            label="块大小"
            value={p.blockSize}
            min={2}
            max={80}
            unit="px"
            onChange={(v) => onUpdate("pixelate", { blockSize: v, blockWidth: v, blockHeight: v })}
          />
        ) : (
          <>
            <SliderRow
              label="块宽度"
              value={p.blockWidth}
              min={2}
              max={80}
              unit="px"
              onChange={(v) => onUpdate("pixelate", { blockWidth: v })}
            />
            <SliderRow
              label="块高度"
              value={p.blockHeight}
              min={2}
              max={80}
              unit="px"
              onChange={(v) => onUpdate("pixelate", { blockHeight: v })}
            />
          </>
        )}

        <AdvancedSection open={advancedOpen} onToggle={onToggleAdvanced}>
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-foreground/85">
              锁定等比方格
            </span>
            <Button
              variant="ghost"
              size="xs"
              onClick={() =>
                onUpdate("pixelate", {
                  lockAspect: !p.lockAspect,
                  ...(!p.lockAspect
                    ? { blockWidth: p.blockSize, blockHeight: p.blockSize }
                    : {}),
                })
              }
              className="min-w-[78px] justify-center gap-1 text-[11px]"
            >
              {p.lockAspect ? (
                <>
                  <Link size={12} strokeWidth={1.8} trigger="auto" className="size-3" /> 已锁定
                </>
              ) : (
                <>
                  <Unlink size={12} strokeWidth={1.8} trigger="auto" className="size-3" /> 独立宽高
                </>
              )}
            </Button>
          </div>

          <SliderRow
            label="水平网格偏移"
            value={p.offsetX % (p.lockAspect ? p.blockSize : p.blockWidth)}
            min={0}
            max={Math.max(1, (p.lockAspect ? p.blockSize : p.blockWidth) - 1)}
            unit="px"
            onChange={(v) => onUpdate("pixelate", { offsetX: v })}
          />
          <SliderRow
            label="垂直网格偏移"
            value={p.offsetY % (p.lockAspect ? p.blockSize : p.blockHeight)}
            min={0}
            max={Math.max(1, (p.lockAspect ? p.blockSize : p.blockHeight) - 1)}
            unit="px"
            onChange={(v) => onUpdate("pixelate", { offsetY: v })}
          />
          <SliderRow
            label="网格缝隙宽度"
            value={p.gridLineWidth}
            min={0}
            max={4}
            unit="px"
            onChange={(v) => onUpdate("pixelate", { gridLineWidth: v })}
          />
          {p.gridLineWidth > 0 && (
            <ColorRow
              label="缝隙颜色"
              value={p.gridLineColor}
              onChange={(c) => onUpdate("pixelate", { gridLineColor: c })}
            />
          )}
        </AdvancedSection>
      </div>
    );
  }

  if (algorithm === "blur") {
    const p: BlurParams = params.blur;
    return (
      <div className="space-y-4">
        <SliderRow
          label="模糊半径"
          value={p.radius}
          min={1}
          max={50}
          unit="px"
          onChange={(v) =>
            onUpdate("blur", {
              radius: v,
              ...(p.autoSigma ? { sigma: Number((v / 3).toFixed(1)) } : {}),
            })
          }
        />

        <AdvancedSection open={advancedOpen} onToggle={onToggleAdvanced}>
          <SwitchRow
            label="自动标准差 σ"
            checked={p.autoSigma}
            onCheckedChange={(checked) =>
              onUpdate("blur", {
                autoSigma: checked,
                ...(checked ? { sigma: Number((p.radius / 3).toFixed(1)) } : {}),
              })
            }
          />
          {!p.autoSigma && (
            <SliderRow
              label="标准差 σ"
              value={p.sigma}
              min={0.5}
              max={25}
              step={0.1}
              onChange={(v) => onUpdate("blur", { sigma: v })}
            />
          )}
          <SliderRow
            label="叠加次数"
            value={p.iterations}
            min={1}
            max={3}
            step={1}
            unit="次"
            onChange={(v) => onUpdate("blur", { iterations: v })}
          />
          <SegmentedRow
            label="边缘采样策略"
            value={p.edgeMode}
            options={[
              { value: "clamp", label: "边缘钳制" },
              { value: "mirror", label: "镜像反射" },
            ]}
            onChange={(v) => onUpdate("blur", { edgeMode: v })}
          />
        </AdvancedSection>
      </div>
    );
  }

  if (algorithm === "frosted") {
    const p: FrostedParams = params.frosted;
    return (
      <div className="space-y-4">
        <SliderRow
          label="散射半径"
          value={p.radius}
          min={1}
          max={40}
          unit="px"
          onChange={(v) => onUpdate("frosted", { radius: v })}
        />

        <AdvancedSection open={advancedOpen} onToggle={onToggleAdvanced}>
          <SliderRow
            label="平滑度"
            value={p.smoothness}
            min={0}
            max={5}
            step={1}
            unit="px"
            onChange={(v) => onUpdate("frosted", { smoothness: v })}
          />
          <SegmentedRow
            label="采样邻域形状"
            value={p.samplingShape}
            options={[
              { value: "circle", label: "圆形散射" },
              { value: "square", label: "方形邻域" },
            ]}
            onChange={(v) => onUpdate("frosted", { samplingShape: v })}
          />
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <span className="text-[12px] font-medium text-foreground/85">
              随机种子
            </span>
            <Button
              variant="secondary"
              size="xs"
              onClick={() =>
                onUpdate("frosted", {
                  seed: Math.floor(Math.random() * 9000) + 100,
                })
              }
              className="min-w-[68px] justify-center gap-1.5 font-mono tabular-nums"
            >
              <Dice size={14} strokeWidth={1.8} trigger="auto" className="size-3.5" />
              #{p.seed}
            </Button>
          </div>
        </AdvancedSection>
      </div>
    );
  }

  if (algorithm === "geometric") {
    const p: GeometricParams = params.geometric;
    return (
      <div className="space-y-4">
        <SegmentedRow
          label="网格形状"
          value={p.shape}
          options={[
            { value: "hexagon", label: "六边形蜂窝" },
            { value: "triangle", label: "三角形切分" },
          ]}
          onChange={(v) => onUpdate("geometric", { shape: v })}
        />
        <SliderRow
          label="单元尺寸"
          value={p.cellSize}
          min={6}
          max={72}
          unit="px"
          onChange={(v) => onUpdate("geometric", { cellSize: v })}
        />

        <AdvancedSection open={advancedOpen} onToggle={onToggleAdvanced}>
          {p.shape === "hexagon" ? (
            <SegmentedRow
              label="蜂窝朝向"
              value={p.hexOrientation}
              options={[
                { value: "flat-top", label: "平顶" },
                { value: "pointy-top", label: "尖顶" },
              ]}
              onChange={(v) => onUpdate("geometric", { hexOrientation: v })}
            />
          ) : (
            <SegmentedRow
              label="对角切分方式"
              value={p.triOrientation}
              options={[
                { value: "alternating", label: "交替" },
                { value: "diag-left", label: "左斜" },
                { value: "diag-right", label: "右斜" },
              ]}
              onChange={(v) => onUpdate("geometric", { triOrientation: v })}
            />
          )}

          <SliderRow
            label="纵横比"
            value={p.aspectRatio}
            min={0.5}
            max={2.0}
            step={0.05}
            unit="×"
            onChange={(v) => onUpdate("geometric", { aspectRatio: v })}
          />
          <SliderRow
            label="缝隙描边宽度"
            value={p.groutWidth}
            min={0}
            max={4}
            step={1}
            unit="px"
            onChange={(v) => onUpdate("geometric", { groutWidth: v })}
          />
          {p.groutWidth > 0 && (
            <ColorRow
              label="缝隙颜色"
              value={p.groutColor}
              onChange={(c) => onUpdate("geometric", { groutColor: c })}
            />
          )}
        </AdvancedSection>
      </div>
    );
  }

  // Pattern mosaic
  const p: PatternParams = params.pattern;
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <div className="text-[12px] font-medium text-foreground/85">图案</div>
        <div className="grid grid-cols-5 gap-1.5">
          {texturePreviews.map((preset) => {
            const active = preset.id === p.textureId;
            return (
              <button
                key={preset.id}
                type="button"
                title={preset.name}
                onClick={() => onUpdate("pattern", { textureId: preset.id })}
                className={cn(
                  "tactile-press group relative flex flex-col items-center gap-1 rounded-[var(--radius-control)] p-1 outline-none",
                  active
                    ? "glass-chosen ring-1 ring-foreground/25"
                    : "hover:bg-accent",
                )}
              >
                <img
                  src={preset.previewUrl}
                  alt={preset.name}
                  className="aspect-square w-full rounded-[5px] border border-border/70 object-cover"
                />
                <span className="w-full truncate text-center text-[10px] text-muted-foreground group-hover:text-foreground">
                  {preset.name}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <SliderRow
        label="图案缩放"
        value={p.scale}
        min={0.25}
        max={3.0}
        step={0.05}
        unit="×"
        onChange={(v) => onUpdate("pattern", { scale: v })}
      />

      <AdvancedSection open={advancedOpen} onToggle={onToggleAdvanced}>
        <SegmentedRow
          label="底图融合模式"
          value={p.blendMode}
          options={[
            { value: "normal", label: "纯覆盖" },
            { value: "multiply", label: "随底色" },
            { value: "overlay", label: "叠加" },
          ]}
          onChange={(v) => onUpdate("pattern", { blendMode: v })}
        />

        {p.blendMode !== "normal" && (
          <SliderRow
            label="底色均色块大小"
            value={p.colorAdaptSize}
            min={4}
            max={48}
            unit="px"
            onChange={(v) => onUpdate("pattern", { colorAdaptSize: v })}
          />
        )}

        <SliderRow
          label="图案旋转角度"
          value={p.rotation}
          min={0}
          max={360}
          step={5}
          unit="°"
          onChange={(v) => onUpdate("pattern", { rotation: v })}
        />
        <SliderRow
          label="水平平铺偏移"
          value={p.offsetX}
          min={0}
          max={64}
          unit="px"
          onChange={(v) => onUpdate("pattern", { offsetX: v })}
        />
        <SliderRow
          label="垂直平铺偏移"
          value={p.offsetY}
          min={0}
          max={64}
          unit="px"
          onChange={(v) => onUpdate("pattern", { offsetY: v })}
        />
      </AdvancedSection>
    </div>
  );
}

interface LayerInspectorProps {
  layer: EditorLayerParams;
  onChange: (patch: Partial<EditorLayerParams>) => void;
}

export function LayerInspector({ layer, onChange }: LayerInspectorProps) {
  const showBrush = layer.applyMode === "brush" || layer.applyMode === "eraser";
  const showFeather = layer.applyMode !== "full";

  return (
    <div className="space-y-3.5">
      <Separator className="opacity-60" />

      {showBrush && (
        <SliderRow
          label={layer.applyMode === "eraser" ? "橡皮尺寸" : "画笔大小"}
          value={layer.brushSize}
          min={8}
          max={180}
          unit="px"
          onChange={(v) => onChange({ brushSize: v })}
        />
      )}

      {showFeather && (
        <SliderRow
          label="边缘羽化"
          value={layer.feather}
          min={0}
          max={100}
          unit="%"
          onChange={(v) => onChange({ feather: v })}
        />
      )}

      <SliderRow
        label="不透明度"
        value={layer.opacity}
        min={10}
        max={100}
        unit="%"
        onChange={(v) => onChange({ opacity: v })}
      />
    </div>
  );
}
