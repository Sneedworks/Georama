// Card 2.1 (detail v1.2, D1 answered): save what is on screen.
// The browser encoder writes the PNG, so this path never touches the core encoder, its
// row flip, or the full-resolution limits that belong to card 1.10 Stage C.

export type ExportFailure = 'empty' | 'encode';

export interface ExportedPng {
  readonly ok: true;
  readonly bytes: Uint8Array;
}

export interface ExportError {
  readonly ok: false;
  readonly code: ExportFailure;
}

/** A canvas with no drawn content has a zero-byte image; refuse before encoding. */
function isBlank(canvas: HTMLCanvasElement): boolean {
  return canvas.width < 1 || canvas.height < 1;
}

/**
 * Encode the visible canvas as a PNG. `toBlob` is asynchronous, so this resolves with the
 * bytes or with a code. Nothing here reads the map, and nothing here names a path.
 */
export async function exportCanvas(canvas: HTMLCanvasElement): Promise<ExportedPng | ExportError> {
  if (isBlank(canvas)) return { ok: false, code: 'empty' };
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((value) => resolve(value), 'image/png');
  });
  if (blob === null || blob.size === 0) return { ok: false, code: 'encode' };
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (bytes.length === 0) return { ok: false, code: 'encode' };
  return { ok: true, bytes };
}
