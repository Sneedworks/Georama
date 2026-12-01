// Card 2.3, detail v2.2 (bbaee86): TileGrid (D2). RED stage: this file imports modules that do not
// exist yet, so it fails at import with missing-module errors, as the detail expects.
import { describe, expect, it, vi } from 'vitest';
import type { Verdict } from '../../src/core/edit/command.ts';
import { TILE, TileGrid, setTile, storedTileBytes } from '../../src/core/edit/tiles.ts';
import { buildTileWrite, type CellWrite } from '../../src/core/edit/tile-command.ts';

function must<T>(v: Verdict<T>): T {
  if (!v.ok) throw new Error(`verdict ${v.code}`);
  return v.value;
}

function cell(x: number, y: number, value: number): CellWrite {
  return { x, y, channels: 1, value: new Uint8Array([value]) };
}

function presentTiles(grid: TileGrid): number {
  let present = 0;
  for (let i = 0; i < 16; i += 1) {
    if (grid.tileBytes(i) !== null) present += 1;
  }
  return present;
}

describe('card 2.3 D2: TileGrid', () => {
  it('TILE is 128 cells per side', () => {
    expect(TILE).toBe(128);
  });

  it('a new grid reads as zeros, with every tile absent', () => {
    const grid = new TileGrid(512, 512, 1);
    expect(grid.width).toBe(512);
    expect(grid.height).toBe(512);
    expect(grid.channels).toBe(1);
    expect(grid.snapshot().length).toBe(512 * 512);
    expect(grid.snapshot().every((b) => b === 0)).toBe(true);
    expect(grid.cellValue(0, 0)).toEqual(new Uint8Array([0]));
    expect(presentTiles(grid)).toBe(0);
  });

  it('a write allocates only the tile it touches, which holds TILE x TILE x channels bytes', () => {
    const grid = new TileGrid(512, 512, 1);
    must(buildTileWrite(grid, [cell(0, 0, 9)], TILE * TILE * 4)).apply();
    expect(grid.cellValue(0, 0)).toEqual(new Uint8Array([9]));
    expect(grid.cellValue(1, 0)).toEqual(new Uint8Array([0]));
    expect(presentTiles(grid)).toBe(1);
    // Order-independent: exactly one tile holds bytes, and it is a full TILE x TILE x channels image.
    const images = Array.from({ length: 16 }, (_, i) => grid.tileBytes(i)).filter(
      (t): t is Uint8Array => t !== null,
    );
    expect(images.length).toBe(1);
    expect(images[0]?.length).toBe(TILE * TILE * 1);
  });

  it('cellValue returns one byte per channel', () => {
    const grid = new TileGrid(256, 256, 3);
    expect(grid.cellValue(5, 5)).toEqual(new Uint8Array([0, 0, 0]));
    expect(grid.snapshot().length).toBe(256 * 256 * 3);
  });

  it('snapshot is a deep copy: later writes and edits to it do not reach the other', () => {
    const grid = new TileGrid(512, 512, 1);
    const before = grid.snapshot();
    must(buildTileWrite(grid, [cell(0, 0, 5)], TILE * TILE * 4)).apply();
    expect(before[0]).toBe(0);
    expect(grid.snapshot()[0]).toBe(5);
    before[1] = 77;
    expect(grid.snapshot()[1]).toBe(0);
  });
});

describe('sparse large tile index', () => {
  it('does not allocate an empty dense index for a large mostly absent grid', () => {
    const original = Array.prototype.fill;
    let dense = 0;
    const spy = vi.spyOn(Array.prototype, 'fill').mockImplementation(function(this: unknown[], value: unknown, start?: number, end?: number) {
      if (this.length === 16384 && value === null) dense++;
      return original.call(this, value, start, end);
    });
    let grid: TileGrid;
    try { grid = new TileGrid(16384, 16384, 1); }
    finally { spy.mockRestore(); }
    expect(dense).toBe(0);
    expect(grid.cellValue(16383,16383)).toEqual(new Uint8Array([0]));
    const command = must(buildTileWrite(grid,[cell(16383,16383,7)],TILE*TILE*4));
    command.apply();
    expect(grid.cellValue(16383,16383)[0]).toBe(7);
    command.revert();
    expect(grid.tileBytes(16383)).toBeNull();
    command.apply();
    expect(grid.cellValue(16383,16383)[0]).toBe(7);
  });
});

describe('adaptive sparse index promotion', () => {
  it('retains the partial edge, snapshot independence and bytes on a large sparse index', () => {
    const grid = new TileGrid(524287, 1, 1);
    const tile = new Uint8Array(TILE*TILE).fill(3);
    setTile(grid,4095,tile);
    expect(storedTileBytes(grid)).toBe(tile.length);
    const raster = grid.snapshot();
    expect(raster.length).toBe(524287);
    expect(raster[524159]).toBe(0);
    expect(raster[524160]).toBe(3);
    expect(raster[524286]).toBe(3);
    raster[524286]=99;
    expect(grid.cellValue(524286,0)[0]).toBe(3);
    setTile(grid,4095,null);
    expect(storedTileBytes(grid)).toBe(0);
  });
  it('promotes only after the occupancy threshold and keeps exact tile identities and history bytes', () => {
    const grid = new TileGrid(8192,8192,1);
    const tile = new Uint8Array(TILE*TILE).fill(9);
    const original = Array.prototype.fill;
    let dense = 0;
    const spy = vi.spyOn(Array.prototype,'fill').mockImplementation(function(this: unknown[], value: unknown, start?: number, end?: number) {
      if (this.length === 4096 && value === null) dense++;
      return original.call(this,value,start,end);
    });
    try {
      for(let i=0;i<127;i++)setTile(grid,i,tile);
      expect(dense).toBe(0);
      setTile(grid,127,tile);
      expect(dense).toBe(1);
      expect(grid.tileBytes(0)).toBe(tile);
      expect(grid.tileBytes(127)).toBe(tile);
      expect(storedTileBytes(grid)).toBe(128*tile.length);
      setTile(grid,127,null);
      expect(storedTileBytes(grid)).toBe(127*tile.length);
      setTile(grid,4095,tile);
      expect(grid.cellValue(8191,8191)[0]).toBe(9);
      expect(dense).toBe(1);
    } finally {spy.mockRestore();}
  });
});
