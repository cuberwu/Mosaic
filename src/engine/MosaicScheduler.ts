import { runMosaicAlgorithm } from "./algorithms.ts";
import type { MosaicWorkerRequest, MosaicWorkerResponse } from "./mosaic.worker";
import { getTextureTile } from "./textures.ts";
import { ALGORITHM_METAS, type MosaicAlgorithmId, type MosaicParamsMap } from "./types.ts";

type AlgorithmParams = MosaicParamsMap[MosaicAlgorithmId];
interface Job {
  id: number;
  algorithm: MosaicAlgorithmId;
  params: AlgorithmParams;
}

// One scheduler owns one immutable source. Only the active selection can
// trigger main-thread fallback. Background work always runs in a worker.
export class MosaicScheduler {
  private worker: Worker | null = null;
  private running: Job | null = null;
  private sequence = 0;
  private timer?: number;
  private frame?: number;
  private fallback = false;
  private active!: MosaicAlgorithmId;
  private params!: MosaicParamsMap;

  private readonly source: ImageData;
  private readonly cached: (algorithm: MosaicAlgorithmId, params: AlgorithmParams) => boolean;
  private readonly publish: (algorithm: MosaicAlgorithmId, params: AlgorithmParams, image: ImageData) => void;
  private readonly onError: () => void;

  constructor(
    source: ImageData,
    cached: MosaicScheduler["cached"],
    publish: MosaicScheduler["publish"],
    onError: () => void,
  ) {
    this.source = source;
    this.cached = cached;
    this.publish = publish;
    this.onError = onError;
  }

  select(algorithm: MosaicAlgorithmId, params: MosaicParamsMap) {
    this.active = algorithm;
    this.params = params;
    this.schedule();
  }

  private schedule() {
    window.clearTimeout(this.timer);
    if (this.frame !== undefined) window.cancelAnimationFrame(this.frame);
    const algorithm = this.active;
    if (!this.cached(algorithm, this.params[algorithm])) {
      if (this.fallback) {
        this.frame = window.requestAnimationFrame(() => {
          this.frame = undefined;
          const params = this.params[algorithm];
          if (this.cached(algorithm, params)) return;
          try {
            this.publish(algorithm, params, runMosaicAlgorithm(algorithm, this.source, params));
          } catch {
            this.onError();
          }
        });
        return;
      }
      // Reuse a matching prewarm and coalesce slider changes. A different
      // algorithm cannot interrupt synchronous convolution via postMessage.
      if (this.running?.algorithm === algorithm) return;
      if (this.running) this.stopWorker();
      this.start(algorithm);
      return;
    }

    if (this.running || this.fallback) return;
    this.timer = window.setTimeout(() => {
      const next = ALGORITHM_METAS.find(({ id }) => !this.cached(id, this.params[id]));
      if (next) this.start(next.id);
    }, 60);
  }

  private start(algorithm: MosaicAlgorithmId) {
    try {
      if (!this.worker) {
        const worker = new Worker(new URL("./mosaic.worker.ts", import.meta.url), {
          type: "module",
        });
        this.worker = worker;
        worker.onerror = worker.onmessageerror = () => {
          if (this.worker === worker) this.fail();
        };
        worker.onmessage = ({ data }: MessageEvent<MosaicWorkerResponse>) => {
          const job = this.running;
          if (this.worker !== worker || !job || job.id !== data.jobId) return;
          if (data.type === "error") {
            this.fail();
            return;
          }
          this.running = null;
          const current = this.params[job.algorithm];
          // Never overwrite a fresh synchronous export with an older slider result.
          if (!this.cached(job.algorithm, current) &&
              (job.params === current || job.algorithm === this.active)) {
            const image = new ImageData(new Uint8ClampedArray(data.buffer), data.width, data.height);
            this.publish(job.algorithm, job.params, image);
          }
          this.schedule();
        };
        const { width, height, data } = this.source;
        const buffer = new Uint8ClampedArray(data).buffer;
        worker.postMessage({ type: "init-source", width, height, buffer } satisfies MosaicWorkerRequest, [buffer]);
      }

      const params = this.params[algorithm];
      const jobId = ++this.sequence;
      this.running = { id: jobId, algorithm, params };
      const tile = algorithm === "pattern" ? getTextureTile(this.params.pattern.textureId) : undefined;
      this.worker.postMessage({
        type: "render", jobId, algorithm, params,
        tile: tile && { width: tile.width, height: tile.height, data: tile.data },
      } satisfies MosaicWorkerRequest);
    } catch {
      this.fail();
    }
  }

  private fail() {
    this.stopWorker();
    this.fallback = true;
    this.schedule();
  }

  private stopWorker() {
    this.worker?.terminate();
    this.worker = null;
    this.running = null;
  }

  dispose() {
    window.clearTimeout(this.timer);
    if (this.frame !== undefined) window.cancelAnimationFrame(this.frame);
    this.stopWorker();
  }
}
