import fs from "node:fs";
import path from "node:path";

const DEFAULT_MAX_VIDEO_MB = 95;
const BYTES_PER_MB = 1024 * 1024;
export const MULTIPART_OVERHEAD_BYTES = 2 * 1024 * 1024;
const CACHE_CONTROL_IMMUTABLE = "public, max-age=31536000, immutable";

export class VideoTooLargeError extends Error {
  constructor(message = "Video size exceeds limit") {
    super(message);
    this.name = "VideoTooLargeError";
  }
}

/**
 * Resolves the maximum allowed video upload size in bytes from MAX_VIDEO_MB (default 95 MB).
 */
export function resolveMaxVideoBytes(env: Record<string, string | undefined>): number {
  const raw = env.MAX_VIDEO_MB;
  if (raw !== undefined && raw !== "") {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.floor(parsed * BYTES_PER_MB);
    }
  }
  return DEFAULT_MAX_VIDEO_MB * BYTES_PER_MB;
}

/**
 * Checks declared Content-Length against maxBytes + multipart overhead before buffering formData.
 */
export function isRequestBodyTooLarge(
  contentLengthHeader: string | null,
  maxBytes: number,
  overheadBytes = MULTIPART_OVERHEAD_BYTES
): boolean {
  if (!contentLengthHeader) return false;
  const trimmed = contentLengthHeader.trim();
  if (!/^\d+$/.test(trimmed)) return false;
  const contentLength = Number(trimmed);
  return Number.isFinite(contentLength) && contentLength > maxBytes + overheadBytes;
}

function unlinkQuietly(filePath: string) {
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Best-effort temp file cleanup
  }
}

function writeChunkWithBackpressure(ws: fs.WriteStream, chunk: Uint8Array): Promise<void> {
  if (ws.write(chunk)) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      ws.off("drain", onDrain);
      ws.off("error", onError);
      ws.off("close", onClose);
    };
    const onDrain = () => {
      cleanup();
      resolve();
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const onClose = () => {
      cleanup();
      reject(new Error("Write stream closed unexpectedly"));
    };
    ws.once("drain", onDrain);
    ws.once("error", onError);
    ws.once("close", onClose);
  });
}

function finishWriteStream(ws: fs.WriteStream): Promise<void> {
  if (ws.destroyed || ws.closed) {
    return Promise.reject(new Error("Write stream closed before finish"));
  }
  return new Promise<void>((resolve, reject) => {
    let finished = false;
    const cleanup = () => {
      ws.off("finish", onFinish);
      ws.off("error", onError);
      ws.off("close", onClose);
    };
    const onFinish = () => {
      finished = true;
      cleanup();
      resolve();
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const onClose = () => {
      cleanup();
      if (!finished) {
        reject(new Error("Write stream closed before finishing"));
      }
    };
    ws.once("finish", onFinish);
    ws.once("error", onError);
    ws.once("close", onClose);
    ws.end();
  });
}

/**
 * Streams a Web ReadableStream to a temporary file under maxBytes and atomically renames to destPath.
 */
export async function saveVideoStream(
  webStream: ReadableStream<Uint8Array>,
  destPath: string,
  maxBytes: number
): Promise<number> {
  const tmpPath = `${destPath}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  const ws = fs.createWriteStream(tmpPath);
  const reader = webStream.getReader();

  let streamError: unknown = null;
  const closePromise = new Promise<void>((resolve) => {
    ws.once("close", () => resolve());
  });
  ws.on("error", (err) => {
    streamError = err;
  });

  const cleanupTmp = async () => {
    if (!ws.destroyed && !ws.closed) {
      ws.destroy();
    }
    await closePromise;
    unlinkQuietly(tmpPath);
  };

  let total = 0;
  let readerDone = false;

  try {
    while (true) {
      if (streamError) throw streamError;
      const { done, value } = await reader.read();
      if (done) {
        readerDone = true;
        break;
      }
      if (!value || value.byteLength === 0) continue;

      total += value.byteLength;
      if (total > maxBytes) {
        readerDone = true;
        await reader.cancel().catch(() => {});
        throw new VideoTooLargeError(`Video exceeds maximum size of ${maxBytes} bytes`);
      }

      await writeChunkWithBackpressure(ws, value);
    }

    if (streamError) throw streamError;
    await finishWriteStream(ws);
    await closePromise;
    if (streamError) throw streamError;

    fs.renameSync(tmpPath, destPath);
    return total;
  } catch (err) {
    if (!readerDone) {
      await reader.cancel().catch(() => {});
    }
    await cleanupTmp();
    if (streamError && err !== streamError && !(err instanceof VideoTooLargeError)) {
      throw streamError;
    }
    throw err;
  }
}

function detectVideoContentType(filePath: string): string {
  const ext = path.extname(filePath).slice(1).toLowerCase();
  if (ext === "webm") return "video/webm";
  if (ext === "mov") return "video/quicktime";
  return "video/mp4";
}

function nodeReadStreamToWeb(nodeStream: fs.ReadStream): ReadableStream<Uint8Array> {
  let closed = false;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      nodeStream.on("data", (chunk: Buffer | string) => {
        if (closed) return;
        const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
        controller.enqueue(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
        if (controller.desiredSize !== null && controller.desiredSize <= 0) {
          nodeStream.pause();
        }
      });
      nodeStream.once("end", () => {
        if (closed) return;
        closed = true;
        controller.close();
      });
      nodeStream.once("error", (err) => {
        if (closed) return;
        closed = true;
        nodeStream.destroy();
        controller.error(err);
      });
    },
    pull() {
      if (!closed && nodeStream.isPaused()) {
        nodeStream.resume();
      }
    },
    cancel() {
      closed = true;
      if (nodeStream.closed) return;
      return new Promise<void>((resolve) => {
        nodeStream.once("close", () => resolve());
        nodeStream.destroy();
      });
    },
  });
}

export interface VideoStreamResponse {
  status: 200 | 206 | 416;
  headers: Record<string, string>;
  stream: ReadableStream<Uint8Array> | null;
}

/**
 * Opens a video file stream with HTTP Range (206 / 416) or full-file (200) streaming support.
 */
export function openVideoStream(filePath: string, rangeHeader: string | null): VideoStreamResponse {
  const stat = fs.statSync(filePath);
  const contentType = detectVideoContentType(filePath);

  if (rangeHeader) {
    const match = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader.trim());
    if (match) {
      const start = Number.parseInt(match[1], 10);
      const rawEnd = match[2] ? Number.parseInt(match[2], 10) : stat.size - 1;
      const end = Math.min(rawEnd, stat.size - 1);

      if (stat.size === 0 || start >= stat.size || start > end) {
        return {
          status: 416,
          headers: {
            "Content-Range": `bytes */${stat.size}`,
          },
          stream: null,
        };
      }

      const nodeStream = fs.createReadStream(filePath, { start, end });
      return {
        status: 206,
        headers: {
          "Content-Type": contentType,
          "Content-Range": `bytes ${start}-${end}/${stat.size}`,
          "Accept-Ranges": "bytes",
          "Content-Length": String(end - start + 1),
          "Cache-Control": CACHE_CONTROL_IMMUTABLE,
        },
        stream: nodeReadStreamToWeb(nodeStream),
      };
    }
  }

  const nodeStream = fs.createReadStream(filePath);
  return {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Accept-Ranges": "bytes",
      "Content-Length": String(stat.size),
      "Cache-Control": CACHE_CONTROL_IMMUTABLE,
    },
    stream: nodeReadStreamToWeb(nodeStream),
  };
}
