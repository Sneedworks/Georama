/// <reference types="vite/client" />
import type { GeoramaApi, GeoramaTestApi } from '../shared/ipc';

declare global {
  interface Window {
    georama: GeoramaApi;
    georamaTest?: GeoramaTestApi;
    __labelCacheProof?: unknown;
  }
}

export {};
