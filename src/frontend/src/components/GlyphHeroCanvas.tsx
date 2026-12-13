import { useEffect, useRef } from "react";
import heroEnvelopeUrl from "../assets/hero-envelope.jpg";
import { useTheme } from "../lib/ThemeContext";

const CHARS = "·:+@@";
const CELL_LOGICAL = 8;
const FPS = 8;
const MONO_FONT =
  '"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace';
const EXTERIOR_THRESHOLD = 0.28;

interface GlyphCell {
  x: number;
  y: number;
  color: string;
  basePick: number;
  seed: number;
}

const drawImageCover = (
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  targetWidth: number,
  targetHeight: number,
) => {
  // Crop tightly around the envelope silhouette with clean margin on all edges
  const regionX = img.naturalWidth * 0.42;
  const regionY = img.naturalHeight * 0.18;
  const regionW = img.naturalWidth * 0.48;
  const regionH = img.naturalHeight * 0.68;

  const regionRatio = regionW / Math.max(1, regionH);
  const targetRatio = targetWidth / Math.max(1, targetHeight);

  let sx = regionX;
  let sy = regionY;
  let sw = regionW;
  let sh = regionH;

  if (regionRatio > targetRatio) {
    sw = regionH * targetRatio;
    sx = regionX + (regionW - sw) * 0.5;
  } else {
    sh = regionW / targetRatio;
    sy = regionY + (regionH - sh) * 0.5;
  }

  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetWidth, targetHeight);
};

/**
 * Flood-fills dark cells reachable from the canvas border so background mist
 * outside the envelope silhouette is completely excluded.
 */
const findExteriorMask = (
  lum: Float32Array,
  columns: number,
  rows: number,
): Uint8Array => {
  const exterior = new Uint8Array(columns * rows);
  const queue: number[] = [];

  const tryEnqueue = (idx: number) => {
    if (exterior[idx] === 0 && (lum[idx] ?? 0) < EXTERIOR_THRESHOLD) {
      exterior[idx] = 1;
      queue.push(idx);
    }
  };

  for (let x = 0; x < columns; x++) {
    tryEnqueue(x);
    tryEnqueue((rows - 1) * columns + x);
  }
  for (let y = 0; y < rows; y++) {
    tryEnqueue(y * columns);
    tryEnqueue(y * columns + (columns - 1));
  }

  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head] ?? 0;
    const cx = cur % columns;
    const cy = Math.floor(cur / columns);

    if (cx + 1 < columns) tryEnqueue(cur + 1);
    if (cx - 1 >= 0) tryEnqueue(cur - 1);
    if (cy + 1 < rows) tryEnqueue(cur + columns);
    if (cy - 1 >= 0) tryEnqueue(cur - columns);
  }

  return exterior;
};

interface GlyphHeroCanvasProps {
  className?: string;
}

/**
 * Renders the hero envelope artwork as an animated `@`-glyph matrix on a `<canvas>`,
 * isolating the envelope silhouette and enhancing crease contrast for both light and dark modes.
 */
