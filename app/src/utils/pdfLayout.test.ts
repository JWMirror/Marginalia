import { describe, expect, it } from 'vitest';

import { getEffectivePdfZoomMode } from './pdfLayout';

describe('getEffectivePdfZoomMode', () => {
  it('uses fit width by default for a single PDF page', () => {
    expect(getEffectivePdfZoomMode('auto', 'none')).toBe('fit-width');
  });

  it('uses fit page by default for an automatic spread', () => {
    expect(getEffectivePdfZoomMode('auto', 'auto')).toBe('fit-page');
  });

  it('preserves an explicitly selected zoom mode when the spread changes', () => {
    expect(getEffectivePdfZoomMode('fit-page', 'none')).toBe('fit-page');
    expect(getEffectivePdfZoomMode('fit-width', 'auto')).toBe('fit-width');
  });
});
