import * as pdfjsLib from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  getPdfSize,
  getThumbnailBytes,
  readPdfBytes,
  readPdfRange,
  saveThumbnailBytes,
} from './tauri';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker;

export { pdfjsLib };

const RANGE_TRANSPORT_THRESHOLD_BYTES = 1024 * 1024; // Stream via byte ranges for files > 1 MB
const RANGE_CHUNK_SIZE = 131072; // 128 KB per range read
const INITIAL_PREFETCH_BYTES = 65536; // 64 KB initial header read

class TauriPdfRangeTransport extends pdfjsLib.PDFDataRangeTransport {
  private filePath: string;
  private aborted = false;

  constructor(filePath: string, length: number, initialData: Uint8Array | null) {
    super(length, initialData);
    this.filePath = filePath;
  }

  override requestDataRange(begin: number, end: number): void {
    if (this.aborted) return;
    const length = Math.max(0, end - begin);
    readPdfRange(this.filePath, begin, length)
      .then((chunk) => {
        if (!this.aborted) {
          this.onDataRange(begin, chunk);
        }
      })
      .catch(() => {
        if (!this.aborted) {
          this.onDataRange(begin, new Uint8Array(0));
        }
      });
  }

  override abort(): void {
    this.aborted = true;
  }
}

/**
 * Opens a PDF instantly using byte-range reads (like a browser) for larger PDFs,
 * or a single IPC read for small PDFs (< 1 MB).
 */
export async function openPdfDocument(
  filePath: string,
  knownFileSize?: number
): Promise<pdfjsLib.PDFDocumentLoadingTask> {
  const fileSize =
    knownFileSize && knownFileSize > 0 ? knownFileSize : await getPdfSize(filePath);

  if (fileSize <= RANGE_TRANSPORT_THRESHOLD_BYTES) {
    const bytes = await readPdfBytes(filePath);
    return pdfjsLib.getDocument({
      data: bytes,
      verbosity: 0,
      isEvalSupported: false,
      useSystemFonts: true,
    });
  }

  const initialChunk = await readPdfRange(
    filePath,
    0,
    Math.min(INITIAL_PREFETCH_BYTES, fileSize)
  );
  const range = new TauriPdfRangeTransport(filePath, fileSize, initialChunk);

  return pdfjsLib.getDocument({
    range,
    length: fileSize,
    rangeChunkSize: RANGE_CHUNK_SIZE,
    disableAutoFetch: true,
    disableStream: true,
    verbosity: 0,
    isEvalSupported: false,
    useSystemFonts: true,
  });
}

// --- Lazy Cover Thumbnail Queue ---
const MAX_CONCURRENT_THUMBNAILS = 1;
const TARGET_THUMB_WIDTH = 360;
const THUMB_QUALITY = 0.82;

const objectUrlCache = new Map<string, string>();
const inflightPromises = new Map<string, Promise<string | null>>();

interface QueueTask {
  fileHash: string;
  filePath: string;
  resolve: (url: string | null) => void;
}

const queue: QueueTask[] = [];
let activeCount = 0;
let queuePaused = false;

export function pauseThumbnailQueue(): void {
  queuePaused = true;
}

export function resumeThumbnailQueue(): void {
  queuePaused = false;
  drainQueue();
}

function drainQueue(): void {
  if (queuePaused) return;
  while (activeCount < MAX_CONCURRENT_THUMBNAILS && queue.length > 0 && !queuePaused) {
    const task = queue.shift()!;
    activeCount += 1;
    generateThumbnail(task.fileHash, task.filePath)
      .then((url) => task.resolve(url))
      .catch(() => task.resolve(null))
      .finally(() => {
        activeCount -= 1;
        inflightPromises.delete(task.fileHash);
        drainQueue();
      });
  }
}

async function generateThumbnail(fileHash: string, filePath: string): Promise<string | null> {
  // 1. Check disk cache first (instant)
  try {
    const cached = await getThumbnailBytes(fileHash);
    if (cached && cached.byteLength > 0) {
      const blob = new Blob([new Uint8Array(cached)], { type: 'image/webp' });
      const url = URL.createObjectURL(blob);
      objectUrlCache.set(fileHash, url);
      return url;
    }
  } catch {
    // Proceed to regenerate on cache miss or read failure
  }

  if (queuePaused) return null;

  // 2. Render page 1 offscreen via byte-range PDF streaming (reads only ~150 KB even on 50 MB PDFs)
  let pdfDoc: pdfjsLib.PDFDocumentProxy | null = null;
  let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
  try {
    loadingTask = await openPdfDocument(filePath);
    pdfDoc = await loadingTask.promise;
    const page = await pdfDoc.getPage(1);
    const baseViewport = page.getViewport({ scale: 1 });
    const scale = TARGET_THUMB_WIDTH / Math.max(baseViewport.width, 1);
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));

    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      return null;
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({
      canvasContext: ctx,
      viewport,
    }).promise;

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/webp', THUMB_QUALITY)
    );

    page.cleanup();
    canvas.width = 0;
    canvas.height = 0;

    if (!blob) {
      return null;
    }

    const arrayBuffer = await blob.arrayBuffer();
    const webpBytes = new Uint8Array(arrayBuffer);

    saveThumbnailBytes(fileHash, webpBytes).catch(() => {});

    const url = URL.createObjectURL(blob);
    objectUrlCache.set(fileHash, url);
    return url;
  } catch {
    return null;
  } finally {
    if (pdfDoc) {
      try {
        await pdfDoc.destroy();
      } catch {
        // Ignore cleanup errors
      }
    } else if (loadingTask) {
      try {
        await loadingTask.destroy();
      } catch {
        // Ignore cleanup errors
      }
    }
  }
}

export function getCachedThumbnailUrl(fileHash: string): string | null {
  return objectUrlCache.get(fileHash) ?? null;
}

export function requestBookThumbnail(fileHash: string, filePath: string): Promise<string | null> {
  const existing = objectUrlCache.get(fileHash);
  if (existing) {
    return Promise.resolve(existing);
  }

  const inflight = inflightPromises.get(fileHash);
  if (inflight) {
    return inflight;
  }

  const promise = new Promise<string | null>((resolve) => {
    queue.push({ fileHash, filePath, resolve });
    drainQueue();
  });

  inflightPromises.set(fileHash, promise);
  return promise;
}