export const GlyphHeroCanvas = ({ className = "" }: GlyphHeroCanvasProps) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const rebuildRef = useRef<(() => void) | null>(null);
  const { resolvedTheme } = useTheme();
  const themeRef = useRef(resolvedTheme);
  themeRef.current = resolvedTheme;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let cancelled = false;
    let rafId = 0;
    let observer: IntersectionObserver | null = null;
    let resizeObserver: ResizeObserver | null = null;

    if (!imgRef.current) {
      const preloaded = new Image();
      preloaded.src = heroEnvelopeUrl;
      imgRef.current = preloaded;
    }
    const img = imgRef.current;

    const reducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let visible = true;
    let lastTime = 0;
    let step = 0;
    let cellPx = CELL_LOGICAL;
    let glyphFont = "";
    let cells: GlyphCell[] = [];
    let baseCanvas: HTMLCanvasElement | null = null;

    const rebuildScene = () => {
      if (cancelled || !img.complete || img.naturalWidth === 0) return;

      const rect = canvas.getBoundingClientRect();
      const cssWidth = Math.max(1, Math.floor(rect.width));
      const cssHeight = Math.max(1, Math.floor(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      canvas.width = Math.round(cssWidth * dpr);
      canvas.height = Math.round(cssHeight * dpr);

      cellPx = Math.max(6, Math.round(CELL_LOGICAL * dpr));
      glyphFont = `500 ${Math.round(cellPx * 1.05)}px ${MONO_FONT}`;
      const columns = Math.max(1, Math.floor(canvas.width / cellPx));
      const rows = Math.max(1, Math.floor(canvas.height / cellPx));

      const sample = document.createElement("canvas");
      sample.width = columns;
      sample.height = rows;
      const sampler = sample.getContext("2d", { willReadFrequently: true });
      if (!sampler) return;

      drawImageCover(sampler, img, columns, rows);
      const pixels = sampler.getImageData(0, 0, columns, rows).data;

      const lum = new Float32Array(columns * rows);
      for (let i = 0; i < columns * rows; i++) {
        const p = i * 4;
        lum[i] =
          (0.2126 * (pixels[p] ?? 0) +
            0.7152 * (pixels[p + 1] ?? 0) +
            0.0722 * (pixels[p + 2] ?? 0)) /
          255;
      }

      const exterior = findExteriorMask(lum, columns, rows);

      baseCanvas = document.createElement("canvas");
      baseCanvas.width = canvas.width;
      baseCanvas.height = canvas.height;
      const baseCtx = baseCanvas.getContext("2d");
      if (!baseCtx) return;

      baseCtx.font = glyphFont;
      baseCtx.textAlign = "center";
      baseCtx.textBaseline = "middle";

      const nextCells: GlyphCell[] = [];
      const isLight = themeRef.current === "light";

      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < columns; x++) {
          const idx = y * columns + x;
          if (exterior[idx] === 1) continue;

          const p = idx * 4;
          const r = pixels[p] ?? 0;
          const g = pixels[p + 1] ?? 0;
          const b = pixels[p + 2] ?? 0;
          const light = lum[idx] ?? 0;

          let isBoundary = false;
          let neighborSum = 0;
          let neighborCount = 0;

          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              const nx = x + dx;
              const ny = y + dy;
              if (nx < 0 || nx >= columns || ny < 0 || ny >= rows) {
                if (Math.abs(dx) + Math.abs(dy) === 1) isBoundary = true;
                continue;
              }
              const nIdx = ny * columns + nx;
              if (exterior[nIdx] === 1) {
                if (Math.abs(dx) + Math.abs(dy) === 1) isBoundary = true;
              } else {
                neighborSum += lum[nIdx] ?? light;
                neighborCount++;
              }
            }
          }

          const localAvg =
            neighborCount > 0 ? neighborSum / neighborCount : light;
          const valley = Math.max(0, localAvg - light);
          const crease = Math.min(1, valley * 14);
          const isEmeraldTint = g > r + 10 && g > b + 8;

          let color: string;
          let basePick: number;

          if (isLight) {
            const shadow = Math.max(0, Math.min(1, (0.9 - light) / 0.65));
            const ink = isBoundary
              ? 0.96
              : Math.min(1, Math.max(crease * 0.96, 0.1 + shadow * 0.85));
            basePick = Math.min(
              CHARS.length - 1,
              Math.floor(ink * CHARS.length),
            );
            const alpha = isBoundary
              ? 0.94
              : Math.min(0.94, Math.max(0.22, ink * 0.94));
            color = isEmeraldTint
              ? `rgba(21, 115, 71, ${alpha.toFixed(2)})`
              : `rgba(20, 26, 22, ${alpha.toFixed(2)})`;
          } else {
            const effectiveLight = isBoundary
              ? Math.max(light, 0.9)
              : Math.max(0.08, light - crease * 0.72);
            basePick = Math.min(
              CHARS.length - 1,
              Math.floor(effectiveLight * CHARS.length),
            );
            if (isEmeraldTint && !isBoundary) {
              const tintScale = Math.max(
                0.55,
                Math.min(1.05, effectiveLight + 0.25),
              );
              color = `rgb(${Math.round(76 * tintScale)}, ${Math.round(195 * tintScale)}, ${Math.round(138 * tintScale)})`;
            } else {
              const scale = light > 0.01 ? effectiveLight / light : 1;
              const cr = Math.min(255, Math.round(r * scale));
              const cg = Math.min(255, Math.round(g * scale));
              const cb = Math.min(255, Math.round(b * scale));
              color = `rgb(${cr}, ${cg}, ${cb})`;
            }
          }

          const cell: GlyphCell = {
            x,
            y,
            color,
            basePick,
            seed: (x * 73856093) ^ (y * 19349663),
          };
          nextCells.push(cell);

          baseCtx.fillStyle = color;
          baseCtx.fillText(
            CHARS[basePick] ?? "@",
            x * cellPx + cellPx / 2,
            y * cellPx + cellPx / 2,
          );
        }
      }

      cells = nextCells;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(baseCanvas, 0, 0);
    };

    rebuildRef.current = rebuildScene;

    const drawFrame = (currentStep: number) => {
      if (!baseCanvas) return;

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(baseCanvas, 0, 0);
      ctx.font = glyphFont;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      for (const cell of cells) {
        if (Math.sin(cell.seed * 0.001 + currentStep) <= 0.92) continue;
        const pick = Math.min(CHARS.length - 1, cell.basePick + 1);
        if (pick === cell.basePick) continue;

        ctx.clearRect(cell.x * cellPx, cell.y * cellPx, cellPx, cellPx);
        ctx.fillStyle = cell.color;
        ctx.fillText(
          CHARS[pick] ?? "@",
          cell.x * cellPx + cellPx / 2,
          cell.y * cellPx + cellPx / 2,
        );
      }
    };

    const tick = (now: number) => {
      if (cancelled) return;
      rafId = requestAnimationFrame(tick);
      if (!visible || now - lastTime < 1000 / FPS) return;
      lastTime = now;
      drawFrame(step++);
    };

    const start = () => {
      if (cancelled) return;
      rebuildScene();
      if (!reducedMotion && !rafId) {
        rafId = requestAnimationFrame(tick);
      }
    };

    if (img.complete && img.naturalWidth > 0) {
      start();
    } else {
      img.onload = start;
    }

    if (typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(([entry]) => {
        visible = entry?.isIntersecting ?? true;
      });
      observer.observe(canvas);
    }

    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => {
        rebuildScene();
      });
      resizeObserver.observe(canvas);
    }

    return () => {
      cancelled = true;
      rebuildRef.current = null;
      if (rafId) cancelAnimationFrame(rafId);
      observer?.disconnect();
      resizeObserver?.disconnect();
    };
  }, []);

  useEffect(() => {
    void resolvedTheme;
    rebuildRef.current?.();
  }, [resolvedTheme]);

  return (
    <canvas
      ref={canvasRef}
      className={`block w-full h-full pointer-events-none select-none ${className}`.trim()}
    />
  );
};
