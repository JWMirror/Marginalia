import type { ImageAttachment } from '@/store/multimodalStore';

interface Point {
  x: number;
  y: number;
}

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface CanvasCropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CanvasPixelStats {
  sampleCount: number;
  transparentPixels: number;
  nonTransparentPixels: number;
  nonBlackPixels: number;
}

interface PdfRegionSelectionOptions {
  onSelected: (image: ImageAttachment) => void;
  onError: (message: string) => void;
}

const MIN_SELECTION_SIZE = 6;
const MAX_OUTPUT_SIZE = 2048;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function getClientPoint(event: PointerEvent, rect: Rect): Point {
  return {
    x: clamp(event.clientX, rect.left, rect.left + rect.width),
    y: clamp(event.clientY, rect.top, rect.top + rect.height),
  };
}

/**
 * Convert a viewport/client point to an element's untransformed layout space.
 *
 * PDF.js scales the iframe document on Retina displays. `getBoundingClientRect`
 * reports the resulting visual size, while absolute-positioned children use
 * the element's layout size. Keeping this conversion explicit prevents the
 * selection rectangle from being shrunk or offset by that CSS transform.
 */
export function clientPointToElementPoint(
  point: Point,
  rect: Rect,
  layoutWidth: number,
  layoutHeight: number,
): Point {
  const scaleX = rect.width > 0 && layoutWidth > 0 ? rect.width / layoutWidth : 1;
  const scaleY = rect.height > 0 && layoutHeight > 0 ? rect.height / layoutHeight : 1;
  return {
    x: clamp((point.x - rect.left) / scaleX, 0, layoutWidth),
    y: clamp((point.y - rect.top) / scaleY, 0, layoutHeight),
  };
}

/** Convert a client point into a normalized point in the rendered PDF canvas. */
export function clientPointToCanvasFraction(point: Point, rect: Rect): Point {
  return {
    x: clamp(rect.width > 0 ? (point.x - rect.left) / rect.width : 0, 0, 1),
    y: clamp(rect.height > 0 ? (point.y - rect.top) / rect.height : 0, 0, 1),
  };
}

/**
 * Convert two normalized canvas points into an integer backing-store crop.
 * Floor/ceil preserve every pixel touched by the visible selection.
 */
export function getCanvasCropRect(
  start: Point,
  end: Point,
  canvasWidth: number,
  canvasHeight: number,
): CanvasCropRect {
  const left = clamp(Math.min(start.x, end.x), 0, 1);
  const top = clamp(Math.min(start.y, end.y), 0, 1);
  const right = clamp(Math.max(start.x, end.x), 0, 1);
  const bottom = clamp(Math.max(start.y, end.y), 0, 1);
  const x = Math.floor(left * canvasWidth);
  const y = Math.floor(top * canvasHeight);
  const rightPixel = Math.ceil(right * canvasWidth);
  const bottomPixel = Math.ceil(bottom * canvasHeight);
  return {
    x,
    y,
    width: Math.max(0, rightPixel - x),
    height: Math.max(0, bottomPixel - y),
  };
}

/** Summarize sampled RGBA pixels without retaining any image content. */
export function summarizeRgbaSamples(
  samples: ReadonlyArray<readonly [number, number, number, number]>,
): CanvasPixelStats {
  let transparentPixels = 0;
  let nonTransparentPixels = 0;
  let nonBlackPixels = 0;
  for (const [red, green, blue, alpha] of samples) {
    if (alpha < 255) transparentPixels += 1;
    if (alpha > 0) {
      nonTransparentPixels += 1;
      if (red > 8 || green > 8 || blue > 8) nonBlackPixels += 1;
    }
  }
  return {
    sampleCount: samples.length,
    transparentPixels,
    nonTransparentPixels,
    nonBlackPixels,
  };
}

export function shouldCompositeCanvasBackground(
  pixels: CanvasPixelStats,
  backgroundColor: string | undefined,
): boolean {
  return pixels.transparentPixels > 0 && Boolean(backgroundColor);
}

