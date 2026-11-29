// Card 2.1 (detail v1.2, D1-D3 answered): the app shell.
// Open a map through the main process, draw it with the merged compositor and grade,
// pan and zoom with the pointer, and save what is on screen.

import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { BRAND } from '../shared/brand';
import type { AppInfo, OpenMapResult } from '../shared/ipc';
import { createGlContext, type GlContext } from './render/gl/context.ts';
import { decodeForDisplay } from './viewer/open.ts';
import { exportCanvas } from './viewer/export.ts';
import { prepareMap, ViewRenderer, type PreparedMap } from './viewer/render.ts';
import { proveLabelCache } from './viewer/labelcache-proof.ts';
import { fitFor, panFromDrag, zoomFromWheel } from './viewer/view.ts';
import { boxesFor } from './viewer/elements.ts';
import { syntheticBoxRecord, syntheticLabelRecord } from './viewer/elements.ts';
import { labelsFor } from './viewer/elements.ts';
import type { ViewState } from './render/view/viewport.ts';

type Status = { kind: 'idle' | 'busy' | 'ok' | 'error'; text: string };

interface Loaded {
  readonly prepared: PreparedMap;
  readonly renderer: ViewRenderer;
  readonly view: ViewState;
  readonly name: string;
}

export function App() {
  const glCanvas = useRef<HTMLCanvasElement | null>(null);
  const viewCanvas = useRef<HTMLCanvasElement | null>(null);
  const glRef = useRef<GlContext | null>(null);
  const loadedRef = useRef<Loaded | null>(null);
  const dragRef = useRef<{ x: number; y: number } | null>(null);
  const frameRef = useRef<number | null>(null);

  const [status, setStatus] = useState<Status>({ kind: 'idle', text: 'No map open.' });
  const statusRef = useRef<Status>(status);
  const [loadedName, setLoadedName] = useState<string | null>(null);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [infoUnavailable, setInfoUnavailable] = useState(false);
  const openedRef = useRef(false);

  /** One writer for the status, so the effect below can read it without depending on it. */
  const update = useCallback((next: Status) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  const paint = useCallback(() => {
    const loaded = loadedRef.current;
    const canvas = viewCanvas.current;
    if (loaded === null || canvas === null) return;
    const width = canvas.width;
    const height = canvas.height;
    if (width < 1 || height < 1) return;
    try {
      const rgba = loaded.renderer.render(loaded.view, width, height);
      const context = canvas.getContext('2d');
      if (context === null) return;
      const pixels = new Uint8ClampedArray(rgba.byteLength);
      pixels.set(rgba);
      context.putImageData(new ImageData(pixels, width, height), 0, 0);
    } catch (error) {
      const code = (error as { code?: string }).code ?? 'GL';
      update({ kind: 'error', text: `draw ${code}` });
    }
  }, [update]);

  const schedulePaint = useCallback(() => {
    if (frameRef.current !== null) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      paint();
    });
  }, [paint]);

  const load = useCallback((result: OpenMapResult) => {
    if (result.cancelled) {
      update({ kind: 'idle', text: 'Open cancelled.' });
      return;
    }
    if (!result.ok) {
      update({ kind: 'error', text: `open ${result.code}` });
      return;
    }
    const decoded = decodeForDisplay(result.bytes);
    if (!decoded.ok) {
      update({ kind: 'error', text: `decode ${decoded.code}` });
      return;
    }
    const gl = glRef.current;
    const canvas = viewCanvas.current;
    if (gl === null || canvas === null) {
      update({ kind: 'error', text: 'no canvas' });
      return;
    }
    update({ kind: 'busy', text: 'Building layers…' });
    void prepareMap(gl.gl, decoded.map).then(
      (prepared) => {
        const previous = loadedRef.current;
        if (previous !== null) previous.renderer.dispose();
        const elements = boxesFor(decoded.map);
        const synthetic = syntheticBoxRecord(window.georamaTest?.syntheticBox ?? '');
        const labelPlan = labelsFor(decoded.map);
        const syntheticLabel = syntheticLabelRecord(window.georamaTest?.syntheticLabel ?? '');
        const boxes = synthetic === null ? elements.boxes : [...elements.boxes, synthetic];
        const labels = syntheticLabel === null ? labelPlan.labels : [...labelPlan.labels, syntheticLabel];
        const renderer = new ViewRenderer(gl.gl, prepared, { boxes, labels });
        const fit = fitFor(prepared.mapW, prepared.mapH, canvas.width, canvas.height);
        if (!fit.ok) {
          renderer.dispose();
          update({ kind: 'error', text: `fit ${fit.code}` });
          return;
        }
        loadedRef.current = { prepared, renderer, view: fit.view, name: result.name };
        setLoadedName(result.name);
        update({ kind: 'ok', text: `${prepared.mapW} x ${prepared.mapH}` });
        if (window.georamaTest?.labelCacheProof === true) {
          // Card 2.2 proof (hidden LABELCACHE mode only): counts for the harness; nothing is drawn.
          window.__labelCacheProof = proveLabelCache(gl.gl, prepared, { boxes, labels }, fit.view, canvas.width, canvas.height);
        }
        schedulePaint();
      },
      (error: unknown) => {
        const code = (error as { code?: string }).code ?? 'GL';
        update({ kind: 'error', text: `layers ${code}` });
      },
    );
  }, [schedulePaint, update]);

  const open = useCallback(() => {
    update({ kind: 'busy', text: 'Choosing a map…' });
    void window.georamaViewer.openMap().then(load, () => update({ kind: 'error', text: 'open ipc' }));
  }, [load, update]);

  const save = useCallback(() => {
    const canvas = viewCanvas.current;
    if (canvas === null) return;
    void exportCanvas(canvas).then((result) => {
      if (!result.ok) {
        update({ kind: 'error', text: `export ${result.code}` });
        return;
      }
      const name = `${loadedRef.current?.name ?? 'view'}.png`;
      void window.georamaViewer.savePng(result.bytes, name).then(
        (saved) => update(saved.saved ? { kind: 'ok', text: 'Saved.' } : { kind: 'error', text: `save ${saved.code}` }),
        () => update({ kind: 'error', text: 'save ipc' }),
      );
    });
  }, [update]);

  useEffect(() => {
    // Welcome line, the public main's pattern: the info is read once, and a rejected read is shown.
    let active = true;
    void window.georama.getAppInfo().then(
      (result) => { if (active) setInfo(result); },
      () => { if (active) setInfoUnavailable(true); },
    );
    return () => { active = false; };
  }, []);

  useEffect(() => {
    // Register the read-only reporter before anything that can throw, so a failure is visible
    // to the hidden harness instead of looking like a page that never loaded.
    const phase = { value: 'init' };
    const host = window as unknown as { __viewerState?: () => unknown };
    host.__viewerState = () => {
      const loaded = loadedRef.current;
      const c = viewCanvas.current;
      const base = {
        phase: phase.value,
        hook: window.georamaTest !== undefined,
        width: c?.width ?? 0,
        height: c?.height ?? 0,
        status: statusRef.current.text,
      };
      return loaded === null
        ? { ...base, loaded: false }
        : {
            ...base,
            loaded: true,
            mapW: loaded.prepared.mapW,
            mapH: loaded.prepared.mapH,
            scale: loaded.view.scale,
          };
    };

    const canvas = viewCanvas.current;
    const hidden = glCanvas.current;
    if (canvas === null || hidden === null) {
      phase.value = 'no-canvas';
      return () => { host.__viewerState = undefined; };
    }

    let gl: GlContext;
    try {
      gl = createGlContext(hidden);
    } catch (error) {
      const detail = error instanceof Error ? error.message.slice(0, 60) : String(error).slice(0, 60);
      phase.value = `gl-failed: ${detail}`;
      update({ kind: 'error', text: `draw ${detail}` });
      return () => { host.__viewerState = undefined; };
    }
    phase.value = 'gl-ok';
    glRef.current = gl;

    const resize = () => {
      const rect = canvas.parentElement?.getBoundingClientRect();
      const width = Math.max(1, Math.floor(rect?.width || window.innerWidth || 1280));
      const height = Math.max(1, Math.floor(rect?.height || window.innerHeight || 720));
      canvas.width = width;
      canvas.height = height;
      hidden.width = width;
      hidden.height = height;
      const loaded = loadedRef.current;
      if (loaded !== null) {
        const fit = fitFor(loaded.prepared.mapW, loaded.prepared.mapH, width, height);
        if (fit.ok) loadedRef.current = { ...loaded, view: fit.view };
      }
      schedulePaint();
    };
    resize();
    window.addEventListener('resize', resize);

    phase.value = 'ready';

    const test = window.georamaTest;
    if (test !== undefined && test.mapPath.length > 0 && !openedRef.current) {
      openedRef.current = true;
      phase.value = 'opening';
      void test.openPath(test.mapPath).then(load, () => update({ kind: 'error', text: 'harness open' }));
    }

    return () => {
      window.removeEventListener('resize', resize);
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      loadedRef.current?.renderer.dispose();
      loadedRef.current = null;
      gl.dispose();
      glRef.current = null;
      host.__viewerState = undefined;
    };
  }, [load, schedulePaint, update]);

  const onPointerDown = (event: PointerEvent) => {
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
    dragRef.current = { x: event.clientX, y: event.clientY };
  };

  const onPointerMove = (event: PointerEvent) => {
    const drag = dragRef.current;
    const loaded = loadedRef.current;
    if (drag === null || loaded === null) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    dragRef.current = { x: event.clientX, y: event.clientY };
    const moved = panFromDrag(loaded.view, dx, dy);
    if (moved.ok) {
      loadedRef.current = { ...loaded, view: moved.view };
      schedulePaint();
    }
  };

  const onPointerUp = () => {
    dragRef.current = null;
  };

  const onWheel = (event: WheelEvent) => {
    event.preventDefault();
    const loaded = loadedRef.current;
    const canvas = viewCanvas.current;
    if (loaded === null || canvas === null) return;
    const rect = canvas.getBoundingClientRect();
    const factor = event.deltaY < 0 ? 1.15 : 1 / 1.15;
    const zoomed = zoomFromWheel(loaded.view, factor, event.clientX - rect.left, event.clientY - rect.top, canvas.height);
    if (zoomed.ok) {
      loadedRef.current = { ...loaded, view: zoomed.view };
      schedulePaint();
    }
  };

  return (
    <main class="viewer">
      <header class="toolbar">
        <h1>{BRAND.name}</h1>
        <button type="button" onClick={open}>Open map…</button>
        <button type="button" onClick={save} disabled={loadedName === null}>Save view as PNG…</button>
        <span class="app-info" aria-live="polite">
          {info
            ? `v${info.version} · Electron ${info.electron} · Chromium ${info.chrome}`
            : infoUnavailable ? 'App information unavailable.' : 'Starting…'}
        </span>
        <span class="status" aria-live="polite" data-kind={status.kind}>{status.text}</span>
      </header>
      <section
        class="stage"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onWheel={onWheel}
      >
        <canvas ref={glCanvas} class="gl" aria-hidden="true" />
        <canvas ref={viewCanvas} class="view" aria-label="Map view" />
      </section>
      <footer class="hint">
        {loadedName === null ? 'Open a .wonderdraft_map to begin.' : `${loadedName} — drag to pan, wheel to zoom.`}
      </footer>
    </main>
  );
}
