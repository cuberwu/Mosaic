import { runMosaicAlgorithm, type TextureTileData } from "./algorithms";
import type { MosaicAlgorithmId, MosaicParamsMap } from "./types";

export type MosaicWorkerRequest =
  | {
      type: "init-source";
      width: number;
      height: number;
      buffer: ArrayBuffer;
    }
  | {
      type: "render";
      jobId: number;
      algorithm: MosaicAlgorithmId;
      params: MosaicParamsMap[MosaicAlgorithmId];
      tile?: TextureTileData;
    };

export type MosaicWorkerResponse =
  | {
      type: "result";
      jobId: number;
      algorithm: MosaicAlgorithmId;
      width: number;
      height: number;
      buffer: ArrayBuffer;
    }
  | {
      type: "error";
      jobId: number;
      message: string;
    };

interface WorkerGlobalLike {
  onmessage: ((event: MessageEvent<MosaicWorkerRequest>) => void) | null;
  postMessage: (message: MosaicWorkerResponse, transfer?: Transferable[]) => void;
}

const workerScope = self as unknown as WorkerGlobalLike;

let currentSource: ImageData | null = null;

workerScope.onmessage = (event: MessageEvent<MosaicWorkerRequest>) => {
  const msg = event.data;

  if (msg.type === "init-source") {
    const pixels = new Uint8ClampedArray(msg.buffer);
    currentSource = new ImageData(pixels, msg.width, msg.height);
    return;
  }

  if (msg.type === "render") {
    if (!currentSource) {
      workerScope.postMessage({
        type: "error",
        jobId: msg.jobId,
        message: "Source image not initialized",
      });
      return;
    }

    try {
      const result = runMosaicAlgorithm(
        msg.algorithm,
        currentSource,
        msg.params,
        msg.tile,
      );
      const buffer = result.data.buffer;
      workerScope.postMessage(
        {
          type: "result",
          jobId: msg.jobId,
          algorithm: msg.algorithm,
          width: result.width,
          height: result.height,
          buffer,
        },
        [buffer],
      );
    } catch (err) {
      workerScope.postMessage({
        type: "error",
        jobId: msg.jobId,
        message: err instanceof Error ? err.message : "Mosaic render failed",
      });
    }
  }
};