function sampleCanvasPixels(
  canvas: HTMLCanvasElement,
  context: CanvasRenderingContext2D,
): CanvasPixelStats {
  const samples: Array<[number, number, number, number]> = [];
  const positions = [0, 0.25, 0.5, 0.75, 0.999];
  try {
    for (const yRatio of positions) {
      for (const xRatio of positions) {
        const x = Math.min(canvas.width - 1, Math.floor(canvas.width * xRatio));
        const y = Math.min(canvas.height - 1, Math.floor(canvas.height * yRatio));
        const pixel = context.getImageData(x, y, 1, 1).data;
        samples.push([pixel[0] ?? 0, pixel[1] ?? 0, pixel[2] ?? 0, pixel[3] ?? 0]);
      }
    }
  } catch {
    return { sampleCount: 0, transparentPixels: 0, nonTransparentPixels: 0, nonBlackPixels: 0 };
  }
  return summarizeRgbaSamples(samples);
}

function isTransparentColor(color: string | undefined): boolean {
  return !color || color === 'transparent' || /rgba\([^)]*[, ]0\)$/.test(color);
}

function getPageBackgroundColor(root: HTMLElement): string | undefined {
  const view = root.ownerDocument.defaultView;
  if (!view) return undefined;
  const rootColor = view.getComputedStyle(root).backgroundColor;
  if (!isTransparentColor(rootColor)) return rootColor;
  const bodyColor = view.getComputedStyle(root.ownerDocument.body).backgroundColor;
  return isTransparentColor(bodyColor) ? undefined : bodyColor;
}

function getOutputDocument(canvas: HTMLCanvasElement): Document {
  // PDF.js creates the rendered canvas in the host document and later adopts
  // it into a detached PDF document. Creating the crop canvas in that detached
  // document can produce invalid cross-document drawImage results in WebKit.
  return canvas.ownerDocument.defaultView?.document ?? document;
}

function toDataUrl(canvas: HTMLCanvasElement): Promise<string> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Unable to create an image from the selected PDF region.'));
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') resolve(reader.result);
        else reject(new Error('Unable to read the selected PDF region.'));
      };
      reader.onerror = () => reject(new Error('Unable to read the selected PDF region.'));
      reader.readAsDataURL(blob);
    }, 'image/jpeg', 0.92);
  });
}

