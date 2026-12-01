import { crc32 as nodeCrc32 } from 'node:zlib';

// Synthetic fixture builders shared by native-host and Linux-only store suites.
export function patchU32BE(bytes: Uint8Array, pos: number, value: number): void {
  bytes[pos] = (value >>> 24) & 0xff;
  bytes[pos + 1] = (value >>> 16) & 0xff;
  bytes[pos + 2] = (value >>> 8) & 0xff;
  bytes[pos + 3] = value & 0xff;
}

export function withIhdrWidth(png: Uint8Array, width: number): Uint8Array {
  const copy = Uint8Array.from(png);
  patchU32BE(copy, 16, width);
  patchU32BE(copy, 29, nodeCrc32(copy.subarray(12, 29)) >>> 0);
  return copy;
}

export function folderJson(): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({ name: 'synthetic folder', radius: 3, offset_x: 1, offset_y: -2, draw_mode: 'normal' }),
  );
}

export function imagesJson(): Uint8Array {
  const root: Record<string, unknown> = {};
  root['tree'] = { name: 'tree', radius: 2, offset_x: 0, offset_y: 0, draw_mode: 'normal' };
  root['rock'] = { name: 'rock', radius: 0, offset_x: -1, offset_y: 4, draw_mode: 'mystery_mode' };
  return new TextEncoder().encode(JSON.stringify(root));
}

const COLOR = '0.1,0.2,0.3,1';

export function themeJson(): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({
      water_texture: 'synthetic-water',
      ground_texture: 'synthetic-ground',
      water_hue: 0,
      water_saturation: 1,
      water_value: 1,
      vignette_strength: 0,
      coastal_fx_distance: 1,
      coastline_style: 0,
      coastline_color: COLOR,
      landmass_outline_color: COLOR,
      landmass_outline_blend: 0,
      freshwater_color: COLOR,
      freshwater_outline_color: COLOR,
      ground_colors: [COLOR],
      path_color: COLOR,
      windrose_color: COLOR,
      symbol_custom_colors: [COLOR],
      label_presets: {
        synthetic: {
          font_name: 'Synthetic Font',
          font_size: 12,
          font_color: COLOR,
          font_outline_width: 1,
          font_outline_color: COLOR,
        },
      },
    }),
  );
}
