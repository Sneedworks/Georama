// Card 1.8f, step 5b, pages (detail v16 item 4; v17 section 4). Renderer code, no node unit test.
// Page bytes are RGBA8 with row 0 first; the texture is uploaded without a flip, so row 0 is the top row.
import type { AtlasPlacement } from '../../../core/symbols/atlas.ts';
import type { GlBudget } from '../gl/budget.ts';
import { createTexture2D, type GlTexture } from '../gl/texture.ts';

// One RGBA8 buffer per page. Sprites are copied to their placements; the reserved block on page 0 stays zero.
export function buildPageBytes(
  placements: readonly AtlasPlacement[],
  pages: number,
  pageSide: number,
  rasterOf: (placement: AtlasPlacement) => Uint8Array,
): Uint8Array[] {
  if (!Number.isInteger(pages) || pages < 0 || !Number.isInteger(pageSide) || pageSide < 1) {
    throw new Error('labels: pages and pageSide must be whole numbers');
  }
  const out: Uint8Array[] = [];
  for (let p = 0; p < pages; p++) out.push(new Uint8Array(pageSide * pageSide * 4));
  for (const pl of placements) {
    if (pl.page < 0 || pl.page >= pages) throw new Error('labels: placement page is out of range');
    if (pl.x < 0 || pl.y < 0 || pl.x + pl.width > pageSide || pl.y + pl.height > pageSide) {
      throw new Error('labels: placement lies outside its page');
    }
    const src = rasterOf(pl);
    const rowBytes = pl.width * 4;
    if (src.length !== rowBytes * pl.height) throw new Error('labels: raster size does not match its placement');
    const dst = out[pl.page];
    for (let row = 0; row < pl.height; row++) {
      dst.set(src.subarray(row * rowBytes, (row + 1) * rowBytes), ((pl.y + row) * pageSide + pl.x) * 4);
    }
  }
  return out;
}

// One RGBA8 texture per page, nearest filter, clamp wrap. If one upload fails, the textures already made are disposed.
export function uploadPages(
  gl: WebGL2RenderingContext,
  bytes: readonly Uint8Array[],
  pageSide: number,
  budget?: GlBudget,
): GlTexture[] {
  const made: GlTexture[] = [];
  try {
    for (let p = 0; p < bytes.length; p++) {
      made.push(
        createTexture2D(
          gl,
          { width: pageSide, height: pageSide, format: 'RGBA8', filter: 'nearest', wrap: 'clamp', data: bytes[p], label: `labels-page-${p}` },
          budget,
        ),
      );
    }
    return made;
  } catch (err) {
    for (const t of made) t.dispose();
    throw err;
  }
}