async function cropCanvas(
  canvas: HTMLCanvasElement,
  start: Point,
  end: Point,
  canvasRect: Rect,
  backgroundColor: string | undefined,
  attachedToPage: boolean,
) {
  const width = Math.abs(end.x - start.x) * canvasRect.width;
  const height = Math.abs(end.y - start.y) * canvasRect.height;
  if (width < MIN_SELECTION_SIZE || height < MIN_SELECTION_SIZE) {
    throw new Error('Select a larger region of the PDF page.');
  }

  const source = getCanvasCropRect(start, end, canvas.width, canvas.height);
  const sourceWidth = source.width;
  const sourceHeight = source.height;
  if (sourceWidth === 0 || sourceHeight === 0) {
    throw new Error('Select a larger region of the PDF page.');
  }
  const outputScale = Math.min(1, MAX_OUTPUT_SIZE / Math.max(sourceWidth, sourceHeight));
  const sourceContext = canvas.getContext('2d');
  if (!sourceContext) throw new Error('Your browser cannot read the PDF canvas.');
  const sourcePixels = sampleCanvasPixels(canvas, sourceContext);
  const output = getOutputDocument(canvas).createElement('canvas');
  output.width = Math.max(1, Math.round(sourceWidth * outputScale));
  output.height = Math.max(1, Math.round(sourceHeight * outputScale));
  const context = output.getContext('2d');
  if (!context) throw new Error('Your browser cannot create an image preview.');

  // PDF.js intentionally renders pages with a transparent background. The
  // viewer displays that canvas over #canvas/body's page color, so reproduce
  // that compositing before JPEG encoding instead of letting transparent
  // pixels become black.
  if (shouldCompositeCanvasBackground(sourcePixels, backgroundColor) && backgroundColor) {
    context.fillStyle = backgroundColor;
    context.fillRect(0, 0, output.width, output.height);
  }

  context.drawImage(
    canvas,
    source.x,
    source.y,
    sourceWidth,
    sourceHeight,
    0,
    0,
    output.width,
    output.height,
  );
  const outputPixels = sampleCanvasPixels(output, context);
  if (outputPixels.sampleCount === 0 || outputPixels.nonTransparentPixels === 0) {
    throw new Error('The PDF page did not produce visible pixels. Please wait for rendering to finish and try again.');
  }
  if (process.env.NODE_ENV !== 'production') {
    console.debug('[Marginalia PDF region] pixel_check', {
      sourceCanvas: {
        width: canvas.width,
        height: canvas.height,
        attachedToPage,
        ownerDocumentHasView: Boolean(canvas.ownerDocument.defaultView),
        pixels: sourcePixels,
      },
      outputCanvas: {
        width: output.width,
        height: output.height,
        pixels: outputPixels,
      },
      backgroundColor,
      outputDocument: output.ownerDocument === canvas.ownerDocument ? 'same' : 'different',
      compositedTransparentPixels: shouldCompositeCanvasBackground(sourcePixels, backgroundColor),
    });
  }
  const dataUrl = await toDataUrl(output);
  const separator = dataUrl.indexOf(',');
  if (!dataUrl.startsWith('data:image/jpeg;base64,') || separator < 0 || separator === dataUrl.length - 1) {
    throw new Error('Unable to encode the selected PDF region as an image.');
  }
  if (process.env.NODE_ENV !== 'production') {
    console.debug('[Marginalia PDF region] blob_check', {
      mimeType: 'image/jpeg',
      base64DataBytes: dataUrl.slice(separator + 1).length,
      dataUrlPrefix: dataUrl.slice(0, separator + 1),
    });
  }
  return {
    data: dataUrl.slice(separator + 1),
    mimeType: 'image/jpeg',
  } satisfies ImageAttachment;
}

