import type { ViewSettings } from '@/types/book';

export const PDF_LAYOUT_DEBUG_STORAGE_KEY = 'marginalia.debug.pdf-layout';

export const logPdfLayoutDiagnostic = (phase: string, details: Record<string, unknown>) => {
  try {
    if (globalThis.localStorage?.getItem(PDF_LAYOUT_DEBUG_STORAGE_KEY) !== '1') return;
  } catch {
    return;
  }
  console.debug(`[PDF layout] ${phase}`, details);
};

/**
 * Resolve the PDF-only automatic zoom mode without duplicating the spread
 * policy in the viewer and its controls.
 *
 * EPUB and other reflowable formats never use this value. For fixed-layout
 * documents, automatic zoom uses the available width for a single page and
 * the complete available page area for a spread.
 */
export const getEffectivePdfZoomMode = (
  zoomMode: ViewSettings['zoomMode'],
  spreadMode: ViewSettings['spreadMode'],
): Exclude<ViewSettings['zoomMode'], 'auto'> => {
  if (zoomMode !== 'auto') return zoomMode;
  return spreadMode === 'none' ? 'fit-width' : 'fit-page';
};
