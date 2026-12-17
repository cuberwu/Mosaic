/** Preview and export use the same alpha-weighted replacement of source pixels. */
export function drawComposite(
  target: HTMLCanvasElement,
  source: HTMLCanvasElement,
  mosaic: HTMLCanvasElement | null,
  mask: HTMLCanvasElement | null,
  opacity: number,
  scratch?: HTMLCanvasElement,
) {
  const { width, height } = source;
  if (target.width !== width || target.height !== height) {
    target.width = width;
    target.height = height;
  }
  const ctx = target.getContext("2d")!;
  const weight = mosaic ? Math.max(0, Math.min(1, opacity / 100)) : 0;
  ctx.save();
  ctx.clearRect(0, 0, width, height);
  // Source-over alone leaves original details visible under translucent effects.
  ctx.globalAlpha = mask ? 1 : 1 - weight;
  ctx.drawImage(source, 0, 0);
  if (mosaic && weight > 0) {
    ctx.globalAlpha = weight;
    let effect = mosaic;
    if (mask) {
      ctx.globalCompositeOperation = "destination-out";
      ctx.drawImage(mask, 0, 0);

      effect = scratch ?? document.createElement("canvas");
      if (effect.width !== width || effect.height !== height) {
        effect.width = width;
        effect.height = height;
      }
      const layer = effect.getContext("2d")!;
      layer.globalCompositeOperation = "copy";
      layer.drawImage(mosaic, 0, 0);
      layer.globalCompositeOperation = "destination-in";
      layer.drawImage(mask, 0, 0);
    }
    ctx.globalCompositeOperation = "lighter";
    ctx.drawImage(effect, 0, 0);
  }
  ctx.restore();
}
