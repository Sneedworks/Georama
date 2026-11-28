// Card 2.1 (detail v1.2, D3 answered): what the shell accepts, and what it says when it
// cannot open something. The main process owns the dialog and the read; this module
// decides acceptability and turns every failure into a code, never a message that could
// carry a path.

import { readWdMap, validateWdMap } from '../../core/formats/wonderdraft-map-file.ts';
import type { WdMap } from '../../core/formats/wonderdraft-map.ts';
import { MAX_MAP_FILE_BYTES, refusalFor, type OpenRefusal } from '../../shared/ipc.ts';

export { MAX_MAP_FILE_BYTES, refusalFor };
export type { OpenRefusal };

export type DecodeFailure = 'decode' | 'format' | 'issues';
export type DecodeVerdict = { ok: true; map: WdMap } | { ok: false; code: DecodeFailure };

/** The failure code for a thrown decode, taken from the error's own code when it has one. */
function failureFrom(error: unknown): DecodeFailure {
  const code = (error as { code?: unknown } | null)?.code;
  return code === 'FORMAT' ? 'format' : 'decode';
}

/**
 * Decode bytes for display. A container or schema failure is 'format'; anything else
 * thrown during decode is 'decode'; a document that decodes but fails validation is
 * 'issues'. The map is returned only when all three pass.
 */
export function decodeForDisplay(bytes: Uint8Array): DecodeVerdict {
  let map: WdMap;
  try {
    map = readWdMap(bytes);
  } catch (error) {
    return { ok: false, code: failureFrom(error) };
  }
  if (validateWdMap(map).length > 0) return { ok: false, code: 'issues' };
  return { ok: true, map };
}
