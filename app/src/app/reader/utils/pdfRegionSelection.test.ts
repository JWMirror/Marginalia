import { describe, expect, it } from 'vitest';
import {
  clientPointToCanvasFraction,
  clientPointToElementPoint,
  getCanvasCropRect,
  shouldCompositeCanvasBackground,
  summarizeRgbaSamples,
} from './pdfRegionSelection';

describe('PDF region coordinate mapping', () => {
  it('converts visual coordinates to layout coordinates under PDF.js CSS scaling', () => {
    // A Retina PDF canvas is rendered at 2x backing pixels and the iframe
    // document is visually scaled to half size.
    expect(
      clientPointToElementPoint(
        { x: 300, y: 350 },
        { left: 100, top: 200, width: 400, height: 300 },
        800,
        600,
      ),
    ).toEqual({ x: 400, y: 300 });
  });

  it('maps through the canvas rect instead of assuming canvas and root coincide', () => {
    const canvasRect = { left: 120, top: 230, width: 400, height: 300 };
    expect(clientPointToCanvasFraction({ x: 200, y: 260 }, canvasRect)).toEqual({
      x: 0.2,
      y: 0.1,
    });
    expect(clientPointToCanvasFraction({ x: 520, y: 600 }, canvasRect)).toEqual({
      x: 1,
      y: 1,
    });
  });

  it('keeps the same page point when scrolling translates the canvas in the viewport', () => {
    const beforeScroll = clientPointToCanvasFraction(
      { x: 280, y: 410 },
      { left: 120, top: 230, width: 800, height: 1000 },
    );
    const afterScroll = clientPointToCanvasFraction(
      { x: 280, y: 260 },
      { left: 120, top: 80, width: 800, height: 1000 },
    );
    expect(afterScroll).toEqual(beforeScroll);
  });

  it('produces the same crop for either drag direction and preserves backing pixels', () => {
    const forward = getCanvasCropRect({ x: 0.2, y: 0.1 }, { x: 0.8, y: 0.75 }, 1600, 1200);
    const reverse = getCanvasCropRect({ x: 0.8, y: 0.75 }, { x: 0.2, y: 0.1 }, 1600, 1200);
    expect(forward).toEqual({ x: 320, y: 120, width: 960, height: 780 });
    expect(reverse).toEqual(forward);
  });

  it('clamps selections at page bounds without creating negative crops', () => {
    expect(getCanvasCropRect({ x: -0.2, y: 0.4 }, { x: 1.2, y: 1.1 }, 1000, 800)).toEqual({
      x: 0,
      y: 320,
      width: 1000,
      height: 480,
    });
  });

  it('detects transparent PDF pixels so JPEG encoding can composite the page background', () => {
    expect(
      summarizeRgbaSamples([
        [0, 0, 0, 0],
        [0, 0, 0, 255],
        [240, 240, 240, 255],
      ]),
    ).toEqual({
      sampleCount: 3,
      transparentPixels: 1,
      nonTransparentPixels: 2,
      nonBlackPixels: 1,
    });
  });

  it('does not mistake opaque black pixels for transparent or missing content', () => {
    const pixels = summarizeRgbaSamples([[0, 0, 0, 255]]);
    expect(pixels).toEqual({
      sampleCount: 1,
      transparentPixels: 0,
      nonTransparentPixels: 1,
      nonBlackPixels: 0,
    });
    expect(shouldCompositeCanvasBackground(pixels, '#fff')).toBe(false);
  });

  it('requires page-background compositing for transparent PDF pixels', () => {
    const pixels = summarizeRgbaSamples([[0, 0, 0, 0], [0, 0, 0, 255]]);
    expect(shouldCompositeCanvasBackground(pixels, 'rgb(255, 255, 255)')).toBe(true);
    expect(shouldCompositeCanvasBackground(pixels, undefined)).toBe(false);
  });
});
