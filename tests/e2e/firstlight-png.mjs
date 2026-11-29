import { deflateSync } from 'node:zlib';
import { encodePngRgba8 as encodeCore } from '../../src/core/export/png.ts';

// Card 1.10, Stage A (detail v1): the harness encoder calls the core encoder.
// Same three-argument API and the same bytes as the legacy encoder: one IDAT for any size.
// Returns a Buffer, as the legacy function did (a view over the core output; no copy).
export function encodePngRgba8(width, height, rgba) {
  const png = encodeCore(width, height, rgba, (raw) => deflateSync(raw), { idatChunkBytes: 0x7fffffff });
  return Buffer.from(png.buffer, png.byteOffset, png.byteLength);
}