/** Mount a temporary rectangle selector over one PDF.js page canvas. */
export function mountPdfRegionSelection(
  doc: Document,
  { onSelected, onError }: PdfRegionSelectionOptions,
): () => void {
  const root = doc.querySelector('#canvas') as HTMLElement | null;
  if (!root) return () => {};

  const previousPosition = root.style.position;
  root.style.position = 'relative';

  const overlay = doc.createElement('div');
  overlay.setAttribute('aria-label', 'Select a region of the PDF page');
  Object.assign(overlay.style, {
    position: 'absolute',
    inset: '0',
    zIndex: '30',
    cursor: 'crosshair',
    touchAction: 'none',
  });

  const selection = doc.createElement('div');
  Object.assign(selection.style, {
    position: 'absolute',
    boxSizing: 'border-box',
    border: '2px solid #38bdf8',
    background: 'rgba(56, 189, 248, 0.18)',
    pointerEvents: 'none',
    display: 'none',
  });
  overlay.appendChild(selection);

  let start: Point | null = null;
  let startCanvasFraction: Point | null = null;
  let activePointerId: number | null = null;

  const updateSelection = (event: PointerEvent) => {
    if (!start) return;
    const rect = root.getBoundingClientRect();
    const current = clientPointToElementPoint(
      getClientPoint(event, rect),
      rect,
      root.clientWidth || root.offsetWidth || rect.width,
      root.clientHeight || root.offsetHeight || rect.height,
    );
    const left = Math.min(start.x, current.x);
    const top = Math.min(start.y, current.y);
    Object.assign(selection.style, {
      display: 'block',
      left: `${left}px`,
      top: `${top}px`,
      width: `${Math.abs(current.x - start.x)}px`,
      height: `${Math.abs(current.y - start.y)}px`,
    });
  };

  const handlePointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    activePointerId = event.pointerId;
    overlay.setPointerCapture?.(event.pointerId);
    const rootRect = root.getBoundingClientRect();
    const startClient = getClientPoint(event, rootRect);
    start = clientPointToElementPoint(
      startClient,
      rootRect,
      root.clientWidth || root.offsetWidth || rootRect.width,
      root.clientHeight || root.offsetHeight || rootRect.height,
    );
    const canvas = root.querySelector('canvas');
    startCanvasFraction = canvas
      ? clientPointToCanvasFraction(startClient, canvas.getBoundingClientRect())
      : null;
    updateSelection(event);
  };

  const handlePointerMove = (event: PointerEvent) => {
    if (activePointerId !== event.pointerId) return;
    event.preventDefault();
    updateSelection(event);
  };

  const finishSelection = async (event: PointerEvent) => {
    if (activePointerId !== event.pointerId || !start) return;
    event.preventDefault();
    event.stopPropagation();
    const canvas = root.querySelector('canvas');
    const rootRect = root.getBoundingClientRect();
    const endClient = getClientPoint(event, rootRect);
    const originalStartCanvasFraction = startCanvasFraction;
    start = null;
    startCanvasFraction = null;
    activePointerId = null;
    selection.style.display = 'none';
    if (!canvas || canvas.width <= 0 || canvas.height <= 0) {
      onError('The PDF page is still rendering. Please try again.');
      return;
    }

    try {
      if (!originalStartCanvasFraction) {
        onError('The PDF page is still rendering. Please try again.');
        return;
      }
      const canvasRect = canvas.getBoundingClientRect();
      // Keep the crop in normalized page coordinates. This is independent of
      // scroll position, PDF zoom, CSS transforms, and devicePixelRatio.
      const canvasStart = originalStartCanvasFraction;
      const canvasEnd = clientPointToCanvasFraction(
        endClient,
        canvasRect,
      );
      const source = getCanvasCropRect(canvasStart, canvasEnd, canvas.width, canvas.height);
      if (process.env.NODE_ENV !== 'production') {
        console.debug('[Marginalia PDF region] capture', {
          devicePixelRatio: doc.defaultView?.devicePixelRatio ?? 1,
          rootRect: {
            left: rootRect.left,
            top: rootRect.top,
            width: rootRect.width,
            height: rootRect.height,
          },
          canvasRect: {
            left: canvasRect.left,
            top: canvasRect.top,
            width: canvasRect.width,
            height: canvasRect.height,
          },
          canvasPixels: { width: canvas.width, height: canvas.height },
          normalizedSelection: { start: canvasStart, end: canvasEnd },
          source,
        });
      }
      const image = await cropCanvas(
        canvas,
        canvasStart,
        canvasEnd,
        canvasRect,
        getPageBackgroundColor(root),
        canvas.parentElement === root,
      );
      onSelected(image);
    } catch (error) {
      onError(error instanceof Error ? error.message : 'Unable to capture the selected region.');
    }
  };

  overlay.addEventListener('pointerdown', handlePointerDown);
  overlay.addEventListener('pointermove', handlePointerMove);
  overlay.addEventListener('pointerup', finishSelection);
  overlay.addEventListener('pointercancel', finishSelection);

  const observer = new MutationObserver(() => {
    if (overlay.parentElement !== root) root.appendChild(overlay);
  });
  observer.observe(root, { childList: true });
  root.appendChild(overlay);

  return () => {
    observer.disconnect();
    overlay.removeEventListener('pointerdown', handlePointerDown);
    overlay.removeEventListener('pointermove', handlePointerMove);
    overlay.removeEventListener('pointerup', finishSelection);
    overlay.removeEventListener('pointercancel', finishSelection);
    overlay.remove();
    root.style.position = previousPosition;
  };
}
