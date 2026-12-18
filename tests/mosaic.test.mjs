import assert from "node:assert/strict";
import test from "node:test";
import { MosaicScheduler } from "../src/engine/MosaicScheduler.ts";
import { applyGaussianBlur } from "../src/engine/algorithms.ts";
import { DEFAULT_MOSAIC_PARAMS as defaults } from "../src/engine/types.ts";

globalThis.ImageData = class {
  constructor(data, width, height) {
    Object.assign(this, { data, width, height });
  }
};

test("manual sigma affects the full Gaussian kernel within the selected radius", () => {
  const pixels = new Uint8ClampedArray(100 * 4);
  for (let i = 0; i < 100; i++) {
    pixels[i * 4] = i < 50 ? 0 : 255;
    pixels[i * 4 + 3] = 255;
  }
  const source = new ImageData(pixels, 100, 1);
  for (const [sigma, expected] of [[5, 114], [25, 116]]) {
    const { data } = applyGaussianBlur(source, {
      ...defaults.blur, radius: 5, sigma, autoSigma: false,
    });
    assert.equal(data[49 * 4], expected);
    assert.equal(data[44 * 4], 0);
    assert.equal(data[55 * 4], 255);
  }
});

function setup(t) {
  const workers = [];
  const cache = new Map();
  const source = new ImageData(new Uint8ClampedArray([100, 50, 0, 255]), 1, 1);
  let timer, frame;
  globalThis.window = {
    setTimeout(fn) { timer = fn; return 1; },
    clearTimeout() { timer = undefined; },
    requestAnimationFrame(fn) { frame = fn; return 1; },
    cancelAnimationFrame() { frame = undefined; },
  };
  globalThis.Worker = class {
    jobs = [];
    constructor() { workers.push(this); }
    postMessage(msg) {
      if (msg.type === "render") this.jobs.push(msg);
    }
    terminate() { this.stopped = true; }
    reply(type = "result") {
      const job = this.jobs.at(-1);
      this.onmessage({ data: { ...job, type, width: 1, height: 1, buffer: source.data.buffer } });
    }
  };
  const scheduler = new MosaicScheduler(
    source,
    (id, params) => cache.get(id) === params,
    (id, params) => cache.set(id, params),
    () => assert.fail("unexpected fallback error"),
  );
  t.after(() => {
    scheduler.dispose();
    delete globalThis.Worker;
    delete globalThis.window;
  });
  scheduler.select("pixelate", defaults);
  return { scheduler, workers, cache, warm: () => timer(), draw: () => frame() };
}

test("cold switch interrupts prewarming and ignores late replies", (t) => {
  const { workers, scheduler, warm, cache } = setup(t);
  workers[0].reply();
  warm();
  assert.equal(workers[0].jobs.at(-1).algorithm, "blur");
  scheduler.select("frosted", defaults);
  assert.equal(workers[0].stopped, true);
  assert.equal(workers[1].jobs[0].algorithm, "frosted");
  workers[0].reply();
  assert.equal(cache.has("blur"), false);
  workers[1].reply();
  scheduler.select("pixelate", defaults);
  assert.equal(workers[1].jobs.length, 1);
  assert.equal(workers.length, 2);
});

test("matching prewarm is reused and slider changes coalesce", (t) => {
  const { workers, scheduler, warm, cache } = setup(t);
  workers[0].reply();
  warm();
  scheduler.select("blur", defaults);
  const blur = { ...defaults.blur, radius: 30 };
  scheduler.select("blur", { ...defaults, blur: { ...blur, radius: 20 } });
  scheduler.select("blur", { ...defaults, blur });
  assert.equal(workers[0].jobs.length, 2);
  workers[0].reply();
  assert.equal(workers[0].jobs[2].params, blur);
  workers[0].reply();
  assert.equal(cache.get("blur"), blur);
});

for (const failure of ["error", "onerror", "onmessageerror"]) {
  test(failure + " recovers the latest selection without further input", (t) => {
    const { workers, scheduler, draw, cache } = setup(t);
    const pixelate = { ...defaults.pixelate, blockSize: 9 };
    scheduler.select("pixelate", { ...defaults, pixelate });
    if (failure === "error") workers[0].reply("error");
    else workers[0][failure]();
    draw();
    assert.equal(cache.get("pixelate"), pixelate);
    assert.equal(workers[0].stopped, true);
  });
}
