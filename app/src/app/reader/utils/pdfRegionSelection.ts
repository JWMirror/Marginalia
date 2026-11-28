import type { ImageAttachment } from '@/store/multimodalStore';

interface Point {
  x: number;
  y: number;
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

function getPoint(event: PointerEvent, rect: DOMRect): Point {
  return {
    x: clamp(event.clientX - rect.left, 0, rect.width),
    y: clamp(event.clientY - rect.top, 0, rect.height),
  };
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

async function cropCanvas(canvas: HTMLCanvasElement, start: Point, end: Point, rect: DOMRect) {
  const left = Math.min(start.x, end.x);
  const top = Math.min(start.y, end.y);
  const width = Math.abs(end.x - start.x);
  const height = Math.abs(end.y - start.y);
  if (width < MIN_SELECTION_SIZE || height < MIN_SELECTION_SIZE) {
    throw new Error('Select a larger region of the PDF page.');
  }

  // getBoundingClientRect() is in CSS pixels. The canvas backing dimensions
  // include PDF zoom and devicePixelRatio, so this mapping preserves detail.
  const sourceX = Math.round((left / rect.width) * canvas.width);
  const sourceY = Math.round((top / rect.height) * canvas.height);
  const sourceWidth = Math.round((width / rect.width) * canvas.width);
  const sourceHeight = Math.round((height / rect.height) * canvas.height);
  const outputScale = Math.min(1, MAX_OUTPUT_SIZE / Math.max(sourceWidth, sourceHeight));
  const output = document.createElement('canvas');
  output.width = Math.max(1, Math.round(sourceWidth * outputScale));
  output.height = Math.max(1, Math.round(sourceHeight * outputScale));
  const context = output.getContext('2d');
  if (!context) throw new Error('Your browser cannot create an image preview.');

  context.drawImage(
    canvas,
    sourceX,
    sourceY,
    sourceWidth,
    sourceHeight,
    0,
    0,
    output.width,
    output.height,
  );
  const dataUrl = await toDataUrl(output);
  return {
    data: dataUrl.slice(dataUrl.indexOf(',') + 1),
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
    border: '2px solid #38bdf8',
    background: 'rgba(56, 189, 248, 0.18)',
    pointerEvents: 'none',
    display: 'none',
  });
  overlay.appendChild(selection);

  let start: Point | null = null;
  let activePointerId: number | null = null;

  const updateSelection = (event: PointerEvent) => {
    if (!start) return;
    const rect = root.getBoundingClientRect();
    const current = getPoint(event, rect);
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
    start = getPoint(event, root.getBoundingClientRect());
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
    const rootRect = root.getBoundingClientRect();
    const canvas = root.querySelector('canvas');
    const end = getPoint(event, rootRect);
    const originalStart = start;
    start = null;
    activePointerId = null;
    selection.style.display = 'none';
    if (!canvas) {
      onError('The PDF page is still rendering. Please try again.');
      return;
    }

    try {
      const canvasRect = canvas.getBoundingClientRect();
      // The PDF canvas normally fills #canvas. Convert the root-local points
      // back to canvas-local CSS pixels before applying backing-store scaling.
      const canvasStart = {
        x: originalStart.x + rootRect.left - canvasRect.left,
        y: originalStart.y + rootRect.top - canvasRect.top,
      };
      const canvasEnd = {
        x: end.x + rootRect.left - canvasRect.left,
        y: end.y + rootRect.top - canvasRect.top,
      };
      const image = await cropCanvas(canvas, canvasStart, canvasEnd, canvasRect);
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
