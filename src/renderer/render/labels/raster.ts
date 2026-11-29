// Card 1.8f, step 5b, raster (detail v16 item 3; v17 section 4). Renderer code: 2D canvas, so no node unit test imports it.
// Each glyph sprite is drawn on a canvas and read back as non-premultiplied RGBA8 bytes.
import type { GlyphPart } from '../../../core/labels/atlas.ts';

export type RasterRecord = Readonly<{
  codePoint: number;
  part: GlyphPart;
  box: Readonly<{ width: number; height: number }>;
  origin: Readonly<{ x: number; y: number }>;
  pad: number;
  outlineColour: string;
}>;

export type CanvasMetric = Readonly<{ advance: number; ascent: number; descent: number }>;

let measureCtx: CanvasRenderingContext2D | null = null;

function context2d(width: number, height: number): CanvasRenderingContext2D {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (ctx === null) throw new Error('labels: 2d canvas context unavailable');
  return ctx;
}

// Advance and font bounding box at the CSS font the caller names. The ascent and descent are font metrics,
// not per-glyph metrics, so every glyph of a label shares one baseline (v16 item 2).
export function metricOf(codePoint: number, font: string): CanvasMetric {
  if (measureCtx === null) measureCtx = context2d(1, 1);
  measureCtx.font = font;
  const m = measureCtx.measureText(String.fromCodePoint(codePoint));
  return { advance: m.width, ascent: m.fontBoundingBoxAscent, descent: m.fontBoundingBoxDescent };
}

// Fill: black fillText, then white ink that keeps the alpha (the spike's whiteInk). Outline: strokeText and fillText
// in the outline colour, with a stroke width of 2 x pad, so the sprite is a solid silhouette padded by pad (D-B).
// A zero-area box is refused: the plan never produces one (packAtlas needs sizes of at least 1).
export function rasterSprite(record: RasterRecord, font: string): Uint8Array {
  const width = record.box.width;
  const height = record.box.height;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new Error('labels: sprite box must be whole pixels of at least 1');
  }
  const ctx = context2d(width, height);
  const ch = String.fromCodePoint(record.codePoint);
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  if (record.part === 'fill') {
    ctx.fillStyle = '#000000';
    ctx.fillText(ch, record.origin.x, record.origin.y);
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'source-over';
  } else {
    ctx.strokeStyle = record.outlineColour;
    ctx.fillStyle = record.outlineColour;
    ctx.lineWidth = 2 * record.pad;
    ctx.lineJoin = 'round';
    ctx.strokeText(ch, record.origin.x, record.origin.y);
    ctx.fillText(ch, record.origin.x, record.origin.y);
  }
  return new Uint8Array(ctx.getImageData(0, 0, width, height).data);
}
